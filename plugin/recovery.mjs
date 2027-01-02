import { requireState } from './store.mjs'
import { advance, event, finishStep, latest } from './executions.mjs'
// Mensagens de evento ficam gravadas em português; mark() só as expõe à tradução na Atividade.
import { mark } from './i18n.mjs'
import { assertStartBinding, requestHandle } from './worker-start-recovery.mjs'
import { checkWorkspaceProof } from './launch-workspace.mjs'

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
      !t.armed &&
      !t.dispatchId,
    'conflict'
  )
  let expectedVersion = input.version
  const record = change =>
    store.atomic(() => {
      const live = store.job(job.domainId, job.id),
        step = live.nodes.find(n => n.id === node.id)
      requireState(live.version === expectedVersion && latest(step).id === t.id, 'conflict')
      change(live, step, latest(step))
      expectedVersion = live.version
      return live
    })
  const api = lifecycle || (await import('./providers.mjs'))
  // --brief mantém a listagem pequena: cada especificação nativa carrega o briefing inteiro.
  const nativeTasks = await call(['orchestration', 'task-list', '--run', job.runId, '--full', '--brief'])
  requireState(nativeTasks.runId === job.runId && Array.isArray(nativeTasks.tasks), 'unknown')
  const marker = 'Legion ' + t.id + ' · ' + node.label
  const matched = nativeTasks.tasks.filter(row => row.spec === marker ||
    (row.spec?.startsWith(marker) && /\s/.test(row.spec[marker.length])))
  requireState(matched.length <= 1 && (!t.taskId || matched[0]?.id === t.taskId), 'binding')
  const task = matched[0]
  const dispatch = task?.dispatch_id || task?.dispatchId || input.dispatchId
  const { checkPolicy } = await import('./runtime.mjs')
  const reconcile = async dispatchId => {
    requireState(requestHandle(dispatchId) && (t.terminal || t.native), 'unknown')
    const shown = await call(['orchestration', 'worker-show', '--dispatch', dispatchId, '--full'])
    const d = shown.dispatch
    const terminal = t.terminal || shown.worker?.agentTerminalHandle || d?.assigneeHandle
    requireState(d?.id === dispatchId && requestHandle(terminal) &&
      dispatchMatch({ ...d, assigneeHandle: d.assigneeHandle || d.assignee_handle || shown.worker?.agentTerminalHandle }, job, { ...t, terminal }) &&
      (!shown.worker?.agentTerminalHandle || shown.worker.agentTerminalHandle === terminal) &&
      (!t.incarnation || t.incarnation === d.processIncarnation) &&
      // Um despacho que já terminou guarda o próprio resultado, mesmo que a sessão tenha recebido outro pedido depois.
      (!shown.handedOnTo || ['completed', 'failed'].includes(d.status)), 'binding')
    return record((live, step, attempt) => {
      let revoked = false
      try { checkPolicy(store, live, step) } catch { revoked = true }
      attempt.dispatchId = d.id
      attempt.terminal = terminal
      attempt.incarnation = d.processIncarnation
      if (attempt.startRequest) {
        attempt.startRequest.state = 'accepted'
        if (attempt.startRequest.retry) attempt.startRequest.retry.state = 'accepted'
      }
      const stopping = step.state === 'stopping' || ['cancelling', 'cancelled'].includes(live.state) || revoked
      attempt.phase = stopping ? 'recovered' : 'running'
      attempt.armed = !stopping
      attempt.state = stopping ? 'stopping' : 'running'
      attempt.deadline ||= Date.now() + store.domain(live.domainId, live.domainRevision).settings.timeout * 60000
      step.state = stopping ? 'stopping' : 'running'
      event(live, 'reconciled', step, stopping ? mark('Despacho recuperado. Confirmar a parada com observe.') : mark('Despacho recuperado. Acompanhando o mesmo especialista.'))
      advance(live)
      store.put(live)
    })
  }
  if (dispatch) {
    requireState(valid(dispatch) && task && (t.terminal || t.native), 'unknown')
    return reconcile(dispatch)
  }
  if (t.startRequest) {
    const request = t.startRequest
    const recovery = request.recovery
    const receiptId = recovery?.requestId || t.receipt
    let receipt
    if (recovery?.receiptLocal === false) return verifying(store, record)
    if (requestHandle(receiptId)) {
      const query = await call(['orchestration', 'request-show', '--request', receiptId, '--full'])
      requireState(query.requestId === receiptId, 'binding')
      if (query.state === 'completed' && query.method === 'orchestration.workerStart') {
        receipt = query.receipt
        if (receipt?.dispatchId) {
          requireState(receipt.taskId === t.taskId && (receipt.runId || receipt.run?.id) === job.runId, 'binding')
          return reconcile(receipt.dispatchId)
        }
      }
      // Pending or a completed result without a confirmed Dispatch never proves an unsent start.
      if (query.state !== 'absent') return verifying(store, record)
    }
    if (request.retry || recovery?.disposition !== 'not_sent' || recovery.recoveryBlocked ||
        !recovery.targetVerified || !requestHandle(receiptId) || !task) return verifying(store, record)
    await checkWorkspaceProof(t.workspace, t.workspaceProof)
    // Reserve before any external mutation. Another caller/restart can only inspect the receipt.
    const reserved = record((live, step, attempt) => {
      assertStartBinding(store, live, step, attempt)
      checkPolicy(store, live, step)
      requireState(!attempt.startRequest.retry && attempt.startRequest.recovery.requestId === receiptId, 'conflict')
      attempt.startRequest.retry = { state: 'reserved', at: Date.now(), requestId: receiptId }
      attempt.startRequest.state = 'verifying'
      event(live, 'reconciled', step, mark('Verificando início'))
      store.put(live)
    })
    try {
      // Recheck authorization after reserving, without yielding between the final fence and send.
      const live = store.job(job.domainId, job.id), step = live.nodes.find(row => row.id === node.id), attempt = latest(step)
      requireState(live.version === reserved.version, 'conflict')
      assertStartBinding(store, live, step, attempt)
      checkPolicy(store, live, step)
      receipt = await call([...attempt.startRequest.args, '--retry-request', receiptId])
      requireState(receipt.taskId === t.taskId && (receipt.runId || receipt.run?.id) === job.runId &&
        requestHandle(receipt.dispatchId), 'unknown')
      return await reconcile(receipt.dispatchId)
    } catch (error) {
      record((live, step, attempt) => {
        attempt.startRequest.retry.state = 'unknown'
        if (!attempt.startRequest.needsDecision) {
          attempt.startRequest.needsDecision = true
          event(live, 'unknown', step, mark('Falha ao recuperar o início. É necessária uma decisão na conversa original.'))
        }
        attempt.state = 'unknown'
        if (step.state !== 'stopping') step.state = 'unknown'
        store.put(live)
      })
      throw error
    }
  }
  // Legacy dispatch attempts have no validated replay arguments. Missing Dispatch is never proof of no send.
  if (t.phase === 'dispatch') throw new Error('unknown')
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
  // requires a known assignment (above). A start whose Task shows no dispatch
  // never got a worker: it was failed above.
  if (t.phase === 'dispatch' && !task) throw new Error('unknown')
  const result = record((live, step) => {
    finishStep(store, live, step, {
      attempt: t.id,
      outcome: step.state === 'stopping' ? 'cancelled' : 'failed',
      ...(step.state === 'stopping' ? {} : { cause: 'setup' }),
      summary: 'Tentativa revogada antes de iniciar o modelo.',
    })
  })
  store.clearFlag('scope:' + t.id)
  if (t.contextDir) await api.cleanupWorker(t.contextDir).catch(() => {})
  return result
}

function verifying(store, record) {
  return record((job, step, attempt) => {
    if (attempt.startRequest.state !== 'verifying') {
      attempt.startRequest.state = 'verifying'
      event(job, 'unknown', step, mark('Verificando início'))
      store.put(job)
    }
  })
}

export async function stopAttempt({ job, step, task, dispatch, update, call, revoked, expired, overBudget, input }) {
  // Persist intent before asking the host. A previous receipt is replayed only
  // if the same host still confirms it, never by generating a new request.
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
    requireState(j.version === job.version, 'conflict')
    t.stop = { state: 'requested', at: Date.now(), dispatch, receipt: previous?.receipt, ...(expired || previous?.expired ? { expired: true } : {}),
      ...(overBudget || previous?.budget ? { budget: true } : {}) }
    n.state = 'stopping'
    event(j, 'stopping', n, revoked ? mark('Permissão revogada.') : expired ? mark('Tempo máximo da etapa excedido.')
      : overBudget ? mark('Limite de consumo da etapa excedido.') : '')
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
