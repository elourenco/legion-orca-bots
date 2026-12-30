// Percorre o setup v2 no Chromium com dados simulados, sem o Orca.
// Passe LEGION_PREVIEWS=<pasta> para salvar as capturas de cada situação.
// Passe PLAYWRIGHT_MODULE e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH para usar uma instalação local.
// Passe LEGION_AXE=<caminho do axe.min.js> para conferir o contraste de cada tela com o axe-core.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { registerHandlers } from '../plugin/worker.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const tmp = await mkdtemp(join(tmpdir(), 'legion-setup-'))
const output = process.env.LEGION_PREVIEWS
const originalHome = process.env.HOME
const errors = []
// LEGION_SITUACOES=6,7 roda só essas situações, para dividir a suíte em paralelo.
const only = process.env.LEGION_SITUACOES?.split(',').map(Number)
const runs = number => !only || only.includes(number)
const chatId = randomUUID()

// Cada situação tem o próprio banco, projetos e bots.
async function situation(name, { repos = [], focus = null, bots = [], remote = [], domains = [],
  agents = ['claude', 'codex', 'antigravity'], servers = [], tools = null } = {}) {
  const root = join(tmp, name)
  const base = join(root, '.orca', 'bots')
  // O instalador do Legion lê os bots em $HOME/.orca/bots.
  process.env.HOME = root
  const state = { repos, focus, bots, remote, agents, servers, tools, storage: {}, idle: true }
  for (const repo of repos) {
    repo.path = join(root, repo.folder)
    execFileSync('git', ['init', '-q', repo.path])
  }
  const register = async bot => {
    await mkdir(join(base, bot.id), { recursive: true })
    await writeFile(join(base, bot.id, 'bot.json'), JSON.stringify(bot))
  }
  for (const bot of bots) await register(bot)
  await mkdir(base, { recursive: true })
  const handlers = new Map()
  const listed = () => [...state.bots, ...state.remote]
  const entries = () => state.repos.map(r => ({ id: r.id, path: r.path, kind: 'git', hostId: 'local', name: r.name,
    projectGroupId: r.group ?? null, projectGroupName: r.group ? r.groupName : undefined }))
  // Reabrir o Orca ou desativar e ativar o plugin recria o worker sobre o mesmo banco.
  const start = () => registerHandlers({
    panels: { handle: (key, fn) => handlers.set(key, fn) },
    host: { call: async (method, input) => {
      if (method === 'project.list') return { projects: entries() }
      // botFocus simula o chat de um bot aberto: o workspace ativo é a pasta da casa dele.
      if (method === 'workspace.readContext') return state.botFocus ? { workspaceId: 'bot-home' } : state.focus ? { workspaceId: 'active' } : {}
      if (method === 'workspace.list') return { workspaces: [{ id: 'active', hostId: 'local', projectId: state.focus },
        ...state.botFocus ? [{ id: 'bot-home', kind: 'folder', hostId: null, path: join(base, state.botFocus) }] : []] }
      if (method === 'storage.get') return { value: structuredClone(state.storage[input.key] ?? null) }
      if (method === 'storage.set') {
        state.storage[input.key] = structuredClone(input.value)
        return { ok: true }
      }
      return null
    } },
  }, {
    folder: join(root, 'db'), base,
    // O CodeGraph nunca é baixado no teste: só o pedido fica anotado.
    graph: { tool: { installed: async () => false, install: async () => { state.graphInstalls = (state.graphInstalls ?? 0) + 1 } } },
    read: async args => {
      if (args[0] === 'list') return { bots: listed() }
      if (args[0] === 'item') return { botId: args[3], items: [] }
      throw Error('Operação real proibida no teste.')
    },
    local: async args => {
      const line = args.join(' ')
      if (args[0] === 'repo') return { repos: entries() }
      if (args[0] === 'project') return { projects: entries().map(r => ({ id: r.id, sourceRepoIds: [r.id] })) }
      if (args[0] === 'mcp' && state.servers) return { servers: state.servers.map(name => ({ name })) }
      if (line === 'agent installed' && state.agents) return { agents: state.agents.map(id => ({ id })) }
      if (args[0] === 'agent' && args[1] === 'models') return { models: state.models?.[args[3]] ?? [] }
      if (args[0] === 'bot' && args[1] === 'tools' && state.tools) return state.tools
      if (['mcp', 'agent installed', 'bot tools'].some(name => line.startsWith(name))) throw Error('timeout')
      if (line === 'bot list') return { bots: listed().map(bot => ({ ...bot, paused: false, chats: { count: 1 } })) }
      if (line === 'agent list') return { truncated: false, agents: [{ orcaSessionId: chatId, state: state.idle ? 'done' : 'working' }] }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') return { opened: true }
      if (args[0] === 'bot' && args[1] === 'chats') {
        const bot = state.bots.find(row => row.id === args[3])
        return { bot: bot?.name, chats: [{ id: 'orca_session_id:' + chatId, home: true }] }
      }
      throw Error('Operação real proibida no teste: ' + line)
    },
  })
  const fixture = { state, handlers, app: start(), register, base,
    restart() {
      fixture.app.dispose()
      handlers.clear()
      fixture.app = start()
    } }
  return fixture
}

async function open(fixture, { width = 410, dark = true, welcome = false, clock = false, motion = false } = {}) {
  // Só a situação que confere as boas-vindas passa por elas.
  if (!welcome) await fixture.handlers.get('welcomeSeen')({}, { signal: AbortSignal.timeout(5000) })
  const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: motion ? 'no-preference' : 'reduce' })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => { errors.push(error); console.error(error.message) })
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  await page.exposeFunction('invoke', async (key, input) => {
    const result = await fixture.handlers.get(key)(input, { signal: AbortSignal.timeout(20000) })
    if (!result.ok) console.error('RPC', key, result.error)
    return result
  })
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!/^[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
    return route.fulfill({ path: join(process.cwd(), 'plugin', file), contentType: file.endsWith('mjs')
      ? 'application/javascript' : file.endsWith('css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' })
  })
  await page.addInitScript(dark => {
    window.orca = {
      // Os testes conferem os textos em português, a língua-fonte do painel.
      locale: 'pt-BR',
      plugin: { request: (name, input) => window.invoke(name, input), on: (name, fn) => { (window.events ??= {})[name] = fn } },
      storage: { get: async key => JSON.parse(localStorage.getItem(key) || 'null'),
        set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)) },
      files: { saveAs: async () => ({ status: 'saved' }) },
    }
    if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
  }, dark)
  if (clock) await page.clock.install()
  await page.goto('http://localhost/index.html')
  return page
}

