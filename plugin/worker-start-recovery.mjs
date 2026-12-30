import { digest, requireState } from './store.mjs'
import { policyHash } from './executions.mjs'

export const requestHandle = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:._-]{0,255}$/i.test(value)

// Only these locally constructed arguments can ever be replayed. Remote recovery text is data.
export function workerStartArgs(job, attempt, profile, snapshot) {
  return ['orchestration', 'worker-start', '--run', job.runId, '--task', attempt.taskId,
    '--agent', profile.agente,
    ...(profile.modelo ? ['--model', profile.modelo, ...(profile.esforco ? ['--effort', profile.esforco] : [])] : []),
    '--worktree', 'path:' + attempt.workspace, '--item', String(job.item.number),
    ...(snapshot.settings.retention === 'keep' ? ['--keep-open'] : []), '--full']
}

export function startBinding(job, step, attempt, snapshot) {
  const profile = snapshot.profiles.find(row => row.id === step.profileId)
  return digest({ run: job.runId, task: attempt.taskId, workspace: attempt.workspace, item: job.item,
    chat: job.chatId, bot: job.botId, domainRevision: job.domainRevision, revision: job.revision,
    approval: job.approval, profile: step.profileId, selection: step.selection,
    repositories: job.repositoryBindings, branches: job.branchBindings, policy: policyHash(profile, snapshot) })
}

function localCommand(command) {
  if (!Array.isArray(command) || !command.every(part => typeof part === 'string')) return null
  const args = command[0] === 'orchestration' ? [...command] : command.slice(1)
  const result = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') continue
    if (args[i] === '--environment') {
      if (args[++i] !== 'local') return null
      continue
    }
    if (['--on', '--pairing-code', '--dispatch-capability'].includes(args[i])) return null
    result.push(args[i])
  }
  return result
}

export function startRecoveryEvidence(data, args) {
  const recovery = data?.recovery
  const requestId = recovery?.orchestrationRequestId
  if (!requestHandle(requestId) || (data.orchestrationRequestId && data.orchestrationRequestId !== requestId)) return null
  const command = localCommand(recovery.retryCommand)
  return { requestId, receiptLocal: !data.server || data.server === 'local',
    disposition: ['not_sent', 'in_progress', 'outcome_unknown'].includes(recovery.disposition) ? recovery.disposition : 'outcome_unknown',
    recoveryBlocked: recovery.recoveryBlocked !== false,
    targetVerified: (!data.server || data.server === 'local') &&
      !!command && digest(command) === digest([...args, '--retry-request', requestId]) }
}

export function assertStartBinding(store, job, step, attempt) {
  const request = attempt.startRequest
  const snapshot = store.domain(job.domainId, job.domainRevision)
  const base = snapshot.profiles.find(row => row.id === step.profileId)
  const profile = step.selection ? { ...base, ...step.selection } : base
  requireState(request?.environment === 'local' && request.binding === startBinding(job, step, attempt, snapshot) &&
    digest(request.args) === digest(workerStartArgs(job, attempt, profile, snapshot)), 'changed')
  requireState(attempt.revision === job.revision && !['paused', 'cancelling', 'cancelled'].includes(job.state) &&
    step.state !== 'stopping' && !attempt.stop, 'revoked')
  if (step.selection) requireState(store.domain(job.domainId).settings.modelFallback === 'ask' &&
    store.domain(job.domainId).profiles.find(row => row.id === step.profileId)?.alternativas?.some(row => digest(row) === digest(step.selection)), 'revoked')
}
