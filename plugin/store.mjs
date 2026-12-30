import { itemProgress } from './item-progress.mjs'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chmodSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { overlaps } from './routes.mjs'
import { targetDomainFields } from './targets.mjs'
import { defaultHostLimit, validTeamLimit } from './capacity.mjs'

export const home = join(homedir(), '.orca', 'legion')
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const auditHash = (prev, at, domain, job, action, detail) => createHash('sha256').update([prev, at, domain, job ?? '', action, detail].join('\n')).digest('hex')
export function requireState(condition, message = 'context') {
  if (!condition) throw new Error(message)
}

/** Cópia consistente do banco, com WAL incluído, conferida antes de ser aceita. */
export function backupState(folder = home) {
  return db => {
    const target = join(folder, 'backups')
    mkdirSync(target, { recursive: true, mode: 0o700 })
    const path = join(target, `state-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.sqlite`)
    const picture = source => ['domains', 'versions', 'jobs', 'claims', 'memories', 'flags', 'receipts', 'document_publications', 'document_bodies']
      .map(table => source.prepare(`SELECT count(*) AS n FROM ${table}`).get().n)
      .concat(source.prepare('PRAGMA user_version').get().user_version)
    try {
      db.prepare('VACUUM INTO ?').run(path)
      chmodSync(path, 0o600)
      const copy = new DatabaseSync(path, { readOnly: true })
      try {
        requireState(copy.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
          !copy.prepare('PRAGMA foreign_key_check').get() && digest(picture(copy)) === digest(picture(db)), 'storage')
      } finally { copy.close() }
    } catch {
      rmSync(path, { force: true })
      throw new Error('storage')
    }
    return path
  }
}

const skillDomainFormat = 'legion-project-skills-v1'
const hasProjectSkills = domain => [...(domain.profiles ?? []), ...(domain.draftProfiles ?? [])]
  .some(profile => profile.projectSkills?.length)
const boundDomainFormat = 'legion-mcp-bindings-v1'
const hasBindings = domain => [...(domain.profiles ?? []), ...(domain.draftProfiles ?? [])]
  .some(profile => profile.mcpBindings?.length)
const targetDomainFormat = 'legion-targets-v2'
const schemaVersion = db => db.prepare('PRAGMA user_version').get().user_version
const targetSchema = 2
const sourceSchema = 3
const fencedTables = ['domains', 'versions', 'jobs', 'claims', 'memories', 'flags', 'receipts']

function readValue(row) {
  requireState(row)
  const value = JSON.parse(row.body)
  requireState(digest(value) === row.hash, 'integrity')
  return value
}

function domainFormat(value) {
  if (hasProjectSkills(value)) return skillDomainFormat
  if (hasBindings(value)) return boundDomainFormat
  return value.targets ? targetDomainFormat : undefined
}

function domainBody(value) {
  const format = domainFormat(value)
  return format ? { format, domain: value } : value
}

function readDomainValue(row) {
  requireState(row)
  const body = JSON.parse(row.body)
  const value = body?.format ? body.domain : body
  requireState(value && digest(value) === row.hash && body.format === domainFormat(value), 'integrity')
  return value
}

