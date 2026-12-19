import { esc, duration } from './ui.mjs'
import { stepRole, stepTitle } from './monitor.mjs'
import { executionProjection, labels, metrics } from './observability.mjs'

const date = new Intl.DateTimeFormat('pt-BR', { day:'2-digit', month:'short', year:'numeric' })
const hour = new Intl.DateTimeFormat('pt-BR', { hour:'2-digit', minute:'2-digit', second:'2-digit' })
const elapsed = ms => ms == null ? 'Indisponível' : duration(ms)
const eventNames = new Map(Object.entries({
  requested:'Entrega solicitada', documents:'Documentos atualizados', replan:'Replanejamento',
  running:'Execução iniciada', starting:'Preparando execução', decision:'Decisão solicitada',
  approve:'Aprovação registrada', adjust:'Ajustes solicitados', failed:'Falha na etapa',
}))
const symbols = {
  success:'M5 12l4 4L19 6', action:'M12 5v8m0 5v.2', error:'M7 7l10 10M17 7L7 17',
  running:'M8 5l11 7-11 7z', neutral:'M6 12h12m-5-5 5 5-5 5',
}
function tone(kind) {
  if (['completed','done','approve','applied','bound'].includes(kind)) return 'success'
  if (['failed','cancelled'].includes(kind)) return 'error'
  if (['decision','adjust','blocked','permission','unknown','budget'].includes(kind)) return 'action'
  if (['running','starting','retry'].includes(kind)) return 'running'
  return 'neutral'
}
const describe = node => [stepRole(node), stepTitle(node.label), node.repo].filter(Boolean).map(esc).join(' · ')

function current(job) {
  const active = job.nodes.filter(n => ['running','starting','stopping','decision'].includes(n.state))
  const ready = job.nodes.filter(n => n.state === 'ready')
  const live = job.state === 'running' && active.length > 0
  const title = live ? 'Em andamento' : labels[job.state] || job.state
  const steps = active.length ? active : job.state === 'running' ? ready : []
  return `<section class="lg-now" data-key="now" data-tone="${tone(job.state)}" role="status">
    <div class="lg-heading"><b>${esc(title)}</b><small>${esc(job.request.repos.join(' · '))}</small></div>
    ${steps.map(n => {
      const attempt = n.attempts.at(-1)
      const edit = attempt && job.decisions.find(d => d.type === 'edits' && d.attemptId === attempt.id)
      const note = edit?.state === 'approved' && !attempt.applied
        ? attempt.applying ? 'Aplicando alterações' : 'Arquivos aprovados · aplicação pendente'
        : edit?.state === 'changes' ? 'Ajustes solicitados' : n.state !== 'running' ? labels[n.state] : ''
      return `<div data-key="current-${esc(n.id)}"><strong>${describe(n)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</div>`
    }).join('')}
  </section>`
}

export function activityView(job) {
  const { events, performance: perf } = executionProjection(job)
  const nodes = new Map(job.nodes.map(n => [n.id,n]))
  const readings = [
    ['Duração',elapsed(perf.elapsed)], ['Primeiro resultado',elapsed(perf.first)],
    ['Espera por decisões',elapsed(perf.decisionWaiting)], ['Sessões ativas',perf.simultaneous],
    ['Repetições',perf.retries], ['Reaberturas',perf.reopens],
    ...Object.entries(metrics).map(([key,label]) => {
      const m = perf.totals[key]
      return [label,m.value == null ? 'Indisponível' : m.value.toLocaleString('pt-BR') + ' · ' + m.count + '/' + m.expected + ' tentativas']
    }),
  ]
  let lastDay
  const rows = events.map((event,index) => ({event,key:event.seq == null ? 'legacy-'+index : event.seq})).reverse().map(({event:e,key}) => {
    const day = date.format(e.at)
    const heading = day !== lastDay ? `<h3 class="lg-day" data-key="day-${esc(day)}">${day}</h3>` : ''
    lastDay = day
    const node = nodes.get(e.stepId)
    const style = tone(e.kind)
    return heading + `<article class="lg-event" data-key="event-${esc(key)}" data-tone="${style}">
      <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${symbols[style]}"/></svg></span>
      <div><div class="lg-heading"><b>${esc(eventNames.get(e.kind) || labels[e.kind] || e.kind)}</b><time>${hour.format(e.at)}</time></div>
      ${node ? `<small>${describe(node)}</small>` : esc(e.profileId)}
      ${e.message ? `<p>${esc(e.message)}</p>` : ''}</div></article>`
  })
  return `<div class="lg-activity" data-key="activity-${esc(job.id)}">
    ${current(job)}
    <details class="lg-performance" data-key="performance"><summary>Desempenho</summary>
      <dl>${readings.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${perf.steps.map(t => `<div class="lg-entry"><b>${esc(t.step)}</b> · ${esc(t.provider || 'Legion')} · ${esc(labels[t.status] || t.status)}
        <small>${elapsed(t.duration)} · fila ${elapsed(t.queue)}</small></div>`).join('')}
    </details>
    ${Object.entries(perf.failures).map(([p,count]) => `<p class="warning">${esc(p)} · ${count} ${count === 1 ? 'falha' : 'falhas'}</p>`).join('')}
    ${job.messages.length ? `<details class="lg-performance" data-key="messages"><summary>Comunicações (${job.messages.length})</summary>
      ${job.messages.map(m => `<div class="lg-entry"><b>${esc(m.stepId)}</b> · ${esc(labels[m.state] || m.state)}<p>${esc(m.note)}</p></div>`).join('')}</details>` : ''}
    <div class="lg-heading"><h2>Atividade recente</h2><small>${events.length} ${events.length === 1 ? 'evento' : 'eventos'}</small></div>
    <div class="lg-stream" data-key="stream" role="log" aria-relevant="additions">${rows.join('') || '<p class="hint">Nenhuma atividade registrada.</p>'}</div>
  </div>`
}

// Anchor the visible history when newer events are prepended, without moving keyboard focus.
export function captureFeed(root) {
  const stream = root.querySelector('.lg-stream, .lg-proofs')
  if (!stream) return
  const selector = '.lg-event, .lg-proof'
  const first = stream.querySelector(selector)
  const top = first?.getBoundingClientRect().top
  return () => {
    if (!stream.isConnected || first === stream.querySelector(selector) || (first && !first.isConnected)) return
    if (first && top < 0) window.scrollBy(0, first.getBoundingClientRect().top - top)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let count = 0
    for (const row of stream.children) {
      if (row === first || count === 6) break
      if (!row.matches(selector)) continue
      row.animate([{ opacity:.2, transform:'translateY(-6px)', backgroundColor:'var(--tint)' },
        { opacity:1, transform:'none', backgroundColor:'transparent' }],
        {duration:460, delay:count++ * 55, easing:'ease-out', fill:'backwards'})
    }
  }
}
