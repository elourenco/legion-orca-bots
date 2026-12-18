export const labels = {
  queued: 'A iniciar',
  running: 'Em execução',
  paused: 'Pausada',
  decision: 'Precisa de você',
  blocked: 'Bloqueada',
  failed: 'Falhou',
  unknown: 'A confirmar',
  cancelling: 'Cancelando',
  cancelled: 'Cancelada',
  done: 'Concluída',
  ready: 'Pronta',
  pending: 'Aguardando',
  starting: 'Iniciando',
  stopping: 'Parando',
  completed: 'Etapa concluída',
  bound: 'Vínculo confirmado',
  binding: 'Vinculando item',
  requested: 'Solicitada',
  reconciled: 'Reconciliada',
  pause: 'Pausa solicitada',
  resume: 'Retomada',
  stop: 'Parada solicitada',
  cancel: 'Cancelamento solicitado',
  retry: 'Nova tentativa',
  reassign: 'Reatribuída',
  orient: 'Orientação',
  approve: 'Aprovação',
  adjust: 'Ajustes solicitados',
  question: 'Pergunta',
  sent: 'Mensagem enviada',
  sending: 'Enviando',
  permission: 'Permissão pendente',
  edits: 'Revisar alterações',
  applied: 'Alterações aplicadas',
  mailbox: 'Orientação disponível para leitura',
  read: 'Lida pelo especialista',
  unavailable: 'Indisponível',
  budget: 'Limite de consumo atingido',
}
export const metrics = {
  inputTokens: 'Entrada',
  outputTokens: 'Saída',
  cacheTokens: 'Cache',
  toolCalls: 'Chamadas de ferramentas',
}
export function performanceOf(job, now = Date.now()) {
  const steps = job.nodes.flatMap(step =>
    step.attempts.map(attempt => ({
      step: step.label,
      provider: attempt.provider,
      status: attempt.state,
      agent: attempt.profileId,
      duration: (attempt.end || now) - attempt.start,
      queue: attempt.queued ?? null,
      metrics: attempt.metrics || {},
    }))
  )
  const totals = {}
  for (const key of Object.keys(metrics)) {
    const observed = steps.filter(t => Number.isSafeInteger(t.metrics[key]))
    totals[key] = {
      value: observed.length ? observed.reduce((n, t) => n + t.metrics[key], 0) : null,
      count: observed.length,
    }
  }
  const first = job.events.find(e => ['completed', 'blocked', 'failed'].includes(e.kind))
  const end = ['done', 'cancelled'].includes(job.state) ? job.updatedAt : now
  const failures = new Map()
  for (const step of steps.filter(t => t.status === 'failed'))
    failures.set(step.provider || 'Legion', (failures.get(step.provider || 'Legion') || 0) + 1)
  return {
    elapsed: end - job.createdAt,
    first: first ? first.at - job.createdAt : null,
    steps,
    totals,
    failures: Object.fromEntries(failures),
    waiting: job.decisions.reduce((n, d) => n + (d.atResolution || end) - d.at, 0),
    retries: job.nodes.reduce((n, s) => n + Math.max(0, s.attempts.length - 1), 0),
    reopens: job.events.filter(e => e.kind === 'adjust').length,
    simultaneous: steps.filter(t => ['starting', 'running', 'stopping', 'unknown'].includes(t.status)).length,
  }
}

export function jobSummary(job) {
  return {
    id: job.id,
    domainId: job.domainId,
    version: job.version,
    title: job.request.title,
    updatedAt: job.updatedAt,
    createdAt: job.createdAt,
    state: job.state,
    route: job.route,
    revision: job.revision,
    steps: job.nodes
      .filter(n => !['start', 'finish'].includes(n.type))
      .map(n => ({
        id: n.id,
        label: n.label,
        state: n.state,
        profileId: n.profileId,
      })),
    decisions: job.decisions.filter(d => d.state === 'open').map(d => d.question),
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
    performance: performanceOf(job),
    decisions: job.decisions,
  })
  if (format === 'json') return JSON.stringify(data, null, 2)
  const literal = text =>
    String(text)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[\\\x60*_\[\]<>#|!]/g, c => '\\' + c)
  return [
    '# ' + literal(data.title),
    '',
    labels[job.state] + ' · ' + literal(data.route),
    '',
    '## Etapas',
    ...data.steps.map(n => '- ' + literal(n.label) + ' — ' + labels[n.state]),
    '',
    '## Atividade',
    ...data.events.map(
      e =>
        '- ' + new Date(e.at).toISOString() + ' · ' + literal(labels[e.kind] || e.kind) + ' ' + literal(e.message)
    ),
    '',
    '## Evidências',
    ...data.artifacts.map(a => '- ' + literal(a.label) + ' · ' + literal(a.reference)),
    '',
    '## Consumo observado',
    ...Object.entries(data.performance.totals).map(
      ([k, total]) => '- ' + metrics[k] + ' · ' + (total.value ?? 'Indisponível')
    ),
  ].join('\n')
}
