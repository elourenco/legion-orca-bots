// Consulta no painel: a leitura, a cena que recolhe quando a resposta chega, copiar e criar entrega.
// Uso: PLAYWRIGHT_MODULE=… PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=… [LEGION_PREVIEWS=pasta] node scripts/testar-consulta.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution, strategy } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { jobSummary, sanitize } from '../plugin/observability.mjs'
import { Store } from '../plugin/store.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = process.env.LEGION_PREVIEWS
const css = (await readFile('plugin/index.html', 'utf8')).match(/<link rel="stylesheet"[^>]*>/g).join('')
const store = new Store(':memory:')
const domain = store.saveDomain(await newDomain({ name: 'Loja', workspace: '/tmp/legion-consulta', repos: ['loja-app', 'loja-api'] },
  { id: 'lead', name: 'Legion', agent: 'claude' }), randomUUID())
const wire = job => ({ ...sanitize(job), hasChat: true })
function consult(report) {
  const { id } = createExecution(store, { domainId: domain.id, domainRevision: domain.revision, requestId: randomUUID(), source: 'chat', chatId: randomUUID(),
    demand: { stage: 'consulta', title: 'Como a loja está organizada', repos: ['loja-app'] } })
  const reading = inJob(store, domain.id, id, job => Object.assign(job, { runId: 'run-' + id, state: 'running', createdAt: Date.now() - 22_000 }))
  leadReport(store, domain.id, id, { stepId: reading.nodes.find(n => n.profileId === 'orchestrator').id, version: reading.version, requestId: randomUUID(), outcome: 'passed', ...report })
  return { reading: wire(reading), done: wire(store.job(domain.id, id)), rows: [reading, store.job(domain.id, id)].map(jobSummary) }
}
const full = consult({ summary: 'É uma SPA React/Vite, separada em telas, componentes e módulos por domínio.', answer: {
  sections: [
    { title: 'Onde fica', rows: [{ label: 'Telas', text: '`src/pages`' }, { label: 'Interface', text: '`src/components`' }, { label: 'Domínios', text: '`src/core/modules`' }] },
    { title: 'De onde vêm os dados', rows: [{ label: 'API', text: 'A maioria dos domínios' }, { label: 'Serviço de busca', text: 'O catálogo' }, { label: 'Banco direto', text: 'Modelos, vitrine e parte dos tipos de produto e do acesso' }] },
  ],
  attention: [{ text: 'As telas de modelos existem sem rota em `App.tsx`.', request: 'Criar a rota das telas de modelos em `App.tsx`' }] } })
