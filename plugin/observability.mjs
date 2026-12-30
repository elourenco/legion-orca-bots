import { localeTag, mark, t } from './i18n.mjs'
import { coverageOf, openQuestions } from './requirements.mjs'
import { followHeadline, followState } from './follow.mjs'
import { jobUsage, metricsOf, reading } from './consumption.mjs'
import { checkExecutionSummary, criterionEvidence, commitEvidence } from './evidence-ledger.mjs'

// Por que uma tentativa não passou, nas palavras da tela.
export const causeLabels = {
  unavailable: mark('modelo ou agente indisponível'), throttled: mark('cota ou limite do provedor'), setup: mark('falha na preparação'),
  budget: mark('limite de consumo'), timeout: mark('prazo da etapa'), scope: mark('escrita fora do combinado'), spec: mark('sem especificação'),
  crashed: mark('sessão encerrada com falha'), reported: mark('o agente não conseguiu'),
}
export const labels = {
  queued: mark('A iniciar'),
  running: mark('Em execução'),
  paused: mark('Pausada'),
  decision: mark('Precisa de você'),
  blocked: mark('Bloqueada'),
  failed: mark('Falhou'),
  unknown: mark('A confirmar'),
  cancelling: mark('Cancelando'),
  cancelled: mark('Cancelada'),
  done: mark('Concluída'),
  ready: mark('Pronta'),
  pending: mark('Aguardando'),
  starting: mark('Iniciando'),
  stopping: mark('Parando'),
  completed: mark('Etapa concluída'),
  bound: mark('Vínculo confirmado'),
  binding: mark('Vinculando item'),
  requested: mark('Solicitada'),
  reconciled: mark('Reconciliada'),
  pause: mark('Pausa solicitada'),
  resume: mark('Retomada'),
  stop: mark('Parada solicitada'),
  cancel: mark('Cancelamento solicitado'),
  retry: mark('Nova tentativa'),
  reassign: mark('Reatribuída'),
  contest: mark('Parecer contestado'),
  waive: mark('Achado dispensado'),
  'route-adjusted': mark('Rota ajustada no plano'),
  orient: mark('Orientação'),
  approve: mark('Aprovação'),
  adjust: mark('Ajustes solicitados'),
  question: mark('Pergunta'),
  sent: mark('Mensagem enviada'),
  sending: mark('Enviando'),
  permission: mark('Permissão pendente'),
  edits: mark('Revisar alterações'),
  applied: mark('Alterações aplicadas'),
  read: mark('Lida pelo especialista'),
  unavailable: mark('Indisponível'),
  budget: mark('Limite de consumo atingido'),
  budgetNear: mark('Consumo perto do limite'),
  caution: mark('Texto suspeito na demanda'),
  fallback: mark('Modelo trocado'),
  loop: mark('Falha repetida'),
  cooling: mark('Sessões reduzidas'),
  checks: mark('Testes do projeto'),
}
export const metrics = {
  inputTokens: mark('Entrada'),
  outputTokens: mark('Saída'),
  cacheTokens: mark('Cache'),
  totalTokens: mark('Total reportado'),
  toolCalls: mark('Chamadas de ferramentas'),
}
const metricKeys = Object.keys(metrics)
export const kilobytes = bytes => `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(localeTag())} KB`
const count = value => Number.isSafeInteger(value) && value >= 0
const isActive = state => ['starting', 'running', 'stopping'].includes(state)
const applicable = node => !['start', 'finish'].includes(node.type)
const isDecision = node => ['approval', 'decision'].includes(node.type)

function normalizeMetrics(raw = {}) {
  return Object.fromEntries(metricKeys.flatMap(key => {
    const value = raw?.[key] ?? (key === 'cacheTokens' ? raw?.cachedInputTokens : undefined)
    return count(value) ? [[key, value]] : []
  }))
}

