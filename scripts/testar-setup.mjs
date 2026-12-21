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
const chatId = randomUUID()

// Cada situação tem o próprio banco, projetos e bots.
async function situation(name, { repos = [], focus = null, bots = [], remote = [], domains = [] } = {}) {
  const root = join(tmp, name)
  const base = join(root, '.orca', 'bots')
  // O instalador do Legion lê os bots em $HOME/.orca/bots.
  process.env.HOME = root
  const state = { repos, focus, bots, remote, idle: true }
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
  const app = registerHandlers({
    panels: { handle: (key, fn) => handlers.set(key, fn) },
    host: { call: async method => {
      if (method === 'project.list') return { projects: entries() }
      // botFocus simula o chat de um bot aberto: o workspace ativo é a pasta da casa dele.
      if (method === 'workspace.readContext') return state.botFocus ? { workspaceId: 'bot-home' } : state.focus ? { workspaceId: 'active' } : {}
      if (method === 'workspace.list') return { workspaces: [{ id: 'active', hostId: 'local', projectId: state.focus },
        ...state.botFocus ? [{ id: 'bot-home', kind: 'folder', hostId: null, path: join(base, state.botFocus) }] : []] }
      if (method === 'storage.get') return { value: null }
      if (method === 'storage.set') return { ok: true }
      return null
    } },
  }, {
    folder: join(root, 'db'), base,
    read: async args => {
      if (args[0] === 'list') return { bots: listed() }
      if (args[0] === 'item') return { botId: args[3], items: [] }
      throw Error('Operação real proibida no teste.')
    },
    local: async args => {
      const line = args.join(' ')
      if (args[0] === 'repo') return { repos: entries() }
      if (args[0] === 'project') return { projects: entries().map(r => ({ id: r.id, sourceRepoIds: [r.id] })) }
      if (args[0] === 'mcp') return { servers: [] }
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
  return { state, handlers, app, register, base }
}

async function open(fixture, { width = 410, dark = true, welcome = false } = {}) {
  // Só a situação que confere as boas-vindas passa por elas.
  if (!welcome) await fixture.handlers.get('welcomeSeen')({}, { signal: AbortSignal.timeout(5000) })
  const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce' })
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
const botDona = { id: 'bot-dona', name: 'Dona', agent: 'claude', model: 'claude-opus-5-5' }

try {
  if (output) await mkdir(output, { recursive: true })

  // 1 · Nenhum projeto: explica como adicionar e detecta sozinho.
  {
    const f = await situation('sem-projetos', { bots: [botDona] })
    // Boas-vindas: aparecem uma vez, antes do setup, e o botão abre a etapa Projetos.
    const first = await open(f, { welcome: true })
    await first.getByRole('heading', { name: 'Boas-vindas ao Legion' }).waitFor()
    assert.equal(await first.locator('.sv-setup').count(), 0)
    assert.equal(await first.locator('.bar nav').isVisible(), false)
    assert.equal(await first.locator('.barActions').isVisible(), false)
    if (output) await first.screenshot({ path: join(output, 'setup-boas-vindas.png'), fullPage: true })
    await first.getByRole('button', { name: 'Configurar o Legion' }).click()
    await first.getByRole('heading', { name: 'Nenhum projeto no Orca ainda' }).waitFor()
    // Voltar na primeira etapa leva às boas-vindas, e o botão abre o setup de novo.
    await first.getByRole('button', { name: 'Voltar' }).click()
    await first.getByRole('heading', { name: 'Boas-vindas ao Legion' }).waitFor()
    await first.getByRole('button', { name: 'Configurar o Legion' }).click()
    await first.getByRole('heading', { name: 'Nenhum projeto no Orca ainda' }).waitFor()
    await first.close()
    const page = await open(f, { welcome: true })
    await page.getByRole('heading', { name: 'Nenhum projeto no Orca ainda' }).waitFor()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Projetos')
    await shot(page, 'sem-projetos')
    await page.getByRole('button', { name: 'Verificar agora' }).click()
    await page.locator('[data-sv-status]').getByText(/Nenhum projeto ainda/).waitFor()
    const repo = { id: 'r-solo', folder: 'solo', name: 'solo' }
    repo.path = join(tmp, 'sem-projetos', 'solo')
    execFileSync('git', ['init', '-q', repo.path])
    f.state.repos.push(repo)
    // Um projeto e um bot: sem escolha pendente, o setup abre no Resumo.
    await page.getByRole('heading', { name: 'Encontramos tudo' }).waitFor({ timeout: 9000 })
    assert.match(await page.locator('.sv-summary').textContent(), /1 projeto/)
    assert.match(await page.locator('.sv-summary').textContent(), /Bot Dona · Claude/)
    // Voltar segue a ordem das etapas: Resumo → Orquestrador → Projetos.
    await page.getByRole('button', { name: 'Voltar' }).click()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Orquestrador')
    await shot(page, 'voltar-orquestrador')
    await page.getByRole('button', { name: 'Voltar' }).click()
    await page.getByRole('heading', { name: 'Onde a equipe vai trabalhar?' }).waitFor()
    await page.close()
    f.app.dispose()
  }

  // 2 · Grupo em foco, nenhum bot livre: motivos e pedido de criação.
  {
    const atlas = { id: 'bot-atlas', name: 'Atlas Orq', agent: 'claude' }
    const f = await situation('sem-bot', {
      repos: structuredClone(dona), focus: 'r-app', bots: [],
      remote: [{ id: 'srv', name: 'Servidor Dona', agent: 'claude', server: { name: 'mac-mini' } }],
    })
    const page = await open(f)
    await page.getByRole('heading', { name: 'Nenhum bot livre' }).waitFor()
    assert.match(await page.locator('.sv-ignored').textContent(), /Servidor Dona.*outro computador/)
    await page.getByRole('button', { name: 'Copiar pedido de criação' }).click()
    await page.locator('[data-sv-status]').getByText(/Pedido copiado|Copie o pedido/).waitFor()
    await shot(page, 'sem-bot')
    // O painel recriado (ao sair para criar o bot no Orca) volta à mesma etapa.
    await page.reload()
    await page.getByRole('heading', { name: 'Nenhum bot livre' }).waitFor()
    await page.getByRole('button', { name: 'Voltar' }).click()
    await page.getByRole('heading', { name: 'Onde a equipe vai trabalhar?' }).waitFor()
    assert.equal(await page.locator('input[name=sv-project]:checked').getAttribute('value'), 'group:dona')
    assert.match(await page.locator('.sv-detail').textContent(), /dona-app.*dona-bff.*dona-admin/s)
    assert.equal(await page.locator('input[name=sv-primary]:checked').getAttribute('value'), 'r-app')
    await shot(page, 'projetos')
    await page.getByRole('button', { name: 'Continuar com 3 projetos' }).click()
    await page.getByRole('heading', { name: 'Nenhum bot livre' }).waitFor()
    // O bot aparece no Orca: a tela detecta sozinha e segue para o Resumo.
    await f.register(botDona)
    f.state.bots.push(botDona)
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor({ timeout: 9000 })
    await page.close()
    f.app.dispose()
    void atlas
  }

  // 3 · Vários bots: recomenda o de mesmo nome; o ocupado fica no <details>.
  {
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
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    await shot(page, 'resumo-claro')

    // Configurar tudo: o bot ocupado para a ativação sem perder a equipe salva.
    f.state.idle = false
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.getByRole('heading', { name: 'A configuração parou' }).waitFor({ timeout: 20000 })
    assert.match(await page.locator('.sv-warning').textContent(), /ocupado/)
    await shot(page, 'parou')
    const saved = await f.handlers.get('overview')({}, { signal: AbortSignal.timeout(5000) })
    assert.equal(saved.data.domains.length, 1)
    assert.equal(saved.data.domains[0].botId, 'bot-dona')
    f.state.idle = true
    await page.getByRole('button', { name: 'Tentar de novo' }).click()
    await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor({ timeout: 30000 })
    assert.match(await page.locator('.sv-summary').textContent(), /Bot Dona ativo/)
    assert.match(await page.locator('.sv-summary').textContent(), /3 projetos encontrados/)
    await shot(page, 'pronto-claro')
    // Abrir a conversa encerra o setup e leva ao Fluxo; a conclusão não volta.
    await page.getByRole('button', { name: 'Abrir conversa com Dona' }).click()
    await page.locator('.lg-heading h1').getByText('Entregas').waitFor()
    assert.equal(await page.locator('.sv-setup').count(), 0)
    await page.locator('#teamTab').click()
    await page.locator('#flowTab').click()
    assert.equal(await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).count(), 0)
    assert.equal(await page.locator('[data-setup-notice]').isHidden(), true)
    await page.close()

    // Equipe existente com os mesmos projetos e bot já vinculado: reaproveita sem perguntar.
    // Sem chat de bot em foco, o Fluxo abre na tela de espera e a equipe fica a um toque.
    const again = await open(f)
    await again.locator('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    await again.locator('.nb-team').first().click()
    await again.locator('.lg-heading h1').getByText('Entregas').waitFor()
    await again.close()
    f.app.dispose()
  }

  // 4 · Equipe salva sem bot: o Fluxo mostra o passo que falta e o setup retoma no Orquestrador.
  {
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
    const page = await open(f)
    // A equipe sem orquestrador não tem chat de bot em foco: abre pela tela de espera.
    await page.locator('.nb-team small').getByText('sem orquestrador').click()
    await page.locator('[data-setup-notice]').getByText('Falta 1 passo para usar a equipe').waitFor()
    await shot(page, 'aviso-fluxo')
    await page.getByRole('button', { name: 'Escolher o orquestrador' }).click()
    await page.getByRole('heading', { name: 'Qual bot vai coordenar a equipe?' }).waitFor()
    assert.equal(await page.locator('.sv-steps [aria-current=step]').textContent().then(t => t.trim()), 'Orquestrador')
    await page.getByRole('button', { name: 'Continuar com Dona' }).click()
    await page.getByRole('heading', { name: 'Tudo pronto para configurar' }).waitFor()
    assert.match(await page.locator('.sv-summary').textContent(), /Existente · Dona/)
    await shot(page, 'retomar')
    await page.close()
    f.app.dispose()
  }
  // 5 · Reinstalação: equipe com bot vinculado e ativação pendente.
  {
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
    await page.getByRole('button', { name: 'Ativar o orquestrador' }).click()
    await page.getByRole('heading', { name: 'Encontramos tudo' }).waitFor()
    assert.match(await page.locator('.sv-summary').textContent(), /já vinculado/)
    assert.equal(await page.getByRole('button', { name: 'Trocar' }).count(), 0)
    await page.setViewportSize({ width: 320, height: 820 })
    await shot(page, 'resumo-escuro-320')
    await page.getByRole('button', { name: 'Configurar tudo' }).click()
    await page.getByRole('heading', { name: 'A equipe Dona está pronta' }).waitFor({ timeout: 30000 })
    await shot(page, 'pronto-escuro-320')
    // Trocar de aba na conclusão também encerra o setup.
    await page.locator('#teamTab').click()
    await page.locator('#flowTab').click()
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
  assert.deepEqual(errors, [])
  console.log('Setup v2: situações conferidas.')
} finally {
  process.env.HOME = originalHome
  await browser.close()
  await rm(tmp, { recursive: true, force: true })
}
