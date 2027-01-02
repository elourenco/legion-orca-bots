import { codeHtml, markChanges } from './review-code.mjs'
import { fileKey, publicationReady, reviewFiles, reviewOpen } from './review-model.mjs'
import { createDiffs } from './diff-cache.mjs'
import { stepRole, stepTitle } from './monitor.mjs'
import { labels } from './observability.mjs'
import { coverageOf, fileCriteria } from './requirements.mjs'
import { shield } from './proof-view.mjs'
import { errorMessage, esc, patchView, request } from './ui.mjs'
import { t, tn } from './i18n.mjs'

const id = /^[\w-]{1,64}$/
const pageRows = 500

// O arquivo só diz qual entrega mostrar. Aprovar continua exigindo a confirmação da pessoa e a versão atual.
// O painel lateral usa a mesma página: nele o Orca também oferece `document`, mas get() nunca responde.
export const reviewTarget = source => readTarget(source, 'review')
export const documentsTarget = source => readTarget(source, 'documents')
async function readTarget(source, kind) {
  if (!source?.get) return null
  try {
    const { content } = await Promise.race([source.get(), new Promise(resolve => setTimeout(resolve, 150))])
    const { domainId, jobId, focus, at, kind: document } = JSON.parse(content.text)[kind]
    return id.test(domainId) && id.test(jobId) ? { domainId, jobId, ...(kind === 'documents' ? { focus, at, kind: document } : {}) } : null
  } catch {
    return null
  }
}

