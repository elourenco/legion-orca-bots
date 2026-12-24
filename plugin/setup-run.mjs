// Tela de Configurar tudo: o elmo do Legion no centro, um anel com uma parte por etapa e
// os especialistas em volta. A cena é montada uma vez; cada etapa só troca os estados,
// para as animações não recomeçarem.
import { esc, icon } from './ui.mjs'
import { avatarMarkup } from './team-diagram.mjs'

const size = 320
const middle = size / 2
const maxNodes = 12 // os demais viram +n
const round = value => Math.round(value * 100) / 100
const point = (turn, radius) => {
  const angle = (turn - .25) * 2 * Math.PI
  return [round(middle + Math.cos(angle) * radius), round(middle + Math.sin(angle) * radius)]
}
const marks = {
  done: icon('check'),
  failed: icon('alert'),
  current: '<i class="sr-spin"></i>',
  todo: '',
}

function arc(i, total) {
  const gap = .012
  const [x1, y1] = point(i / total + gap, 92)
  const [x2, y2] = point((i + 1) / total - gap, 92)
  return `M${x1} ${y1}A92 92 0 0 1 ${x2} ${y2}`
}

function nodesOf(members) {
  if (members.length <= maxNodes) return members.map(avatarMarkup)
  return [...members.slice(0, maxNodes - 1).map(avatarMarkup), '+' + (members.length - maxNodes + 1)]
}

function sceneMarkup(steps) {
  return `<div class="sr-stage" aria-hidden="true">
    <svg viewBox="0 0 ${size} ${size}">
      <defs><clipPath id="sr-helm"><path d="M5 26Q6 13 17 7L32 1L47 7Q58 13 59 26L58 31L55 49L37 62H27L9 49L6 31Z"/></clipPath>
        <linearGradient id="sr-beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sr-core)" stop-opacity="0"/><stop offset="1" stop-color="var(--sr-core)" stop-opacity=".85"/></linearGradient></defs>
      <circle class="sr-ticks" cx="${middle}" cy="${middle}" r="154"/>
      <circle class="sr-orbit" cx="${middle}" cy="${middle}" r="68"/>
      <circle class="sr-wave" cx="${middle}" cy="${middle}" r="150"/><circle class="sr-wave sr-late" cx="${middle}" cy="${middle}" r="150"/>
      <g data-sr-spokes></g>
      ${steps.map((_, i) => `<path class="sr-track" d="${arc(i, steps.length)}"/><path class="sr-part" data-sr-part pathLength="1" d="${arc(i, steps.length)}"/>`).join('')}
      <g class="sr-float"><g transform="translate(108.8 106) scale(1.6)">
        <path class="sr-guard sr-left" d="M6 31L17 36L19 44L27 50V62L9 49Z"/><path class="sr-guard sr-right" d="M58 31L47 36L45 44L37 50V62L55 49Z"/>
        <path class="sr-helm" d="M5 26Q6 13 17 7L32 24L47 7Q58 13 59 26L37 34V42L32 47L27 42V34Z"/>
        <path class="sr-core" d="M32 1C34 6 36 8 42 10C36 12 34 14 32 19C30 14 28 12 22 10C28 8 30 6 32 1Z"/>
        <g clip-path="url(#sr-helm)"><rect class="sr-scan" x="0" y="-22" width="64" height="22" fill="url(#sr-beam)"/></g>
      </g></g>
    </svg><div data-sr-nodes></div></div>`
}

export function mountRun(root, { steps }) {
  const document = root.ownerDocument
  const view = document.createElement('div')
  view.className = 'sr-run'
  view.innerHTML = `${sceneMarkup(steps)}
    <header><p class="sr-count" data-sr-count></p><h1 tabindex="-1"></h1><p class="sv-lead" data-sr-lead></p></header>
    <ol class="sr-steps">${steps.map(() => '<li><span class="sr-mark" aria-hidden="true"></span><div class="sv-text"><b></b><small hidden></small></div></li>').join('')}</ol>
    <p class="sv-visually-hidden" role="status" data-sr-live></p>
    <div class="sr-end" data-sr-end></div>`
  root.replaceChildren(view)
  const query = selector => view.querySelector(selector)
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value }
  let crew = 0

  function place(members) {
    const nodes = nodesOf(members)
    if (crew || !nodes.length) return
    crew = nodes.length
    view.style.setProperty('--sr-crew', crew)
    query('[data-sr-spokes]').innerHTML = nodes.map((_, i) => {
      const [x1, y1] = point(i / crew, 70)
      const [x2, y2] = point(i / crew, 114)
      return `<g style="--i:${i}"><line class="sr-spoke" pathLength="1" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>
        <line class="sr-pulse" pathLength="1" x1="${x2}" y1="${y2}" x2="${x1}" y2="${y1}"/></g>`
    }).join('')
    query('[data-sr-nodes]').innerHTML = nodes.map((face, i) => {
      const [x, y] = point(i / crew, 132)
      return `<span class="sr-node" style="--i:${i};left:${round(x / size * 100)}%;top:${round(y / size * 100)}%"><i>${face}</i></span>`
    }).join('')
  }

  return {
    // state: 'running', 'failed' ou 'done'. `index` é a etapa corrente.
    update({ state, index, title, count, lead, members, rows, live = '', end = '' }) {
      place(members)
      view.dataset.state = state
      view.dataset.phase = state === 'done' ? steps.length : index
      text(query('h1'), title)
      text(query('[data-sr-count]'), count)
      text(query('[data-sr-lead]'), lead)
      text(query('[data-sr-live]'), live)
      const items = view.querySelectorAll('.sr-steps > li')
      const parts = view.querySelectorAll('[data-sr-part]')
      rows.forEach((row, i) => {
        if (items[i].dataset.state !== row.state) {
          items[i].dataset.state = parts[i].dataset.state = row.state
          items[i].querySelector('.sr-mark').innerHTML = marks[row.state]
        }
        text(items[i].querySelector('b'), row.title)
        const detail = items[i].querySelector('small')
        text(detail, row.detail)
        detail.hidden = !row.detail
      })
      const area = query('[data-sr-end]')
      if (end && !area.childElementCount) area.innerHTML = end
    },
  }
}

// Avisos da conclusão: não impedem o uso, então ficam acima do botão.
export const endMarkup = (notes, action) => `${notes.length ? `<div class="sv-notes">${notes.map(note =>
  `<p class="sv-attention">${icon('alert')}<span>${esc(note)}</span></p>`).join('')}</div>` : ''}${action}`
