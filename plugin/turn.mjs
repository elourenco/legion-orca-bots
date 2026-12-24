// Um turno do orquestrador: colhe o que terminou e inicia o que está pronto, em uma chamada.
// O que o código já sabe decidir não volta para o modelo. Sobra para ele só o que pede julgamento.
import { activeStep, latest } from './executions.mjs'
import { coverageOf } from './requirements.mjs'
import { observeWorker, settleRevision, startWorker } from './runtime.mjs'

const stopped = ['paused', 'cancelling', 'cancelled', 'done']
const known = /^[\w-]{1,40}$/
const reason = error => error.diagnosis?.issues?.slice(0, 2).join(' ') || (known.test(error.message) ? error.message : 'unavailable')
const short = text => text.length > 600 ? text.slice(0, 599).trimEnd() + '…' : text

const unproven = job => coverageOf(job).items.filter(row => row.state !== 'ok').map(row => row.id)

export async function runTurn(store, domainId, id, options = {}) {
  const read = () => store.job(domainId, id)
  const finished = [], started = [], problems = [], verdicts = []

  for (const step of read().nodes.filter(step => activeStep(step) && !step.auto)) {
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
      problems.push({ stepId, error: reason(error) })
    }
  }

  const job = read()
  const steps = state => job.nodes.filter(step => step.state === state).map(step => step.id)
  const own = job.nodes.filter(step => step.state === 'ready' && step.profileId === 'orchestrator').map(({ id: stepId, label, type }) => ({ stepId, label, type }))
  const running = job.nodes.filter(step => activeStep(step) && !step.auto)
  // Os testes do projeto rodam no processo do plugin, que chama de volta quando terminam.
  const checking = job.nodes.some(step => step.auto && (activeStep(step) || step.state === 'ready'))
  const next = verdicts.length ? 'verdict' : own.length && !job.gate ? 'report' : job.state === 'done' ? 'done' : job.state === 'cancelled' ? 'cancelled'
    : job.state === 'unknown' ? 'recover' : job.state === 'paused' ? 'paused' : job.gate === 'merge' ? 'merge' : job.state === 'decision' ? 'person'
    : running.length ? 'wait' : checking ? 'checks' : full ? 'sessions' : job.state === 'blocked' ? 'person' : 'wait'
  return {
    id: job.id, version: job.version, state: job.state, next,
    ...(job.gate ? { gate: job.gate } : {}),
    ...(job.revision ? { revision: job.revision } : {}),
    ...(finished.length ? { finished } : {}), ...(started.length ? { started } : {}),
    ...(running.length ? { running: running.map(step => step.id) } : {}),
    ...(full ? { waitingSession: steps('ready') } : {}),
    ...(own.length ? { report: own } : {}), ...(verdicts.length ? { verdicts } : {}), ...(problems.length ? { problems } : {}),
    ...(running.some(step => latest(step)?.attention) ? { attention: running.filter(step => latest(step)?.attention).map(step => step.id) } : {}),
    ...(job.decisions.some(d => d.state === 'open') ? { decisions: job.decisions.filter(d => d.state === 'open').map(d => ({ question: d.question, ...(d.documentRevision ? { documentRevision: d.documentRevision } : {}) })) } : {}),
    ...(job.contract && ['report', 'person', 'done'].includes(next) ? { unproven: unproven(job) } : {}),
    ...(next === 'done' || next === 'merge' ? { pullRequests: job.publication?.repos.filter(row => row.receipt).map(row => ({ repo: row.repo, url: row.receipt.url })) ?? [] } : {}),
  }
}
