import { esc, stamp } from './ui.mjs'
import { executionProjection, labels, metrics } from './observability.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'

const adjustableNames = { docs: mark('Documentação'), designReview: mark('Revisão de design'), tests: mark('Automação de testes pelo QA') }

// O ajuste proposto com o plano faz parte do que a pessoa aprova.
export function routeChangeDetails(change) {
  if (!change?.changes?.length) return ''
  return `<div class="lg-route-change"><b>${esc(t('Ajuste de rota proposto'))}</b><ul>${change.changes
    .map(c => {
      const name = adjustableNames[c.key] ? t(adjustableNames[c.key]) : c.key
      return `<li>${esc(c.to ? t('Incluir {name}', { name }) : t('Remover {name}', { name }))}</li>`
    })
    .join('')}</ul><p class="lg-pre">${esc(change.reason)}</p></div>`
}

// The original step summary predates document reviews. Keep the stored decision intact.
export function decisionDetails(decision) {
  const route = routeChangeDetails(decision.routeChange)
  if (decision.documentRevision > 1) {
    return route + `<p>${esc(t('Consulte a especificação e o plano revisados em Documentos · v{revision}.', { revision: decision.documentRevision }))}</p>`
  }
  return route + (decision.plan || []).map(p => `<p class="lg-pre">${esc(p.id)} · ${esc(p.summary)}</p>`).join('')
}

