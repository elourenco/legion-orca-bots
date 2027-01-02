import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { projectMarkdown } from '../plugin/reader-markdown.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const plugin = fileURLToPath(new URL('../plugin', import.meta.url))
const output = process.env.LEGION_PREVIEWS
const origin = 'http://localhost'
const hash = body => createHash('sha256').update(body).digest('hex')
const target = (revision, kind, sequence) => ({ domainId: 'lab', jobId: 'demanda', revision, kind, sequence })
const spec = '# Objetivo\n\nEspecificação antiga.\n\n## Regras\n\n- Primeiro\n  - Aninhado\n\n1. Conferir\n2. Preservar\n\n' +
  '| Coluna | Valor |\n| --- | --- |\n| Exemplo | ✅ |\n\n~~~json\n{"modo":"leitura"}\n~~~\n\n' +
  '> Citação original\n\n![Figura](https://asset.invalid/figura.png) <em data-remoto="true">literal</em>\n\n' +
  Array.from({ length: 25 }, (_, i) => '## Seção ' + (i + 1) + '\n\nTexto da seção.\n\n').join('')
const large = '## Plano em partes\n\n' + ('Trecho com acentos e 🟢. '.repeat(31) + '\n\n').repeat(302) + 'Final do plano.'
const docs = (revision, kind, jobId = 'demanda') => {
  const body = revision === 1 ? (kind === 'spec' ? spec : large) : '## Plano atual\n\nRevisão ' + revision
  return { domainId: 'lab', jobId, revision, kind, body, sha256: hash(body), decision: {
    label: 'Implementar conforme versão ' + revision + '?', origin: 'Painel',
  } }
}
const metadata = (revision, kind) => ({
  kind, title: kind === 'spec' ? 'Especificação publicada' : 'Plano publicado', sha256: docs(revision, kind).sha256,
})
let bootstrap = target(1, 'spec', 1)
let blockedPart = false
let badHash = false
const canceled = []
const pending = new Map()
const calls = []
const errors = []
const comments = []
let chatUnavailable = false
let latestRevision = 24
let remote = 0
async function until(predicate) {
  for (let i = 0; i < 120; i++) {
    if (predicate()) return
    await sleep(10)
  }
  assert.ok(predicate(), 'A condição não foi observada a tempo.')
}

