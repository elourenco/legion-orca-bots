// Indicadores entre entregas: o que a equipe gastou, quanto demorou, onde esperou e que modelo ou rota rendeu mais.
// Só lê o que as entregas já guardam. Módulo sem dependências do Node, usado pelo painel e pelo coordenador.
import { billable, jobSpent, reading } from './consumption.mjs'

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}
const average = values => values.length ? Math.round(values.reduce((total, value) => total + value, 0) / values.length) : null
const ratio = (part, whole) => whole > 0 ? Math.round(part / whole * 1000) / 1000 : null
const lastAt = job => job.events?.at(-1)?.at ?? job.createdAt ?? 0

// Sessão é a tentativa que abriu um agente. O que o orquestrador resolve no chat não entra.
const sessionsOf = job => (job.nodes ?? []).flatMap(node => (node.attempts ?? [])
  .filter(attempt => attempt.profileId !== 'orchestrator' && attempt.provider).map(attempt => ({ node, attempt })))
const duration = attempt => attempt.end > 0 && attempt.start > 0 ? Math.max(0, attempt.end - attempt.start) : null
const tokensOf = attempt => { const row = reading(attempt); return row ? billable(row) : 0 }

function group(rows, keyOf, fold) {
  const map = new Map()
  for (const row of rows) {
    const key = keyOf(row)
    if (key == null || key === '') continue
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(row)
  }
  return [...map].map(([key, items]) => ({ key, ...fold(items) }))
}

// Quantas sessões estavam abertas ao mesmo tempo, no pico e na média do tempo em que havia alguma.
function concurrency(sessions, now) {
  const marks = sessions.flatMap(({ attempt }) => attempt.start > 0 ? [[attempt.start, 1], [attempt.end > 0 ? attempt.end : now, -1]] : [])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let open = 0, peak = 0, busy = 0, work = 0, last = 0
  for (const [at, change] of marks) {
    if (open > 0) { busy += at - last; work += (at - last) * open }
    open += change
    peak = Math.max(peak, open)
    last = at
  }
  return { peak, average: busy > 0 ? Math.round(work / busy * 10) / 10 : null }
}