const layout = [
  ['orchestrator', mark('Orquestrador'), 210, 145],
  ['researcher', mark('Pesquisador'), 62, 102, 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6'],
  ['product-designer', mark('Designer'), 148, 53, 'M4 4l13 4 3 8-4 4-8-3zM4 4l8 8m2 1a1 1 0 1 1-2 0 1 1 0 1 1 2 0M16 20l-1 2 7-7-2 1'],
  ['planner', mark('Planejador'), 272, 53, 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M4 20h17'],
  ['developer', mark('Desenvolvedor'), 358, 102, 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18'],
  ['technical-writer', mark('Redator técnico'), 62, 213, 'M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h5'],
  ['qa-engineer', mark('Analista de QA'), 210, 250, 'M9 3h6m-5 0v7L4 20q0 1 2 1h12q2 0 2-1l-6-10V3M8 14h8'],
  ['reviewer', mark('Revisor'), 358, 213, 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6'],
]
const names = new Map(layout.map(([id, name]) => [id, name]))
const roleOf = step => step.profileId || 'orchestrator'
export const stepRole = step => names.has(roleOf(step)) ? t(names.get(roleOf(step))) : roleOf(step)
const active = s => ['running', 'starting'].includes(s.state)
const warning = s => ['decision', 'failed', 'unknown', 'blocked'].includes(s.state)
const number = n => n == null ? '—' : n.toLocaleString(localeTag())
export function clock(ms) {
  if (ms == null) return '—'
  const seconds = Math.floor(ms / 1000)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map(value => String(value).padStart(2, '0')).join(':')
}

const decisionStates = { open: mark('Pendente'), approved: mark('Aprovada'), changes: mark('Ajustes') }

const metricPaths = {
  time: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  tokens: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  decisions: 'M9 3h6v4H9zM9 5H5v16h14V5h-4M9 14l2 2 4-5',
}

export const stepTitle = label => label.replace(/^(?:Orchestrator|Developer|QA Engineer|Reviewer|Planner|Researcher|Technical Writer|Product Designer):\s*/i, '')

function roleHeading(id) {
  const path = layout.find(row => row[0] === id)[4]
  return `<h3 class="lg-role-title"><svg viewBox="${path ? '0 0 24 24' : '0 0 64 64'}" aria-hidden="true">
    ${path ? `<path d="${path}"/>` : '<use href="#legion-mark"/>'}</svg>${esc(t(names.get(id)))}</h3>`
}

function team(steps, selected, pending) {
  let wires = '', buttons = ''
  for (const [id, source, x, y, path] of layout) {
    const name = esc(t(source))
    const tasks = steps.filter(s => roleOf(s) === id)
    const running = tasks.some(active)
    const issue = tasks.find(warning)
    const done = tasks.length && tasks.every(s => s.state === 'done')
    const state = id === 'orchestrator' && pending ? 'decision' : issue?.state ||
      (running ? 'running' : done ? 'done' : tasks.find(s => s.state !== 'done')?.state)
    const text = labels[state] ? t(labels[state]) : t('Sem etapa atribuída')
    if (path) {
      // Leave the central caption clear of the vertical QA link.
      const curve = x === 210 ? `M210 205 V${y}` : `M210 145 Q${x} 145 ${x} ${y}`
      wires += `<g data-key="wire-${id}" data-live="${running}">
        <path d="${curve}"/>${running ? `<path class="lg-travel" d="${curve}" pathLength="1"/>
        <path class="lg-signal" d="${curve}" pathLength="1"/>` : ''}</g>`
    }
    buttons += `<button type="button" data-act="role" data-value="${id}" class="lg-role" data-caption="${y < 145 ? 'above' : 'below'}"
      style="left:${x/4.2}%;top:${y/3}%" data-state="${esc(state)}" aria-label="${name} · ${esc(text)}"
      title="${name} · ${esc(text)}" aria-pressed="${selected === id}">
      ${path ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>` :
        '<svg viewBox="0 0 64 64" aria-hidden="true"><use href="#legion-mark"/></svg>'}
      <span>${name}</span>${issue || state === 'decision' || done || running
        ? `<i data-key="badge-${esc(state)}" aria-hidden="true">${issue || state === 'decision' ? '!' : done ? '✓' : '▶'}</i>` : ''}</button>`
  }
  return `<div class="lg-map" data-live="${steps.some(active)}"><svg aria-hidden="true" viewBox="0 0 420 300" preserveAspectRatio="none">${wires}</svg>${buttons}</div>`
}

export function tokenDetail(values = {}) {
  return t('Entrada {input} · Saída {output} · Cache {cache} · Total {total}', {
    input: number(values.inputTokens), output: number(values.outputTokens),
    cache: number(values.cacheTokens), total: number(values.totalTokens),
  })
}

function consumption(perf) {
  return `<h3>${esc(t('Consumo observado'))}</h3>${Object.entries(metrics).map(([key, label]) => {
    const { value, count, expected } = perf.totals[key]
    return `<p>${esc(t(label))} · ${number(value)} · ${esc(t('{count}/{expected} tentativas', { count, expected }))}</p>`
  }).join('')}<small>${esc(t('Chat do orquestrador excluído. — indica medição indisponível.'))}</small>`
}

export function monitor(job, selected, card, stepDetail, decisions, open) {
  const { steps, progress, performance: perf } = executionProjection(job)
  const tasks = steps.filter(s => s.applicable)
  // Pergunta de escopo, branches e publicação também esperam a pessoa, como na lista de entregas.
  const pending = job.state === 'decision' && job.gate ? 1 : job.decisions.filter(d => d.state === 'open').length
  const running = tasks.filter(active)
  const tokens = perf.totals.totalTokens
  const partial = tokens.status === 'partial' || (tokens.value == null &&
    ['inputTokens', 'outputTokens', 'cacheTokens'].some(k => perf.totals[k].count))
  const split = tokens.value == null && (perf.totals.inputTokens.count || perf.totals.outputTokens.count)
  const reading = split
    ? `<span>${esc(t('Entrada'))} <strong>${number(perf.totals.inputTokens.value)}</strong></span>
       <span>${esc(t('Saída'))} <strong>${number(perf.totals.outputTokens.value)}</strong></span>`
    : number(tokens.value)
  const metric = (key, label, value, identity = value) =>
    `<button type="button" data-act="card" data-value="${key}" aria-pressed="${card === key}">
      <small><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${metricPaths[key]}"/></svg>${label}</small>
      <b data-key="reading-${esc(identity)}">${value}</b></button>`
  const headline = running.length > 1 ? tn(running.length, '{n} etapa em execução', '{n} etapas em execução')
    : running.length ? stepTitle(running[0].label).replace(/^./u, c => c.toLocaleUpperCase(localeTag())) : labels[job.state] ? t(labels[job.state]) : job.state
  const nodes = new Map(job.nodes.map(n => [n.id, n]))
  const detail = s => stepDetail(nodes.get(s.id), job, s.attempts)
  let extra = ''
  if (card === 'time') extra = `<h3>${esc(t('Duração'))}</h3>${esc(t('Trabalho {work} · Espera {waiting} · Sem classificação {unclassified}', {
    work: clock(perf.work), waiting: clock(perf.waiting), unclassified: clock(perf.unclassified) }))}
    <p>${esc([tn(progress.attempts, '{n} tentativa', '{n} tentativas'), tn(progress.retries, '{n} repetição', '{n} repetições'),
      tn(progress.reopens, '{n} reabertura', '{n} reaberturas')].join(' · '))}</p>`
  if (card === 'tokens') extra = consumption(perf) + perf.steps.filter(t => t.agent !== 'orchestrator').map(t =>
    `<p data-key="usage-${esc(t.id)}">${esc(t.step)} · ${esc(t.provider)} · ${tokenDetail(t.metrics)}</p>`).join('')
  if (card === 'decisions') extra = job.decisions.map(d =>
    `<p>${stamp(d.at)} · ${esc(d.question)} · ${esc(Object.hasOwn(decisionStates, d.state) ? t(decisionStates[d.state]) : d.state)}</p>
    ${d.state === 'approved' ? decisionDetails(d) : ''}`).join('') || esc(t('Nenhuma decisão registrada.'))
  if (names.has(card)) extra = roleHeading(card) +
    (tasks.filter(s => roleOf(s) === card).map(detail).join('') || esc(t('Sem etapa atribuída.')))
  const picked = tasks.find(s => s.id === selected)
  if (picked && !card) extra = (names.has(roleOf(picked)) ? roleHeading(roleOf(picked)) : '') + detail(picked)
  return `<section class="lg-monitor" data-key="monitor-${esc(job.id)}">
    ${team(tasks, picked && !card ? roleOf(picked) : card, pending)}
    <div class="lg-ratio" data-key="ratio" data-live="${running.length > 0}">
      <b data-key="headline-${esc(headline)}">${esc(headline)}</b>
      <span data-key="count-${progress.completed}">${esc(t('{done} de {total} etapas', { done: progress.completed, total: progress.applicable }))}</span>
    </div>
    <div class="lg-bars" aria-hidden="true">${tasks.map(s =>
      `<i data-key="bar-${esc(s.id)}" data-state="${esc(s.state)}"></i>`).join('')}</div>
    <div class="lg-readings" data-pending="${pending > 0}">
      ${metric('time',esc(t('Tempo total')),clock(perf.elapsed),'clock')}
      ${metric('tokens', esc(partial ? t('Tokens · parcial') : t('Tokens · total')),reading, split
        ? `${perf.totals.inputTokens.value}-${perf.totals.outputTokens.value}` : tokens.value)}
      ${metric('decisions',esc(t('Decisões abertas')),pending)}</div>
    <div data-key="pending">${decisions(job)}</div>
    <div class="lg-extra" data-key="extra" ${extra ? '' : 'inert data-owned'}>
      ${extra ? `<div><section class="lg-box" data-key="detail-${esc(card || selected)}">${extra}</section></div>` : ''}
    </div>
    ${stageList(tasks, picked && !card ? picked.id : '', running.length, open)}
  </section>`
}

const markers = {
  done: 'M5 12l4 4L19 6', failed: 'M6 6l12 12M18 6L6 18', cancelled: 'M5 12h14',
  decision: 'M12 5v9m0 4v1', blocked: 'M6 6l12 12', unknown: 'M8 8a4 4 0 1 1 6 4q-2 1-2 3m0 4v.2',
  ready: 'M9 6l8 6-8 6z', paused: 'M9 6v12m6-12v12', stopping: 'M7 7h10v10H7z',
}

// The compact list keeps what is moving or needs attention. With neither, it shows where the
// delivery stopped, what comes next or, at the end, the last step.
export function currentSteps(tasks) {
  const live = tasks.filter(s => active(s) || warning(s) || s.state === 'stopping')
  if (live.length) return live
  const next = ['cancelled', 'ready', 'pending'].map(state => tasks.find(s => s.state === state)).find(Boolean)
  return [next ?? tasks.at(-1)].filter(Boolean)
}

export function stageList(tasks, selected, running, open) {
  const current = new Set(currentSteps(tasks))
  const first = tasks.findIndex(s => current.has(s))
  const rows = tasks.map((step, i) => {
    const state = esc(step.state)
    const path = markers[step.state]
    const marker = path ? `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>` : i + 1
    const label = stepTitle(step.label)
    // Every row stays in the page, so the current one keeps its place while the others fold around it.
    return `<div class="lg-row" data-key="row-${esc(step.id)}" data-state="${state}" style="--i:${Math.min(Math.abs(i - first), 8)}"
      ${open || current.has(step) ? '' : 'inert'}><div>
      <button type="button" class="lg-task" data-act="step" data-value="${esc(step.id)}"
      data-state="${state}" aria-pressed="${selected === step.id}">
      <span class="lg-node" aria-hidden="true" data-key="node-${state}">${marker}</span>
      <span class="lg-task-copy"><b>${esc(stepRole(step))}</b>
        <small>${esc(label)}${step.repo ? ' · ' + esc(step.repo) : ''}${step.reopened ? ' · ' + esc(t('Reaberta')) : ''}</small></span>
      <span class="lg-phase" data-key="phase-${state}">${esc(labels[step.state] ? t(labels[step.state]) : step.state)}</span>
    </button></div></div>`
  })
  const position = running > 1 ? esc(tn(running, '{n} em paralelo', '{n} em paralelo'))
    : !open && tasks.length > 1 ? `${first + 1}/${tasks.length}` : ''
  return `<section class="lg-box lg-stages" data-key="tasks" data-open="${Boolean(open)}">
    <h3><button type="button" class="lg-stages-toggle" data-act="steps" aria-expanded="${Boolean(open)}" aria-controls="lg-stage-rows">
      <span>${esc(t('Etapas da entrega'))}</span>${position ? `<small data-key="position-${position}">${position}</small>` : ''}
      <svg data-key="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></h3>
    <div id="lg-stage-rows">${rows.join('')}</div>
  </section>`
}