function attemptSnapshots(job) {
  const snapshots = new Map()
  for (const step of job.nodes) {
    for (const [index, attempt] of (step.attempts || []).entries()) {
      const id = attempt.id || JSON.stringify([step.id, index])
      const observedAt = attempt.end ?? attempt.start ?? 0
      const previous = snapshots.get(id)
      // Attempts are persisted in order. A replay of an earlier observation
      // must not replace a final report for the same attempt.
      if (!previous || observedAt >= previous.observedAt) snapshots.set(id, { id, step, attempt, observedAt })
    }
  }
  return [...snapshots.values()]
}

function uniqueEvents(job) {
  const events = job.events || []
  const seen = new Set()
  return events.filter(event => {
    if (event.seq == null) return true
    if (seen.has(event.seq)) return false
    seen.add(event.seq)
    return true
  })
}

function metricTotals(steps) {
  const totals = Object.fromEntries(metricKeys.map(key => [key, { value: null, count: 0, expected: steps.length }]))
  for (const step of steps) {
    for (const [key, value] of Object.entries(step.metrics)) {
      const metric = totals[key]
      metric.count++
      metric.value = (metric.value ?? 0) + value
    }
  }
  for (const metric of Object.values(totals)) {
    metric.status = !metric.count ? 'unavailable' : metric.count === metric.expected ? 'complete' : 'partial'
  }
  return totals
}

function durationOfUnion(intervals, start, end) {
  const ordered = intervals
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to))
    .map(([from, to]) => [Math.max(start, from), Math.min(end, to)])
    .sort((a, b) => a[0] - b[0])
  let duration = 0
  let cursor = start
  for (const [from, to] of ordered) {
    const uncovered = Math.max(from, cursor)
    if (to <= uncovered) continue
    duration += to - uncovered
    cursor = to
  }
  return duration
}

function pauseIntervals(events, end) {
  const intervals = []
  let pausedAt = null
  for (const event of events) {
    if (event.kind === 'pause') pausedAt ??= event.at
    if (pausedAt == null || !['resume', 'cancel'].includes(event.kind)) continue
    intervals.push([pausedAt, event.at])
    pausedAt = null
  }
  if (pausedAt != null) intervals.push([pausedAt, end])
  return intervals
}

const haltedStates = ['failed', 'blocked', 'cancelled', 'stopping']

// Periods in which a stopped or failed step kept the delivery blocked, taken from the event log
// so deliveries stopped by older releases are measured the same way.
function haltIntervals(job, events, end) {
  const intervals = []
  const halted = new Map()
  const release = (id, at) => {
    if (halted.has(id)) intervals.push([halted.get(id), at])
    halted.delete(id)
  }
  for (const { kind, stepId, at } of events) {
    if (['stop', 'failed', 'blocked', 'cancelled'].includes(kind)) {
      if (stepId && !halted.has(stepId)) halted.set(stepId, at)
    } else if (kind === 'adjust') {
      for (const id of [...halted.keys()]) release(id, at)
    } else if (['retry', 'reassign', 'contest'].includes(kind)) {
      // A new attempt also resets every step that depends on the corrected one.
      const target = kind === 'contest' ? stepId : job.corrections?.find(c => c.from === stepId)?.to ?? stepId
      const reset = new Set([stepId, target])
      for (const id of (job.waves ?? []).flat())
        if (job.nodes.find(n => n.id === id)?.deps?.some(dep => reset.has(dep))) reset.add(id)
      for (const id of reset) release(id, at)
    } else if (['waive', 'starting', 'running', 'completed'].includes(kind)) release(stepId, at)
  }
  for (const [id, at] of halted)
    if (haltedStates.includes(job.nodes.find(n => n.id === id)?.state)) intervals.push([at, end])
  return intervals
}