const icon = (path, name = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${name ? `class="${name}"` : ''}><path pathLength="1" d="${path}"/></svg>`
const icons = {
  check: icon('m5 12.5 4.5 4.5L19 7.5', 'rv-tick'), back: icon('m15 6-6 6 6 6'), next: icon('m9 6 6 6-6 6'), down: icon('m6 9 6 6 6-6'),
  edit: icon('M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4'), comment: icon('M5 5h14v10H11l-4 4v-4H5V5Z'), plus: icon('M12 5v14M5 12h14'),
  branch: icon('M6 4v10m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12-4a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0c0 4-6 3-9.5 5.5'),
  close: icon('M6 6l12 12M18 6 6 18'), suggest: icon('M9 5v14M5 9l4-4 4 4M15 19V9M12 15l3 4 4-4'), folder: icon('M3 7h6l2 2h10v10H3V7Z'),
  alert: icon('M12 7v6m0 3v.3M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0Z'), doc: icon('M5 2h9l5 5v15H5zm9 0v6h5M9 13h6m-6 4h5'),
}
const slash = path => path.lastIndexOf('/') + 1
const dir = path => path.slice(0, Math.max(slash(path) - 1, 0))
const typing = target => target.closest?.('input, textarea, select, [contenteditable]')

// Pastas primeiro na ordem, para "próximo" seguir a lista que a pessoa vê.
function ordered(publication) {
  const repos = publication.repos.map(row => row.repo)
  return reviewFiles(publication).sort((a, b) => repos.indexOf(a.repo) - repos.indexOf(b.repo) ||
    dir(a.path).localeCompare(dir(b.path)) || a.path.localeCompare(b.path, undefined, { numeric: true }))
}

function balance({ added, removed }) {
  const total = added + removed || 1, green = added ? Math.max(1, Math.round(added / total * 5)) : 0
  return `<span class="rv-counts" aria-label="${esc(t('{added} linhas adicionadas, {removed} removidas', { added, removed }))}">
    <b data-tone="add">+${added}</b><b data-tone="del">−${removed}</b><i aria-hidden="true">${[0, 1, 2, 3, 4].map(n =>
      `<u data-tone="${n < green && !(removed && n === 4) ? 'add' : removed ? 'del' : ''}"></u>`).join('')}</i></span>`
}

// Uma sugestão é um comentário com o trecho pronto. O Developer recebe o mesmo texto.
function commentHtml(text, path) {
  return text.split(/```suggestion\n([\s\S]*?)\n?```/).map((part, index) => index % 2
    ? `<div class="rv-suggestion"><small>${esc(t('Alteração sugerida'))}</small>${part.split('\n').map(line =>
      `<code><i>+</i>${codeHtml(line, path)}</code>`).join('')}</div>`
    : part.trim() ? `<p>${esc(part.trim())}</p>` : '').join('')
}

export async function mountReviewTab(target) {
  document.body.classList.add('expanded', 'lg-review-tab')
  const main = document.querySelector('main')
  const body = document.createElement('div')
  body.className = 'rv'
  body.innerHTML = `<p class="rv-loading" role="status">${esc(t('Lendo entregas…'))}</p>`
  main.replaceChildren(body)

  let job, files = [], turn = 0, queue = Promise.resolve()
  let current = '', direction = 'next', query = '', unseen = false, limit = pageRows, busy = false, error = ''
  // Comentário em escrita, envio da revisão e arquivos editados fora daqui.
  let composer = null, submitting = false, choice = 'approve', editing = 0, edited = false, checking = false

  const publication = () => job.publication
  const seenKeys = () => new Set(publication().phase === 'review' ? publication().seen.map(item => fileKey(item.repo, item.path)) : files.map(file => file.key))
  const diffs = createDiffs({ load: hashes => request('diffs', { ...target, hashes }), onReady: () => draw(), extend: result => ({ ...result, ranges: markChanges(result.rows) }) })
  const parse = file => diffs.parse(file)
  // Agrupar por requisito só faz sentido quando quem implementou disse o que cada arquivo atende.
  let grouped = true, links = null
  const criteriaFor = file => links?.get(JSON.stringify([file.repo, file.path])) ?? []
  const isSpec = file => job.specPath?.repo === file.repo && job.specPath.path === file.path
  const groupOf = file => isSpec(file) ? 'spec' : criteriaFor(file)[0]?.split('.')[0] ?? ''
  const loose = file => Boolean(links) && !groupOf(file)
  function arrange() {
    files = publication() ? ordered(publication()) : []
    links = publication() ? fileCriteria(job) : null
    if (!links || !grouped) return
    const order = [...job.contract.requirements.map(row => row.id), 'spec', '']
    files = files.map((file, i) => [order.indexOf(groupOf(file)), i, file]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(row => row[2])
  }
  const fileOf = () => files.find(file => file.key === current) ?? files[0]

  function threads(file, line) {
    return publication().comments.filter(item => item.repo === file.repo && item.path === file.path && (line === undefined || item.line === line))
  }

  const thread = (item, open) => `<article class="rv-comment" data-key="c-${esc(item.id ?? item.line + item.text)}">
    <header><strong>${esc(t('Você'))}</strong><small>${esc(t('Linha {line}', { line: item.line }))} · ${esc(t('Pendente'))}</small>
      ${open && item.id ? `<button type="button" class="icon" data-rv="uncomment" data-id="${esc(item.id)}" aria-label="${esc(t('Remover comentário'))}" title="${esc(t('Remover comentário'))}">${icons.close}</button>` : ''}</header>
    ${commentHtml(item.text, item.path)}</article>`

  const composerView = kind => `<form class="rv-composer" data-key="composer" data-rv-form="comment">
    <textarea name="text" rows="3" maxlength="2000" required placeholder="${esc(t('O que precisa mudar nesta linha?'))}" aria-label="${esc(t('Comentar na linha {line}', { line: composer.line }))}"></textarea>
    <footer><button type="button" class="link" data-rv="suggest">${icons.suggest}${esc(t('Sugerir alteração'))}</button>
      ${kind === 'D' ? '' : `<button type="button" class="link" data-rv="edit" data-line="${composer.line}">${icons.edit}${esc(t('Editar no Orca'))}</button>`}
      <span></span><button type="button" class="lg-secondary" data-rv="dismiss">${esc(t('Cancelar'))}</button>
      <button type="submit" class="lg-accent">${esc(t('Comentar'))}</button></footer></form>`

  function rowsView(file, open) {
    const { rows, ranges, kind, loading } = parse(file)
    if (loading) return `<p class="rv-empty" role="status">${esc(t('Carregando o arquivo…'))}</p>`
    if (!rows.length) return file.diff ? `<pre>${esc(file.diff)}</pre>` : `<p class="rv-empty">${esc(t('Diff textual indisponível.'))}</p>`
    const rest = Math.min(rows.length - limit, pageRows)
    return rows.slice(0, limit).map((row, index) => {
      if (row.tone === 'hunk') return `<div class="rv-hunk" data-key="r${index}">${esc(t('Linhas {from}–{to}', { from: row.from, to: row.to }))}${row.scope ? `<code>${esc(row.scope)}</code>` : ''}</div>`
      const own = row.line ? threads(file, row.line) : []
      const writing = composer?.key === file.key && composer.line === row.line && row.line
      return `<div class="rv-row" data-key="r${index}" data-tone="${row.tone}" ${writing ? 'data-writing' : ''}><span class="rv-num" aria-hidden="true">${row.old || ''}</span>
        <span class="rv-num" aria-hidden="true">${row.line || ''}</span><span class="rv-mark">${row.mark}</span><code>${codeHtml(row.text, file.path, ranges.get(index)) || ' '}</code>
        ${open && row.line ? `<button type="button" class="rv-add" data-rv="line" data-line="${row.line}" aria-label="${esc(t('Comentar na linha {line}', { line: row.line }))}">${icons.plus}</button>` : ''}</div>` +
        (own.length || writing ? `<div class="rv-thread" data-key="t${index}">${own.map(item => thread(item, open)).join('')}${writing ? composerView(kind) : ''}</div>` : '')
    }).join('') + (rest > 0 ? `<div class="rv-more"><button type="button" class="lg-secondary" data-rv="more">${esc(tn(rest, 'Mostrar mais {n} linha', 'Mostrar mais {n} linhas'))}</button></div>` : '')
  }

  const undoText = () => t('Desfaça esta mudança: ela não atende nenhum critério combinado.')
  const undone = file => threads(file).some(item => item.text === undoText())
  const undoLine = file => parse(file).rows.find(row => row.line)?.line
  const chips = file => !links ? '' : `<span class="sp-ids">${criteriaFor(file).map(key => `<span class="sp-id" title="${esc(criterionText(key))}">${esc(key)}</span>`).join('') ||
    `<span class="sp-id"${isSpec(file) ? '' : ' data-loose'}>${esc(isSpec(file) ? t('Especificação') : t('Sem requisito'))}</span>`}</span>`
  const criterionText = key => job.contract.requirements.flatMap(row => row.criteria).find(row => row.id === key)?.text ?? ''

  // Título do grupo: o requisito com o escudo dele, a especificação ou o que ficou sem requisito.
  function groupHeading(id, order) {
    const row = job.contract.requirements.find(item => item.id === id)
    const states = row ? coverageOf(job).items.filter(item => row.criteria.some(key => key.id === item.id)).map(item => item.state) : []
    const state = states.find(item => ['bad', 'old'].includes(item)) ?? states.find(item => item !== 'ok') ?? 'ok'
    return `<h3 class="sp-group" data-key="g-${esc(id || 'loose')}"${id ? '' : ' data-loose'} style="--i:${order}">${row ? shield(state) : id ? icons.doc : icons.alert}<span>${esc(row ? row.id + ' · ' + row.title : id ? t('Especificação') : t('Sem requisito'))}</span></h3>`
  }

  // Uma mudança pequena cabe em uma rolagem: os arquivos ficam em sequência, com um só "Visto" no fim.
  const stacked = () => publication()?.phase === 'review' && files.length > 1 && files.length <= 3 && !query &&
    files.reduce((sum, file) => sum + diffs.size(file), 0) <= 400
  const publishable = () => publication().repos.every(row => job.pullRequests?.[row.repo] || (row.pr?.title?.trim() && row.pr.summary?.trim()))

  function fileView(file, seen, open, single = true) {
    const index = files.indexOf(file), viewed = seen.has(file.key), reviewing = publication().phase === 'review'
    const data = parse(file), last = !files.some(item => item !== file && !seen.has(item.key))
    const lines = new Set(data.rows.slice(0, limit).map(row => row.line))
    const drifting = threads(file).filter(item => !lines.has(item.line))
    return `<section class="rv-file" data-key="${esc(file.key)}" data-direction="${direction}" aria-label="${esc(file.path)}">
      <header class="rv-filehead"><span class="rv-kind" data-kind="${data.kind}" title="${esc({ A: t('Arquivo novo'), M: t('Arquivo alterado'), D: t('Arquivo removido') }[data.kind])}">${data.kind}</span>
        <h2>${slash(file.path) ? `<span>${esc(file.path.slice(0, slash(file.path)))}</span>` : ''}${esc(file.path.slice(slash(file.path)))}</h2>${chips(file)}${balance(data)}
        ${open && data.kind !== 'D' ? `<button type="button" class="lg-secondary" data-rv="edit">${icons.edit}<span>${esc(t('Editar no Orca'))}</span></button>` : ''}
        ${reviewing ? `<button type="button" class="rv-viewed" data-rv="seen" aria-pressed="${viewed}" title="V"><i>${icons.check}</i>${esc(t('Visto'))}</button>` : ''}
        ${single ? `<span class="rv-steps"><button type="button" class="icon" data-rv="go" data-step="-1" ${index ? '' : 'disabled'} aria-label="${esc(t('Arquivo anterior'))}" title="K">${icons.back}</button>
          <small>${esc(t('{n} de {total}', { n: index + 1, total: files.length }))}</small>
          <button type="button" class="icon" data-rv="go" data-step="1" ${index < files.length - 1 ? '' : 'disabled'} aria-label="${esc(t('Próximo arquivo'))}" title="J">${icons.next}</button></span>` : ''}</header>
      ${loose(file) ? `<div class="rv-banner" data-key="apart" data-tone="wait"><i>${icons.alert}</i><p>${esc(t('Quem implementou não ligou este arquivo a nenhum critério.'))}</p>
        ${open && !undone(file) && undoLine(file) ? `<button type="button" class="lg-secondary" data-rv="undo">${esc(t('Pedir para desfazer'))}</button>` : ''}</div>` : ''}
      ${drifting.length ? `<div class="rv-thread" data-key="loose">${drifting.map(item => thread(item, open)).join('')}</div>` : ''}
      <div class="rv-code" role="group" aria-label="${esc(t('Diff da revisão'))}">${rowsView(file, open)}</div>
      ${single && reviewing && !viewed ? `<footer class="rv-end"><button type="button" class="lg-accent" data-rv="witness">${icons.check}${esc(last ? t('Marcar como visto') : t('Visto e próximo'))}</button></footer>` : ''}
    </section>`
  }

  function treeView(seen) {
    const reviewing = publication().phase === 'review', active = fileOf(), many = publication().repos.length > 1
    const shown = files.filter(file => (!unseen || !seen.has(file.key) || file === active) && file.path.toLowerCase().includes(query.trim().toLowerCase()))
    let group = null, order = 0
    const byRequirement = Boolean(links) && grouped
    return `<aside class="rv-tree" data-key="tree">${links ? `<div class="sp-switch" role="group" aria-label="${esc(t('Agrupar por'))}">
        <button type="button" data-rv="group" data-by="requirement" aria-pressed="${grouped}">${esc(t('Requisitos'))}</button><button type="button" data-rv="group" data-by="file" aria-pressed="${!grouped}">${esc(t('Arquivos'))}</button></div>` : ''}
      <div class="rv-tools"><input type="search" data-filter placeholder="${esc(t('Filtrar arquivos'))}" aria-label="${esc(t('Filtrar arquivos'))}" title="/">
      ${reviewing ? `<button type="button" class="lg-secondary" data-rv="unseen" aria-pressed="${unseen}">${esc(t('Só não vistos'))}</button>` : ''}</div>
      <nav aria-label="${esc(t('Arquivos alterados'))}">${shown.map(file => {
        const folder = (many ? file.repo + ' · ' : '') + (dir(file.path) || '/'), data = diffs.stats(file), viewed = reviewing && seen.has(file.key), notes = threads(file).length
        const section = byRequirement ? groupOf(file) : folder
        const heading = section === group ? '' : byRequirement ? groupHeading(section, order++) : `<h3 data-key="d-${esc(folder)}">${icons.folder}<span>${esc(folder)}</span></h3>`
        group = section
        return `${heading}<button type="button" class="rv-item" data-key="${byRequirement ? 'r' : 'f'}-${esc(file.key)}" data-rv="open" data-file="${files.indexOf(file)}" data-viewed="${viewed}" ${file === active ? 'aria-current="true"' : ''} title="${esc(file.path)}">
          <span class="rv-kind" data-kind="${data.kind}" aria-hidden="true">${viewed ? icons.check : data.kind}</span><span>${esc(file.path.slice(slash(file.path)))}</span>
          ${notes ? `<em aria-label="${esc(tn(notes, '{n} comentário', '{n} comentários'))}">${icons.comment}${notes}</em>` : `<small><b data-tone="add">+${data.added}</b> <b data-tone="del">−${data.removed}</b></small>`}</button>`
      }).join('') || `<p class="rv-empty">${esc(t('Nenhum arquivo encontrado.'))}</p>`}</nav></aside>`
  }

  function submitView(seen) {
    const reviewing = publication().phase === 'review', ready = publicationReady(publication()), pending = files.length - seen.size, notes = publication().comments.length
    const chosen = reviewing && ['approve', 'publish'].includes(choice) ? choice : 'adjust', approving = chosen !== 'adjust'
    const direct = reviewing && publishable()
    const option = (value, title, hint, disabled = false) => `<label class="rv-option" data-value="${value}" ${disabled ? 'data-disabled' : ''}>
      <input type="radio" name="choice" value="${value}" ${chosen === value ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span><b>${esc(title)}</b><small>${esc(hint)}</small></span></label>`
    return `<form class="rv-submit" data-key="submit" data-rv-form="submit" role="dialog" aria-label="${esc(t('Concluir revisão'))}">
      ${reviewing ? (direct ? option('publish', t('Aprovar e publicar'), ready ? t('Cria os commits, envia a branch e abre os PRs como estão sugeridos.') : tn(pending, 'Falta ver {n} arquivo.', 'Faltam {n} arquivos para ver.'), !ready) : '') +
        option('approve', direct ? t('Só aprovar') : t('Aprovar'), ready ? t('Libera os commits. Você ainda pode voltar atrás até criar o PR.') : tn(pending, 'Falta ver {n} arquivo.', 'Faltam {n} arquivos para ver.'), !ready) +
        option('adjust', t('Pedir ajustes'), t('O Developer recebe seus comentários, e a nova versão volta para você.'))
      : `<p>${esc(t('Pedir ajustes desfaz a aprovação. Os commits já feitos ficam na branch, e a mudança entra em novos commits.'))}</p>`}
      ${chosen === 'adjust' || !reviewing ? `<textarea name="note" rows="4" maxlength="2000" data-key="note" ${notes ? '' : 'required'} placeholder="${esc(t('Orientação para os ajustes'))}" aria-label="${esc(t('Orientação para os ajustes'))}"></textarea>` : ''}
      ${notes ? `<p class="rv-notes">${icons.comment}${esc(approving ? tn(notes, '{n} comentário não será enviado ao aprovar.', '{n} comentários não serão enviados ao aprovar.') : tn(notes, '{n} comentário será enviado.', '{n} comentários serão enviados.'))}</p>` : ''}
      <footer><button type="button" class="lg-secondary" data-rv="submit">${esc(t('Cancelar'))}</button>
        <button type="submit" class="${approving ? 'lg-accent' : 'rv-amber'}" ${approving && !ready ? 'disabled' : ''}>${esc(chosen === 'publish' ? t('Aprovar e publicar') : approving ? t('Aprovar revisão') : t('Pedir ajustes'))}</button></footer></form>`
  }

  const state = () => {
    const phase = publication()?.phase
    if (job.state === 'cancelled') return ['', t('Cancelada')]
    if (phase === 'review') return ['wait', t('Aguardando sua revisão')]
    if (phase) return ['ok', reviewOpen(publication()) ? t('Revisão aprovada') : phase === 'done' ? t('Concluída') : t('PR criado')]
    return job.gate === 'publication' ? ['wait', t('Nova versão pronta')] : ['run', t('Em ajuste')]
  }

  function top(seen, open) {
    const [tone, label] = state(), repos = publication()?.repos ?? [], reviewing = publication()?.phase === 'review'
    const share = files.length ? seen.size / files.length : 0
    return `<header class="rv-top" data-key="top"><div class="rv-title"><h1>${esc(job.request.title)}</h1>
        <p><span class="rv-state" data-tone="${tone}">${esc(label)}</span>${repos.map(row => `<span class="rv-branch">${icons.branch}<b>${esc(row.repo)}</b><code>${esc(row.branch)}</code>→<code>${esc(row.base)}</code></span>`).join('')}</p></div>
      ${reviewing ? `<div class="rv-progress" data-done="${share === 1}" role="status"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle cx="18" cy="18" r="15" pathLength="1" style="stroke-dashoffset:${1 - share}"/></svg>
        <span><b>${seen.size}/${files.length}</b><small>${esc(t('vistos'))}</small></span></div>` : ''}
      ${open ? `<div class="rv-send"><button type="button" class="${reviewing ? 'lg-accent' : 'lg-secondary'}" data-rv="submit" aria-expanded="${submitting}" ${reviewing && share === 1 ? 'data-ready' : ''}>${esc(reviewing ? t('Concluir revisão') : t('Pedir ajustes'))}${icons.down}</button>
        ${submitting ? submitView(seen) : ''}</div>` : ''}</header>`
  }

  function banners(open) {
    const phase = publication()?.phase
    const approved = phase && phase !== 'review'
      ? `<div class="rv-banner" data-key="approved" data-tone="ok"><i>${icons.check}</i><p>${esc(publication()?.repos.every(row => row.skipped) && phase === 'done' ? t('Sem PR. A branch continua no remoto.') : phase === 'done' || !open ? t('O PR já existe. Os próximos ajustes são feitos nele.') : t('Revisão aprovada. A publicação continua no painel do Legion.'))}</p></div>` : ''
    return `${error ? `<div class="rv-banner" data-key="error" data-tone="bad" role="alert"><p>${esc(error)}</p><button type="button" class="link" data-rv="retry">${esc(t('Atualizar'))}</button></div>` : ''}
      ${edited && open ? `<div class="rv-banner" data-key="edited" data-tone="wait"><i>${icons.edit}</i><p><b>${esc(t('Você alterou arquivos desta entrega.'))}</b> ${esc(t('Reviewer e QA conferem a nova versão, e ela volta para sua aprovação.'))}</p>
        <button type="button" class="lg-accent" data-rv="edited">${esc(t('Usar minhas alterações'))}</button></div>` : ''}${approved}`
  }

  // Sem publicação aberta, a aba acompanha os ajustes e chama a pessoa quando a versão nova estiver pronta.
  function waitingView() {
    const round = job.reviewRounds?.at(-1), ready = job.gate === 'publication' && job.state === 'decision'
    const steps = job.nodes.filter(node => ['task', 'freeze-revision', 'review', 'qa', 'design-review', 'architecture-review'].includes(node.type))
    return `<section class="rv-waiting" data-key="waiting"><h2>${esc(ready ? t('A nova versão está pronta para você') : t('Os ajustes estão em andamento'))}</h2>
      <p>${esc(ready ? t('Só os arquivos que mudaram pedem uma nova leitura.') : t('Esta aba se atualiza sozinha. Você pode fechar e voltar depois.'))}</p>
      ${round?.note || round?.comments?.length || round?.failures?.length ? `<blockquote>${esc(round.note)}${round.comments?.length ? `<small>${icons.comment}${esc(tn(round.comments.length, '{n} comentário', '{n} comentários'))}</small>` : ''}</blockquote>` : ''}
      ${ready ? `<button type="button" class="lg-accent" data-rv="inspect">${esc(t('Revisar nova versão'))}</button>` : ''}
      <ol>${steps.map(node => `<li data-key="${esc(node.id)}" data-state="${esc(node.state)}"><i>${node.state === 'done' ? icons.check : ''}</i><span><b>${esc(stepRole(node))}</b>${esc(stepTitle(node.label))}</span><small>${esc(t(labels[node.state] ?? node.state))}</small></li>`).join('')}</ol></section>`
  }

  function draw() {
    if (!job) return
    const open = reviewOpen(publication()) && job.state === 'decision', seen = publication() ? seenKeys() : new Set()
    patchView(body, `${top(seen, open)}${banners(open)}${publication()
      ? `<div class="rv-body" data-key="body" ${busy ? 'aria-busy="true"' : ''}>${treeView(seen)}${!files.length ? '' : stacked() ? `<div class="rv-stack" data-key="stack">${files.map(file => fileView(file, seen, open, false)).join('')}
        ${seen.size < files.length ? `<footer class="rv-end"><button type="button" class="lg-accent" data-rv="witness-all">${icons.check}${esc(t('Marcar tudo como visto'))}</button></footer>` : ''}</div>` : fileView(fileOf(), seen, open)}</div>` : waitingView()}`)
    const filter = body.querySelector('[data-filter]')
    if (filter && filter.value !== query) filter.value = query
  }

  function show(file, way = 'next') {
    if (!file) return
    if (composer && composer.key !== file.key) composer = null
    if (file.key !== current) limit = pageRows
    current = file.key
    direction = way
    draw()
    if (stacked()) {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
      body.querySelector(`.rv-file[data-key="${CSS.escape(file.key)}"]`)?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    } else window.scrollTo(0, 0)
    body.querySelector('.rv-item[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }

  function accept(next) {
    const identity = value => JSON.stringify([value?.publication?.revision, value?.publication?.repos.map(row => [row.repo, row.tree])])
    const renewed = identity(job) !== identity(next)
    job = next
    if (!renewed) return
    diffs.retry()
    arrange()
    composer = null
    submitting = edited = false
    editing = 0
    const seen = publication() ? seenKeys() : new Set()
    current = (files.find(file => !seen.has(file.key)) ?? files[0])?.key ?? ''
    limit = pageRows
  }

  async function load() {
    const token = ++turn
    try {
      const next = await request('delivery', target)
      if (token !== turn) return
      if (job?.version !== next.version) accept(next)
    } catch (failure) {
      if (token !== turn) return
      error = errorMessage(failure)
      if (!job) {
        body.innerHTML = `<p class="rv-loading" role="alert">${esc(error)}</p>`
        return
      }
    }
    draw()
  }

  // Uma ação por vez: cada uma parte da versão que a anterior deixou.
  function send(action, payload = {}) {
    const run = async () => {
      busy = true
      error = ''
      draw()
      try {
        await request('publication', { ...target, version: job.version, action, payload, confirmed: true })
        return true
      } catch (failure) {
        error = errorMessage(failure)
        void check()
        return false
      } finally {
        busy = false
        if (action !== 'edit') await load()
        else draw()
      }
    }
    return (queue = queue.then(run, run))
  }

  async function check() {
    if (checking || busy || !reviewOpen(job?.publication) || job.state !== 'decision') return
    checking = true
    try {
      const result = await request('publication', { ...target, version: job.version, action: 'check', payload: {} })
      if (result.edited !== edited) {
        edited = result.edited
        draw()
      }
    } catch {} finally { checking = false }
  }

  async function witness(file) {
    const { repo, path } = file
    if (!await send('seen', { repo, path, seen: true }) || current !== file.key) return
    const seen = seenKeys(), at = files.indexOf(file)
    const next = [...files.slice(at + 1), ...files].find(item => !seen.has(item.key))
    if (next && !stacked()) return show(next)
    if (next) return
    choice = publishable() ? 'publish' : 'approve'
    submitting = true
    draw()
  }

  function compose(line) {
    composer = { key: fileOf().key, line }
    draw()
    body.querySelector('.rv-composer textarea').focus({ preventScroll: true })
  }

  async function openEditor(line) {
    const { repo, path } = fileOf()
    if (await send('edit', { repo, path, ...(line ? { line } : {}) })) editing = Date.now()
  }

  body.onclick = event => {
    const control = event.target.closest('[data-rv]')
    if (!control) {
      if (submitting && !event.target.closest('.rv-submit') && !body.querySelector('.rv-submit [name=note]')?.value) {
        submitting = false
        draw()
      }
      return
    }
    const inside = files.find(item => item.key === control.closest('.rv-file')?.dataset.key)
    if (inside) current = inside.key
    const action = control.dataset.rv, file = fileOf()
    if (action === 'open') show(files[Number(control.dataset.file)], Number(control.dataset.file) < files.indexOf(file) ? 'back' : 'next')
    else if (action === 'go') show(files[files.indexOf(file) + Number(control.dataset.step)], control.dataset.step === '1' ? 'next' : 'back')
    else if (action === 'more') { limit += pageRows; draw() }
    else if (action === 'unseen') { unseen = !unseen; draw() }
    else if (action === 'group') { grouped = control.dataset.by === 'requirement'; arrange(); draw() }
    else if (action === 'line') compose(Number(control.dataset.line))
    else if (action === 'dismiss') { composer = null; draw() }
    else if (action === 'suggest') {
      const field = body.querySelector('.rv-composer textarea'), row = parse(file).rows.find(item => item.line === composer.line)
      if (!field.value.includes('```suggestion')) field.value = (field.value.trimEnd() + '\n```suggestion\n' + row.text + '\n```').trimStart()
      const from = field.value.indexOf('```suggestion\n') + 14
      field.focus()
      field.setSelectionRange(from, field.value.indexOf('\n```', from))
    } else if (action === 'submit') {
      submitting = !submitting
      choice = publicationReady(publication()) && !publication().comments.length ? publishable() ? 'publish' : 'approve' : 'adjust'
      draw()
      body.querySelector('.rv-submit :is(input:checked, textarea)')?.focus()
    } else if (action === 'retry') { error = ''; void load().then(check) }
    else if (busy) return
    else if (action === 'undo') void send('comment', { repo: file.repo, path: file.path, line: undoLine(file), text: undoText() })
    else if (action === 'witness') void witness(file)
    else if (action === 'witness-all') void send('seen', { seen: true, files: files.map(({ repo, path }) => ({ repo, path })) }).then(done => {
      if (!done) return
      choice = publishable() ? 'publish' : 'approve'
      submitting = true
      draw()
    })
    else if (action === 'seen') {
      if (seenKeys().has(file.key)) void send('seen', { repo: file.repo, path: file.path, seen: false })
      else void witness(file)
    } else if (action === 'uncomment') void send(action, { id: control.dataset.id })
    else if (action === 'edit') void openEditor(Number(control.dataset.line) || parse(file).rows.find(row => row.tone === 'add')?.line)
    else if (action === 'edited' || action === 'inspect') void send(action)
  }
  body.oninput = event => {
    if (event.target.matches('[data-filter]')) { query = event.target.value; draw() }
  }
  body.onchange = event => {
    if (event.target.name === 'choice') { choice = event.target.value; draw() }
  }
  body.onsubmit = async event => {
    event.preventDefault()
    if (busy) return
    const form = event.target
    if (form.dataset.rvForm === 'comment') {
      const text = form.elements.text.value.trim(), { repo, path } = fileOf(), { line } = composer
      if (text && await send('comment', { repo, path, line, text })) { composer = null; draw() }
    } else {
      const approve = !form.elements.note, note = form.elements.note?.value.trim() ?? ''
      const direct = approve && choice === 'publish'
      const repos = direct ? publication().repos.map(({ repo, groups, pr }) => ({ repo, groups, pr })) : []
      if (!await send(approve ? 'approve' : 'adjust', approve ? {} : { note })) return
      submitting = false
      draw()
      window.scrollTo(0, 0)
      if (direct) await send('publish', { repos })
    }
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (composer || submitting)) { composer = null; submitting = false; return draw() }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.target.form) return event.target.form.requestSubmit()
    if (!files.length || typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
    const at = files.indexOf(fileOf()), key = event.key.toLowerCase()
    if (key === 'j' && files[at + 1]) show(files[at + 1])
    else if (key === 'k' && at) show(files[at - 1], 'back')
    else if (key === 'v' && !busy && publication().phase === 'review') void witness(fileOf())
    else if (key === '/') { event.preventDefault(); body.querySelector('[data-filter]')?.focus() }
  })

  // O painel lateral e esta aba mostram a mesma entrega: o que muda em um aparece no outro.
  orca.plugin.on?.('changed', frame => {
    if (!busy && (!Array.isArray(frame?.domains) || frame.domains.includes(target.domainId))) void load()
  })
  const back = () => { if (!document.hidden) void load().then(check) }
  document.addEventListener('visibilitychange', back)
  window.addEventListener('focus', back)
  // Depois de abrir o editor, observa por meia hora: o Orca nem sempre avisa quando a aba volta à tela.
  setInterval(() => { if (!document.hidden && Date.now() - editing < 1800000) void check() }, 5000)
  await load()
  void check()
}
