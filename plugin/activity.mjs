import { esc, duration } from './ui.mjs'
import { stepRole, stepTitle } from './monitor.mjs'
import { executionProjection, kilobytes, labels, metrics } from './observability.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'

// Formatos no idioma ativo, criados a cada renderização (o idioma é definido depois dos imports).
const formats = () => ({
  date: new Intl.DateTimeFormat(localeTag(), { day:'2-digit', month:'short', year:'numeric' }),
  hour: new Intl.DateTimeFormat(localeTag(), { hour:'2-digit', minute:'2-digit', second:'2-digit' }),
})
const elapsed = ms => ms == null ? t('Indisponível') : duration(ms)
const label = key => labels[key] ? t(labels[key]) : key
const eventNames = new Map(Object.entries({
  requested:mark('Entrega solicitada'), documents:mark('Documentos atualizados'), replan:mark('Replanejamento'),
  running:mark('Execução iniciada'), starting:mark('Preparando execução'), decision:mark('Decisão solicitada'),
  approve:mark('Aprovação registrada'), adjust:mark('Ajustes solicitados'), failed:mark('Falha na etapa'),
  checks:mark('Testes do projeto'),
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
  const title = live ? t('Em andamento') : label(job.state)
  const steps = active.length ? active : job.state === 'running' ? ready : []
  return `<section class="lg-now" data-key="now" data-tone="${tone(job.state)}" role="status">
    <div class="lg-heading"><b>${esc(title)}</b><small>${esc(job.request.repos.join(' · '))}</small></div>
    ${steps.map(n => {
      const attempt = n.attempts.at(-1)
      const edit = attempt && job.decisions.find(d => d.type === 'edits' && d.attemptId === attempt.id)
      const note = edit?.state === 'approved' && !attempt.applied
        ? attempt.applying ? t('Aplicando alterações') : t('Arquivos aprovados · aplicação pendente')
        : edit?.state === 'changes' ? t('Ajustes solicitados') : n.state !== 'running' ? labels[n.state] && t(labels[n.state]) : ''
      return `<div data-key="current-${esc(n.id)}"><strong>${describe(n)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</div>`
    }).join('')}
  </section>`
}

export function activityView(job) {
  const { events, performance: perf } = executionProjection(job)
  const nodes = new Map(job.nodes.map(n => [n.id,n]))
  const { date, hour } = formats()
  const readings = [
    [t('Duração'),elapsed(perf.elapsed)], [t('Primeiro resultado'),elapsed(perf.first)],
    [t('Espera por decisões'),elapsed(perf.decisionWaiting)], [t('Sessões ativas'),perf.simultaneous],
    [t('Repetições'),perf.retries], [t('Reaberturas'),perf.reopens],
    [t('Sessões abertas'),perf.sessions], ...(perf.instructions == null ? [] : [[t('Instruções enviadas'),kilobytes(perf.instructions)]]),
    // Só as medidas que o agente informou.
    ...Object.entries(metrics).filter(([key]) => perf.totals[key].value != null).map(([key,name]) => {
      const m = perf.totals[key]
      return [t(name),m.value.toLocaleString(localeTag()) + ' · ' +
        t('{count}/{expected} tentativas', { count: m.count, expected: m.expected })]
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
      <div><div class="lg-heading"><b>${esc(eventNames.has(e.kind) ? t(eventNames.get(e.kind)) : label(e.kind))}</b><time>${hour.format(e.at)}</time></div>
      ${node ? `<small>${describe(node)}</small>` : esc(e.profileId)}
      ${e.message ? `<p>${esc(t(e.message))}</p>` : ''}</div></article>`
  })
  return `<div class="lg-activity" data-key="activity-${esc(job.id)}">
    ${current(job)}
    <details class="lg-performance" data-key="performance"><summary>${esc(t('Desempenho'))}</summary>
      <dl>${readings.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${perf.steps.map(s => `<div class="lg-entry"><b>${esc(s.step)}</b> · ${esc(s.provider || 'Legion')} · ${esc(label(s.status))}
        <small>${elapsed(s.duration)} · ${esc(t('fila {time}', { time: elapsed(s.queue) }))}</small></div>`).join('')}
    </details>
    ${Object.entries(perf.failures).map(([p,count]) => `<p class="warning">${esc(p)} · ${tn(count, '{n} falha', '{n} falhas')}</p>`).join('')}
    ${job.messages.length ? `<details class="lg-performance" data-key="messages"><summary>${esc(t('Comunicações ({n})', { n: job.messages.length }))}</summary>
      ${job.messages.map(m => `<div class="lg-entry"><b>${esc(m.stepId)}</b> · ${esc(label(m.state))}<p>${esc(m.note)}</p></div>`).join('')}</details>` : ''}
    <div class="lg-heading"><h2>${esc(t('Atividade recente'))}</h2><small>${tn(events.length, '{n} evento', '{n} eventos')}</small></div>
    <div class="lg-stream" data-key="stream" role="log" aria-relevant="additions">${rows.join('') || `<p class="hint">${esc(t('Nenhuma atividade registrada.'))}</p>`}</div>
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