export function performanceOf(job, now = Date.now()) {
  const start = job.createdAt
  const end = Math.max(start, ['done', 'cancelled'].includes(job.state) ? (job.updatedAt ?? now) : now)
  const events = uniqueEvents(job)
  const first = events.find(e => ['completed', 'blocked', 'failed'].includes(e.kind))
  const workIntervals = []
  const queueIntervals = []
  const providers = new Map()
  const failures = new Map()
  const attemptCounts = new Map()
  const steps = attemptSnapshots(job).map(({ id, step, attempt }) => {
    const agent = attempt.profileId ?? step.profileId
    // leadReport timestamps its own receipt, which does not measure the chat turn.
    const specialist = agent !== 'orchestrator'
    const stop = attempt.end ?? (isActive(attempt.state) ? end : null)
    const duration = specialist && Number.isFinite(attempt.start) && Number.isFinite(stop)
      ? Math.max(0, Math.min(end, stop) - Math.max(start, attempt.start))
      : null
    const queue = count(attempt.queued) ? attempt.queued : null
    if (duration != null) workIntervals.push([attempt.start, stop])
    if (queue != null) queueIntervals.push([attempt.start - queue, attempt.start])
    const observation = {
      id,
      stepId: step.id,
      step: step.label,
      provider: attempt.provider,
      model: attempt.model,
      status: attempt.state,
      agent,
      duration,
      queue,
      ...(count(attempt.instructions) ? { instructions: attempt.instructions } : {}),
      ...(attempt.cause ? { cause: attempt.cause } : {}),
      metrics: specialist ? normalizeMetrics(metricsOf(attempt)) : {},
      // De onde veio o número: registro do agente, soma do Orca, relato do agente ou estimativa pelo briefing.
      ...(specialist && reading(attempt) ? { source: reading(attempt).source, ...(attempt.usage?.cacheWriteTokens ? { cacheWriteTokens: attempt.usage.cacheWriteTokens } : {}) } : {}),
    }
    const provider = observation.provider || 'Legion'
    if (specialist) {
      if (!providers.has(provider)) providers.set(provider, [])
      providers.get(provider).push(observation)
    }
    if (observation.status === 'failed') failures.set(provider, (failures.get(provider) || 0) + 1)
    attemptCounts.set(step.id, (attemptCounts.get(step.id) || 0) + 1)
    return observation
  })
  for (const step of job.nodes) if (step.state === 'ready') queueIntervals.push([step.readyAt, end])
  const decisionIntervals = (job.decisions || []).map(d => [d.at, d.atResolution ?? (d.state === 'open' ? end : null)])
  const work = durationOfUnion(workIntervals, start, end)
  const decisionWaiting = durationOfUnion(decisionIntervals, start, end)
  // The clock stops while a halted step leaves nothing running and no decision to answer.
  const halts = haltIntervals(job, events, end)
  // Esperar o merge não é trabalho da entrega.
  halts.push(...(job.followSpans ?? []).map(([from, to]) => [from, to ?? end]))
  const engaged = [...workIntervals, ...decisionIntervals]
  const idle = durationOfUnion([...engaged, ...halts], start, end) - durationOfUnion(engaged, start, end)
  const elapsed = end - start - idle
  const observed = durationOfUnion(
    [...engaged, ...queueIntervals, ...pauseIntervals(events, end), ...halts], start, end
  ) - idle
  const sessions = steps.filter(step => step.agent !== 'orchestrator')
  const sized = sessions.filter(step => step.instructions)
  return {
    elapsed,
    // Medidas que não dependem do agente: sessões abertas e texto enviado a elas.
    sessions: sessions.length,
    instructions: sized.length ? sized.reduce((sum, step) => sum + step.instructions, 0) : null,
    first: first ? Math.max(0, first.at - start) : null,
    steps,
    consumption: jobUsage(job),
    totals: metricTotals(sessions),
    providers: Object.fromEntries([...providers].map(([id, attempts]) => [id, metricTotals(attempts)])),
    // The current dispatcher records specialist attempts and no chat usage.
    orchestrator: { status: 'unavailable' },
    failures: Object.fromEntries(failures),
    work,
    waiting: observed - work,
    decisionWaiting,
    unclassified: elapsed - observed,
    retries: [...attemptCounts.values()].reduce((sum, attempts) => sum + attempts - 1, 0),
    reopens: events.filter(e => e.kind === 'adjust').length,
    simultaneous: steps.filter(t => isActive(t.status)).length,
  }
}

