import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { documentBody, documentHistory } from '../plugin/documents.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { approvedDocuments, pendingReviews, createExecution, userAction } from '../plugin/executions.mjs'
import { projectMarkdown } from '../plugin/reader-markdown.mjs'
import { listReviews, reviewCommand, sendQuote } from '../plugin/reviews.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { digest, Store } from '../plugin/store.mjs'

const spec = '# Concorrência\n\nUma fila durável preserva a ordem.\n'
const plan = '# Recuperação\n\nMeça a latência e repita só com recibo.\n'
const revised = { spec: spec.replace('a ordem', 'a ordem por demanda'),
  plan: plan.replace('Meça a latência', 'Meça a latência p95') }
const asUser = text => ({ kind: 'message', role: 'user', text })
const abortCall = () => assert.fail('esta ação não deve consultar nem escrever no Orca')
const repo = new URL('../', import.meta.url)
const exec = promisify(execFile)

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-review-'))
  const store = new Store(folder)
  let closed = false
  const close = () => {
    if (!closed) store.close()
    closed = true
  }
  t.after(async () => { close(); await rm(folder, { recursive: true, force: true }) })
  const bot = { id: randomUUID(), name: 'Atlas', agent: 'claude' }
  const domain = store.saveDomain(await newDomain({ name: 'Atlas', workspace: '/tmp/atlas', repos: ['app'] }, bot), randomUUID())
  const chatId = randomUUID()
  const { id: jobId } = createExecution(store, { domainId: domain.id, domainRevision: domain.revision,
    source: 'chat', requestId: randomUUID(), chatId, demand: { title: 'Revisar a fila', stage: 'entrega', repos: ['app'], local: true } })
  const target = { domainId: domain.id, jobId }
  const job = (db = store) => db.job(target.domainId, target.jobId)
  inJob(store, domain.id, jobId, value => { value.start = {id:randomUUID()}; value.item = { number: 1, uid: 'item-review' }; value.runId = 'run_review' })
  leadReport(store, domain.id, jobId, { requestId: randomUUID(), version: job().version, stepId: 'plano',
    outcome: 'passed', summary: 'Resumo da fila', documents: { spec, plan } })

  const entries = []
  const calls = []
  const history = () => ({ kind: 'chat', source: 'chat', orcaSessionId: chatId, entries })
  const call = async args => {
    calls.push(args)
    if (args[0] === 'bot') return { chats: [{ id: chatId, home: true, closed: false, homeOf: 'owner' }] }
    if (args[1] === 'read') return history()
    assert.deepEqual(args.slice(0, 3), ['agent', 'send', 'orca_session_id:' + chatId])
    entries.push(asUser(args[3]))
    return { status: 'accepted', receipt: { orcaSessionId: chatId } }
  }
  const key = (kind, revision = 1) => ({ ...target, kind, revision })
  const anchor = async (kind, quote, revision = 1) => {
    const { text, headings } = await projectMarkdown(documentBody(store, key(kind, revision)))
    const offset = text.indexOf(quote)
    assert.ok(offset >= 0)
    return { ...key(kind, revision), requestId: randomUUID(), offset, quote, section: headings[0].section,
      before: text.slice(Math.max(0, offset - 80), offset), after: text.slice(offset + quote.length, offset + quote.length + 80) }
  }
  const command = (action, input = {}, transport = call) =>
    reviewCommand(store, job(), { action, stepId: 'plano', ...input }, transport)
  const user = (action, source, input) => { entries.push(asUser(source)); return command(action, { ...input, source }) }
  const cite = input => sendQuote(store, job(), input, call)
  const comment = (input, source) => user('comment', source, { quoteId: input.requestId })
  const reviews = (kind, revision, db = store) => listReviews(db, job(db), key(kind, revision))
  const publication = (batch, documents = revised) => ({ action: 'publish', stepId: 'plano', batchId: batch.id,
    addressed: batch.comments.map(c => c.id), documents })
  return { store, folder, close, target, chatId, bot, job, key, anchor, entries, calls, history, command, user, cite,
    comment, reviews, publication }
}

