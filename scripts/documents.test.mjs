import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { newDomain } from '../plugin/domains.mjs'
import { documentBody, documentHistory, documentPublication, maxDocumentBytes } from '../plugin/documents.mjs'
import { createExecution, userAction } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'

const exec = promisify(execFile)
const inputHash = text => createHash('sha256').update(text).digest('hex')
const spec = '# Especificação\r\n\r\n1. Fila única.\r\n'
const plan = '\uFEFF# Plano\n\n| Onde | O quê |\n| - | - |\n| Fila | Medir latência 🧪 |\n\n'

async function fixture(t, { folder = ':memory:', stage = 'entrega' } = {}) {
  const store = new Store(folder)
  t.after(() => store.close())
  const profile = { id: 'lead-documents', name: 'Orchestrator Documentos', agent: 'claude' }
  const base = await newDomain({ name: 'Documentos', workspace: '/tmp/fixture-legion', repos: ['app'] }, profile)
  const domain = store.saveDomain(base, randomUUID())
  const identity = { domainId: domain.id, jobId: null }
  const { id } = createExecution(store, {
    domainId: domain.id, domainRevision: domain.revision, source: 'chat', requestId: randomUUID(),
    chatId: 'home-document-fixture', demand: { title: 'Ler a demanda', stage, repos: ['app'], local: true },
  })
  identity.jobId = id
  inJob(store, domain.id, id, job => {
    job.start = {id:randomUUID()}
    job.runId = 'run-document-fixture'
    job.item = { number: 200, uid: 'item-document-fixture' }
  })
  const job = () => store.job(domain.id, id)
  const report = patch => ({ requestId: randomUUID(), version: job().version, stepId: stage === 'consulta' ? 'responder' : 'plano',
    outcome: 'passed', summary: 'Resumo original', ...patch })
  const action = (type, patch) => {
    const live = job()
    const decision = live.decisions.at(-1)
    return { ...identity, requestId: randomUUID(), version: live.version, decisionId: decision.id,
      stepId: decision.stepId, scope: decision.scope, type, source: 'panel', confirmed: true, ...patch }
  }
  const accept = input => leadReport(store, domain.id, id, input)
  return { store, identity, job, report, action, accept }
}

test('publica o par exato e a decisão na mesma revisão; ajustes preservam a anterior e exigem confirmação do painel', async t => {
  const f = await fixture(t)
  const action1 = f.report({ documents: { spec, plan } })
  const reply = f.accept(action1)
  const job1 = f.job()
  const decision1 = job1.decisions.at(-1)
  const revision1 = { ...f.identity, revision: 1 }
  assert.deepEqual(f.accept(action1), reply)
  assert.throws(() => f.accept({ ...action1, documents: { plan: '# Outro' } }), /conflict/)
  assert.equal(documentBody(f.store, { ...revision1, kind: 'spec' }), spec)
  assert.equal(documentBody(f.store, { ...revision1, kind: 'plan' }), plan)
  assert.deepEqual(reply.documents, documentPublication(f.store, revision1))
  assert.deepEqual(reply.documents.documents.map(doc => doc.bytes), [Buffer.byteLength(spec), Buffer.byteLength(plan)])
  assert.deepEqual(decision1.documentHashes, { spec: inputHash(spec), plan: inputHash(plan) })
  assert.equal(decision1.documentRevision, 1)
  assert.equal(job1.nodes.find(step => step.id === 'plano').result.summary, 'Resumo original')
  assert.doesNotMatch(JSON.stringify(job1), /Medir latência|Fila única/)
  assert.throws(() => userAction(f.store, f.action('approve', { source: 'chat' })), /permission/)
  assert.equal(f.job().approval, undefined)
  userAction(f.store, f.action('adjust', { note: 'Remover a especificação desta revisão.' }))
  assert.equal(f.job().documents, undefined)
  assert.throws(() => f.accept(f.report()), /setup/)
  const revision2 = { ...f.identity, revision: 2 }
  const plan2 = '# Plano atualizado\n\nNovo conteúdo\n'
  f.accept(f.report({ documents: { spec, plan: plan2 } }))
  const [old, fresh] = f.job().decisions
  assert.equal(old.id, decision1.id)
  assert.equal(old.state, 'changes')
  assert.equal(old.resolutionSource, 'panel')
  assert.equal(old.scope, decision1.scope)
  assert.equal(fresh.documentRevision, 2)
  assert.notEqual(fresh.scope, old.scope)
  assert.throws(() => userAction(f.store, f.action('approve', { scope: old.scope, decisionId: old.id })), /conflict/)
  userAction(f.store, f.action('approve'))
  assert.equal(f.job().approval, fresh.scope)
  assert.equal(documentBody(f.store, { ...revision1, kind: 'spec' }), spec)
  assert.equal(documentBody(f.store, { ...revision1, kind: 'plan' }), plan)
  assert.equal(documentBody(f.store, { ...revision2, kind: 'plan' }), plan2)
  assert.equal(documentBody(f.store, { ...revision2, kind: 'spec' }), spec)
  assert.throws(() => documentBody(f.store, { ...revision1, domainId: randomUUID(), kind: 'plan' }), /binding/)
  assert.throws(() => documentPublication(f.store, { ...revision2, revision: 3 }), /binding/)
  assert.deepEqual(documentHistory(f.store, f.identity).publications.map(p => p.revision), [2, 1])
  assert.deepEqual(documentHistory(f.store, { ...f.identity, before: 2 }).publications.map(p => p.revision), [1])
  for (const sql of [
    "UPDATE document_publications SET hash='x'",
    'DELETE FROM document_bodies',
    'INSERT OR REPLACE INTO document_bodies SELECT job, revision, kind, markdown FROM document_bodies',
    'INSERT OR REPLACE INTO document_publications SELECT * FROM document_publications',
  ]) assert.throws(() => f.store.db.exec(sql), /immutable document/)
})

