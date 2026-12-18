import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { overlaps } from './routes.mjs'

export const home = join(homedir(), '.orca', 'legion')
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function requireState(condition, message = 'context') {
  if (!condition) throw new Error(message)
}

const readValue = row => {
  requireState(row)
  const value = JSON.parse(row.body)
  requireState(digest(value) === row.hash, 'integrity')
  return value
}

function collision(existing, next) {
  if (!existing.startsWith('w:') && !next.startsWith('w:')) return false
  const left = existing.slice(2),
    right = next.slice(2)
  return left.startsWith('asset:') && right.startsWith('asset:') ? overlaps(left, right) : left === right
}

// The bot CLI, plugin worker and recovery tools share this private store.
// Transactions only protect local transitions. No host call holds a SQL lock.
export class Store {
  constructor(folder = home) {
    if (folder !== ':memory:') {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const meta = lstatSync(folder)
      requireState(
        meta.isDirectory() && (!process.getuid || (meta.uid === process.getuid() && (meta.mode & 0o077) === 0)),
        'storage'
      )
      folder = join(realpathSync(folder), 'state.sqlite')
      try {
        const file = lstatSync(folder)
        requireState(file.isFile() && file.nlink === 1, 'storage')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    const db = (this.db = new DatabaseSync(folder))
    db.exec('PRAGMA busy_timeout=1500; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL')
    requireState(db.prepare('PRAGMA user_version').get().user_version <= 1, 'integrity')
    db.exec(`
      CREATE TABLE IF NOT EXISTS domains (
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, bot TEXT UNIQUE, name TEXT NOT NULL, workspace TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS versions (
        domain TEXT REFERENCES domains(id), revision INTEGER, body TEXT NOT NULL, hash TEXT NOT NULL,
        created INTEGER NOT NULL, PRIMARY KEY(domain,revision)
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, domain TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL, updated INTEGER NOT NULL,
        body TEXT NOT NULL, hash TEXT NOT NULL, FOREIGN KEY(domain, revision) REFERENCES versions(domain, revision)
      );
      CREATE INDEX IF NOT EXISTS job_list ON jobs(domain,updated DESC,id);
      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, reply TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY, domain TEXT REFERENCES domains(id), profile TEXT, content TEXT NOT NULL,
        origin TEXT NOT NULL, approved INTEGER NOT NULL, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS claims (
        id TEXT PRIMARY KEY, job TEXT REFERENCES jobs(id), domain TEXT NOT NULL, locks TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS flags (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS native_run ON jobs(json_extract(body,'$.runId'));
      CREATE UNIQUE INDEX IF NOT EXISTS native_item ON jobs(json_extract(body,'$.item.uid'));
      PRAGMA user_version=1;
    `)
  }
  close() {
    this.db.close()
  }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      requireState(!result?.then, 'storage')
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction !== false) this.db.exec('ROLLBACK')
      throw error
    }
  }
  once(action, fn) {
    requireState(typeof action.requestId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(action.requestId))
    const fingerprint = digest(action)
    return this.atomic(() => {
      const prior = this.db.prepare('SELECT * FROM receipts WHERE id=?').get(action.requestId)
      if (prior) {
        requireState(prior.fingerprint === fingerprint, 'conflict')
        return JSON.parse(prior.reply)
      }
      const reply = fn()
      requireState(!reply?.then, 'storage')
      this.db
        .prepare('INSERT INTO receipts VALUES(?,?,?)')
        .run(action.requestId, fingerprint, JSON.stringify(reply))
      return reply
    })
  }
  list() {
    return this.db.prepare('SELECT id,revision,bot as botId,name,workspace FROM domains ORDER BY name,id').all()
  }
  domain(id, revision = null) {
    return readValue(
      this.db
        .prepare(
          `SELECT body,hash FROM versions v JOIN domains d ON v.domain=d.id
      WHERE v.domain=? AND v.revision=coalesce(?,d.revision)`
        )
        .get(id, revision)
    )
  }
  history(id, before = Number.MAX_SAFE_INTEGER) {
    return this.db
      .prepare(
        `SELECT revision,created AS updatedAt,hash FROM versions
      WHERE domain=? AND revision<? ORDER BY revision DESC LIMIT 20`
      )
      .all(id, before)
  }
  saveDomain(value, requestId) {
    const { id, revision } = this.once({ requestId, type: 'domain', value }, () => {
      const id = value.id || randomUUID()
      const prev = this.db.prepare('SELECT revision,bot FROM domains WHERE id=?').get(id)
      requireState(value.id ? prev?.revision === value.revision : value.revision === 0, 'conflict')
      const revision = value.revision + 1
      const bot = value.botId || null
      requireState(!prev?.bot || prev.bot === bot, 'binding')
      requireState(!bot || !this.db.prepare('SELECT 1 FROM domains WHERE bot=? AND id<>?').get(bot, id), 'binding')
      requireState(
        !this.db
          .prepare('SELECT 1 FROM domains WHERE name=? COLLATE NOCASE AND workspace=? AND id<>?')
          .get(value.name, value.workspace, id),
        'conflict'
      )
      const saved = { ...value, id, revision, updatedAt: Date.now() }
      this.db
        .prepare(
          `INSERT INTO domains VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        revision=excluded.revision,bot=excluded.bot,name=excluded.name,workspace=excluded.workspace`
        )
        .run(id, revision, bot, value.name, value.workspace)
      this.db
        .prepare('INSERT INTO versions VALUES(?,?,?,?,?)')
        .run(id, revision, JSON.stringify(saved), digest(saved), saved.updatedAt)
      return { id, revision }
    })
    return this.domain(id, revision)
  }
  job(domain, id) {
    return readValue(this.db.prepare('SELECT body,hash FROM jobs WHERE id=? AND domain=?').get(id, domain))
  }
  jobs(domain, { before = null, closed = false } = {}) {
    return this.db
      .prepare(
        `SELECT body,hash FROM jobs WHERE domain=?
      AND (state IN ('done','cancelled'))=? AND (? IS NULL OR (updated,id)<(?,?))
      ORDER BY updated DESC,id DESC LIMIT 51`
      )
      .all(domain, +closed, before?.at ?? null, before?.at ?? null, before?.id ?? '')
      .map(readValue)
  }
  put(job) {
    job.version++
    job.updatedAt = Date.now()
    this.setFlag('latestJob', { at: job.updatedAt, id: job.id, version: job.version })
    this.db
      .prepare(
        `INSERT INTO jobs VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      state=excluded.state,updated=excluded.updated,body=excluded.body,hash=excluded.hash`
      )
      .run(job.id, job.domainId, job.domainRevision, job.state, job.updatedAt, JSON.stringify(job), digest(job))
  }
  // Reservations survive a process crash. Release only after evidence of settlement.
  reserve(job, attempt, locks, limit) {
    const slots = this.db.prepare('SELECT * FROM claims').all()
    if (
      slots.length >= this.flag('hostLimit', 3) ||
      slots.filter(s => s.domain === job.domainId).length >= limit ||
      slots.filter(s => s.job === job.id).length >= job.limit ||
      slots.some(s => JSON.parse(s.locks).some(existing => locks.some(next => collision(existing, next))))
    )
      return false
    this.db.prepare('INSERT INTO claims VALUES(?,?,?,?)').run(attempt, job.id, job.domainId, JSON.stringify(locks))
    return true
  }
  release(attempt) {
    this.db.prepare('DELETE FROM claims WHERE id=?').run(attempt)
  }
  memories(domain) {
    return this.db.prepare('SELECT * FROM memories WHERE domain=? ORDER BY created DESC').all(domain)
  }
  memory({ domainId, operation, id, profile, content, origin }) {
    if (operation === 'propose') {
      this.db
        .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(), domainId, profile || null, content, origin, 0, Date.now())
    } else {
      requireState(['approve', 'remove'].includes(operation))
      const query = operation === 'approve' ? 'UPDATE memories SET approved=1' : 'DELETE FROM memories'
      requireState(this.db.prepare(query + ' WHERE domain=? AND id=?').run(domainId, id).changes === 1)
    }
  }
  flag(key, fallback) {
    const row = this.db.prepare('SELECT value FROM flags WHERE key=?').get(key)
    return row ? JSON.parse(row.value) : fallback
  }
  setFlag(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO flags VALUES(?,?)').run(key, JSON.stringify(value))
  }
  integrity() {
    return (
      this.db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
      !this.db.prepare('PRAGMA foreign_key_check').get()
    )
  }
}