test('citação explícita vincula documento, seção e versão, e não reenvia um recibo perdido', async t => {
  const f = await fixture(t)
  const input = await f.anchor('spec', 'fila durável')
  assert.equal(f.calls.length, 0)
  assert.deepEqual((await f.reviews('spec')).comments, [])
  for (const patch of [{ offset: input.offset + 1 }, { quote: 'fila frágil' },
    { section: 'Outra seção' }, { before: 'contexto falso' }, { after: '' }]) {
    await assert.rejects(sendQuote(f.store, f.job(), { ...input, ...patch }, abortCall), /binding/)
  }
  const sent = await f.cite(input)
  assert.equal(sent.sent, true)
  assert.match(sent.reference, /^Especificação · Concorrência · v1 · Referência /)
  assert.match(sent.reference, /\n> fila durável\n/)
  assert.deepEqual(await sendQuote(f.store, f.job(), input, abortCall), sent)
  assert.equal(f.calls.filter(args => args[1] === 'send').length, 1)
  assert.deepEqual((await f.reviews('spec')).comments, [])

  const another = await f.anchor('plan', 'com recibo')
  let sentToWrongChat = false
  const fallback = await sendQuote(f.store, f.job(), another, async args => {
    if (args[0] === 'bot') return { chats: [{ id: f.chatId, home: true, hostId: 'remote', closed: false }] }
    sentToWrongChat = true
  })
  assert.equal(sentToWrongChat, false)
  assert.equal(fallback.sent, false)
  assert.match(fallback.reference, /^Plano · Recuperação · v1/)
  let attempts = 0
  const uncertain = { ...another, requestId: randomUUID() }
  const lost = sendQuote(f.store, f.job(), uncertain, async args => {
    if (args[0] === 'bot') return { chats: [{ id: f.chatId, home: true, closed: false }] }
    attempts++
    throw new Error('resolver timeout')
  })
  assert.equal((await lost).sent, false)
  assert.deepEqual(await sendQuote(f.store, f.job(), uncertain, abortCall), await lost)
  assert.equal(attempts, 1)
  const otherValidAnchor = await f.anchor('spec', 'preserva a ordem')
  await assert.rejects(sendQuote(f.store, f.job(), { ...otherValidAnchor, requestId: input.requestId }, abortCall), /conflict/)
})

