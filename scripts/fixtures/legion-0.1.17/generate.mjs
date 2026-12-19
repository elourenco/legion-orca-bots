import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

// Executar com uma árvore extraída da revisão bb2f5d07, nunca com a instalação ativa.
assert.equal(process.argv.length, 3, 'Informe o diretório da árvore de referência')
const base = resolve(process.argv[2])
const manifest = JSON.parse(await readFile(join(base, 'orca-plugin.json'), 'utf8'))
assert.equal(manifest.version, '0.1.17')
const load = name => import(pathToFileURL(join(base, 'plugin', `${name}.mjs`)))
const [{ Store }, { newDomain }, { createExecution, claimStep, event, latest }, { inJob, leadReport }, { registerDrafts }] =
  await Promise.all(['store', 'domains', 'executions', 'runtime', 'drafts'].map(load))
const folder = await mkdtemp(join(tmpdir(), 'legion-compat-generate-'))
const request = name => 'fixture-' + name
try {
  const db = new Store(folder)
  try {
    Date.now = () => 1797472800000
    const domain = db.saveDomain(await newDomain({ name: 'Atlas', workspace: '/tmp/legion-compat', repos: ['web', 'api'] },
      { id: 'fixture-lead', name: 'Atlas Lead', agent: 'claude' }), request('domain'))
    domain.profiles.find(profile => profile.id === 'reviewer').soul = '# Revisão do Atlas\nConfira a compatibilidade do contrato.'
    const current = db.saveDomain(domain, request('customization'))
    const create = (key, title, settings) => {
      const result = createExecution(db, {
        domainId: current.id, domainRevision: current.revision, requestId: request(key),
        demand: { title, repos: ['web'], ...settings },
      })
      return inJob(db, current.id, result.id, job => {
        job.runId = 'run-' + result.id
        job.state = 'running'
      })
    }
    const decision = create('plan', 'Plano em revisão', { stage: 'entrega', local: true })
    leadReport(db, current.id, decision.id, {
      version: decision.version, stepId: 'plano', outcome: 'passed', summary: 'Plano revisado para web',
      requestId: request('lead-report'),
    })
    const recovery = create('recovery', 'Envio incerto', { stage: 'consulta', gap: true })
    claimStep(db, current.id, recovery.id, 'esclarecer', ['/tmp/legion-compat/web'], recovery.version)
    inJob(db, current.id, recovery.id, job => {
      const step = job.nodes.find(node => node.id === 'esclarecer')
      job.state = step.state = 'unknown'
      Object.assign(latest(step), { phase: 'dispatch', receipt: 'fixture-dispatch-request' })
      event(job, 'unknown', step, 'Reconciliar o envio antes de repetir.')
    })
    assert.equal(db.job(current.id, decision.id).decisions[0].state, 'open')
    assert.equal(db.db.prepare('SELECT count(*) n FROM claims').get().n, 1)
  } finally {
    db.close()
  }
  const stored = new Map()
  const handlers = {}
  registerDrafts({ host: { call: async (method, { key, value }) => {
    if (method === 'storage.get') return { value: structuredClone(stored.get(key) ?? null) }
    assert.equal(method, 'storage.set')
    stored.set(key, structuredClone(value))
    return { ok: true }
  } } }, (name, handler) => { handlers[name] = handler })
  await Promise.all([handlers.saveDraft({
    id: '', revision: 0, fields: { scope: 'group', grupo: 'Atlas legado', workspace: '/tmp/legion-compat', ui: 'web', repos: 'api' },
    selection: { orchestrator: 'fixture-lead', reviewer: 'fixture-reviewer' },
  }), handlers.saveDraft({
    id: '', revision: 0, fields: { scope: 'single', grupo: 'Norte', workspace: '/tmp/legion-compat-norte', ui: 'web' },
    selection: { reviewer: null },
  })])
  const sql = execFileSync('python3', ['-c', `
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
for line in db.iterdump():
    print(line)
print("PRAGMA user_version = %d;" % db.execute("PRAGMA user_version").fetchone()[0])
`, join(folder, 'state.sqlite')])
  await writeFile(new URL('state.sql', import.meta.url), sql)
  await writeFile(new URL('storage.json', import.meta.url), JSON.stringify(Object.fromEntries(stored), null, 2) + '\n')
} finally {
  await rm(folder, { recursive: true, force: true })
}
