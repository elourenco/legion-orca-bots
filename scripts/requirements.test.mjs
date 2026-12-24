import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerQuestion, contractOf, coverageOf, fileCriteria, openQuestions, readProof } from '../plugin/requirements.mjs'
import { followState, pullStage } from '../plugin/follow.mjs'
import { parsePull } from '../plugin/follow-github.mjs'
import { fixForm, followView, pactView, shieldRow } from '../plugin/proof-view.mjs'

const spec = `# Cupom

## Requisitos
### R1 · Aplicar um cupom
- **R1.1** Quando o cupom é válido, o total diminui.
- R1.2: Quando venceu, o motivo aparece.
  - detalhe que não é critério

### R2 — Um por pedido
- **R2.1** Um cupom novo substitui o anterior.

\`\`\`md
### R9 · Exemplo dentro de código
- **R9.1** Não conta.
\`\`\`

## Perguntas
- [ ] Q1 O cupom vale para o frete?
  - Só produtos → R1.3 O desconto vale só para os produtos.
  - Produtos e frete -> **R1.3** O desconto vale para tudo.
- [ ] Q2 Qual o nome do campo?
  - Cupom
  - Código

## Fora do escopo
- Criar cupons.
`

test('a especificação numerada vira contrato; sem números, a entrega segue como antes', () => {
  const contract = contractOf(spec)
  assert.deepEqual(contract.requirements.map(row => [row.id, row.title, row.criteria.map(item => item.id)]),
    [['R1', 'Aplicar um cupom', ['R1.1', 'R1.2']], ['R2', 'Um por pedido', ['R2.1']]])
  assert.equal(contract.requirements[0].criteria[1].text, 'Quando venceu, o motivo aparece.')
  assert.deepEqual(contract.questions[0].options[0], { label: 'Só produtos', criterion: { id: 'R1.3', text: 'O desconto vale só para os produtos.' } })
  assert.equal(contract.questions[1].options.length, 2)
  for (const plain of ['# Escopo\n\n- Um item', '', undefined, '### R1 · Sem critério']) assert.equal(contractOf(plain), null)
})

test('a resposta fecha a dúvida, cria o critério no requisito certo e preserva o resto', () => {
  const once = answerQuestion(spec, 'Q1', 1)
  assert.match(once, /R1\.2: Quando venceu, o motivo aparece\.\n  - detalhe que não é critério\n- \*\*R1\.3\*\* O desconto vale para tudo\.\n/)
  assert.match(once, /- \[x\] Q1 O cupom vale para o frete\?\n  - Produtos e frete\n- \[ \] Q2/)
  assert.deepEqual(openQuestions(contractOf(once)).map(row => row.id), ['Q2'])
  assert.equal(contractOf(once).questions[0].answer, 'Produtos e frete')
  const twice = answerQuestion(once, 'Q2', 0)
  assert.equal(openQuestions(contractOf(twice)).length, 0)
  assert.ok(twice.endsWith('## Fora do escopo\n- Criar cupons.\n'))
  assert.throws(() => answerQuestion(once, 'Q1', 0), /changed/)
  assert.throws(() => answerQuestion(spec, 'Q1', 5), /changed/)
  // Uma opção também pode trocar um critério que já existe.
  const replaced = answerQuestion(spec.replaceAll('R1.3', 'R1.1'), 'Q1', 0)
  assert.equal(replaced.match(/R1\.1/g).length, 1)
})

test('uma pergunta no meio dos requisitos não leva junto o que vem depois', () => {
  const mixed = '### R1 · A\n- **R1.1** Um.\n- [ ] Q1 Usa `cache`?\n  - Sim → R1.2 Usa **cache**.\n  - Não\n- **R1.3** Outro.\n  - detalhe do outro\n\n  - lista solta\n'
  assert.equal(contractOf(mixed).questions[0].options.length, 2)
  assert.deepEqual(contractOf(mixed).requirements[0].criteria.map(row => row.id), ['R1.1', 'R1.3'])
  const answered = answerQuestion(mixed, 'Q1', 0)
  assert.match(answered, /- \[x\] Q1 Usa `cache`\?\n  - Sim\n- \*\*R1\.3\*\* Outro\.\n  - detalhe do outro/)
  assert.match(answered, /- \*\*R1\.2\*\* Usa \*\*cache\*\*\./)
})

