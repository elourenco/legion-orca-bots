import { selectedPoints, reviewPoints } from './review-points.mjs'
import { esc } from './ui.mjs'
import { t } from './i18n.mjs'

export function actionable(pull, follow, legacy) {
  if (!pull?.review) return legacy(follow, pull)
  return reviewPoints(pull.review)
}

// No field is selected implicitly. Resolving and conditional reopening are
// separate choices from sending text, within the single authorization.
const symbol = path => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`

const choice = (key, label, description, glyph) =>
  `<label class="lg-replies-option" title="${esc(description)}"><input type="checkbox" data-${key} aria-label="${esc(description)}">
    ${symbol(glyph)}<span>${esc(label)}</span></label>`

export function answersView(job, { standalone = false } = {}) {
  const rows = selectedPoints(job)
  if (!rows.length || job.answerBatch) return ''
  const submit = standalone ? `<div class="lg-replies-submit">
    <button type="submit" class="lg-accent">${symbol('M21 3 3 10l7 3 3 7 8-17ZM10 13 21 3')}
      ${esc(t('Publicar respostas'))}</button></div>` : ''
  return `<details class="lg-replies-list" data-key="review-answers">
    <summary>${symbol('M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6')}
      <span>${esc(t('Respostas do review'))}</span><b>${rows.length}</b></summary>
    <div class="lg-replies-body"><p class="lg-replies-hint">${esc(t('Só as respostas preenchidas serão publicadas. Mantenha divergências abertas.'))}</p>
    ${rows.map((row,index) => {
      const author = row.author || row.kind
      const initial = Array.from(author.trim())[0]?.toUpperCase() || '?'
      const location = row.path ? row.path + (row.line ? ':' + row.line : '') : ''
      return `<section data-point="${index}" class="lg-replies-point" data-key="answer-${esc(row.repo)}-${esc(row.pointId)}" aria-label="${esc(author)} · ${esc(row.repo)}">
        <header><b class="lg-replies-avatar" aria-hidden="true">${esc(initial)}</b>
          <strong title="${esc(author)}">${esc(author)}</strong>
          <small title="${esc(row.repo)}">${symbol('M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z')}<span>${esc(row.repo)}</span></small>
        </header>
        ${location ? `<code>${esc(location)}</code>` : ''}
        <p class="lg-replies-comment">${esc(row.text)}</p>
        <label class="lg-replies-reply">${symbol('M9 5 3 11l6 6M3 11h10a7 7 0 0 1 7 7v1')}
          <textarea rows="1" maxlength="4000" data-answer aria-label="${esc(t('Resposta'))}" placeholder="${esc(t('Resposta'))}…"></textarea>
        </label>
        ${row.kind !== 'thread' ? '' : `<div class="lg-replies-actions">
          ${choice('resolve', t('Resolver thread'), t('Resolver após confirmar a correção e a resposta'), 'M5 12l4 4L19 6')}
          ${choice('reopen', t('Reabrir se mudar'), t('Reabrir se chegar um comentário durante a resolução'), 'M4 4v6h6M4 10a8 8 0 1 1 1 7')}
        </div>`}
      </section>`
    }).join('')}${submit}</div></details>`
}

export function updateAnswerChoice(field) {
  if (!field.matches('[data-resolve]') || field.checked) return
  const reopen = field.closest('[data-point]')?.querySelector('[data-reopen]')
  if (reopen) reopen.checked = false
}

export function readAnswers(root, job) {
  const rows = selectedPoints(job)
  return [...root.querySelectorAll('[data-point]')].flatMap(field => {
    const row = rows[Number(field.dataset.point)]
    const body = field.querySelector('[data-answer]').value.trim()
    const resolve = !!field.querySelector('[data-resolve]')?.checked
    const reopen = !!field.querySelector('[data-reopen]')?.checked
    if ((!body && (resolve || reopen)) || (reopen && !resolve)) throw Error(t('Confira a resposta e as permissões de cada ponto.'))
    return body ? [{ id:row.pointId, repo:row.repo, body, resolve, reopen }] : []
  })
}
export function batchResults(job) {
  const labels = { resolved:t('Resolvida'), reopened:t('Reaberta'), answered:t('Respondido'),
    stale:t('Revisão anterior'), uncertain:t('A confirmar') }
  return job.answerBatch?.points.map(p => `<p data-key="receipt-${esc(p.id)}">${esc(p.repo)} · ${esc(p.id)} · ${esc(labels[p.state] ?? t('Pendente'))}</p>`).join('') ?? ''
}