test('falha após inserir a especificação reverte plano, documento, decisão e recibo', async t => {
  const f = await fixture(t)
  const input = f.report({ documents: { spec, plan } })
  const original = f.job()
  f.store.db.exec(`CREATE TRIGGER deny_plan BEFORE INSERT ON document_bodies
    WHEN NEW.kind='plan' BEGIN SELECT raise(ABORT,'plan write failure'); END`)
  assert.throws(() => f.accept(input), /plan write failure/)
  assert.deepEqual(f.job(), original)
  assert.deepEqual(documentHistory(f.store, f.identity), { publications: [], nextBefore: null })
  assert.equal(f.store.db.prepare('SELECT count(*) AS total FROM document_bodies').get().total, 0)
  assert.equal(f.store.db.prepare('SELECT reply FROM receipts WHERE id=?').get(input.requestId), undefined)
  f.store.db.exec('DROP TRIGGER deny_plan')
  assert.equal(f.accept(input).documents.revision, 1)
  assert.equal(f.store.integrity(), true)
})

test('processos independentes recuperam o mesmo recibo; reinício preserva os bytes e rejeita corrupção', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-document-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const f = await fixture(t, { folder })
  const input = f.report({ documents: { spec, plan } })
  const script = `
    import { Store } from './plugin/store.mjs'
    import { leadReport } from './plugin/runtime.mjs'
    const [folder, domain, job, input] = process.argv.slice(1)
    const store = new Store(folder)
    try { process.stdout.write(JSON.stringify(leadReport(store,domain,job,JSON.parse(input)))) }
    finally { store.close() }
  `
  const run = () => exec(process.execPath, ['--input-type=module', '-e', script, folder,
    f.identity.domainId, f.identity.jobId, JSON.stringify(input)], { cwd: new URL('../', import.meta.url) })
  const [left, right] = await Promise.all([run(), run()])
  assert.equal(left.stdout, right.stdout)
  assert.equal(f.job().decisions.length, 1)
  const reopened = new Store(folder)
  t.after(() => reopened.close())
  const key = { ...f.identity, revision: 1, kind: 'plan' }
  assert.equal(documentBody(reopened, key), plan)
  assert.equal(documentHistory(reopened, f.identity).publications.length, 1)
  reopened.db.exec("DROP TRIGGER document_bodies_no_update; UPDATE document_bodies SET markdown='corrompido' WHERE kind='plan'")
  assert.throws(() => documentBody(reopened, key), /integrity/)
})

test('planejamento sem spec usa o documento integral, resumo legado continua intacto e consulta não pode publicar', async t => {
  const f = await fixture(t, { stage: 'plano' })
  const large = 'a'.repeat(maxDocumentBytes)
  for (const invalid of [
    { spec }, { plan: large + 'a' }, { plan: '\ud800' }, { plan: ' ' },
    { plan: 'https://owner:fixturepassword@example.invalid' }, { plan: 'client-token: fixturesecret' },
  ]) assert.throws(() => f.accept(f.report({ documents: invalid })), /setup|capacity|secret/)
  f.accept(f.report({ documents: { plan: large } }))
  assert.equal(f.job().state, 'done')
  assert.equal(f.job().decisions.length, 0)
  assert.equal(documentBody(f.store, { ...f.identity, revision: 1, kind: 'plan' }), large)
  const legacy = await fixture(t, { stage: 'plano' })
  legacy.accept(legacy.report())
  assert.equal(legacy.job().nodes.find(node => node.id === 'plano').result.summary, 'Resumo original')
  assert.deepEqual(documentHistory(legacy.store, legacy.identity).publications, [])
  const consult = await fixture(t, { stage: 'consulta' })
  assert.throws(() => consult.accept(consult.report({ documents: { plan } })), /setup/)
})
