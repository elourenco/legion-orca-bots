import { esc } from './ui.mjs'
import { stepRole, stepTitle } from './monitor.mjs'
import { labels } from './observability.mjs'
import { localeTag, t } from './i18n.mjs'

const live = state => state === 'running' || state === 'starting'
const boundary = entry => entry.type === 'start' || entry.type === 'finish'
const title = entry => stepTitle(entry.label).replace(/^./u, c => c.toLocaleUpperCase(localeTag()))

// Keep one button per step. Only geometry changes when the sidebar is resized.
export function executionGraph(host, groups, selectedId, onSelect) {
  const entries = groups.flat()
  const nodes = new Map(entries.map(n => [n.id, n]))
  const edges = entries.flatMap(node => (node.deps || []).filter(id => nodes.has(id)).map(from => ({ from, to: node.id })))
  const cards = entries.map(entry => {
    const caption = boundary(entry) ? '' : `<small>${esc(stepRole(entry))}${entry.repo ? ' · ' + esc(entry.repo) : ''}</small>`
    return `<button type="button" class="eg-node" data-graph-node="${esc(entry.id)}" aria-pressed="${entry.id === selectedId}"
      title="${esc(entry.label)}" data-terminal="${boundary(entry)}">
      <span class="eg-mark" aria-hidden="true"></span><span class="eg-copy">${caption}<strong>${esc(title(entry))}</strong></span>
      <span class="eg-state"></span></button>`
  })
  host.innerHTML = `<div class="eg" role="group" aria-label="${esc(t('Grafo da entrega'))}">
    <div class="eg-controls">
      <button type="button" data-graph-zoom="out" aria-label="${esc(t('Reduzir zoom'))}">−</button>
      <button type="button" data-graph-zoom="reset" title="${esc(t('Restaurar zoom'))}" aria-label="${esc(t('Restaurar zoom'))}"><output aria-label="${esc(t('Zoom'))}"></output></button>
      <button type="button" data-graph-zoom="in" aria-label="${esc(t('Ampliar zoom'))}">+</button>
      <button type="button" data-graph-zoom="fit" title="${esc(t('Ajustar à largura'))}">${esc(t('Ajustar'))}</button>
      <button type="button" data-graph-zoom="current">${esc(t('Etapa atual'))}</button>
    </div>
    <div class="eg-viewport" tabindex="0" aria-label="${esc(t('Área rolável do grafo'))}">
      <div class="eg-size"><div class="eg-stage">
        <svg aria-hidden="true">${edges.map(() => '<g><path/><path class="eg-flow" pathLength="1"/><path class="eg-tip"/></g>').join('')}</svg>
        ${cards.join('')}
      </div></div>
    </div></div>`
  const viewport = host.querySelector('.eg-viewport')
  const stage = host.querySelector('.eg-stage')
  const svg = stage.querySelector('svg')
  const buttons = [...stage.querySelectorAll('button')]
  const paths = [...svg.children]
  const coords = new Map()
  let scale = 1, width, height, current, fitting = false
  const zoom = value => {
    const center = (viewport.scrollTop + viewport.clientHeight / 2) / scale
    scale = Math.max(.05, Math.min(1.8, value))
    Object.assign(stage.parentElement.style, { width: width * scale + 'px', height: height * scale + 'px' })
    stage.style.transform = 'scale(' + scale + ')'
    host.querySelector('output').textContent = Math.round(scale * 100) + '%'
    viewport.scrollTop = center * scale - viewport.clientHeight / 2
    viewport.scrollLeft = (width * scale - viewport.clientWidth) / 2
  }
  function fit() {
    fitting = true
    zoom(Math.min(1, viewport.clientWidth / width))
  }
  function center(id) {
    const point = coords.get(id)
    if (!point) return
    viewport.scrollTop = (point.y + point.h / 2) * scale - viewport.clientHeight / 2
    viewport.scrollLeft = point.x * scale - viewport.clientWidth / 2
  }
  function layout() {
    const gap = viewport.clientWidth < 420 ? 10 : 20
    const columns = Math.max(1, ...groups.map(group => group.length))
    const column = Math.max(116, Math.min(250, Math.floor((viewport.clientWidth - 48 - gap * (columns - 1)) / columns)))
    width = Math.max(viewport.clientWidth, columns * (column + gap) - gap + 48)
    let y = 18
    for (const group of groups) {
      const h = group.every(boundary) ? 42 : group.length > 1 && column < 190 ? 118 : 88
      const w = group.length > 1 ? column : Math.min(h === 42 ? 184 : 344, viewport.clientWidth - 30, width - 48)
      group.forEach((entry, index) => {
        const x = width / 2 + (index - (group.length - 1) / 2) * (w + gap)
        coords.set(entry.id, { x, y, w, h })
      })
      y += h + 44
    }
    height = y - 26
    Object.assign(stage.style, {width: width + 'px', height: height + 'px'})
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    for (const button of buttons) {
      const {x,y,w,h} = coords.get(button.dataset.graphNode)
      button.classList.toggle('eg-compact', w < 190 && h > 42)
      Object.assign(button.style, {left:x-w/2+'px',top:y+'px',width:w+'px',height:h+'px'})
    }
    edges.forEach(({from,to}, i) => {
      const a = coords.get(from), b = coords.get(to)
      const start = a.y + a.h, end = b.y - 5
      const mid = (start + end) / 2
      const route = end - start > 44
        ? `M${a.x} ${start} v8 Q${a.x} ${start+17} ${a.x+10} ${start+17} H${width-24} q12 0 12 12 V${end-24} q0 12 -12 12 H${b.x+10} Q${b.x} ${end-12} ${b.x} ${end}`
        : `M${a.x} ${start} C${a.x} ${mid+12} ${b.x} ${mid-12} ${b.x} ${end}`
      const [line, pulse, arrow] = paths[i].children
      line.setAttribute('d',route)
      pulse.setAttribute('d',route)
      arrow.setAttribute('d',`M${b.x-4} ${end-4} l4 4 4-4`)
    })
    if (fitting) fit()
    else zoom(scale)
  }
  function select(id) {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.graphNode === id))
    edges.forEach(({from,to}, i) => paths[i].classList.toggle('eg-linked', from === id || to === id))
  }
  function updateStates(next) {
    for (const n of next) nodes.set(n.id,n)
    current = next.find(n => n.state === 'decision') || next.find(n => live(n.state)) ||
      next.find(n => !['done','cancelled'].includes(n.state)) || next.at(-1)
    for (const button of buttons) {
      const {state} = nodes.get(button.dataset.graphNode)
      if (button.dataset.state === state) continue
      const changed = button.hasAttribute('data-state')
      button.dataset.state = state
      button.querySelector('.eg-state').textContent = labels[state] ? t(labels[state]) : state
      button.querySelector('.eg-mark').textContent = state === 'done' ? '✓' :
        ['decision','failed','blocked','unknown'].includes(state) ? '!' : state === 'cancelled' ? '−' : ''
      if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        button.animate([{opacity:.55,transform:'translateY(3px)'},{opacity:1,transform:'none'}],{duration:320,easing:'ease-out'})
      }
    }
    edges.forEach(({from,to},i) => {
      const target = nodes.get(to).state
      const state = live(target) ? 'live' : nodes.get(from).state === 'done' ? 'done' : 'idle'
      if (paths[i].dataset.edge !== state) paths[i].dataset.edge = state
    })
  }
  const handle = event => {
    const control = event.target.closest('[data-graph-zoom]')?.dataset.graphZoom
    if (control === 'fit') return fit()
    if (control === 'current') return center(current?.id)
    if (control) {
      fitting = false
      return zoom(control === 'reset' ? 1 : scale * (control === 'in' ? 1.25 : .8))
    }
    const id = event.target.closest('[data-graph-node]')?.dataset.graphNode
    if (id) onSelect?.(id, nodes.get(id))
  }
  host.addEventListener('click',handle)
  updateStates(entries)
  select(selectedId)
  layout()
  center(selectedId || current?.id)
  let lastWidth = viewport.clientWidth
  const resize = new ResizeObserver(() => {
    if (viewport.clientWidth && lastWidth !== viewport.clientWidth) {
      lastWidth = viewport.clientWidth
      layout()
    }
  })
  resize.observe(viewport)
  return {select, updateStates, fit, zoom, destroy() { resize.disconnect(); host.removeEventListener('click',handle) }}
}
