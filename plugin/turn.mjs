// Um turno do orquestrador: colhe o que terminou e inicia o que está pronto, em uma chamada.
// O que o código já sabe decidir não volta para o modelo. Sobra para ele só o que pede julgamento.
import { activeStep, latest } from './executions.mjs'
import { coverageOf } from './requirements.mjs'
import { recoverAttempt } from './recovery.mjs'
import { native, observeWorker, settleRevision, startWorker } from './runtime.mjs'

const stopped = ['paused', 'cancelling', 'cancelled', 'done']
const known = /^[\w-]{1,40}$/
const reason = error => error.diagnosis?.issues?.slice(0, 2).join(' ') || (known.test(error.message) ? error.message : 'unavailable')
const short = text => text.length > 600 ? text.slice(0, 599).trimEnd() + '…' : text

const unproven = job => coverageOf(job).items.filter(row => row.state !== 'ok').map(row => row.id)

export async function runTurn(store, domainId, id, options = {}) {
  const read = () => store.job(domainId, id)
  const finished = [], started = [], problems = [], verdicts = []

  // An unknown start has no dispatch to observe yet. Reconcile using the
  // original task, never by claiming a new attempt or starting a second Run.
  async function reconcileStart(stepId) {
    const job = read()
    const step = job.nodes.find(row => row.id === stepId)
    const attempt = step && latest(step)
    if (stopped.includes(job.state) || step?.state !== 'unknown' ||
        !attempt?.startRequest || attempt.dispatchId || attempt.armed) return false
    try {
      const updated = await recoverAttempt(store, job, { stepId, version: job.version },
        options.call ?? native, options.lifecycle)
      if (updated.nodes.find(row => row.id === stepId)?.state === 'running') started.push(stepId)
    } catch (error) {
      problems.push({ stepId, error: reason(error) })
    }
    return true
  }
  for (const step of read().nodes.filter(step => activeStep(step) && !step.auto)) {
    if (step.state === 'unknown' && await reconcileStart(step.id)) continue
    const input = { stepId: step.id, version: read().version, outcome: 'auto' }
    try {
      await observeWorker(store, domainId, id, input, options)
    } catch (error) {
      // Sem o parecer gravado, só o orquestrador pode ler o relato e dizer se a revisão passou.
      if (error.message === 'verdict') verdicts.push({ stepId: step.id, summary: short(error.summary ?? '') })
      else problems.push({ stepId: step.id, error: reason(error) })
      continue
    }
    const now = read().nodes.find(row => row.id === step.id)
    if (now && !activeStep(now)) finished.push({ stepId: now.id, outcome: now.result?.outcome ?? now.state, summary: short(now.result?.summary ?? '') })
  }
  await settleRevision(store, domainId, id, options).catch(error => problems.push({ stepId: 'fixar-revisao', error: reason(error) }))

  let full = false
  for (const { id: stepId } of read().nodes.filter(step => step.state === 'ready' && step.profileId && step.profileId !== 'orchestrator')) {
    const job = read()
    if (stopped.includes(job.state) || job.gate) break
    const step = job.nodes.find(row => row.id === stepId)
    if (step.state !== 'ready') continue
    try {
      await startWorker(store, domainId, id, { stepId, version: job.version }, options)
      started.push(stepId)
    } catch (error) {
      if (error.message === 'busySessions') { full = true; break }
      if (await reconcileStart(stepId)) continue
      problems.push({ stepId, error: reason(error) })
    }
  }

  const job = read()
  const steps = state => job.nodes.filter(step => step.state === state).map(step => step.id)
  const own = job.nodes.filter(step => step.state === 'ready' && step.profileId === 'orchestrator').map(({ id: stepId, label, type }) => ({ stepId, label, type }))
  const running = job.nodes.filter(step => activeStep(step) && !step.auto)
  // Os testes do projeto rodam no processo do plugin, que chama de volta quando terminam.
  const checking = job.nodes.some(step => step.auto && (activeStep(step) || step.state === 'ready'))
  const attention = running.filter(step => latest(step)?.attention && !latest(step)?.waitUnavailable)
  const waitUnavailable = running.filter(step => latest(step)?.waitUnavailable)
  const recoveryDecision = running.filter(step => step.state === 'unknown' && latest(step)?.startRequest?.needsDecision)
  const needsPerson = job.state === 'decision' || job.decisions.some(d => d.state === 'open')
  const next = verdicts.length ? 'verdict' : own.length && !job.gate ? 'report' : job.state === 'done' ? 'done' : job.state === 'cancelled' ? 'cancelled'
    : recoveryDecision.length ? 'person' : job.state === 'unknown' ? 'recover' : job.state === 'paused' ? 'paused' : needsPerson ? 'person' : job.gate === 'merge' ? 'merge'
    : running.length ? 'wait' : checking ? 'checks' : full ? 'sessions' : job.state === 'blocked' ? 'person' : 'wait'
  return {
    id: job.id, version: job.version, state: job.state, next,
    ...(job.gate ? { gate: job.gate } : {}),
    ...(job.answerBatch && { reviewResults: job.answerBatch.points.map(({repo,id,state}) => ({repo,id,state:state ?? 'pending'})) }),
    ...(job.ticketPlan && { ticket: {url:job.ticketPlan.url,state:job.ticketPlan.state} }),
    ...(job.follow?.diagnostics && { diagnoses:job.follow.diagnostics }),
    ...(job.revision ? { revision: job.revision } : {}),
    ...(finished.length ? { finished } : {}), ...(started.length ? { started } : {}),
    ...(running.length ? { running: running.map(step => step.id) } : {}),
    ...(full ? { waitingSession: steps('ready') } : {}),
    ...(own.length ? { report: own } : {}), ...(verdicts.length ? { verdicts } : {}), ...(problems.length ? { problems } : {}),
    ...(recoveryDecision.length ? { recoveryDecision: recoveryDecision.map(step => step.id) } : {}),
    ...(attention.length ? { attention: attention.map(step => step.id) } : {}),
    ...(waitUnavailable.length ? { waitUnavailable: waitUnavailable.map(step => step.id) } : {}),
    ...(job.decisions.some(d => d.state === 'open') ? { decisions: job.decisions.filter(d => d.state === 'open').map(d => ({ question: d.question, ...(d.documentRevision ? { documentRevision: d.documentRevision } : {}) })) } : {}),
    ...(job.contract && ['report', 'person', 'done'].includes(next) ? { unproven: unproven(job) } : {}),
    ...(next === 'done' || job.gate === 'merge' ? { pullRequests: job.publication?.repos.filter(row => row.receipt).map(row => ({ repo: row.repo, url: row.receipt.url })) ?? [] } : {}),
  }
}
