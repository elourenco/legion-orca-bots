// O raio-x de um projeto: o que o índice da equipe sabe dele. Só leitura, direto do banco do CodeGraph na versão fixada.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { proposals } from './learning.mjs'
import { readPreferences } from './source-store.mjs'

const limits = { used: 5, pool: 60, notes: 4 }
const verbs = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ALL']
const testPath = /(?:^|\/)(?:tests?|__tests__|e2e|specs?|tests?-[^/]+|[^/]+-tests?)\/|\.(?:test|spec)\.[^/]+$/i
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** `folder` é a primeira pasta do caminho: o nome do projeto dentro do índice. */
export function projectFacts(team, folder) {
  const path = join(team, '.codegraph', 'codegraph.db')
  if (!existsSync(path)) return null
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1500')
    // Um intervalo de texto em vez de LIKE: usa o índice do banco e não interpreta % nem _ do nome.
    const from = folder + '/', to = folder + '0'
    const kinds = Object.fromEntries(db.prepare('SELECT kind, count(*) AS n FROM nodes WHERE file_path >= ? AND file_path < ? GROUP BY kind').all(from, to).map(row => [row.kind, row.n]))
    const count = (...names) => names.reduce((sum, name) => sum + (kinds[name] ?? 0), 0)
    const routes = db.prepare("SELECT name FROM nodes WHERE kind='route' AND file_path >= ? AND file_path < ?").all(from, to).map(row => row.name.split(' ')[0].toUpperCase())
    const methods = verbs.map(method => ({ method, n: routes.filter(name => name === method).length })).filter(row => row.n)
    const used = db.prepare(`SELECT b.name, b.kind, b.file_path AS file, b.start_line AS line, count(DISTINCT a.file_path) AS n
      FROM nodes b JOIN edges e ON e.target = b.id JOIN nodes a ON a.id = e.source
      WHERE b.file_path >= ? AND b.file_path < ? AND b.kind IN ('function','method','class','struct','interface','component')
        AND e.kind IN ('calls','references','instantiates','implements','extends') AND a.file_path >= ? AND a.file_path < ? AND a.file_path <> b.file_path
      GROUP BY b.id ORDER BY n DESC, b.name LIMIT ?`).all(from, to, from, to, limits.pool)
      .map(row => ({ ...row, file: row.file.slice(from.length) })).filter(row => !testPath.test(row.file) && row.n > 1).slice(0, limits.used)
    return { functions: count('function', 'method', 'component'), classes: count('class', 'struct'), interfaces: count('interface'),
      routes: methods.reduce((sum, row) => sum + row.n, 0), screens: routes.length - methods.reduce((sum, row) => sum + row.n, 0), methods, used }
  } finally { db.close() }
}

/** O que a equipe já decidiu ou aprendeu sobre o projeto. A memória é da equipe: entra a que cita o nome dele. */
export function projectNotes(store, domain, project) {
  const names = [...new Set([project.name, project.folder].map(plain))]
  const cites = text => names.some(name => plain(text).split(/[^\p{L}\p{N}_.-]+/u).map(word => word.replace(/^[.-]+|[.-]+$/g, '')).includes(name) || (name.includes(' ') && plain(text).includes(name)))
  const learned = store.sourcesReady() && readPreferences(store, domain.id).learning
    ? proposals(store, domain.id).filter(row => row.state === 'approved' && row.targetKey === project.key).map(row => ({ kind: 'learned', text: row.summary, at: row.updated })) : []
  const memories = store.memories(domain.id).filter(row => row.approved && cites(row.content + ' ' + row.origin)).map(row => ({ kind: 'memory', text: row.content, at: row.created }))
  const all = [...memories, ...learned].sort((a, b) => b.at - a.at)
  return { total: all.length, rows: all.slice(0, limits.notes) }
}
