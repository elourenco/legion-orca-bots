import { issueTarget } from './ticket-target.mjs'
import { updateAnswerChoice, readAnswers, answersView } from './review-actions-view.mjs'
import { esc, patchView } from './ui.mjs'
import { prose } from './prose.mjs'
import { createPRCards, smoothCards } from './pr-cards.mjs'
import { mark, t, tn } from './i18n.mjs'
import { fileKey as key, parseDiff, publicationReady, reviewFiles as fields } from './review-model.mjs'
import { createDiffs } from './diff-cache.mjs'

export { parseDiff, publicationReady }

const stages = [
  ['review', mark('Revisão de código')],
  ['commit', mark('Commits')],
  ['push', mark('Push')],
  ['pr', mark('Pull requests')],
  ['done', mark('Concluída')],
]
const titles = { ...Object.fromEntries(stages), publish: mark('Publicação') }
// Em um passo, commits, push e PRs aparecem como uma etapa só.
const quickStages = [stages[0], ['publish', mark('Publicação')], stages.at(-1)]
const publishing = phase => ['commit', 'push', 'pr'].includes(phase)
const button = (text, action, options = '') =>
  `<button type="button" class="lg-secondary" data-pub="${action}" ${options}>${text}</button>`
const primary = (text, action, disabled = false) =>
  `<button type="button" class="lg-accent" data-pub="${action}" ${disabled ? 'disabled' : ''}>${text}</button>`

const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
const icons = {
  check: icon('m5 12.5 4.5 4.5L19 7.5'),
  back: icon('m15 6-6 6 6 6'),
  next: icon('m9 6 6 6-6 6'),
  out: icon('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'),
  branch: icon('M6 4v10m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12-4a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0c0 4-6 3-9.5 5.5'),
}

function timeline(phase, quick) {
  const shown = quick ? quickStages : stages
  const current = shown.findIndex(([id]) => id === (phase === 'follow' ? 'done' : quick && publishing(phase) ? 'publish' : phase))
  return `<ol class="lg-pub-timeline" aria-label="${esc(t('Progresso da entrega'))}">${shown.map(([id, label], index) => {
    const complete = index < current || phase === 'done'
    return `<li ${index === current ? 'aria-current="step"' : ''} data-complete="${complete}"><span>${complete ? icons.check : index + 1}</span>${esc(t(label))}</li>`
  }).join('')}</ol>`
}

const counts = ({ added, removed }) => `<span class="lg-pub-counts" aria-label="${esc(t('{added} linhas adicionadas, {removed} removidas', { added, removed }))}">
  <span data-tone="add">+${added}</span><span data-tone="del">−${removed}</span></span>`

const kindMark = kind => `<span class="lg-pub-kind" data-kind="${kind}" aria-hidden="true">${kind}</span>`
const pageRows = 500

function diffRows(file, { rows, loading }, reviewing, limit) {
  if (loading) return `<p class="hint lg-pub-loading" role="status">${esc(t('Carregando o arquivo…'))}</p>`
  if (!rows.length) return file.diff ? `<pre>${esc(file.diff)}</pre>` : `<p class="hint">${esc(t('Diff textual indisponível.'))}</p>`
  const rest = Math.min(rows.length - limit, pageRows)
  return rows.slice(0, limit).map(row => `<div class="lg-pub-row" data-tone="${row.tone}">
      ${row.line && reviewing ? button(row.line, 'line', `data-line="${row.line}" aria-label="${esc(t('Comentar na linha {line}', { line: row.line }))}"`) : `<span class="lg-pub-line" aria-hidden="true">${row.line || ''}</span>`}
      <span class="lg-pub-mark">${row.mark}</span><code>${esc(row.text)}</code></div>`).join('') +
    (rest > 0 ? `<div class="lg-pub-more">${button(esc(tn(rest, 'Mostrar mais {n} linha', 'Mostrar mais {n} linhas')), 'more')}</div>` : '')
}

