// Mede o consumo das tentativas de uma entrega nos registros dos agentes e, na falta deles, na soma do Orca.
import { attemptsOf, usageFields as fields } from './consumption.mjs'
import { readTranscripts } from './transcripts.mjs'
import { attribute, readUsage } from './usage.mjs'

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const giveUp = 24 * 60 * 60 * 1000

// Só o que ainda pode mudar é medido de novo: tentativa em curso, recém-encerrada ou sem número.
const pending = (attempt, now) => attempt.workspace && attempt.start && !attempt.usage?.final &&
  (!attempt.end || now - attempt.end < giveUp)

export async function measureJob(job, { read = readTranscripts, orca = readUsage, now = Date.now(), signal, env } = {}) {
  const all = attemptsOf(job).filter(attempt => attempt.workspace && attempt.start)
  if (!all.some(attempt => pending(attempt, now))) return null
  const attempts = all.map(attempt => ({ id: attempt.id, agent: attempt.provider, cwd: attempt.workspace, start: attempt.start, end: attempt.end }))
  const usage = new Map(), shared = {}
  const take = (sessions, source) => {
    // O marcador do briefing decide sozinho. Sem ele, valem a pasta e o horário.
    const marked = sessions.filter(session => session.markers?.length === 1 && attempts.some(row => row.id === session.markers[0]))
    const { byAttempt, shared: ambiguous } = attribute(sessions.filter(session => !marked.includes(session)), attempts, { now })
    for (const session of marked) {
      const row = byAttempt.get(session.markers[0]) ?? { ...Object.fromEntries(fields.map(key => [key, 0])), sessions: 0 }
      for (const key of fields) row[key] += count(session[key])
      row.sessions++
      byAttempt.set(session.markers[0], row)
    }
    for (const [id, row] of byAttempt) if (!usage.has(id)) usage.set(id, { ...row, source })
    for (const session of ambiguous) {
      shared[session.agent + ':' + session.id] = { ...Object.fromEntries(fields.map(key => [key, count(session[key])])), source }
    }
  }
  const live = await read(attempts, { now, signal, env }).catch(error => {
    if (signal?.aborted) throw error
    return { sessions: [], sources: {} }
  })
  take(live.sessions, 'log')
  // O que os registros não mostram pode estar na soma que o Orca guarda, quando ele a atualizou.
  let fallback = null
  if (all.some(attempt => !usage.has(attempt.id) && attempt.end)) {
    fallback = await orca({ env }).catch(() => null)
    if (fallback) take(fallback.sessions, 'orca')
  }
  return { usage, shared, at: now, sources: { ...live.sources, orca: fallback?.sources ?? null } }
}
