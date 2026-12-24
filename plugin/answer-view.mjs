// Consulta respondida: a cena recolhe ao lado do título e a resposta ocupa a tela.
import { esc, icon, duration } from './ui.mjs'
import { t } from './i18n.mjs'
import { answered } from './answer.mjs'

const rich = text => esc(text).replace(/`([^`]+)`/g, '<code>$1</code>')
const took = ms => ms < 60_000 ? t('{n} s', { n: Math.max(1, Math.floor(ms / 1000)) }) : duration(ms)

export const answerTitle = (job, elapsed) => `<div class="lg-title cq-title" data-version="${job.version}" data-key="title-${esc(job.id)}">
    <h1>${esc(job.request.title)}</h1>
    <p role="status"><b data-status="done">${esc(t('Respondida em {time}', { time: took(elapsed) }))}</b> · ${esc(job.request.repos.join(', '))}</p></div>`

export function answerView(job) {
  const result = answered(job)
  const { sections = [], attention = [] } = result?.answer ?? {}
  return `<div class="cq" data-key="answer">
    ${result ? `<p class="cq-lead">${rich(result.summary)}</p>` : ''}
    ${sections.map((section, i) => `<section data-key="section-${i}"><h2>${esc(section.title)}</h2><dl>${section.rows.map(row =>
      `<div><dt>${rich(row.label)}</dt><dd>${rich(row.text)}</dd></div>`).join('')}</dl></section>`).join('')}
    ${attention.length ? `<section class="cq-attention" data-key="attention"><h2>${esc(t('Vale atenção'))}</h2>${attention.map((item, i) =>
      `<div><p>${rich(item.text)}</p><button type="button" class="link" data-act="answer-delivery" data-value="${i}">${esc(t('Criar entrega'))} →</button></div>`).join('')}</section>` : ''}
    <div class="cq-end">${job.hasChat ? `<button type="button" class="lg-accent" data-act="job-chat">${esc(t('Continuar no chat'))}</button>` : ''}
      ${result ? `<button type="button" class="cq-copy" data-act="answer-copy" aria-label="${esc(t('Copiar resposta'))}" title="${esc(t('Copiar resposta'))}">${icon('copy')}${icon('check')}</button>` : ''}</div>
  </div>`
}

// A cena fica grande até as faíscas saírem e só então recolhe, enquanto a resposta sobe.
export function arrive(root, from) {
  const stage = root.querySelector('.cq-hero .ds-stage')
  if (!stage || !from?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const to = stage.getBoundingClientRect()
  if (!to.width) return
  const large = `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.width / to.width})`
  stage.animate([{ transform: large }, { transform: large, offset: .5, easing: 'cubic-bezier(.3, .8, .2, 1)' }, { transform: 'none' }], { duration: 1700 })
  for (const [i, part] of [...root.querySelectorAll('.cq-title, .cq > *, .ds-footer')].entries())
    part.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 520, delay: 1200 + i * 90, fill: 'backwards', easing: 'cubic-bezier(.2, .8, .2, 1)' })
}
