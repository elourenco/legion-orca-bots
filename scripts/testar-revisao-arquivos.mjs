import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const output = process.env.LEGION_PREVIEWS
const edits = process.env.LEGION_REVIEW_FIXTURE
  ? JSON.parse(await readFile(process.env.LEGION_REVIEW_FIXTURE, 'utf8'))
  : [
      { path: 'search.mjs', beforeHash: null, content: 'export const text = "<img src=x onerror=alert(1)>"\r\n'.repeat(90) },
      { path: 'search.test.mjs', beforeHash: null, content: '// teste\n' + 'a'.repeat(500) + '\n' },
    ]
try {
  if (output) await mkdir(output, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 606, height: 990 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost') return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><html lang="pt-BR" class="dark"><meta charset="utf-8"><link rel="stylesheet" href="/legion.css"><link rel="stylesheet" href="/desk.css"><dialog class="lg-dialog"></dialog></html>' })
    if (!/^\/(?:locales\/)?[A-Za-z0-9-]+\.(css|mjs)$/.test(url.pathname)) return route.abort()
    await route.fulfill({ path: join(process.cwd(), 'plugin', url.pathname), contentType: url.pathname.endsWith('.css') ? 'text/css' : 'application/javascript' })
  })
  await page.goto('http://localhost/')
  await page.evaluate(async edits => {
    const { showEditReview } = await import('/edit-review.mjs')
    const dialog = document.querySelector('dialog')
    dialog.onsubmit = e => { e.preventDefault(); throw Error('Unexpected submit') }
    window.preview = files => showEditReview(dialog, { version: 39, request: { title: 'Busca de convidados', repos: ['Atlas'] } }, { attempts: [] }, files)
    window.preview(edits)
  }, edits)
  const loc = selector => page.locator(selector)
  const pre = loc('.lg-source')
  const tab = index => loc('[data-file="' + index + '"]')
  const shot = async name => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))))
    if (output) await page.screenshot({ path: join(output, name + '.png') })
    assert(await page.evaluate(() => {
      const dialog = document.querySelector('dialog')
      const end = dialog.querySelector('.lg-review-end').getBoundingClientRect()
      return dialog.scrollWidth <= dialog.clientWidth + 1 && end.bottom <= innerHeight && end.top > 0
    }))
  }
  assert.equal(await pre.textContent(), edits[0].content)
  assert.equal(await pre.locator('img').count(), 0)
  assert.equal(await pre.evaluate(el => el.scrollTop), 0)
  await shot('modulo')
  const scroll = await pre.evaluate(el => { el.scrollTop = 120; return el.scrollTop })
  await tab(1).click()
  assert.equal(await pre.textContent(), edits[1].content)
  assert.equal(await pre.evaluate(el => el.scrollTop), 0)
  await shot('testes')
  await tab(0).click()
  assert.equal(await pre.evaluate(el => el.scrollTop), scroll)
  await loc('[data-wrap]').click()
  assert.equal(await pre.evaluate(el => getComputedStyle(el).whiteSpace), 'pre')
  await loc('[data-wrap]').click()
  await pre.evaluate(el => { el.scrollTop = 0 })
  await page.setViewportSize({ width: 320, height: 720 })
  await shot('estreito')
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.setViewportSize({ width: 1000, height: 810 })
  await shot('claro')
  await page.keyboard.press('Escape')
  assert.equal(await loc('dialog').isVisible(), false)
  await page.evaluate(() => window.preview([{ path: 't/<img>.txt', beforeHash: 'abc', content: '<script>bad()</script>\n'.repeat(3000) }]))
  assert.equal(await loc('dialog script, dialog img').count(), 0)
  assert.equal(await pre.textContent(), '<script>bad()</script>\n'.repeat(3000))
  assert.deepEqual(errors, [])
  console.log('OK · texto exato, abas, rolagem, quebra, 320 px, tema claro, Escape e conteúdo não confiável')
} finally {
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
}
process.exit()
