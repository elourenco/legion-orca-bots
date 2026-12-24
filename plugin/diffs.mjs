// Os diffs da revisão ficam em uma tabela própria, por conteúdo. O registro da entrega guarda só o resumo de
// cada arquivo: ele é relido e regravado a cada passo e não pode crescer com o tamanho da mudança.
import { digest, requireState } from './store.mjs'
import { parseDiff } from './review-model.mjs'

const ready = new WeakSet()
function schema(store) {
  if (ready.has(store)) return
  store.db.exec('CREATE TABLE IF NOT EXISTS review_diffs(job TEXT NOT NULL, hash TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(job,hash)) WITHOUT ROWID')
  if (!store.db.isTransaction) ready.add(store)
}

// Entregas anteriores trazem o diff no próprio arquivo e continuam valendo.
export const diffHash = file => file.hash ?? digest(file.diff)

export function saveDiffs(store, jobId, files) {
  schema(store)
  const insert = store.db.prepare('INSERT OR IGNORE INTO review_diffs VALUES(?,?,?)')
  return files.map(({ path, diff }) => {
    const hash = digest(diff), { kind, added, removed, rows } = parseDiff(diff)
    insert.run(jobId, hash, diff)
    return { path, hash, kind, added, removed, rows: rows.length }
  })
}

export function readDiffs(store, jobId, hashes) {
  requireState(Array.isArray(hashes) && hashes.length <= 400 && hashes.every(hash => /^[0-9a-f]{64}$/.test(hash)), 'setup')
  schema(store)
  const read = store.db.prepare('SELECT body FROM review_diffs WHERE job=? AND hash=?')
  return Object.fromEntries(hashes.flatMap(hash => {
    const row = read.get(jobId, hash)
    return row ? [[hash, row.body]] : []
  }))
}
