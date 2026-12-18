/** Passe PLAYWRIGHT_MODULE e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH para usar uma instalação local. */
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { registerHandlers } from '../plugin/worker.mjs'
import { Store } from '../plugin/store.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const tmp = await mkdtemp(join(tmpdir(), 'legion-integrated-'))
const folder = join(tmp, 'db'),
  base = join(tmp, 'bots'),
  output = process.env.LEGION_PREVIEWS
const bot = { id: 'demo-legion', name: 'Legion Atlas', agent: 'claude' }
const once = async (host, key, input) => host.get(key)(input, { signal: AbortSignal.timeout(10000) })
const handlers = new Map(),
  errors = []
const orca = {
  panels: { handle: (key, fn) => handlers.set(key, fn) },
  host: { call: async name => (name === 'storage.get' ? { value: null } : null) },
}
const app = registerHandlers(orca, {
  folder,
  base,
  read: async args => {
    if (args[0] === 'list') return { bots: [bot] }
    if (args[0] === 'item') return { botId: bot.id, items: [] }
    throw Error('Operação real proibida no teste.')
  },
  local: async args => {
    if (args[0] === 'mcp') return { servers: [{ name: 'GitHub' }] }
    if (args[0] === 'bot' && args[1] === 'chats')
      return { chats: [{ id: 'orca_session_id:demo-chat', home: true }] }
    if (args[0] === 'agent' && args[1] === 'send' && args[2] === 'orca_session_id:demo-chat')
      return { accepted: true }
    throw Error('Operação real proibida no teste.')
  },
})
try {
  if (output) await mkdir(output, { recursive: true })
  await mkdir(join(base, 'atlas'), { recursive: true })
  await writeFile(join(base, 'atlas', 'bot.json'), JSON.stringify(bot))
  const page = await browser.newPage({ viewport: { width: 410, height: 780 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => {
    errors.push(error)
    console.error(error.message)
  })
  page.on('console', m => {
    if (m.type() === 'error') console.error(m.text())
  })
  await page.exposeFunction('invoke', async (key, input) => {
    const result = await once(handlers, key, input)
    if (!result.ok) console.error('RPC', key, result.error)
    return result
  })
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!/^[\w-]+\.(html|mjs|css)$/.test(file)) return route.abort()
    return route.fulfill({
      path: join(process.cwd(), 'plugin', file),
      contentType: file.endsWith('mjs')
        ? 'application/javascript'
        : file.endsWith('css')
          ? 'text/css'
          : 'text/html',
    })
  })
  await page.addInitScript(() => {
    window.orca = {
      plugin: { request: (name, input) => window.invoke(name, input) },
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
  const loc = selector => page.locator(selector)
  const click = selector => loc(selector).click()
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
    await page.goto('http://localhost/index.html')
    await loc('.lg-welcome').waitFor()
    await loc('#flow[data-state=ready]').waitFor()
    await shot('inicio')
    await click('[data-setup]')
    await fill('dialog [name=name]', 'Atlas')
    await fill('dialog [name=workspace]', '~/Workspace/Atlas')
    await fill('dialog [name=repos]', 'atlas-app\natlas-api')
    await loc('dialog [name=botId]').selectOption(bot.id)
    await click('dialog button[type=submit]')
    await loc('.legion-profiles').waitFor()
    await shot('equipe')
    await loc('[name=de-pane]').selectOption('routes')
    await loc('.route-graph').first().waitFor()
    await shot('rotas', 1100)
    await click('#settingsTab')
    await loc('#landing').waitFor()
    await loc('#interval').selectOption('60')
    await loc('#activity').selectOption('closed')
    await shot('configuracao')
    await click('#flowTab')
    await click('[data-act=create]')
    await fill('#lg-create [name=title]', 'Sincronização offline dos convites')
    await fill('[name=criteria]', 'Não duplicar convites após reconexão.')
    await loc('#lg-create [name=stage]').selectOption('entrega')
    await click('#lg-create summary >> nth=0')
    await loc('#lg-create [name=local]').check()
    await click('#lg-create button')
    await loc('[data-act=start]').waitFor()
    await shot('simulacao')
    await click('[data-act=start]')
    await loc('.lg-title').waitFor()
    const store = new Store(folder)
    const [domain] = store.list()
    const [job] = store.jobs(domain.id)
    const live = inJob(store, domain.id, job.id, row => {
      row.runId = 'demo'
      row.state = 'running'
    })
    leadReport(store, domain.id, job.id, {
      stepId: 'plano',
      requestId: randomUUID(),
      version: live.version,
      outcome: 'passed',
      summary: 'Persistir a fila localmente, usar uma chave por convite e validar a reconexão.',
    })
    await click('#refresh')
    await loc('.lg-decision').waitFor()
    await shot('fluxo')
    await click('[data-act=approve]')
    await click('#lg-confirm [type=submit]')
    await loc('.lg-decision').waitFor({ state: 'detached' })
    assert.ok(store.job(domain.id, job.id).approval)
    await click('[data-act=view][data-value=graph]')
    await loc('[data-execution-graph] [data-graph-node]:visible').first().waitFor()
    await loc('[data-execution-graph] [data-graph-node="implementar"]:visible').click()
    await loc('[data-inspection] h3').waitFor()
    await shot('grafo', 1100)
    await click('[data-act=view][data-value=evidence]')
    await click('[data-act=markdown]')
    await click('[data-act=json]')
    assert.deepEqual(await page.evaluate(() => window.saved.map(s => s.split('.').at(-1))), ['md', 'json'])
    await click('[data-act=view][data-value=activity]')
    await shot('atividade')
    await page.reload()
    await loc('.lg-title').waitFor()
    assert.equal(await loc('[data-act=view][aria-pressed=true]').textContent(), 'Atividade')
    await click('#settingsTab')
    assert.equal(await loc('#interval').inputValue(), '60')
    assert.equal(await loc('#activity').inputValue(), 'closed')
    await click('#memoryPanel summary')
    await fill('#proposal [name=origin]', 'Arquitetura v1')
    await fill('#proposal [name=content]', 'Usar chave estável por convite.')
    await click('#proposal button')
    await click('[data-memory=approve]')
    await loc('#memoryRows')
      .getByText(/Aprovada/)
      .waitFor()
    await click('#flowTab')
    await click('[data-act=pause]')
    await click('#lg-confirm [type=submit]')
    await loc('[data-act=resume]').waitFor()
    await click('[data-act=resume]')
    await click('#lg-confirm [type=submit]')
    await loc('[data-act=pause]').waitFor()
    await click('[data-act=cancel]')
    await click('#lg-confirm [type=submit]')
    await loc('.lg-title [data-status=cancelled]').waitFor()
    await click('[data-act=back]')
    await click('[data-act=filter][data-value=closed]')
    await loc('[data-act=open]').waitFor()
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await shot('historico-claro', 360)
    for (const width of [260, 320, 390, 480, 720, 1024]) {
      await page.setViewportSize({ width, height: 720 })
      for (const selector of ['#settingsTab', '#flowTab', '#teamTab']) {
        await click(selector)
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          selector + ' ' + width
        )
      }
    }
    assert.deepEqual(errors, [])
    store.close()
    console.log('OK · criação, rotas, Fluxo, aprovação, grafo, retomada, memória, recuperação, histórico e temas')
  } catch (error) {
    console.error((await loc('body').innerText()).slice(-1000))
    if (output) await page.screenshot({ path: join(output, 'legion-erro.png'), fullPage: true })
    throw error
  }
} finally {
  app.dispose()
  await browser.close()
  await rm(tmp, { recursive: true, force: true })
}