test('quatro comentários preservam citações idênticas e sobrepostas; congelamento e resolução são independentes', async t => {
  const f = await fixture(t)
  const q1 = await f.anchor('spec', 'fila durável')
  const q2 = { ...q1, requestId: randomUUID() }
  const q3 = await f.anchor('plan', 'a latência')
  const q4 = await f.anchor('plan', 'latência e repita')
  const quotes = [q1, q2, q3, q4]
  await Promise.all(quotes.map(f.cite))
  const texts = ['Explicite a ordenação.', 'Acrescente o escopo por demanda.',
    'Defina o percentil.', 'Explique quando repetir.']
  const [c1, c2, c3, c4] = await Promise.all(quotes.map((quote, i) => f.comment(quote, texts[i])))
  assert.equal(new Set([c1.id, c2.id, c3.id, c4.id]).size, 4)
  assert.deepEqual(await f.command('comment', { quoteId: q1.requestId, source: texts[0] }), c1)
  await assert.rejects(f.command('comment', { quoteId: q2.requestId, source: texts[0] }), /conflict/)
  const initial = await f.reviews('spec')
  assert.deepEqual(initial.counts, { spec: { total: 2, open: 2 }, plan: { total: 2, open: 2 } })
  assert.deepEqual(new Set(initial.comments.map(c => c.quoteId)), new Set([q1.requestId, q2.requestId]))
  for (const comment of initial.comments) {
    assert.equal(comment.quote, q1.quote)
    assert.equal(comment.offset, q1.offset)
    assert.equal(comment.before, q1.before)
    assert.equal(comment.after, q1.after)
    assert.equal(comment.section, 'Concorrência')
    assert.equal(comment.revision, 1)
    assert.equal(comment.origin.chatId, f.chatId)
    assert.equal(comment.origin.botId, f.bot.id)
    assert.equal(comment.origin.role, 'user')
  }
  const beforePlan = await f.reviews('plan')
  assert.deepEqual(new Set(beforePlan.comments.map(c => c.quote)), new Set([q3.quote, q4.quote]))
  assert.ok(q4.offset < q3.offset + q3.quote.length)
  const freezeText = 'Revise a especificação e o plano com os comentários abertos.'
  const batch = await f.user('freeze', freezeText, { revision: 1 })
  assert.deepEqual(new Set(batch.comments.map(c => c.id)), new Set([c1.id, c2.id, c3.id, c4.id]))
  const late = await f.comment(q1, 'Depois, descreva o limite por equipe.')
  await f.user('resolve', 'Resolva o comentário sobre repetição.', { commentId: c4.id })
  await f.user('resolve', 'Resolva o comentário sobre ordenação.', { commentId: c1.id })
  await f.user('reply', 'Anote que a ordem é parcial.', { commentId: c1.id })
  await f.user('reopen', 'Reabra o comentário sobre repetição.', { commentId: c4.id })
  assert.deepEqual(await f.command('batch', { revision: 1 }, abortCall), batch)
  assert.deepEqual(await f.command('freeze', { revision: 1, source: freezeText }), batch)
  await assert.rejects(f.user('freeze', 'Inicie outra revisão sobre a mesma versão.', { revision: 1 }), /busy|conflict/)

  const old = f.job().decisions.find(d => d.documentRevision === 1)
  const publication = f.publication(batch)
  const changed = await f.command('publish', publication, abortCall)
  assert.equal(changed.revision, 2)
  assert.deepEqual(await f.command('publish', publication, abortCall), changed)
  await assert.rejects(f.command('publish', f.publication(batch, { ...revised, plan }), abortCall), /conflict/)
  assert.deepEqual(documentHistory(f.store, f.target).publications.map(p => p.revision), [2, 1])
  for (const [kind, original] of Object.entries({ spec, plan })) {
    assert.equal(documentBody(f.store, f.key(kind, 1)), original)
    assert.equal(documentBody(f.store, f.key(kind, 2)), revised[kind])
  }
  const newDecision = f.job().decisions.find(d => d.documentRevision === 2)
  assert.equal(f.job().decisions.find(d => d.id === old.id).state, 'obsolete')
  assert.equal(newDecision.state, 'open')
  assert.notEqual(newDecision.scope, old.scope)
  const accept = decision => ({ ...f.target, type: 'approve', requestId: randomUUID(), version: f.job().version,
    source: 'panel', confirmed: true, stepId: decision.stepId, decisionId: decision.id, scope: decision.scope })
  assert.throws(() => userAction(f.store, accept(old)), /conflict/)
  assert.throws(() => userAction(f.store, { ...accept(newDecision), source: 'chat' }), /permission/)
  assert.equal(f.job().approval, undefined)
  const specReviews = await f.reviews('spec', 2)
  const planReviews = await f.reviews('plan', 2)
  assert.deepEqual(specReviews.counts, { spec: { total: 3, open: 2 }, plan: { total: 2, open: 2 } })
  const byId = new Map([...specReviews.comments, ...planReviews.comments].map(c => [c.id, c]))
  assert.deepEqual(byId.get(c1.id).history.map(e => e.action), ['comment', 'resolve', 'reply'])
  assert.deepEqual(byId.get(c4.id).history.map(e => e.action), ['comment', 'resolve', 'reopen'])
  assert.equal(byId.get(c1.id).resolved, true)
  assert.equal(byId.get(c2.id).resolved, false)
  assert.equal(byId.get(c3.id).resolved, false)
  assert.equal(byId.get(c4.id).resolved, false)
  assert.equal(byId.get(c1.id).batchRevision, 2)
  assert.equal(byId.get(c1.id).anchorStatus, 'manual')
  assert.equal(byId.get(late.id).batchRevision, null)
  const next = await f.user('freeze', 'Revise agora o comentário posterior.', { revision: 2 })
  assert.deepEqual(next.comments.map(c => c.id), [late.id])
})

test('origem ambígua, sintética ou de outra conversa não muda o estado nem concede aprovação', async t => {
  const f = await fixture(t)
  const anchor = await f.anchor('plan', 'com recibo')
  const { reference } = await f.cite(anchor)
  const source = 'Esclareça a recuperação após timeout.'
  const input = { quoteId: anchor.requestId, source }
  const fakeHistory = patch => async () => ({ ...f.history(), ...patch })
  for (const patch of [
    { entries: [] },
    { entries: [{ ...asUser(source), role: 'assistant' }] },
    { entries: [{ ...asUser(source), shortened: true }] },
    { entries: [asUser(source), asUser(source)] },
    { entries: [asUser(source)], orcaSessionId: randomUUID() },
    { entries: [asUser(source)], source: 'session' },
  ]) await assert.rejects(f.command('comment', input, fakeHistory(patch)), /history|binding/)
  await assert.rejects(f.command('comment', { ...input, source: reference }, abortCall), /setup/)
  await assert.rejects(f.command('comment', { ...input, source: 'client-token: fixturesecret' }, abortCall), /setup|secret/)
  await assert.rejects(f.command('approve', { source: 'Sim, implementar.' }, abortCall), /setup|permission/)
  await assert.rejects(f.user('resolve', 'Resolva o comentário de outro job.', { commentId: randomUUID() }), /binding/)
  assert.deepEqual((await f.reviews('plan')).comments, [])
  assert.equal(f.job().approval, undefined)
  assert.equal(f.job().documents.revision, 1)
})

