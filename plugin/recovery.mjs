import { requireState } from './store.mjs'
import { advance, event, finishStep, latest } from './executions.mjs'
// Mensagens de evento ficam gravadas em português; mark() só as expõe à tradução na Atividade.
import { mark } from './i18n.mjs'

const dispatchMatch = (d, job, t) =>
  d &&
  (d.taskId || d.task_id) === t.taskId &&
  (d.runId || d.run_id) === job.runId &&
  (d.assigneeHandle || d.assignee_handle) === t.terminal
const valid = id => typeof id === 'string' && /^[\w.-]{1,130}$/.test(id)

// A prepared context is single use. Revoking it prevents an orphaned terminal
// from starting a model call if creation races with recovery.
export async function recoverAttempt(store, job, input, call, lifecycle) {
  const node = job.nodes.find(n => n.id === input.stepId)
  const t = node && latest(node)
  requireState(
    t &&
      job.version === input.version &&
      ['starting', 'stopping', 'unknown'].includes(node.state) &&
      !t.applying &&
      !t.armed &&
      !t.dispatchId &&
      !t.application,
    'conflict'
  )
  const record = change =>
    store.atomic(() => {
      const live = store.job(job.domainId, job.id),
        step = live.nodes.find(n => n.id === node.id)
      requireState(live.version === input.version && latest(step).id === t.id, 'conflict')
      change(live, step, latest(step))
      return live
    })
  const api = lifecycle || (await import('./providers.mjs'))
  if (t.contextOnly && t.contextDir) {
    const state = await api.cancelPreparedWorker(t.contextDir)
    requireState(state.runId === job.runId && !state.dispatchId, 'unknown')
    if (state.startedAt && state.status !== 'stopped') throw new Error('busy')
  }
  // --brief mantém a listagem pequena: cada especificação nativa carrega o briefing inteiro.
  const nativeTasks = await call(['orchestration', 'task-list', '--run', job.runId, '--full', '--brief'])
  requireState(nativeTasks.runId === job.runId && Array.isArray(nativeTasks.tasks), 'unknown')
  const marker = 'Legion ' + t.id + ' · ' + node.label
  const matched = nativeTasks.tasks.filter(row => row.spec === marker ||
    (row.spec?.startsWith(marker) && /\s/.test(row.spec[marker.length])))
  requireState(matched.length <= 1 && (!t.taskId || matched[0]?.id === t.taskId), 'binding')
  const task = matched[0]
  const dispatch = task?.dispatch_id || task?.dispatchId || input.dispatchId
  if (dispatch) {
    // Um worker nativo só conhece o terminal depois do recibo do Orca.
    requireState(valid(dispatch) && task && (t.terminal || t.native), 'unknown')
    const { dispatch: d } = await call(['orchestration', 'worker-show', '--dispatch', dispatch, '--full'])
    requireState(d?.id === dispatch && dispatchMatch(d, job, { ...t, terminal: t.terminal || d.assigneeHandle }), 'binding')
    return record((live, step, attempt) => {
      attempt.dispatchId = d.id
      attempt.terminal ||= d.assigneeHandle
      attempt.incarnation = d.processIncarnation
      attempt.phase = 'recovered'
      step.state = 'stopping'
      event(live, 'reconciled', step, mark('Despacho recuperado. Confirmar a parada com observe.'))
      advance(live)
      store.put(live)
    })
  }
  if (task) {
    requireState(valid(task.id) && ['pending', 'ready', 'failed', 'blocked'].includes(task.status), 'unknown')
    if (task.status !== 'failed') {
      await call([
        'orchestration',
        'task-update',
        '--run',
        job.runId,
        '--id',
        task.id,
        '--status',
        'failed',
        '--result',
        'Legion: tentativa interrompida antes da ativação',
      ])
    }
  }
  // No model can have been armed in the task phase. A lost dispatch receipt
  // requires a known assignment (above) or a fenced local supervisor. A native
  // start whose Task shows no dispatch never got a worker: it was failed above.
  if (t.phase === 'dispatch' && !t.contextOnly && !(t.native && task)) throw new Error('unknown')
  const result = record((live, step) => {
    finishStep(store, live, step, {
      attempt: t.id,
      outcome: step.state === 'stopping' ? 'cancelled' : 'failed',
      summary: 'Tentativa revogada antes de iniciar o modelo.',
    })
  })
  if (t.contextDir && (t.contextOnly || t.native)) await api.cleanupWorker(t.contextDir).catch(() => {})
  return result
}

export async function stopAttempt({ job, step, task, dispatch, update, call, revoked, expired, input, lifecycle }) {
  // Persist intent before asking the host. A previous receipt is replayed only
  // if the same host still confirms it, never by generating a new request.
  if (task.contextOnly) {
    const api = lifecycle || (await import('./providers.mjs'))
    const state = await api.cancelPreparedWorker(task.contextDir)
    requireState(state.runId === job.runId && (!state.dispatchId || state.dispatchId === dispatch), 'binding')
  }
  if (task.stop?.state === 'accepted') return job
  const previous = task.stop
  let replay = []
  if (previous?.receipt) {
    const record = await call(['orchestration', 'request-show', '--request', previous.receipt, '--full'])
    requireState(record.requestId === previous.receipt && record.state === 'completed', 'unknown')
    replay = ['--retry-request', previous.receipt]
  } else if (previous) {
    // The user may explicitly confirm the same still-active dispatch after a
    // failed send. Do not automatically repeat an unacknowledged cancellation.
    requireState(input.confirmStop === dispatch && input.version === job.version, 'unknown')
  }
  const intent = update((j, n, t) => {
    requireState(j.version === job.version && !t.applying, 'conflict')
    t.stop = { state: 'requested', at: Date.now(), dispatch, receipt: previous?.receipt, ...(expired || previous?.expired ? { expired: true } : {}) }
    n.state = 'stopping'
    event(j, 'stopping', n, revoked ? mark('Permissão revogada.') : expired ? mark('Tempo máximo da etapa excedido.') : '')
  })
  try {
    const receipt = await call(['orchestration', 'worker-stop', '--dispatch', dispatch, ...replay])
    requireState(
      receipt.state !== 'stop_unknown' && (!receipt.dispatchId || receipt.dispatchId === dispatch),
      'unknown'
    )
    return update((j, n, t) => {
      requireState(t.stop.at === latest(intent.nodes.find(s => s.id === n.id)).stop.at, 'conflict')
      t.stop.state = 'accepted'
    })
  } catch (error) {
    update((j, n, t) => {
      if (t.stop?.dispatch !== dispatch || t.stop.state === 'accepted') return
      t.stop.state = 'unknown'
      if (error.requestId) t.stop.receipt = error.requestId
      event(j, 'unknown', n, mark('Conferir a parada no Orca.'))
    })
    throw error
  }
}
