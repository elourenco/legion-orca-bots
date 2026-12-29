/** Aba Graph no navegador: lista após a atualização, instalação, fila, adicionar, remover, teclado e larguras.
 * Passe PLAYWRIGHT_MODULE, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH e, para as imagens, LEGION_PREVIEWS. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'legion-graph-ui-')))
process.env.HOME = tmp
const { registerHandlers } = await import('../plugin/worker.mjs')
const { Store } = await import('../plugin/store.mjs')
const { newDomain } = await import('../plugin/domains.mjs')
const { selectedRepositoryTargets } = await import('../plugin/targets.mjs')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = process.env.LEGION_PREVIEWS
const bot = { id: '0f0f0f0f-0000-4000-8000-000000000001', name: 'Legion Atlas', agent: 'claude' }
const manifests = { 'atlas-app': { 'react-native': '1', typescript: '1' }, 'atlas-bff': { elysia: '1', typescript: '1' }, 'atlas-admin': { react: '1', vite: '1' }, 'atlas-pagamentos': { express: '1' }, 'atlas-design': { react: '1' }, 'manual': {} }
const repos = []
for (const [name, dependencies] of Object.entries(manifests)) {
  const path = join(tmp, 'work', name)
  await mkdir(path, { recursive: true })
  await writeFile(join(path, 'package.json'), JSON.stringify({ name, dependencies }))
  const git = (...args) => execFileSync('git', ['-C', path, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args])
  git('init', '-q', '-b', name === 'atlas-app' ? 'develop' : 'main'); git('add', '.'); git('commit', '-qm', 'base')
  repos.push({ id: 'repo-' + name, name, path, kind: 'git', hostId: 'local', projectGroupId: name === 'manual' ? null : 'atlas', projectGroupName: 'Atlas' })
}
const folder = join(tmp, 'db')
const seed = new Store(folder)
const targets = await selectedRepositoryTargets(repos.slice(0, 4).map(row => ({ ...row, id: row.id })))
const domain = seed.saveDomain(await newDomain({ name: 'Atlas', targets }, bot), randomUUID())
seed.close()

// O CodeGraph de mentira espera o teste mandar seguir, para cada estado da fila ser visto.
let installed = false, gate = null, fail = false
const waiting = []
const step = async place => {
  if (gate) await new Promise(resolve => waiting.push(resolve))
  if (fail) { fail = false; throw Object.assign(new Error('codeIndex'), { detail: 'failed' }) }
  await mkdir(join(place, '.codegraph'), { recursive: true })
  await writeFile(join(place, '.codegraph', 'codegraph.db'), '')
}
const release = () => waiting.shift()?.()
const tool = { program: '/legion/codegraph', installed: async () => installed, install: async () => { await new Promise(resolve => waiting.push(resolve)); installed = true }, init: step, index: step, sync: step,
  status: async place => ({ initialized: true, projectPath: place, version: '1.6.7', dbSizeBytes: 289112064, fileCount: 6554, index: { state: 'complete' } }) }
const counts = { 'atlas-app': 2964, 'atlas-bff': 3058, 'atlas-admin': 532, 'atlas-pagamentos': 508, 'atlas-design': 210, manual: 12 }
const handlers = new Map(), bots = []
const app = registerHandlers({ panels: { handle: (key, fn) => handlers.set(key, fn) }, host: { call: async name => name === 'project.list' ? { projects: repos } : name === 'workspace.list' ? { workspaces: [] } : null } }, {
  folder, base: join(tmp, 'bots'), read: async () => ({ bots: [bot] }), graph: { tool, settle: () => counts },
  local: async args => {
    if (args[0] === 'repo') return { repos }
    if (args[0] === 'project') return { projects: repos.map(row => ({ id: row.id, hostId: 'local', sourceRepoIds: [row.id] })) }
    if (args[1] === 'tools') { if (args[2] === 'add') bots.push(args); return { own: bots.length ? [{ name: 'codegraph' }] : [], inherited: [] } }
    throw Error('Operação real proibida no teste.')
  },
})
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const errors = []
try {
  if (output) await mkdir(output, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 410, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error))
  await page.exposeFunction('invoke', (key, input) => handlers.get(key)(input, { signal: AbortSignal.timeout(10000) }))
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!/^[\w-]+\.(html|mjs|css|png)$/.test(file)) return route.abort()
    return route.fulfill({ path: join(process.cwd(), 'plugin', file), contentType: file.endsWith('mjs') ? 'application/javascript' : file.endsWith('css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' })
  })
  await page.addInitScript(() => {
    window.orca = { locale: 'pt-BR', plugin: { request: (name, input) => window.invoke(name, input), on() {} }, document: { get: () => new Promise(() => {}), onDidChange: () => ({ dispose() {} }) },
      storage: { get: async key => JSON.parse(localStorage.getItem(key) || 'null'), set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)) } }
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
  })
  const row = name => page.locator('.gr-row', { hasText: name })
  const state = (name, value) => row(name).and(page.locator(`[data-state=${value}]`)).waitFor()
  const shot = async (name, width = 410) => {
    await page.setViewportSize({ width, height: 900 })
    await page.mouse.move(0, 0)
    if (output) await page.screenshot({ path: join(output, 'graph-' + name + '.png'), fullPage: true })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, name + ' · sobra ' + overflow + ' px')
    await page.setViewportSize({ width: 410, height: 900 })
  }
  await page.goto('http://localhost/index.html')

  // Depois da atualização: um ponto na aba, a lista pronta e tudo desligado.
  await page.locator('#graphTab[data-new]').waitFor()
  await page.click('#graphTab')
  await row('atlas-app').waitFor()
  assert.equal(await page.locator('.gr-row').count(), 4)
  assert.equal(await page.locator('.gr-switch[aria-checked=true]').count(), 0)
  await page.getByRole('heading', { name: 'Escolha o que entra no Graph' }).waitFor()
  assert.equal(await page.locator('#graphTab[data-new]').count(), 0)
  assert.equal(await page.locator('.gr-install').count(), 0)
  assert.match(await row('atlas-app').innerText(), /Fora do índice[\s\S]*React Native[\s\S]*TypeScript/)
  assert.doesNotMatch(await row('atlas-app').innerText(), /develop/)
  // Compacta: o painel mostra vários projetos sem rolar.
  assert.ok((await row('atlas-app').boundingBox()).height <= 60)
  assert.deepEqual(await readdir(folder).then(rows => rows.filter(name => name === 'codegraph')), [])
  await shot('atualizacao')

  // A primeira chave pede a instalação, com o que será baixado e onde. Pelo teclado também funciona.
  await row('atlas-bff').getByRole('switch').focus()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Instalar e sincronizar' }).waitFor()
  await state('atlas-bff', 'queued')
  assert.equal(await row('atlas-bff').getByRole('switch').evaluate(el => el === document.activeElement), true)
  await shot('instalar')
  gate = true
  await page.click('[data-gr=install]')
  await page.getByText('Instalando o CodeGraph…').waitFor()
  release()

  // A fila: um por vez, na ordem das chaves, com a posição à vista.
  await state('atlas-bff', 'running')
  await row('atlas-app').getByRole('switch').click()
  await state('atlas-app', 'queued')
  await row('atlas-admin').getByRole('switch').click()
  await row('atlas-admin').getByText('Na fila · 2º').waitFor()
  release()
  await state('atlas-bff', 'ready')
  await state('atlas-app', 'running')
  await page.getByText('Sincronizando atlas-app · 1 na fila').waitFor()
  assert.match(await row('atlas-bff').innerText(), /3\.058 arquivos/)
  await shot('fila')
  await shot('fila-estreita', 300)
  await shot('fila-larga', 1000)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await shot('fila-clara')
  await page.evaluate(() => document.documentElement.classList.add('dark'))

  // Uma falha não trava o próximo e pode ser tentada de novo.
  fail = true
  release()
  await state('atlas-app', 'error')
  gate = null; release()
  await state('atlas-admin', 'ready')
  await shot('falha')
  await page.getByRole('button', { name: 'Tentar de novo' }).click()
  await state('atlas-app', 'ready')

  // Adicionar um projeto de fora da equipe e remover outro.
  const dialog = page.getByRole('dialog', { name: 'Adicionar projeto' })
  await page.click('.gr-add')
  await dialog.locator('.gr-choice', { hasText: 'manual' }).waitFor()
  assert.deepEqual(await dialog.locator('.gr-choice span').allInnerTexts(), ['atlas-design', 'manual'])
  assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true)
  await shot('adicionar')
  await shot('adicionar-largo', 1000)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => document.activeElement.className), 'gr-add')
  await page.click('.gr-add')
  await dialog.locator('.gr-choice', { hasText: 'atlas-design' }).click()
  // Quem entrou some do modal, que continua aberto para o próximo.
  await dialog.locator('.gr-choice', { hasText: 'atlas-design' }).waitFor({ state: 'detached' })
  assert.deepEqual(await dialog.locator('.gr-choice span').allInnerTexts(), ['manual'])
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  await state('atlas-design', 'ready')
  await row('atlas-design').getByText('Só consulta').waitFor()
  await row('atlas-pagamentos').getByRole('button', { name: 'Remover atlas-pagamentos da lista' }).click()
  await page.getByText('atlas-pagamentos saiu da lista.').waitFor()
  assert.equal(await row('atlas-pagamentos').count(), 0)
  assert.equal(await page.evaluate(() => document.activeElement !== document.body), true)
  // Quem foi removido volta a aparecer no modal.
  await page.click('.gr-add')
  await dialog.locator('.gr-choice', { hasText: 'atlas-pagamentos' }).waitFor()
  await page.mouse.click(5, 5)
  await dialog.waitFor({ state: 'hidden' })
  await page.selectOption('#grInterval', '60')
  await page.getByText('Intervalo salvo.').waitFor()
  await shot('pronto')
  const saved = new Store(folder)
  assert.equal(saved.flag('codeIndex:' + domain.id).interval, 60)
  assert.deepEqual(saved.domain(domain.id), domain)
  saved.close()
  assert.equal(bots.length, 1)

  // O raio-x: abre pela linha, pelo desenho e pelo teclado, e volta com o foco no lugar.
  const real = handlers.get('graphProject')
  await page.getByRole('button', { name: 'Ver o raio-x de atlas-bff' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'atlas-bff' }).waitFor()
  await page.getByText('Não foi possível ler os números deste projeto.').waitFor()
  await page.getByText('Nenhuma memória aprovada cita este projeto.').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Ver o raio-x de atlas-bff')
  handlers.set('graphProject', async input => ({ ok: true, data: { key: input.key, branch: 'trabalho/fila-de-envios', notes: { total: 2, rows: [{ kind: 'memory', text: 'No atlas-bff, o opt-out de notificações vale por canal.', at: Date.now() }, { kind: 'learned', text: 'Rodar o teste de contrato depois de mudar uma rota.', at: Date.now() }] },
    facts: { functions: 6092, classes: 548, interfaces: 1330, routes: 675, screens: 0, methods: [['GET', 386], ['POST', 199], ['PUT', 54], ['PATCH', 3], ['DELETE', 33]].map(([method, n]) => ({ method, n })),
      used: [['CustomError', 'class', 'src/core/shared/errors/custom-error.ts', 285], ['IFeature', 'interface', 'src/core/shared/interface/IFeature.ts', 245], ['tr', 'function', 'src/core/shared/i18n/translate.ts', 181], ['IEventRepository', 'interface', 'src/core/modules/event/repository/event/EventRepository.ts', 96]].map(([name, kind, file, n]) => ({ name, kind, file, line: 12, n })) } } }))
  await page.locator('.gr-node[data-key]', { hasText: 'atlas-bff' }).locator('.gr-short').click()
  await page.getByText('285 arquivos usam').waitFor()
  await shot('raio-x')
  await shot('raio-x-estreito', 300)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await shot('raio-x-claro')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.getByRole('switch', { name: 'atlas-bff no índice' }).click()
  await page.getByText('Fora do índice').waitFor()
  await page.getByRole('switch', { name: 'atlas-bff no índice' }).click()
  await page.getByText('285 arquivos usam').waitFor()
  await page.locator('.gr-back').click()
  await state('atlas-bff', 'ready')
  handlers.set('graphProject', real)

  // Com movimento, só o que está passando anima.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const motion = selector => page.evaluate(selector => getComputedStyle(document.querySelector(selector)).animationName, selector)
  assert.equal(await motion('.gr-node[data-state=ready] line:not(.gr-pulse)'), 'none')
  assert.equal(await motion('.gr-node[data-state=ready] .gr-pulse'), 'gr-travel')
  assert.equal(await motion('.gr-star'), 'gr-shine')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.deepEqual([await motion('.gr-node[data-state=ready] .gr-pulse'), await motion('.gr-star')], ['none', 'none'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForTimeout(900)
  if (output) await page.locator('.gr-art').screenshot({ path: join(output, 'graph-logo-brilho.png') })
  await page.click('#flowTab')
  await page.click('#graphTab')
  await row('atlas-app').waitFor()
  assert.deepEqual(errors, [])
  console.log('Aba Graph conferida.')
} finally {
  await browser.close()
  app.dispose()
  await rm(tmp, { recursive: true, force: true })
}
