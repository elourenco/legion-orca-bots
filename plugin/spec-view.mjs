// A especificação numerada no leitor. O texto continua igual ao Markdown: os comentários da pessoa
// guardam posições nele. Por isso só entram elementos sem texto, classes e atributos.
import { t, tn } from './i18n.mjs'
import { esc } from './ui.mjs'
import { criteriaOf } from './requirements.mjs'
import { proofNote, shield } from './proof-view.mjs'

const svg = markup => {
  const template = document.createElement('template')
  template.innerHTML = markup
  return template.content.firstElementChild
}

// Envolve o começo do texto do elemento. Devolve null quando ele não começa assim.
function wrapStart(node, pattern, className) {
  const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()
  const found = text && pattern.exec(text.data)
  if (!found) return null
  if (found[0].length < text.data.length) text.splitText(found[0].length)
  const span = document.createElement('span')
  span.className = className
  text.replaceWith(span)
  span.append(text)
  return span
}

export function decorateSpec(content, contract) {
  if (!contract) return
  const wanted = new Map(contract.requirements.map(row => [row.id, row]))
  const known = new Set(criteriaOf(contract).map(row => row.id))
  let order = 1
  for (const head of [...content.children].filter(node => /^H[2-6]$/.test(node.tagName))) {
    const id = /^R\d{1,3}(?!\d|\.\d)/.exec(head.textContent)?.[0]
    if (!wanted.has(id)) continue
    const card = document.createElement('section')
    card.className = 'sp-req'
    card.style.setProperty('--i', order++)
    const parts = [head]
    for (let next = head.nextSibling; next && !/^H[1-6]$/.test(next.nodeName); next = next.nextSibling) parts.push(next)
    head.before(card)
    card.append(...parts)
    wrapStart(head, /^R\d+/, 'sp-id')
    const rest = head.querySelector('.sp-id')?.nextSibling
    if (rest?.nodeType === Node.TEXT_NODE) {
      const gap = /^[\s·:.)–—-]+/.exec(rest.data)
      if (gap) {
        if (gap[0].length < rest.data.length) rest.splitText(gap[0].length)
        const hidden = document.createElement('span')
        hidden.className = 'sp-off'
        rest.replaceWith(hidden)
        hidden.append(rest)
      }
    }
  }
  for (const item of content.querySelectorAll('.sp-req > ul > li')) {
    const id = /^(?:\[[ xX]\]\s*)?(R\d{1,3}\.\d{1,3})/.exec(item.textContent)?.[1]
    if (!known.has(id)) continue
    item.className = 'sp-crit'
    item.dataset.criterion = id
    wrapStart(item, /^\[[ xX]\]\s*/, 'sp-off')
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.startsWith(id)) {
      const host = node.parentElement
      if (node.data.length > id.length) node.splitText(id.length)
      const key = document.createElement('span')
      key.className = 'sp-key'
      if (host.tagName === 'STRONG' && host.textContent === id) host.className = 'sp-key'
      else { node.replaceWith(key); key.append(node) }
      break
    }
    item.prepend(svg(shield('wait')))
  }
  // Quando a dúvida aparece no topo, com botões, a lista original some da vista. Nas outras versões ela fica no texto.
  const open = new Set(contract.questions.filter(row => row.answer === undefined).map(row => row.id))
  for (const item of content.querySelectorAll('ul > li')) {
    const match = /^\[[ xX]\]\s*(Q\d{1,3})/.exec(item.textContent)
    if (!match) continue
    wrapStart(item, /^\[[ xX]\]\s*/, 'sp-off')
    if (!open.has(match[1])) continue
    item.classList.add('sp-q')
    const list = item.parentElement
    if (![...list.children].every(row => row.classList.contains('sp-q'))) continue
    list.classList.add('sp-q')
    const head = list.previousElementSibling
    if (/^H[1-6]$/.test(head?.tagName ?? '')) head.classList.add('sp-q')
  }
}

// Atualiza os escudos no lugar, para as transições acontecerem.
export function paintSpec(content, proof) {
  // Uma entrega anterior a este recurso não tem andamento para mostrar.
  content.classList.toggle('sp-plain', !proof)
  const rows = new Map(proof?.items?.map(row => [row.id, row]) ?? [])
  for (const item of content.querySelectorAll('[data-criterion]')) {
    const row = rows.get(item.dataset.criterion)
    const state = row?.state ?? 'wait', note = row && proof.approved ? proofNote(row, proof.building) : ''
    if (item.dataset.state !== state) item.dataset.state = state
    if (item.firstElementChild.dataset.state !== state) item.firstElementChild.dataset.state = state
    if (note) { if (item.dataset.note !== note) item.dataset.note = note } else delete item.dataset.note
  }
}

export function askView(question, left) {
  return `<small>${esc(left > 1 ? tn(left, '{n} dúvida antes de começar', '{n} dúvidas antes de começar') : t('1 dúvida antes de começar'))}</small><h2>${esc(question.text)}</h2>
    ${question.options.length ? `<div class="sp-options">${question.options.map((option, i) => `<button type="button" data-choice="${i}">${esc(option.label)}${i ? '' : `<small>${esc(t('Sugestão da equipe'))}</small>`}</button>`).join('')}</div>`
      : `<p class="hint">${esc(t('Responda em “Pedir ajustes”, no painel da entrega.'))}</p>`}`
}

export const sealView = saved => `${shield('ok')}<div><b>${esc(t('Especificação comprovada'))}</b>${saved ? `<small>${esc(t('Guardada em {path}', { path: saved }))}</small>` : ''}</div>`