test('a mesma frase pode resolver outro comentário quando é a mensagem mais recente', async t => {
  const f = await fixture(t)
  const a = await f.anchor('spec', 'fila durável')
  const b = await f.anchor('plan', 'a latência')
  await f.cite(a)
  await f.cite(b)
  const c1 = await f.comment(a, 'Explique a ordenação.')
  const c2 = await f.comment(b, 'Defina o percentil.')
  await f.user('resolve', 'resolvido', { commentId: c1.id })
  await f.user('resolve', 'resolvido', { commentId: c2.id })
  const spec = await f.reviews('spec')
  assert.deepEqual(spec.counts, { spec: { total: 1, open: 0 }, plan: { total: 1, open: 0 } })
})

test('crash antes de gravar o recibo da citação não dispara um novo envio após reinício', async t => {
  const f = await fixture(t)
  const input = await f.anchor('spec', 'fila durável')
  f.close()
  const script = `
    import { digest, Store } from './plugin/store.mjs'
    import { sendQuote } from './plugin/reviews.mjs'
    const [folder, raw] = process.argv.slice(1)
    const target = JSON.parse(raw)
    const store = new Store(folder)
    const job = store.job(target.domainId,target.jobId)
    await sendQuote(store,job,target,async args => {
      if (args[0] === 'bot') return {chats:[{id:job.chatId,home:true,closed:false}]}
      process.stdout.write('agent send invocado', () => process.exit(42))
      return new Promise(() => {})
    })
  `
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', script, f.folder,
    JSON.stringify(input)], { cwd: repo }), error => error.code === 42 && error.stdout === 'agent send invocado')
  const restarted = new Store(f.folder)
  try {
    let repeated = false
    const fallback = await sendQuote(restarted, f.job(restarted), input, async () => { repeated = true })
    assert.equal(repeated, false)
    assert.equal(fallback.sent, false)
    assert.match(fallback.reference, /\n> fila durável\n/)
    assert.deepEqual((await f.reviews('spec', 1, restarted)).comments, [])
  } finally { restarted.close() }
})

test('falha na segunda escrita deixa lote e decisão recuperáveis; processos concorrentes publicam uma vez', async t => {
  const f = await fixture(t)
  const quote = await f.anchor('spec', 'fila durável')
  await f.cite(quote)
  const comment = await f.comment(quote, 'Defina como a fila preserva a ordem.')
  const batch = await f.user('freeze', 'Revise a fila com o comentário.', { revision: 1 })
  const publication = f.publication(batch)
  const original = f.job()
  await assert.rejects(f.command('publish', { ...publication, addressed: [] }, abortCall), /setup/)
  await assert.rejects(f.command('publish', f.publication(batch, { spec, plan }), abortCall), /conflict/)
  f.store.db.exec(`CREATE TRIGGER deny_review_plan BEFORE INSERT ON document_bodies
    WHEN NEW.revision=2 AND NEW.kind='plan' BEGIN SELECT raise(ABORT,'review plan write failure'); END`)
  await assert.rejects(f.command('publish', publication, abortCall), /review plan write failure/)
  assert.deepEqual(f.job(), original)
  assert.deepEqual(documentHistory(f.store, f.target).publications.map(p => p.revision), [1])
  assert.deepEqual(await f.command('batch', { revision: 1 }, abortCall), batch)
  f.store.db.exec('DROP TRIGGER deny_review_plan')
  f.close()

  const script = `
    import { digest, Store } from './plugin/store.mjs'
    import { reviewCommand } from './plugin/reviews.mjs'
    const [folder, domain, job, request] = process.argv.slice(1)
    const store = new Store(folder)
    try { console.log(JSON.stringify(await reviewCommand(store,store.job(domain,job),JSON.parse(request)))) }
    finally { store.close() }
  `
  const run = () => exec(process.execPath, ['--input-type=module', '-e', script, f.folder,
    f.target.domainId, f.target.jobId, JSON.stringify(publication)], { cwd: repo })
  const [left, right] = await Promise.all([run(), run()])
  assert.deepEqual(JSON.parse(left.stdout), JSON.parse(right.stdout))
  const restarted = new Store(f.folder)
  try {
    assert.deepEqual(documentHistory(restarted, f.target).publications.map(p => p.revision), [2, 1])
    assert.equal(documentBody(restarted, f.key('spec', 2)), revised.spec)
    assert.equal(documentBody(restarted, f.key('plan', 2)), revised.plan)
    assert.deepEqual(f.job(restarted).decisions.map(d => [d.documentRevision, d.state]), [[1, 'obsolete'], [2, 'open']])
    const { comments } = await f.reviews('spec', 2, restarted)
    assert.deepEqual(comments.map(c => [c.id, c.resolved, c.batchRevision]), [[comment.id, false, 2]])
    assert.equal(restarted.integrity(), true)
  } finally { restarted.close() }
})