const contract = contractOf(answerQuestion(answerQuestion(spec, 'Q1', 0), 'Q2', 0))
const step = (id, type, state, patch = {}) => ({ id, type, state, profileId: type === 'qa' ? 'qa-engineer' : 'developer', access: type === 'qa' ? 'read' : 'write', attempts: [], ...patch })
const job = (dev, qa, patch = {}) => ({ contract, request: { repos: ['api'] }, nodes: [dev, qa], ...patch })
const states = value => coverageOf(...value).items.map(row => row.state)

test('cada critério acompanha código, prova, reprovação e mudança depois da prova', () => {
  const ids = ['R1.1', 'R1.2', 'R1.3', 'R2.1']
  const passed = ids.map(id => ({ id, state: 'passed', evidence: 'teste ' + id }))
  assert.deepEqual(states([job(step('d', 'task', 'pending'), step('q', 'qa', 'pending'))]), ['wait', 'wait', 'wait', 'wait'])
  assert.deepEqual(states([job(step('d', 'task', 'running'), step('q', 'qa', 'pending')), { d: [{ id: 'R1.1', state: 'done' }] }]), ['half', 'work', 'work', 'work'])
  assert.deepEqual(states([job(step('d', 'task', 'done'), step('q', 'qa', 'pending'))]), ['half', 'half', 'half', 'half'])
  assert.deepEqual(states([job(step('d', 'task', 'done'), step('q', 'qa', 'running')), { q: passed.slice(0, 2) }]), ['ok', 'ok', 'work', 'work'])
  const complete = coverageOf(job(step('d', 'task', 'done'), step('q', 'qa', 'done', { result: { outcome: 'passed', criteria: passed } })))
  assert.equal(complete.proven, 4)
  assert.equal(complete.items[0].evidence, 'teste R1.1')
  // O QA terminou sem falar do critério: ele não aparece como comprovado.
  assert.deepEqual(states([job(step('d', 'task', 'done'), step('q', 'qa', 'done', { result: { criteria: passed.slice(1) } }))]), ['loose', 'ok', 'ok', 'ok'])
  const failed = [{ id: 'R1.1', state: 'failed' }]
  assert.equal(states([job(step('d', 'task', 'done'), step('q', 'qa', 'blocked', { result: { outcome: 'rejected', criteria: failed } }))])[0], 'bad')
  assert.equal(states([job(step('d', 'task', 'done'), step('q', 'qa', 'done', { result: { outcome: 'waived', criteria: failed } }))])[0], 'waived')
  assert.deepEqual(states([job(step('d', 'task', 'pending'), step('q', 'qa', 'pending'), { proven: { 'R1.2': { at: 1 } } })]), ['wait', 'old', 'wait', 'wait'])
  assert.equal(coverageOf({ nodes: [] }), null)
})

test('o relatório do especialista só entra quando corresponde ao contrato', () => {
  const rows = readProof({ criteria: [{ id: 'R1.1', state: 'done', files: ['./src/a.ts', 'src/a.ts', '../fora', '/etc/passwd', 'b\\c'] },
    { id: 'R9.9', state: 'passed' }, { id: 'R1.2', state: 'talvez' }, null, { id: 'R2.1', state: 'passed', evidence: ' um\n teste ' }] }, contract)
  assert.deepEqual(rows, [{ id: 'R1.1', state: 'done', files: ['src/a.ts'] }, { id: 'R2.1', state: 'passed', evidence: 'um teste' }])
  assert.deepEqual(readProof('x', contract), [])
  assert.deepEqual(readProof(rows, null), [])
  const files = fileCriteria(job(step('d', 'task', 'done', { result: { criteria: rows } }), step('q', 'qa', 'pending')))
  assert.deepEqual([...files], [['["api","src/a.ts"]', ['R1.1']]])
  assert.equal(fileCriteria(job(step('d', 'task', 'done'), step('q', 'qa', 'pending'))), null)
})

const pull = patch => ({ state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: 'h1', reviewDecision: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'Testes', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } } }] }, ...patch })
const url = 'https://github.com/example/test/pull/7'
const checks = (...nodes) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes } } } }] } })
const thread = { reviewThreads: { nodes: [{ id: 't1', isResolved: false, path: 'src/a.ts', line: 3,
  first: { nodes: [{ body: 'Diga o dia. <!-- oculto -->', author: { login: 'pessoa' } }] }, comments: { nodes: [{ body: 'Diga o dia. <!-- oculto -->', createdAt: '2026-01-02T00:00:00Z' }] } },
{ id: 't2', isResolved: true, comments: { nodes: [{ body: 'x' }] } }] } }