// Older connections may have opened the previous schema just before this change.
// SQLite reparses their writes and cannot resolve this function, so they stop before dispatching.
function fence(db, name, version) {
  for (const table of fencedTables) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS legion_${name}_${table}_${operation.toLowerCase()}
        BEFORE ${operation} ON ${table} BEGIN SELECT legion_${name}_v${version}(); END`)
    }
  }
  db.exec(`PRAGMA user_version=${version}`)
}

function requireSettled(db) {
  const unresolved = db.prepare(`
    SELECT 1 FROM claims
    UNION ALL
    SELECT 1 FROM jobs
    WHERE jobs.state = 'unknown'
      OR (json_type(jobs.body, '$.start') = 'object'
        AND coalesce(json_extract(jobs.body, '$.runId'), '') = '')
      OR EXISTS (
        SELECT 1 FROM json_each(jobs.body, '$.nodes') AS node
        WHERE json_extract(node.value, '$.state') IN ('starting', 'running', 'stopping', 'unknown')
          OR EXISTS (
            SELECT 1 FROM json_each(node.value, '$.attempts') AS attempt
            WHERE json_extract(attempt.value, '$.state') IN ('starting', 'running', 'stopping', 'unknown')
              OR coalesce(json_extract(attempt.value, '$.end'), 0) <= 0
              OR json_extract(attempt.value, '$.applying') = 1
          )
      )
      OR EXISTS (
        SELECT 1 FROM json_each(jobs.body, '$.messages') AS message
        WHERE json_extract(message.value, '$.state') = 'sending'
      )
    LIMIT 1
  `).get()
  requireState(!unresolved, 'migrationBusy')
}

function guardTargetWrites(db) {
  requireSettled(db)
  fence(db, 'targets', targetSchema)
}

// Conteúdo aprovado, seleções e manifestos só crescem. Corrigir é publicar uma linha nova.
const sourceTables = `
  CREATE TABLE source_contents (
    domain TEXT NOT NULL REFERENCES domains(id), hash TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(domain,hash)
  ) WITHOUT ROWID;
  CREATE TABLE source_approvals (
    id TEXT PRIMARY KEY, domain TEXT NOT NULL REFERENCES domains(id), source TEXT NOT NULL, item TEXT NOT NULL, body TEXT NOT NULL,
    hash TEXT NOT NULL, created INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX source_approval_list ON source_approvals(domain,source,item,created);
  CREATE TABLE source_revocations (
    approval TEXT PRIMARY KEY REFERENCES source_approvals(id), domain TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE source_selections (
    domain TEXT NOT NULL REFERENCES domains(id), version INTEGER NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(domain,version)
  ) WITHOUT ROWID;
  CREATE TABLE delivery_skills (
    job TEXT PRIMARY KEY REFERENCES jobs(id), domain TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE delivery_step_skills (
    job TEXT NOT NULL REFERENCES delivery_skills(job), step TEXT NOT NULL, target TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL,
    created INTEGER NOT NULL, PRIMARY KEY(job,step,target)
  ) WITHOUT ROWID;
  CREATE TABLE learning_proposals (
    id TEXT PRIMARY KEY, domain TEXT NOT NULL REFERENCES domains(id), state TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL
  ) WITHOUT ROWID;`
const immutableTables = {
  source_contents: ['domain', 'hash'], source_approvals: ['id'], source_revocations: ['approval'], source_selections: ['domain', 'version'],
  delivery_skills: ['job'], delivery_step_skills: ['job', 'step', 'target'],
}

function collision(existing, next) {
  if (!existing.startsWith('w:') && !next.startsWith('w:')) return false
  const left = existing.slice(2),
    right = next.slice(2)
  if (left.startsWith('asset:') && right.startsWith('asset:')) return overlaps(left, right)
  // Um projeto dentro da pasta de outro divide os mesmos arquivos.
  if (left.startsWith('checkout:') && right.startsWith('checkout:')) return (left + '/').startsWith(right + '/') || (right + '/').startsWith(left + '/')
  return left === right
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
      this.folder = realpathSync(folder)
      folder = join(this.folder, 'state.sqlite')
      try {
        const file = lstatSync(folder)
        requireState(file.isFile() && file.nlink === 1, 'storage')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    const db = (this.db = new DatabaseSync(folder))
    // Reading user_version can already contend with another connection recovering the WAL.
    db.exec('PRAGMA busy_timeout=1500')
    const version = schemaVersion(db)
    if (version > sourceSchema) {
      db.close()
      throw new Error('integrity')
    }
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL')
    db.function('legion_targets_v2', () => 1)
    db.function('legion_sources_v3', () => 1)
    const watermark = db.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='delivery_changes_domains_update'"
    ).get()
    const documentSchema = db.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='document_bodies_no_replace'"
    ).get()
    const hasFence = version === 1 && db.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='legion_targets_domains_insert'"
    ).get()
    if (version === 0 || !watermark || hasFence || !documentSchema) this.atomic(() => {
      const current = schemaVersion(db)
      requireState(current <= sourceSchema, 'integrity')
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
      CREATE TABLE IF NOT EXISTS delivery_changes (
        domain TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS native_run ON jobs(json_extract(body,'$.runId'));
      CREATE UNIQUE INDEX IF NOT EXISTS native_item ON jobs(json_extract(body,'$.item.uid'));
      CREATE TABLE IF NOT EXISTS document_publications (
        job TEXT NOT NULL REFERENCES jobs(id), revision INTEGER NOT NULL CHECK (revision > 0),
        step TEXT NOT NULL, attempt TEXT NOT NULL, manifest TEXT NOT NULL, hash TEXT NOT NULL,
        PRIMARY KEY(job,revision), UNIQUE(job,step,attempt)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS document_bodies (
        job TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('spec','plan')),
        markdown TEXT NOT NULL, PRIMARY KEY(job,revision,kind),
        FOREIGN KEY(job,revision) REFERENCES document_publications(job,revision)
      ) WITHOUT ROWID;
      `)
      if (current === 0) db.exec('PRAGMA user_version=1')
      if (current < targetSchema && hasFence) db.exec('PRAGMA user_version=2')
      // A watermark per domain bounds storage by the number of teams. Triggers
      // observe older coordinators too and roll back with the change they signal.
      for (const [table, domain] of [['jobs', 'NEW.domain'], ['domains', 'NEW.id']]) {
        for (const operation of ['INSERT', 'UPDATE']) {
          db.exec(`CREATE TRIGGER IF NOT EXISTS delivery_changes_${table}_${operation}
            AFTER ${operation} ON ${table} BEGIN
              INSERT INTO delivery_changes(domain, sequence)
              VALUES (${domain}, (SELECT coalesce(max(sequence), 0) + 1 FROM delivery_changes))
              ON CONFLICT(domain) DO UPDATE SET sequence=excluded.sequence;
            END`)
        }
      }
      for (const table of ['document_publications', 'document_bodies']) {
        for (const action of ['UPDATE', 'DELETE']) {
          db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${action.toLowerCase()}
            BEFORE ${action} ON ${table} BEGIN SELECT raise(ABORT, 'immutable document'); END`)
        }
      }
      db.exec(`CREATE TRIGGER IF NOT EXISTS document_publications_no_replace
        BEFORE INSERT ON document_publications WHEN EXISTS (
          SELECT 1 FROM document_publications WHERE job=NEW.job
            AND (revision=NEW.revision OR (step=NEW.step AND attempt=NEW.attempt))
        ) BEGIN SELECT raise(ABORT, 'immutable document'); END;
        CREATE TRIGGER IF NOT EXISTS document_bodies_no_replace
        BEFORE INSERT ON document_bodies WHEN EXISTS (
          SELECT 1 FROM document_bodies WHERE job=NEW.job AND revision=NEW.revision AND kind=NEW.kind
        ) BEGIN SELECT raise(ABORT, 'immutable document'); END`)
    })
    this.deliveryChangeRows = db.prepare(`SELECT domain, sequence, stamp.latestJob
      FROM (SELECT (SELECT value FROM flags WHERE key='latestJob') AS latestJob) AS stamp
      LEFT JOIN delivery_changes ON sequence > ? ORDER BY sequence`)
    // Trilha de auditoria: tabela à parte, só de acréscimo, com cada registro preso ao anterior pelo hash.
    // Não muda a versão do formato: uma versão anterior do plugin abre o banco e simplesmente não a lê.
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='audit'").get()) this.atomic(() => db.exec(`
      CREATE TABLE IF NOT EXISTS audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, domain TEXT NOT NULL, job TEXT,
        action TEXT NOT NULL, detail TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS audit_list ON audit(domain, seq DESC);
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT raise(ABORT, 'immutable audit'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT raise(ABORT, 'immutable audit'); END;
    `))
  }
  // Registra quem pediu o quê. Só identificadores, revisões e nomes entram: nunca texto livre nem conteúdo.
  audit(domain, action, detail = {}, job = null) {
    const write = () => {
      const prev = this.db.prepare('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1').get()?.hash ?? ''
      const at = Date.now(), body = JSON.stringify(detail)
      this.db.prepare('INSERT INTO audit(at,domain,job,action,detail,prev,hash) VALUES(?,?,?,?,?,?,?)')
        .run(at, domain, job, action, body, prev, auditHash(prev, at, domain, job, action, body))
    }
    // O hash anterior e a gravação precisam da mesma transação, senão dois processos encadeiam no mesmo registro.
    if (this.db.isTransaction) write()
    else this.atomic(write)
  }
  auditTrail(domain, { limit = 100, job = null } = {}) {
    return this.db.prepare('SELECT seq,at,job,action,detail FROM audit WHERE domain=? AND (? IS NULL OR job=?) ORDER BY seq DESC LIMIT ?')
      .all(domain, job, job, Math.min(Math.max(1, limit), 1000)).map(row => ({ ...row, detail: JSON.parse(row.detail) }))
  }
  // Refaz a cadeia inteira. Um registro alterado, removido ou inserido no meio quebra o hash a partir dali.
  auditCheck() {
    let prev = '', count = 0
    for (const row of this.db.prepare('SELECT seq,at,domain,job,action,detail,prev,hash FROM audit ORDER BY seq').iterate()) {
      if (row.prev !== prev || row.hash !== auditHash(row.prev, row.at, row.domain, row.job, row.action, row.detail)) return { ok: false, count, brokenAt: row.seq }
      prev = row.hash
      count++
    }
    return { ok: true, count }
  }
  close() {
    this.db.close()
  }
  sourcesReady() {
    return schemaVersion(this.db) >= sourceSchema
  }
  // Só roda por pedido explícito. O backup é conferido antes, e qualquer gravação feita nesse meio-tempo
  // cancela a troca: a cópia guardada precisa ser exatamente o estado anterior.
  enableSources(backup) {
    if (this.sourcesReady()) return { enabled: true, backup: null }
    const stamp = () => this.db.prepare('PRAGMA data_version').get().data_version
    const before = stamp()
    const settled = () => {
      requireSettled(this.db)
      // Uma publicação em andamento pode ter efeito externo sem confirmação.
      requireState(!this.db.prepare("SELECT 1 FROM jobs WHERE json_type(body,'$.publicationLock')='object' LIMIT 1").get(), 'migrationBusy')
    }
    settled()
    const saved = backup?.(this.db) ?? null
    this.atomic(() => {
      if (this.sourcesReady()) return
      requireState(stamp() === before, 'busy')
      settled()
      this.db.exec(sourceTables)
      for (const [table, keys] of Object.entries(immutableTables)) {
        for (const action of ['UPDATE', 'DELETE']) {
          this.db.exec(`CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table}
            BEGIN SELECT raise(ABORT, 'immutable source'); END`)
        }
        this.db.exec(`CREATE TRIGGER ${table}_no_replace BEFORE INSERT ON ${table} WHEN EXISTS (
          SELECT 1 FROM ${table} WHERE ${keys.map(key => `${key}=NEW.${key}`).join(' AND ')}
        ) BEGIN SELECT raise(ABORT, 'immutable source'); END`)
      }
      fence(this.db, 'sources', sourceSchema)
    })
    return { enabled: true, backup: saved }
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
  receipt(action) {
    requireState(typeof action.requestId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(action.requestId))
    const prior = this.db.prepare('SELECT * FROM receipts WHERE id=?').get(action.requestId)
    if (!prior) return
    requireState(prior.fingerprint === digest(action), 'conflict')
    return JSON.parse(prior.reply)
  }
  once(action, fn) {
    return this.atomic(() => {
      const prior = this.receipt(action)
      if (prior !== undefined) return prior
      const fingerprint = digest(action)
      const reply = fn()
      requireState(!reply?.then, 'storage')
      this.db
        .prepare('INSERT INTO receipts VALUES(?,?,?)')
        .run(action.requestId, fingerprint, JSON.stringify(reply))
      return reply
    })
  }
  // Equipes excluídas saem das listas, mas as revisões e entregas continuam no
  // banco: os documentos publicados são imutáveis e o histórico serve de auditoria.
  deletedDomains() {
    const ids = this.flag('deletedDomains', [])
    return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [])
  }
  list() {
    const deleted = this.deletedDomains()
    return this.db.prepare('SELECT id,revision,bot as botId,name,workspace FROM domains ORDER BY name,id').all()
      .filter(row => !deleted.has(row.id))
  }
  // Exclui a equipe: grava uma última revisão sem bot, libera o vínculo e tira a
  // equipe das listas. Recusa com entregas em andamento ou sessões reservadas.
  deleteDomain({ id, revision, requestId }) {
    return this.once({ requestId, type: 'deleteDomain', id, revision }, () => {
      const row = this.db.prepare('SELECT revision FROM domains WHERE id=?').get(id)
      const deleted = this.deletedDomains()
      requireState(row && row.revision === revision && !deleted.has(id), 'conflict')
      requireState(!this.db.prepare('SELECT 1 FROM claims WHERE domain=? LIMIT 1').get(id), 'busy')
      requireState(!this.db.prepare(
        "SELECT 1 FROM jobs WHERE domain=? AND state NOT IN ('done','cancelled') LIMIT 1").get(id), 'busy')
      const current = this.domain(id, revision)
      const saved = { ...current, revision: revision + 1, botId: '', botName: '', updatedAt: Date.now() }
      const body = domainBody(saved)
      this.db.prepare('UPDATE domains SET revision=?, bot=NULL WHERE id=?').run(saved.revision, id)
      this.db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)')
        .run(id, saved.revision, JSON.stringify(body), digest(saved), saved.updatedAt)
      this.db.prepare('DELETE FROM memories WHERE domain=?').run(id)
      // As propostas de aprendizado saem com a equipe. Aprovações e manifestos ficam para o histórico das entregas.
      if (this.sourcesReady()) this.db.prepare('DELETE FROM learning_proposals WHERE domain=?').run(id)
      this.clearFlag('sources:' + id)
      this.clearFlag('codeIndex:' + id)
      this.setFlag('deletedDomains', [...deleted, id])
      const navigation = this.flag('navigation', null)
      if (navigation?.domainId === id) this.db.prepare("DELETE FROM flags WHERE key='navigation'").run()
      return { id, revision: saved.revision, deleted: true }
    })
  }
  domain(id, revision = null) {
    return readDomainValue(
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
  selectedTeamReceipt(requestId) {
    const row = this.db.prepare('SELECT reply FROM receipts WHERE id=?').get(requestId)
    if (!row) return null
    const { id, revision } = JSON.parse(row.reply)
    return this.domain(id, revision)
  }
  saveDomain(value, requestId, submitted = value) {
    requireState(validTeamLimit(value.settings?.parallel), 'setup')
    // A primeira gravação com alvos fecha o banco para as versões antigas e não tem volta.
    // Antes dela fica uma cópia conferida do estado anterior, para quem precisar restaurar.
    if (value.targets !== undefined && this.folder && !this.db.isTransaction && schemaVersion(this.db) < targetSchema) {
      requireSettled(this.db)
      const path = backupState(this.folder)(this.db)
      this.setFlag('backup:schema-' + targetSchema, { path, at: Date.now(), from: schemaVersion(this.db) })
    }
    const { id, revision } = this.once({ requestId, type: 'domain', value: submitted }, () => {
      const id = value.id || randomUUID()
      const prev = this.db.prepare('SELECT revision,bot FROM domains WHERE id=?').get(id)
      requireState(value.id ? prev?.revision === value.revision : value.revision === 0, 'conflict')
      const revision = value.revision + 1
      const bot = value.botId || null
      requireState(!this.deletedDomains().has(id), 'conflict')
      requireState(!prev?.bot || prev.bot === bot, 'binding')
      requireState(!bot || !this.db.prepare('SELECT 1 FROM domains WHERE bot=? AND id<>?').get(bot, id), 'binding')
      const deleted = this.deletedDomains()
      requireState(
        !this.db
          .prepare('SELECT id FROM domains WHERE name=? COLLATE NOCASE AND workspace=? AND id<>?')
          .all(value.name, value.workspace, id)
          .some(row => !deleted.has(row.id)),
        'conflict'
      )
      if (value.targets !== undefined) {
        const context = targetDomainFields(value.targets, value.projectGroupId)
        requireState(value.workspace === context.workspace && Array.isArray(value.repos) &&
          value.repos.length === context.repos.length && value.repos.every((alias, index) => alias === context.repos[index]),
        'target')
        if (schemaVersion(this.db) < targetSchema) guardTargetWrites(this.db)
      } else requireState(value.projectGroupId === undefined, 'target')
      const saved = { ...value, id, revision, updatedAt: Date.now() }
      // Keep the payload hash used by history and restoration. An old reader
      // hashes the envelope itself and therefore rejects this revision.
      const body = domainBody(saved)
      this.db
        .prepare(
          `INSERT INTO domains VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        revision=excluded.revision,bot=excluded.bot,name=excluded.name,workspace=excluded.workspace`
        )
        .run(id, revision, bot, value.name, value.workspace)
      this.db
        .prepare('INSERT INTO versions VALUES(?,?,?,?,?)')
        .run(id, revision, JSON.stringify(body), digest(saved), saved.updatedAt)
      this.audit(id, 'team:save', { revision, hash: digest(saved) })
      return { id, revision }
    })
    return this.domain(id, revision)
  }
  job(domain, id) {
    return readValue(this.db.prepare('SELECT body,hash FROM jobs WHERE id=? AND domain=?').get(id, domain))
  }
  jobForItem(uid) {
    const row = this.db.prepare("SELECT body,hash FROM jobs WHERE json_extract(body,'$.item.uid')=?").get(uid)
    return row ? readValue(row) : null
  }
  // `since` e `state` filtram o histórico: encerradas a partir de um instante, com um resultado.
  jobs(domain, { before = null, closed = false, since = null, state = null } = {}) {
    return this.db
      .prepare(
        `SELECT body,hash FROM jobs WHERE domain=?
      AND (state IN ('done','cancelled'))=? AND (? IS NULL OR (updated,id)<(?,?))
      AND (? IS NULL OR updated>=?) AND (? IS NULL OR state=?)
      ORDER BY updated DESC,id DESC LIMIT 51`
      )
      .all(domain, +closed, before?.at ?? null, before?.at ?? null, before?.id ?? '', since, since, state, state)
      .map(readValue)
  }
  // Todas as entregas da equipe mexidas desde um instante, abertas ou não: base do consumo por período e do painel geral.
  jobsSince(domain, since, limit = 2000) {
    return this.db.prepare('SELECT body,hash FROM jobs WHERE domain=? AND updated>=? ORDER BY updated DESC,id DESC LIMIT ?')
      .all(domain, since, limit).map(readValue)
  }
  deliveryChanges(after) {
    const rows = this.deliveryChangeRows.all(after)
    return {
      domains: rows[0].domain ? rows.map(row => row.domain) : [],
      sequence: rows.at(-1).sequence ?? after,
      latestJob: rows[0].latestJob,
    }
  }
  put(job) {
    if (job.intake?.ownsItem) job.itemProgress = itemProgress(job)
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
  hostLimit() {
    return this.flag('hostLimit', defaultHostLimit)
  }
  sessionUsage() {
    const teams = this.db.prepare('SELECT domain, count(*) AS used FROM claims GROUP BY domain').all()
    return {
      used: teams.reduce((total, team) => total + team.used, 0),
      byTeam: new Map(teams.map(team => [team.domain, team.used])),
    }
  }
  // Reservations survive a process crash. Release only after evidence of settlement.
  // The claim and the updated job must commit in the same write transaction.
  reserve(job, attempt, locks, limit) {
    requireState(this.db.isTransaction !== false, 'storage')
    requireState(validTeamLimit(limit), 'setup')
    let slots = this.db.prepare('SELECT id, job, domain, locks FROM claims').all()
    const full = () =>
      slots.length >= this.hostLimit() ||
      slots.filter(s => s.domain === job.domainId).length >= limit ||
      slots.filter(s => s.job === job.id).length >= job.limit ||
      slots.some(s => JSON.parse(s.locks).some(existing => locks.some(next => collision(existing, next))))
    if (full()) {
      // Antes de recusar, solte as reservas cuja tentativa já terminou: elas seguram a fila sem ninguém trabalhando.
      const live = this.liveAttempts()
      const stale = slots.filter(s => !live.has(s.id))
      if (!stale.length) return false
      for (const s of stale) this.release(s.id)
      slots = slots.filter(s => live.has(s.id))
      if (full()) return false
    }
    this.db.prepare('INSERT INTO claims VALUES(?,?,?,?)').run(attempt, job.id, job.domainId, JSON.stringify(locks))
    return true
  }
  release(attempt) {
    this.db.prepare('DELETE FROM claims WHERE id=?').run(attempt)
  }
  // Tentativas que ainda podem ter um worker: as únicas que justificam uma reserva ou um retrato do checkout.
  liveAttempts() {
    return new Set(this.db.prepare(`
      SELECT json_extract(attempt.value, '$.id') AS id FROM jobs, json_each(jobs.body, '$.nodes') AS node,
        json_each(node.value, '$.attempts') AS attempt
      WHERE json_extract(attempt.value, '$.state') IN ('starting', 'running', 'stopping', 'unknown')
        OR coalesce(json_extract(attempt.value, '$.end'), 0) <= 0
    `).all().map(row => row.id))
  }
  // Reserva cuja tentativa já terminou, ou cuja entrega não existe mais: ocupa vaga sem ninguém trabalhando.
  orphanClaims(domain) {
    const live = this.liveAttempts()
    return this.db.prepare('SELECT id, job FROM claims WHERE domain=?').all(domain).filter(row => !live.has(row.id))
  }
  orphanFlags() {
    const live = this.liveAttempts()
    return this.db.prepare("SELECT key FROM flags WHERE key LIKE 'scope:%'").all().map(row => row.key)
      .filter(key => !live.has(key.slice('scope:'.length)))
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
  clearFlag(key) {
    this.db.prepare('DELETE FROM flags WHERE key=?').run(key)
  }
  integrity() {
    return (
      this.db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
      !this.db.prepare('PRAGMA foreign_key_check').get()
    )
  }
}
