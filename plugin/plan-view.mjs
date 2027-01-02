// Tarefas do plano em lista, no painel e no topo do plano: a que está em curso gira, a que terminou
// fica marcada e a barra de cima tem um trecho por tarefa. O estado vem de plan-tasks.mjs.
import { esc } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'
import { rich } from './prose.mjs'

export const taskNotes = { todo: mark('A fazer'), doing: mark('Em andamento'), part: mark('Parte pronta'), built: mark('Feita, falta provar'),
  ok: mark('Comprovada'), bad: mark('Não passou') }
const chevron = '<svg data-chevron viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
// O número da tarefa fica dentro do anel: o anel gira enquanto ela está em curso e enche quando é comprovada.
export const taskMark = (state, n = '') => `<svg class="pl-mark" data-state="${esc(state)}" viewBox="0 0 24 24" aria-hidden="true"><circle class="pl-ring" cx="12" cy="12" r="9.5"/><circle class="pl-arc" cx="12" cy="12" r="9.5" pathLength="1"/>${n ? `<text class="pl-num" x="12" y="15.8" text-anchor="middle">${esc(n)}</text>` : ''}</svg>`
// O estado em etiqueta: uma cor por estado, com o ponto pulsando na tarefa em curso.
export const taskTag = state => `<span class="pl-tag" data-state="${esc(state)}"><i aria-hidden="true"></i>${esc(t(taskNotes[state]))}</span>`

export const taskLabel = ({ done, total }) => done === total ? tn(total, '{n} tarefa do plano feita', '{n} tarefas do plano feitas')
  : t('{done} de {total} tarefas do plano', { done, total })

// `act` é o que o toque no título faz; sem ele, a lista fica sempre aberta (no leitor).
export function planView(progress, { open = true, act = '' } = {}) {
  if (!progress?.total) return ''
  const { rows, current } = progress
  const head = `<span class="pl-bar" aria-hidden="true">${rows.map(row => `<i data-state="${esc(row.state)}"></i>`).join('')}</span>
      <b>${esc(taskLabel(progress))}</b>${current ? `<small data-key="pl-now-${esc(current.id)}">${taskMark('doing')}${rich(current.title)}</small>` : ''}`
  return `<section class="pl-todo" data-key="plan" data-open="${open}">${act
    ? `<button type="button" class="pl-top" data-act="${esc(act)}" aria-expanded="${open}" aria-controls="pl-rows">${head}${chevron}</button>`
    : `<div class="pl-top">${head}</div>`}
    <div class="pl-rows" id="pl-rows"><ol${open ? '' : ' inert'}>${rows.map((row, i) => `<li class="pl-row" data-key="task-${esc(row.id)}" data-task="${esc(row.id)}" data-state="${esc(row.state)}" style="--i:${Math.min(i, 8)}">
      ${taskMark(row.state, row.id)}<span class="pl-text"><span class="pl-title">${rich(row.title)}</span>${row.criteria.length ? `<span class="pl-crits">${row.criteria.map(id => `<code>${esc(id)}</code>`).join('')}</span>` : ''}</span>
      ${taskTag(row.state)}</li>`).join('')}</ol></div></section>`
}