// Um arquivo por vez: com muitos arquivos grandes, abrir todos na mesma página perde a pessoa.
function reader(files, state) {
  const { file, seen, comments, reviewing, nativeDiff, limit, parse } = state
  const index = files.indexOf(file), parsed = parse(file), viewed = seen.has(file.key)
  const threads = comments.filter(item => item.repo === file.repo && item.path === file.path)
  const pending = files.some(item => item !== file && !seen.has(item.key))
  return `<article class="lg-pub-reader" data-key="reader" data-file="${index}">
    <header><div class="lg-pub-nav"><button type="button" class="link lg-pub-back" data-pub="list">${icons.back}${esc(t('Arquivos'))}</button>
        <small>${esc(t('{n} de {total}', { n: index + 1, total: files.length }))}</small>
        <button type="button" data-pub="go" data-step="-1" aria-label="${esc(t('Arquivo anterior'))}" ${index ? '' : 'disabled'}>${icons.back}</button>
        <button type="button" data-pub="go" data-step="1" aria-label="${esc(t('Próximo arquivo'))}" ${index < files.length - 1 ? '' : 'disabled'}>${icons.next}</button></div>
      <div class="lg-pub-filename">${kindMark(parsed.kind)}<strong>${esc(file.path)}</strong>${counts(parsed)}</div></header>
    ${threads.length ? `<div class="lg-pub-threads" aria-label="${esc(t('Comentários'))}">${threads.map(thread => `<div class="lg-pub-comment">
      <strong>${esc(t('Linha {line}', { line: thread.line }))}</strong><p>${esc(thread.text)}</p></div>`).join('')}</div>` : ''}
    <div class="lg-pub-diff" role="group" aria-label="${esc(t('Diff da revisão'))}" data-key="${esc(file.key)}">${diffRows(file, parsed, reviewing, limit)}</div>
    ${reviewing ? `<footer><small>${esc(t('Clique no número da linha para comentar.'))}</small>
      ${nativeDiff ? button(esc(t('Diff local no Orca')), 'diff', `title="${esc(t('Abre as alterações locais da worktree. O diff consolidado está nesta revisão.'))}"`) : ''}
      ${parsed.kind === 'D' ? '' : button(esc(t('Editar no Orca')), 'edit')}
      ${viewed ? button(esc(t('Desmarcar visto')), 'seen') : primary(esc(pending ? t('Visto e próximo') : t('Marcar como visto')), 'witness')}</footer>` : ''}
  </article>`
}

const tabButton = () => `<button type="button" class="lg-secondary lg-pub-open" data-pub="tab">${icons.out}${esc(t('Abrir em aba'))}</button>`

function fileList(files, state) {
  const { seen, reviewing, query, unseen, file, reading, parse } = state
  const many = new Set(files.map(item => item.repo)).size > 1
  const shown = files.filter(item => (!unseen || !seen.has(item.key)) && item.path.toLowerCase().includes(query.trim().toLowerCase()))
  let lastRepo = ''
  return `<div class="lg-pub-index">
    ${files.length > 8 ? `<div class="lg-pub-tools"><input type="search" data-filter value="${esc(query)}" placeholder="${esc(t('Filtrar arquivos'))}" aria-label="${esc(t('Filtrar arquivos'))}">
      ${reviewing ? `<button type="button" class="lg-secondary" data-pub="unseen" aria-pressed="${unseen}">${esc(t('Só não vistos'))}</button>` : ''}</div>` : ''}
    <div class="lg-pub-files" role="group" aria-label="${esc(t('Arquivos alterados'))}">${shown.map(item => {
      const parsed = parse.stats(item), viewed = seen.has(item.key), slash = item.path.lastIndexOf('/') + 1
      const heading = many && lastRepo !== item.repo ? `<div class="lg-pub-repo"><strong>${esc(item.repo)}</strong></div>` : ''
      lastRepo = item.repo
      return `${heading}<div class="lg-pub-file" data-key="${esc(item.key)}" data-file="${files.indexOf(item)}" data-seen="${viewed}" ${item === file ? `data-current="${reading ? 'reading' : 'next'}"` : ''}>
        ${reviewing ? `<button type="button" class="lg-pub-seen" data-pub="seen" aria-pressed="${viewed}" aria-label="${esc((viewed ? t('Desmarcar visto') : t('Marcar como visto')) + ' · ' + item.path)}">${viewed ? icons.check : ''}</button>` : ''}
        <button type="button" class="lg-pub-toggle" data-pub="file" title="${esc(item.path)}">${kindMark(parsed.kind)}
          <span class="lg-pub-path"><b>${esc(item.path.slice(slash))}</b>${slash ? `<span>${esc(item.path.slice(0, slash - 1))}</span>` : ''}</span>${counts(parsed)}</button>
      </div>`
    }).join('') || `<p class="hint">${esc(files.length ? t('Nenhum arquivo encontrado.') : t('Nenhum arquivo alterado na revisão.'))}</p>`}</div></div>`
}

