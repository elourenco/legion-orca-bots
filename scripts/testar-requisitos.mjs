// Requisitos, dúvida, revisão por requisito e PR até o merge nas telas do plugin, com entregas criadas em memória.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
const R = fileURLToPath(new URL('../', import.meta.url))
const { Store } = await import('../plugin/store.mjs')
const { newDomain } = await import('../plugin/domains.mjs')
const { createExecution } = await import('../plugin/executions.mjs')
const { inJob } = await import('../plugin/runtime.mjs')
const { jobSummary, sanitize } = await import('../plugin/observability.mjs')
const { contractOf, answerQuestion, coverageOf } = await import('../plugin/requirements.mjs')
const { planTasks, taskProgress, taskReports } = await import('../plugin/plan-tasks.mjs')
const { parsePull } = await import('../plugin/follow-github.mjs')
const { parseDiff } = await import('../plugin/review-model.mjs')
const { startFollow } = await import('../plugin/follower.mjs')
const { advance } = await import('../plugin/executions.mjs')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const theme = process.env.LEGION_TEMA ?? 'dark', output = process.env.LEGION_PREVIEWS
const errors = []
const store = new Store(':memory:')
const base = await newDomain({ name: 'Loja', workspace: '/tmp/x', repos: ['loja-app', 'loja-api'] }, { id: 'lead', name: 'Legion', agent: 'claude' })
const d = store.saveDomain(base, randomUUID())
const spec = `# Cupom de desconto no carrinho

Quem compra recebe cupons por e-mail, mas hoje não tem onde usar. O carrinho passa a aceitar um cupom.

## Requisitos

### R1 · Aplicar um cupom no carrinho

- **R1.1** Quando o cupom é válido, o total diminui na hora.
- **R1.2** Quando o cupom venceu, o motivo aparece abaixo do campo.

### R2 · Um cupom por pedido

- **R2.1** Um cupom novo substitui o anterior.

### R3 · Mostrar o desconto no resumo

- R3.1 O resumo mostra o cupom e o valor descontado, inclusive quando o nome do cupom é longo e ocupa mais de uma linha.

## Fora do escopo

- Criar cupons no painel da loja.

## Perguntas

- [ ] Q1 O cupom também vale para o frete?
  - Só para os produtos → R1.3 O desconto vale só para os produtos.
  - Produtos e frete → R1.3 O desconto vale para os produtos e o frete.
`
const spec2 = answerQuestion(spec, 'Q1', 0)
const planText = `# Plano

## Etapas

1. **Aplicar o cupom — R1.1, R1.2.** Criar \`src/cupom/aplicar.ts\` com o teste.
2. **Guardar um cupom por pedido — R2.1.** Trocar a lista por um campo.
3. **Mostrar o desconto no resumo — R3.1.** Nova linha no resumo.
`
const make = (extra = {}) => createExecution(store, { domainId: d.id, domainRevision: d.revision, requestId: randomUUID(), source: 'chat', chatId: randomUUID(), demand: { stage: 'entrega', title: 'Cupom de desconto no carrinho', repos: ['loja-app'], criteria: 'x', description: 'x', ...extra } }, { versionedPlanning: true, managedDelivery: true })
const now = Date.now()
const M = { planner: ['gpt-6.3-astra', 'codex'], developer: ['gpt-6.2-sol', 'codex'], 'qa-engineer': ['gemini-4-neon', 'antigravity'], reviewer: ['claude-opus-5-6', 'claude'] }
const att = (n, state, ago) => n.attempts.push({ id: randomUUID(), profileId: n.profileId, state, start: now - ago, ...(state === 'done' ? { end: now - ago + 48000 } : {}), model: M[n.profileId]?.[0], provider: M[n.profileId]?.[1], instructions: 24 * 1024, metrics: {} })
const ids = ['R1.1', 'R1.2', 'R1.3', 'R2.1', 'R3.1'], ev = { 'R3.1': 'Navegador do Orca' }
const proofs = (list, state) => list.map(id => ({ id, state, ...(state === 'done' ? { files: FILES[id] } : { evidence: ev[id] ?? 'aplicar.test.ts' }) }))
const FILES = { 'R1.1': ['src/cupom/aplicar.ts', 'src/cupom/aplicar.test.ts'], 'R1.2': ['src/cupom/aplicar.ts'], 'R1.3': ['src/cupom/aplicar.ts'], 'R2.1': ['src/carrinho/carrinho.ts'], 'R3.1': ['src/resumo/Resumo.tsx'] }
const diff = (path, rows, kind = 'M') => `diff --git a/${path} b/${path}\n${kind === 'A' ? 'new file mode 100644\n' : ''}--- a/${path}\n+++ b/${path}\n@@ -1,${rows.filter(r => r[0] !== '+').length} +1,${rows.filter(r => r[0] !== '-').length} @@\n${rows.join('\n')}`
const files = [
  ['src/cupom/aplicar.ts', ['+export function aplicarCupom(carrinho: Carrinho, cupom: Cupom) {', '+  if (cupom.validade < new Date()) {', "+    return { erro: 'Este cupom venceu.' }", '+  }', '+  const produtos = somarProdutos(carrinho)', '+  return { total: carrinho.total - produtos * cupom.percentual }', '+}'], 'A'],
  ['src/cupom/aplicar.test.ts', ["+test('R1.1 cupom válido', () => {", '+  expect(aplicarCupom(carrinho, dez).total).toBe(90)', '+})'], 'A'],
  ['src/carrinho/carrinho.ts', [' export function guardar(carrinho, cupom) {', '-  return { ...carrinho, cupons: [...carrinho.cupons, cupom] }', '+  return { ...carrinho, cupom }', ' }']],
  ['src/resumo/Resumo.tsx', [' <Linha nome="Produtos" />', '+{cupom && <Linha nome={cupom.codigo} />}']],
  ['src/tema/cores.ts', [' export const cores = {', "-  destaque: '#0a7d62',", "+  destaque: '#0b8a6c',", ' }']],
  ['docs/specs/2026-12-24-cupom.spec.md', ['+# Cupom de desconto no carrinho'], 'A'],
].map(([path, rows, kind]) => ({ path, diff: diff(path, rows, kind) }))
// O registro guarda só o resumo. O texto chega quando o arquivo aparece.
const bodies = Object.fromEntries(files.map(file => [createHash('sha256').update(file.diff).digest('hex'), file.diff]))
const light = files.map(({ path, diff: text }) => {
  const { rows, ...stats } = parseDiff(text)
  return { path, hash: createHash('sha256').update(text).digest('hex'), ...stats, rows: rows.length }
})
const pullRow = patch => ({ state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: 'h', commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: ['Tipos', 'Testes', 'Build', 'Prévia'].map(name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS' })) } } } }] }, ...patch })
const th = (id, body, path = 'src/cupom/aplicar.ts') => ({ id, isResolved: false, path, line: 3, first: { nodes: [{ body, author: { login: 'marina-r' } }] }, comments: { nodes: [{ body, createdAt: '2026-12-24T10:00:00Z' }] } })
const url = 'https://github.com/example/loja/pull/128'
function build(stage, extra) {
  const { id } = make(extra)
  return inJob(store, d.id, id, job => {
    const n = type => job.nodes.filter(x => x.type === type)
    Object.assign(job, { runId: randomUUID(), createdAt: now - 250000, state: 'running', item: { number: 12, uid: randomUUID() } })
    const finish = (x, criteria) => { x.state = 'done'; if (M[x.profileId]) att(x, 'done', 200000); x.result = { summary: 'Conferido.', outcome: 'passed', revision: 'rev', ...(criteria ? { criteria } : {}) } }
    job.nodes.find(x => x.type === 'start').state = 'done'
    finish(job.nodes.find(x => x.outputs?.includes('plano')))
    const asking = stage === 'duvida'
    job.contract = contractOf(asking ? spec : spec2); job.documents = { revision: asking ? 1 : 2, documents: [{ kind: 'spec' }, { kind: 'plan' }] }
    const approval = n('approval')[0]
    if (['duvida', 'aprovar'].includes(stage)) { approval.state = 'decision'; job.state = 'decision'; job.decisions.push({ id: randomUUID(), stepId: approval.id, question: 'Aprovar o plano', state: 'open', at: now - 60000, documentRevision: job.documents.revision, plan: [] }); return }
    approval.state = 'done'; job.approval = 'x'; job.branchReady = true; job.branchBindings = { 'loja-app': { branch: 'cupom-carrinho', base: 'main', workspace: '/tmp/x' } }
    const devs = job.nodes.filter(x => x.type === 'task' && x.access === 'write' && x.profileId === 'developer')
    const dev = devs[0]
    if (stage === 'codigo') { dev.state = 'running'; att(dev, 'running', 30000); return }
    if (stage === 'corrigindo') { job.proven = Object.fromEntries(ids.map(i => [i, { at: 1 }])); dev.state = 'ready'; return }
    for (const x of devs) finish(x, x === dev || !x.localFreeze ? proofs(ids, 'done') : undefined)
    for (const x of n('freeze-revision')) finish(x)
    for (const x of job.nodes.filter(x => x.state === 'pending' && x.type === 'task' && x.profileId !== 'reviewer')) finish(x)
    const qa = n('qa')[0]
    if (stage === 'provando') { qa.state = 'running'; att(qa, 'running', 20000); return }
    for (const x of n('qa')) finish(x, proofs(ids, 'passed'))
    for (const x of job.nodes) if (!['finish'].includes(x.type) && x.state !== 'done') finish(x)
    job.checks = { at: now, repos: { 'loja-app': { altered: [], touched: ['package.json'], results: [{ command: 'pnpm install --frozen-lockfile', passed: true, code: 0, ms: 8200, tail: '' }, { command: 'pnpm run test', passed: true, code: 0, ms: 21400, tail: '' }] } } }
    if (stage === 'testes') {
      const freeze = job.nodes.find(x => x.auto)
      for (const x of job.nodes) if (['qa', 'review', 'verify'].includes(x.type)) { x.state = 'pending'; delete x.result }
      freeze.state = 'blocked'; freeze.result = { outcome: 'rejected', summary: 'Os testes do projeto não passaram.', failedRepos: ['loja-app'] }
      Object.assign(job.checks.repos['loja-app'].results[1], { passed: false, code: 1, tail: ' FAIL  src/cupom/aplicar.test.ts\n  × R1.2 cupom vencido mostra o motivo\n    esperava "Este cupom venceu."\n    recebeu undefined\n\n Tests  1 failed | 11 passed (12)' })
      job.state = 'blocked'
      return
    }
    job.revision = 'rev'; job.specPath = { repo: 'loja-app', path: files.at(-1).path }
    job.branchBindings = { 'loja-app': { branch: 'cupom-carrinho', base: 'main', workspace: '/tmp/x' } }
    job.publication = { phase: 'review', revision: 'rev', seen: [], comments: [], repos: [{ repo: 'loja-app', branch: 'cupom-carrinho', base: 'main', tree: 't', files: light }] }
    job.gate = 'publication'; job.state = 'decision'
    if (stage === 'revisao') return
    job.publication.repos[0].receipt = { url, number: 128 }
    startFollow(job); job.followSpans = [[now - 1000, null]]
    const threads = stage === 'comentario' ? [th('a', 'A mensagem podia dizer em que dia o cupom venceu.'), th('b', 'Falta cobrir cupom sem validade.', 'src/cupom/aplicar.test.ts')] : []
    if (stage !== 'lendo') job.follow.pulls['loja-app'] = parsePull(url, pullRow({ reviewThreads: { nodes: threads }, ...(stage === 'falhou' ? { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'Testes', status: 'COMPLETED', conclusion: 'FAILURE' }, { __typename: 'CheckRun', name: 'Build', status: 'QUEUED' }] } } } }] } } : {}) }))
    if (stage === 'pronta') { job.publication.phase = 'done'; delete job.gate; for (const x of job.nodes) x.state = 'done'; job.state = 'done'; job.followSpans = []; job.updatedAt = now; return }
    advance(job)
  })
}
const stages = ['duvida', 'aprovar', 'codigo', 'provando', 'revisao', 'comentario', 'falhou', 'lendo', 'corrigindo', 'mergear', 'pronta', 'testes']
const jobs = Object.fromEntries(stages.map(s => [s, build(s)]))
const css = ['legion', 'desk', 'compose', 'flow-art', 'publication', 'review', 'profiles', 'routes', 'domain-editor', 'project-picker', 'onboarding', 'team-list', 'setup-run', 'delivery-scene', 'proof', 'reader']
const b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const ctx = await b.newContext({ viewport: { width: 392, height: 860 }, colorScheme: theme, reducedMotion: 'reduce' })
const sha = text => createHash('sha256').update(text).digest('hex')
const tasksOf = job => planTasks(planText, job.contract)
const toldOf = stage => stage === 'codigo' ? { [jobs[stage].nodes.find(x => x.state === 'running').id]: [{ id: '1', state: 'done' }, { id: '2', state: 'doing' }] } : {}
const openDecision = job => { const open = job.state === 'decision' && !job.approval && job.decisions.find(x => x.state === 'open' && x.documentRevision); return open ? { id: open.id, stepId: open.stepId, question: open.question, revision: open.documentRevision } : null }
const proofOf = (job, live = {}, told = {}) => ({ version: job.version, live, tasks: told, decision: openDecision(job),
  plan: { ...taskProgress(tasksOf(job), coverageOf(job, live), taskReports(job, told)), revision: job.documents.revision, working: job.nodes.some(x => x.state === 'running'), closed: job.state === 'done' }, proof: { ...coverageOf(job, live), revision: job.documents.revision, approved: Boolean(job.approval), answerable: job.state === 'decision' && !job.approval, done: job.state === 'done', saved: job.state === 'done' ? job.specPath?.path : '' } })