async function shot(page, name) {
  await page.mouse.move(0, 0)
  if (output) await page.screenshot({ path: join(output, 'setup-' + name + '.png'), fullPage: true })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 1, name + ' · overflow ' + overflow + ' px')
  // Alvos de toque: todo botão visível do setup tem 44 px ou mais de altura.
  const small = await page.$$eval('.sv-setup button, .sv-notice button', buttons => buttons
    .filter(button => button.offsetParent && button.getBoundingClientRect().height < 44)
    .map(button => button.textContent.trim()))
  assert.deepEqual(small, [], name + ' · alvos menores que 44 px')
  if (process.env.LEGION_AXE) {
    await page.addScriptTag({ path: process.env.LEGION_AXE })
    const violations = await page.evaluate(async () => (await window.axe.run(
      { include: [['.sv-setup'], ['.sv-notice']] }, { runOnly: ['color-contrast', 'button-name', 'label'] })).violations
      .map(v => v.id + ': ' + v.nodes.map(n => n.target.join(' ')).join(' | ')))
    assert.deepEqual(violations, [], name + ' · axe')
  }
}

const dona = [
  { id: 'r-app', folder: 'dona/app', name: 'dona-app', group: 'dona', groupName: 'Dona' },
  { id: 'r-bff', folder: 'dona/bff', name: 'dona-bff', group: 'dona', groupName: 'Dona' },
  { id: 'r-admin', folder: 'dona/admin', name: 'dona-admin', group: 'dona', groupName: 'Dona' },
  { id: 'r-site', folder: 'site', name: 'dona-site' },
]
// Etapa Equipe: a montagem carrega e segue para o Resumo.
const finishTeam = async page => {
  await page.getByRole('heading', { name: 'Monte a equipe' }).waitFor({ timeout: 9000 })
  await page.getByRole('button', { name: 'Continuar com esta equipe' }).click()
}
// Catálogos como os que o Orca entrega: versões anteriores e apelidos do mesmo modelo.
const levels = ['low', 'medium', 'high', 'xhigh', 'max'].map(value => ({ value }))
const claudeModels = [['opus', 'Opus 5.6', 'claude-opus-5-6', 'For complex work and everyday tasks'], ['fable', 'Fable 5.2', 'claude-fable-5-2', 'For your toughest challenges'],
  ['sonnet', 'Sonnet 5.6', 'claude-sonnet-5-6', 'Most efficient for simpler tasks'], ['haiku', 'Haiku 5.5', 'claude-haiku-5-5', 'Fastest for quick answers']]
const catalogs = {
  claude: [...claudeModels.map(([, label, id, text], i) => ({ id, resolvedModel: id, label, description: label + ' · ' + text, isDefault: !i, efforts: levels })),
    ...claudeModels.map(([id, label, resolvedModel, text]) => ({ id, resolvedModel, label: id[0].toUpperCase() + id.slice(1), description: label + ' · ' + text, efforts: levels }))],
  codex: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra'].map((id, i) => ({ id,
    label: id.toUpperCase(), description: 'Previous generation model for complex coding and professional work.', isDefault: !i, efforts: levels })),
}
const botDona = { id: 'bot-dona', name: 'Dona', agent: 'claude', model: 'claude-opus-5-5' }

