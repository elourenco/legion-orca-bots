import { fileURLToPath } from 'node:url'
import { Store, requireState } from './store.mjs'
import { activeStep, createExecution, event, latest, safeText } from './executions.mjs'
import {
  ownChat,
  bindItem,
  recoverBinding,
  leadReport,
  startWorker,
  observeWorker,
  sendGuidance,
  native,
} from './runtime.mjs'

function question(store, domainId, jobId, input) {
  return store.once({ type: 'question', domainId, jobId, input, requestId: input.requestId }, () => {
    const job = store.job(domainId, jobId)
    requireState(job.version === input.version && job.state === 'running', 'conflict')
    const source = job.nodes.find(n => n.id === input.fromStep)
    const target = job.nodes.find(n => n.id === input.stepId)
    requireState(
      source?.state === 'running' &&
        target?.state === 'running' &&
        source !== target &&
        latest(source)?.dispatchId &&
        latest(target)?.dispatchId
    )
    for (const domain of [store.domain(domainId, job.domainRevision), store.domain(domainId)]) {
      const profile = domain.profiles.find(p => p.id === source.profileId)
      requireState(
        domain.settings.communication && profile?.enabled && profile.communication.includes(target.profileId),
        'permission'
      )
    }
    const from = latest(source).dispatchId,
      to = latest(target).dispatchId
    requireState(job.messages.filter(m => m.from === from && m.to === to).length < 2, 'limit')
    const note = safeText(input.note, 2000)
    requireState(note)
    job.messages.push({
      id: input.requestId,
      from,
      to,
      stepId: target.id,
      note,
      state: 'queued',
      at: Date.now(),
      revision: job.revision,
    })
    event(job, 'question', target, note)
    store.put(job)
    return { messageId: input.requestId }
  })
}

export function summary(job) {
  return {
    id: job.id,
    version: job.version,
    domainId: job.domainId,
    domainRevision: job.domainRevision,
    runId: job.runId,
    item: job.item,
    state: job.state,
    revision: job.revision,
    targets: job.targets,
    request: job.request,
    route: job.route,
    limit: job.limit,
    decisions: job.decisions.filter(d => d.state === 'open'),
    messages: job.messages.filter(m => m.state !== 'sent'),
    events: job.events.slice(-8),
    steps: job.nodes
      .filter(n => !['start', 'finish'].includes(n.type))
      .map(n => {
        const a = latest(n)
        return {
          id: n.id,
          label: n.label,
          type: n.type,
          access: n.access,
          profile: n.profileId,
          state: n.state,
          result: n.result,
          taskId: a?.taskId,
          dispatchId: a?.dispatchId,
          receipt: a?.receipt,
          attention: a?.attention,
        }
      }),
  }
}

// This entrypoint runs inside the bot's turn. Never infer the owner from a
// workspace name, terminal handle, status-bar selection or a model message.
export async function coordinate(store, domainId, id, operation, input = {}, options = {}) {
  const call = options.call ?? native
  const domain = store.domain(domainId)
  requireState(domain.botId, 'binding')
  const job = id === '-' ? null : store.job(domainId, id)
  const chatId = await ownChat(call, job || domain)
  if (!job) {
    if (operation === 'queue') {
      const { chats } = await call(['bot', 'chats'])
      const ownerHome = chats.some(c => c.self && c.home && (c.homeOf ?? 'owner') === 'owner')
      return store
        .jobs(domainId)
        .filter(j => (!j.chatId && ownerHome) || j.chatId === chatId)
        .map(j => ({ id: j.id, title: j.request.title, state: j.state, version: j.version }))
    }
    requireState(operation === 'create')
    return createExecution(store, {
      domainId,
      domainRevision: domain.revision,
      demand: input.demand,
      requestId: input.requestId,
      source: 'chat',
      chatId,
    })
  }
  if (operation === 'show') return summary(job)
  if (operation === 'card') {
    requireState(job.chatId === chatId, 'binding')
    const { chatSnapshot } = await import('./chat.mjs')
    return chatSnapshot(job, store.domain(domainId, job.domainRevision))
  }
  if (operation === 'bind') return summary(await bindItem(store, domainId, id, input.number, call))
  if (operation === 'recover') return summary(await recoverBinding(store, domainId, id, input.runId, call))
  requireState(job.runId && job.item && job.chatId === chatId, 'binding')
  const { item } = await call(['bot', 'item', 'show', String(job.item.number)])
  requireState(
    item.uid === job.item.uid &&
      item.owner?.botId === job.botId &&
      !item.chat?.gone &&
      item.chat?.id?.replace(/^chat:/, '') === job.chatId,
    'binding'
  )
  if (operation === 'observe') return summary(await observeWorker(store, domainId, id, input, options))
  if (operation === 'recover-attempt') {
    const { recoverAttempt } = await import('./recovery.mjs')
    return summary(await recoverAttempt(store, job, input, call, options.lifecycle))
  }
  if (operation === 'recover-edits') {
    const { reconcileEdits } = await import('./revisions.mjs')
    return reconcileEdits(store, domainId, id, input)
  }
  requireState(!['done', 'canceled'].includes(item.status), 'changed')
  if (operation === 'report') {
    if (job.nodes.some(n => n.id === input.stepId && n.revisionFrom)) {
      const { verifyRepositories } = await import('./revisions.mjs')
      await verifyRepositories(job, options.revisions)
    }
    return leadReport(store, domainId, id, input)
  }
  if (operation === 'start') return summary(await startWorker(store, domainId, id, input, options))
  if (operation === 'ask') return question(store, domainId, id, input)
  if (operation === 'guide') return summary(await sendGuidance(store, domainId, id, input, call))
  if (operation === 'status') {
    const observed = []
    for (const step of job.nodes.filter(activeStep)) {
      const a = latest(step)
      if (!a.dispatchId) continue
      const info = await call(['orchestration', 'worker-show', '--dispatch', a.dispatchId, '--full'])
      requireState(info.dispatch?.runId === job.runId && info.dispatch.id === a.dispatchId, 'binding')
      observed.push({
        id: step.id,
        dispatchId: a.dispatchId,
        state: info.dispatch.status,
        wait: Boolean(info.observation?.agentWait),
        liveness: info.projection?.liveness?.verdict || 'unknown',
      })
    }
    return observed
  }
  throw new Error('context')
}

async function main() {
  const [domain, id, operation] = process.argv.slice(2)
  let store
  try {
    requireState(domain && id && operation)
    let raw = ''
    if (!['queue', 'show', 'card', 'status'].includes(operation)) {
      process.stdin.setEncoding('utf8')
      for await (const part of process.stdin) {
        raw += part
        requireState(raw.length <= 64000, 'capacity')
      }
    }
    store = new Store()
    console.log(JSON.stringify(await coordinate(store, domain, id, operation, raw ? JSON.parse(raw) : {})))
  } catch (error) {
    const codes = [
      'context',
      'permission',
      'conflict',
      'changed',
      'binding',
      'busy',
      'profile',
      'route',
      'limit',
      'budget',
      'secret',
      'setup',
      'revoked',
      'storage',
      'integrity',
      'unknown',
    ]
    console.error(JSON.stringify({ error: codes.includes(error.message) ? error.message : 'unavailable' }))
    process.exitCode = 1
  } finally {
    store?.close()
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