test('aprovação real entre congelar e publicar bloqueia a revisão obsoleta', async t => {
  const f = await fixture(t)
  const quote = await f.anchor('spec', 'fila durável')
  await f.cite(quote)
  await f.comment(quote, 'Explique a fila no caso de corrida.')
  const batch = await f.user('freeze', 'Revise a fila para o caso de corrida.', { revision: 1 })
  const decision = f.job().decisions.find(d => d.documentRevision === 1)
  const action = { ...f.target, type: 'approve', requestId: randomUUID(), version: f.job().version,
    source: 'panel', confirmed: true, stepId: decision.stepId, decisionId: decision.id, scope: decision.scope }
  assert.throws(() => userAction(f.store, action), /reviews/)
  const snapshot = digest(pendingReviews(f.store,f.job()))
  assert.throws(() => userAction(f.store, {...action, waive:'on',reviewSnapshot:'stale'}), /reviews/)
  userAction(f.store, {...action, waive:'on', reviewSnapshot:snapshot})
  assert.equal(f.job().decisions.at(-1).waived.length,1)
  await assert.rejects(f.command('publish', f.publication(batch), abortCall), /changed|conflict/)
  assert.deepEqual(documentHistory(f.store, f.target).publications.map(p => p.revision), [1])
  assert.equal(f.job().approval, decision.scope)
})

test('dois processos disputam aprovação, queda antes do commit reverte e replay recupera o vencedor', async t => {
  const f = await fixture(t)
  const job = f.job()
  const d = job.decisions.at(-1)
  const action = {...f.target,version:job.version,stepId:d.stepId,decisionId:d.id,scope:d.scope,
    type:'approve',source:'panel',confirmed:true,requestId:randomUUID()}
  const script = `
    import { Store } from './plugin/store.mjs'
    import { userAction } from './plugin/executions.mjs'
    const [folder,raw,mode] = process.argv.slice(1)
    const db = new Store(folder)
    if (mode === 'crash') {
      const put = db.put.bind(db)
      db.put = job => { put(job); process.exit(42) }
    }
    try { console.log(JSON.stringify(userAction(db,JSON.parse(raw)))) }
    catch(e) { console.log(JSON.stringify(e.message)) }
    finally { db.close() }
  `
  const run = async (input,mode='run') => JSON.parse((await exec(process.execPath,
    ['--input-type=module','-e',script,f.folder,JSON.stringify(input),mode],{cwd:repo})).stdout)
  await assert.rejects(run(action,'crash'),e=>e.code===42)
  assert.deepEqual(f.job(),job)
  assert.equal(f.store.receipt(action),undefined)
  const contenders = [action,{...action,requestId:randomUUID()}]
  const results = await Promise.all(contenders.map(a=>run(a)))
  assert.equal(results.filter(r=>r==='conflict').length,1)
  const winner = results.findIndex(r=>r!=='conflict')
  assert.deepEqual(await run(contenders[winner]),results[winner])
  assert.equal(await run({...contenders[winner],note:'outro conteúdo'}),'conflict')
  assert.equal(f.job().version,job.version+1)
  assert.equal(f.job().approval,d.scope)
  assert.equal(f.store.integrity(),true)
})

test('resolução via transcrição não substitui a confirmação do responsável no painel', async t => {
  const f = await fixture(t)
  const quote = await f.anchor('spec','fila durável')
  await f.cite(quote)
  const comment = await f.comment(quote,'Detalhe a persistência.')
  const snapshot = digest(pendingReviews(f.store,f.job()))
  await f.user('resolve','Resolva a persistência.',{commentId:comment.id})
  const job = f.job(), d = job.decisions.at(-1)
  const action = {...f.target,version:job.version,stepId:d.stepId,decisionId:d.id,scope:d.scope,
    type:'approve',source:'panel',confirmed:true,requestId:randomUUID()}
  assert.throws(()=>userAction(f.store,action),/reviews/)
  assert.throws(()=>userAction(f.store,{...action,waive:'on',reviewSnapshot:snapshot}),/reviews/)
  assert.equal(f.job().approval,undefined)
})