async function dispatch(name, input) {
  const ok = data => ({ ok: true, data })
  calls.push([name, input])
  if (name === 'profiles') return ok({ bots: [], version: 'test' })
  if (name === 'overview') return ok({ domains: [], hostLimit: 3 })
  if (name === 'documentNavigation') return ok(bootstrap)
  if (name === 'review.list') {
    const counts = {}
    for (const kind of ['spec', 'plan']) {
      const rows = comments.filter(comment => comment.kind === kind && comment.revision <= input.revision)
      counts[kind] = { open: rows.filter(row => !row.resolved).length, total: rows.length }
    }
    return ok({ comments: comments.filter(comment => comment.kind === input.kind && comment.revision <= input.revision),
      counts, latestRevision })
  }
  if (name === 'review.quote') {
    const { text, headings } = await projectMarkdown(docs(input.revision, input.kind).body)
    assert.equal(text.slice(input.offset, input.offset + input.quote.length), input.quote)
    assert.equal(text.slice(input.offset - input.before.length, input.offset), input.before)
    assert.equal(text.slice(input.offset + input.quote.length, input.offset + input.quote.length + input.after.length), input.after)
    assert.equal(headings.findLast(heading => heading.offset <= input.offset)?.section ?? 'Início', input.section)
    const id = 'C' + (comments.length + 1)
    const reference = id + ' · ' + input.section + ' · Versão ' + input.revision + '\n' + input.quote
    comments.push({ ...input, id, resolved: false, text: '', history: [] })
    return ok({ sent: !chatUnavailable, reference })
  }
  if (name === 'review.diff') {
    if (input.revision !== 24) return ok({ changes: null })
    const changes = [{ type: 'equal', text: '## Plano atual\n\nRevisão ' },
      { type: 'remove', text: '23' }, { type: 'add', text: '24' }]
    return ok({ previousRevision: 23, changes })
  }
  if (name === 'documentIndex') {
    if (input.jobId === 'legada') return ok({ title: 'Legada', versions: [] })
    const before = input.before ?? latestRevision + 1
    const versions = Array.from({ length: Math.min(20, before - 1) }, (_, i) => {
      const revision = before - 1 - i
      return { revision, version: revision, decisionId: 'dec-' + revision,
        documents: revision === 1 ? [metadata(revision, 'spec'), metadata(revision, 'plan')] : [metadata(revision, 'plan')] }
    })
    const last = versions.at(-1)?.revision
    return ok({ title: 'Demanda de teste', versions, nextBefore: last > 1 ? last : null })
  }
  if (name === 'documentRead') {
    const row = docs(input.revision, input.kind)
    if (badHash) row.body += '\nAlteração inválida.'
    if (input.revision !== 1 || input.kind !== 'plan') return ok(row)
    const json = JSON.stringify(row)
    const token = 'data-' + calls.length
    const count = Math.ceil(json.length / 65536)
    pending.set(token, { json, count })
    return { ok: true, transfer: token, count }
  }
  if (name === 'readChunk') {
    const row = pending.get(input.token)
    if (!row) return { ok: false, error: 'expired' }
    if (blockedPart) await sleep(250)
    if (input.index + 1 === row.count) pending.delete(input.token)
    return ok(row.json.slice(input.index * 65536, (input.index + 1) * 65536))
  }
  if (name === 'cancelTransfer') {
    canceled.push(input.token)
    pending.delete(input.token)
    return ok(true)
  }
  return { ok: false, error: 'unavailable' }
}

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
try {
  if (output) await mkdir(output, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 395, height: 740 } })
  const article = page.locator('#documentArticle')
  const pane = page.locator('#documentPane')
  const select = page.locator('#documentVersion')
  const nav = value => page.evaluate(detail => window.dispatchEvent(new CustomEvent('documentNavigate', { detail })), value)
  const section = text => article.getByRole('heading', { name: text, exact: true }).waitFor()
  const selectText = (locator, offset, length) => locator.evaluate((element, { offset, length }) => {
    const range = new Range()
    range.setStart(element.firstChild, offset)
    range.setEnd(element.firstChild, offset + length)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
  }, { offset, length })
  const scroll = top => pane.evaluate((el, value) => { el.scrollTop = value }, top)
  const top = () => pane.evaluate(el => el.scrollTop)
  page.on('pageerror', error => errors.push(error))
  await page.exposeFunction('invokeReader', dispatch)
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      remote++
      return route.abort()
    }
    const file = url.pathname.slice(1)
    if (!/^[\w-]+\.(html|mjs|css)$/.test(file)) return route.abort()
    return route.fulfill({
      path: join(plugin, file),
      contentType: file.endsWith('.mjs') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html',
    })
  })
  await page.addInitScript(() => {
    window.orca = {
      // Os testes conferem os textos em português, a língua-fonte do painel.
      locale: 'pt-BR',
      plugin: {
        request: (name, input) => window.invokeReader(name, input),
        on: (name, fn) => window.addEventListener(name, e => fn(e.detail)),
      },
      storage: {
        get: async key => JSON.parse(localStorage.getItem(key) || 'null'),
        set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)),
      },
    }
  })
  await page.goto(origin + '/index.html')
  await section('Objetivo')
  assert.equal(await page.title(), 'Legion')
  assert.equal(await select.inputValue(), '1')
  assert.equal(await select.locator('option[value="24"]').count(), 1)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'documentPane')
  assert.equal(await article.locator('table, blockquote, pre, ul ul, ol').count(), 5)
  assert.equal(await article.locator('img, iframe, link, a, [data-remoto]').count(), 0)
  assert.match(await article.textContent(), /<em data-remoto/)
  const projection = await projectMarkdown(spec)
  assert.equal(await page.locator('.readerRendered').textContent(), projection.text)
  const cite = page.getByRole('button', { name: 'Comentar no chat' })
  const specIntro = article.getByText('Especificação antiga.', { exact: true })
  await selectText(specIntro, 0, 13)
  await page.getByText('Ao clicar, a referência será enviada').waitFor()
  assert.equal(calls.filter(([name]) => name === 'review.quote').length, 0)
  await cite.dispatchEvent('click')
  assert.equal(calls.filter(([name]) => name === 'review.quote').length, 0)
  await cite.click()
  await page.getByText('Referência enviada. Escreva o comentário na conversa.').waitFor()
  await selectText(specIntro, 0, 13)
  await page.getByText('Ao clicar, a referência será enviada').waitFor()
  assert.equal(await page.getByText('Referência enviada. Escreva o comentário na conversa.').isVisible(), false)
  await cite.click()
  await page.getByText('Referência enviada. Escreva o comentário na conversa.').waitFor()
  assert.equal(comments[0].quote, comments[1].quote)
  assert.equal(comments[0].offset, comments[1].offset)
  assert.notEqual(comments[0].requestId, comments[1].requestId)
  assert.equal(comments[0].section, 'Objetivo')
  comments[0].text = 'Ajustar a gramática.'
  comments[1].text = 'Manter o significado.'
  comments[1].resolved = true
  comments[1].history = [{ action: 'resolve', at: Date.now(), text: 'Confirmado no chat.' }]
  await page.getByRole('button', { name: /^Comentários/ }).click()
  await page.getByText('Manter o significado.').waitFor()
  await page.getByRole('button', { name: 'Resolvidos 1' }).click()
  assert.equal(await page.getByText('Ajustar a gramática.').isVisible(), false)
  await page.getByText('Comentário de origem').click()
  assert.equal(await page.locator('#readerComments blockquote').textContent(), comments[1].quote)
  await page.getByRole('button', { name: 'Localizar trecho no documento' }).click()
  await page.getByText('Trecho de origem do comentário C2.').waitFor()
  await page.getByText('Histórico', { exact: true }).click()
  await page.getByText('Confirmado no chat.').waitFor()
  if (output) await page.screenshot({ path: join(output, 'revisao-comentarios-filtrados.png') })
  await page.getByRole('button', { name: /^Comentários/ }).click()
  assert.equal(remote, 0)
  if (output) await page.screenshot({ path: join(output, 'leitor-especificacao-claro.png') })
  const textSize = () => article.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  const normal = await textSize()
  await page.getByLabel('Leitura ampliada').click()
  assert.ok(await textSize() >= normal + 2, 'a leitura ampliada aumenta o texto')
  await page.getByLabel('Sumário').selectOption({ label: '  Seção 8' })
  assert.match(await page.evaluate(() => document.activeElement.textContent), /Seção 8/)
  assert.ok(await top() > 0)
  await page.getByLabel('Leitura ampliada').click()
  await page.getByRole('button', { name: 'Fonte' }).click()
  assert.equal(await article.locator('pre').textContent(), spec)
  await page.getByRole('button', { name: 'Fonte' }).click()
  await section('Objetivo')
  await scroll(405)
  await page.getByRole('tab', { name: 'Plano' }).click()
  await section('Plano em partes')
  assert.match(await article.textContent(), /Final do plano/)
  const planIntro = article.locator('p').first()
  await selectText(planIntro, 0, 15)
  await cite.click()
  await page.getByText('Referência enviada. Escreva o comentário na conversa.').waitFor()
  chatUnavailable = true
  await selectText(planIntro, 4, 17)
  await cite.click()
  await page.getByRole('button', { name: 'Copiar referência' }).waitFor()
  assert.match(await page.getByRole('textbox', { name: 'Referência para o chat' }).inputValue(), /C4 · Plano em partes · Versão 1/)
  assert.equal(comments[2].offset + 4, comments[3].offset)
  assert.equal(comments[2].kind, 'plan')
  chatUnavailable = false
  await scroll(675)
  await page.getByRole('tab', { name: 'Especificação' }).click()
  await section('Objetivo')
  assert.equal(await top(), 405)
  await page.locator('#documentSpec').press('ArrowRight')
  await section('Plano em partes')
  assert.equal(await top(), 675)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'documentPlan')
  await page.locator('#documentSpec').click()
  await section('Objetivo')
  await scroll(0)
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  if (output) await page.screenshot({ path: join(output, 'leitor-especificacao-escuro.png') })
  await page.locator('#documentPlan').click()
  await section('Plano em partes')
  await scroll(0)
  if (output) await page.screenshot({ path: join(output, 'leitor-plano-escuro.png') })

  // An old in-flight response, even from a bridge that ignores AbortSignal, cannot win.
  blockedPart = true
  await nav(target(1, 'plan', 2))
  await page.waitForFunction(() => document.getElementById('documentReader').ariaBusy === 'true')
  await until(() => pending.size > 0)
  await nav(target(24, 'plan', 4))
  await nav(target(1, 'spec', 3))
  await section('Plano atual')
  assert.equal(await select.inputValue(), '24')
  await page.getByRole('button', { name: 'Comparar versões' }).click()
  const comparison = page.locator('#readerComparison')
  await comparison.getByText('v23 → v24 · Adições sublinhadas. Remoções tachadas.').waitFor()
  assert.equal(await comparison.locator('del').textContent(), '23')
  assert.equal(await comparison.locator('ins').textContent(), '24')
  assert.equal(await comparison.locator('pre').textContent(), '## Plano atual\n\nRevisão 2324')
  assert.equal(await article.isVisible(), false)
  if (output) await page.screenshot({ path: join(output, 'revisao-comparacao.png') })
  await page.getByRole('button', { name: 'Comparar versões' }).click()
  await section('Plano atual')
  await until(() => canceled.length > 0)
  assert.equal(pending.size, 0)
  assert.equal(await page.locator('#documentSpec').isVisible(), false)
  await select.selectOption('earlier')
  await select.locator('option[value="4"]').waitFor({ state: 'attached' })
  await select.selectOption('1')
  await section('Plano em partes')
  await article.getByText('Decisão desta versão').click()
  assert.equal(await article.getByText('Implementar conforme versão 1?').isVisible(), true)

  // The last local tab survives even when the worker returns a consumed link.
  bootstrap = target(24, 'plan', 4)
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('reader-view-v1'))?.target?.revision === 1)
  await page.reload()
  await section('Plano em partes')
  assert.equal(await select.inputValue(), '1')
  // A new card wins after reload; a consumed card never reopens the closed reader.
  bootstrap = target(1, 'spec', 5)
  await page.reload()
  await section('Objetivo')
  await page.getByRole('button', { name: 'Fluxo' }).click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('reader-view-v1'))?.target === null)
  await page.reload()
  await page.locator('#flow').waitFor()
  await page.waitForFunction(() => document.getElementById('documentReader').hidden)
  await page.locator('#deliveries').evaluate(el => el.dispatchEvent(new CustomEvent('legion:documents', {
    detail: { domainId: 'lab', jobId: 'legada' },
  })))
  await page.getByRole('status').getByText(/resumo original no Fluxo/).waitFor()
  await page.getByRole('button', { name: 'Fluxo' }).click()
  // O atalho do Fluxo pede o documento pelo tipo: abre a versão vigente já no plano, não a última leitura.
  await page.locator('#deliveries').evaluate(el => el.dispatchEvent(new CustomEvent('legion:documents', {
    detail: { domainId: 'lab', jobId: 'demanda', kind: 'plan' },
  })))
  await page.locator('#documentPlan[aria-selected=true]').waitFor()
  await section('Plano atual')
  await page.getByRole('button', { name: 'Fluxo' }).click()

  badHash = true
  await nav(target(24, 'plan', 6))
  await page.getByText(/Falha na verificação de integridade/).waitFor()
  assert.equal(await article.isVisible(), false)
  badHash = false
  await page.getByRole('button', { name: 'Tentar novamente' }).click()
  await section('Plano atual')
  latestRevision = 25
  await select.locator('option[value="25"]').waitFor({ state: 'attached' })
  assert.equal(await select.inputValue(), '24')
  assert.deepEqual(errors, [])
  assert.equal(remote, 0)
  console.log('Leitor: navegação, seleção exata e envio explícito, comentários e histórico, fallback, diff, versão publicada, integridade e cancelamento.')
} finally {
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
}
process.exit()
