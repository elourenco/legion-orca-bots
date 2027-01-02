import { execFileSync } from 'node:child_process'
/** Passe PLAYWRIGHT_MODULE e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH para usar uma instalação local. */
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { registerHandlers } from '../plugin/worker.mjs'
import { Store } from '../plugin/store.mjs'
import { createExecution } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const tmp = await mkdtemp(join(tmpdir(), 'legion-integrated-'))
// A prévia da ativação também atualiza o launcher antes de abrir a aba Ativação.
process.env.HOME = tmp
const folder = join(tmp, 'db'),
  base = join(tmp, '.orca', 'bots'),
  output = process.env.LEGION_PREVIEWS
// Identificador no formato do Orca: a aba Ativação só oferece os cartões no chat a um bot assim.
const bot = { id: 'b07a11e0-0000-4000-8000-00000000a71a', name: 'Legion Atlas', agent: 'claude' }
// Ferramentas próprias do bot no Orca simulado: o cadastro dos cartões entra aqui.
const botOwnTools = []
const chatId = randomUUID()
// Conversas criadas pelo Abrir chat e as que o Orca trouxe de volta.
const newChats = [], openedChats = []
const wakeRequest = randomUUID()
const once = async (host, key, input) => host.get(key)(input, { signal: AbortSignal.timeout(10000) })
const handlers = new Map(),
  errors = []
