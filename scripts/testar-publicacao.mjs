import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost') return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><html lang="pt-BR" class="' + (process.env.LEGION_TEMA ?? 'dark') + '"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/legion.css"><link rel="stylesheet" href="/desk.css"><link rel="stylesheet" href="/publication.css"><main></main></html>' })
    if (!/^\/(?:locales\/)?[A-Za-z0-9-]+\.(css|mjs)$/.test(url.pathname)) return route.abort()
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
      if (action === 'draft') { window.savedDraft = input; publication.repos.find(repo => repo.repo === input.repo).pr = input.pr }
      if (action === 'skip') publication.repos.find(repo => repo.repo === input.repo).skipped = input.skipped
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
  const shot = async name => process.env.LEGION_PREVIEWS && await page.waitForTimeout(450).then(() => page.screenshot({ path: join(process.env.LEGION_PREVIEWS, name + '.png') }))
  // Depois da aprovação, o código continua legível em cada etapa, abaixo da ação, só para consulta. Os ajustes ficam na aba de revisão.
  const code = async name => {
    await page.getByRole('heading', { name: 'O que mudou' }).waitFor()
    await shot(name)
    assert.equal(await page.locator('.lg-pub-reader').count(), 0)
    await page.locator('.lg-pub-file .lg-pub-toggle').first().click()
    await page.getByText('console.log("bar")').waitFor()
    assert.equal(await page.locator('.lg-pub-seen, [data-pub=witness]').count(), 0)
    assert.equal(await page.locator('[data-pub=line], [data-pub=edit], [data-pub=adjust], .lg-pub-findings').count(), 0)
    await button('Arquivos').click()
    // O que falta decidir vem antes do que já foi lido.
    assert.ok(await page.evaluate(() => document.querySelector('.lg-pub-intro').getBoundingClientRect().top < document.querySelector('.lg-pub-changes').getBoundingClientRect().top))
  }
  const button = name => page.getByRole('button', { name, exact: true })
  assert.equal(await button('Aprovar revisão').isDisabled(), true)
  // Painel estreito: a lista vem primeiro, e o arquivo aberto ocupa a tela.
  assert.equal(await page.locator('.lg-pub-reader').isVisible(), false)
  await shot('1-revisao')
  const row = index => page.locator('.lg-pub-file .lg-pub-toggle').nth(index)
  await row(0).click()
  assert.equal(await page.locator('.lg-pub-index').isVisible(), false)
  await button('Comentar na linha 1').click()
  await page.getByRole('textbox', { name: 'Comentário' }).fill('Rever')
  await button('Confirmar').click()
  await page.getByText('Rever', { exact: true }).waitFor()
  await shot('1-leitura')
  // Marcar já abre o próximo. No último, a lista volta com a aprovação liberada.
  await button('Visto e próximo').click()
  await page.getByText('2 de 2', { exact: true }).waitFor()
  await button('Marcar como visto').click()
  await page.locator('.lg-pub-index').waitFor()
  await button('Aprovar revisão').click()
  await button('Confirmar').click()
  // Em um passo, tudo o que vai sair aparece junto. O passo a passo continua a um toque.
  await page.getByRole('heading', { name: 'Publicar a entrega' }).waitFor()
  assert.equal(await page.locator('.lg-pub-timeline li').count(), 3)
  await code('2-publicar')
  await button('Passo a passo').click()
  await code('2-commits')
  await button('Autorizar commits').click()
  await button('Confirmar').click()
  await code('3-push')
  await button('Autorizar push').click()
  await button('Confirmar').click()
  await code('4-pr')
  // Compacto para conferir. Editar abre o card completo, e cancelar não guarda nada.
  const card = index => page.locator('.lg-pr').nth(index), field = name => page.getByRole('textbox', { name })
  assert.equal(await page.locator('.lg-pr textarea, .lg-pr input').count(), 0)
  const small = (await card(0).boundingBox()).height
  await card(0).getByRole('button', { name: 'Editar' }).click()
  await page.waitForTimeout(400)
  assert.ok((await card(0).boundingBox()).height > small * 2)
  assert.equal(await button('Autorizar PRs').count(), 0)
  assert.equal(await button('Salvar alterações').isDisabled(), true)
  await page.getByRole('combobox', { name: 'Template' }).selectOption('Correção')
  assert.match(await field('Conteúdo completo em Markdown').inputValue(), /Resumo inicial bff\n\n## Regressão/)
  await shot('4-pr-editando')
  await page.getByRole('tab', { name: 'Visualizar' }).click()
  await page.getByText('Regressão', { exact: true }).waitFor()
  await shot('4-pr-previa')
  await button('Cancelar').click()
  await page.getByText('Resumo inicial bff', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.savedDraft), undefined)
  await card(0).getByRole('button', { name: 'Editar' }).click()
  await page.getByRole('textbox', { name: 'Título' }).fill('Título revisado')
  await page.getByRole('combobox', { name: 'Template' }).selectOption('Correção')
  await field('Conteúdo completo em Markdown').fill('## Contexto\n\nResumo **editado**.\n\n## Testes\n\n- Teste manual')
  // O resumo acompanha a troca de modelo, e voltar devolve o texto que a pessoa escreveu.
  await page.getByRole('combobox', { name: 'Template' }).selectOption('Alteração')
  assert.match(await field('Conteúdo completo em Markdown').inputValue(), /Resumo \*\*editado\*\*/)
  await page.getByRole('combobox', { name: 'Template' }).selectOption('Correção')
  assert.match(await field('Conteúdo completo em Markdown').inputValue(), /Teste manual/)
  await field('Conteúdo completo em Markdown').press('ControlOrMeta+Enter')
  await page.getByText('Resumo editado.', { exact: true }).waitFor()
  await page.getByText('Título revisado', { exact: true }).waitFor()
  await page.getByText('Resumo inicial app', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.savedDraft.pr.template), 'Correção')
  // Excluir tira o PR da entrega e pode ser desfeito.
  await card(1).getByRole('button', { name: 'Excluir' }).click()
  await page.getByText('Este PR não será criado. A branch continua no remoto.').waitFor()
  await shot('4-pr-excluido')
  await card(0).getByRole('button', { name: 'Excluir' }).click()
  await button('Concluir sem PR').click()
  await page.getByText('Nenhum PR será criado. Os commits continuam na branch, no remoto.').waitFor()
  await button('Cancelar').click()
  await card(0).getByRole('button', { name: 'Restaurar' }).click()
  await card(1).getByRole('button', { name: 'Restaurar' }).click()
  await page.getByText('Este PR não será criado', { exact: false }).waitFor({ state: 'detached' })
  await button('Autorizar PRs').click()
  await button('Confirmar').click()
  await page.getByRole('heading', { name: 'Entrega concluída' }).waitFor()
  await code('5-concluida')
  assert.match(await page.evaluate(() => window.lastRequest.repos[0].pr.body), /Teste manual/)
  // Um só repositório: as três ações ficam no próprio card.
  await page.evaluate(async () => {
    const { mountPublication } = await import('/publication-ui.mjs')
    document.body.innerHTML = '<main></main>'
    const job = { id: 'unico', revision: 'c', publication: { phase: 'pr', comments: [], seen: [], repos: [{ repo: 'convites', branch: 'feature/contar-convites-sem-resposta-no-resumo', base: 'main', tree: 'x', files: [], groups: [],
      variants: [{ template: 'Legion · alteracao.md', summary: 'Resumo', body: '## Contexto\nResumo' }, { template: 'Legion · correcao.md', summary: 'Resumo', body: '## Causa\nResumo' }],
      pr: { title: 'Contar convites pendentes no resumo', template: 'Legion · alteracao.md', draft: true, summary: 'O resumo passa a informar quantos convites ainda estão sem resposta, sem mudar os totais que já existiam para quem confirmou ou recusou.',
        body: '## Contexto\n\nO resumo passa a informar quantos convites ainda estão sem resposta, sem mudar os totais que já existiam para quem confirmou ou recusou.\n\n## Mudanças\n\n- src/convites.js\n- test/convites.test.js\n\n## Validação\n\n5 de 5 testes passaram.' } }] } }
    job.reviewRounds = [{source:'pull-request',comments:[
      {repo:'convites',kind:'thread',pointId:'T1',text:'Tratar também o total vazio.',author:'Revisor'},
      {repo:'convites',kind:'thread',pointId:'T2',text:'Alterar o título.',author:'Revisor'},
    ]}]
    window.unico = []
    mountPublication(document.querySelector('main'), { getJob: () => job, command: async (action, input) => {
      window.unico.push([action, input])
      const [repo] = job.publication.repos
      if (action === 'skip') repo.skipped = input.skipped
      if (action === 'publish') { await new Promise(resolve => setTimeout(resolve, 900)); job.publication.phase = 'done' }
      return job
    } })
  })
  assert.deepEqual(await card(0).locator('footer button').allTextContents(), ['Excluir', 'Editar'])
  assert.ok((await card(0).boundingBox()).height < 270, 'o card precisa caber em pouco espaço')
  await shot('4-pr-unico')
  await card(0).getByRole('button', { name: 'Editar' }).click()
  await shot('4-pr-unico-editando')
  await page.keyboard.press('Escape')
  await page.locator('[data-key="review-answers"] summary').click()
  assert.equal(await page.locator('[data-reopen]').first().isVisible(), false)
  await page.locator('[data-answer]').first().fill('Corrigi e cobri o total vazio.')
  await page.locator('[data-resolve]').first().check()
  await page.locator('[data-reopen]').first().check()
  await page.locator('[data-answer]').last().fill('Mantive o título conforme o requisito.')
  const replies = page.locator('[data-key="review-answers"]')
  await page.locator('[data-resolve]').first().focus()
  await page.keyboard.press('Space')
  assert.equal(await page.locator('[data-resolve]').first().isChecked(), false)
  assert.equal(await page.locator('[data-reopen]').first().isChecked(), false)
  await page.locator('[data-resolve]').first().check()
  await page.locator('[data-reopen]').first().check()
  const originalTheme = await page.locator('html').getAttribute('class')
  for (const [width, theme] of [[320, 'light'], [400, 'dark']]) {
    await page.emulateMedia({reducedMotion:width === 320 ? 'reduce' : 'no-preference'})
    await page.setViewportSize({width, height:900})
    await page.evaluate(theme => document.documentElement.className = theme, theme)
    await replies.evaluate(el => el.scrollIntoView({block:'center'}))
    assert.ok(await replies.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.LEGION_PREVIEWS) await replies.screenshot({
      path:join(process.env.LEGION_PREVIEWS, 'review-' + width + '.png'), animations:'disabled'
    })
  }
  await page.evaluate(theme => document.documentElement.className = theme, originalTheme)
  await shot('respostas-review')
  await button('Publicar').click()
  assert.equal(await page.locator('.lg-pub-rail').getAttribute('data-busy'), 'true')
  await shot('4-pr-unico-criando')
  await page.getByRole('heading', { name: 'Entrega concluída' }).waitFor()
  assert.equal((await page.evaluate(() => window.unico)).at(-1)[0], 'publish')
  assert.deepEqual(await page.evaluate(() => window.unico.at(-1)[1].answers),[
    {id:'T1',repo:'convites',body:'Corrigi e cobri o total vazio.',resolve:true,reopen:true},
    {id:'T2',repo:'convites',body:'Mantive o título conforme o requisito.',resolve:false,reopen:false},
  ])
  assert.equal((await page.evaluate(() => window.unico)).at(-1)[1].repos[0].pr.title, 'Contar convites pendentes no resumo')
  // Entrega grande: 24 arquivos, um deles com 1.500 linhas novas.
  await page.evaluate(async () => {
    const { mountPublication } = await import('/publication-ui.mjs')
    document.body.innerHTML = '<main></main>'
    const folders = ['src/modules/invites/services', 'src/modules/payments/checkout', 'apps/web/components/dashboard', 'test/integration']
    const files = Array.from({ length: 24 }, (_, index) => {
      const size = index === 1 ? 1500 : 40 + index * 9
      return { path: folders[index % 4] + '/arquivo-com-nome-longo-' + (index + 1) + (index % 4 === 3 ? '.test.ts' : '.ts'),
        diff: (index % 5 ? '' : 'new file mode 100644\n') + '@@ -1,2 +1,' + (size + 1) + ' @@\n-export const antigo = true\n' +
          Array.from({ length: size }, (_, line) => '+  const valor' + line + ' = calcular(entrada, { linha: ' + line + ' })').join('\n') + '\n }' }
    })
    window.arquivos = files
    const publication = { phase: 'review', comments: [], seen: [], repos: [{ repo: 'app', branch: 'feature/grande', base: 'main', tree: 'x', files, groups: [], pr: { title: 'Grande', summary: 'Resumo', body: 'Resumo', draft: true } }] }
    const job = { id: 'grande', revision: 'b', publication }
    window.abas = 0
    window.vista = mountPublication(document.querySelector('main'), { getJob: () => job, nativeDiff: true, command: async (action, input) => {
      if (action === 'seen') publication.seen = [...publication.seen.filter(item => item.path !== input.path), ...(input.seen ? [input] : [])]
      if (action === 'tab') window.abas++
      return job
    } })
    window.etapa = phase => { publication.phase = phase; window.vista.update(job) }
  })
  const rows = page.locator('.lg-pub-file')
  assert.equal(await rows.count(), 24)
  assert.ok((await rows.first().boundingBox()).height < 44, 'a linha do arquivo deve ser compacta')
  await shot('6-grande-lista')
  await page.getByRole('searchbox', { name: 'Filtrar arquivos' }).pressSequentially('-24')
  assert.equal(await rows.count(), 1)
  await page.getByRole('searchbox', { name: 'Filtrar arquivos' }).fill('')
  await rows.nth(1).locator('.lg-pub-toggle').click()
  await page.getByText('2 de 24', { exact: true }).waitFor()
  assert.equal(await page.locator('.lg-pub-row').count(), 500)
  await button('Mostrar mais 500 linhas').click()
  assert.equal(await page.locator('.lg-pub-row').count(), 1000)
  // No meio de um arquivo longo, o nome e a ação continuam na tela.
  await page.evaluate(() => scrollTo(0, 6000))
  for (const part of ['.lg-pub-filename', '[data-pub=witness]']) {
    const box = await page.locator(part).boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= 900, part + ' saiu da tela')
  }
  await shot('7-grande-leitura')
  await button('Visto e próximo').click()
  await page.getByText('3 de 24', { exact: true }).waitFor()
  assert.ok((await page.locator('.lg-pub-reader').boundingBox()).y >= 0, 'o próximo arquivo deve abrir do começo')
  await button('Arquivos').click()
  await button('Só não vistos').click()
  assert.equal(await rows.count(), 23)
  await button('Abrir em aba').click()
  assert.equal(await page.evaluate(() => window.abas), 1)
  await page.setViewportSize({ width: 1240, height: 900 })
  assert.equal(await page.locator('.lg-pub-index').isVisible() && await page.locator('.lg-pub-reader').isVisible(), true)
  // A barra de aprovação não pode cobrir a ação do arquivo.
  await page.locator('[data-pub=witness]').click({ trial: true })
  const [action, bar] = await Promise.all(['[data-pub=witness]', '.lg-pub-page > .lg-pub-review > .lg-pub-actions'].map(part => page.locator(part).boundingBox()))
  assert.ok(action.y + action.height <= bar.y + 2, 'a aprovação cobre o Visto e próximo')
  await shot('8-grande-ampliada')
  // Depois da revisão, a lista longa fica recolhida para não empurrar a ação da etapa.
  await page.setViewportSize({ width: 400, height: 900 })
  await page.evaluate(() => window.etapa('pr'))
  assert.equal(await rows.count(), 0)
  await shot('9-grande-pr')
  await button('Ver código').click()
  assert.equal(await rows.count(), 24)
  // Aba central: o arquivo .legion escolhe a entrega, e a página inteira é a revisão.
  const aba = await browser.newPage({ viewport: { width: 1320, height: 900 } })
  aba.on('pageerror', error => errors.push(error.message))
  await aba.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'http://localhost' || !/^\/(?:locales\/)?[A-Za-z0-9-]+\.(css|mjs|html)$/.test(pathname)) return route.abort()
    await route.fulfill({ path: join(process.cwd(), 'plugin', pathname) })
  })
  await aba.addInitScript(({ files, tema }) => {
    const domainId = '11111111-2222-4333-8444-555555555555', jobId = '66666666-7777-4888-8999-000000000000'
    const real = { path: 'src/modules/invites/services/invite-summary.ts', diff: `diff --git a/x b/x
@@ -1,14 +1,19 @@ export class InviteSummary
 import { Invite } from '../entities/invite'
${' '}
-// Conta as respostas de uma lista de convites.
+/** Conta as respostas de uma lista de convites, com os pendentes. */
 export class InviteSummary {
-  static from(invites: Invite[]): Summary {
-    const confirmed = invites.filter(invite => invite.answer === 'yes').length
-    const declined = invites.filter(invite => invite.answer === 'no').length
-    return { total: invites.length, confirmed, declined }
+  static from(invites: readonly Invite[]): Summary {
+    const confirmed = invites.filter(invite => invite.answer === 'sim').length
+    const declined = invites.filter(invite => invite.answer === 'nao').length
+    // Sem resposta, o convite continua pendente.
+    const pending = invites.length - confirmed - declined
+    return { total: invites.length, confirmed, declined, pending }
   }
 }` }
    const job = window.job = { id: jobId, version: 1, revision: 'b', state: 'decision', gate: 'publication', request: { title: 'Resumo de convites pendentes' },
      nodes: [['implementar', 'task', 'developer', 'Developer: implementar'], ['fixar', 'freeze-revision', 'developer', 'Developer: integrar e fixar revisão'],
        ['revisao', 'review', 'reviewer', 'Reviewer: revisar o diff'], ['aceite', 'qa', 'qa', 'QA Engineer: conferir o aceite']]
        .map(([id, type, profileId, label]) => ({ id, type, profileId, label, state: 'done' })),
      publication: { phase: 'review', revision: 'b', comments: [], seen: [], repos: [{ repo: 'app', branch: 'feature/grande', base: 'main', tree: 'x', files: [real, ...files], groups: [], pr: {} }] } }
    window.pedidos = []
    window.enviados = []
    window.editado = false
    window.orca = {
      locale: 'pt-BR',
      document: { get: async () => ({ content: { kind: 'text', text: JSON.stringify({ review: { domainId, jobId } }) } }) },
      plugin: {
        on: (name, handler) => { window['quando_' + name] = handler },
        request: async (name, input) => {
          window.pedidos.push(name)
          if (name === 'delivery') return { ok: true, data: structuredClone(job) }
          if (name !== 'publication') return { ok: true, data: null }
          const { action, payload } = input, p = job.publication
          if (input.version !== job.version || input.jobId !== jobId) return { ok: false, error: 'conflict' }
          if (action === 'check') return { ok: true, data: { edited: window.editado } }
          window.enviados.push([action, payload])
          if (action === 'edit') { window.editado = true; return { ok: true, data: null } }
          if (action === 'seen') p.seen = [...p.seen.filter(item => item.path !== payload.path), ...(payload.seen ? [payload] : [])]
          if (action === 'comment') p.comments.push({ id: 'c' + job.version, ...payload })
          if (action === 'uncomment') p.comments = p.comments.filter(item => item.id !== payload.id)
          if (action === 'approve') p.phase = 'commit'
          if (action === 'adjust' || action === 'edited') {
            job.antes = p
            job.reviewRounds = [{ note: payload.note ?? '', comments: p.comments }]
            delete job.publication
            delete job.gate
            job.state = 'running'
            job.nodes.forEach((node, index) => { node.state = index ? 'pending' : 'running' })
            window.editado = false
          }
          if (action === 'inspect') job.publication = { ...job.antes, phase: 'review', revision: 'c', comments: [], seen: job.antes.repos[0].files.slice(1).map(file => ({ repo: 'app', path: file.path })) }
          job.version++
          return { ok: true, data: null }
        },
      },
    }
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add(tema))
  }, { files: await page.evaluate(() => window.arquivos), tema: process.env.LEGION_TEMA ?? 'dark' })
  await aba.goto('http://localhost/index.html')
  await aba.getByRole('heading', { name: 'Resumo de convites pendentes' }).waitFor()
  const na = name => aba.getByRole('button', { name, exact: true })
  const foto = async name => {
    if (!process.env.LEGION_PREVIEWS) return
    await aba.waitForTimeout(700)
    await aba.screenshot({ path: join(process.env.LEGION_PREVIEWS, name + '.png') })
  }
  const abrir = path => aba.locator('.rv-item[title$="' + path + '"]').click()
  const codigo = aba.locator('.rv-code')
  assert.equal(await aba.locator('.rv-item').count(), 25)
  assert.equal(await aba.locator('.bar, #flow').filter({ visible: true }).count(), 0)
  await abrir('invite-summary.ts')
  assert.equal(await codigo.locator('[data-syn=key]').first().textContent(), 'import')
  assert.deepEqual(await codigo.locator('[data-tone=add] mark').filter({ hasText: 'sim' }).allTextContents(), ['sim'])
  // Comentário na linha, com o trecho já escrito como sugestão.
  await codigo.locator('.rv-row[data-tone=add]').nth(2).hover()
  await na('Comentar na linha 6').click()
  await na('Sugerir alteração').click()
  const campo = aba.getByRole('textbox', { name: 'Comentar na linha 6' })
  assert.match(await campo.inputValue(), /```suggestion\n {4}const confirmed = .*'sim'.*\n```/)
  await campo.fill('Use a constante.\n' + (await campo.inputValue()).replace("'sim'", 'ANSWER.yes'))
  await foto('10-aba-comentando')
  await na('Comentar').click()
  await aba.locator('.rv-comment .rv-suggestion').waitFor()
  assert.equal(await aba.locator('.rv-composer').count(), 0)
  await na('Comentar na linha 9').click()
  await aba.getByRole('textbox', { name: 'Comentar na linha 9' }).fill('Engano')
  await aba.keyboard.press('ControlOrMeta+Enter')
  await aba.locator('.rv-comment').nth(1).waitFor()
  await na('Remover comentário').last().click()
  await aba.waitForFunction(() => document.querySelectorAll('.rv-comment').length === 1)
  await foto('11-aba-revisao')
  // Aprovar só com tudo visto. O check marca, anima e avança sozinho.
  await na('Concluir revisão').click()
  assert.equal(await aba.getByRole('radio', { name: /^Aprovar/ }).isDisabled(), true)
  await foto('12-aba-concluir')
  await aba.keyboard.press('Escape')
  await na('Visto').click()
  await aba.getByText('1/25', { exact: true }).waitFor()
  assert.equal(await aba.locator('.rv-item[aria-current]').getAttribute('data-viewed'), 'false')
  await aba.keyboard.press('v')
  await aba.getByText('2/25', { exact: true }).waitFor()
  const antes = await aba.locator('.rv-filehead h2').textContent()
  await aba.keyboard.press('j')
  assert.notEqual(await aba.locator('.rv-filehead h2').textContent(), antes)
  await na('Só não vistos').click()
  assert.ok(await aba.locator('.rv-item').count() <= 24)
  await na('Só não vistos').click()
  await aba.getByRole('searchbox', { name: 'Filtrar arquivos' }).fill('-24')
  assert.equal(await aba.locator('.rv-item').count(), 1)
  await aba.getByRole('searchbox', { name: 'Filtrar arquivos' }).fill('')
  await abrir('longo-2.ts')
  assert.equal(await aba.locator('.rv-row').count(), 499)
  await na('Mostrar mais 500 linhas').click()
  await aba.evaluate(() => scrollTo(0, 5000))
  assert.ok((await na('Visto').boundingBox()).y >= 0, 'o check precisa acompanhar um arquivo longo')
  // O que o painel lateral muda chega aqui pelo evento. O último check já oferece a aprovação.
  await aba.evaluate(() => {
    job.publication.seen = job.publication.repos[0].files.filter(file => !file.path.endsWith('longo-2.ts')).map(file => ({ repo: 'app', path: file.path }))
    job.version++
    window.quando_changed({ domains: ['11111111-2222-4333-8444-555555555555'] })
  })
  await aba.getByText('24/25', { exact: true }).waitFor()
  await na('Visto').click()
  await na('Aprovar revisão').click()
  await aba.getByText('Revisão aprovada. A publicação continua no painel do Legion.').waitFor()
  assert.equal(await na('Visto').count(), 0)
  await abrir('invite-summary.ts')
  await foto('13-aba-aprovada')
  // Aprovar não tranca: editar no Orca é percebido, e a nova versão volta para a pessoa.
  await na('Editar no Orca').first().click()
  await na('Usar minhas alterações').waitFor({ timeout: 8000 })
  assert.deepEqual((await aba.evaluate(() => window.enviados)).at(-1), ['edit', { repo: 'app', path: 'src/modules/invites/services/invite-summary.ts', line: 3 }])
  await foto('14-aba-editada')
  await na('Usar minhas alterações').click()
  await aba.getByRole('heading', { name: 'Os ajustes estão em andamento' }).waitFor()
  await foto('15-aba-andamento')
  await aba.evaluate(() => {
    job.nodes.forEach(node => { node.state = 'done' })
    Object.assign(job, { state: 'decision', gate: 'publication', version: job.version + 1 })
    window.quando_changed({ domains: null })
  })
  await na('Revisar nova versão').click()
  await aba.getByText('24/25', { exact: true }).waitFor()
  assert.match(await aba.locator('.rv-filehead h2').textContent(), /invite-summary\.ts$/)
  await na('Visto').click()
  await na('Aprovar revisão').click()
  await na('Pedir ajustes').click()
  await aba.getByRole('textbox', { name: 'Orientação para os ajustes' }).fill('Trocar o nome do campo')
  await aba.locator('.rv-submit').getByRole('button', { name: 'Pedir ajustes' }).click()
  await aba.getByText('Trocar o nome do campo').waitFor()
  assert.deepEqual((await aba.evaluate(() => window.enviados)).at(-1), ['adjust', { note: 'Trocar o nome do campo' }])
  // Com o PR criado, a aba volta a ser só leitura.
  await aba.evaluate(() => {
    Object.assign(job, { state: 'done', version: job.version + 1, publication: { ...job.antes, phase: 'done' } })
    window.quando_changed({ domains: null })
  })
  await aba.getByText('O PR já existe. Os próximos ajustes são feitos nele.').waitFor()
  assert.equal(await aba.locator('.rv-add, [data-rv=edit], [data-rv=submit]').count(), 0)
  await aba.setViewportSize({ width: 620, height: 900 })
  assert.ok(await aba.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'a aba estreita não pode rolar para o lado')
  await foto('16-aba-estreita')
  assert.equal(await aba.evaluate(() => window.pedidos.includes('overview')), false)
  assert.deepEqual(errors, [])
  console.log('Revisão e publicação verificadas no Chromium')
} finally {
  await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]) // o Chromium às vezes não responde ao fechar
}
process.exit()