const desk = (files, state) => `<div class="lg-pub-desk">${fileList(files, state)}${state.file ? reader(files, state) : ''}</div>`

function findingsView(job) {
  const findings = (job.nodes ?? []).filter(node => ['review', 'qa'].includes(node.type) && node.result?.summary)
  return findings.length ? `<details class="lg-pub-findings" data-key="findings"><summary>${esc(t('Pareceres da revisão independente e QA'))}</summary>
    ${findings.map(node => `<article><strong>${node.type === 'qa' ? 'QA' : esc(t('Reviewer'))}${node.repo ? ' · ' + esc(node.repo) : ''}</strong>${prose(node.result.summary)}</article>`).join('')}
    </details>` : ''
}

function changesHead(files, { parse, openable, listed, foldable, edited }, title, hint) {
  const total = files.map(file => parse.stats(file)).reduce((sum, item) => ({ added: sum.added + item.added, removed: sum.removed + item.removed }), { added: 0, removed: 0 })
  return `<header class="lg-pub-heading"><div><h2>${esc(title)}</h2><p>${esc(hint)}${counts(total)}</p></div>
    ${foldable ? button(esc(listed ? t('Recolher código') : t('Ver código')), 'fold', `aria-expanded="${listed}"`) : ''}
    ${openable ? tabButton() : ''}</header>
    ${edited ? `<div class="lg-pub-reopen"><p>${esc(t('Terminou de editar? Reviewer e QA conferem a nova versão, e ela volta para sua aprovação.'))}</p>${primary(esc(t('Usar minhas alterações')), 'edited')}</div>` : ''}`
}

function review(job, files, state, roundIndex) {
  const { publication } = job
  const rounds = job.reviewRounds ?? []
  const archived = rounds[roundIndex]
  const count = files.filter(file => state.seen.has(file.key)).length
  const ready = publicationReady(publication)
  return `<div class="lg-pub-review" data-reading="${state.reading}">
    ${changesHead(files, state, t('Revisão de código'), archived ? t('Rodada arquivada · {revision}', { revision: archived.revision })
      : tn(files.length, '{seen} de {n} arquivo visto', '{seen} de {n} arquivos vistos', { seen: count }))}
    ${archived ? '' : `<progress class="lg-pub-meter" max="${files.length || 1}" value="${count}" aria-hidden="true"></progress>`}
    ${rounds.length ? `<label class="lg-pub-field">${esc(t('Rodada'))}<select data-round><option value="-1">${esc(t('Revisão atual'))}</option>
      ${rounds.map((round, index) => `<option value="${index}" ${index === roundIndex ? 'selected' : ''}>${esc(t('Rodada {n} · {revision}', { n: index + 1, revision: round.revision }))}</option>`).join('')}
      </select></label>` : ''}
    ${archived?.note ? `<p class="lg-pub-comment">${esc(archived.note)}</p>` : ''}
    ${desk(files, state)}
    ${archived ? '' : `${findingsView(job)}<footer class="lg-pub-actions"><small>${ready ? '' : esc(t('Marque todos os arquivos como vistos para aprovar.'))}</small>${button(esc(t('Pedir ajustes')), 'adjust')}
      ${primary(esc(t('Aprovar revisão')), 'approve', !ready)}</footer>`}
  </div>`
}

const changes = (files, state) => `<section class="lg-pub-changes" data-key="changes" data-reading="${state.reading}">
  ${changesHead(files, state, t('O que mudou'), tn(files.length, '{n} arquivo', '{n} arquivos'))}
  ${state.listed ? desk(files, state) : ''}</section>`
const intro = (title, hint) => `<header class="lg-pub-intro"><h2>${esc(title)}</h2><p>${esc(hint)}</p></header>`

const identity = target => `<div class="lg-pub-identity"><strong>${esc(target.repo)}</strong>
  <div class="lg-pub-branches">${icons.branch}<code>${esc(target.branch)}</code><span aria-hidden="true">→</span><code>${esc(target.base)}</code></div></div>`
const success = text => `<p class="lg-pub-success">${icons.check}${esc(text)}</p>`
const isCommitted = target => Boolean(target.committed)
const isPushed = target => Boolean(target.pushed)

