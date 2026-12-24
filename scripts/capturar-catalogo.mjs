/**
 * Grava a capa e as telas do catálogo do Orca a partir do painel real, com uma equipe fictícia.
 * Uso: PLAYWRIGHT_MODULE=… PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=… node scripts/capturar-catalogo.mjs [pasta]
 * Sem pasta, grava em plugin/. Nenhum agente, conta ou projeto real é usado.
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
import { advance } from '../plugin/executions.mjs'
import { startFollow } from '../plugin/follower.mjs'
import { parsePull } from '../plugin/follow-github.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = resolve(process.argv[2] || 'plugin')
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
const plan = '# Plano\n\nPersistir a fila localmente, usar uma chave por convite e validar a reconexão.\n'

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
let store
try {
  await mkdir(output, { recursive: true })
  await mkdir(join(base, 'atlas'), { recursive: true })
  await writeFile(join(base, 'atlas', 'bot.json'), JSON.stringify(bot))
  await call('overview', {})
  await call('welcomeSeen', {})

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('invoke', async (key, input) => handlers.get(key)(input, { signal: AbortSignal.timeout(10000) }))
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!/^(locales\/)?[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
    const type = { mjs: 'application/javascript', css: 'text/css', png: 'image/png', html: 'text/html' }
    return route.fulfill({ path: resolve('plugin', file), contentType: type[file.split('.').at(-1)] })
  })
  await page.addInitScript(() => {
    window.orca = {
      locale: 'pt-BR',
      plugin: {
        request: (name, input) => window.invoke(name, input),
        on: (key, fn) => window.addEventListener('plugin-' + key, event => fn(event.detail)),
      },
      storage: {
        get: async key => JSON.parse(localStorage.getItem(key) || 'null'),
        set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)),
      },
    }
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
  })
  const loc = selector => page.locator(selector)
  const click = selector => loc(selector).first().click()
  const theme = dark => page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark)
  const settle = async () => {
    await page.mouse.move(0, 0)
    await page.waitForFunction(() => !document.getElementById('refreshFeedback')?.textContent, null, { timeout: 6000 }).catch(() => {})
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))))
  }
  const shot = async name => {
    await settle()
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(wide <= 1, name + ' · ' + wide + ' px além da largura')
    await page.screenshot({ path: join(output, name + '.png') })
  }
  // Os painéis da capa são capturas estreitas do mesmo estado, embutidas na composição.
  const strip = async () => {
    await page.setViewportSize({ width: 400, height: 696 })
    await settle()
    const image = await page.screenshot()
    await page.setViewportSize({ width: 1280, height: 800 })
    return 'data:image/png;base64,' + image.toString('base64')
  }

  await page.goto('http://localhost/index.html')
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
  const run = (step, minutes, tokens) => {
    step.state = 'running'
    step.attempts.push({ id: randomUUID(), profileId: step.profileId, start: Date.now() - minutes * minute, state: 'running',
      provider: 'codex', metrics: { inputTokens: tokens, outputTokens: Math.round(tokens / 6) } })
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
  const search = await begin({ stage: 'entrega', title: 'Busca de convidados por nome', integration: true, ux: true })
  inJob(store, domainId, search, row => {
    const steps = stepsOf(row)
    const working = steps.findIndex(step => step.profileId === 'developer')
    steps.slice(0, working).forEach((step, i) => finish(step, 24 - i, 5200 + 640 * i))
    run(steps[working], 9, 18400)
    const qa = steps.find((step, i) => i > working && step.profileId === 'qa-engineer')
    run(qa, 6, 7300)
    row.contract = contractOf(searchSpec)
    row.state = 'running'
    row.chatId = chatId
    row.runId = 'demo-busca'
    row.createdAt = Date.now() - 32 * minute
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
    Object.assign(row, { state: 'decision', gate: 'publication', approval: 'demo', revision, chatId, runId: 'demo-lembrete', createdAt: Date.now() - 95 * minute,
      item: { number: 49, uid: 'demo-lembrete' }, branchReady: true, branchBindings: { 'atlas-app': { branch: 'lembrete-vespera', base: 'main', workspace: '/tmp/atlas-app' } },
      checks: { at: Date.now(), repos: { 'atlas-app': { altered: [], touched: [], results: [
        { command: 'npm ci', passed: true, code: 0, ms: 8200, tail: '' }, { command: 'npm test', passed: true, code: 0, ms: 14100, tail: '' }] } } },
      publication: { phase: 'review', revision, seen: [], comments: [], repos: [{ repo: 'atlas-app', branch: 'lembrete-vespera', base: 'main', tree: 't', files: [], receipt: { url, number: 128 } }] } })
    startFollow(row)
    row.followSpans = [[Date.now() - 3 * minute, null]]
    row.follow.pulls['atlas-app'] = parsePull(url, { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: revision,
      commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: ['Tipos', 'Testes', 'Build'].map(name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS' })) } } } }] },
      reviewThreads: { nodes: [{ id: 'comentario', isResolved: false, path: 'src/lembrete/enviar.ts', line: 18,
        first: { nodes: [{ body: 'O horário precisa usar o fuso do evento.', author: { login: 'marina-r' } }] },
        comments: { nodes: [{ body: 'O horário precisa usar o fuso do evento.', createdAt: '2026-12-24T10:00:00Z' }] } }] } })
    advance(row)
  })

  await page.reload()
  await click(`.nb-team[data-domain="${domainId}"]`)
  const card = id => `.lg-card[data-key="row-${id}"] [data-act=open], [data-act=open][data-value="${id}"]`
  await loc(card(invites)).first().waitFor()
  await loc('.lg-ready-ask').waitFor()
  await shot('tela-entregas')
  const stripDeliveries = await strip()

  await click(card(search))
  await loc('.lg-title').getByText('Busca de convidados por nome').waitFor()
  await shot('tela-fluxo')
  const stripFlow = await strip()

  await click('[data-act=back]')
  await click(card(reminder))
  await page.getByText('O horário precisa usar').waitFor()
  await shot('tela-pr')

  await click('[data-act=back]')
  await click(card(invites))
  await click('[data-act=documents]')
  const criterion = loc('#documentArticle .sp-crit').filter({ hasText: 'Uma resposta perdida' }).first()
  await criterion.waitFor()
  await criterion.evaluate(item => {
    const text = document.createTreeWalker(item, NodeFilter.SHOW_TEXT)
    while (text.nextNode() && !text.currentNode.data.includes('Uma resposta')) { /* o identificador vem antes ou depois do texto */ }
    getSelection().setBaseAndExtent(text.currentNode, 0, text.currentNode, text.currentNode.data.trimEnd().length)
  })
  await page.getByRole('button', { name: 'Comentar no chat' }).and(page.locator(':enabled')).waitFor()
  await shot('tela-documentos')
  const stripDocuments = await strip()

  await click('#documentExit')
  await click('#teamTab')
  await click(`#team [data-de-team="${domainId}"]`)
  await click('.lp-team [data-st-role=developer]')
  await loc('.lp-editor .mp-card').first().waitFor()
  await theme(false)
  await page.evaluate(() => scrollTo(0, 0))
  await shot('tela-equipe')

  await click('[data-de-tab=routes]')
  await loc('.route-graph').first().waitFor()
  await loc('#team select:visible').filter({ hasText: 'Complexa' }).first().selectOption({ label: 'Complexa' })
  await page.getByRole('button', { name: 'Expandir grafo' }).click()
  await page.evaluate(() => document.activeElement?.blur())
  await shot('tela-rotas')
  await page.getByRole('button', { name: 'Fechar', exact: true }).click()

  const brand = (await readFile(resolve('plugin/index.html'), 'utf8')).match(/<symbol id="legion-mark"[\s\S]*?<\/symbol>/)[0]
  const waves = Array.from({ length: 9 }, (_, i) =>
    `<path d="M${1270 + i * 30} -10C${1200 + i * 34} 90 ${1500 + i * 14} 70 1620 ${236 - i * 22}"/>`).join('')
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.setContent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>
    body{margin:0;width:1600px;height:1000px;overflow:hidden;position:relative;color:#effcf8;
      font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:linear-gradient(115deg,#061c2b,#0a3a40 62%,#0c5450)}
    .waves{position:absolute;inset:0;fill:none;stroke:#58d8b8;stroke-width:1.5;opacity:.32}
    header{position:absolute;left:72px;top:54px;display:flex;align-items:center}
    header svg{width:116px;height:132px}
    h1{margin:0 0 0 38px;font-size:122px;line-height:1;letter-spacing:-.055em;font-weight:720}
    .copy{margin-left:84px}
    .copy small{display:block;color:#83f2cf;font-size:22px;font-weight:650;letter-spacing:.16em}
    .copy b{display:block;margin-top:12px;font-size:40px;line-height:1.16;letter-spacing:-.02em;font-weight:620}
    main{position:absolute;left:153px;top:254px;display:flex;gap:46px}
    img{display:block;width:400px;height:696px;border-radius:22px;outline:2px solid #3f8f86;background:#14171d}
  </style><svg width="0" height="0" style="position:absolute">${brand}</svg>
  <svg class="waves" viewBox="0 0 1600 1000">${waves}</svg>
  <header><svg><use href="#legion-mark"/></svg><h1>Legion</h1>
    <div class="copy"><small>PLUGIN PARA ORCA</small><b>Do pedido no chat ao merge.<br>Você aprova o plano e a publicação.</b></div></header>
  <main><img alt="" src="${stripDeliveries}"><img alt="" src="${stripDocuments}"><img alt="" src="${stripFlow}"></main></html>`)
  await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
  await page.screenshot({ path: join(output, 'capa-legion.png') })
  assert.deepEqual(errors, [])
  console.log('OK · capa e 6 telas gravadas em ' + output)
} finally {
  store?.close()
  app.dispose()
  await browser.close()
  await rm(tmp, { recursive: true, force: true })
}
