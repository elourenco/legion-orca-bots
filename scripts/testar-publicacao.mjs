import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost') return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><html lang="pt-BR" class="dark"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/legion.css"><link rel="stylesheet" href="/desk.css"><link rel="stylesheet" href="/publication.css"><main></main></html>' })
    if (!/^\/[a-z-]+\.(css|mjs)$/.test(url.pathname)) return route.abort()
    await route.fulfill({ path: join(process.cwd(), 'plugin', url.pathname), contentType: url.pathname.endsWith('.css') ? 'text/css' : 'application/javascript' })
  })
  await page.goto('http://localhost/')
  await page.evaluate(async () => {
    const { mountPublication } = await import('/publication-ui.mjs')
    const job = {
      id: 'fixture',
      revision: 'a',
      publication: {
        phase: 'review', comments: [], seen: [],
        repos: ['bff', 'app'].map(repo => ({
          repo, branch: 'feature/teste', base: 'main', tree: repo,
          files: [{ path: 'src/main.ts', diff: '@@ -1,1 +1,1 @@\n-console.log("foo")\n+console.log("bar")' }],
          groups: [],
          variants:[{template:'Alteração',summary:'Resumo inicial '+repo,body:'## Contexto\nResumo inicial '+repo},
            {template:'Correção',summary:'Resumo inicial '+repo,body:'## Contexto\nResumo inicial '+repo+'\n\n## Regressão\nValidar'}],
          pr: { template:'Alteração', title: 'Título de ' + repo, summary: 'Resumo inicial ' + repo,
            body: '## Contexto\n\nResumo inicial ' + repo + '\n\n## Testes\n\n- Teste unitário', draft: true },
        })),
      },
    }
    const publication = job.publication
    mountPublication(document.querySelector('main'), { getJob: () => job, command: async (action, input) => {
      if (action === 'draft') window.savedDraft = input
      if (action === 'seen') publication.seen.push(input)
      if (action === 'comment') publication.comments.push(input)
      if (action === 'approve') publication.phase = 'commit'
      if (action === 'commit') {
        if (!input.repos.every(repo => repo.groups.length === 0)) throw Error('Unexpected group')
        publication.phase = 'push'
      }
      if (action === 'push') publication.phase = 'pr'
      if (action === 'pr') {
        window.lastRequest = input
        publication.repos.forEach((repo, index) => {
          repo.receipt = { number: index + 1, url: 'https://github.com/example/repo/pull/' + (index + 1) }
        })
        publication.phase = 'done'
      }
      return job
    } })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  assert.equal(await button('Aprovar revisão').isDisabled(), true)
  await button('Comentar na linha 1').click()
  await page.getByRole('textbox', { name: 'Comentário' }).fill('Rever')
  await button('Confirmar').click()
  await page.getByText('Rever', { exact: true }).waitFor()
  await button('Marcar como visto').click()
  assert.equal(await button('Aprovar revisão').isDisabled(), true)
  await button('src/main.ts').last().click()
  await button('Marcar como visto').click()
  await button('Aprovar revisão').click()
  await button('Confirmar').click()
  await button('Autorizar commits').click()
  await button('Confirmar').click()
  await button('Autorizar push').click()
  await button('Confirmar').click()
  await page.locator('[data-template]').first().selectOption('1')
  await button('Trocar template').click()
  await button('Visualizar').first().click()
  await page.getByText('Regressão',{exact:true}).waitFor()
  const tab = name => page.getByRole('tab', { name, exact: true })
  await tab('Editar').click()
  await page.getByLabel('Título do PR').fill('Título revisado')
  await page.getByLabel('Conteúdo completo em Markdown').fill('## Contexto\n\nResumo editado.\n\n## Testes\n\n- Teste manual')
  await tab('Visualizar').click()
  await page.getByText('Teste manual', { exact: true }).waitFor()
  await button('Salvar alterações').click()
  assert.equal(await page.getByRole('textbox', { name: 'Resumo' }).first().inputValue(), 'Resumo editado.')
  assert.equal(await page.getByRole('textbox', { name: 'Resumo' }).last().inputValue(), 'Resumo inicial app')
  assert.equal(await page.evaluate(()=>window.savedDraft.pr.template),'Correção')
  await button('Autorizar PRs').click()
  await button('Confirmar').click()
  await page.getByRole('heading', { name: 'Entrega concluída' }).waitFor()
  assert.match(await page.evaluate(() => window.lastRequest.repos[0].pr.body), /Teste manual/)
  assert.deepEqual(errors, [])
  console.log('Revisão e publicação verificadas no Chromium')
} finally {
  await browser.close()
}