// Commits, push e PR com um toque. Tudo o que vai sair está à vista, e cada parte ainda pode ser editada.
function issueChoice(job) {
  const target = issueTarget(job.request?.source)
  if (!target || job.ticketPlan) return ''
  const automatic = job.deliveryContract?.policies?.ticketSync === 'automatic'
  return `<label class="lg-toggle"><input type="checkbox" data-close-ticket ${automatic ? 'checked disabled' : ''}>${esc(t('Fechar issue após a integração'))} · ${esc(target.url)}</label>`
}

function publish(job, drafts, cards, busy) {
  const { publication } = job
  const steps = [[t('Commits'), publication.repos.every(isCommitted)], [t('Push'), publication.repos.every(isPushed)], [t('Pull requests'), publication.repos.every(target => target.receipt || target.skipped)]]
  const next = steps.findIndex(([, finished]) => !finished)
  const creates = cards.active.filter(target => !job.pullRequests?.[target.repo])
  return `${intro(t('Publicar a entrega'), t('Um toque cria os commits, envia a branch e abre os PRs. Confira o que vai sair.'))}
    <ol class="lg-pub-rail" data-busy="${busy}">${steps.map(([label, finished], index) => `<li data-state="${finished ? 'done' : index === next ? 'next' : 'wait'}"><i>${finished ? icons.check : ''}</i>${esc(label)}</li>`).join('')}</ol>
    ${publication.repos.map((target, index) => {
      const groups = drafts.get(target.repo) ?? [], known = job.pullRequests?.[target.repo]
      return `<div class="lg-pub-bundle" data-key="bundle-${esc(target.repo)}">${target.receipt ? receipt(target)
        : known ? `<section class="lg-pub-card">${identity(target)}<p>${esc(t('O PR #{n} recebe esta versão.', { n: known.number }))}</p></section>`
        : target.pendingIntent && target.pushed ? pendingPR(target) : cards.view(target, index, '')}
        ${target.hooks?.status === 'blocked' ? `<p class="hint">${esc(t('Hooks obrigatórios impedem a publicação automática.'))}</p>` : ''}
        ${isCommitted(target) || !groups.length ? '' : `<details class="lg-pub-commits" data-key="commits-${esc(target.repo)}"><summary>${esc(tn(groups.length, '{n} commit', '{n} commits'))}<small>${esc(groups[0].message)}</small></summary>${messages(groups, index)}</details>`}</div>`
    }).join('')}
    ${issueChoice(job)}
    ${answersView(job)}
    ${cards.editing ? '' : `<footer class="lg-pub-actions"><button type="button" class="link" data-pub="steps">${esc(t('Passo a passo'))}</button>${primary(esc(creates.length || publication.repos.some(target => job.pullRequests?.[target.repo]) ? t('Publicar') : t('Publicar sem PR')), 'publish')}</footer>`}`
}
const messages = (groups, index) => groups.map((group, number) => `<label class="lg-pub-field">${esc(t('Mensagem do commit'))}
  <input data-field="message" data-repo="${index}" data-group="${number}" value="${esc(group.message)}">
  <span class="lg-pub-chips">${group.paths.map(path => `<code>${esc(path)}</code>`).join('')}</span></label>`).join('')
const pendingPR = target => `<section class="lg-pub-card">${identity(target)}
  <strong>${esc(target.pr.title)}</strong><p>${esc(t('Criação sem recibo. A próxima autorização consulta o PR existente e só tenta criá-lo de novo se nenhum for encontrado.'))}</p></section>`

function commit(publication, drafts, mode) {
  return `${intro(t('Organizar commits'), t('Os commits ficam só no seu computador até o push.'))}
    <div class="lg-pub-mode" role="group" aria-label="${esc(t('Estratégia de commits'))}">
      ${button(esc(t('Por unidade funcional')), 'grouped', `aria-pressed="${mode === 'grouped'}"`)}
      ${button(esc(t('Um commit por repositório')), 'single', `aria-pressed="${mode === 'single'}"`)}
    </div>
    ${publication.repos.map((target, index) => `<section class="lg-pub-card">${identity(target)}
      ${isCommitted(target) ? success(t('Commit confirmado')) :
      messages(drafts.get(target.repo) ?? [], index)}
      ${!isCommitted(target) && !drafts.get(target.repo)?.length ? `<p>${esc(t('As alterações desta branch já estão commitadas.'))}</p>` : ''}
    </section>`).join('')}
    <footer class="lg-pub-actions">${primary(esc(t('Autorizar commits')), 'commit')}</footer>`
}