export function insights(jobs, { since = 0, now = Date.now() } = {}) {
  const inside = jobs.filter(job => (job.createdAt ?? 0) >= since)
  const done = inside.filter(job => job.state === 'done'), cancelled = inside.filter(job => job.state === 'cancelled')
  const sessions = inside.flatMap(job => sessionsOf(job).map(row => ({ ...row, job })))
  const failed = sessions.filter(({ attempt }) => attempt.state === 'failed')
  const decisions = inside.flatMap(job => (job.decisions ?? []).map(decision => ({ decision, job })))
  const waits = decisions.filter(({ decision }) => decision.atResolution > 0 && decision.at > 0).map(({ decision }) => decision.atResolution - decision.at)
  const readings = sessions.map(({ attempt }) => reading(attempt)).filter(Boolean)
  const cacheRead = readings.reduce((total, row) => total + (row.cacheReadTokens ?? 0), 0)
  const fresh = readings.reduce((total, row) => total + (row.inputTokens ?? 0) + (row.cacheWriteTokens ?? 0), 0)
  const events = kind => inside.reduce((total, job) => total + (job.events ?? []).filter(row => row.kind === kind).length, 0)
  const foldSessions = items => {
    const closed = items.filter(({ attempt }) => attempt.end > 0)
    return {
      sessions: items.length, failed: items.filter(({ attempt }) => attempt.state === 'failed').length,
      passRate: ratio(closed.filter(({ attempt }) => attempt.state === 'done').length, closed.length),
      tokens: items.reduce((total, { attempt }) => total + tokensOf(attempt), 0),
      averageTokens: average(items.map(({ attempt }) => tokensOf(attempt))),
      averageDuration: average(closed.map(({ attempt }) => duration(attempt)).filter(value => value != null)),
    }
  }
  return {
    since, until: now,
    deliveries: {
      total: inside.length, done: done.length, cancelled: cancelled.length, open: inside.length - done.length - cancelled.length,
      blocked: inside.filter(job => job.state === 'blocked').length,
      // Das que terminaram, quantas chegaram ao fim. As abertas ainda não contam para nenhum lado.
      successRate: ratio(done.length, done.length + cancelled.length),
      leadTime: median(done.map(job => lastAt(job) - job.createdAt)),
    },
    tokens: {
      total: inside.reduce((total, job) => total + jobSpent(job), 0),
      perDelivery: median(inside.map(job => jobSpent(job)).filter(value => value > 0)),
      // Quanto da entrada veio do cache do provedor: leitura de cache não conta para os limites.
      cacheShare: ratio(cacheRead, cacheRead + fresh),
      // Sessões com número medido no registro do agente. O resto é relato do agente ou estimativa pelo briefing.
      measuredShare: ratio(readings.filter(row => row.source === 'log' || row.source === 'orca').length, readings.length),
    },
    sessions: {
      total: sessions.length, failed: failed.length,
      // Tentativas além da primeira em cada etapa.
      retries: inside.reduce((total, job) => total + (job.nodes ?? []).reduce((count, node) =>
        count + Math.max(0, (node.attempts ?? []).filter(attempt => attempt.profileId !== 'orchestrator').length - 1), 0), 0),
      // Voltas de correção pedidas por QA, revisão ou testes do projeto.
      rework: inside.reduce((total, job) => total + (job.corrections ?? []).reduce((count, row) => count + (row.count ?? 0), 0) + (job.checkRounds ?? 0), 0),
      fallbacks: events('fallback'), loops: events('loop'), cooling: events('cooling'), cautions: events('caution'),
      causes: group(failed, ({ attempt }) => attempt.cause ?? 'unknown', items => ({ count: items.length })).sort((a, b) => b.count - a.count),
      ...concurrency(sessions, now),
    },
    approvals: {
      resolved: waits.length, pending: decisions.filter(({ decision }) => decision.state === 'open').length,
      medianWait: median(waits), totalWait: waits.reduce((total, value) => total + value, 0),
    },
    // Onde o tempo vai: trabalho somado e espera na fila por etapa, da maior soma para a menor.
    bottlenecks: group(sessions, ({ node }) => node.originId ?? node.id, items => ({
      label: items[0].node.label?.split(' · ')[0] ?? items[0].node.id, sessions: items.length,
      work: items.reduce((total, { attempt }) => total + (duration(attempt) ?? 0), 0),
      queue: items.reduce((total, { attempt }) => total + (attempt.queued > 0 ? attempt.queued : 0), 0),
      failed: items.filter(({ attempt }) => attempt.state === 'failed').length,
    })).sort((a, b) => (b.work + b.queue) - (a.work + a.queue)).slice(0, 6),
    models: group(sessions, ({ attempt }) => attempt.provider + ' · ' + (attempt.model || '—'), foldSessions).sort((a, b) => b.sessions - a.sessions).slice(0, 12),
    profiles: group(sessions, ({ attempt }) => attempt.profileId, foldSessions).sort((a, b) => b.tokens - a.tokens).slice(0, 16),
    routes: group(inside, job => job.route, items => ({
      deliveries: items.length, done: items.filter(job => job.state === 'done').length,
      successRate: ratio(items.filter(job => job.state === 'done').length, items.filter(job => ['done', 'cancelled'].includes(job.state)).length),
      averageTokens: average(items.map(job => jobSpent(job))),
      leadTime: median(items.filter(job => job.state === 'done').map(job => lastAt(job) - job.createdAt)),
    })).sort((a, b) => b.deliveries - a.deliveries).slice(0, 12),
    // MCPs entregues às sessões e em que estado estavam. O Legion não vê as chamadas feitas dentro do agente.
    mcp: group(sessions.flatMap(({ attempt }) => attempt.capabilities?.mcp ?? []), row => row.name, items => ({
      sessions: items.length, missing: items.filter(row => row.state === 'missing').length,
    })).sort((a, b) => b.sessions - a.sessions).slice(0, 16),
  }
}
