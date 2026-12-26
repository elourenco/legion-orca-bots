// Índice de prévia das fontes externas. Fica fora do banco das equipes porque é descartável:
// apagar sources.sqlite só exige consultar a fonte de novo. Nada aqui chega a um worker.
import { DatabaseSync } from 'node:sqlite'
import { lstatSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digest, home, requireState } from './store.mjs'

const schema = 1
const kept = 2

function open(path) {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=1500; PRAGMA journal_mode=WAL')
    const { user_version: version } = db.prepare('PRAGMA user_version').get()
    if (version > schema) throw new Error('schema')
    db.exec(`
      CREATE TABLE IF NOT EXISTS generations (
        domain TEXT NOT NULL, source TEXT NOT NULL, generation INTEGER NOT NULL, meta TEXT NOT NULL,
        PRIMARY KEY(domain,source,generation)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS items (
        domain TEXT NOT NULL, source TEXT NOT NULL, generation INTEGER NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(domain,source,generation,key)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS texts (domain TEXT NOT NULL, hash TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(domain,hash)) WITHOUT ROWID;
      PRAGMA user_version=${schema}`)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export class SourceIndex {
  constructor(folder = home) {
    if (folder === ':memory:') { this.db = open(':memory:'); return }
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const path = join(folder, 'sources.sqlite')
    const link = lstatSync(path, { throwIfNoEntry: false })
    requireState(!link || (link.isFile() && link.nlink === 1), 'storage')
    try { this.db = open(path) } catch (error) {
      // Só um arquivo ilegível ou de outro formato é refeito. Banco ocupado é uma falha passageira.
      if (/lock|busy/i.test(error.message)) throw new Error('busy')
      for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
      this.db = open(path)
    }
  }
  close() { this.db.close() }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  current(domain, source, back = 0) {
    const row = this.db.prepare('SELECT generation, meta FROM generations WHERE domain=? AND source=? ORDER BY generation DESC LIMIT 1 OFFSET ?').get(domain, source, back)
    return row ? { generation: row.generation, ...JSON.parse(row.meta) } : null
  }
  /** Publica uma geração inteira. Quem começou sobre outra geração perde: resposta atrasada não substitui a mais nova. */
  publish(domain, index, expected) {
    const { items, bodies, ...meta } = index
    const rows = items.map(item => [item.key, JSON.stringify(item)])
    return this.atomic(() => {
      requireState((this.current(domain, index.source)?.generation ?? 0) === expected, 'conflict')
      const generation = expected + 1
      this.db.prepare('INSERT INTO generations VALUES(?,?,?,?)').run(domain, index.source, generation,
        JSON.stringify({ ...meta, at: Date.now(), count: rows.length }))
      const item = this.db.prepare('INSERT INTO items VALUES(?,?,?,?,?)')
      for (const [key, body] of rows) item.run(domain, index.source, generation, key, body)
      const text = this.db.prepare('INSERT OR IGNORE INTO texts VALUES(?,?,?)')
      for (const [hash, body] of bodies) text.run(domain, hash, body)
      for (const table of ['items', 'generations']) this.db.prepare(`DELETE FROM ${table} WHERE domain=? AND source=? AND generation<=?`).run(domain, index.source, generation - kept)
      this.db.prepare(`DELETE FROM texts WHERE domain=? AND hash NOT IN
        (SELECT json_extract(body,'$.hash') FROM items WHERE domain=? AND json_extract(body,'$.hash') IS NOT NULL)`).run(domain, domain)
      return generation
    })
  }
  items(domain, source, generation) {
    return this.db.prepare('SELECT body FROM items WHERE domain=? AND source=? AND generation=? ORDER BY key').all(domain, source, generation).map(row => JSON.parse(row.body))
  }
  // Quantas skills há em cada estado, sem carregar o conteúdo de nenhuma.
  tally(domain, source, generation) {
    return Object.fromEntries(this.db.prepare(`SELECT json_extract(body,'$.state') AS state, count(*) AS n FROM items
      WHERE domain=? AND source=? AND generation=? AND json_extract(body,'$.kind')='skill' GROUP BY 1`).all(domain, source, generation).map(row => [row.state, row.n]))
  }
  item(domain, source, generation, key) {
    const row = this.db.prepare('SELECT body FROM items WHERE domain=? AND source=? AND generation=? AND key=?').get(domain, source, generation, key)
    return row ? JSON.parse(row.body) : null
  }
  text(domain, hash) {
    const row = this.db.prepare('SELECT body FROM texts WHERE domain=? AND hash=?').get(domain, hash)
    if (!row) return null
    requireState(digest(row.body) === hash, 'integrity')
    return row.body
  }
  purge(domain) {
    this.atomic(() => { for (const table of ['items', 'texts', 'generations']) this.db.prepare(`DELETE FROM ${table} WHERE domain=?`).run(domain) })
  }
}