const sha = target => target.pushed?.head ?? target.committed?.head ?? target.head ?? ''

function push(publication) {
  return `${intro(t('Enviar branches'), t('Só a branch da entrega vai para o remoto. A base não muda.'))}${publication.repos.map(target => `<section class="lg-pub-card">
    ${identity(target)}
    <div class="lg-pub-state">${isPushed(target) ? success(t('Push confirmado')) : `<p>${esc(t('Aguardando push'))}</p>`}
      ${sha(target) ? `<code title="${esc(sha(target))}">${esc(sha(target).slice(0, 8))}</code>` : ''}</div>
    </section>`).join('')}
    <footer class="lg-pub-actions">${primary(esc(t('Autorizar push')), 'push')}</footer>`
}

// Sem nenhum PR a criar, a entrega ainda pode ser concluída: a branch já está no remoto.
function pr(publication, cards) {
  const { active } = cards, only = publication.repos.length === 1
  const authorize = primary(esc(active.length ? t('Autorizar PRs') : t('Concluir sem PR')), 'pr')
  const inside = only && active.length && !active[0].pendingIntent
  return `${intro(t('Criar pull requests'), t('Confira cada PR. Nada sai do seu computador antes da sua autorização.'))}${publication.repos.map((target, index) => {
    if (target.receipt) return receipt(target)
    if (target.pendingIntent) return pendingPR(target)
    return cards.view(target, index, inside ? authorize : '')
  }).join('')}
  ${inside || cards.editing ? '' : `<footer class="lg-pub-actions">${authorize}</footer>`}`
}

function receipt(target) {
  let href = ''
  try {
    const url = new URL(target.receipt?.url)
    if (url.protocol === 'https:' && !url.username && !url.password) href = url.href
  } catch {}
  if (target.receipt?.manual) return `<section class="lg-pub-card" data-created>${identity(target)}
    <div class="lg-pub-state">${success(t('Branch enviada. Falta criar o PR.'))}${href ? button(esc(t('Criar PR')), 'link', `data-href="${esc(target.receipt.url)}"`) : ''}</div></section>`
  if (!target.receipt) return `<section class="lg-pub-card">${identity(target)}
    <p>${esc(t('Sem PR. A branch continua no remoto.'))}</p></section>`
  return `<section class="lg-pub-card" data-created>${identity(target)}
    <div class="lg-pub-state">${success(target.receipt?.number ? t('PR #{number} criado', { number: target.receipt.number }) : t('PR criado'))}
      ${href ? button(esc(t('Abrir PR')), 'link', `data-href="${esc(href)}" title="${esc(href)}"`) : ''}</div>
  </section>`
}

function done(publication) {
  const created = publication.repos.filter(target => target.receipt && !target.receipt.manual).length
  return `${intro(publication.phase === 'follow' ? t('PR criado') : t('Entrega concluída'), publication.repos.some(target => target.receipt?.manual) ? t('Crie o PR na página do provedor. A entrega continua no Fluxo.') : created ? tn(created, '{n} pull request criado.', '{n} pull requests criados.') : t('Nenhum pull request foi criado.'))}${publication.repos.map(receipt).join('')}`
}

