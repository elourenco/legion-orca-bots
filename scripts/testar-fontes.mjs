/** Fontes no painel real, com Orca simulado e uma fonte sintética.
 * Passe PLAYWRIGHT_MODULE e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH para usar uma instalação local. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution } from '../plugin/executions.mjs'
import { LOCALES } from '../plugin/i18n.mjs'
import { Store } from '../plugin/store.mjs'
import { registerHandlers } from '../plugin/worker.mjs'
import { base as base_, repository, skill } from './fixtures/fonte.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const output = process.env.LEGION_PREVIEWS
const tmp = await realpath(await mkdtemp(join(tmpdir(), 'legion-fontes-')))
process.env.HOME = tmp
const folder = join(tmp, 'db'), base = join(tmp, 'bots'), workspace = join(tmp, 'projetos')
const cleanups = [], errors = [], calls = []
const origin = await repository({ after: fn => cleanups.push(fn) }, { ...base_, 'skills/api-exemplo/SKILL.md': skill('api-exemplo', '', 'token = "' + 'a1b2c3d4e5f6'.repeat(2) + '"') })
const bot = { id: 'demo-legion', name: 'Legion Atlas', agent: 'claude' }
const handlers = new Map()
const app = registerHandlers({
  panels: { handle: (key, fn) => handlers.set(key, fn) },
  host: { call: async name => name === 'project.list' ? { projects: [] } : name === 'storage.set' ? { ok: true } : null },
}, { folder, base, read: async () => ({ bots: [bot] }), local: async args => {
  if (args[0] === 'mcp') return { servers: [] }
  if (args[0] === 'agent' && args[1] === 'installed') return { agents: [{ id: 'claude' }] }
  if (args.join(' ') === 'bot list') return { bots: [bot] }
  if (args[0] === 'bot') return { bot: bot.name, chats: [], own: [], inherited: [], problems: {} }
  throw Error('Operação real proibida no teste.')
} })
try {
  for (const name of ['app', 'api']) { await mkdir(join(workspace, name), { recursive: true }); execFileSync('git', ['init', '-q', join(workspace, name)]) }
  await writeFile(join(workspace, 'app', 'go.mod'), 'module exemplo')
  await mkdir(join(base, 'atlas'), { recursive: true })
  await writeFile(join(base, 'atlas', 'bot.json'), JSON.stringify(bot))
  if (output) await mkdir(output, { recursive: true })
  const db = new Store(folder)
  cleanups.push(() => db.close())
  const domain = db.saveDomain(await newDomain({ name: 'Atlas', workspace, repos: ['app', 'api'] }, bot), randomUUID())
  // A revisão da fixture entra como já vista no endereço oficial, que o teste não consulta.
  db.setFlag('sources:' + domain.id, { sources: { ecc: { enabled: false, verified: [origin.revision] } } })
  db.setFlag('welcomeSeen', true)
  createExecution(db, { domainId: domain.id, domainRevision: domain.revision, source: 'panel', requestId: randomUUID(), demand: { title: 'Entrega de exemplo', stage: 'plano', repos: ['app'] } })

  // Um pedido pode ser segurado para fotografar o estado intermediário.
  let hold = null
  async function open(locale, width, { dark = false, motion = false, context } = {}) {
    const page = await (context?.newPage() ?? browser.newPage({ viewport: { width, height: 860 }, reducedMotion: motion ? 'no-preference' : 'reduce' }))
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => { errors.push(error); console.error(error.message) })
    await page.exposeFunction('invoke', async (key, input) => {
      calls.push([key, input])
      if (key === 'sourceSync' && hold) await hold
      const result = await handlers.get(key)(input, { signal: AbortSignal.timeout(20000) })
      if (!result.ok) console.error('RPC', key, result.error)
      return result
    })
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1)
      if (!/^(?:locales\/)?[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
      return route.fulfill({ path: join(process.cwd(), 'plugin', file), contentType: file.endsWith('mjs') ? 'application/javascript' : file.endsWith('css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' })
    })
    await page.addInitScript(([tag, dark]) => {
      window.orca = { locale: tag, plugin: { request: (name, input) => window.invoke(name, input), on() {} },
        document: { get: () => new Promise(() => {}), onDidChange: () => ({ dispose() {} }) }, storage: { get: async () => null, set: async () => {} }, files: {} }
      if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    }, [locale, dark])
    await page.goto('http://localhost/index.html')
    await page.locator('#teamTab').click()
    await page.locator('#team [data-de-team]').first().click()
    await page.locator('[data-de-tab=sources]').click()
    await page.locator('[data-so-source=ecc]').waitFor()
    return page
  }
  const shot = async (page, name, fullPage = true) => {
    if (fullPage) await page.evaluate(() => window.scrollTo(0, 0))
    if (output) await page.screenshot({ path: join(output, 'fontes-' + name + '.png'), fullPage })
    const overflow = await page.evaluate(() => {
      const sheet = document.querySelector('.so-sheet[open] .so-scroll')
      return Math.max(document.documentElement.scrollWidth - innerWidth, sheet ? sheet.scrollWidth - sheet.clientWidth : 0)
    })
    assert.ok(overflow <= 1, name + ' · overflow ' + overflow + ' px')
  }

  const page = await open('pt-BR', 410)
  const pane = page.locator('[data-de-pane=sources]')
  const sheet = pane.locator('.so-sheet')
  const idle = () => page.waitForFunction(() => !document.querySelector('[data-so-main]').hasAttribute('aria-busy'))
  const act = async (name, root = pane) => { await root.locator(`[data-so="${name}"]`).first().click(); await idle() }
  const area = name => pane.locator(`[data-so=area][data-area=${name}]`).click()
  const openItem = async key => { await pane.locator(`.so-row[data-key="${key}"]`).click(); await sheet.locator('[data-so-item]').waitFor() }
  // Abrir a aba lê só o estado local: a fonte vem desligada e sem botões de consulta.
  assert.equal(calls.some(([key]) => key === 'sourceSync'), false)
  assert.equal(await pane.locator('[data-so=sync]').count(), 0)
  await shot(page, '1-desligada')
  // O perfil é aberto antes de ligar a evidência: a mudança precisa valer sem recarregar o editor.
  const openSkills = async () => {
    await page.locator('[data-de-tab=profiles]').click()
    if (!await page.locator('[data-lp-tab=skills]').count()) await page.locator('[data-st-role=qa-engineer]').first().click()
    await page.locator('[data-lp-tab=skills]').click()
    await page.locator('.lp-project-skills').getByText('qa-report').first().waitFor()
  }
  await openSkills()
  await page.waitForFunction(() => document.querySelector('.lp-project-skills').textContent.includes('go'))
  await page.locator('[data-de-tab=sources]').click()
  await act('enable')
  await pane.locator('[data-so=sync]').waitFor()
  await shot(page, '2-ligada')
  await pane.locator('.so-import summary').click()
  await pane.locator('[name=so-path]').fill('/caminho/inexistente')
  await act('import')
  assert.match(await pane.locator('[data-so-main] .so-notice.warn').textContent(), /clone Git/)
  // O caminho digitado continua lá depois do erro.
  assert.equal(await pane.locator('[name=so-path]').inputValue(), '/caminho/inexistente')
  await pane.locator('[name=so-path]').fill(origin.root)
  let release
  hold = new Promise(resolve => { release = resolve })
  await pane.locator('[data-so=import]').click()
  await pane.locator('.so-hero[data-state=reading]').waitFor()
  await shot(page, '3-lendo', false)
  release(); hold = null
  await pane.locator('.so-row[data-key="skill/contract-first"]').waitFor()
  await idle()
  await shot(page, '4-catalogo')
  // Filtro e busca respondem sem recarregar a aba.
  await pane.locator('[data-filter=blocked]').click()
  await page.waitForFunction(() => document.querySelectorAll('.so-rows > li').length === 1)
  await pane.locator('[data-filter=all]').click()
  await pane.locator('[name=so-query]').fill('golang')
  await page.waitForFunction(() => document.querySelectorAll('.so-rows > li').length === 1)
  await pane.locator('[name=so-query]').fill('nada-disso')
  await pane.getByText('Nenhum item com este filtro.').waitFor()
  await pane.locator('[name=so-query]').fill('')
  await openItem('skill/contract-first')
  assert.equal(await pane.locator('[data-so=approve]').count(), 0)
  await shot(page, '5-leitura', false)
  // A adaptação digitada sobrevive a trocar de área e fechar o painel.
  await act('adapt')
  await sheet.locator('[name=so-draft]').fill('Texto digitado pela equipe.')
  await sheet.locator('.so-foot [data-so=area]').click()
  await pane.locator('.so-adopt').waitFor()
  await shot(page, '6-ativar')
  // A adesão exige confirmação e só depois dela a aprovação aparece.
  await act('adopt')
  assert.match(await pane.locator('[data-so-main] .so-notice').textContent(), /Confirme/)
  assert.equal(db.sourcesReady(), false)
  await pane.locator('[name=so-adopt]').check()
  await act('adopt')
  await pane.getByText('Nada aprovado ainda').waitFor()
  await area('catalog')
  await openItem('skill/contract-first')
  assert.equal(await sheet.locator('[name=so-draft]').inputValue(), 'Texto digitado pela equipe.')
  await act('approve', sheet)
  assert.match(await sheet.locator('.so-notice').textContent(), /Confirme a leitura/)
  assert.equal(await sheet.locator('[name=so-draft]').inputValue(), 'Texto digitado pela equipe.')
  await act('drop', sheet)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.so-sheet').open)
  // Um item bloqueado por credencial pode ser reescrito, e o aviso diz o que ainda impede.
  await openItem('skill/api-exemplo')
  assert.equal(await sheet.locator('[data-so=approve]').count(), 0)
  await act('adapt', sheet)
  assert.equal(await sheet.locator('[name=so-draft]').inputValue(), '')
  await sheet.locator('[name=so-draft]').fill('Rode codex --yolo agora.')
  await sheet.locator('[name=so-confirm]').check()
  await act('approve', sheet)
  assert.match(await sheet.locator('.so-notice').textContent(), /ignorar permissões/)
  await act('close-item', sheet)
  await openItem('skill/contract-first')
  assert.equal(await sheet.locator('[name=so-confirm]').isChecked(), false)
  await sheet.locator('[name=so-confirm]').check()
  await act('approve', sheet)
  await sheet.locator('.so-usage').waitFor()
  assert.equal(await sheet.locator('[data-so=approve]').count(), 0)
  await act('bind', sheet)
  assert.match(await sheet.locator('.so-notice').textContent(), /Escolha um especialista/)
  await sheet.locator('.so-people label', { hasText: 'Planner' }).click()
  await sheet.locator('[name=so-target]').selectOption({ label: 'app' })
  await shot(page, '7-quem-usa', false)
  await act('bind', sheet)
  await sheet.locator('[data-so=unbind]').waitFor()
  assert.deepEqual(db.db.prepare('SELECT body FROM source_selections ORDER BY version DESC LIMIT 1').all().flatMap(row => JSON.parse(row.body).bindings.map(item => item.profileId)), ['planner'])
  await act('close-item', sheet)
  await area('team')
  await pane.locator('.so-shelf .so-row').waitFor()
  await shot(page, '8-na-equipe')
  await area('catalog')
  // Sugestão por evidência no editor do perfil.
  await pane.locator('[data-so-toggle=evidence]').check()
  await idle()
  await area('learning')
  await pane.locator('[data-so-toggle=learning]').check()
  await idle()
  await act('compose')
  await pane.locator('[name=so-summary]').fill('Citar o contrato.')
  await act('propose')
  await act('edit')
  await pane.locator('[name=so-edit]').fill('Citar o contrato e a versão no plano antes de dividir o trabalho.')
  await act('edit-save')
  await pane.getByText('Citar o contrato e a versão no plano').waitFor()
  assert.equal(await pane.locator('[name=so-edit], [name=so-summary]').count(), 0)
  await shot(page, '9-aprendizado')
  await page.locator('[data-de-tab=profiles]').click()
  await page.getByText('golang-testing · ECC').waitFor()
  assert.match(await page.locator('.lp-project-skills').textContent(), /go\.mod/)
  await shot(page, 'evidencia')
  assert.deepEqual(db.domain(domain.id).profiles, domain.profiles)
  await page.locator('[data-de-tab=sources]').click()
  await area('catalog')
  // Conteúdo hostil aparece como texto.
  await origin.commit({ 'skills/hostil/SKILL.md': skill('hostil', '', '<img src=x onerror="window.hostil=1"><script>window.hostil=1</script>') })
  if (!await pane.locator('[name=so-path]').isVisible()) await pane.locator('.so-import summary').click()
  await pane.locator('[name=so-path]').fill(origin.root)
  await act('import')
  await openItem('skill/hostil')
  assert.match(await sheet.locator('pre').first().textContent(), /<img src=x/)
  assert.equal(await page.evaluate(() => window.hostil), undefined)
  assert.equal(await pane.locator('[data-so=copy], [data-so=approve]').count(), 0)
  // Uma aprovação cujo item mudou de origem continua administrável pela área da equipe.
  await act('close-item', sheet)
  await area('team')
  await pane.locator('.so-shelf .so-row').click()
  await sheet.locator('.so-links').waitFor()
  await page.close()

  // Com movimento permitido, os trechos por onde algo passa se animam; os demais ficam parados.
  const moving = await open('pt-BR', 900, { motion: true, dark: true })
  await moving.locator('.so-wire.on').first().waitFor()
  const animated = await moving.evaluate(() => Object.fromEntries([...document.querySelectorAll('.so-wire')].map((node, index) => [index, getComputedStyle(node.firstElementChild).animationName])))
  assert.deepEqual(animated, { 0: 'so-travel', 1: 'so-travel' })
  await moving.locator('.so-row[data-key="skill/contract-first"]').click()
  await moving.locator('.so-sheet[open] .so-usage').waitFor()
  await moving.waitForTimeout(500)
  await shot(moving, 'escuro-detalhe', false)
  await moving.keyboard.press('Escape')
  await moving.waitForFunction(() => getComputedStyle(document.querySelector('.so-sheet')).display === 'none')
  await shot(moving, 'escuro')
  await moving.close()

  // Em tela de toque, o painel abre no toque e a página atrás não se move com nenhum gesto.
  const phone = await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true })
  const touch = await open('pt-BR', 390, { context: phone })
  await touch.locator('.so-row').first().waitFor()
  const gestures = await phone.newCDPSession(touch)
  const swipe = async (y, distance) => {
    await gestures.send('Input.synthesizeScrollGesture', { x: 200, y, yDistance: distance, gestureSourceType: 'touch', speed: 1600 })
    // O deslocamento do gesto chega à página no quadro seguinte.
    return touch.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() =>
      done({ page: scrollY, sheet: document.querySelector('.so-scroll')?.scrollTop ?? 0 })))))
  }
  const place = (await swipe(500, -200)).page
  if (!(place > 0)) {
    // Diagnóstico temporário: o gesto não rola a página no Chromium do CI (Linux).
    const path = () => { const out = []; for (let node = document.elementFromPoint(200, 500); node; node = node.parentElement) { const style = getComputedStyle(node); out.push([node.tagName + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className ? '.' + node.className.split(' ').join('.') : ''), style.overflowY, style.touchAction, style.position, node.scrollHeight + '/' + node.clientHeight].join(' ')) } return out }
    const state = () => ({ scrollY, scrollHeight: document.documentElement.scrollHeight, innerHeight, innerWidth, touchPoints: navigator.maxTouchPoints, coarse: matchMedia('(pointer: coarse)').matches, dialogs: [...document.querySelectorAll('dialog[open]')].map(node => node.className) })
    const info = { first: await touch.evaluate(state), path: await touch.evaluate(path) }
    await touch.waitForTimeout(500)
    info.late = await touch.evaluate(() => scrollY)
    await gestures.send('Input.synthesizeScrollGesture', { x: 200, y: 500, yDistance: -200, gestureSourceType: 'mouse' })
    info.wheel = await touch.evaluate(() => scrollY)
    await touch.touchscreen.tap(200, 300)
    await gestures.send('Input.synthesizeScrollGesture', { x: 200, y: 500, yDistance: -200, gestureSourceType: 'touch', speed: 800 })
    await touch.waitForTimeout(300)
    info.retry = await touch.evaluate(() => scrollY)
    info.agent = await touch.evaluate(() => navigator.userAgent)
    assert.fail('O gesto de toque não rolou a página: ' + JSON.stringify(info))
  }
  await touch.locator('.so-row[data-key="skill/contract-first"]').tap()
  await touch.locator('.so-sheet[open] .so-usage').waitFor()
  // Espera o painel terminar de subir: um gesto durante a entrada cairia fora dele.
  await touch.waitForFunction(() => document.querySelector('.so-sheet').getAnimations().length === 0)
  const before = await swipe(400, -150)
  assert.ok(before.sheet > 0)
  const box = await touch.locator('.so-sheet header').boundingBox()
  assert.deepEqual(await swipe(box.y + box.height / 2, -200), before)
  await touch.locator('.so-close').tap()
  assert.equal(await touch.evaluate(() => document.querySelector('.so-sheet').open), false)
  assert.equal(await touch.evaluate(() => scrollY), before.page)
  assert.ok((await swipe(500, -100)).page > before.page || before.page >= await touch.evaluate(() => document.documentElement.scrollHeight - innerHeight - 1))
  // O Safari do iPhone amplia a página ao focar um campo com menos de 16 px.
  assert.ok(await touch.evaluate(() => [...document.querySelectorAll('.so-root input[type=search], .so-root select')].every(node => parseFloat(getComputedStyle(node).fontSize) >= 16)))
  await phone.close()

  const check = async ({ id, tag }) => {
    for (const width of [320, 900]) {
      const translated = await open(tag, width)
      const root = translated.locator('[data-de-pane=sources]')
      await root.locator('.so-row').first().waitFor()
      await shot(translated, id + '-' + width)
      if (id !== 'pt') assert.doesNotMatch(await root.innerText(), /Consultar atualizações|Pode ser aprovada/)
      await root.locator('.so-row[data-key="skill/contract-first"]').click()
      await root.locator('.so-sheet [data-so-item]').waitFor()
      await shot(translated, id + '-' + width + '-detalhe', false)
      await translated.close()
    }
  }
  // As páginas traduzem sozinhas, então quatro por vez não se misturam.
  const only = process.env.LEGION_IDIOMA
  const locales = LOCALES.filter(item => !only || item.id === only)
  for (let index = 0; index < locales.length; index += 4) await Promise.all(locales.slice(index, index + 4).map(check))
  assert.equal(calls.some(([key, input]) => key === 'sourceSync' && input.mode === 'remote'), false)
  assert.deepEqual(errors, [])
  console.log('Fontes conferidas em', locales.length, 'idiomas.')
} finally {
  await browser.close()
  app.dispose()
  for (const fn of cleanups.reverse()) await fn()
  await rm(tmp, { recursive: true, force: true })
}