const repos = ['a/api', 'b/api', 'c/web'].map((name, i) => ({
  path: join(tmp, name), id: 'repo-' + i, kind: 'git', hostId: 'local',
  name: name.split('/')[1], projectGroupId: i < 2 ? 'grupo-' + i : null,
}))
let persistedDrafts = null
let occupied = true
let failNextDraftWrite = false
let failNextBind = false
let failNextPreview = false
let refuseNextSend = false
const sentNotices = []
let reviewPreview
const orca = {
  panels: { handle: (key, fn) => handlers.set(key, fn) },
  host: { call: async (name, input) => {
    if (name === 'project.list') return { projects: repos }
    if (name === 'storage.get') return { value: structuredClone(persistedDrafts) }
    if (name === 'storage.set') {
      if (failNextDraftWrite) {
        failNextDraftWrite = false
        return { ok: false }
      }
      persistedDrafts = structuredClone(input.value)
      return { ok: true }
    }
    return null
  } },
}
const app = registerHandlers(orca, {
  // O setup de uma equipe nova pede a instalação do CodeGraph: aqui ela nunca chega ao npm.
  graph: { tool: { installed: async () => false, install: async () => {} } },
  folder,
  base,
  read: async args => {
    if (args[0] === 'list') return { bots: [bot] }
    if (args[0] === 'item') return { botId: bot.id, items: [] }
    throw Error('Operação real proibida no teste.')
  },
  local: async args => {
    if (args.join(' ') === 'bot item show 52') return {item:{number:52,uid:'fixture-interface-plan',
      owner:{botId:bot.id},chat:{id:chatId},status:'in_progress'}}
    if (args[0] === 'orchestration') {
      const db = new Store(folder)
      const job = db.jobs(db.list()[0].id)[0]
      db.close()
      return {run:{id:'demo', objective:'Legion '+job.id+' · '+job.request.title, coordinator_handle:chatId}}
    }
    if (args[0] === 'repo') return { repos }
    if (args[0] === 'project') return { projects: repos.map(r => ({ id: r.id, sourceRepoIds: [r.id] })) }
    if (args[0] === 'mcp') return { servers: [{ name: 'GitHub', id: 'github-fixture', transport: 'http' }] }
    if (args.join(' ') === 'bot list') return { bots: [{ ...bot, paused: false, chats: { count: 1 } }] }
    if (args.join(' ') === 'agent list') return { truncated: false, agents: [
      { orcaSessionId: chatId, state: occupied ? 'working' : 'done' },
    ] }
    if (args[0] === 'bot' && args[1] === 'tools') {
      // O Orca guarda o comando sem as aspas do cadastro.
      if (args[2] === 'add') botOwnTools.push({ name: args[args.indexOf('--name') + 1], detail: args[3].replaceAll('"', ''), remote: false })
      if (args[2] === 'rm') { const at = botOwnTools.findIndex(row => row.name === args[3]); if (at >= 0) botOwnTools.splice(at, 1) }
      return { own: botOwnTools, inherited: [], hostMcpServers: false, problems: {} }
    }
    if (args[0] === 'bot' && args[1] === 'chats') {
      if (args[2] === 'open') openedChats.push(args[3])
      return { bot: bot.name, chats: [{ id: 'orca_session_id:' + chatId, home: true }, ...newChats.map(id => ({ id, home: false, closed: false, lastAsked: null, lastSaid: null }))] }
    }
    if (args[0] === 'agent' && args[1] === 'launch') {
      await new Promise(resolve => setTimeout(resolve, 400))
      newChats.push(randomUUID())
      return { outcome: { kind: 'structured', sessionId: newChats.at(-1) } }
    }
    const address = 'orca_session_id:' + chatId
    if (args[0] === 'agent' && args[1] === 'show' && args[2] === address)
      return { kind: 'chat', orcaSessionId: chatId, places: [{ hostId: 'local', kind: 'chat', orcaSessionId: chatId, worktreeId: 'folder:casa' }] }
    if (args[0] === 'agent' && args[1] === 'read' && args[2] === address)
      return { kind: 'chat', source: 'chat', orcaSessionId: chatId, limited: false, entries: [] }
    if (args[0] === 'agent' && args[1] === 'wait' && args[2] === wakeRequest)
      return { status: 'pending', requestId: wakeRequest, orcaSessionId: chatId }
    if (args[0] === 'agent' && args[1] === 'send' && args[2] === address) {
      if (refuseNextSend) {
        refuseNextSend = false
        throw Object.assign(Error('unknown'), { refused: true })
      }
      sentNotices.push(args[3])
      return { status: 'accepted', mutation: { requestId: wakeRequest }, receipt: {
        v: 1, kind: 'chat', orcaSessionId: chatId, requestId: wakeRequest, delivery: 'admitted_queued',
        chat: { sessionId: chatId, epoch: chatId, fence: 0, operationId: 'test', fingerprint: '0'.repeat(64), commandFingerprint: '0'.repeat(64) },
      } }
    }
    throw Error('Operação real proibida no teste.')
  },
})
try {
  if (output) await mkdir(output, { recursive: true })
  await mkdir(join(base, 'atlas'), { recursive: true })
  await writeFile(join(base, 'atlas', 'bot.json'), JSON.stringify(bot))
  let simulatedRadar
  async function configurePage(page) {
    page.setDefaultTimeout(5000)
    page.on('pageerror', error => {
      errors.push(error)
      console.error(error.message)
    })
    page.on('console', m => {
      if (m.type() === 'error') console.error(m.text())
    })
    await page.exposeFunction('invoke', async (key, input) => {
      if (key === 'approvalReviews' && reviewPreview) return { ok: true, data: reviewPreview }
      if (key === 'saveDomain' && failNextBind && input.botId) {
        failNextBind = false
        return { ok: false, error: 'unknown' }
      }
      if (key === 'bootstrapPreview' && failNextPreview) {
        failNextPreview = false
        return { ok: false, error: 'timeout' }
      }
      const result = await once(handlers, key, input)
      // A refresh reads the same synthetic inbox as the pushed event.
      if (key === 'radarDismiss' && simulatedRadar) {
        simulatedRadar = simulatedRadar.filter(entry => entry.chatId !== input.chatId)
      }
      if (key === 'deliveries' && simulatedRadar && result.data?.radar) {
        result.data.radar.entries = simulatedRadar
      }
      if (!result.ok) console.error('RPC', key, result.error)
      return result
    })
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1)
      if (!/^[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
      return route.fulfill({
        path: join(process.cwd(), 'plugin', file),
        contentType: file.endsWith('mjs')
          ? 'application/javascript'
          : file.endsWith('css')
            ? 'text/css'
            : file.endsWith('.png') ? 'image/png' : 'text/html',
      })
    })
    await page.addInitScript(() => {
      window.orca = {
        // Os testes conferem os textos em português, a língua-fonte do painel.
        locale: 'pt-BR',
        plugin: {
          request: (name, input) => window.invoke(name, input),
          on: (key, fn) => window.addEventListener('plugin-' + key, e => fn(e.detail)),
        },
        // Como no Orca: o painel lateral também recebe `document`, que nunca entrega um arquivo.
        document: { get: () => new Promise(() => {}), onDidChange: () => ({ dispose() {} }) },
        storage: {
          get: async key => JSON.parse(localStorage.getItem(key) || 'null'),
          set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)),
        },
        files: {
          saveAs: async ({ data, suggestedName }) => {
            const file = new TextDecoder().decode(data)
            if (suggestedName.endsWith('.json')) JSON.parse(file)
            window.saved = [...(window.saved || []), suggestedName]
            return { status: 'saved' }
          },
        },
      }
      document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    })
  }
  const page = await browser.newPage({ viewport: { width: 410, height: 780 }, reducedMotion: 'reduce' })
  await configurePage(page)
  const loc = selector => page.locator(selector)
  const click = selector => loc(selector).click()
  // "Revisar e aprovar" abre o documento que espera a aprovação; a confirmação vem da barra que acompanha a leitura.
  const approveFromReading = async () => {
    await click('[data-act=review]')
    await loc('#documentDecision').getByRole('button', { name: 'Aprovar' }).click()
  }
  const fill = (selector, text) => loc(selector).fill(text)
  const shot = async (name, width = 410) => {
    await page.setViewportSize({ width, height: 760 })
    await page.mouse.move(0, 0)
    await page.evaluate(() => window.scrollTo(0, 0))
    if (output) await page.screenshot({ path: join(output, 'legion-' + name + '.png'), fullPage: true })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, name + ' · overflow ' + overflow + ' px')
  }
  try {
    for (const repo of repos) execFileSync('git', ['init', '-q', repo.path])
    // As boas-vindas são conferidas em testar-setup.mjs; aqui o setup abre direto.
    assert.equal((await once(handlers, 'overview', {})).data.welcome, true)
    await once(handlers, 'welcomeSeen', {})
    assert.equal((await once(handlers, 'overview', {})).data.welcome, false)
    await page.goto('http://localhost/index.html')
    assert.equal(await page.title(), 'Legion')
    assert.equal(page.url(), 'http://localhost/index.html')
    // O setup começa pelo bot, já selecionado quando só há um livre.
    await click('[data-sv=bot-continue]')
    // Sem projeto em foco e com três opções, a etapa Projetos pede uma escolha.
    await loc('.sv-setup input[name=sv-project]').first().waitFor()
    assert.equal(await loc('input[name=sv-project]:checked').count(), 0)
    // Sem escolha não há botão de continuar, nem atalhos para sair da etapa.
    assert.equal(await loc('[data-sv=projects-continue]').count(), 0)
    for (const name of ['Escolha os projetos', 'Fazer depois', 'Configuração avançada', /Combinar projetos/])
      assert.equal(await page.getByRole('button', { name }).count(), 0)
    assert.equal(await loc('#sv-tab-groups').getAttribute('aria-selected'), 'true')
    await click('input[name=sv-project][value="group:grupo-0"]')
    assert.equal(await loc('input[name=sv-project]:checked').count(), 1)
    await shot('grupo', 320)
    // A aba Projetos parte da escolha atual e marca projetos de grupos diferentes.
    await loc('#sv-tab-groups').focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sv-tab-projects')
    assert.equal(await loc('#sv-tab-projects').getAttribute('aria-selected'), 'true')
    assert.equal(await loc('input[name=sv-pick]:checked').count(), 1)
    await click('input[name=sv-pick][value="repo-1"]')
    assert.match(await loc('[data-sv=projects-continue]').textContent(), /Continuar com 2 projetos/)
    await shot('cruzada', 410)
    // Voltar a Grupos descarta a seleção cruzada.
    await click('#sv-tab-groups')
    assert.equal(await loc('input[name=sv-project]:checked').count(), 0)
    assert.equal(await loc('[data-sv=projects-continue]').count(), 0)
    await click('#sv-tab-projects')
    for (const i of [0, 1]) await click('input[name=sv-pick][value="repo-' + i + '"]')
    // Na aba Projetos o principal é escolhido sozinho: sem chips nem lista para escolher.
    assert.equal(await loc('input[name=sv-primary]').count(), 0)
    assert.equal(await loc('.sv-setup select').count(), 0)
    await click('[data-sv=projects-continue]')
    await click('[data-st=finish]')
    await loc('.sv-setup h1').getByText('Tudo pronto para configurar').waitFor()
    assert.match(await loc('.sv-review').textContent(), /Equipe Legion\s*Orquestrador e 7 especialistas/)
    assert.match(await loc('.sv-review').textContent(), /Bot Legion Atlas\s*Claude/)
    // A rename after the choice: the team preview asks to read the projects again.
    repos[0].name = 'api-renomeada'
    await click('[data-sv=customize]')
    await click('[data-st=inventory]')
    await loc('[data-sv-status]').getByText('Projetos atualizados. Confira e continue.').waitFor()
    await loc('[data-st-role=developer]').waitFor()
    assert.equal(await loc('[data-st-role]').count(), 8)
    await shot('equipe-sugerida')
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('equipe-sugerida-claro')
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    assert.equal(await loc('.st-team input').count(), 0)
    assert.equal((await once(handlers, 'overview', {})).data.domains.length, 0)
    const second = await browser.newPage({ viewport: { width: 1100, height: 760 } })
    await configurePage(second)
    await second.goto('http://localhost/index.html')
    const other = selector => second.locator(selector)
    await other('[data-sv=bot-continue]').waitFor()
    // Sem equipe, o cabeçalho mostra só a marca: abas e ações voltam após o setup.
    for (const selector of ['#flowTab', '#teamTab', '#expanded', '#refresh', '#settingsTab'])
      assert.equal(await other(selector).isVisible(), false, selector)
    assert.ok(await other('.bar .brand').isVisible())
    await other('[data-sv=bot-continue]').click()
    await other('#sv-tab-projects').click()
    for (const i of [0, 1]) await other('input[name=sv-pick][value="repo-' + i + '"]').click()
    await other('[data-sv=projects-continue]').click()
    await other('[data-st-role=developer]').click()
    await other('.mp-card:has(input[value=":custom"])').click()
    await other('[data-mp-custom]').fill('edicao-de-outra-superficie')
    await shot('equipe-escuro-320', 320)
    await loc('[data-st-role=developer]').focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Developer')
    // Sem catálogo do Orca no teste, o seletor oferece os modelos conhecidos e "Outro modelo".
    await click('.mp-card:has(input[value=":custom"])')
    await fill('[data-mp-custom]', 'modelo-ficticio-03')
    await shot('editor-perfil', 480)
    // Voltar com edição pendente não descarta nada: a barra pede para salvar ou descartar.
    await click('[data-st=list]')
    await loc('[data-tl-unsaved]:visible').waitFor()
    assert.equal(await loc('[data-mp-custom]').inputValue(), 'modelo-ficticio-03')
    assert.equal(await loc('[data-st=finish]').isVisible(), false)
    await click('[data-st-tab=skills]')
    await fill('[data-st-search]', 'legion-developer')
    assert.equal(await loc('[data-st-option]:visible').count(), 1)
    await fill('[data-st-search]', '')
    await shot('editor-skills', 480)
    await click('[data-st-tab=mcp]')
    assert.equal(await loc('[data-st-search]').count(), 1)
    await click('[data-st-tab=model]')
    failNextDraftWrite = true
    await click('[data-st=save]')
    await loc('[data-st-error]:visible').waitFor()
    assert.equal(await loc('[data-mp-custom]').inputValue(), 'modelo-ficticio-03')
    await click('[data-st=save]')
    await loc('[data-st-role=developer].st-saved').waitFor()
    assert.equal(await loc('[data-st-view=profile]').isVisible(), false)
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.stRole), 'developer')
    await other('[data-st=save]').click()
    await other('[data-st-error]:visible').waitFor()
    assert.match(await other('[data-st-error]').innerText(), /outra sessão/)
    assert.equal(await other('[data-mp-custom]').inputValue(), 'edicao-de-outra-superficie')
    await second.close()
    assert.equal((await once(handlers, 'overview', {})).data.domains.length, 0)
    await click('[data-sv=back]')
    await click('[data-sv=projects-continue]')
    await loc('[data-st-role=developer].st-saved').waitFor()
    await click('[data-st-role=developer]')
    await click('[data-st=restore]')
    assert.ok(await loc('[data-st=save]').isVisible())
    await click('[data-st=cancel]')
    await click('[data-st-role=developer]')
    assert.equal(await loc('[data-mp-custom]').inputValue(), 'modelo-ficticio-03')
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('equipe-editor-claro-ampliado', 1100)
    await click('[data-st=list]')
    await click('[data-st=finish]')
    await loc('.sv-review').getByText(/personalizada/).waitFor()
    // Sem Fazer depois. Configurar tudo salva a equipe; se o vínculo do bot falha, o Resumo
    // volta com o motivo, e sair do setup leva a equipe salva ao Fluxo com o passo que falta.
    assert.equal(await loc('[data-sv=later]').count(), 0)
    failNextBind = true
    await click('[data-sv=run]')
    await loc('.sv-failure').getByText('Bot não vinculado').waitFor()
    assert.equal(await loc('[data-sv=later]').count(), 0)
    await loc('.sv-setup h1').getByText('Tudo pronto para configurar').waitFor()
    // A equipe já foi salva: só o orquestrador ainda pode mudar.
    await click('[data-sv=back]')
    await loc('.sv-steps [aria-current=step]').getByText('Orquestrador').waitFor()
    assert.equal(await loc('.sv-steps li').count(), 2)
    await click('[data-sv=back]')
    await loc('[data-setup-notice]').getByText('Falta 1 passo para usar a equipe').waitFor()
    for (const selector of ['#flowTab', '#teamTab', '#expanded', '#refresh', '#settingsTab'])
      assert.ok(await loc(selector).isVisible(), selector)
    const created = (await once(handlers, 'overview', {})).data.domains[0]
    const applied = (await once(handlers, 'domain', { domainId: created.id })).data
    assert.equal(applied.profiles.find(profile => profile.id === 'developer').modelo, 'modelo-ficticio-03')
    assert.equal(applied.targets[0].projectId, 'repo-0')
    assert.ok(!created.botId)
    assert.equal(persistedDrafts.length, 0)
    await click('#teamTab')
    // Isolated editor fixture: listing is read-only and each project needs an explicit grant.
    const accessPage = await browser.newPage()
    await configurePage(accessPage)
    await accessPage.route('http://localhost/editor.html', route =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="stylesheet" href="./profiles.css"><body></body>' }))
    await accessPage.goto('http://localhost/editor.html')
    await accessPage.evaluate(async domain => {
      const { mountProfiles } = await import('./profile-editor.mjs')
      domain.repos = ['api', 'web']
      const specialist = domain.profiles.find(profile => profile.id === 'developer')
      specialist.mcp = []
      domain.profiles.find(profile => profile.id === 'researcher').mcp = ['Researcher-only']
      delete specialist.mcpBindings
      const host = document.createElement('main')
      document.body.replaceChildren(host)
      window.stacks = []
      window.httpRequests = []
      window.httpSaves = []
      mountProfiles(host, { domain,
        loadBotIntegrations: () => new Promise(resolve => { window.releaseBotIntegrations = resolve }),
        roles: [{ chave: 'developer', skills: ['implement'] }],
        skills: ['implement','detox-skill','webapp-testing'].map(name => ({name, status:'available'})),
        skillTargets: domain.repos.map((alias, i) => ({alias, key:'project-' + String(i).repeat(64)})),
        onStack: async repo => {
          window.stacks.push(repo)
          return {tags: repo === 'web' ? ['web','vite'] : ['backend','go'], partial:false}
        },
        integrations: [{ source: 'orca', host: 'local', name: 'GitHub', id: 'github-fixture',
          transport: 'http', status: 'available', agentsOff: [] }],
        onListHttp: async request => {
          window.httpRequests.push(request)
          return { tools: [{ name: 'get_issue', description: 'Consultar issue' }, { name: 'list_issues' }] }
        },
        onSave: async value => {
          window.httpSaves.push(structuredClone(value))
          domain = { ...domain, ...value, revision: domain.revision + 1 }
          return domain
        },
      })
    }, applied)
    await accessPage.locator('[data-st-role=developer]').click()
    await accessPage.locator('[data-lp-tab=skills]').click()
    const stack = accessPage.locator('.lp-project-skills')
    await stack.getByText('backend · go').waitFor()
    await stack.getByRole('combobox').selectOption('web')
    await stack.getByText('web · vite').waitFor()
    const webSkill = stack.getByRole('checkbox', { name: 'webapp-testing · web', exact: true })
    assert.equal(await webSkill.isChecked(), false)
    assert.equal(await accessPage.evaluate(() => window.httpSaves.length), 0)
    await webSkill.check()
    await stack.getByRole('combobox').selectOption('api')
    await stack.getByText('backend · go').waitFor()
    assert.equal(await webSkill.count(), 0)
    assert.deepEqual(await accessPage.evaluate(() => window.stacks), ['api', 'web'])
    await accessPage.locator('[data-lp-tab=mcp]').click()
    const mcpSearch = accessPage.getByRole('searchbox', { name: 'Buscar MCP', exact: true })
    await mcpSearch.fill('GitHub')
    await accessPage.evaluate(() => window.releaseBotIntegrations([
      { name: 'GitHub', source: 'bot', access: 'delivered' },
      { name: 'Bot docs', source: 'agent', access: 'delivered' },
    ]))
    await accessPage.getByText('Conferindo também os MCPs do bot. Pode levar 30 segundos.').waitFor({ state: 'hidden' })
    assert.equal(await mcpSearch.inputValue(), 'GitHub')
    assert.equal(await accessPage.getByRole('checkbox', { name: /GitHub · Orca · http/ }).count(), 1)
    assert.equal(await accessPage.getByRole('checkbox', { name: /Bot docs/ }).count(), 0)
    await mcpSearch.fill('')
    assert.equal(await accessPage.getByRole('checkbox', { name: /Researcher-only/ }).isDisabled(), true)
    const botOnly = accessPage.getByRole('checkbox', { name: /Bot docs/ })
    assert.equal(await botOnly.isDisabled(), false)
    await botOnly.check()
    assert.equal(await botOnly.isChecked(), true)
    const suggestions = accessPage.locator('.lp-suggestions')
    await suggestions.getByText(/indício pelo nome/).first().waitFor()
    assert.equal(await accessPage.evaluate(() => window.httpRequests.length), 0)
    await suggestions.getByRole('button', { name: /Analisar ferramentas HTTP/ }).click()
    await suggestions.getByText('get_issue, list_issues').waitFor()
    assert.equal(await accessPage.getByRole('checkbox', { name: /GitHub · Orca · http/ }).isChecked(), false)
    assert.equal(await accessPage.evaluate(() => window.httpSaves.length), 0)
    await suggestions.getByRole('button', { name: 'Ver GitHub' }).click()
    assert.equal(await accessPage.getByRole('checkbox', { name: /GitHub · Orca · http/ }).isChecked(), false)
    await accessPage.getByRole('checkbox', { name: /GitHub · Orca · http/ }).check()
    await accessPage.getByRole('checkbox', { name: 'get_issue · Consultar issue', exact: true }).check()
    await accessPage.getByRole('combobox', { name: 'Projeto para GitHub', exact: true }).selectOption('web')
    assert.equal(await suggestions.getByText('get_issue, list_issues').count(), 0)
    assert.equal(await accessPage.getByRole('checkbox', { name: /get_issue/ }).count(), 0)
    await accessPage.getByRole('button', { name: 'Listar ferramentas de leitura de GitHub', exact: true }).click()
    await accessPage.getByRole('checkbox', { name: 'list_issues', exact: true }).check()
    await accessPage.getByRole('button', { name: 'Salvar rascunho', exact: true }).click()
    await accessPage.getByText('Rascunho salvo. A versão em uso foi preservada.', { exact: true }).waitFor()
    let accessSaved = await accessPage.evaluate(() => window.httpSaves.at(-1))
    assert.deepEqual(accessSaved.profiles.find(profile => profile.id === 'developer').mcp, [])
    assert.equal(accessSaved.profiles.find(profile => profile.id === 'developer').projectSkills, undefined)
    assert.deepEqual(accessSaved.draftProfiles.find(profile => profile.id === 'developer').projectSkills,
      [{ targetKey: 'project-' + '1'.repeat(64), skills: ['webapp-testing'] }])
    assert.deepEqual(accessSaved.draftProfiles.find(profile => profile.id === 'developer').mcpBindings[0].access,
      [{ repo: 'api', tools: ['get_issue'] }, { repo: 'web', tools: ['list_issues'] }])
    await accessPage.getByRole('checkbox', { name: 'list_issues', exact: true }).uncheck()
    await accessPage.getByRole('button', { name: 'Salvar rascunho', exact: true }).click()
    await accessPage.getByText('Rascunho salvo. A versão em uso foi preservada.', { exact: true }).waitFor()
    accessSaved = await accessPage.evaluate(() => window.httpSaves.at(-1))
    assert.deepEqual(accessSaved.draftProfiles.find(profile => profile.id === 'developer').mcpBindings[0].access,
      [{ repo: 'api', tools: ['get_issue'] }])
    assert.deepEqual(await accessPage.evaluate(() => window.httpRequests.map(item => item.repo)), ['api', 'web'])
    await accessPage.close()
    await click('[data-de-action=projects]')
    await click('[data-sv=bot-continue]')
    await loc('.sv-setup input[name=sv-project]').first().waitFor()
    await loc('#flow[data-state=ready]').waitFor()
    await shot('inicio')
    // O setup não oferece mais a configuração avançada: o cadastro por pasta é criado
    // direto no worker, com o mesmo parser do formulário, e aberto pela aba Equipe.
    await click('input[name=sv-project][value="group:grupo-0"]')
    await click('[data-sv=projects-continue]')
    await loc('[data-st-role=developer]').waitFor()
    assert.equal(await loc('[data-st=advanced]').count(), 0)
    const atlas = await page.evaluate(async id => {
      const { parseDomainFields } = await import('./domain-editor.mjs')
      const { parsed } = parseDomainFields({ name: 'Atlas', workspace: '~/Workspace/Atlas', repos: 'atlas-app\natlas-api', botId: id })
      const result = await window.invoke('createDomain', { ...parsed, requestId: crypto.randomUUID() })
      if (!result.ok) throw new Error(result.error)
      return result.data.id
    }, bot.id)
    await click('[data-sv=back]')
    await click('#teamTab')
    await click('#refresh')
    // A aba Equipe abre na mesma lista de equipes do Fluxo; o cartão abre a configuração.
    await loc(`#team [data-de-team="${atlas}"]`).waitFor()
    assert.equal(await loc('#team .lg-team-gear').count(), 0)
    await shot('equipe-lista', 380)
    await click(`#team [data-de-team="${atlas}"]`)
    await loc('.legion-profiles').waitFor()
    await loc('#team [data-de-action=teams]').getByText('Atlas').waitFor()
    await shot('equipe')
    // A edição mostra a mesma equipe da montagem, e a exclusão fica no cabeçalho.
    assert.equal(await loc('.lp-team [data-st-role]').count(), 8)
    assert.equal(await loc('.lp-team .st-diagram').count(), 0)
    assert.ok((await loc('.lp-team .tl-rail').boundingBox()).height > 300, 'o trilho liga a equipe')
    // No painel estreito o perfil ocupa a tela, e voltar devolve o foco à linha dele.
    await click('.lp-team [data-st-role=planner]')
    assert.equal(await loc('.lp-team .lp-list').isVisible(), false)
    await click('.lp-back')
    await loc('.lp-team [data-st-role=planner]').waitFor()
    assert.equal(await page.evaluate(() => document.activeElement.dataset.stRole), 'planner')
    // Marcar o MCP não o conecta: o teste do orquestrador mostra o que o Orca entrega ao bot.
    await click('.lp-team [data-st-role=orchestrator]')
    await click('[data-lp-tab=mcp]')
    await loc('.lp-fields').getByText('mas não os conecta ao bot').waitFor()
    await loc('.lp-fields').getByRole('checkbox', { name: /GitHub · Orca · http · github-fixture/ }).check()
    await loc('.lp-editor').getByRole('button', { name: 'Salvar perfil', exact: true }).click()
    await loc('.lp-editor').getByText('Perfil salvo.', { exact: true }).waitFor()
    await loc('.lp-fields').getByRole('button', { name: 'Abrir Integrações' }).click()
    await loc('.lp-integrations').getByRole('button', { name: 'Testar GitHub' }).click()
    await loc('.lp-probe').getByText('O Orca não entrega GitHub a este bot').waitFor()
    await shot('integracoes')
    await click('[data-de-action=remove]')
    assert.ok(await loc('dialog [data-de-action=delete-team]').isDisabled())
    await click('dialog [data-de-action=close]')
    const originalHome = process.env.HOME
    try {
      process.env.HOME = tmp
      await click('[data-de-tab=activation]')
      await loc('[data-de-action=activate]').waitFor()
      // Antes de ativar, o cartão diz que os cartões no chat ainda não estão ligados e oferece o botão.
      await loc('.de-cards[data-state=off]').getByText('A ativação liga os cartões sozinha.').waitFor()
      await shot('ativar', 320)
      await click('[data-de-action=connect-cards]')
      await loc('.de-cards[data-state=on]').waitFor()
      assert.deepEqual(botOwnTools.map(row => row.name), ['legion'])
      // O bot perde a ferramenta por fora: a ativação a seguir precisa ligar de novo, sozinha.
      botOwnTools.length = 0
      assert.ok((await loc('.de-orbit > svg').boundingBox()).height > 100)
      await click('[data-de-action=activate]')
      await loc('.de-activation h2').filter({ hasText: 'Ativação pendente' }).waitFor()
      await shot('pendente')
      occupied = false
      await click('[data-de-action=activate]')
      await loc('.de-phase').filter({ hasText: '5 arquivos conferidos' }).waitFor({ timeout: 20000 })
      await shot('ativado', 320)
      // Ativar o orquestrador liga os cartões no chat no mesmo passo, sem comando nem outro clique.
      await loc('.de-cards[data-state=on]').getByText('Ligados a este bot.').waitFor()
      assert.deepEqual(botOwnTools.map(row => row.name), ['legion'])
      assert.match(botOwnTools[0].detail, new RegExp('^node .*/\\.orca/legion/coordinator\\.mjs --stdio --bot ' + bot.id + '$'))
      assert.equal(await loc('[data-de-action=connect-cards]').count(), 0)
      await shot('cartoes', 320)
      await writeFile(join(base, 'atlas', 'SOUL.md'), 'Edição manual')
      await click('.de-details:has([data-de-action=activation-preview]) > summary')
      await click('[data-de-action=activation-preview]')
      await loc('.de-activation h2').filter({ hasText: 'O bot já está em uso' }).waitFor()
      await shot('conflito')
      assert.equal(await loc('[data-de-action=activate]').count(), 0)
    } finally {
      process.env.HOME = originalHome
    }
    await click('[data-de-tab=routes]')
    await loc('.route-graph').first().waitFor()
    await shot('rotas', 1100)
    await click('#settingsTab')
    await loc('#parallel').waitFor()
    assert.equal(await loc('#settingsTab').getAttribute('aria-label'), 'Configuração')
    assert.equal(await loc('#parallel').inputValue(), '3')
    for (const n of [0, 11, 1.5, 1, 3, 4, 10, 3]) {
      await fill('#parallel', String(n))
      const valid = Number.isInteger(n) && n >= 1 && n <= 10
      assert.equal(await loc('#parallel').evaluate(input => input.checkValidity()), valid)
      assert.equal(await loc('#impact').isVisible(), valid && n > 3)
      assert.equal(await loc('#slots g').count(), valid ? n : 0)
      if (n === 4) await shot('limite-4', 320)
      if (n === 10) {
        assert.match(await loc('#effective').textContent(), /3 em paralelo · limite do computador/)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        assert.equal(await loc('.bar nav').evaluate(nav => getComputedStyle(nav, '::before').transitionDuration), '0s')
        assert.equal(await loc('#slots g').first().evaluate(g => getComputedStyle(g).animationName), 'none')
        await shot('limite-10', 720)
      }
    }
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('capacidade-claro', 360)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await click('details:has(> #landing) > summary')
    await loc('#landing [name=landing]').selectOption('decisions')
    await click('#saveSettings')
    await loc('#domainSettingsRoot .lg-feedback').getByText('Salvo · preferências', { exact: true }).waitFor()
    await loc('#landing [name=landing]').selectOption('last')
    await click('#more')
    await click('details:has(> #hostPolicy) > summary')
    await fill('[name=hostLimit]', '16')
    await page.evaluate(() => {
      const original = orca.plugin.request
      window.writes = []
      orca.plugin.request = async (name, input) => {
        const result = await original(name, input)
        if (['hostLimit', 'saveDomain'].includes(name)) {
          window.writes.push([name, input.requestId])
          if (name === 'saveDomain' && window.writes.length === 2) throw new Error('unknown')
        }
        return result
      }
    })
    await click('#saveSettings')
    await loc('#domainSettingsRoot .lg-feedback').getByText(/Salvo · preferências, computador.*Sem confirmação de equipe/).waitFor()
    await click('#saveSettings')
    await loc('#domainSettingsRoot .lg-feedback').getByText(/equipe · revisão/).waitFor()
    const writes = await page.evaluate(() => window.writes)
    assert.deepEqual(writes.map(w => w[0]), ['hostLimit', 'saveDomain', 'saveDomain'])
    assert.equal(writes[1][1], writes[2][1])
    const reopened = await loc('#deliveries').getAttribute('data-domain')
    await page.reload()
    // Sem chat de bot em foco, o Fluxo abre na tela de espera; a equipe fica a um toque.
    await loc('.nb-screen h1').getByText('Nenhum bot selecionado').waitFor()
    await shot('sem-bot', 380)
    await click(`.nb-team[data-domain="${reopened}"]`)
    await loc(`#deliveries[data-domain="${reopened}"]`).waitFor()
    await click('#settingsTab')
    await loc('#parallel').waitFor()
    assert.equal(await loc('#parallel').inputValue(), '4')
    assert.equal(await loc('[name=hostLimit]').inputValue(), '16')
    await click('#less')
    await click('#saveSettings')
    await loc('#domainSettingsRoot .lg-feedback').getByText(/equipe · revisão/).waitFor()
    await click('#panelPrefs summary')
    await loc('#interval').selectOption('60')
    await shot('configuracao')
    // A edição manual e as revisões salvas acima exigem nova ativação da equipe de teste.
    await click('#teamTab')
    await click(`#team [data-de-team="${atlas}"]`)
    await click('[data-de-tab=activation]')
    await loc('[name=de-takeover-confirm]').check()
    await click('[data-de-action=takeover]')
    await loc('.de-phase').filter({ hasText: '5 arquivos conferidos' }).waitFor({ timeout: 20000 })
    await click('#flowTab')
    // Sem entregas, o convite do chat ocupa o lugar dos contadores: uma linha e um botão.
    await loc('#lg-ready-title').getByText('O que vamos fazer?', { exact: true }).waitFor()
    assert.equal(await loc('.lg-totals').count(), 0)
    assert.equal(await loc('#lg-create').count(), 0)
    assert.deepEqual((await loc('.lg-ready button').allTextContents()).map(text => text.trim()), ['Abrir chat'])
    await click('#refresh')
    await loc('#flow[data-activation=ok] .lg-ready').waitFor({ timeout: 15000 })
    assert.equal(await loc('.lg-ready .flow-plane').evaluate(el => getComputedStyle(el).animationName), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await loc('.lg-ready .flow-plane').evaluate(el => getComputedStyle(el).animationName), 'flow-float')
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getTiming().iterations)).map(a => a.finished.catch(() => {}))))
    await shot('06-equipe-pronta-736', 736)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await shot('06-equipe-pronta', 320)
    await shot('06-equipe-pronta-410', 410)
    await shot('06-equipe-pronta-ampliada', 1000)
    // Uma falha ao abrir a aba Ativação não transforma a equipe ativa em pendente.
    await click('#teamTab')
    await click(`#team [data-de-team="${atlas}"]`)
    failNextPreview = true
    await click('[data-de-tab=activation]')
    await loc('#team .de-warning').first().waitFor()
    assert.equal(failNextPreview, false)
    await click('#flowTab')
    await loc('#flow[data-activation=ok] .lg-ready').waitFor()
    assert.equal(await loc('[data-setup-resume]:visible').count(), 0)
    // Enquanto o shell confere a ativação, o cartão espera; com ativação pendente, só o aviso vale.
    const activation = state => page.evaluate(value => { document.getElementById('flow').dataset.activation = value }, state)
    const before = await loc('#flow').getAttribute('data-activation')
    await activation('checking')
    assert.ok(await loc('.lg-ready').isHidden())
    assert.ok(await loc('.lg-ready-wait').isVisible())
    await activation('pending')
    assert.ok(await loc('.lg-ready-wait').isHidden())
    assert.ok(await loc('.lg-ready-later').isVisible())
    await activation(before)
    assert.ok(await loc('.lg-ready').isVisible())
    // O formulário abre mesmo se o Home já está em foco. Abrir o chat é outra ação.
    await click('.lg-heading [data-act=create]')
    await loc('#lg-create [name=title]').waitFor()
    await click('[data-act=back]')
    await click('.lg-ready [data-act=ask]')
    // Enquanto o Orca cria a conversa, o botão mostra que está abrindo.
    await loc('.lg-ready button:disabled').getByText('Abrindo…').waitFor()
    await loc('.lg-ready [data-act=ask]:enabled').getByText('Abrir chat').waitFor()
    assert.deepEqual([newChats.length, openedChats.length], [1, 0])
    // Outro clique foca a conversa vazia existente, sem deixar o painel esperando.
    await click('.lg-ready [data-act=ask]')
    await loc('.lg-ready [data-act=ask]:enabled').waitFor()
    assert.deepEqual([newChats.length, openedChats], [1, [newChats[0]]])
    // A pessoa fechou a aba no Orca sem escrever. O próximo clique não reabre a aba fechada.
    const closedChat = newChats.pop()
    await once(handlers, 'radarRefresh', { domainId: atlas })
    await click('#refresh')
    await loc('#flow[data-activation=ok] .lg-ready').waitFor()
    await loc('#lg-ready-title').getByText('O que vamos fazer?', { exact: true }).waitFor()
    assert.deepEqual(await loc('.lg-ready button').allTextContents(), ['Abrir chat'])
    await shot('06-fechou-sem-enviar', 510)
    await click('.lg-ready [data-act=ask]')
    await loc('.lg-ready [data-act=ask]:enabled').waitFor()
    assert.equal(newChats.length, 1)
    assert.notEqual(newChats[0], closedChat)
    assert.deepEqual(openedChats, [closedChat])
    // O radar pode estar indisponível mesmo quando o worker consegue ler o SQLite.
    const radarFrame = (entries, health) => {
      simulatedRadar = entries
      return page.evaluate(([domainId, entries, health]) =>
      window.dispatchEvent(new CustomEvent('plugin-radar', { detail: { domainId, entries, health } })), [atlas, entries, health])
    }
    await radarFrame([], { ok: false, at: Date.now() - 20000 })
    await loc('[data-flow-synced=offline] button').waitFor()
    assert.equal(await loc('[data-flow-stale] .flow-plane').evaluate(el => getComputedStyle(el).animationName), 'none')
    await shot('06-reconectar', 320)
    await click('[data-flow-synced=offline] button')
    await loc('[data-flow-synced=synced]').waitFor()
    assert.equal(await loc('[data-flow-stale]').count(), 0)
    // Radar: um pedido escrito numa conversa aberta à mão aparece sem passar pelo Abrir chat.
    await radarFrame([{ chatId: 'conversa-manual', state: 'reading', text: 'preciso atualizar as libs do projeto api', at: Date.now() }])
    await loc('#lg-ready-title').getByText('Legion Atlas está lendo seu pedido', { exact: true }).waitFor()
    await loc('.lg-ready q').getByText('preciso atualizar as libs do projeto api').waitFor()
    assert.deepEqual((await loc('.lg-ready button').allTextContents()).map(text => text.trim()), ['Ver conversa'])
    await shot('06-radar-lendo', 410)
    // Respondeu sem registrar: a pessoa cria a entrega com o texto que já escreveu.
    await radarFrame([{ chatId: 'conversa-manual', state: 'answered', text: 'preciso atualizar as libs do projeto api', at: Date.now(), originHome: true }])
    await loc('#lg-ready-title').getByText('Legion Atlas respondeu sem abrir uma entrega', { exact: true }).waitFor()
    await shot('06-radar-respondeu', 410)
    await click('[data-act=radar-create]')
    assert.equal(await loc('#lg-create [name=title]').inputValue(), 'preciso atualizar as libs do projeto api')
    await click('[data-act=back]')
    await loc('#lg-ready-title').getByText('Legion Atlas respondeu sem abrir uma entrega', { exact: true }).waitFor()
    assert.equal(simulatedRadar.length, 1)
    // Equipe de outro painel ou conversa dispensada não deixam nada na tela.
    await radarFrame([{ chatId: 'outra', state: 'answered', text: 'um pedido qualquer para dispensar', at: Date.now() }])
    await click('[data-act=radar-dismiss]')
    await loc('#lg-ready-title').getByText('O que vamos fazer?', { exact: true }).waitFor()
    simulatedRadar = undefined
    // O formulário continua disponível para quem prefere preencher campos.
    await click('.lg-heading [data-act=create]')
    await fill('#lg-create [name=title]', 'Resuma o README e a estrutura do projeto')
    await click('#lg-create .lg-stage:has([value=consulta])')
    await loc('#lg-preview [data-act=start]:enabled').waitFor()
    await loc('#lg-preview .lg-mini-waves b').first().waitFor()
    await shot('06-consulta-de-teste', 320)
    await fill('#lg-create [name=title]', '')
    await loc('#lg-preview .lg-preview-hint').waitFor()
    assert.equal(await loc('#lg-preview [data-act=start]').count(), 0)
    await click('[data-act=back]')
    await loc('#lg-ready-title').waitFor()
    // O Fluxo não tem voltar: sem bot em foco ele volta à tela de espera, e um cartão abre a equipe de novo.
    assert.equal(await page.locator('#domainBack').count(), 0)
    const openTeam = await loc('#deliveries').getAttribute('data-domain')
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('plugin-focus', { detail: { domainId: null, bot: null, at: Date.now() } })))
    await loc('.nb-team').first().waitFor()
    await page.waitForTimeout(700)
    await shot('equipes', 380)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('equipes-claro', 380)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await shot('equipes-ampliado', 1100)
    await click(`[data-domain="${openTeam}"]`)
    await loc('#lg-ready-title').waitFor()

    // Pausar, avisar e cancelar ficam no menu; as abas ficam à vista em todas as vistas, inclusive no Painel.
    const menu = async act => {
      if (!await loc('.ds-menu').evaluate(el => el.open)) await click('.ds-menu > summary')
      await click(`.ds-menu [data-act=${act}]`)
    }
    const openView = value => click(`.lg-detail-tabs [data-act=view][data-value=${value}]`)
    // Model the records handed to the panel by the coordinator in the local SQLite fixture.
    const store = new Store(folder)
    const domain = store.domain(await loc('#deliveries').getAttribute('data-domain'))
    const notifyFlow = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('plugin-changed')))
    const chatTitle = 'Consultar a documentação do laboratório'
    const gap = 'Qual arquivo <README> devo consultar?'
    const chat = createExecution(store, {
      domainId: domain.id, domainRevision: domain.revision, requestId: randomUUID(), source: 'chat', chatId,
      intake: { kind: 'consulta', gaps: [gap], item: { number: 51, uid: 'fixture-interface-chat' } },
      demand: { stage: 'consulta', title: chatTitle, repos: [domain.repos[0]] },
    })
    await notifyFlow()
    const chatRow = loc('[data-act=open]').filter({ hasText: chatTitle })
    // A entrada pelo chat deve abrir diretamente o monitor, sem clique na fila.
    await loc('.lg-title').getByText(chatTitle).waitFor()
    await loc('[data-intake-kind]').getByText('Consulta pelo chat').waitFor()
    await loc('[data-key=intake-gaps] li').getByText(gap, { exact: true }).waitFor()
    await shot('06-triagem-chat', 410)
    // A pergunta de escopo feita no chat aparece como pendência até a pessoa responder.
    const scopeQuestion = 'Devo ler só o README ou também a pasta docs?'
    inJob(store, domain.id, chat.id, row => {
      row.intake.gaps = []
      row.runId = 'demo-consulta'
      row.state = 'decision'
      row.gate = 'clarify'
      row.clarification = scopeQuestion
    })
    await notifyFlow()
    await loc('[data-key=intake-gaps] li').getByText(scopeQuestion, { exact: true }).waitFor()
    await shot('06-pergunta-detalhe', 410)
    await click('[data-act=back]')
    await loc('#lg-group-attention .lg-card').filter({ hasText: chatTitle }).getByText(scopeQuestion).waitFor()
    await shot('06-pergunta-fila', 410)
    await click('[data-act=row-chat]')
    await loc('.lg-flow:not([aria-busy])').waitFor()
    assert.equal(openedChats.at(-1), chatId)
    // A foi registrada no frame em que B continuou em leitura. A prioridade
    // é a conversa exibida antes do frame, não a que sobrou depois.
    await page.evaluate(([domainId, chatId, jobId]) => {
      const reading = { chatId, state: 'reading', at: Date.now(), text: 'Conferir o projeto' }
      const other = { ...reading, chatId: 'outro-chat' }
      const dispatch = entries => window.dispatchEvent(new CustomEvent('plugin-radar', { detail: { domainId, entries } }))
      dispatch([reading, other])
      dispatch([{ ...reading, state: 'registered', jobId }, other])
    }, [domain.id, chatId, chat.id])
    await loc('.lg-title').getByText(chatTitle).waitFor()
    const activeChat = inJob(store, domain.id, chat.id, row => {
      delete row.gate
      delete row.clarification
      row.state = 'running'
    })
    const done = leadReport(store, domain.id, chat.id, {
      stepId: activeChat.nodes.find(step => step.profileId === 'orchestrator').id,
      requestId: randomUUID(),
      version: activeChat.version,
      outcome: 'passed',
      summary: 'O arquivo README apresenta o projeto de laboratório.',
    })
    await notifyFlow()
    await loc('.lg-title [data-status=done]').waitFor()
    await loc(`.lg-title[data-version="${done.version}"]`).waitFor()
    await page.getByText('O arquivo README apresenta o projeto de laboratório.').waitFor()
    assert.equal(await loc('[data-key=intake-gaps]').count(), 0)
    await click('[data-act=back]')
    await click('[data-act=filter][data-value=closed]')
    await chatRow.waitFor()
    assert.equal(await chatRow.count(), 1)
    // Uma conclusão externa também chega ao histórico sem sair desta aba.
    const quick = createExecution(store, {
      domainId: domain.id, domainRevision: domain.revision, source: 'chat', chatId, requestId: randomUUID(),
      intake: { kind: 'consulta', gaps: [], item: { number: 53, uid: 'history-chat' } },
      demand: { stage: 'consulta', title: 'Confirmar versão local', repos: [domain.repos[0]] },
    })
    const started = inJob(store, domain.id, quick.id, row => {
      row.runId = 'demo-history'
      row.state = 'running'
    })
    leadReport(store, domain.id, quick.id, {
      stepId: 'responder', requestId: randomUUID(), version: started.version,
      outcome: 'passed', summary: 'Versão local confirmada.',
    })
    await notifyFlow()
    await loc('[data-act=open]').filter({ hasText: 'Confirmar versão local' }).waitFor()
    await loc('.dl-title').getByText('Histórico', { exact: true }).waitFor()
    await radarFrame([{ chatId, jobId: quick.id, state: 'registered', at: Date.now() }])
    await loc('.dl-title').getByText('Histórico', { exact: true }).waitFor()
    // Histórico: período e resultado se combinam; o dia agrupa as linhas.
    await loc('[data-act=period][data-value=week][aria-pressed=true]').waitFor()
    await loc('.lg-group h2').getByText('Hoje').waitFor()
    await shot('06-historico-chat', 1100)
    await click('[data-act=result][data-value=cancelled]')
    await loc('.lg-empty').getByText('Nenhuma entrega encerrada neste período').waitFor()
    assert.equal(await chatRow.count(), 0)
    await click('[data-act=result][data-value=done]')
    await chatRow.waitFor()
    await click('[data-act=period][data-value=day]')
    await chatRow.waitFor()
    await page.setViewportSize({ width: 410, height: 760 })
    await fill('#lg-query', 'documentação')
    assert.equal(await chatRow.count(), 1)
    await fill('#lg-query', 'busca anterior')
    await loc('.lg-empty').getByText('Nenhum resultado').waitFor()
    await shot('06-historico-filtros', 320)
    await click('[data-act=filter][data-value=all]')
    // De volta a Agora: o convite continua no topo, e as concluídas de hoje fecham a lista.
    await loc('#lg-ready-title').getByText('O que vamos fazer?', { exact: true }).waitFor()
    await loc('#lg-group-done .lg-card').filter({ hasText: chatTitle }).getByText('Respondida no chat').waitFor()
    assert.equal(await loc('.lg-empty').count(), 0)
    assert.equal(await loc('#lg-query').count(), 0)
    await click('.lg-heading [data-act=create]')
    await fill('#lg-create [name=title]', 'Sincronização offline dos convites')
    await loc('#lg-create .lg-stage').filter({ hasText: 'Entrega' }).click()
    await click('#lg-create summary >> nth=0')
    await fill('[name=criteria]', 'Não duplicar convites após reconexão.')
    await loc('#lg-create [name=local]').check()
    await loc('#lg-preview [data-act=start]:enabled').waitFor()
    assert.match(await loc('#lg-preview').innerText(), /implementação espera a sua aprovação/)
    await shot('simulacao')
    refuseNextSend = true
    await click('[data-act=start]')
    await loc('.lg-title').waitFor()
    // Com o envio recusado, a mesma entrega oferece o início de novo.
    await loc('#platformFeedback').getByText(/O Orca recusou o aviso/).waitFor()
    assert.equal(sentNotices.length, 0)
    await shot('inicio-recusado', 410)
    await click('.lg-actions [data-act=begin]')
    await loc('#platformFeedback').getByText(/O Orca aceitou o aviso\. Aguarde a resposta do Legion\./).waitFor()
    await menu('wake')
    await click('#lg-confirm [type=submit]')
    await loc('#platformFeedback').getByText('O Orca aceitou o aviso. Aguarde a resposta do Legion.', { exact: true }).waitFor()
    assert.equal(sentNotices.length, 2)
    assert.match(sentNotices[0], /^Início solicitado pelo painel Legion\..*\n[^]* begin\n/)
    assert.match(sentNotices[1], /^Reaviso do painel Legion\./)
    const [job] = store.jobs(domain.id)
    const live = inJob(store, domain.id, job.id, row => {
      row.start = {id:randomUUID()}
      row.runId = 'demo'
      row.state = 'running'
      row.chatId = chatId
      row.item = { number: 52, uid: 'fixture-interface-plan' }
    })
    leadReport(store, domain.id, job.id, {
      stepId: 'plano',
      requestId: randomUUID(),
      version: live.version,
      outcome: 'passed',
      summary: 'Persistir a fila localmente, usar uma chave por convite e validar a reconexão.',
      documents: { spec: '# Convites', plan: '# Plano\n\nPersistir a fila localmente, usar uma chave por convite e validar a reconexão.' },
    })
    await click('#refresh')
    await loc('.lg-decision').waitFor()
    await shot('fluxo')
    const reviewer = loc('.ds-node[data-value=reviewer]')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await reviewer.focus()
    await page.keyboard.press('Enter')
    const extra = loc('.lg-extra')
    await extra.locator('.lg-role-title').waitFor()
    assert.equal(await extra.locator('.lg-box .lg-box').count(), 0)
    assert.equal(await extra.locator('dt').count(), 3)
    const sliding = el => el.getAnimations().some(a => a.transitionProperty === 'grid-template-rows')
    assert.ok(await extra.evaluate(sliding))
    await extra.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await shot('revisor', 575)
    await shot('revisor-estreito', 320)
    await page.keyboard.press('Enter')
    assert.ok(await extra.evaluate(sliding))
    await extra.locator('h3').first().waitFor({ state: 'detached' })
    assert.ok(await reviewer.evaluate(el => el === document.activeElement))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({width:410,height:760})
    const role = loc('.ds-node[data-value=developer]')
    // Só quem participa da entrega aparece em volta do elmo.
    assert.equal(await loc('.ds-node[data-value=researcher]').count(), 0)
    assert.equal(await loc('.ds-stage').getAttribute('data-tone'), 'you')
    await role.focus()
    await page.keyboard.press('Enter')
    await loc('[data-key=extra] h3').first().waitFor()
    await page.evaluate(() => {
      window.role = document.activeElement
      window.scrollTo(0, 200)
      window.topBefore = window.scrollY
    })
    const changed = inJob(store, domain.id, job.id, row => { row.messages.push({ state: 'sent', note: 'Teste' }) })
    await page.evaluate(id => {
      for (let sequence = 1; sequence <= 4; sequence++)
        window.dispatchEvent(new CustomEvent('plugin-changed', {detail:{from:sequence-1,sequence,domains:[id]}}))
    }, domain.id)
    await loc(`.lg-title[data-version="${changed.version}"]`).waitFor()
    assert.ok(await page.evaluate(() => window.role === document.activeElement &&
      window.role.isConnected && window.scrollY === window.topBefore))
    await page.keyboard.press('Space')
    assert.equal(await loc('[data-key=extra] h3').count(), 0)
    assert.equal(await loc('[data-value=history]').count(), 0)
    // No Painel a barra de abas continua lá, com o Painel marcado, e não há atalho extra no rodapé.
    assert.equal(await loc('.lg-detail-tabs [data-value=monitor][aria-pressed=true]').count(), 1)
    assert.equal(await loc('.ds-footer').count(), 0)
    await openView('activity')
    await loc('[data-act=view][data-value=activity][aria-pressed=true]').waitFor()
    await page.emulateMedia({ reducedMotion:'no-preference' })
    await loc('.lg-performance summary').first().click()
    const events = loc('.lg-event')
    const oldCount = await events.count()
    assert.equal(await events.first().evaluate(el => el.getAnimations().length), 0)
    await events.first().evaluate(el => { window.oldEvent = el })
    const withEvent = inJob(store, domain.id, job.id, row => {
      row.events.push({ seq: row.events.length + 1, kind: 'decision', at: Date.now(), message: 'Conferir a decisão de teste.' })
    })
    await click('#refresh')
    await loc(`.lg-title[data-version="${withEvent.version}"]`).waitFor()
    assert.equal(await events.count(), oldCount + 1)
    assert.ok(await events.first().evaluate(el => el.getAnimations().length > 0))
    assert.ok(await events.nth(1).evaluate(el => el === window.oldEvent && !el.getAnimations().length))
    assert.ok(await loc('.lg-performance').first().evaluate(el => el.open))
    await page.emulateMedia({ reducedMotion:'reduce' })
    await openView('monitor')
    const task = loc('.lg-task').first()
    const toggle = loc('.lg-stages-toggle')
    const rows = loc('.lg-row')
    const shownRows = () => rows.evaluateAll(all => all.filter(el => !el.inert && el.getBoundingClientRect().height > 20).length)
    const settle = () => loc('.lg-stages').evaluate(el => Promise.all(el.getAnimations({ subtree: true })
      .filter(a => a instanceof CSSTransition).map(a => a.finished)))
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await shownRows(), 1)
    assert.equal(await loc('.lg-row:not([inert]) .lg-task').getAttribute('data-state'), 'decision')
    assert.ok(await rows.count() > 1)
    await shot('etapas-compactas', 575)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await toggle.focus()
    await page.keyboard.press('Enter')
    assert.ok(await loc('.lg-row').first().evaluate(el => el.getAnimations().some(a => a.transitionProperty === 'grid-template-rows')))
    await page.waitForTimeout(110)
    if (output) await page.screenshot({ path: join(output, 'etapas-abrindo.png'), fullPage: true })
    await settle()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await shownRows(), await rows.count())
    assert.ok(await toggle.evaluate(el => el === document.activeElement))
    await shot('etapas-expandidas', 575)
    await shot('etapas-expandidas-estreito', 320)
    await page.keyboard.press('Enter')
    await settle()
    assert.equal(await shownRows(), 1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.click()
    assert.equal(await shownRows(), await rows.count())
    await task.click()
    assert.equal(await task.getAttribute('aria-pressed'), 'true')
    await task.click()
    assert.equal(await task.getAttribute('aria-pressed'), 'false')
    // As medidas ficam no Resumo.
    await openView('summary')
    await click('[data-value=sessions]')
    await loc('[data-key=extra]').getByText('Os tokens aparecem quando a sessão grava o próprio registro. O Legion lê os do Claude Code e do Codex.').waitFor()
    await click('[data-value=sessions]')
    await openView('evidence')
    await loc('.lg-proof-empty').waitFor()
    await shot('evidencias-vazio', 575)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const addEvidence = async (label, reference) => {
      const next = inJob(store, domain.id, job.id, row => {
        row.artifacts.push({ label, reference, at: Date.now(), revision: '', stepId: 'plano', attempt: row.nodes.find(n => n.id === 'plano').attempts[0].id })
      })
      await click('#refresh')
      await loc(`.lg-title[data-version="${next.version}"]`).waitFor()
    }
    await addEvidence('Plano de validação', '<img src=x> Conteúdo de teste')
    const latestProof = loc('.lg-proof').first()
    assert.ok(await latestProof.evaluate(el => el.getAnimations().length === 1))
    assert.equal(await latestProof.locator('img').count(), 0)
    await latestProof.evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished))
      window.firstProof = el
    })
    await addEvidence('Critérios de aceite', 'Verificar a operação sem conexão.')
    assert.ok(await latestProof.evaluate(el => el.getAnimations().length === 1))
    assert.ok(await loc('.lg-proof').nth(1).evaluate(el => el === window.firstProof && !el.getAnimations().length))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await addEvidence('Checklist', 'docs/validacao.md')
    assert.equal(await latestProof.evaluate(el => el.getAnimations().length), 0)
    await shot('evidencias', 320)
    await page.setViewportSize({width:410,height:760})
    await openView('summary')
    await loc('.lg-info summary').click()
    await loc('.lg-info[open]').waitFor()
    await click('.lg-scope summary')
    await click('.lg-step[data-value=plano]')
    const detail = loc('.lg-summary-row .lg-detail-step')
    await detail.waitFor()
    assert.equal(await detail.locator('h3, .lg-box').count(), 0)
    assert.equal(await detail.locator('.lg-attempts').count(), 1)
    await click('.lg-attempts summary')
    assert.doesNotMatch(await detail.innerText(), /Entrada —/)
    await shot('resumo', 575)
    await shot('resumo-estreito', 320)
    await click('.lg-step[data-value=plano]')
    assert.equal(await detail.count(), 0)
    await page.setViewportSize({width:410,height:760})
    await openView('monitor')
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('fluxo-claro', 320)
    await click('#expanded')
    await shot('fluxo-ampliado', 1100)
    await click('#expanded')
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.setViewportSize({width:410,height:760})
    // A legacy observation can have usage without a provider total and a decision without a plan.
    const legacy = inJob(store, domain.id, job.id, row => {
      delete row.decisions[0].plan
      for (const profileId of ['developer', 'qa-engineer']) {
        const step = row.nodes.find(n => n.profileId === profileId)
        step.state = 'running'
        step.attempts.push({id: randomUUID(), profileId, start: Date.now(), state:'running',
          provider: 'codex', metrics: {inputTokens: 0, outputTokens: 9}})
      }
    })
    await click('#refresh')
    await loc(`.lg-title[data-version="${legacy.version}"]`).waitFor()
    await openView('summary')
    assert.match(await loc('.lg-readings [data-value=tokens]').innerText(), /Entrada\s*0\s+Saída\s*18/)
    await openView('monitor')
    assert.equal(await loc('.ds-beam').count(), 2)
    assert.equal(await loc('.ds-beam').first().evaluate(el => getComputedStyle(el).animationName), 'none')
    await page.emulateMedia({reducedMotion: 'no-preference'})
    assert.equal(await loc('.ds-beam').first().evaluate(el => getComputedStyle(el).animationName), 'ds-flow')
    await role.click()
    assert.match(await loc('[data-key=extra]').innerText(), /Entrada 0 · Saída 9 · Cache — · Total —/)
    const executing = loc('.lg-task[data-state=running]').first()
    assert.equal(await loc('.lg-task[data-state=running]').count(), 2)
    await executing.evaluate(el => {
      window.linkMotion = document.querySelector('.ds-beam').getAnimations()[0]
      window.stageMotion = el.getAnimations({ subtree: true }).find(a => a.animationName === 'lg-orbit')
    })
    assert.ok(await executing.evaluate(el => !!window.stageMotion))
    assert.equal(await loc('.ds-part[data-state=running]').count(), 2)
    await shot('paralelo', 410)
    await role.click()
    assert.ok(await executing.evaluate(el => el.getAnimations({ subtree: true }).includes(window.stageMotion)))
    assert.ok(await page.evaluate(() => window.linkMotion && document.querySelector('.ds-beam').getAnimations().includes(window.linkMotion)))
    await openView('graph')
    const graphRoot = loc('[data-execution-graph]')
    await graphRoot.locator('[data-graph-node="implementar"]').waitFor()
    assert.equal(await graphRoot.locator('[data-edge=live]').count(), 2)
    await graphRoot.locator('[data-graph-zoom=in]').click()
    const savedZoom = await graphRoot.locator('output').textContent()
    await graphRoot.locator('[data-graph-node="implementar"]').click()
    const graphTop = await graphRoot.locator('.eg-viewport').evaluate(el => el.scrollTop)
    const transition = inJob(store, domain.id, job.id, row => { row.nodes.find(n => n.id === 'implementar').state = 'done' })
    await click('#refresh')
    await loc(`.lg-title[data-version="${transition.version}"]`).waitFor()
    assert.equal(await graphRoot.locator('output').textContent(), savedZoom)
    assert.equal(await graphRoot.locator('.eg-viewport').evaluate(el => el.scrollTop), graphTop)
    assert.equal(await graphRoot.locator('[data-graph-node="implementar"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await graphRoot.locator('[data-edge=live]').count(), 1)
    await graphRoot.locator('[data-graph-node="implementar"]').click()
    await openView('monitor')
    await page.emulateMedia({reducedMotion: 'reduce'})
    assert.equal(await executing.evaluate(el => getComputedStyle(el, '::after').animationName), 'none')
    const restored = inJob(store, domain.id, job.id, row => {
      row.nodes = changed.nodes
      row.decisions = changed.decisions
    })
    await click('#refresh')
    await loc(`.lg-title[data-version="${restored.version}"]`).waitFor()
    for (const [count, open] of [[0, 0], [4, 0], [1, 1], [3, 3], [4, 2]]) {
      reviewPreview = count ? { count, open, snapshot: 'preview-only' } : undefined
      await approveFromReading()
      const form = loc('#lg-confirm')
      await form.waitFor()
      assert.equal(await form.locator('[name=notify]').count(), 0)
      const waiver = form.locator('[name=waive]')
      assert.equal(await waiver.count(), open ? 1 : 0)
      assert.equal(await form.getByText(/Ao aprovar, você confirma a resolução/).count(), count > open ? 1 : 0)
      if (open) {
        const label = open === 1 ? 'Aprovar sem resolver 1 comentário aberto' : `Aprovar sem resolver ${open} comentários abertos`
        assert.equal(await form.getByRole('checkbox', { name: label, exact: true }).count(), 1)
        assert.equal(await waiver.isChecked(), false)
        assert.equal(await waiver.evaluate(el => el.required && !el.validity.valid), true)
      }
      await shot(`aprovacao-${count}-total-${open}-abertos`, 410)
      if (open) await waiver.check()
      await click('#lg-confirm [data-act=dismiss]')
      assert.equal(sentNotices.length, 2)
      assert.deepEqual(store.job(domain.id, job.id), restored)
    }
    reviewPreview = undefined
    await approveFromReading()
    await click('#lg-confirm [type=submit]')
    await loc('.lg-decision').waitFor({ state: 'detached' })
    assert.ok(store.job(domain.id, job.id).approval)
    assert.equal(sentNotices.length, 3)
    await loc('#platformFeedback').getByText(/Ação registrada. O Orca aceitou o aviso/).waitFor()
    // O aviso tem o próprio botão de fechar, no canto.
    await loc('#platformFeedback').getByRole('button', { name: 'Fechar aviso' }).click()
    assert.equal(await loc('#platformFeedback').isHidden(), true)
    await openView('graph')
    await loc('[data-execution-graph] [data-graph-node]:visible').first().waitFor()
    await loc('[data-execution-graph] [data-graph-node="implementar"]:visible').click()
    await loc('[data-inspection] h3').waitFor()
    await shot('grafo', 1100)
    await click('[data-graph-zoom=in]:visible')
    const zoom = await loc('[data-execution-graph] output').textContent()
    const updated = inJob(store, domain.id, job.id, row => { row.messages.push({ state: 'sent', note: 'Grafo' }) })
    await click('#refresh')
    await loc(`.lg-title[data-version="${updated.version}"]`).waitFor()
    assert.equal(await loc('[data-execution-graph] output').textContent(), zoom)
    await loc('[data-execution-graph] [data-graph-node="implementar"]:visible').click()
    assert.equal(await loc('[data-inspection] h3').count(), 0)
    await openView('evidence')
    await click('[data-act=markdown]')
    await click('[data-act=json]')
    assert.deepEqual(await page.evaluate(() => window.saved.map(s => s.split('.').at(-1))), ['md', 'json'])
    await openView('activity')
    await shot('atividade')
    await page.reload()
    // A equipe aberta pela tela de espera retoma a última entrega e a aba vista.
    await click(`.nb-team[data-domain="${domain.id}"]`)
    await loc('.lg-title').waitFor()
    assert.equal(await loc('[data-act=view][aria-pressed=true]').textContent(), 'Atividade')
    await click('#settingsTab')
    assert.equal(await loc('#interval').inputValue(), '60')
    await click('#memoryPanel summary')
    await fill('#proposal [name=origin]', 'Arquitetura v1')
    await fill('#proposal [name=content]', 'Usar chave estável por convite.')
    await click('#proposal button')
    await click('[data-memory=approve]')
    await loc('#memoryRows')
      .getByText(/Aprovada/)
      .waitFor()
    await click('#flowTab')
    await menu('pause')
    await click('#lg-confirm [type=submit]')
    await loc('[data-act=resume]').waitFor()
    await click('[data-act=resume]')
    await click('#lg-confirm [type=submit]')
    await loc('.ds-menu [data-act=pause]').waitFor({ state: 'attached' })
    await menu('cancel')
    await click('#lg-confirm [type=submit]')
    await loc('.lg-title [data-status=cancelled]').waitFor()
    // A branch é só informação: uma linha por projeto, e o clique copia o nome.
    inJob(store, domain.id, job.id, row => {
      row.branchReady = true
      row.branchBindings = { api: { branch: 'feature/um-nome-de-branch-bem-comprido-para-o-painel', base: 'main' }, portal: { branch: 'feature/portal', base: 'develop' } }
    })
    await click('#refresh')
    await loc('.lg-branches button').nth(1).waitFor()
    assert.ok((await loc('.lg-branches').boundingBox()).height < 80)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await loc('.lg-branches button').nth(1).click()
    await loc('.lg-branches [data-copied][data-value="feature/portal"]').waitFor()
    await click('[data-act=back]')
    await click('[data-act=filter][data-value=closed]')
    // O último filtro do Histórico fica salvo: "Concluídas" esconde a entrega cancelada.
    await loc('[data-act=result][data-value=done][aria-pressed=true]').waitFor()
    await click('[data-act=result][data-value=all]')
    await loc(`[data-act=open][data-value="${job.id}"]`).waitFor()
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('historico-claro', 360)
    assert.equal(await loc('.barActions #refresh + #settingsTab:last-child').count(), 1)
    for (const width of [260, 291, 320, 366, 390, 410, 480, 720, 1024]) {
      await page.setViewportSize({ width, height: 720 })
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), width === 410)
      for (const selector of ['#settingsTab', '#flowTab', '#teamTab', '#graphTab']) {
        await click(selector)
        assert.equal(await loc('.bar [aria-pressed=true]:not(#expanded)').getAttribute('id'), selector.slice(1))
        const nav = await loc('.bar nav').boundingBox()
        const brand = await loc('.bar .brand').boundingBox()
        const actions = await loc('.barActions').boundingBox()
        // Abaixo disto, três abas centralizadas encostariam nos botões.
        if (width > 365) assert.ok(Math.abs(nav.x + nav.width / 2 - width / 2) <= 1, 'centralização ' + width)
        assert.ok(brand.x + brand.width <= nav.x && nav.x + nav.width <= actions.x, 'sobreposição ' + width)
        if (output && width === 410) {
          await page.mouse.move(0, 0)
          await loc('.bar').screenshot({ path: join(output, 'legion-' + selector.slice(1) + '.png') })
        }
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          selector + ' ' + width
        )
      }
    }

    // Entregas em paralelo no modo Agora: etapas por onda, vagas do computador e animação na troca de grupo.
    await page.setViewportSize({ width: 360, height: 760 })
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await click('#flowTab')
    if (await loc('[data-act=back]').count()) await click('[data-act=back]')
    await click('[data-act=filter][data-value=all]')
    store.setFlag('hostLimit', 2)
    const team = store.domain(domain.id)
    const parallel = {}
    for (const [key, title, stage] of [
      ['plan', 'Login com passkey', 'plano'], ['ship', 'Exportação CSV no portal', 'entrega'],
      ['ask', 'Quais limites de taxa a API aplica?', 'consulta'], ['wait', 'Paginação na lista de pedidos', 'plano'],
    ]) {
      const { data } = await once(handlers, 'start', {
        domainId: team.id, revision: team.revision, requestId: randomUUID(), demand: { stage, title, repos: [team.repos[0]] },
      })
      parallel[key] = data.id
    }
    const stepsOf = row => row.waves.flat().map(id => row.nodes.find(n => n.id === id)).filter(n => n && !['start', 'finish'].includes(n.type))
    const claim = (jobId, attempt) => store.db.prepare('INSERT INTO claims VALUES(?,?,?,?)').run(attempt, jobId, team.id, '[]')
    inJob(store, team.id, parallel.plan, row => {
      const steps = stepsOf(row)
      steps.slice(0, -1).forEach(step => { step.state = 'done' })
      const gate = steps.at(-1)
      gate.state = 'decision'
      row.state = 'decision'
      row.decisions.push({ id: randomUUID(), stepId: gate.id, question: 'Aprovar o plano v1', state: 'open', at: Date.now() })
    })
    // Exportação: plano e aprovação concluídos, o primeiro Developer implementando.
    const working = row => stepsOf(row).findIndex(step => step.profileId === 'developer')
    inJob(store, team.id, parallel.ship, row => {
      const steps = stepsOf(row)
      steps.slice(0, working(row)).forEach(step => { step.state = 'done' })
      steps[working(row)].state = 'running'
      row.state = 'running'
      claim(row.id, randomUUID())
    })
    inJob(store, team.id, parallel.ask, row => {
      stepsOf(row)[0].state = 'running'
      row.state = 'running'
      claim(row.id, randomUUID())
    })
    inJob(store, team.id, parallel.wait, row => { stepsOf(row)[0].state = 'ready' })
    await notifyFlow()
    await click('#refresh')
    const cardOf = key => loc(`.lg-card[data-key="row-${parallel[key]}"]`)
    await cardOf('wait').waitFor()
    assert.equal(await loc('.lg-group[data-group=attention]').locator(`[data-key="row-${parallel.plan}"]`).count(), 1)
    assert.equal(await loc('.lg-group[data-group=running] .lg-card').count(), 2)
    assert.match(await cardOf('plan').locator('.dl-now').innerText(), /Aprovar o plano v1/)
    assert.equal(await cardOf('ship').locator('.dl-ring[data-live=true]').count(), 1)
    assert.match(await cardOf('ship').locator('.dl-now').innerText(), /Desenvolvedor implementando/)
    await page.waitForFunction(() => !document.getElementById('refreshFeedback').textContent)
    assert.match(await cardOf('wait').locator('.dl-now').innerText(), /Aguarda sessão livre/)
    assert.match(await loc('.lg-sessions header').innerText(), /2 de 2 em uso · no limite/)
    // No limite, as sessões do computador explicam a fila, no rodapé.
    assert.ok(await page.evaluate(() => {
      const sessions = document.querySelector('.lg-sessions')
      return !sessions.nextElementSibling &&
        Boolean(document.querySelector('.lg-queue').compareDocumentPosition(sessions) & Node.DOCUMENT_POSITION_FOLLOWING)
    }))
    assert.equal(await loc('.lg-slot[data-busy=true]').count(), 2)
    const dot = loc('.dl-ring[data-live=true] .dl-dot').first()
    assert.equal(await dot.evaluate(el => getComputedStyle(el).animationName), 'none')
    assert.deepEqual((await cardOf('ship').locator('.tl-tag').allTextContents()).slice(0, 2), ['Entrega', team.repos[0]])
    assert.equal(await cardOf('plan').getAttribute('data-kind'), 'decision')
    assert.equal(await loc('.flow-delivery').count(), 1)
    await shot('fluxo-paralelo', 360)
    await shot('fluxo-paralelo-estreito', 320)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('fluxo-paralelo-claro', 410)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.setViewportSize({ width: 360, height: 760 })

    // Com movimento: a etapa que roda gira, a decisão aprovada leva o cartão ao grupo Em andamento deslizando.
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await dot.evaluate(el => getComputedStyle(el).animationName), 'dl-turn')
    await page.evaluate(() => {
      window.motions = []
      const original = Element.prototype.animate
      Element.prototype.animate = function (...args) {
        if (this.matches('.lg-card, .dl-ring, .lg-card-ghost')) window.motions.push(this.getAttribute('class') + ' ' + (this.dataset.key || ''))
        return original.apply(this, args)
      }
    })
    const resolved = inJob(store, team.id, parallel.plan, row => {
      const steps = stepsOf(row)
      steps.at(-1).state = 'running'
      row.decisions.forEach(decision => { decision.state = 'approved' })
      row.state = 'running'
    })
    inJob(store, team.id, parallel.ask, row => {
      stepsOf(row)[0].state = 'done'
      row.state = 'done'
    })
    // A Exportação bloqueia e sobe para Precisa de você: o Login desce para Em andamento.
    inJob(store, team.id, parallel.ship, row => {
      stepsOf(row)[working(row)].state = 'blocked'
      row.state = 'blocked'
    })
    store.db.prepare('DELETE FROM claims').run()
    await notifyFlow()
    await click('#refresh')
    await loc('.lg-group[data-group=running]').locator(`[data-key="row-${resolved.id}"]`).waitFor()
    await loc('.lg-group[data-group=attention]').locator(`[data-key="row-${parallel.ship}"]`).waitFor()
    // A consulta concluída desce para Concluídas hoje.
    await loc('.lg-group[data-group=done]').locator(`[data-key="row-${parallel.ask}"]`).waitFor()
    assert.match(await cardOf('ship').locator('.dl-now').innerText(), /Desenvolvedor: Bloqueada/)
    const motions = await page.evaluate(() => window.motions)
    assert.ok(motions.some(m => m.includes('lg-card ') && m.includes(resolved.id)), 'FLIP na troca de grupo · ' + motions.join(' | '))
    assert.ok(motions.some(m => m.includes('lg-card ') && m.includes(parallel.ask)), 'a entrega concluída desliza para as de hoje')
    await page.waitForTimeout(500)
    assert.equal(await loc('.lg-card-ghost').count(), 0)

    // Sem movimento: a mesma troca acontece sem animação.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => { window.motions = [] })
    inJob(store, team.id, parallel.wait, row => {
      stepsOf(row)[0].state = 'running'
      row.state = 'running'
    })
    await notifyFlow()
    await click('#refresh')
    await loc('.lg-group[data-group=running]').locator(`[data-key="row-${parallel.wait}"]`).waitFor()
    assert.deepEqual(await page.evaluate(() => window.motions), [])
    // Aguarde a prévia disparada pelo último refresh antes de remover o HOME da fixture.
    await page.waitForFunction(() => document.querySelector('#flow').dataset.activation !== 'checking',
      null, { timeout: 15000 })
    assert.deepEqual(errors, [])
    store.close()
    console.log('OK · chat vazio, radar e reconexão, triagem, transição no Fluxo, histórico, criação avançada, aprovação, grafo, retomada, memória, recuperação e temas')
  } catch (error) {
    console.error(error, (await loc('body').innerText()).slice(-1000))
    if (output) await page.screenshot({ path: join(output, 'legion-erro.png'), fullPage: true })
    throw error
  }
} finally {
  app.dispose()
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
  await rm(tmp, { recursive: true, force: true })
}
process.exit()
