// Evidence is attached to a functional attempt, never to an individual transport send.
// This module is browser-safe: both the persisted runner and the UI use this projection.
const targetNames = job => job.request?.repos ?? []
const latest = step => step.attempts?.at(-1)
export const currentRevision = (job, revision) => !job.revision || revision === job.revision
const targetsFor = (job, step, proof) => {
  const declared = proof.targets ?? (proof.repo ? [proof.repo] : step.repo ? [step.repo] : targetNames(job).length === 1 ? targetNames(job) : [])
  return [...new Set(declared)].filter(repo => targetNames(job).includes(repo))
}

export function criterionEvidence(job) {
  const rows = []
  for (const step of job.nodes ?? []) {
    const attempts = step.attempts ?? []
    const sources = attempts.filter(attempt => attempt.result).map(attempt => ({ attempt, result: attempt.result }))
    // Older installations have only the latest result. Do not fabricate missing history.
    if (step.result && !sources.some(row => row.result === step.result || row.attempt.id === latest(step)?.id)) {
      sources.push({ attempt: latest(step) ?? { id: 'legacy:' + step.id }, result: step.result })
    }
    for (const { attempt, result } of sources) for (const proof of result.criteria ?? []) {
      const revision = result.revision ?? attempt.revision
      rows.push({
        id: JSON.stringify([step.id, attempt.id, proof.id, proof.executionId ?? '', proof.targets ?? proof.repo ?? step.repo ?? '']),
        criterion: proof.id, targets: targetsFor(job, step, proof), kind: proof.kind ?? 'opinion', state: proof.state,
        evidence: proof.evidence ?? '', files: proof.files ?? [], executionId: proof.executionId,
        stepId: step.id, attemptId: attempt.id, profileId: attempt.profileId ?? step.profileId,
        revision, runId: attempt.runId ?? job.runId ?? null, taskId: attempt.taskId ?? attempt.task ?? null,
        dispatchId: attempt.dispatchId ?? null, at: attempt.end ?? attempt.start ?? null,
        current: currentRevision(job, revision) && (!latest(step) || latest(step).id === attempt.id) && ['done', 'blocked'].includes(step.state),
        outcome: result.outcome,
      })
    }
  }
  return [...new Map(rows.map(row => [row.id, row])).values()]
}

export function checkExecutionCurrent(job, execution) {
  const step = job.nodes?.find(row => row.id === execution.stepId)
  return Boolean(step && latest(step)?.id === execution.attemptId && ['done', 'blocked'].includes(step.state) &&
    currentRevision(job, execution.revision) && step.result?.outcome !== 'cancelled')
}

export function appendCheckExecution(job, execution) {
  const history = job.checkHistory ??= []
  const existing = history.find(row => row.stepId === execution.stepId && row.attemptId === execution.attemptId && (row.observation ?? 'result') === (execution.observation ?? 'result'))
  if (existing) return existing
  const record = structuredClone(execution)
  history.push(record)
  // A superseded or late execution stays in history, but cannot approve current work.
  if (checkExecutionCurrent(job, record)) job.checks = { at: record.at, repos: structuredClone(record.repos),
    attemptId: record.attemptId, stepId: record.stepId, revision: record.revision, validation: structuredClone(record.validation) }
  return record
}

export function checkExecutionSummary(job) {
  const history = job.checkHistory ?? []
  const records = history.map(row => ({ ...row, current: checkExecutionCurrent(job, row) }))
  return { executions: records, total: new Set(records.map(row => JSON.stringify([row.stepId, row.attemptId]))).size, current: records.filter(row => row.current).length,
    // A shared suite is one execution even when it supports more than one criterion or target.
    suites: new Set(records.flatMap(row => Object.entries(row.repos).flatMap(([repo, value]) =>
      value.results.map((result, index) => JSON.stringify([row.attemptId, result.executionId ?? [repo, index]]))))).size }
}

// Planned groups and real commit receipts remain visibly distinct.
export function commitEvidence(job) {
  return (job.publication?.repos ?? []).flatMap(target => {
    const receipts = target.committed?.receipts ?? []
    const groups = receipts.length ? receipts : target.commitPlan ?? target.groups ?? []
    return groups.map((group, index) => ({ repo: target.repo, index, message: group.message ?? '',
      paths: group.paths ?? [], criteria: group.criteria ?? [], sha: receipts.length ? group.sha ?? null : null,
      tree: group.tree ?? null, parents: group.parents ?? [], revision: job.publication.revision ?? job.publication.approved?.revision ?? job.revision,
      state: receipts.length ? 'committed' : 'planned', validationScope: target.validationScope ?? 'final-tree' }))
  })
}