test('o repasse usa os dois corpos revisados somente depois da aprovação da v2', async t => {
  const f = await fixture(t)
  const quote = await f.anchor('spec', 'fila durável')
  await f.cite(quote)
  await f.comment(quote, 'Revise o comportamento da fila.')
  const batch = await f.user('freeze', 'Revisar a fila.', { revision: 1 })
  await f.command('publish', f.publication(batch), abortCall)
  const job = f.job()
  assert.equal(approvedDocuments(f.store, job), undefined)
  const decision = job.decisions.at(-1)
  userAction(f.store, { ...f.target, type: 'approve', requestId: randomUUID(), version: job.version,
    source: 'panel', confirmed: true, stepId: decision.stepId, decisionId: decision.id, scope: decision.scope,
    waive: 'on', reviewSnapshot: digest(pendingReviews(f.store, job)) })
  assert.deepEqual(approvedDocuments(f.store, f.job()), { revision: 2, ...revised })
  const changed = f.job()
  changed.documents.revision = 1
  assert.throws(() => approvedDocuments(f.store, changed), /binding|changed/)
})

function panelApproval(f) {
  const job = f.job()
  const decision = job.decisions.at(-1)
  return { ...f.target, version: job.version, stepId: decision.stepId, decisionId: decision.id,
    scope: decision.scope, type: 'approve', source: 'panel', confirmed: true, requestId: randomUUID(),
    reviewSnapshot: digest(pendingReviews(f.store, job)) }
}

for (const [total, open] of [[0, 0], [4, 0], [1, 1], [3, 3], [4, 1], [4, 2]]) {
  test(`aprovação com ${total} comentários e ${open} abertos separa resoluções e dispensas`, async t => {
    const f = await fixture(t)
    const anchor = await f.anchor('spec', 'fila durável')
    if (total) await f.cite(anchor)
    const ids = []
    for (let i = 0; i < total; i++) {
      const { id } = await f.comment(anchor, 'Observação ' + i)
      ids.push(id)
      if (i >= open) await f.user('resolve', 'Resolva a observação ' + i, { commentId: id })
    }
    const before = f.job()
    const action = panelApproval(f)
    assert.throws(() => userAction(f.store, { ...action, reviewSnapshot: 'antigo' }), /reviews/)
    if (open) {
      assert.throws(() => userAction(f.store, action), /reviews/)
      assert.throws(() => userAction(f.store, { ...action, waive: true }), /reviews/)
      action.waive = 'on'
    }
    assert.deepEqual(f.job(), before)
    assert.equal(f.store.receipt(action), undefined)
    const receipt = userAction(f.store, action)
    assert.deepEqual(userAction(f.store, action), receipt)
    const decision = f.job().decisions.at(-1)
    assert.equal(decision.state, 'approved')
    assert.deepEqual((decision.waived ?? []).map(r => r.id).sort(), ids.slice(0, open).sort())
    assert.deepEqual((decision.confirmedResolutions ?? []).map(r => r.id).sort(), ids.slice(open).sort())
    assert.equal(pendingReviews(f.store, f.job()).filter(r => !r.resolved).length, open)
  })
}

test('novo comentário e reabertura concorrente invalidam a fotografia mesmo após nova resolução', async t => {
  const f = await fixture(t)
  const anchor = await f.anchor('spec', 'fila durável')
  await f.cite(anchor)
  const empty = panelApproval(f)
  const { id } = await f.comment(anchor, 'Confirme a ordenação.')
  assert.throws(() => userAction(f.store, { ...empty, waive: 'on' }), /reviews/)
  await f.user('resolve', 'Resolva a ordenação.', { commentId: id })
  const resolved = panelApproval(f)
  await f.user('reopen', 'Reabra a ordenação.', { commentId: id })
  assert.throws(() => userAction(f.store, resolved), /reviews/)
  await f.user('resolve', 'Resolva novamente a ordenação.', { commentId: id })
  assert.throws(() => userAction(f.store, resolved), /reviews/)
  assert.equal(f.job().decisions.at(-1).state, 'open')
  assert.equal(f.job().approval, undefined)
})