const live = stage => { const job = jobs[stage]; const step = job.nodes.find(x => x.state === 'running'); return !step ? {} : { [step.id]: stage === 'codigo' ? proofs(ids.slice(0, 2), 'done') : proofs(ids.slice(0, 3), 'passed') } }
async function page(stage, url, target) {
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', error => errors.push(stage + ': ' + error.message))
  await p.route('**/*', async route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (file === 'v.html') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${theme}" lang="pt-BR">${css.map(c => `<link rel="stylesheet" href="./${c}.css">`).join('')}<body><svg width="0" height="0" style="position:absolute"><defs><clipPath id="sp-cut"><path d="M12 1.8 20.4 5v7.2q0 6.4-8.4 10.4-8.4-4-8.4-10.4V5Z"/></clipPath></defs></svg><main><div id="flow"><div id="deliveries"></div></div></main></body></html>` })
    try { let body = await readFile(R + 'plugin/' + file); if (file === 'index.html') body = String(body).replace('<html', `<html class="${theme}"`); return route.fulfill({ body, contentType: file.endsWith('mjs') ? 'application/javascript' : file.endsWith('css') ? 'text/css' : file.endsWith('html') ? 'text/html' : 'image/png' }) } catch { return route.abort() }
  })
  const job = { ...sanitize(jobs[stage]), hasChat: true, publication: jobs[stage].publication, planTasks: tasksOf(jobs[stage]) }
  const all = Object.values(jobs).map(jobSummary)
  const data = { job, target, diffs: bodies, proof: proofOf(jobs[stage], live(stage), toldOf(stage)), list: { items: all.filter(x => x.state !== 'done'), recent: all.filter(x => x.state === 'done'), sessions: { limit: 3, used: 1, team: 1, teamLimit: 3 }, totals: {}, done: 1 },
    index: { title: job.request.title, nextBefore: null, versions: (job.documents?.revision === 1 ? [[1, spec]] : [[2, spec2], [1, spec]]).map(([v, s]) => ({ revision: v, version: v, documents: [{ kind: 'spec', title: 'Especificação', sha256: sha(s) }, { kind: 'plan', title: 'Plano', sha256: sha(planText) }] })) },
    bodies: { 1: [spec, sha(spec)], 2: [spec2, sha(spec2)], plan: [planText, sha(planText)] } }
  await p.addInitScript(x => {
    window.calls = []
    const answers = { delivery: () => x.job, radar: () => [], coverage: () => x.proof, deliveries: () => x.list, documentIndex: () => x.index, locale: () => null, 'review.list': () => ({ comments: [], counts: {}, latestRevision: x.proof.proof?.revision }), 'review.diff': () => ({ changes: null }),
      documentRead: i => { const [body, sha256] = x.bodies[i.kind === 'plan' ? 'plan' : i.revision]; return { ...i, body, sha256 } }, followRefresh: () => true, diffs: i => Object.fromEntries(i.hashes.map(hash => [hash, x.diffs[hash]])), approvalReviews: () => ({ count: 0, open: 0, snapshot: 's' }), branchOptions: () => [{ repo: 'loja-app', bases: ['refs/remotes/origin/main', 'refs/heads/dev'], existing: [], suggestedBranch: 'feature/12-cupom-de-desconto-no-carrinho', suggestedBase: 'refs/remotes/origin/main' }],
      action: () => { x.job = { ...x.job, version: x.job.version + 1, gate: 'branches', decisions: [] }; return { id: x.job.id, version: x.job.version, state: 'decision' } }, publication: () => null, openDocuments: () => true, decide: () => true,
      answerSpec: () => { x.index.versions.unshift({ revision: 2, version: 2, documents: [{ kind: 'spec', title: 'Especificação', sha256: x.bodies[2][1] }, { kind: 'plan', title: 'Plano', sha256: x.bodies.plan[1] }] }); x.proof = window.nextProof; return { revision: 2 } } }
    window.orca = { locale: 'pt-BR', document: x.target ? { get: async () => ({ content: { text: JSON.stringify(x.target) } }) } : undefined, shell: { openExternal: async () => {} }, storage: { get: async k => /used/.test(k) ? true : null, set: async () => {} },
      plugin: { request: async (n, i) => { window.calls.push([n, i]); return answers[n] ? { ok: true, data: answers[n](i) } : { ok: false, error: 'context' } }, on() {} } }
  }, data)
  await p.goto('http://localhost/' + url)
  return p
}
const fits = async (p, name) => {
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' passa da largura')
  if (output) await p.screenshot({ path: join(output, 'requisitos-' + name + '-' + theme + '.png'), fullPage: true })
}
const calls = p => p.evaluate(() => window.calls)
const mount = (p, id) => p.evaluate(async ([dom, id]) => {
  const { mountDeliveries } = await import('./deliveries.mjs')
  window.flow = mountDeliveries(document.getElementById('deliveries'), { domain: dom, landing: 'list', feedback() {}, automatic: () => true, onSync() {}, initialView: id ? { jobId: id } : undefined })
}, [{ id: d.id, name: d.name, botId: d.botId, botName: 'Legion', repos: d.repos, revision: d.revision, profiles: d.profiles.map(({ id, nome, enabled }) => ({ id, nome, enabled })), settings: d.settings }, id])
async function panel(stage) {
  const p = await page(stage, 'v.html')
  await mount(p, jobs[stage].id)
  await p.locator('.ds-now').waitFor()
  if (stage === 'revisao') { await p.locator('[data-act=view][data-value=monitor]').click(); await p.locator('.ds-now').waitFor() }
  return p
}
const headline = p => p.locator('.ds-now b').innerText()
const shields = p => p.locator('.sp-top .sp-shield').evaluateAll(all => all.map(el => el.dataset.state))
const doc = stage => ({ documents: { domainId: d.id, jobId: jobs[stage].id, at: 1 } })