const plain = consult({ summary: 'SPA React/Vite organizada em telas, componentes e módulos por domínio. A maioria dos domínios usa a API, o catálogo usa o serviço de busca, e modelos, vitrine e parte dos tipos de produto usam o banco direto. As telas de modelos existem sem rota em App.tsx.' })

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const errors = []
async function panel(sample, { theme = 'dark', width = 420, motion = 'reduce', start = 'done' } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: motion })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (file === 'v.html') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="pt-BR" class="${theme}"><meta charset="utf-8">${css}<body><main><section id="flow"><div id="deliveries"></div></section></main></body></html>` })
    return readFile('plugin/' + file).then(body => route.fulfill({ body, contentType: file.endsWith('mjs') ? 'application/javascript' : 'text/css' }), () => route.abort())
  })
  // A prévia é a do próprio Legion, com o pedido que o formulário montou.
  await page.exposeFunction('plan', demand => JSON.parse(JSON.stringify(strategy(domain, demand))))
  await page.addInitScript(({ sample, start }) => {
    window.calls = []
    window.job = sample[start]
    const answers = { delivery: () => window.job, radar: () => [], deliveries: () => ({ items: [], recent: [], sessions: { limit: 3, used: 0, team: 0, teamLimit: 3 } }), openLeadChat: () => true, plan: input => window.plan(input.demand) }
    window.orca = { locale: 'pt-BR', storage: { get: async () => null, set: async () => {} }, plugin: { on() {}, request: async (name, input) => {
      window.calls.push([name, input])
      return answers[name] ? { ok: true, data: await answers[name](input) } : { ok: false, error: 'context' }
    } } }
  }, { sample, start })
  await page.goto('http://localhost/v.html')
  await page.evaluate(async ([value, jobId]) => {
    const { mountDeliveries } = await import('./deliveries.mjs')
    window.flow = mountDeliveries(document.getElementById('deliveries'), { domain: value, landing: 'list', feedback(text) { window.said = text }, automatic: () => true, onSync() {}, initialView: { jobId } })
  }, [{ ...domain, botName: 'Legion' }, sample.done.id])
  await page.locator('.ds-stage').waitFor()
  return page
}
const shot = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' passa da largura')
  if (output) await page.screenshot({ path: join(output, 'consulta-' + name + '.png'), fullPage: true })
}

try {
  if (output) await mkdir(output, { recursive: true })
  await Promise.all([async () => {
    const page = await panel(full)
    assert.equal(await page.locator('.lg-title').count(), 1, 'o título aparece uma vez')
    assert.match(await page.locator('.cq-title').innerText(), /Como a loja está organizada\s+Respondida em 22 s · loja-app/)
    assert.equal(await page.locator('.cq dl > div').count(), 6)
    const [scene, title, lead] = await Promise.all(['.ds-stage', '.cq-title', '.cq-lead'].map(s => page.locator(s).boundingBox()))
    assert.ok(scene.width <= 130 && scene.x < title.x && lead.y > title.y + title.height)
    await shot(page, 'completa')
    await page.getByRole('button', { name: 'Copiar resposta' }).click()
    await page.locator('.cq-copy[data-copied]').waitFor()
    await page.getByRole('button', { name: 'Continuar no chat' }).click()
    assert.ok((await page.evaluate(() => window.calls)).some(([name, input]) => name === 'openLeadChat' && input.jobId))
    // O achado vira um pedido preenchido. Nada é enviado sem a pessoa.
    await page.getByRole('button', { name: /Criar entrega/ }).click()
    assert.equal(await page.locator('[name=title]').inputValue(), 'Criar a rota das telas de modelos em App.tsx')
    assert.equal(await page.locator('[name=description]').inputValue(), 'As telas de modelos existem sem rota em `App.tsx`.')
    assert.equal(await page.locator('[name=source]').inputValue(), 'Consulta “Como a loja está organizada”')
    assert.deepEqual(await page.locator('[name=repo]:checked').evaluateAll(all => all.map(el => el.value)), ['loja-app'])
    assert.ok(!(await page.evaluate(() => window.calls)).some(([name]) => name === 'start'))
    await page.locator('.lg-compose-preview').waitFor()
    await shot(page, 'criar')
  }, async () => {
    await shot(await panel(full, { theme: 'light' }), 'clara')
    await shot(await panel(full, { width: 300 }), 'estreita')
    await shot(await panel(full, { width: 900 }), 'larga')
  }, async () => {
    const page = await panel(plain)
    assert.equal(await page.locator('.cq section').count(), 0)
    assert.match(await page.locator('.cq-lead').innerText(), /sem rota em App\.tsx/)
    await shot(page, 'antiga')
    // A resposta mantém as abas à vista, e o Resumo traz o cabeçalho completo.
    assert.equal(await page.locator('.lg-detail-tabs [data-value=monitor][aria-pressed=true]').count(), 1)
    await page.locator('.lg-detail-tabs [data-value=summary]').click()
    await page.locator('.lg-title [data-status=done]').waitFor()
    await shot(page, 'detalhes')
  }, async () => {
    const page = await panel(full, { motion: 'no-preference', start: 'reading' })
    await page.getByText('Lendo o projeto para responder').waitFor()
    const before = await page.locator('.ds-stage').boundingBox()
    await page.evaluate(done => { window.stage = document.querySelector('.ds-stage'); window.job = done; void window.flow.refresh(true) }, full.done)
    await page.locator('.cq-hero[data-replied]').waitFor()
    assert.ok(await page.evaluate(() => window.stage === document.querySelector('.ds-stage')), 'a cena é a mesma, sem recomeçar')
    // Metade do movimento ainda é a cena grande, com a resposta escondida.
    const held = await page.evaluate(() => {
      const motion = window.stage.getAnimations().find(a => a.effect.getTiming().duration === 1700)
      motion.currentTime = 500
      return [window.stage.getBoundingClientRect().width, Number(getComputedStyle(document.querySelector('.cq-lead')).opacity)]
    })
    assert.ok(Math.abs(held[0] - before.width) < 3 && held[1] < .1, JSON.stringify([held, before.width]))
    if (output) for (const at of [500, 1150, 1500]) {
      await page.evaluate(time => { for (const a of document.getAnimations()) if (!a.animationName || time < 0) { a.pause(); a.currentTime = time } }, at)
      await page.screenshot({ path: join(output, `consulta-transicao-${at}.png`) })
    }
    await page.evaluate(() => { for (const a of document.getAnimations()) if (!a.animationName) a.finish() })
    assert.ok((await page.locator('.ds-stage').boundingBox()).width <= 130)
    // Uma leitura repetida não refaz a transição.
    await page.evaluate(() => window.flow.refresh(true))
    assert.equal(await page.evaluate(() => window.stage.getAnimations().some(a => a.effect.getTiming().duration === 1700)), false)
  }].map(run => run()))
  assert.deepEqual(errors, [])
  console.log('OK · resposta em partes, consulta antiga, cópia, entrega a partir do achado e transição da cena')
} finally {
  store.close()
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
}
process.exit()