function projectSteps(job, attempts, events) {
  const completed = new Set(events.filter(e => e.kind === 'completed').map(e => e.stepId))
  const approved = new Set(events.filter(e => e.kind === 'approve').map(e => e.stepId))
  return job.nodes.map(node => {
    const history = attempts.get(node.id) || []
    return {
      id: node.id,
      label: node.label,
      type: node.type,
      profileId: node.profileId,
      repo: node.repo,
      state: node.state,
      applicable: applicable(node),
      reopened: node.state !== 'done' &&
        (completed.has(node.id) || (isDecision(node) && approved.has(node.id)) || history.some(t => t.status === 'done')),
      attempts: history,
      latestAttemptId: history.at(-1)?.id ?? null,
    }
  })
}

function progressOf(steps) {
  const progress = { completed: 0, applicable: 0, attempts: 0, retries: 0, reopens: 0 }
  for (const step of steps) {
    progress.attempts += step.attempts.length
    progress.retries += Math.max(0, step.attempts.length - 1)
    if (!step.applicable) continue
    progress.applicable++
    if (step.state === 'done') progress.completed++
    if (step.reopened) progress.reopens++
  }
  return progress
}

export function executionProjection(job, now = Date.now()) {
  const performance = performanceOf(job, now)
  const attempts = new Map()
  for (const attempt of performance.steps) {
    if (!attempts.has(attempt.stepId)) attempts.set(attempt.stepId, [])
    attempts.get(attempt.stepId).push(attempt)
  }
  const events = uniqueEvents(job)
  const steps = projectSteps(job, attempts, events)
  const roles = new Map()
  for (const step of steps) {
    if (!step.applicable || !step.profileId) continue
    if (!roles.has(step.profileId)) roles.set(step.profileId, [])
    roles.get(step.profileId).push(step)
  }
  return {
    id: job.id,
    version: job.version,
    state: job.state,
    progress: progressOf(steps),
    steps,
    roles: [...roles].map(([id, steps]) => ({
      id,
      steps,
      progress: progressOf(steps),
      active: steps.filter(step => isActive(step.state)).length,
    })),
    events,
    decisions: job.decisions || [],
    performance,
  }
}

// O relógio da lista anda sozinho no painel enquanto a entrega conta tempo; parado, vai o valor pronto.
function clockOf(job, now = Date.now()) {
  const { elapsed } = performanceOf(job, now)
  return !['done', 'cancelled'].includes(job.state) && performanceOf(job, now + 1000).elapsed > elapsed ? { since: now - elapsed } : { elapsed }
}

export function jobSummary(job) {
  const attempts = new Map()
  for (const { id, step, attempt } of attemptSnapshots(job)) {
    if (!attempts.has(step.id)) attempts.set(step.id, [])
    attempts.get(step.id).push({ id, status: attempt.state })
  }
  const steps = projectSteps(job, attempts, uniqueEvents(job))
  const shown = new Set(steps.filter(n => n.applicable).map(n => n.id))
  return {
    id: job.id,
    domainId: job.domainId,
    version: job.version,
    title: job.request.title,
    repos: job.request.repos ?? [],
    source: job.source,
    item: job.item?.number ?? null,
    updatedAt: job.updatedAt,
    createdAt: job.createdAt,
    ...clockOf(job),
    state: job.state,
    stage: job.request.stage,
    // Quem trabalha agora, para a etiqueta do modelo, e quantos PRs já existem.
    worker: job.nodes.filter(n => isActive(n.state)).map(n => n.attempts?.at(-1)).filter(a => a?.model).map(({ provider, model }) => ({ provider, model }))[0] ?? null,
    prs: job.publication?.repos?.filter(repo => repo.receipt?.url).length ?? 0,
    // Um escudo por critério combinado, e o que o PR espera.
    proof: coverageOf(job)?.items.map(row => row.state) ?? [],
    questions: job.decisions.some(d => d.state === 'open') ? openQuestions(job.contract).length : 0,
    follow: followState(job)?.stage ?? '',
    merged: Object.values(job.follow?.pulls ?? {}).filter(pull => pull.state === 'merged').length,
    route: job.route,
    revision: job.revision,
    testExecutions: { total: checkExecutionSummary(job).total, suites: checkExecutionSummary(job).suites },
    steps: steps.filter(n => n.applicable).map(({ attempts, latestAttemptId, ...step }) => step),
    progress: progressOf(steps),
    // Ondas da rota só com as etapas visíveis: a lista desenha uma coluna por onda.
    waves: (job.waves ?? []).map(group => group.filter(id => shown.has(id))).filter(group => group.length),
    decisions: job.state === 'decision' && job.gate ? [job.gate === 'clarify' ? job.clarification : job.gate === 'branches' ? t('Confirmar branches') :
      job.gate === 'merge' ? t(followHeadline[followState(job).stage]) :
      t(({commit:mark('Autorizar commits'),push:mark('Autorizar push'),pr:mark('Autorizar PRs')})[job.publication?.phase] || mark('Revisar código'))] :
      job.decisions.filter(d => d.state === 'open').map(d => d.question),
    blocked: job.nodes.filter(n => ['failed', 'blocked', 'unknown'].includes(n.state)).length,
  }
}