try {
  if (output) await mkdir(output, { recursive: true })
  await Promise.all([async () => {
    const p = await page('aprovar', 'v.html')
    await mount(p, '')
    await p.locator('.dl-card').first().waitFor()
    assert.equal(await p.locator('.sp-mini').count(), stages.length)
    await p.getByText('Falta uma resposta sua').waitFor()
    await fits(p, 'lista')
  }, async () => {
    const p = await panel('duvida')
    assert.equal(await headline(p), 'Falta uma resposta sua')
    assert.deepEqual(await shields(p), ['wait', 'wait', 'wait', 'wait', 'ask'])
    // A ação da pessoa vem antes da faixa de critérios.
    assert.ok((await p.locator('.lg-decision').boundingBox()).y < (await p.locator('.sp-pact').boundingBox()).y)
    await fits(p, 'duvida')
    await p.getByRole('button', { name: 'Responder' }).click()
    assert.equal((await calls(p)).find(([name]) => name === 'openDocuments')[1].focus, 'Q1')
    // Os atalhos abaixo do título abrem direto no documento pedido, e o cartão nomeia o que vai ser lido.
    assert.deepEqual(await p.locator('.lg-docs button').allInnerTexts(), ['Especificação', 'Plano'])
    await p.locator('.lg-docs [data-value=plan]').click()
    assert.deepEqual((await calls(p)).findLast(([name]) => name === 'openDocuments')[1], { domainId: d.id, jobId: jobs.duvida.id, kind: 'plan' })
    await p.locator('.lg-decision .lg-doc-link').click()
    assert.equal((await calls(p)).findLast(([name]) => name === 'openDocuments')[1].kind, undefined)
  }, async () => {
    // Aprovar o plano já prepara a branch sugerida, com um aviso só ao orquestrador.
    const p = await panel('aprovar')
    // "Revisar e aprovar" abre primeiro a especificação que espera a aprovação; nada é confirmado às cegas.
    await p.getByRole('button', { name: 'Revisar e aprovar' }).click()
    await p.waitForFunction(() => window.calls.some(([name]) => name === 'openDocuments'))
    assert.deepEqual((await calls(p)).findLast(([name]) => name === 'openDocuments')[1], { domainId: d.id, jobId: jobs.aprovar.id, kind: 'spec' })
    assert.equal(await p.locator('.lg-branch-plan').count(), 0)
    // A confirmação vem das ações que acompanham a leitura.
    await p.evaluate(([jobId, decisionId]) => window.flow.navigate({ jobId, decisionId, act: 'approve' }), [jobs.aprovar.id, jobs.aprovar.decisions.find(x => x.state === 'open').id])
    await p.locator('.lg-branch-plan').waitFor()
    assert.match(await p.locator('.lg-branch-plan summary').innerText(), /feature\/12-cupom[\s\S]*a partir de main/)
    await fits(p, 'aprovar')
    await p.getByRole('button', { name: 'Confirmar', exact: true }).click()
    await p.waitForFunction(() => window.calls.some(([name, input]) => name === 'publication' && input.action === 'prepare'))
    const sent = await calls(p), [, approve] = sent.find(([name]) => name === 'action'), [, prepare] = sent.find(([name, input]) => name === 'publication' && input.action === 'prepare')
    assert.equal(approve.hold, true)
    assert.equal(approve.newBranch, undefined)
    assert.deepEqual(prepare.payload.choices, [{ repo: 'loja-app', mode: 'new', base: 'refs/remotes/origin/main', branch: 'feature/12-cupom-de-desconto-no-carrinho' }])
  }, async () => {
    const p = await panel('provando')
    // O relatório parcial do QA chega sem a etapa terminar.
    await p.getByText('3 de 5 comprovados').waitFor()
    assert.deepEqual(await shields(p), ['ok', 'ok', 'ok', 'work', 'work'])
    await p.locator('.sp-top').click()
    assert.match(await p.locator('.sp-row').first().innerText(), /Comprovado · aplicar\.test\.ts/)
    await fits(p, 'provando')
    // Tocar num critério abre a tela dele, como uma aba da entrega: as outras abas continuam à vista.
    await p.locator('.sp-row').first().click()
    await p.locator('.cr').waitFor()
    assert.deepEqual(await p.locator('.lg-detail-tabs button').allInnerTexts(), ['Painel', 'Resumo', 'Radar', 'Atividade', 'Evidências', 'R1.1'])
    assert.equal(await p.locator('.lg-detail-tabs [aria-pressed=true]').innerText(), 'R1.1')
    assert.match(await p.locator('.cr-head').innerText(), /R1\s*Aplicar um cupom no carrinho[\s\S]*R1\.1\s*Comprovado[\s\S]*Quando o cupom é válido, o total diminui na hora\./)
    assert.equal(await p.locator('.cr-nav small').innerText(), '1 de 5')
    // As ações ficam no topo, antes de qualquer bloco de leitura, agrupadas por quem trabalhou.
    const top = async selector => (await p.locator(selector).first().boundingBox()).y
    assert.ok(await top('.cr-bar') < await top('.cr-block'))
    // Só quem tem ação entra na barra: o QA, que ainda trabalha. Os dois aparecem em quem trabalhou.
    assert.deepEqual(await p.locator('.cr-group').evaluateAll(all => all.map(el => el.getAttribute('aria-label'))), ['Analista de QA'])
    assert.deepEqual(await p.locator('.cr-group button').allInnerTexts(), ['Orientar', 'Cancelar etapa'])
    assert.deepEqual(await p.locator('.cr-step header b').allInnerTexts(), ['Desenvolvedor', 'Analista de QA'])
    assert.match(await p.locator('.cr-evidence').innerText(), /aplicar\.test\.ts/)
    assert.deepEqual(await p.locator('.cr-files code').allInnerTexts(), FILES['R1.1'])
    await fits(p, 'criterio')
    await p.locator('.cr-bar [data-act=documents]').click()
    assert.equal((await calls(p)).findLast(([name]) => name === 'openDocuments')[1].focus, 'R1.1')
    // As setas trocam de critério sem sair da tela, e "Critérios" devolve à linha lida.
    await p.getByRole('button', { name: 'Próximo critério' }).click()
    assert.equal(await p.locator('.cr-nav small').innerText(), '2 de 5')
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Próximo critério')
    assert.equal(await p.locator('.lg-detail-tabs [aria-pressed=true]').innerText(), 'R1.2')
    await p.locator('.cr-nav [data-act=criteria]').click()
    await p.locator('.sp-pact[data-open=true]').waitFor()
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.value), 'R1.2')
    assert.equal(await p.locator('.cr').count(), 0)
  }, async () => {
    // Quem implementa marca a tarefa do plano em curso: ela aparece sob a frase do momento e na lista.
    const p = await panel('codigo')
    await p.locator('.ds-task').waitFor()
    assert.equal(await p.locator('.ds-task').innerText(), 'Tarefa 2 de 3 · Guardar um cupom por pedido')
    assert.equal(await p.locator('.pl-top b').innerText(), '1 de 3 tarefas do plano')
    assert.deepEqual(await p.locator('.pl-row').evaluateAll(all => all.map(el => el.dataset.state)), ['built', 'doing', 'todo'])
    // Etapas da entrega primeiro, depois as tarefas do plano e, por fim, os critérios.
    const y = async selector => (await p.locator(selector).boundingBox()).y
    assert.ok(await y('.lg-stages') < await y('.pl-todo') && await y('.pl-todo') < await y('.sp-pact'))
    assert.deepEqual(await p.locator('.lg-detail-tabs button').allInnerTexts(), ['Painel', 'Resumo', 'Radar', 'Atividade', 'Evidências'])
    await fits(p, 'tarefas')
    await p.locator('.pl-top').click()
    assert.equal(await p.locator('.pl-top').getAttribute('aria-expanded'), 'false')
  }, async () => {
    // O plano que espera a aprovação abre com as ações no alto e a lista de tarefas acima do texto.
    const p = await page('aprovar', 'index.html', { documents: { domainId: d.id, jobId: jobs.aprovar.id, at: 1, kind: 'plan' } })
    await p.setViewportSize({ width: 860, height: 820 })
    await p.locator('#documentArticle .pl-row').first().waitFor()
    assert.deepEqual(await p.locator('#documentArticle .pl-row .pl-title').allInnerTexts(), ['Aplicar o cupom', 'Guardar um cupom por pedido', 'Mostrar o desconto no resumo'])
    assert.deepEqual(await p.locator('#documentArticle li[data-plan-task]').evaluateAll(all => all.map(el => el.dataset.planTask + el.dataset.state)), ['1todo', '2todo', '3todo'])
    assert.equal(await p.locator('#documentArticle .pl-top b').innerText(), '0 de 3 tarefas do plano')
    assert.deepEqual(await p.locator('#documentDecision button').allInnerTexts(), ['Pedir ajustes', 'Aprovar'])
    assert.match(await p.locator('#documentDecision').innerText(), /Esperando a sua aprovação\s*Aprovar o plano/)
    await fits(p, 'plano')
    await p.locator('#documentDecision .lg-accent').click()
    await p.getByText('Confirme no painel do Legion, ao lado.').waitFor()
    assert.deepEqual((await calls(p)).findLast(([name]) => name === 'decide')[1], { domainId: d.id, jobId: jobs.aprovar.id, decisionId: jobs.aprovar.decisions.find(x => x.state === 'open').id, act: 'approve' })
    // A especificação da mesma versão traz as mesmas ações.
    await p.locator('#documentSpec').click()
    await p.locator('.sp-req').first().waitFor()
    assert.equal(await p.locator('#documentDecision').isVisible(), true)
    assert.equal(await p.locator('#documentArticle .pl-row').count(), 0)
  }, async () => {
    const p = await panel('comentario')
    assert.equal(await headline(p), 'Pediram uma mudança no PR')
    assert.equal(await p.locator('.sp-threads blockquote').count(), 1)
    await p.getByRole('button', { name: 'Ver mais 1' }).click()
    assert.equal(await p.locator('.sp-threads blockquote').count(), 2)
    await fits(p, 'comentario')
    await p.getByRole('button', { name: 'Corrigir' }).click()
    // Nada sai antes de a pessoa ler o texto inteiro e escolher.
    await p.locator('#lg-fix').waitFor()
    assert.equal(await p.locator('.sp-pick').count(), 2)
    assert.ok(!(await calls(p)).some(([name]) => name === 'publication'))
    await fits(p, 'correcao')
    for (const box of await p.locator('.sp-pick input').all()) await box.uncheck()
    assert.equal(await p.getByRole('button', { name: 'Enviar', exact: true }).isDisabled(), true)
    await p.locator('.sp-pick input').first().check()
    await p.getByRole('button', { name: 'Enviar', exact: true }).click()
    await p.waitForFunction(() => window.calls.some(([name, input]) => name === 'publication' && input.action === 'fix' && input.confirmed && input.payload.threads.join() === 'a'))
  }, async () => {
    // O teste do projeto mostra a saída real, e quem decide seguir é a pessoa.
    const p = await panel('testes')
    await p.locator('.sp-tests summary').click()
    assert.match(await p.locator('.sp-tests').innerText(), /1 teste do projeto falhou[\s\S]*package\.json[\s\S]*Saiu com código 1[\s\S]*recebeu undefined/)
    await p.locator('.lg-task[data-state=blocked]').click()
    await p.getByRole('button', { name: 'Seguir mesmo assim' }).waitFor()
    await fits(p, 'testes')
  }, async () => {
    const p = await panel('mergear')
    assert.equal(await headline(p), 'Pronto para o merge')
    await fits(p, 'mergear')
  }, async () => {
    const p = await panel('lendo')
    // Concluir antes do merge pede um segundo toque.
    await p.getByRole('button', { name: 'Concluir sem esperar o merge' }).click()
    await p.getByRole('button', { name: 'Confirmar: concluir sem merge' }).waitFor()
    assert.ok(!(await calls(p)).some(([name]) => name === 'publication'))
  }, async () => {
    const p = await panel('pronta')
    assert.match(await p.locator('.ds-numbers').innerText(), /5\/5\s*critérios/)
    await fits(p, 'pronta')
    // O Resumo mostra o que o Legion sabe medir quando ninguém informa tokens.
    await p.locator('.lg-detail-tabs [data-value=summary]').click()
    await p.locator('.lg-readings [data-value=sessions]').click()
    await p.locator('.lg-sessions li').first().waitFor()
    assert.match(await p.locator('.lg-extra').innerText(), /Desenvolvedor[\s\S]*24 KB[\s\S]*Os tokens aparecem quando a sessão grava o próprio registro/)
    await fits(p, 'consumo')
  }, async () => {
    const p = await page('duvida', 'index.html', doc('duvida'))
    await p.setViewportSize({ width: 860, height: 820 })
    await p.locator('.sp-ask').waitFor()
    assert.equal(await p.locator('.sp-req').count(), 3)
    // As posições dos comentários dependem do texto: ele tem de ser o do Markdown.
    const { projectMarkdown } = await import('../plugin/reader-markdown.mjs')
    const same = async body => assert.equal(await p.locator('.readerRendered').evaluate(el => el.textContent), (await projectMarkdown(body)).text)
    await same(spec)
    await fits(p, 'especificacao')
    await p.evaluate(next => { window.nextProof = next }, proofOf(jobs.aprovar))
    await p.locator('[data-choice="0"]').click()
    await p.locator('[data-criterion="R1.3"]').waitFor()
    await p.locator('.sp-ask').waitFor({ state: 'detached' })
    const [, input] = (await calls(p)).find(([name]) => name === 'answerSpec')
    assert.deepEqual([input.questionId, input.choice, input.revision, input.confirmed], ['Q1', 0, 1, true])
    await same(spec2)
    await fits(p, 'respondida')
  }, async () => {
    const p = await page('pronta', 'index.html', doc('pronta'))
    await p.locator('.sp-seal').waitFor()
    assert.match(await p.locator('.sp-seal').innerText(), /Guardada em docs\/specs\//)
    assert.equal(await p.locator('.sp-crit[data-state=ok]').count(), 5)
    await fits(p, 'comprovada')
  }, async () => {
    const p = await page('revisao', 'index.html', { review: { domainId: d.id, jobId: jobs.revisao.id } })
    await p.setViewportSize({ width: 900, height: 820 })
    await p.locator('.sp-group').first().waitFor()
    assert.deepEqual((await p.locator('.sp-group span').allInnerTexts()).map(text => text.split(' ·')[0]), ['R1', 'R2', 'R3', 'Especificação', 'Sem requisito'])
    await p.locator('.rv-row').first().waitFor()
    assert.equal((await calls(p)).filter(([name]) => name === 'diffs').length, 1, 'só o arquivo aberto é buscado')
    await p.locator('.sp-group[data-loose] + .rv-item').click()
    await p.locator('.rv-row').first().waitFor()
    await p.getByRole('button', { name: 'Pedir para desfazer' }).click()
    await p.waitForFunction(() => window.calls.some(([name, input]) => name === 'publication' && input.action === 'comment' && input.payload.path === 'src/tema/cores.ts'))
    await fits(p, 'revisao')
    await p.getByRole('button', { name: 'Arquivos', exact: true }).click()
    assert.equal(await p.locator('.sp-group').count(), 0)
  }].map(run => run()))
  assert.deepEqual(errors, [])
  console.log('OK · critérios, dúvida, prova parcial, revisão por requisito e PR até o merge')
} finally {
  await Promise.race([b.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
}
process.exit()