export function mountPublication(element, { getJob, command, nativeDiff = false, loadDiffs }) {
  let job = getJob()
  let disposed = false, busy = false, mode = 'grouped', quick = true
  let error = '', doing = '', approvalKey = '', roundIndex = -1
  // Leitura: arquivo aberto, filtro da lista e quantas linhas do diff já apareceram.
  let editing = false, current = '', reading = false, query = '', unseen = false, listed = null, limit = pageRows
  const diffs = createDiffs({ load: loadDiffs, onReady: () => draw() })
  const parse = Object.assign(file => diffs.parse(file), { stats: diffs.stats })
  const commitDrafts = new Map()
  const body = document.createElement('section')
  const dialog = document.createElement('dialog')
  body.className = 'lg-publication'
  dialog.className = 'lg-dialog lg-pub-dialog'
  element.replaceChildren(body, dialog)
  const cards = createPRCards({ body, getRepos: () => job.publication.repos, draw, execute, command,
    saved: next => { if (!disposed) update(next?.publication ? next : getJob()) } })

  function initialize(publication) {
    for (const target of publication.repos) {
      if (!commitDrafts.has(target.repo)) {
        commitDrafts.set(target.repo, (target.groups ?? []).map(group => ({ ...group, paths: [...group.paths] })))
      }
    }
  }

  function draw() {
    if (disposed) return
    const publication = job?.publication
    if (!publication) {
      body.textContent = t('A publicação ficará disponível após a revisão independente.')
      return
    }
    initialize(publication)
    const files = reviewFiles()
    const state = readerState(files)
    // Equipe que pede um pedido por passo não vê o atalho que faz os três de uma vez.
    if (publication.separate) quick = false
    const together = quick && publishing(publication.phase)
    const panel = together ? () => publish(job, commitDrafts, cards, busy) : {
      review: () => review(job, files, state, roundIndex),
      commit: () => commit(publication, commitDrafts, mode),
      push: () => issueChoice(job) + push(publication),
      pr: () => pr(publication, cards),
      follow: () => done(publication),
      done: () => done(publication),
    }[publication.phase]
    if (!panel) return
    const message = busy ? t('Aguardando confirmação da operação…') : error || publication.error
    // Depois da aprovação, a ação da etapa vem primeiro. O código fica abaixo, para consulta.
    const page = `${panel()}${publication.phase === 'review' ? '' : changes(files, state)}`
    const settle = smoothCards(body)
    patchView(body, `${timeline(publication.phase, quick)}
      <p class="lg-pub-feedback" role="status" ${message ? '' : 'hidden'}>${esc(message)}</p>
      <div class="lg-pub-page" data-key="${together ? 'publish' : publication.phase}" aria-label="${esc(t(titles[together ? 'publish' : publication.phase === 'follow' ? 'done' : publication.phase]))}" ${busy ? `inert data-doing="${esc(doing)}"` : ''}>${page}</div>`)
    settle()
  }

  function update(next = getJob()) {
    const identity = JSON.stringify([next?.id, next?.revision, next?.publication?.repos.map(repo => [repo.repo, repo.tree])])
    if (approvalKey !== identity) {
      approvalKey = identity
      editing = false
      closeReader()
      diffs.retry()
      query = ''
      unseen = false
      roundIndex = -1
      commitDrafts.clear()
      cards.reset()
      if (dialog.open) dialog.close()
    } else if (next?.publication?.phase !== job?.publication?.phase && !(quick && publishing(next?.publication?.phase) && publishing(job?.publication?.phase))) {
      closeReader()
      cards.reset()
      roundIndex = -1
      if (dialog.open) dialog.close()
    }
    job = next
    draw()
  }

  async function execute(action, input, { refresh = true } = {}) {
    if (busy || disposed) return
    busy = true
    doing = action
    error = ''
    draw()
    try {
      const next = await command(action, input)
      if (!disposed && refresh) update(next?.publication ? next : getJob())
    } catch (failure) {
      if (!disposed) {
        error = failure?.message || t('Não foi possível confirmar a operação.')
        if (refresh) update(getJob())
      }
    } finally {
      busy = false
      draw()
    }
  }

  function confirm(title, details, action, input, placeholder = '', required = true) {
    dialog.setAttribute('aria-label', title)
    dialog.innerHTML = `<form><h2>${esc(title)}</h2><p>${esc(details)}</p>${placeholder ?
      `<label>${esc(placeholder)}<textarea name="note" maxlength="2000" rows="5" ${required ? 'required' : ''}></textarea></label>` : ''}
      <footer class="lg-pub-actions">${button(esc(t('Cancelar')), 'close')}<button type="submit" class="lg-accent">${esc(t('Confirmar'))}</button></footer></form>`
    dialog.querySelector('[data-pub=close]').onclick = () => dialog.close()
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault()
      const form = event.currentTarget
      const value = placeholder ? form.elements.note.value.trim() : ''
      if (required && placeholder && !value) return
      dialog.close()
      void execute(action, typeof input === 'function' ? input(value) : input)
    }
    dialog.showModal()
  }

  function reviewFiles() {
    const archived = job.reviewRounds?.[roundIndex]
    return archived ? archived.files.map(file => ({ ...file, key: key(file.repo, file.path) })) : fields(job.publication)
  }

  const seenFiles = () => new Set(job.publication.seen.map(item => key(item.repo, item.path)))
  function closeReader() {
    current = ''
    reading = false
    listed = null
    limit = pageRows
  }

  function readerState(files) {
    const { phase, comments = [] } = job.publication
    const archived = phase === 'review' ? job.reviewRounds?.[roundIndex] : null
    const reviewing = phase === 'review' && !archived
    const seen = reviewing ? seenFiles() : new Set()
    // Na revisão larga, um arquivo já fica ao lado da lista. Nas outras etapas, só abre a pedido.
    const beside = phase === 'review'
    const file = files.find(item => item.key === current) ??
      (beside ? files.find(item => !seen.has(item.key)) ?? files[0] : null)
    return { file, reading, seen, reviewing, comments: archived ? archived.comments ?? [] : comments, query, unseen, limit, parse,
      edited: editing && reviewing, nativeDiff: nativeDiff && reviewing, openable: nativeDiff && !archived && files.length > 0,
      foldable: !beside && files.length > 5, listed: listed ?? (beside || files.length <= 5) }
  }

  function read(file) {
    current = file.key
    reading = true
    limit = pageRows
    draw()
    const target = body.querySelector('.lg-pub-reader')
    target?.scrollIntoView({ block: 'start' })
    target?.querySelector('[data-pub=go]:not(:disabled), .lg-pub-back')?.focus({ preventScroll: true })
  }

  function backToList() {
    reading = false
    const last = current
    if (job.publication.phase !== 'review') current = ''
    draw()
    const row = [...body.querySelectorAll('.lg-pub-file')].find(item => item.dataset.key === last)
    ;(row ?? body.querySelector('.lg-pub-heading'))?.scrollIntoView({ block: 'center' })
    row?.querySelector('.lg-pub-toggle').focus({ preventScroll: true })
  }

  body.onclick = event => {
    const control = event.target.closest('[data-pub]')
    if (!control || !body.contains(control) || busy) return
    const action = control.dataset.pub
    const publication = job.publication
    const files = reviewFiles()
    const file = files[Number(control.closest('[data-file]')?.dataset.file ?? -1)]
    if (action === 'file') read(file)
    else if (action === 'go') read(files[files.indexOf(file) + Number(control.dataset.step)])
    else if (action === 'list') backToList()
    else if (action === 'more') {
      limit += pageRows
      draw()
    } else if (action === 'fold') {
      const open = readerState(files).listed
      closeReader()
      listed = !open
      draw()
    } else if (action === 'unseen') {
      unseen = !unseen
      draw()
    } else if (action === 'edit') {
      const { repo, path } = file
      const line = parse(file).rows.find(row => row.tone === 'add')?.line
      void execute(action, { repo, path, ...(line ? { line } : {}) }, { refresh: false }).then(() => {
        if (disposed || error) return
        editing = true
        draw()
      })
    } else if (action === 'edited') {
      void command('check', {}).then(result => {
        if (result.edited) return execute(action, {})
        error = t('Nenhum arquivo da entrega mudou desde a revisão.')
        draw()
      }).catch(failure => { error = failure.message; draw() })
    } else if (action === 'tab') {
      void execute(action, {}, { refresh: false })
    } else if (action === 'witness') {
      const { repo, path } = file, inside = reading
      void execute('seen', { repo, path, seen: true }).then(() => {
        const seen = seenFiles()
        if (disposed || error || !seen.has(file.key)) return
        const next = [...files.slice(files.indexOf(file) + 1), ...files].find(item => !seen.has(item.key))
        if (next) read(next)
        else {
          current = ''
          if (inside) backToList()
          else draw()
        }
      })
    } else if (action === 'seen' || action === 'line' || action === 'diff') {
      const { repo, path } = file
      if (action === 'seen') {
        const seen = publication.seen.some(item => item.repo === repo && item.path === path)
        void execute(action, { repo, path, seen: !seen })
      } else if (action === 'diff') void execute(action, { repo, path }, { refresh: false })
      else {
        const line = Number(control.dataset.line)
        confirm(t('Comentar linha {line}', { line }), path, 'comment', text => ({ repo, path, line, text }), t('Comentário'))
      }
    } else if (action === 'adjust') {
      confirm(t('Pedir ajustes'), t('O Developer recebe seus comentários, e a nova versão volta para você.'), action, note => ({ note }), t('Orientação para os ajustes'), !publication.comments.length)
    } else if (action === 'approve' && publicationReady(publication)) {
      confirm(t('Aprovar revisão'), t('A aprovação vale para esta revisão dos arquivos.'), action, {})
    } else if (action === 'grouped' || action === 'single') {
      mode = action
      for (const target of publication.repos) {
        const groups = target.groups ?? []
        commitDrafts.set(target.repo, mode === 'single' && groups.length ?
          [{ message: groups[0].message, paths: groups.flatMap(group => group.paths) }] :
          groups.map(group => ({ ...group, paths: [...group.paths] })))
      }
      draw()
    } else if (action === 'steps') {
      quick = false
      draw()
    } else if (action === 'publish') {
      const blank = publication.repos.find(target => !isCommitted(target) && commitDrafts.get(target.repo).some(group => !group.message.trim()))
      const incomplete = cards.active.find(target => !job.pullRequests?.[target.repo] && (!target.pr.title.trim() || !target.pr.summary?.trim()))
      if (blank || incomplete) {
        error = blank ? t('Preencha a mensagem de cada commit.') : t('Preencha o título e o resumo de cada PR.')
        return blank ? draw() : cards.open(publication.repos.indexOf(incomplete))
      }
      let answers
      try { answers = readAnswers(body, job) }
      catch (failure) { error = failure.message; draw(); return }
      void execute('publish', { answers, closeTicket: body.querySelector('[data-close-ticket]:checked:not(:disabled)') !== null, repos: publication.repos.map(({ repo, pr }) => ({ repo, groups: commitDrafts.get(repo), pr })) })
    } else if (action === 'commit') {
      const repos = publication.repos.filter(target => !isCommitted(target)).map(target => ({
        repo: target.repo, groups: commitDrafts.get(target.repo),
      }))
      if (repos.some(target => target.groups.some(group => !group.message.trim()))) {
        error = t('Preencha a mensagem de cada commit.')
        return draw()
      }
      confirm(t('Autorizar commits'), repos.map(target => target.repo + ' · ' + tn(target.groups.length, '{n} commit', '{n} commits')).join('\n'), 'commit', { repos })
    } else if (action === 'push') {
      confirm(t('Autorizar push'), publication.repos.filter(target => !isPushed(target))
        .map(target => target.repo + ' · ' + target.branch).join('\n'), 'push', {closeTicket: !!body.querySelector('[data-close-ticket]:checked:not(:disabled)')})
    } else if (cards.click(action, control)) return
    else if (action === 'pr') {
      const repos = cards.active.map(({ repo, pr }) => ({ repo, pr }))
      const incomplete = cards.active.find(({ pr }) => !pr.title.trim() || !pr.summary?.trim())
      if (incomplete) {
        error = t('Preencha o título e o resumo de cada PR.')
        return cards.open(publication.repos.indexOf(incomplete))
      }
      if (!repos.length) return confirm(t('Concluir sem PR'), t('Nenhum PR será criado. Os commits continuam na branch, no remoto.'), 'pr', { repos })
      confirm(t('Autorizar abertura dos PRs'),
        repos.map(target => {
          const config = publication.repos.find(repo => repo.repo === target.repo)
          return config.repo + ' · ' + config.branch + ' → ' + config.base + (target.pr.draft ? ' · ' + t('Draft') : '')
        }).join('\n') + '\n' + t('A entrega termina após a confirmação de todos os PRs.'), 'pr', { repos })
    } else if (action === 'link') void execute(action, { url: control.dataset.href }, { refresh: false })
  }
  body.onchange = event => {
    updateAnswerChoice(event.target)
    if (event.target.dataset.pr) return cards.input(event.target)
    if (!event.target.matches('[data-round]')) return
    roundIndex = Number(event.target.value)
    closeReader()
    draw()
  }
  body.oninput = event => {
    const field = event.target
    if (field.dataset.pr) return field.dataset.pr === 'template' ? undefined : cards.input(field)
    if (field.matches('[data-filter]')) {
      query = field.value
      return draw()
    }
    const target = job.publication.repos[Number(field.dataset.repo)]
    if (!target) return
    if (field.dataset.field === 'message') commitDrafts.get(target.repo)[Number(field.dataset.group)].message = field.value
  }
  body.onsubmit = event => {
    event.preventDefault()
    cards.submit()
  }
  body.onkeydown = event => cards.key(event)

  update(job)
  return {
    update,
    destroy() {
      disposed = true
      cards.reset()
      if (dialog.open) dialog.close()
      element.replaceChildren()
    },
  }
}
