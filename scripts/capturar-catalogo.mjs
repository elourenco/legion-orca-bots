/**
 * Grava as imagens do catálogo do Orca e do README a partir do painel real, com uma equipe fictícia.
 * Uso: PLAYWRIGHT_MODULE=… PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=… node scripts/capturar-catalogo.mjs [pasta]
 * Sem pasta, a capa e as seis telas vão para plugin/ e as duas do README, para docs/assets/. Nada real é usado.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { registerHandlers } from '../plugin/worker.mjs'
import { Store } from '../plugin/store.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { contractOf } from '../plugin/requirements.mjs'
import { advance, event } from '../plugin/executions.mjs'
import { startFollow } from '../plugin/follower.mjs'
import { parsePull } from '../plugin/follow-github.mjs'
import { saveDiffs } from '../plugin/diffs.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = resolve(process.argv[2] || 'plugin'), extra = resolve(process.argv[2] || 'docs/assets')
const tmp = await mkdtemp(join(tmpdir(), 'legion-catalogo-'))
process.env.HOME = tmp
const folder = join(tmp, 'db')
const base = join(tmp, '.orca', 'bots')
const bot = { id: 'demo-legion', name: 'Legion Atlas', agent: 'claude' }
const chatId = randomUUID()
const minute = 60_000
const efforts = ['low', 'medium', 'high', 'xhigh'].map(value => ({ value }))
const models = {
  codex: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', description: 'Para tarefas complexas', isDefault: true, efforts },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', description: 'Para tarefas do dia a dia', efforts },
  ],
}

const handlers = new Map()
const app = registerHandlers({
  panels: { handle: (key, fn) => handlers.set(key, fn), post: async () => {} },
  host: { call: async name => name === 'project.list' ? { projects: [] } : name === 'storage.set' ? { ok: true } : { value: null } },
}, {
  folder,
  base,
  read: async args => args[0] === 'list' ? { bots: [bot] } : { botId: bot.id, items: [] },
  local: async args => {
    const command = args.join(' ')
    if (command === 'bot list') return { bots: [{ ...bot, paused: false, chats: { count: 1 } }] }
    if (args[0] === 'repo') return { repos: [] }
    if (args[0] === 'project') return { projects: [] }
    if (args[0] === 'mcp') return { servers: [{ name: 'GitHub' }] }
    if (command === 'agent list') return { truncated: false, agents: [{ orcaSessionId: chatId, state: 'done' }] }
    if (command === 'agent installed') return { agents: ['claude', 'codex', 'antigravity'].map(id => ({ id })) }
    if (args[0] === 'agent' && args[1] === 'models') return { models: models[args[3]] || [] }
    if (args[0] === 'bot' && args[1] === 'chats')
      return { bot: bot.name, chats: [{ id: 'orca_session_id:' + chatId, home: true }] }
    throw Error('Operação real proibida na captura.')
  },
})
const call = async (key, input) => {
  const result = await handlers.get(key)(input, { signal: AbortSignal.timeout(10000) })
  if (!result.ok) throw Error(key + ' · ' + result.error)
  return result.data
}

const spec = `# Convites offline

Quem organiza o evento pode enviar convites mesmo quando a conexão cai. O app guarda cada pedido até receber a confirmação da API.

## Requisitos

### R1 · Guardar o convite sem conexão

- **R1.1** Sem conexão, o convite entra na fila e aparece como pendente.
- **R1.2** A fila continua disponível quando o app é fechado e aberto de novo.

### R2 · Enviar quando a conexão voltar

- **R2.1** O envio recomeça sozinho, na ordem dos pedidos.
- **R2.2** Uma resposta perdida não gera convite duplicado.

## Fora do escopo

- Editar um convite que já está na fila.

## Perguntas

- [ ] Q1 O convite na fila pode ser cancelado?
  - Sim, até o envio começar → R1.3 Um convite pendente pode ser cancelado até o envio começar.
  - Não, só depois de enviado → R1.3 Um convite pendente não pode ser cancelado.
`
const searchSpec = `# Busca de convidados por nome

## Requisitos

### R1 · Encontrar pelo nome

- **R1.1** A lista mostra só quem tem o texto no nome.
- **R1.2** Acentos e maiúsculas não mudam o resultado.

### R2 · Dizer quando não há ninguém

- **R2.1** Sem resultado, a tela sugere limpar a busca.
`
const reminderSpec = `# Lembrete na véspera

## Requisitos

### R1 · Avisar na véspera

- **R1.1** O convidado confirmado recebe um lembrete na véspera.
- **R1.2** O horário do evento aparece no fuso do evento.

### R2 · Respeitar quem cancelou

- **R2.1** Quem cancelou não recebe lembrete.
`
const attendanceSpec = `# Exportar a lista de presença

## Requisitos

### R1 · Baixar a lista

- **R1.1** O arquivo traz nome, presença e acompanhantes.
- **R1.2** A exportação respeita o filtro da tela.

### R2 · Mostrar o botão

- **R2.1** O botão aparece só com convidados na lista.
`
const change = (path, rows, created) => ({ path, diff: `diff --git a/${path} b/${path}\n${created ? 'new file mode 100644\n' : ''}--- ${created ? '/dev/null' : 'a/' + path}\n+++ b/${path}\n` +
  `@@ -1,${rows.filter(row => row[0] !== '+').length} +1,${rows.filter(row => row[0] !== '-').length} @@\n${rows.join('\n')}\n` })
const attendanceFiles = [
  change('src/presenca/exportar.ts', [
    " import { formatarNome } from '../convidados/nome'",
    ' ',
    '-export function exportar(convidados: Convidado[]) {',
    "-  return convidados.map(c => c.nome).join('\\n')",
    '+const colunas = [\'Nome\', \'Presença\', \'Acompanhantes\']',
    '+',
    '+export function exportar(convidados: Convidado[], filtro: Filtro) {',
    '+  const linhas = convidados',
    '+    .filter(convidado => filtro.aceita(convidado))',
    '+    .map(c => [formatarNome(c), c.presenca, c.acompanhantes])',
    "+  return [colunas, ...linhas].map(linha => linha.join(';')).join('\\n')",
    ' }',
    ' ',
    ' export const nomeDoArquivo = (evento: Evento) =>',
    '   `presenca-${evento.id}.csv`',
  ]),
  change('src/presenca/exportar.test.ts', ["+test('R1.1 traz nome, presença e acompanhantes', () => {", "+  expect(exportar([ana], todos)).toContain('Ana;Confirmada;2')", '+})', '+', "+test('R1.2 respeita o filtro', () => {", '+  expect(exportar([ana, rui], confirmados)).not.toContain(\'Rui\')', '+})'], true),
  change('src/presenca/Lista.tsx', [' <Cabecalho titulo="Presença">', '+  {convidados.length > 0 && <BotaoExportar />}', ' </Cabecalho>']),
  change('src/tema/cores.ts', [' export const cores = {', "-  destaque: '#0a7d62',", "+  destaque: '#0b8a6c',", ' }']),
]
const plan = '# Plano\n\nPersistir a fila localmente, usar uma chave por convite e validar a reconexão.\n'

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
let store
try {
  await mkdir(output, { recursive: true })
  await mkdir(join(base, 'atlas'), { recursive: true })
  await writeFile(join(base, 'atlas', 'bot.json'), JSON.stringify(bot))
  await call('overview', {})
  await call('welcomeSeen', {})
  await call('graphSeen', {})

  // Em densidade 2, o texto do painel continua nítido dentro da composição.
  const context = await browser.newContext({ viewport: { width: 420, height: 860 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  const errors = []
  await context.exposeFunction('invoke', async (key, input) => handlers.get(key)(input, { signal: AbortSignal.timeout(10000) }))
  await context.route('**/*', route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!/^(locales\/)?[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
    const type = { mjs: 'application/javascript', css: 'text/css', png: 'image/png', html: 'text/html' }
    return route.fulfill({ path: resolve('plugin', file), contentType: type[file.split('.').at(-1)] })
  })
  // `target` abre a aba central de um documento ou da revisão, como o Orca faz.
  const open = async ({ target, width = 420, height = 860 } = {}) => {
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height })
    await page.addInitScript(target => {
      const saved = new Map()
      window.orca = {
        locale: 'pt-BR',
        document: target ? { get: async () => ({ content: { text: JSON.stringify(target) } }) } : undefined,
        plugin: {
          request: (name, input) => window.invoke(name, input),
          on: (key, fn) => window.addEventListener('plugin-' + key, event => fn(event.detail)),
        },
        storage: {
          // Sem memória entre janelas: cada captura começa na lista.
          get: async key => saved.get(key) ?? null,
          set: async (key, value) => { saved.set(key, value) },
        },
      }
      document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    }, target)
    await page.goto('http://localhost/index.html')
    return page
  }
  const grab = async (page, name) => {
    await page.mouse.move(0, 0)
    await page.waitForFunction(() => !document.getElementById('refreshFeedback')?.textContent, null, { timeout: 6000 }).catch(() => {})
    await page.evaluate(() => { document.activeElement?.blur(); return Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))) })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(wide <= 1, name + ' · ' + wide + ' px além da largura')
    return 'data:image/png;base64,' + (await page.screenshot()).toString('base64')
  }

  const page = await open()
  const domainId = await page.evaluate(async id => {
    const { parseDomainFields } = await import('./domain-editor.mjs')
    const { parsed } = parseDomainFields({ name: 'Atlas', workspace: '~/Workspace/Atlas', repos: 'atlas-app\natlas-api', botId: id })
    const result = await window.invoke('createDomain', { ...parsed, requestId: crypto.randomUUID() })
    if (!result.ok) throw new Error(result.error)
    return result.data.id
  }, bot.id)
  store = new Store(folder)
  const team = store.domain(domainId)
  const preview = await call('bootstrapPreview', { domainId, revision: team.revision })
  await call('activateDomain', { domainId, revision: team.revision, hash: preview.hash })

  const stepsOf = row => row.waves.flat().map(id => row.nodes.find(node => node.id === id))
    .filter(node => node && !['start', 'finish'].includes(node.type))
  const begin = async demand => (await call('start', {
    domainId, revision: team.revision, requestId: randomUUID(), demand: { repos: ['atlas-app'], ...demand },
  })).id
  const claim = jobId => store.db.prepare('INSERT INTO claims VALUES(?,?,?,?)').run(randomUUID(), jobId, domainId, '[]')
  const finish = (step, minutes, tokens) => {
    const end = Date.now() - minutes * minute
    step.state = 'done'
    step.attempts.push({ id: randomUUID(), profileId: step.profileId, start: end - 3 * minute, end, state: 'done',
      provider: 'codex', metrics: { inputTokens: tokens, outputTokens: Math.round(tokens / 6) } })
  }
  const models = { developer: 'gpt-6.2-sol', 'qa-engineer': 'gemini-4-neon', reviewer: 'claude-opus-5-6' }
  const agents = { 'qa-engineer': 'antigravity', reviewer: 'claude' }
  const run = (step, minutes, tokens) => {
    step.state = 'running'
    step.attempts.push({ id: randomUUID(), profileId: step.profileId, start: Date.now() - minutes * minute, state: 'running',
      model: models[step.profileId], provider: agents[step.profileId] ?? 'codex', metrics: { inputTokens: tokens, outputTokens: Math.round(tokens / 6) } })
  }

  // 1. Uma entrega com especificação e plano à espera da decisão.
  const invites = await begin({ stage: 'entrega', title: 'Sincronização offline dos convites', local: true,
    criteria: 'Não duplicar convites após reconexão.' })
  const live = inJob(store, domainId, invites, row => {
    Object.assign(row, { runId: 'demo', state: 'running', source: 'chat', chatId, createdAt: Date.now() - 6 * minute, item: { number: 52, uid: 'demo-convites' } })
  })
  leadReport(store, domainId, invites, {
    stepId: 'plano', requestId: randomUUID(), version: live.version, outcome: 'passed',
    summary: 'Persistir a fila localmente, usar uma chave por convite e validar a reconexão.',
    documents: { spec, plan },
  })
  // 2. Uma entrega aprovada, com Developer e QA em paralelo.
  const proofs = join(tmp, 'provas')
  await mkdir(proofs, { mode: 0o700 })
  await writeFile(join(proofs, 'criterios.json'), JSON.stringify([{ id: 'R1.1', state: 'passed', evidence: 'busca.test.ts' }, { id: 'R1.2', state: 'passed', evidence: 'busca.test.ts' }]), { mode: 0o600 })
  const search = await begin({ stage: 'entrega', title: 'Busca de convidados por nome', integration: true, ux: true })
  inJob(store, domainId, search, row => {
    const steps = stepsOf(row)
    // O código está pronto. QA e revisão trabalham ao mesmo tempo, e o QA já provou dois critérios.
    const checking = steps.filter(step => ['qa', 'review'].includes(step.type))
    const before = steps.slice(0, steps.indexOf(checking[0]))
    before.forEach((step, i) => {
      if (step.auto || step.type === 'approval') step.state = 'done'
      else finish(step, 24 - i, 5200 + 640 * i)
      if (step.profileId === 'developer') step.result = { outcome: 'passed', summary: 'Busca pronta.', criteria: ['R1.1', 'R1.2', 'R2.1'].map(id => ({ id, state: 'done' })) }
    })
    checking.forEach((step, i) => run(step, 6 - i, 7300))
    checking.find(step => step.type === 'qa').attempts.at(-1).contextDir = proofs
    row.approval = 'demo'
    row.contract = contractOf(searchSpec)
    row.state = 'running'
    row.chatId = chatId
    row.runId = 'demo-busca'
    row.createdAt = Date.now() - 32 * minute
    row.revision = '68a1f203d97c'.repeat(4).slice(0,40)
    row.targets = { 'atlas-app': row.revision }
    for (const step of before) if (step.result?.criteria) step.result.revision = row.revision
    const qa = checking.find(step => step.type === 'qa')
    for (const [label, reference] of [
      ['Busca pelo nome completo', 'busca.test.ts · R1.1'],
      ['Busca sem acentos', 'busca.test.ts · R1.2'],
    ]) row.artifacts.push({ label, reference, at: Date.now() - minute, revision: row.revision,
      stepId: qa.id, attempt: qa.attempts.at(-1).id })
    row.events[0].at = row.createdAt
    for (const [kind,step,age] of [
      ['approve',before.find(s => s.type === 'approval'),22],
      ['running',before.find(s => s.profileId === 'developer'),18],
      ['checks',before.find(s => s.type === 'freeze-revision'),10],
      ['running',checking[0],6], ['running',checking[1],5],
    ]) {
      event(row,kind,step)
      row.events.at(-1).at = Date.now() - age * minute
    }
    claim(row.id)
    claim(row.id)
  })
  // 3. Uma consulta em andamento e um plano na fila.
  const ask = await begin({ stage: 'consulta', title: 'Quais limites de taxa a API aplica?' })
  inJob(store, domainId, ask, row => {
    run(stepsOf(row)[0], 1, 2100)
    row.state = 'running'
    claim(row.id)
  })
  await begin({ stage: 'plano', title: 'Paginação na lista de pedidos' })
  // 4. Uma entrega publicada, com um comentário no PR à espera de resposta.
  const reminder = await begin({ stage: 'entrega', title: 'Lembrete na véspera do evento', local: true })
  inJob(store, domainId, reminder, row => {
    row.contract = contractOf(reminderSpec)
    const criteria = state => ['R1.1', 'R1.2', 'R2.1'].map(id => ({ id, state, ...(state === 'passed' ? { evidence: 'lembrete.test.ts' } : {}) }))
    stepsOf(row).forEach((step, i) => {
      if (step.profileId === 'orchestrator' || step.type === 'approval' || step.auto) step.state = 'done'
      else finish(step, 70 - i, 4100)
      if (step.type === 'qa') step.result = { outcome: 'passed', summary: 'Critérios conferidos.', criteria: criteria('passed') }
      else if (step.profileId === 'developer') step.result = { outcome: 'passed', summary: 'Lembrete criado.', criteria: criteria('done') }
    })
    const revision = 'a'.repeat(40), url = 'https://github.com/example/atlas-app/pull/128'
    for (const step of stepsOf(row)) if (step.result?.criteria) step.result.revision = revision
    Object.assign(row, { state: 'decision', gate: 'publication', approval: 'demo', revision, chatId, runId: 'demo-lembrete', createdAt: Date.now() - 95 * minute,
      item: { number: 49, uid: 'demo-lembrete' }, branchReady: true, branchBindings: { 'atlas-app': { branch: 'lembrete-vespera', base: 'main', workspace: '/tmp/atlas-app' } },
      checks: { at: Date.now(), repos: { 'atlas-app': { altered: [], touched: [], results: [
        { command: 'npm ci', passed: true, code: 0, ms: 8200, tail: '' }, { command: 'npm test', passed: true, code: 0, ms: 14100, tail: '' }] } } },
      publication: { phase: 'review', revision, seen: [], comments: [], repos: [{ repo: 'atlas-app', branch: 'lembrete-vespera', base: 'main', tree: 't', files: [], receipt: { url, number: 128 } }] } })
    row.initialReview = [
      { repo: 'atlas-app', kind: 'thread', pointId: 'comentario', author: 'marina-r', text: 'O horário precisa usar o fuso do evento.' },
      { repo: 'atlas-app', kind: 'thread', pointId: 'antecedencia', author: 'leo-dev', text: 'Podemos enviar o lembrete dois dias antes?' },
    ]
    startFollow(row)
    row.followSpans = [[Date.now() - 3 * minute, null]]
    row.follow.pulls['atlas-app'] = parsePull(url, { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: revision,
      commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: ['Tipos', 'Testes', 'Build'].map(name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS' })) } } } }] },
      reviewThreads: { nodes: row.initialReview.map(({ pointId, text, author }) => {
        const nodes = [{ body: text, author: { login: author }, createdAt: '2026-12-24T10:00:00Z' }]
        return { id: pointId, isResolved: false, path: 'src/lembrete/enviar.ts', line: 18, first: { nodes }, comments: { nodes } }
      }) } })
    advance(row)
  })

  const card = id => `.lg-card[data-key="row-${id}"] [data-act=open], [data-act=open][data-value="${id}"]`
  const flow = async (id, size) => {
    const view = await open(size)
    await view.locator(`.nb-team[data-domain="${domainId}"]`).first().click()
    await view.locator('.lg-ready-ask').waitFor()
    if (id) {
      await view.locator(card(id)).first().click()
      await view.locator('.ds-stage').waitFor()
    }
    return view
  }

  const list = await grab(await flow('', { width: 860, height: 700 }), 'entregas')
  const listNarrow = await grab(await flow('', { height: 730 }), 'entregas estreita')

  const running = await flow(search, { height: 800 })
  await running.getByText('2 de 3 comprovados').waitFor()
  const scene = await grab(running, 'fluxo')
  await running.locator('.sp-top').click()
  await running.locator('.sp-pact').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 76))
  const proof = await grab(running, 'provas')

  const align = locator => locator.evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 68))
  // O critério abre na própria tela; a captura começa nas abas da entrega.
  await running.locator('.sp-row[data-act=outcome]').first().click()
  await running.locator('.cr .cr-bar').waitFor()
  await align(running.locator('.lg-detail-tabs'))
  const outcomes = await grab(running, 'resultados')
  await running.locator('.cr-nav [data-act=criteria]').click()
  await running.locator('.sp-pact').waitFor()
  await running.locator('.lg-stages-toggle').click()
  await running.setViewportSize({ width: 420, height: 760 })
  await align(running.locator('.lg-stages'))
  const steps = await grab(running, 'etapas')
  const captureTab = async (key, width = 420) => {
    const tab = await flow(search, { width, height: 800 })
    await tab.locator(`.lg-detail-tabs [data-act=view][data-value="${key}"]`).click()
    if (key === 'evidence') await tab.locator('.lg-proof').first().waitFor()
    await tab.evaluate(() => scrollTo(0,0))
    return grab(tab, key)
  }
  const timeline = await captureTab('activity')
  const evidence = await captureTab('evidence')
  const execution = await captureTab('graph', 920)

  const pull = await flow(reminder, { height: 800 })
  await pull.getByText('O horário precisa usar').first().waitFor()
  const pullView = await grab(pull, 'pr')
  const answers = pull.locator('#lg-answers')
  await answers.locator('summary').click()
  await answers.locator('[data-answer]').first().fill('Corrigi o fuso e adicionei um teste para eventos em outra região.')
  await answers.locator('[data-resolve]').first().check()
  await answers.locator('[data-reopen]').first().check()
  await answers.locator('[data-answer]').last().fill('Mantive a véspera, como combinado. Podemos avaliar a mudança em outro pedido.')
  await pull.setViewportSize({ width: 420, height: 740 })
  await answers.evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 68))
  const button = answers.getByRole('button', {name:'Publicar respostas'})
  for (const width of [320, 420]) {
    await pull.setViewportSize({width, height:740})
    const layout = await answers.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect()
      const field = box('.lg-replies-reply'), submit = box('[type=submit]'), list = box('details')
      return submit.top >= box('[data-point]:last-of-type').bottom && submit.bottom <= list.bottom &&
        Math.abs(field.left - submit.left) < 1 && Math.abs(field.right - submit.right) < 1
    })
    assert.ok(layout, 'Botão fora do cartão de respostas em ' + width)
  }
  await pull.setViewportSize({ width: 420, height: 685 })
  await align(answers)
  const replies = await grab(pull, 'respostas do review')
  await answers.locator('summary').click()
  assert.equal(await button.isVisible(), false)

  const documents = await open({ target: { documents: { domainId, jobId: invites, at: 1 } }, width: 860, height: 800 })
  await documents.locator('#documentArticle .sp-crit').first().waitFor()
  await documents.locator('.sp-ask').waitFor()
  const specification = await grab(documents, 'documentos')

  // 5. Uma entrega com o código à espera da revisão da pessoa, com os arquivos ligados aos critérios.
  const attendance = await begin({ stage: 'entrega', title: 'Exportar a lista de presença', local: true })
  inJob(store, domainId, attendance, row => {
    row.contract = contractOf(attendanceSpec)
    const files = saveDiffs(store, row.id, attendanceFiles)
    const built = [{ id: 'R1.1', files: ['src/presenca/exportar.ts', 'src/presenca/exportar.test.ts'] }, { id: 'R1.2', files: ['src/presenca/exportar.ts'] }, { id: 'R2.1', files: ['src/presenca/Lista.tsx'] }]
    stepsOf(row).forEach((step, i) => {
      if (step.profileId === 'orchestrator' || step.type === 'approval' || step.auto) step.state = 'done'
      else finish(step, 40 - i, 4100)
      if (step.type === 'qa') step.result = { outcome: 'passed', summary: 'Critérios conferidos.', criteria: built.map(({ id }) => ({ id, state: 'passed', evidence: 'exportar.test.ts' })) }
      else if (step.profileId === 'developer') step.result = { outcome: 'passed', summary: 'Exportação pronta.', criteria: built.map(item => ({ ...item, state: 'done' })) }
    })
    const revision = 'b'.repeat(40)
    for (const step of stepsOf(row)) if (step.result?.criteria) step.result.revision = revision
    Object.assign(row, { state: 'decision', gate: 'publication', approval: 'demo', revision, chatId, runId: 'demo-presenca', createdAt: Date.now() - 48 * minute,
      item: { number: 53, uid: 'demo-presenca' }, branchReady: true, branchBindings: { 'atlas-app': { branch: 'exportar-presenca', base: 'main', workspace: '/tmp/atlas-app' } },
      publication: { phase: 'review', revision, seen: [], comments: [], repos: [{ repo: 'atlas-app', branch: 'exportar-presenca', base: 'main', tree: 't', files }] } })
  })
  const review = await open({ target: { review: { domainId, jobId: attendance } }, width: 900, height: 660 })
  await review.locator('.rv-item').filter({ hasText: 'exportar.ts' }).first().click()
  await review.getByText('const colunas').first().waitFor()
  const reviewView = await grab(review, 'revisão')

  // 6. Uma consulta respondida, com um achado que pode virar entrega.
  const organized = await begin({ stage: 'consulta', title: 'Como o aplicativo está organizado' })
  const reading = inJob(store, domainId, organized, row => Object.assign(row, { runId: 'demo-consulta', state: 'running', source: 'chat', chatId, createdAt: Date.now() - 22_000 }))
  leadReport(store, domainId, organized, { stepId: 'responder', requestId: randomUUID(), version: reading.version, outcome: 'passed',
    summary: 'É uma SPA React, separada em telas, componentes e módulos por domínio.', answer: {
      sections: [{ title: 'Onde fica', rows: [{ label: 'Telas', text: '`src/pages`' }, { label: 'Interface', text: '`src/components`' }, { label: 'Domínios', text: '`src/modules`' }] },
        { title: 'De onde vêm os dados', rows: [{ label: 'API', text: 'Convites, presença e pagamentos' }, { label: 'Busca', text: 'Convidados e eventos' }] }],
      attention: [{ text: 'A tela de modelos existe sem rota em `App.tsx`.', request: 'Criar a rota da tela de modelos em `App.tsx`' }] } })
  const answerPage = await open({ height: 800 })
  await answerPage.locator(`.nb-team[data-domain="${domainId}"]`).first().click()
  await answerPage.locator(card(organized)).first().click()
  await answerPage.locator('.cq').waitFor()
  const answer = await grab(answerPage, 'consulta')
  await answerPage.getByRole('button', { name: /Criar entrega/ }).click()
  await answerPage.locator('.lg-compose-preview').waitFor()
  const create = await grab(answerPage, 'criar entrega')

  const profiles = await open({ height: 800 })
  await profiles.locator('#teamTab').click()
  await profiles.locator(`#team [data-de-team="${domainId}"]`).first().click()
  await profiles.locator('.lp-team [data-st-role=developer]').waitFor()
  await profiles.locator('.lp-team').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 58))
  const people = await grab(profiles, 'equipe')
  await profiles.locator('.lp-team [data-st-role=developer]').first().click()
  await profiles.locator('.lp-editor .mp-card').first().waitFor()
  await profiles.locator('.lp-editor').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 76))
  const editor = await grab(profiles, 'perfil')

  // 7. A aba Graph com a fila andando e o raio-x de um projeto com a memória. O estado é fictício: nada é indexado aqui.
  const mapped = [['atlas-app', ['react-native', 'typescript'], 2964], ['atlas-api', ['elysia', 'backend', 'typescript', 'bun'], 3058], ['atlas-admin', ['react', 'frontend', 'typescript'], 532],
    ['atlas-pagamentos', ['dotnet'], 508], ['atlas-convites', ['nextjs', 'react', 'frontend'], 933], ['atlas-design', ['react', 'frontend'], 210]]
  const graphScreen = async (states, running, inspect) => {
    const projects = mapped.map(([name, tags, files], i) => ({ key: name, name, folder: name, root: '/' + name, member: i < 5, tags, on: states[i] !== 'off', state: states[i],
      files: states[i] === 'ready' ? files : 0, at: Date.now() - 3 * minute, position: states.slice(0, i + 1).filter(state => state === 'queued').length, error: null }))
    handlers.set('graph', async () => ({ ok: true, data: { decided: true, interval: 15, running, index: { at: Date.now(), bytes: 289 * 1048576, files: 8205 }, error: null, bot: 'connected',
      program: { installed: true, installing: false, error: null, version: '1.6.7', command: '' }, projects } }))
    const view = await open({ height: 800 })
    await view.locator('#graphTab').click()
    await view.locator('.gr-row').first().waitFor()
    if (inspect) {
      handlers.set('graphProject', async ({ key }) => ({ ok: true, data: { key, ...inspect.data } }))
      await view.getByRole('button', { name: 'Ver o raio-x de ' + inspect.name }).click()
      await view.locator('.gr-notes li').first().waitFor()
    }
    return grab(view, 'graph')
  }
  const mapping = await graphScreen(['ready', 'ready', 'running', 'queued', 'queued', 'off'], { key: 'atlas-admin', step: 'indexing' })
  const decided = Date.parse('2026-12-12T12:00:00Z')
  const inspected = await graphScreen(mapped.map(() => 'ready'), null, { name: 'atlas-api', data: { branch: 'main',
    facts: { functions: 4120, classes: 312, interfaces: 548, routes: 236, screens: 0, methods: [['GET', 128], ['POST', 71], ['PUT', 24], ['DELETE', 13]].map(([method, n]) => ({ method, n })),
      used: [['ErroDeDominio', 'class', 'src/nucleo/erros.ts', 142], ['autorizar', 'function', 'src/nucleo/acesso.ts', 97], ['salvarOptOut', 'function', 'src/avisos/optOut.ts', 5]].map(([name, kind, file, n], i) => ({ name, kind, file, line: [8, 21, 42][i], n })) },
    notes: { total: 2, rows: [{ kind: 'memory', text: 'No atlas-api, o opt-out vale por canal, nunca para a conta inteira.', at: decided },
      { kind: 'learned', text: 'Rodar o teste de contrato depois de mudar uma rota.', at: decided }] } } })

  const brand = (await readFile(resolve('plugin/index.html'), 'utf8')).match(/<symbol id="legion-mark"[\s\S]*?<\/symbol>/)[0]
  const waves = Array.from({ length: 9 }, (_, i) =>
    `<path d="M${1270 + i * 30} -10C${1200 + i * 34} 90 ${1500 + i * 14} 70 1620 ${236 - i * 22}"/>`).join('')
  const canvas = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const compose = async (file, body) => {
    await canvas.setContent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>
      body{margin:0;width:1600px;height:1000px;overflow:hidden;position:relative;color:#effcf8;
        font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:linear-gradient(115deg,#061c2b,#0a3a40 62%,#0c5450)}
      .waves{position:absolute;inset:0;fill:none;stroke:#58d8b8;stroke-width:1.5;opacity:.26}
      img{display:block;border-radius:20px;outline:2px solid #3f8f86;background:#14171d;box-shadow:0 30px 70px rgb(2 14 20 / .5)}
      .copy{position:absolute;left:84px;top:0;bottom:0;width:470px;display:flex;flex-direction:column;justify-content:center}
      .copy .mark{display:flex;align-items:center;gap:14px;margin-bottom:46px;font-size:30px;font-weight:700;letter-spacing:-.03em}
      .copy .mark svg{width:44px;height:50px}
      .copy h1{margin:0;font-size:60px;line-height:1.06;letter-spacing:-.035em;font-weight:680;text-wrap:balance}
      .copy p{margin:26px 0 0;color:#b9dcd6;font-size:25px;line-height:1.46;text-wrap:pretty}
      .stage{position:absolute;left:626px;right:64px;top:0;bottom:0;display:flex;align-items:center;justify-content:center;gap:30px}
      .stage img{height:auto}.duo img{width:428px}.duo img+img{margin-top:76px}.duo img:first-child{margin-bottom:76px}.wide img{width:910px}
    </style><svg width="0" height="0" style="position:absolute">${brand}</svg><svg class="waves" viewBox="0 0 1600 1000">${waves}</svg>${body}</html>`)
    await canvas.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
    await canvas.screenshot({ path: file })
  }
  const feature = (name, title, text, ...images) => compose(name, `<div class="copy"><div class="mark"><svg><use href="#legion-mark"/></svg>Legion</div>
    <h1>${title}</h1><p>${text}</p></div><div class="stage ${images.length > 1 ? 'duo' : 'wide'}">${images.map(src => `<img alt="" src="${src}">`).join('')}</div>`)
  const screen = name => join(output, name + '.png')
  await feature(screen('tela-entregas'), 'Veja o que precisa de você', 'Várias entregas ao mesmo tempo, em um ou mais projetos. Cada escudo é um critério de aceite.', list)
  await feature(screen('tela-documentos'), 'Combine o resultado antes do código', 'Requisitos numerados e critérios que podem ser provados. Responda às dúvidas e comente em qualquer trecho.', specification)
  await feature(screen('tela-fluxo'), 'Acompanhe pela Órbita', 'Veja quem está trabalhando e abra cada critério para conferir as provas da revisão atual.', scene, outcomes)
  await feature(join(extra,'legion-etapas.png'), 'Do requisito à prova', 'Compare os critérios com as evidências de cada especialista e identifique o que ainda precisa de verificação.', proof, evidence)
  await feature(join(extra,'legion-atividade.png'), 'Acompanhe cada etapa', 'Veja quem assumiu cada tarefa e consulte a sequência de decisões e tentativas da entrega.', steps, timeline)
  await feature(join(extra,'legion-dependencias.png'), 'Veja a rota da entrega', 'Confira quais etapas podem avançar em paralelo e quais dependem de outra tarefa.', execution)
  await feature(screen('tela-revisao'), 'Revise o código pelo requisito', 'Os arquivos aparecem junto do critério que atendem. O que ficou sem requisito fica à vista.', reviewView)
  await feature(screen('tela-pr'), 'Responda ao review em lote', 'Confira cada resposta. Resolva os pontos atendidos e deixe as divergências abertas no GitHub.', pullView, replies)
  await feature(screen('tela-equipe'), 'Monte a equipe do seu jeito', 'Agente, modelo, esforço, skills e MCPs por especialista, com as contas que você já usa no Orca.', people, editor)
  await feature(join(extra, 'legion-consulta.png'), 'Pergunte antes de mudar', 'A resposta vem em partes, com o que vale atenção. Um achado vira entrega com o pedido preenchido.', answer, create)
  await feature(join(extra, 'legion-graph.png'), 'O grafo do código, com a memória', 'Todos os projetos em um índice só. O raio-x mostra o que uma mudança afeta e o que a equipe já decidiu.', mapping, inspected)
  await compose(screen('capa-legion'), `<style>
      header{position:absolute;left:72px;top:54px;display:flex;align-items:center}
      header svg{width:116px;height:132px}
      header h1{margin:0 0 0 38px;font-size:122px;line-height:1;letter-spacing:-.055em;font-weight:720}
      header div{margin-left:84px}
      header small{display:block;color:#83f2cf;font-size:22px;font-weight:650;letter-spacing:.16em}
      header b{display:block;margin-top:12px;font-size:40px;line-height:1.16;letter-spacing:-.02em;font-weight:620}
      main{position:absolute;left:123px;top:254px;display:flex;gap:46px}
      main img{width:420px;height:690px;object-fit:cover;object-position:top}
    </style><header><svg><use href="#legion-mark"/></svg><h1>Legion</h1>
    <div><small>PLUGIN PARA ORCA</small><b>Do chat ao PR, com provas.<br>Você decide o que publicar.</b></div></header>
    <main><img alt="" src="${listNarrow}"><img alt="" src="${scene}"><img alt="" src="${replies}"></main>`)
  assert.deepEqual(errors, [])
  console.log('OK · capa e 6 telas em ' + output + ', galeria do README em ' + extra)
} finally {
  store?.close()
  app.dispose()
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
  await rm(tmp, { recursive: true, force: true })
}
process.exit()