try {
  if (output) await mkdir(output, { recursive: true })

  // 1 · Nenhum projeto: explica como adicionar e detecta sozinho.
  if (runs(1)) {
    const f = await situation('sem-projetos', { bots: [botDona] })
    // Boas-vindas: aparecem uma vez, antes do setup, e o botão abre a etapa Orquestrador.
    const first = await open(f, { welcome: true })
    await first.getByRole('heading', { name: 'Boas-vindas ao Legion' }).waitFor()
    assert.equal(await first.locator('.sv-setup').count(), 0)
    assert.equal(await first.locator('.bar nav').isVisible(), false)
    assert.equal(await first.locator('.barActions').isVisible(), false)
    if (output) await first.screenshot({ path: join(output, 'setup-boas-vindas.png'), fullPage: true })
    await first.getByRole('button', { name: 'Configurar o Legion' }).click()
    await first.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.deepEqual(await first.locator('.sv-steps li').evaluateAll(items => items.map(li => li.textContent.trim())), ['Orquestrador', 'Projetos', 'Equipe', 'Resumo'])
    assert.equal(await first.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Orquestrador')
    // Voltar na primeira etapa leva às boas-vindas, e o botão abre o setup de novo.
    await first.getByRole('button', { name: 'Voltar' }).click()
    await first.getByRole('heading', { name: 'Boas-vindas ao Legion' }).waitFor()
    await first.getByRole('button', { name: 'Configurar o Legion' }).click()
    await first.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    await first.close()
    const page = await open(f, { welcome: true })
    await page.getByRole('button', { name: 'Continuar com Dona' }).click()
    await page.getByRole('heading', { name: 'Nenhum projeto no Orca ainda' }).waitFor()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Projetos')
    await shot(page, 'sem-projetos')
    await page.getByRole('button', { name: 'Verificar agora' }).click()
    await page.locator('[data-sv-status]').getByText(/Nenhum projeto ainda/).waitFor()
    const repo = { id: 'r-solo', folder: 'solo', name: 'solo' }
    repo.path = join(tmp, 'sem-projetos', 'solo')
    execFileSync('git', ['init', '-q', repo.path])
    f.state.repos.push(repo)
    // Com o bot escolhido e um único projeto, o setup segue para a Equipe.
    await finishTeam(page)
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor({ timeout: 9000 })
    assert.match(await page.locator('.sv-review').textContent(), /1 projeto\s*solo/)
    assert.match(await page.locator('.sv-review').textContent(), /Bot Dona\s*Claude/)
    // Voltar segue a ordem das etapas: Resumo → Equipe → Projetos → Orquestrador.
    await page.getByRole('button', { name: 'Voltar' }).click()
    await page.getByRole('heading', { name: 'Monte a equipe' }).waitFor()
    await page.getByRole('button', { name: 'Voltar' }).click()
    await page.getByRole('heading', { name: 'Onde a equipe vai trabalhar?' }).waitFor()
    await page.getByRole('button', { name: 'Voltar' }).click()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Orquestrador')
    await shot(page, 'voltar-orquestrador')
    await page.close()
    f.app.dispose()
  }

  // 2 · Grupo em foco, nenhum bot livre: motivos e pedido de criação.
  if (runs(2)) {
    const atlas = { id: 'bot-atlas', name: 'Atlas Orq', agent: 'claude' }
    const f = await situation('sem-bot', {
      repos: structuredClone(dona), focus: 'r-app', bots: [],
      remote: [{ id: 'srv', name: 'Servidor Dona', agent: 'claude', server: { name: 'mac-mini' } }],
    })
    f.state.models = catalogs
    const page = await open(f)
    await page.getByRole('heading', { name: 'Nenhum bot livre' }).waitFor()
    assert.match(await page.locator('.sv-ignored').textContent(), /Servidor Dona.*outro computador/)
    // Sem nenhum bot local não há chat que aceite o pedido: a criação é manual, com o agente sugerido.
    assert.equal(await page.getByRole('button', { name: 'Copiar pedido de criação' }).count(), 0)
    await page.locator('.sv-howto').getByText('Sugerido · Claude').waitFor()
    await shot(page, 'sem-bot')
    // O painel recriado (ao sair para criar o bot no Orca) volta à mesma etapa.
    await page.reload()
    await page.getByRole('heading', { name: 'Nenhum bot livre' }).waitFor()
    // O bot aparece no Orca: a tela detecta sozinha e segue para Projetos.
    await f.register(botDona)
    f.state.bots.push(botDona)
    await page.getByRole('heading', { name: 'Onde a equipe vai trabalhar?' }).waitFor({ timeout: 9000 })
    assert.equal(await page.locator('input[name=sv-project]:checked').getAttribute('value'), 'group:dona')
    assert.match(await page.locator('.sv-detail').textContent(), /dona-app.*dona-bff.*dona-admin/s)
    assert.equal(await page.locator('input[name=sv-primary]:checked').getAttribute('value'), 'r-app')
    await shot(page, 'projetos')
    await page.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await page.locator('[data-st-role=developer]').waitFor()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Equipe')
    await shot(page, 'equipe')
    await page.setViewportSize({ width: 320, height: 820 })
    await shot(page, 'equipe-320')
    await page.setViewportSize({ width: 410, height: 820 })
    // Um perfil ajustado continua no rascunho depois de recriar o painel.
    await page.locator('[data-st-role=developer]').click()
    await page.locator('[data-mp-more]').click()
    await page.locator('.mp-card:has(input[value=":custom"])').click()
    await page.locator('[data-mp-custom]').fill('modelo-da-equipe')
    await page.locator('[data-st=save]').click()
    await page.locator('[data-st-role=developer].st-saved').waitFor()
    await finishTeam(page)
    await page.locator('.sv-review').getByText(/personalizada/).waitFor()
    await page.getByRole('button', { name: 'Voltar' }).click()
    // Lista da equipe: os opcionais têm chave, os de toda entrega têm cadeado.
    await page.getByRole('switch').first().waitFor()
    assert.deepEqual(await page.getByRole('switch').evaluateAll(items => items.map(item => item.dataset.stToggle)),
      ['researcher', 'product-designer', 'technical-writer'])
    assert.equal(await page.locator('.tl-lock').count(), 5)
    // Etiquetas: agente, nome do modelo no Orca (não o identificador) e esforço.
    assert.deepEqual(await page.locator('[data-st-role=reviewer] .tl-tag').evaluateAll(tags => tags.map(tag => tag.textContent.trim())),
      ['Claude', 'Opus 5.6', 'Esforço Alto'])
    assert.equal(await page.locator('[data-st-role=technical-writer] small').textContent(), 'Mantém a documentação do projeto atualizada.')
    const members = () => page.locator('.tl-out [data-tl-item]').evaluateAll(items => items.map(item => item.dataset.tlItem))
    await page.getByRole('switch', { name: 'Technical Writer na equipe' }).click()
    await page.getByRole('switch', { name: 'Product Designer na equipe' }).click()
    assert.deepEqual(await members(), ['product-designer', 'technical-writer'])
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.stToggle), 'product-designer')
    await page.locator('.tl-out').getByText('Quem implementa cuida da documentação.').waitFor()
    assert.equal(await page.locator('[data-tl-count]').textContent(), '5 especialistas')
    await shot(page, 'equipe-fora')
    await page.getByRole('switch', { name: 'Product Designer na equipe' }).click()
    assert.deepEqual(await members(), ['technical-writer'])
    // Tocar no perfil abre uma tela só dele; voltar devolve o foco à linha.
    await page.locator('[data-st-role=planner]').click()
    await page.getByRole('heading', { name: 'Planner', level: 2 }).waitFor()
    assert.equal(await page.locator('.sv-steps').isVisible(), false)
    // Sem mudança, não há barra de salvar.
    assert.equal(await page.locator('[data-st=save]').isVisible(), false)
    await page.locator('.mp-card input:checked').waitFor({ state: 'attached' })
    await shot(page, 'perfil')
    // Trocar o agente é um toque; apelidos do mesmo modelo ficam em Mais modelos.
    await page.locator('.mp-agent', { hasText: 'Claude' }).click()
    await page.locator('.mp-main > .mp-card', { hasText: 'Haiku 5.5' }).waitFor()
    assert.deepEqual(await page.locator('.mp-main > .mp-card b').evaluateAll(items => items.map(item => item.firstChild.textContent)),
      ['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5'])
    assert.equal(await page.locator('.mp-card input:checked').inputValue(), 'claude-opus-5-6')
    await page.locator('[data-mp-more]').click()
    await page.locator('.mp-rest').getByText('Acompanha a versão mais nova. Hoje, Fable 5.2.').waitFor()
    // O esforço responde ao toque e ao teclado, e explica o nível.
    await page.locator('.mp-bar').nth(3).click()
    assert.equal(await page.locator('.mp-level').textContent(), 'Muito alto')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.locator('.mp-level').textContent(), 'Máximo')
    await page.getByText('Raciocínio máximo. Demora e consome mais.').waitFor()
    // Nenhum texto passa da altura da própria linha.
    assert.deepEqual(await page.locator('.mp-card').evaluateAll(cards => cards.filter(card => card.scrollHeight > card.clientHeight + 1).map(card => card.textContent)), [])
    await shot(page, 'perfil-modelos')
    await page.setViewportSize({ width: 320, height: 820 })
    await shot(page, 'perfil-320')
    await page.setViewportSize({ width: 410, height: 820 })
    await page.locator('[data-st-tab=skills]').click()
    assert.equal(await page.locator('[data-tl-picks=used] [data-st-option]').count(), 8)
    assert.equal(await page.locator('[data-tl-picks=other] [data-st-option]:visible').count(), 8)
    await shot(page, 'perfil-skills')
    await page.locator('[data-st=everything]').click()
    assert.ok(await page.locator('[data-tl-picks=other] [data-st-option]:visible').count() > 20)
    // Há edições: Esc pede uma escolha, e Descartar volta sem gravar.
    await page.keyboard.press('Escape')
    await page.locator('[data-tl-unsaved]:visible').waitFor()
    await page.locator('[data-st=cancel]').click()
    assert.equal(await page.locator('.sv-steps').isVisible(), true)
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.stRole), 'planner')
    await finishTeam(page)
    await page.locator('.sv-review').getByText(/6 especialistas/).waitFor()
    // Trocar o bot no Resumo volta direto para lá.
    await page.locator('.sv-review li').filter({ hasText: 'Bot Dona' }).getByRole('button', { name: 'Trocar' }).click()
    await page.getByRole('button', { name: 'Continuar com Dona' }).click()
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    // Com o painel recriado no Resumo, a Equipe carrega o rascunho de novo.
    await page.reload()
    await page.locator('[data-st-role=developer].st-saved').waitFor()
    assert.deepEqual(await members(), ['technical-writer'])
    await finishTeam(page)
    await page.locator('.sv-review').getByText(/personalizada/).waitFor()
    await page.close()
    // Com animações ligadas, a lista chega ao mesmo resultado e não deixa sobras.
    const moving = await open(f, { motion: true })
    await moving.getByRole('button', { name: 'Continuar com Dona' }).click()
    await moving.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await moving.getByRole('switch', { name: 'Technical Writer na equipe' }).click()
    await moving.getByRole('switch', { name: 'Researcher na equipe' }).click()
    await moving.locator('[data-st-role=reviewer]').click()
    await moving.getByRole('button', { name: 'Equipe', exact: true }).last().click()
    await moving.locator('[data-st-role=reviewer]').waitFor()
    await moving.locator('.tl-moving').waitFor({ state: 'detached' })
    // O trilho vai do centro do primeiro ícone ao centro do último.
    await moving.waitForTimeout(500)
    const gaps = await moving.evaluate(() => {
      const box = el => el.getBoundingClientRect(), icons = [...document.querySelectorAll('[data-tl-in] .st-avatar')].map(box)
      const rail = box(document.querySelector('[data-tl-rail]')), middle = r => r.top + r.height / 2
      return [rail.top - middle(icons[0]), rail.bottom - middle(icons.at(-1))].map(Math.abs)
    })
    assert.ok(gaps.every(gap => gap < 1.5), 'trilho fora dos ícones: ' + gaps)
    assert.deepEqual(await moving.locator('.tl-out [data-tl-item]').evaluateAll(items => items.map(item => item.dataset.tlItem)), ['researcher'])
    // Se o rascunho não salva, o perfil volta para a lista e a falha aparece.
    const store = f.handlers.get('saveSelectedProfile')
    f.handlers.set('saveSelectedProfile', async () => ({ ok: false, error: 'unavailable' }))
    await moving.getByRole('switch', { name: 'Product Designer na equipe' }).click()
    await moving.locator('[data-st-error]:visible').waitFor()
    assert.equal(await moving.locator('.tl-out [data-tl-item=product-designer]').count(), 0)
    f.handlers.set('saveSelectedProfile', store)
    await moving.close()
    f.app.dispose()
    void atlas
  }

  // 3 · Vários bots: recomenda o de mesmo nome; o ocupado fica no <details>.
  if (runs(3)) {
    const f = await situation('varios-bots', {
      repos: structuredClone(dona), focus: 'r-bff',
      bots: [botDona, { id: 'bot-helper', name: 'Assistente', agent: 'codex', model: 'gpt-6.2-sol' },
        { id: 'bot-research', name: 'Pesquisa', agent: 'antigravity' }],
      remote: [{ id: 'srv', name: 'Servidor Dona', agent: 'claude', server: { name: 'mac-mini' } }],
    })
    const page = await open(f, { dark: false })
    await page.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.equal(await page.locator('input[name=sv-bot]:checked').getAttribute('value'), 'bot-dona')
    assert.match(await page.locator('.sv-bot:has(:checked) .sv-badge').textContent(), /Mesmo nome/)
    await page.locator('details.sv-details summary').first().click()
    await shot(page, 'varios-bots-claro')
    await page.getByRole('button', { name: 'Continuar com Dona' }).click()
    await page.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await finishTeam(page)
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    await shot(page, 'resumo-claro')

    // Configurar tudo: o bot ocupado para a ativação sem perder a equipe salva.
    f.state.idle = false
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    // O erro volta sozinho ao Resumo, com o motivo no topo e o foco nele.
    await page.locator('.sr-run[data-state=failed]').waitFor({ timeout: 20000 })
    await page.locator('.sv-failure').getByText('Identidade e skill não instaladas').waitFor()
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    assert.match(await page.locator('.sv-failure').textContent(), /ocupado.*continuar de onde parou/s)
    assert.equal(await page.evaluate(() => document.activeElement.className), 'sv-failure')
    await shot(page, 'parou')
    const saved = await f.handlers.get('overview')({}, { signal: AbortSignal.timeout(5000) })
    assert.equal(saved.data.domains.length, 1)
    assert.equal(saved.data.domains[0].botId, 'bot-dona')
    // Configurar tudo continua da etapa que parou, sem criar outra equipe.
    f.state.idle = true
    await page.evaluate(() => {
      window.phases = []
      new MutationObserver(() => {
        const phase = document.querySelector('.sr-run')?.dataset.phase
        if (phase && phase !== window.phases.at(-1)) window.phases.push(phase)
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] })
    })
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor({ timeout: 30000 })
    assert.match(await page.locator('.sr-run header').textContent(), /Orquestrador e 7 especialistas · 3 projetos · Graph em preparo/)
    // A equipe nova leva ao Graph exatamente os projetos escolhidos, e a instalação é pedida uma vez.
    const mapped = await f.handlers.get('graph')({ domainId: saved.data.domains[0].id }, { signal: AbortSignal.timeout(5000) })
    assert.deepEqual(mapped.data.projects.map(row => [row.name, row.on]).sort(), [['dona-admin', true], ['dona-app', true], ['dona-bff', true]])
    assert.equal(f.state.graphInstalls, 1)
    assert.deepEqual(await page.evaluate(() => window.phases), ['2', '3', '4'])
    assert.equal(await page.locator('.sr-steps > li[data-state=done]').count(), 4)
    assert.equal(await page.locator('.sr-node').count(), 7)
    assert.deepEqual(await page.locator('.sv-setup button').allTextContents().then(rows => rows.map(row => row.trim())), ['Começar'])
    await shot(page, 'pronto-claro')
    assert.equal((await f.handlers.get('overview')({}, { signal: AbortSignal.timeout(5000) })).data.domains.length, 1)
    // Sair sem escolher Começar: ao voltar, a conclusão aparece de novo, com ou sem o bot em foco.
    const reopen = async () => {
      f.restart()
      await page.reload()
    }
    const waiting = async () => {
      await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor()
      await page.locator('.sr-run header').getByText('Orquestrador e 7 especialistas · 3 projetos').waitFor()
      assert.equal(await page.locator('.sr-steps > li[data-state=done]').count(), 4)
      assert.match(await page.locator('.sr-steps').textContent(), /Equipe criada.*Bot Dona vinculado/s)
      assert.deepEqual(await page.locator('.sv-setup button').allTextContents().then(rows => rows.map(row => row.trim())), ['Começar'])
      assert.equal(await page.evaluate(() => localStorage.getItem('setup-progress-v1')), 'null')
    }
    await reopen()
    await waiting()
    f.state.botFocus = 'bot-dona'
    await reopen()
    await waiting()
    await shot(page, 'pronto-de-volta')
    // Depois de Começar, reabrir leva direto ao Fluxo, e a conclusão não volta.
    await page.getByRole('button', { name: 'Começar' }).click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    await reopen()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    assert.equal(await page.locator('.sv-setup, .wl-screen').count(), 0)
    // Sem chat de bot nem workspace de projeto, o Fluxo volta à tela de espera.
    f.state.botFocus = null
    f.state.focus = null
    await reopen()
    await page.locator('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    assert.equal(await page.locator('.sv-setup, .wl-screen').count(), 0)
    assert.equal(await page.locator('[data-setup-notice]').isHidden(), true)
    await page.close()

    // Equipe existente com os mesmos projetos e bot já vinculado: reaproveita sem perguntar.
    // Sem chat de bot em foco, o Fluxo abre na tela de espera e a equipe fica a um toque.
    const again = await open(f)
    await again.locator('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    await again.locator('.nb-team').first().click()
    await again.locator('.lg-heading h1').getByText('Entregas').waitFor()
    // Retomar o workspace do projeto mantém a seleção de projetos no próximo setup.
    f.state.focus = 'r-bff'
    // Nova equipe também começa pelo bot. Projetos de uma equipe que já tem bot mantêm o bot dela.
    await again.locator('#teamTab').click()
    await again.locator('[data-de-action=projects]:visible').click()
    await again.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.equal(await again.locator('input[name=sv-bot][value=bot-dona]').count(), 0)
    await again.locator('input[name=sv-bot][value=bot-helper]').check({ force: true })
    await again.getByRole('button', { name: 'Continuar com Assistente' }).click()
    await again.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await finishTeam(again)
    await again.locator('.sv-review').getByText('Esta equipe já usa o bot Dona. Ele continua como orquestrador.').waitFor()
    await shot(again, 'equipe-com-bot')
    // Se o bot dessa equipe sumiu do Orca, o setup avisa e Voltar leva aos projetos.
    await again.getByRole('button', { name: 'Voltar' }).click()
    await again.getByRole('heading', { name: 'Monte a equipe' }).waitFor()
    await again.getByRole('button', { name: 'Voltar' }).click()
    const all = f.state.bots
    f.state.bots = all.filter(bot => bot.id !== 'bot-dona')
    await again.getByRole('button', { name: 'Voltar' }).click()
    await again.reload()
    await again.locator('#teamTab').click()
    await again.locator('[data-de-action=projects]:visible').click()
    await again.locator('input[name=sv-bot][value=bot-helper]').check({ force: true })
    await again.getByRole('button', { name: 'Continuar com Assistente' }).click()
    await again.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await again.getByRole('heading', { name: 'O bot vinculado não foi encontrado' }).waitFor()
    f.state.bots = all
    await again.getByRole('button', { name: 'Verificar agora' }).click()
    await finishTeam(again)
    await again.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    await again.close()
    f.app.dispose()
  }

  // 4 · Equipe salva sem bot: o Fluxo mostra o passo que falta e o setup retoma no Orquestrador.
  if (runs(4)) {
    const f = await situation('depois', { repos: structuredClone(dona).slice(0, 2), focus: 'r-app',
      bots: [botDona, { id: 'bot-helper', name: 'Assistente', agent: 'codex' }] })
    const setupPage = await open(f)
    await setupPage.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    // O setup não oferece mais Fazer depois nas etapas.
    assert.equal(await setupPage.getByRole('button', { name: 'Fazer depois' }).count(), 0)
    await setupPage.close()
    const selection = (await f.handlers.get('projectSelection')({}, { signal: AbortSignal.timeout(5000) })).data
    const token = id => selection.projects.find(p => p.id === id).token
    assert.equal((await f.handlers.get('confirmProjects')({ requestId: randomUUID(), name: 'Dona', groupId: 'dona', primaryId: 'r-app',
      teamId: null, projectIds: ['r-app', 'r-bff'], tokens: ['r-app', 'r-bff'].map(token) },
    { signal: AbortSignal.timeout(5000) })).ok, true)
    f.state.focus = null
    const page = await open(f)
    // A equipe sem orquestrador não tem chat de bot em foco: abre pela tela de espera.
    await page.locator('.nb-team small').getByText('sem orquestrador').click()
    await page.locator('[data-setup-notice]').getByText('Falta 1 passo para usar a equipe').waitFor()
    await shot(page, 'aviso-fluxo')
    await page.getByRole('button', { name: 'Escolher o orquestrador' }).click()
    await page.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Orquestrador')
    // A equipe salva já tem os projetos: a etapa Projetos não aparece.
    assert.equal(await page.locator('.sv-steps li').count(), 2)
    await page.getByRole('button', { name: 'Continuar com Dona' }).click()
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    assert.match(await page.locator('.sv-review').textContent(), /Dona\s*Equipe já salva/)
    await shot(page, 'retomar')
    await page.close()
    f.app.dispose()
  }
  // 5 · Reinstalação: equipe com bot vinculado e ativação pendente.
  if (runs(5)) {
    const f = await situation('reinstalar', { repos: structuredClone(dona).slice(0, 2), focus: 'r-app', bots: [botDona] })
    const rpc = async (key, input) => {
      const result = await f.handlers.get(key)(input, { signal: AbortSignal.timeout(20000) })
      assert.equal(result.ok, true, key + ' ' + result.error)
      return result.data
    }
    const { projects } = await rpc('projectSelection', {})
    const team = await rpc('confirmProjects', { requestId: randomUUID(), name: 'Dona', groupId: 'dona', primaryId: 'r-app',
      teamId: null, projectIds: ['r-app', 'r-bff'], tokens: ['r-app', 'r-bff'].map(id => projects.find(p => p.id === id).token) })
    await rpc('saveDomain', { domainId: team.id, revision: team.revision, patch: {}, botId: botDona.id, requestId: randomUUID() })
    // Com o chat da Dona em foco, o Fluxo abre direto na equipe dela.
    f.state.botFocus = botDona.id
    const page = await open(f)
    await page.locator('[data-setup-notice]').getByText('Ative o orquestrador Dona', { exact: false }).waitFor({ timeout: 20000 })
    await shot(page, 'aviso-ativar')
    // Um segundo painel aberto perde o aviso sozinho quando a ativação termina fora dele.
    const other = await open(f, { clock: true })
    await other.locator('[data-setup-notice]').getByText('Ative o orquestrador Dona', { exact: false }).waitFor({ timeout: 20000 })
    await page.getByRole('button', { name: 'Ativar o orquestrador' }).click()
    await page.getByRole('heading', { name: 'Encontramos tudo' }).waitFor()
    assert.match(await page.locator('.sv-review').textContent(), /já vinculado/)
    // A equipe que já existia não recebe a chave aqui: ela decide na aba Graph.
    assert.equal(await page.locator('[data-sv-row=graph]').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Trocar' }).count(), 0)
    await page.setViewportSize({ width: 320, height: 820 })
    await shot(page, 'resumo-escuro-320')
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor({ timeout: 30000 })
    await shot(page, 'pronto-escuro-320')
    await other.clock.fastForward(15000)
    await other.locator('[data-setup-notice]').waitFor({ state: 'hidden', timeout: 8000 })
    await other.close()
    // Trocar de aba não encerra a conclusão: ela espera por Começar.
    await page.locator('#teamTab').click()
    await page.locator('#flowTab').click()
    await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor()
    await page.getByRole('button', { name: 'Começar' }).click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    assert.equal(await page.locator('.sv-setup').count(), 0)
    assert.equal(await page.locator('[data-setup-notice]').isHidden(), true)
    // O Fluxo acompanha o foco: sem bot, a tela de espera; bot sem equipe, o convite; de volta, a equipe.
    const focus = frame => page.evaluate(frame => window.events.focus({ ...frame, at: Date.now() }), frame)
    await focus({ domainId: null, bot: null })
    await page.locator('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    await shot(page, 'sem-bot-320')
    await page.setViewportSize({ width: 410, height: 820 })
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot(page, 'sem-bot-claro')
    await focus({ domainId: null, bot: { id: 'bot-ecobra', name: 'Ecobra' } })
    await page.locator('.nb-screen h1').getByText('Ecobra ainda não tem equipe').waitFor()
    await shot(page, 'bot-sem-equipe')
    await page.locator('#teamTab').click()
    await focus({ domainId: team.id, bot: { id: botDona.id, name: 'Dona' } })
    assert.equal(await page.locator('#flow').isHidden(), true)
    await page.locator('#flowTab').click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    // O Fluxo não tem voltar para a lista de equipes.
    assert.equal(await page.locator('#domainBack').count(), 0)
    await page.close()
    f.app.dispose()
  }
  const call = async (f, key, input = {}) => {
    const result = await f.handlers.get(key)(input, { signal: AbortSignal.timeout(20000) })
    assert.equal(result.ok, true, key + ' ' + result.error)
    return result.data
  }
  const app = [{ id: 'r-loja', folder: 'loja', name: 'loja' }]
  const claude = { claude: [{ id: 'claude-local', isDefault: true, efforts: [] }] }
  const mcpRows = page => page.locator('[data-st-option]').evaluateAll(rows => rows.map(row =>
    [row.dataset.stOption, row.querySelector('input').checked, row.querySelector('input').disabled, row.querySelector('small').textContent]))

  // 6 · Orca recém-instalado: só o Claude e nenhum MCP. O bot é criado à mão no Orca.
  if (runs(6)) {
    const f = await situation('novo-dev', { repos: structuredClone(app), agents: ['claude'] })
    f.state.models = claude
    const page = await open(f)
    await page.getByRole('heading', { name: 'Crie o bot orquestrador' }).waitFor()
    await page.locator('.sv-howto').getByText('Sugerido · Claude · claude-local').waitFor()
    await shot(page, 'criar-bot')
    const bot = { id: 'bot-loja', name: 'loja', agent: 'claude' }
    await f.register(bot)
    await writeFile(join(f.base, bot.id, 'SOUL.md'), '# loja\n\nDescribe loja here: what it is for, how it talks, and what it must never do.\n')
    f.state.bots.push(bot)
    await finishTeam(page)
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor({ timeout: 9000 })
    const notes = page.locator('[data-sv-readiness=ok]')
    await notes.waitFor()
    assert.match(await notes.textContent(), /porque o Antigravity não está instalado aqui.*Planner e Developer vão usar o Claude, porque o Codex não está instalado aqui.*Nenhum MCP cadastrado no Orca/s)
    await shot(page, 'novo-dev-resumo')
    // Outro painel, com o setup aberto sozinho, sai dele quando a primeira equipe fica pronta aqui.
    const other = await open(f)
    await other.locator('.sv-setup').waitFor()
    // Desligar a chave no Resumo: a equipe nasce sem Graph e nada é instalado.
    await page.getByRole('switch', { name: 'Usar o Graph nesta equipe' }).uncheck()
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.getByRole('heading', { name: 'A equipe loja está pronta' }).waitFor({ timeout: 30000 })
    assert.match(await page.locator('.sr-run header').textContent(), /Orquestrador e 7 especialistas · 1 projeto$/m)
    const [unmapped] = (await f.handlers.get('overview')({}, { signal: AbortSignal.timeout(5000) })).data.domains
    assert.deepEqual((await f.handlers.get('graph')({ domainId: unmapped.id }, { signal: AbortSignal.timeout(5000) })).data.projects.map(row => row.on), [false])
    assert.equal(f.state.graphInstalls, undefined)
    await other.evaluate(() => window.events.changed({}))
    await other.getByRole('heading', { name: 'A equipe loja está pronta' }).waitFor()
    // Começar fecha o setup e abre o Fluxo da equipe; a conclusão não volta, nem no outro painel.
    await page.getByRole('button', { name: 'Começar' }).click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    await other.evaluate(() => window.events.changed({}))
    await other.locator('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    assert.equal(await other.locator('.sv-setup').count(), 0)
    await other.close()
    assert.equal(await page.locator('.sv-setup').count(), 0)
    await page.locator('#teamTab').click()
    await page.locator('#flowTab').click()
    assert.equal(await page.locator('.sv-setup').count(), 0)
    assert.equal(await page.locator('[data-setup-notice]').isHidden(), true)
    const { domains } = await call(f, 'overview')
    const team = await call(f, 'domain', { domainId: domains[0].id })
    assert.deepEqual([...new Set(team.profiles.map(profile => profile.agente))], ['claude'])
    assert.deepEqual(team.profiles.flatMap(profile => profile.mcp), [])

    // Depois, o agente some do computador: a conclusão não diz que os perfis estão prontos.
    f.state.agents = ['codex']
    const readiness = await call(f, 'teamReadiness', { domainId: team.id })
    assert.equal(readiness.gaps.length, 7)
    await page.close()
    f.app.dispose()
  }

  // 9 · Bot com identidade própria: aberto no Orca vem selecionado; criado durante o setup também.
  if (runs(9)) {
    const soul = '# Convites\n\nCoordeno as entregas do app.\n\n## Never\n\n- Change anything until my owner says I can.\n'
    const lead = { id: 'bot-convites', name: 'Convites', agent: 'claude' }
    const f = await situation('bot-aberto', { repos: structuredClone(app), focus: 'r-loja', agents: ['claude'], bots: [lead] })
    f.state.models = claude
    f.state.botFocus = lead.id
    await writeFile(join(f.base, lead.id, 'SOUL.md'), soul)
    const page = await open(f)
    const chosen = () => page.locator('input[name=sv-bot]:checked').getAttribute('value')
    await page.locator('.sv-lead').getByText('Convites está aberto no Orca e já vem selecionado.', { exact: false }).waitFor()
    assert.equal(await chosen(), lead.id)
    await page.locator('.sv-warning').getByText('Convites já tem instruções próprias', { exact: false }).waitFor()
    await shot(page, 'bot-aberto')
    await page.close()
    f.app.dispose()

    const g = await situation('bot-criado-com-identidade', { repos: structuredClone(app), focus: 'r-loja', agents: ['claude'] })
    g.state.models = claude
    const next = await open(g)
    await next.getByRole('heading', { name: 'Crie o bot orquestrador' }).waitFor()
    await g.register(lead)
    await writeFile(join(g.base, lead.id, 'SOUL.md'), soul)
    g.state.bots.push(lead)
    await next.getByRole('button', { name: 'Continuar com Convites' }).waitFor({ timeout: 9000 })
    assert.equal(await next.locator('input[name=sv-bot]:checked').getAttribute('value'), lead.id)
    await next.close()
    g.app.dispose()
  }

  // 7 · Orca em uso, sem o Legion: bot com função própria e MCPs da pessoa.
  if (runs(7)) {
    const personal = { id: 'bot-agenda', name: 'Agenda', agent: 'claude' }
    const f = await situation('orca-em-uso', { repos: structuredClone(app), agents: ['claude'], bots: [personal],
      servers: ['jira', 'notion', 'sentry'],
      tools: { own: [], inherited: [{ name: 'figma-dev' }], hostMcpServers: false, problems: { 'figma-dev': { kind: 'sign-in' } } } })
    f.state.models = claude
    await writeFile(join(f.base, personal.id, 'SOUL.md'), '# Agenda\n\nCuido dos meus compromissos.\n')
    const page = await open(f)
    await page.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.match(await page.locator('.sv-lead').textContent(), /Recomendamos criar um bot só para o Legion/)
    assert.equal(await page.locator('[data-sv-create]').isVisible(), true)
    await page.getByRole('button', { name: 'Copiar pedido de criação' }).click()
    await page.locator('[data-sv-status]').getByText(/Pedido copiado|Copie o pedido/).waitFor()
    assert.equal(await page.locator('input[name=sv-bot]:checked').count(), 0)
    assert.match(await page.locator('.sv-bot .sv-badge').textContent(), /Em uso/)
    await shot(page, 'bot-em-uso')
    await page.locator('input[name=sv-bot]').check({ force: true })
    await page.locator('.sv-warning').getByText('Agenda já tem instruções próprias', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Continuar com Agenda' }).click()
    await finishTeam(page)
    await page.locator('[data-sv-readiness=ok]').getByText('3 MCPs no Orca, nenhum marcado. Escolha em Personalizar.').waitFor()

    // A montagem lista o catálogo sem marcar MCPs automaticamente; a pessoa escolhe cada vínculo.
    await page.getByRole('button', { name: 'Personalizar' }).click()
    await page.locator('[data-st-role=orchestrator]').click()
    await page.locator('[data-st-tab=mcp]').click()
    await page.locator('[data-st-option="figma-dev"]').waitFor()
    const rows = await mcpRows(page)
    assert.deepEqual(rows.map(([name]) => name).sort(), ['figma-dev', 'jira', 'notion', 'sentry'])
    assert.ok(rows.every(([, checked, disabled]) => !checked && !disabled))
    assert.match(rows.find(([name]) => name === 'jira')[3], /Cadastrado no Orca · não chega ao bot/)
    assert.match(rows.find(([name]) => name === 'figma-dev')[3], /Configurado no agente do bot · falta entrar na conta/)
    await page.locator('[data-st-option=jira] input').check()
    await page.locator('[data-st-option=sentry] input').check()
    await page.locator('[data-st-option=figma-dev] input').check()
    if (output) await page.screenshot({ path: join(output, 'setup-mcps-reais.png'), fullPage: true })
    await page.locator('[data-st=save]').click()
    await page.locator('[data-st-status]').getByText('Perfil salvo no rascunho da equipe.').waitFor()

    // Restaurar o modelo sugerido preserva os vínculos MCP escolhidos e já salvos.
    await page.locator('[data-st-role=orchestrator]').click()
    await page.locator('[data-st=restore]').click()
    await page.locator('[data-st-tab=mcp]').click()
    for (const name of ['jira', 'sentry', 'figma-dev'])
      assert.equal(await page.locator(`[data-st-option="${name}"] input`).isChecked(), true)
    await page.locator('[data-st=list]').click()

    // Falha de leitura aparece como falha, com nova tentativa.
    f.state.servers = null
    await page.locator('[data-st=finish]').click()
    await page.locator('[data-sv-readiness=warn]').getByText('Não foi possível ler os MCPs do Orca.').waitFor()
    await page.getByRole('button', { name: 'Personalizar' }).click()
    await page.locator('[data-st-role=researcher]').click()
    await page.locator('[data-st-tab=mcp]').click()
    f.state.servers = ['jira', 'notion', 'sentry']
    await page.locator('[data-st=retry-mcp]').click()
    await page.locator('[data-st-option=notion]').waitFor()
    await page.locator('[data-st=list]').click()
    await page.locator('[data-st=finish]').click()

    // Usar o bot em uso continua possível, com confirmação.
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.locator('.sv-takeover').getByText('SOUL.md').waitFor({ timeout: 20000 })
    await page.locator('input[name=sv-takeover]').check()
    await page.getByRole('button', { name: 'Substituir e ativar' }).click()
    await page.getByRole('heading', { name: 'A equipe loja está pronta' }).waitFor({ timeout: 30000 })
    const { domains } = await call(f, 'overview')
    const team = await call(f, 'domain', { domainId: domains[0].id })
    const leadProfile = team.profiles.find(profile => profile.id === 'orchestrator')
    assert.deepEqual([...leadProfile.mcp].sort(), ['figma-dev', 'jira', 'sentry'])
    assert.equal(leadProfile.agente, personal.agent)
    assert.equal(team.botId, personal.id)
    assert.deepEqual(f.state.tools, { own: [], inherited: [{ name: 'figma-dev' }], hostMcpServers: false,
      problems: { 'figma-dev': { kind: 'sign-in' } } })
    await page.getByRole('button', { name: 'Começar' }).click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    await page.close()

    // 8 · Já com o Legion: editar a equipe não pede nova ativação; trocar as instruções pede.
    const verified = async domain => (await call(f, 'bootstrapPreview', { domainId: domain.id, revision: domain.revision })).verified
    f.state.botFocus = personal.id
    const edit = await open(f)
    await edit.locator('#teamTab').click()
    await edit.locator('[data-de-team]').first().click()
    await edit.locator('.lp-team [data-st-role=planner]').click()
    await edit.locator('[data-lp-tab=mcp]').click()
    await edit.locator('.lp-fields label', { hasText: 'figma-dev' }).waitFor()
    await edit.locator('.lp-fields label', { hasText: 'notion' }).locator('input').check()
    await edit.getByRole('button', { name: 'Salvar perfil' }).click()
    await edit.locator('.lp-notice').getByText('Perfil salvo').waitFor()
    const edited = await call(f, 'domain', { domainId: team.id })
    assert.deepEqual(edited.profiles.find(profile => profile.id === 'planner').mcp.includes('notion'), true)
    assert.equal(await verified(edited), true)
    await edit.reload()
    await edit.locator('.lg-heading h1').getByText('Entregas').waitFor()
    await edit.waitForTimeout(500)
    assert.equal(await edit.locator('[data-setup-notice]').isHidden(), true)
    // Uma versão do Legion que traz um arquivo a mais oferece a atualização, sem dizer que falta ativar.
    await rm(join(f.base, personal.id, 'skills', 'legion-communication'), { recursive: true })
    await edit.reload()
    await edit.locator('[data-setup-notice]').getByText('Há instruções novas para o orquestrador').waitFor({ timeout: 20000 })
    await edit.getByRole('button', { name: 'Atualizar o orquestrador' }).click()
    await edit.getByRole('button', { name: 'Configurar tudo' }).click()
    await edit.getByRole('heading', { name: 'A equipe loja está pronta' }).waitFor({ timeout: 30000 })
    assert.equal(await verified(edited), true)
    await edit.getByRole('button', { name: 'Começar' }).click()
    await edit.locator('.lg-heading h1').getByText('Entregas').waitFor()
    const changed = await call(f, 'saveDomain', { domainId: team.id, revision: edited.revision, requestId: randomUUID(),
      patch: { profiles: edited.profiles.map(profile => profile.id === 'orchestrator' ? { ...profile, soul: profile.soul + '\n\nNova regra.' } : profile) } })
    assert.equal(await verified(changed), false)
    // O bot segue ativo com o texto anterior: o aviso oferece a atualização, sem dizer que falta ativar.
    await edit.reload()
    await edit.locator('[data-setup-notice]').getByText('Há instruções novas para o orquestrador').waitFor({ timeout: 20000 })
    await edit.getByRole('button', { name: 'Atualizar o orquestrador' }).waitFor()
    await edit.close()
    f.app.dispose()
  }

  assert.deepEqual(errors, [])
  console.log('Setup v2: situações conferidas.')
} finally {
  process.env.HOME = originalHome
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
  await rm(tmp, { recursive: true, force: true })
}
process.exit()
