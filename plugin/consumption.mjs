// Consumo da entrega: o que foi medido nos registros dos agentes, o que o Orca já tinha somado, o que o agente
// informou e, sem nada disso, o piso do briefing enviado. Quem lê sempre sabe de qual fonte veio cada número.
// Sem dependência do Node: o painel usa as mesmas contas que o despacho.
import { setting } from './team-options.mjs'

export const usageFields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']
const fields = usageFields
const zero = () => Object.fromEntries(fields.map(key => [key, 0]))
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const settleTime = 2 * 60 * 1000

// Chute de quando não há medição: quatro bytes de texto por token.
export const estimate = bytes => ({
  ...zero(), inputTokens: Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes / 4) : 0, sessions: 0, source: 'estimate',
})

// Leitura de cache fica de fora por ser a parte barata.
export const billable = metrics => count(metrics?.inputTokens) + count(metrics?.outputTokens) + count(metrics?.cacheWriteTokens)

// Estimativa não se mistura com medição: quem lê precisa saber quanto do total é chute.
export function total(list) {
  const sum = { ...zero(), estimatedTokens: 0, measured: 0, estimated: 0, unmeasured: 0 }
  for (const metrics of list) {
    if (!metrics) sum.unmeasured++
    else if (metrics.source === 'estimate') {
      sum.estimated++
      sum.estimatedTokens += billable(metrics)
    } else {
      sum.measured++
      for (const key of fields) sum[key] += count(metrics[key])
    }
  }
  return sum
}
const periods = { day: 24 * 60 * 60 * 1000, week: 7 * 24 * 60 * 60 * 1000, month: 30 * 24 * 60 * 60 * 1000 }
export const attemptsOf = job => job.nodes.flatMap(node => node.attempts ?? [])

// Medição vale mais que o relato do agente, e o relato vale mais que a estimativa.
export function reading(attempt) {
  if (attempt?.usage?.source) return attempt.usage
  const input = count(attempt?.metrics?.inputTokens), output = count(attempt?.metrics?.outputTokens)
  if (input || output) {
    return { inputTokens: input, outputTokens: output, cacheReadTokens: count(attempt.metrics.cacheTokens), cacheWriteTokens: 0,
      reasoningTokens: 0, sessions: 1, source: 'agent' }
  }
  return count(attempt?.instructions) ? estimate(attempt.instructions) : null
}

// Mesmas chaves do relato do agente, com a medição no lugar quando ela existe: quem já lia o relato passa a ver o medido.
export function metricsOf(attempt) {
  if (!attempt?.usage?.source) return attempt?.metrics ?? {}
  const { inputTokens, outputTokens, cacheReadTokens } = attempt.usage
  return { ...(count(attempt.metrics?.toolCalls) ? { toolCalls: attempt.metrics.toolCalls } : {}), inputTokens, outputTokens, cacheTokens: cacheReadTokens }
}

// O que conta para os limites: entrada, saída e gravação de cache. A leitura de cache fica de fora.
export const spent = attempt => billable(reading(attempt))
export const spentBy = attempts => attempts.reduce((sum, attempt) => sum + spent(attempt), 0)
const sharedOf = job => Object.values(job.usageShared ?? {})
export const jobSpent = job => spentBy(attemptsOf(job)) + sharedOf(job).reduce((sum, row) => sum + billable(row), 0)

export function jobUsage(job) {
  // Sessão de especialista é a tentativa que abriu um agente. O que o orquestrador resolve no chat fica de fora.
  const attempts = attemptsOf(job).filter(attempt => attempt.profileId !== 'orchestrator' && (attempt.provider || attempt.instructions || attempt.usage))
  const sum = total(attempts.map(reading))
  for (const row of sharedOf(job)) for (const key of fields) sum[key] += count(row[key])
  return { ...sum, shared: sharedOf(job).length, attempts: attempts.length, spent: jobSpent(job) }
}

// Grava a medição na entrega. Devolve se algo mudou, para não reescrever a entrega à toa.
export function applyUsage(job, measured) {
  if (!measured) return false
  let changed = false
  for (const attempt of attemptsOf(job)) {
    const row = measured.usage.get(attempt.id)
    const final = Boolean(attempt.end && measured.at - attempt.end > settleTime)
    if (!row) {
      if (final && attempt.usage && !attempt.usage.final) { attempt.usage.final = true; changed = true }
      continue
    }
    const next = { ...Object.fromEntries(fields.map(key => [key, count(row[key])])), sessions: row.sessions, source: row.source, at: measured.at, ...(final ? { final } : {}) }
    const same = attempt.usage && fields.every(key => attempt.usage[key] === next[key]) && attempt.usage.source === next.source &&
      Boolean(attempt.usage.final) === final
    if (same) continue
    attempt.usage = next
    changed = true
  }
  for (const [id, row] of Object.entries(measured.shared)) {
    const before = job.usageShared?.[id]
    if (before && fields.every(key => before[key] === row[key])) continue
    ;(job.usageShared ??= {})[id] = row
    changed = true
  }
  return changed
}

// Onde a entrega está em relação a cada limite da equipe. 0 é sem limite.
export function budget(domain, job, { step, profileId, periodSpent = null } = {}) {
  const settings = domain.settings
  const rows = []
  const add = (scope, used, limit) => { if (limit) rows.push({ scope, used, limit, ratio: used / limit, over: used >= limit }) }
  add('delivery', jobSpent(job), settings.tokenLimit)
  if (step) add('step', spentBy(step.attempts ?? []), setting(domain, 'tokenLimitStep'))
  if (profileId) add('profile', spentBy(attemptsOf(job).filter(attempt => attempt.profileId === profileId)), setting(domain, 'tokenLimitProfiles')[profileId])
  if (periodSpent != null) add('period', periodSpent, setting(domain, 'tokenLimitPeriod'))
  return rows
}

export const periodStart = (domain, now = Date.now()) => now - periods[setting(domain, 'tokenPeriod')]
// Soma o que as tentativas iniciadas na janela gastaram, em todas as entregas da equipe.
export function periodSpent(jobs, since) {
  return jobs.reduce((sum, job) => sum + spentBy(attemptsOf(job).filter(attempt => attempt.start >= since)), 0)
}

export const budgetErrors = { delivery: 'budget', step: 'budgetStep', profile: 'budgetProfile', period: 'budgetPeriod' }