test('o PR diz de quem é a vez: comentários, verificações, conflito, rascunho e merge', () => {
  const follow = { handled: {}, checks: {} }
  const stage = (patch, state = follow) => pullStage(state, parsePull(url, pull(patch)))
  assert.equal(stage({}), 'ready')
  assert.equal(stage(thread), 'comments')
  assert.deepEqual(parsePull(url, pull(thread)).threads, [{ id: 't1', path: 'src/a.ts', line: 3, author: 'pessoa', text: 'Diga o dia.', at: Date.parse('2026-01-02') }])
  assert.equal(stage(thread, { ...follow, handled: { t1: Date.parse('2026-01-02') } }), 'ready')
  assert.equal(stage(thread, { ...follow, handled: { t1: Date.parse('2026-01-01') } }), 'comments')
  const failing = checks({ __typename: 'CheckRun', name: 'Lint', status: 'COMPLETED', conclusion: 'FAILURE', title: 'x' })
  assert.equal(stage(failing), 'failed')
  // Um pedido que parece trazer credencial continua contando, sem mostrar o texto.
  const secret = structuredClone(thread)
  secret.reviewThreads.nodes[0].first.nodes[0].body = secret.reviewThreads.nodes[0].comments.nodes[0].body = 'use password = "changeme-123456789"'
  const [kept] = parsePull(url, pull(secret)).threads
  assert.equal(kept.withheld, true)
  assert.doesNotMatch(kept.text, /changeme/)
  assert.equal(stage(secret), 'comments')
  assert.equal(stage(checks({ __typename: 'StatusContext', context: 'ci', state: 'PENDING' })), 'checking')
  assert.equal(stage({ mergeable: 'CONFLICTING' }), 'conflict')
  assert.equal(stage({ mergeable: 'UNKNOWN' }), 'checking')
  assert.equal(stage({ isDraft: true }), 'draft')
  assert.equal(stage({ reviewDecision: 'REVIEW_REQUIRED' }), 'review')
  assert.equal(stage({ state: 'MERGED' }), 'merged')
  assert.equal(stage({ state: 'CLOSED' }), 'closed')
  assert.equal(pullStage(follow, undefined), 'reading')
  assert.throws(() => parsePull(url, null), /unknown/)
})

test('a faixa e o bloco do PR escapam textos de fora e resumem muitos critérios', () => {
  const evil = structuredClone(contract)
  evil.requirements[0].criteria[0].text = '<img src=x onerror=alert(1)>'
  const html = pactView(coverageOf({ ...job(step('d', 'task', 'pending'), step('q', 'qa', 'pending')), contract: evil }), { open: true })
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /4 critérios combinados/)
  assert.equal(shieldRow(Array(12).fill('ok')).match(/<svg/g).length, 7)
  assert.match(shieldRow(Array(12).fill('ok')), /\+5/)
  const attack = structuredClone(thread)
  attack.reviewThreads.nodes[0].first.nodes[0].body = attack.reviewThreads.nodes[0].comments.nodes[0].body = '<script>x</script>'
  const live = { gate: 'merge', follow: { pulls: { api: parsePull(url, pull(attack)) } },
    publication: { phase: 'follow', repos: [{ repo: 'api', receipt: { url, number: 7 } }] } }
  const view = followView(live, followState(live))
  assert.doesNotMatch(view, /<script>/)
  assert.match(view, /data-act="follow-fix"/)
  assert.equal(followView(live, null), '')
  // Antes de enviar, o texto aparece inteiro, escapado e sem caracteres que não se veem.
  const long = structuredClone(thread)
  long.reviewThreads.nodes[0].first.nodes[0].body = long.reviewThreads.nodes[0].comments.nodes[0].body = 'início ' + 'x'.repeat(900) + '\u202e\u{e0041} <b>fim</b>'
  live.follow.pulls.api = parsePull(url, pull({ ...long, ...checks({ __typename: 'CheckRun', name: 'Lint', status: 'COMPLETED', conclusion: 'FAILURE', title: 'Erro na linha 3' }) }))
  const form = fixForm(live, followState(live))
  assert.match(form, /x{900} &lt;b&gt;fim/)
  assert.match(form, /Lint[\s\S]*Erro na linha 3/)
  assert.equal(form.match(/type="checkbox"/g).length, 2)
})