const sensitive =
  /(?:^|\s)(?:~?\/(?:Users|private|home|var|tmp|etc|Volumes)\/[^\s]+|[a-z]:\\[^\s]+)|https?:\/\/\S+[?#]\S+/gi
export function sanitize(value) {
  return JSON.parse(
    JSON.stringify(value, (key, item) =>
      [
        'contextDir',
        'terminal',
        'resultToken',
        'workspace',
        'recoveryDir',
        'chatId',
        'receipt',
        'pendingEdits',
        'proposedEdits',
      ].includes(key)
        ? undefined
        : typeof item === 'string'
          ? item.replace(sensitive, ' [referência local]')
          : item
    )
  )
}

export function reportFor(job, format) {
  const data = sanitize({
    ...jobSummary(job),
    targets: job.targets,
    events: job.events,
    artifacts: job.artifacts,
    checkHistory: checkExecutionSummary(job).executions,
    criterionEvidence: criterionEvidence(job),
    commits: commitEvidence(job),
    performance: performanceOf(job),
    decisions: job.decisions,
  })
  if (format === 'json') return JSON.stringify(data, null, 2)
  const literal = text =>
    String(text)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[\\\x60*_\[\]<>#|!]/g, c => '\\' + c)
  // O relatório é gerado na hora, no idioma do painel. As mensagens dos eventos
  // ficam como foram registradas.
  const label = key => labels[key] ? t(labels[key]) : labels[key]
  return [
    '# ' + literal(data.title),
    '',
    label(job.state) + ' · ' + literal(data.route),
    '',
    '## ' + t('Etapas'),
    ...data.steps.map(n => '- ' + literal(n.label) + ' — ' + label(n.state)),
    '',
    '## ' + t('Atividade'),
    ...data.events.map(
      e =>
        '- ' + new Date(e.at).toISOString() + ' · ' + literal(label(e.kind) || e.kind) + ' ' + literal(e.message)
    ),
    '',
    '## ' + t('Evidências'),
    ...data.artifacts.map(a => '- ' + literal(a.label) + ' · ' + literal(a.reference)),
    '',
    '## ' + t('Histórico dos testes'),
    ...data.checkHistory.flatMap(row => [
      '- ' + literal(row.attemptId) + ' · ' + literal(row.revision || '') + ' · ' + literal(row.outcome) + ' · ' + row.ms + ' ms',
      ...Object.entries(row.configured ?? {}).flatMap(([repo, commands]) => commands.map(command => {
        const result = row.repos[repo]?.results.find(item => item.command === command)
        return '  - ' + literal(repo) + ' · ' + literal(command) + ' · ' + literal(result ? result.stopped || String(result.code) : t('Comandos não executados')) + (result?.tail ? ' · ' + literal(result.tail) : '')
      })),
    ]),
    '',
    '## ' + t('Consumo observado'),
    '- ' + t('Sessões abertas') + ' · ' + data.performance.sessions,
    ...(data.performance.instructions == null ? [] : ['- ' + t('Instruções enviadas') + ' · ' + kilobytes(data.performance.instructions)]),
    ...Object.entries(data.performance.totals).map(
      ([k, total]) => '- ' + (metrics[k] ? t(metrics[k]) : metrics[k]) + ' · ' + (total.value ?? t('Indisponível'))
    ),
  ].join('\n')
}
