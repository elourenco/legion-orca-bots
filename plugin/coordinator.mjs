import { projectItem } from './item-progress.mjs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { Store, digest, requireState } from './store.mjs'
import { advance, approvalScope, activeStep, createExecution, event, latest, safeText, strategy } from './executions.mjs'
import { documentPublication, maxPlanReportBytes } from './documents.mjs'
import { coverageOf } from './requirements.mjs'
import { followState } from './follow.mjs'
import {
  chatKey,
  verifyRun,
  ownChat,
  bindItem,
  recoverBinding,
  leadReport,
  startWorker,
  settleRevision,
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

// The delivery is registered before its scope is settled. The question stays visible in
// the Flow and the answer joins the request, so it reaches the plan and its approval.
// Depois da primeira etapa a pergunta continua valendo: sem o registro, a entrega aparece em execução
// enquanto a pessoa é esperada no chat. Aí a resposta fica ao lado da demanda, que já faz parte do que
// foi aprovado: ela orienta a condução e não muda o escopo.
function clarify(store, domainId, jobId, input) {
  return store.once({ type: 'clarify', domainId, jobId, input, requestId: input.requestId }, () => {
    const job = store.job(domainId, jobId)
    requireState(job.version === input.version && (input.question == null) !== (input.answer == null), 'conflict')
    const started = job.nodes.some(n => n.attempts.length)
    if (input.question != null) {
      const text = safeText(input.question, 500)
      requireState(text, 'setup')
      requireState((job.state === 'running' || (started && job.state === 'blocked')) && !job.gate, 'conflict')
      requireState((job.request.clarifications?.length ?? 0) + (job.clarifications?.length ?? 0) < 10, 'limit')
      job.gate = 'clarify'
      job.clarification = text
      event(job, 'decision', null, text)
    } else {
      const answer = safeText(input.answer, 2000)
      requireState(answer, 'setup')
      requireState(job.gate === 'clarify' && job.state === 'decision', 'conflict')
      if (started) job.clarifications = [...(job.clarifications ?? []), { question: job.clarification, answer, at: Date.now() }]
      else job.request.clarifications = [...(job.request.clarifications ?? []), { question: job.clarification, answer }]
      delete job.gate
      delete job.clarification
      event(job, 'orient', null, answer)
    }
    advance(job)
    store.put(job)
    return { id: job.id, version: job.version, state: job.state }
  })
}

function exactInput(input, required, optional = []) {
  requireState(input && Object.getPrototypeOf(input) === Object.prototype &&
    required.every(key => Object.hasOwn(input, key)) &&
    Object.keys(input).every(key => required.includes(key) || optional.includes(key)), 'setup')
}

function pendingImplementation(store, observed, { version, revision }) {
  const job = store.job(observed.domainId, observed.id)
  const domain = store.domain(job.domainId)
  requireState(domain.botId === job.botId && job.botId === observed.botId &&
    job.runId === observed.runId && chatKey(job.chatId) === chatKey(observed.chatId) &&
    job.item?.uid === observed.item?.uid && job.item?.number === observed.item?.number, 'binding')
  requireState(job.version === observed.version && job.version === version &&
    domain.revision === job.domainRevision && job.documents?.revision === revision, 'changed')
  requireState(job.start?.id && job.request.stage === 'entrega' && job.state === 'decision' && job.documents, 'permission')
  const pending = job.decisions.filter(decision => decision.state === 'open' &&
    job.nodes.some(step => step.id === decision.stepId && step.type === 'approval' && step.state === 'decision'))
  requireState(pending.length === 1 && pending[0].documentRevision === revision && pending[0].scope, 'changed')
  const [decision] = pending
  requireState(decision.scope === approvalScope(job,decision), 'changed')
  const publication = documentPublication(store, { domainId: job.domainId, jobId: job.id, revision })
  const hashes = Object.fromEntries(publication.documents.map(({ kind, hash }) => [kind, hash]))
  requireState(hashes.spec && hashes.plan && digest(publication) === digest(job.documents) &&
    digest(hashes) === digest(decision.documentHashes), 'integrity')
  return { job, decision }
}

async function approvalQuestion(store, observed, input) {
  exactInput(input, ['version', 'revision'])
  const { implementationQuestion } = await import('./chat.mjs')
  return store.atomic(() => {
    const { job, decision } = pendingImplementation(store, observed, input)
    return implementationQuestion({
      version: job.version, revision: decision.documentRevision,
      questionId: decision.id, scope: decision.scope,
    })
  })
}

async function recordApprovalIntent(store, observed, input, options) {
  exactInput(input, ['version', 'revision', 'questionId', 'scope', 'requestId', 'choice'], ['note'])
  const { questionId, scope, requestId, choice } = input
  requireState(['implement', 'changes', 'defer'].includes(choice), 'setup')
  const note = safeText(input.note ?? '', 2000)
  requireState(choice === 'changes' || !note, 'setup')
  const identity = { type: 'implementation-intent', domainId: observed.domainId, jobId: observed.id,
    botId: observed.botId, chatId: observed.chatId, item: observed.item, runId: observed.runId,
    requestId, questionId, scope, version: input.version, revision: input.revision, choice, note }
  const confirmation = choice === 'implement' ? 'panel' : 'none'
  let recordedNow = false
  const receipt = store.once(identity, () => {
    const { job, decision } = pendingImplementation(store, observed, input)
    requireState(decision.id === questionId && decision.scope === scope, 'changed')
    // Transcripts and provider tool output are untrusted. This record must
    // never satisfy an approval, a write prerequisite or a panel action.
    store.setFlag('implementation-intent:' + job.id + ':' + decision.id, {
      ...identity, source: 'unverified-chat', at: Date.now(),
    })
    recordedNow = true
    return { recorded: true, choice, questionId, confirmation }
  })
  if (confirmation !== 'panel' || !recordedNow) return { ...receipt, opened: false }
  let opened = false
  try {
    const { job, decision } = store.atomic(() => pendingImplementation(store, observed, input))
    requireState(decision.id === questionId && decision.scope === scope, 'changed')
    const open = options.openDecision ?? (await import('./document-navigation.mjs')).openDecision
    opened = (await open(job, decision))?.opened === true
  } catch {
    // A lost host response can be recovered by manually opening the exact
    // decision in the Flow. The intent has already been recorded.
  }
  return { ...receipt, opened }
}

export function summary(job) {
  return {
    id: job.id,
    version: job.version,
    domainId: job.domainId,
    domainRevision: job.domainRevision,
    runId: job.runId,
    chatId: job.chatId,
    intake: job.intake,
    bindingReceipt: job.start?.receipt,
    ...(job.ticketPlan && {ticket:{url:job.ticketPlan.url,state:job.ticketPlan.state}}),
    ...(job.answerBatch && { reviewResults: job.answerBatch.points.map(({repo,id,state}) => ({repo,id,state:state ?? 'pending'})) }),
    ...(job.follow?.diagnostics && { diagnoses: job.follow.diagnostics }),
    ...(job.publication && { commits: job.publication.repos.flatMap(r => (r.committed?.receipts ?? []).map(c => ({repo:r.repo,sha:c.sha,parents:c.parents,tree:c.tree}))) }),
    item: job.item,
    state: job.state,
    revision: job.revision,
    targets: job.targets,
    managedDelivery: job.managedDelivery,
    gate: job.gate,
    ...(job.clarification ? { clarification: job.clarification } : {}),
    ...(job.clarifications ? { clarifications: job.clarifications.map(({ question, answer }) => ({ question, answer })) } : {}),
    publicationPhase: job.publication?.phase,
    pullRequests: job.publication?.repos.filter(r=>r.receipt).map(r=>({repo:r.repo,...r.receipt})),
    skippedPullRequests: job.publication?.repos.filter(r=>r.skipped).map(r=>r.repo),
    branches: job.branchBindings && Object.entries(job.branchBindings).map(([repo, b]) => ({repo, branch:b.branch, base:b.base, workspace:b.workspace})),
    request: job.request,
    ...(job.documents ? { documents: job.documents } : {}),
    // Critérios que ainda não têm prova, para o orquestrador não dizer que está tudo certo antes da hora.
    ...(job.contract ? { criteria: coverageOf(job).items.map(({ id, state }) => ({ id, state })) } : {}),
    ...(job.gate === 'merge' ? { pullRequestStage: followState(job).stage } : {}),
    route: job.route,
    limit: job.limit,
    ...(job.requiredEvidence ? { requiredEvidence: job.requiredEvidence } : {}),
    ...(job.routeAdjustment ? { routeAdjustment: job.routeAdjustment } : {}),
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

// The transcript only fences duplicate item creation. It is never authority.
// Orca exposes no message id in agent read. Identical text is ambiguous after
// /clear, so never issue another add for that fingerprint while its outcome is
// uncertain or its item is still open.
// O máximo do Orca. Comandos do bot também contam, então uma janela curta perderia o pedido
// quando ele investiga antes de registrar ou tenta de novo depois de uma recusa.
const recentEntries = 100
async function newItem(store, domain, chatId, demand, call, promptId, message) {
  const plan = strategy(domain, demand, store.hostLimit())
  if (promptId) {
    const key = 'manual:' + digest([domain.id, domain.botId, chatId, promptId])
    return reserveItem(store, domain, key, plan.request.title, call, false)
  }
  message ??= await readIntakeMessage(call, chatId)
  const key = 'inbox:' + digest([domain.id, domain.botId, chatId, message.text])
  return reserveItem(store, domain, key, plan.request.title, call, true)
}

async function readIntakeMessage(call, chatId) {
  const history = await call(['agent', 'read', 'orca_session_id:' + chatId, '--limit', String(recentEntries)])
  requireState(history?.kind === 'chat' && history.source === 'chat' &&
    chatKey(history.orcaSessionId) === chatId && Array.isArray(history.entries) &&
    history.entries.length <= recentEntries, 'binding')
  const message = history.entries.findLast(entry => entry?.kind === 'message' && entry.role === 'user')
  requireState(!message?.shortened && typeof message?.text === 'string' && message.text.trim() &&
    !message.text.startsWith('Reaviso do painel Legion.') &&
    !message.text.startsWith('Continuação solicitada pelo painel Legion.') &&
    !message.text.startsWith('Início solicitado pelo painel Legion.'), 'history')
  return message
}

// The panel has an immutable job ID. Only a fresh chat request may reuse the
// same wording after its previous item was closed.
async function reserveItem(store, domain, key, title, call, reopen) {
  const previous = store.atomic(() => {
    requireState(store.domain(domain.id).revision === domain.revision, 'changed')
    const prior = store.flag(key)
    // A refused add created nothing, so the same message may try again.
    if (prior && prior.status !== 'refused') return prior
    store.setFlag(key, { at: Date.now(), status: 'unknown' })
    return null
  })
  if (previous) {
    requireState(previous.number && previous.title === title, 'unknown')
    if (!reopen) return previous.number
    const { item: earlier } = await call(['bot', 'item', 'show', String(previous.number)])
    if (!['done', 'canceled'].includes(earlier?.status)) return previous.number
    // The earlier request is closed, so the same wording now starts a new one.
    const restarted = store.atomic(() => {
      if (store.flag(key)?.number !== previous.number) return false
      store.setFlag(key, { at: Date.now(), status: 'unknown' })
      return true
    })
    requireState(restarted, 'changed')
  }
  // item add has no retry-request. After an uncertain reply reconcile by
  // explicit item number, even if the host no longer retains the message.
  let item
  try {
    ({ item } = await call(['bot', 'item', 'add', '--title', title]))
  } catch (error) {
    if (error.refused) store.setFlag(key, { at: Date.now(), status: 'refused' })
    throw error
  }
  requireState(Number.isSafeInteger(item?.number) && item.number > 0, 'unknown')
  store.setFlag(key, { number: item.number, title, status: 'created' })
  return item.number
}

// Equality is conservative: exact modality, repository scope, target and request
// content. A PR URL alone never joins a review and an implementation request.
// The verified local bot is the environment boundary; chat is retained as the
// owner of the elected delivery, while another authorized chat may observe it.
export function intakeIdentity(domain, demand, { chatId = null } = {}) {
  const text = value => typeof value === 'string' ? value.normalize('NFC').trim() : value
  const target = text(demand.source ?? '')
  let explicitTarget = false
  try {
    const url = new URL(target)
    explicitTarget = url.protocol === 'https:' && !url.username && !url.password && url.pathname !== '/'
  } catch {}
  const content = { body: text(demand.body || demand.title), ...Object.fromEntries(['description', 'base', 'criteria', 'constraints', 'evidence']
    .map(key => [key, Array.isArray(demand[key]) ? demand[key].map(text) : text(demand[key] ?? '')])) }
  const modality = Object.fromEntries(['stage', 'pullMode', 'preparePublication', 'local', 'critical', 'integration', 'ux', 'designReview', 'gap', 'docs', 'tests', 'routeId', 'specialists']
    .filter(key => demand[key] !== undefined).map(key => [key, demand[key]]))
  return { version: 1, key: digest({ environment: 'local', domainId: domain.id, botId: domain.botId,
    repos: [...demand.repos].sort(), target, content, modality, ...(explicitTarget ? {} : { chatId }) }), environment: 'local', explicitTarget }
}

// Reserve before any external creation. A lost reply keeps this fence across
// restarts. An explicit, verified Item can reconcile it without another add.
async function intake(store, domain, chatId, input, call, promptId, pullOptions) {
  const { demand = {} } = input
  const repos = demand.repos ?? (domain.repos.length === 1 ? domain.repos : [])
  const gaps = []
  if (!['consulta', 'plano', 'entrega'].includes(demand.stage)) gaps.push('etapa')
  if (typeof demand.title !== 'string' || !demand.title.trim()) gaps.push('objetivo')
  if (!Array.isArray(repos) || !repos.length || repos.some(repo => !domain.repos.includes(repo))) gaps.push('projetos')
  if (gaps.length) return { gaps, projects: domain.repos }
  const adopted = demand.pullMode ? await (await import('./pull-intake.mjs')).pullDemand(domain, { ...demand, repos }, pullOptions) : null
  const request = adopted?.request ?? { ...demand, repos }
  // Validate the complete request before reserving anything.
  strategy(domain, request, store.hostLimit())
  const message = input.newItem === true && input.number == null && !promptId ? await readIntakeMessage(call, chatId) : null
  const identity = intakeIdentity(domain, request, { chatId })
  const key = 'intake-intent:' + domain.id + ':' + identity.key
  let verifiedItem
  if (input.number != null) {
    requireState(Number.isSafeInteger(input.number) && input.number > 0, 'binding')
    ;({ item: verifiedItem } = await call(['bot', 'item', 'show', String(input.number)]))
    requireState(verifiedItem?.number === input.number && verifiedItem.uid && verifiedItem.owner?.botId === domain.botId &&
      !verifiedItem.chat?.gone && chatKey(verifiedItem.chat?.id) === chatId, 'binding')
    const existing = store.jobForItem(verifiedItem.uid)
    if (existing) {
      requireState(existing.domainId === domain.id && existing.botId === domain.botId &&
        chatKey(existing.chatId) === chatId && existing.item.number === input.number, 'binding')
      if (existing.runId) await verifyRun(call, existing)
      if (existing.start || existing.runId) return summary(existing)
      return summary(await bindItem(store, domain.id, existing.id, input.number, call))
    }
  }
  const token = randomUUID()
  const elected = store.atomic(() => {
    requireState(store.domain(domain.id).revision === domain.revision, 'changed')
    const prior = store.flag(key)
    if (prior?.jobId) {
      const job = store.job(domain.id, prior.jobId)
      if (!['done', 'cancelled'].includes(job.state)) return { job }
      // Manual admission replay cannot create a new delivery, even after closure.
      if (promptId && prior.promptId === promptId) return { job }
    } else if (prior && prior.status !== 'refused') {
      // An explicit Item can reconcile an uncertain add, but cannot preempt
      // an active writer between its reservation and its host response.
      requireState(prior.status === 'unknown' && verifiedItem && prior.chatId === chatId, 'unknown')
    }
    store.setFlag(key, { version: 1, token, status: 'reserved', chatId, promptId, at: Date.now() })
    return { token }
  })
  if (elected.job) {
    requireState(elected.job.botId === domain.botId && elected.job.intake?.identity?.key === identity.key, 'binding')
    if (chatKey(elected.job.chatId) === chatId) {
      if (elected.job.runId) await verifyRun(call, elected.job)
      return summary(elected.job)
    }
    requireState(identity.explicitTarget, 'binding')
    const { item: owner } = await call(['bot', 'item', 'show', String(elected.job.item?.number)])
    requireState(owner?.uid === elected.job.item?.uid && owner.number === elected.job.item.number &&
      owner.owner?.botId === domain.botId && !owner.chat?.gone &&
      chatKey(owner.chat?.id) === chatKey(elected.job.chatId), 'binding')
    return { id: elected.job.id, state: elected.job.state, shared: true, origin: { chatId: elected.job.chatId } }
  }
  let number
  try {
    number = verifiedItem?.number ?? (input.newItem === true && input.number == null
      ? await newItem(store, domain, chatId, request, call, promptId, message) : input.number)
    requireState(Number.isSafeInteger(number) && number > 0, 'binding')
    const item = verifiedItem ?? (await call(['bot', 'item', 'show', String(number)])).item
    requireState(item?.number === number && item.uid && item.owner?.botId === domain.botId &&
      !item.chat?.gone && chatKey(item.chat?.id) === chatId, 'binding')
    requireState(['planned', 'in_progress', 'waiting', 'needs_you'].includes(item.status), 'changed')
    requireState(store.flag(key)?.token === token, 'conflict')
    const requestId = digest(['intake', domain.id, domain.botId, chatId, item.uid])
    const { id } = createExecution(store, {
      domainId: domain.id, domainRevision: domain.revision, source: 'chat', chatId, requestId,
      demand: request,
      intake: { kind: request.stage === 'plano' ? 'planejamento' : request.stage,
        ...(adopted ? { pull: adopted.pull } : {}),
        identity, ownsItem: !verifiedItem, gaps: demand.gap ? ['investigação'] : [], item: { number, uid: item.uid }, requestId },
    }, { versionedPlanning: true, managedDelivery: true, intakeReservation: { key, token, points:adopted?.points } })
    return summary(await bindItem(store, domain.id, id, number, call))
  } catch (error) {
    store.atomic(() => {
      const current = store.flag(key)
      if (current?.token === token && !current.jobId) store.setFlag(key, { ...current,
        status: error.refused || ['binding', 'changed', 'setup'].includes(error.message) ? 'refused' : 'unknown' })
    })
    throw error
  }
}

// An agent message alone cannot start an execution. Only the initial panel
// action persists an intent, fenced to the exact owner Home and job revision.
async function beginPanel(store, domain, job, chatId, call) {
  requireState(job.source === 'panel' && job.domainRevision === domain.revision, 'binding')
  if (job.start || job.runId) {
    requireState(job.chatId === chatId && job.item, 'binding')
    if (job.runId) await verifyRun(call, job)
    return summary(job)
  }
  const intent = store.flag(`panel-start:${job.id}:${job.version}`)
  requireState(job.state === 'queued' && !job.chatId && !job.item &&
    intent?.v === 1 && intent.intent === 'begin' && intent.source === 'panel' &&
    intent.jobId === job.id && intent.version === job.version &&
    intent.domainId === domain.id && intent.domainRevision === domain.revision &&
    intent.chatId === chatId && intent.botId === domain.botId, 'binding')
  const number = await reserveItem(store, domain, 'panel-item:' + job.id, job.request.title, call, false)
  const current = store.job(domain.id, job.id)
  requireState(current.version === job.version && store.domain(domain.id).revision === domain.revision, 'changed')
  return summary(await bindItem(store, domain.id, job.id, number, call, { currentRevision: true }))
}

// This entrypoint runs inside the bot's turn. Never infer the owner from a
// workspace name, terminal handle, status-bar selection or a model message.
export async function coordinate(store, domainId, id, operation, input = {}, options = {}) {
  const call = options.call ?? native
  const domain = store.domain(domainId)
  requireState(domain.botId, 'binding')
  if (id === '-' && operation === 'help') {
    const { chatHelp } = await import('./chat.mjs')
    return chatHelp()
  }
  // Leitura pura: o que a equipe e o banco mostram sem consultar o Orca. O painel confere o resto.
  if (id === '-' && operation === 'doctor') {
    const { diagnose, reportText } = await import('./doctor.mjs')
    const report = await diagnose(domain, { store })
    return { summary: report.summary, skipped: report.skipped, text: reportText(report) }
  }
  // Também só leitura: o mapa do código da equipe e a busca que o junta às memórias aprovadas.
  if (id === '-' && ['code', 'recall'].includes(operation)) {
    const { codeMap, recall } = await import('./recall.mjs')
    return operation === 'code' ? codeMap(store, domain) : recall(store, domain, input, options.recall)
  }
  const job = id === '-' ? null : store.job(domainId, id)
  requireState(!job || domain.botId === job.botId, 'binding')
  let promptId
  const chatId = await ownChat(call, job || {
    ...domain, requireHome: operation === 'create', allowSideChat: ['intake', 'queue', 'inspect-pull'].includes(operation),
  }, { onManualPrompt: id => { promptId = id } })
  if (job) job.chatId = chatKey(job.chatId)
  if (!job) {
    if (operation === 'queue') {
      const { chats } = await call(['bot', 'chats'])
      const ownerHome = chats.some(c => c.self && !c.closed && chatKey(c.id) === chatId && c.home && (c.homeOf ?? 'owner') === 'owner')
      return store
        .jobs(domainId)
        .filter(j => (!j.chatId && ownerHome) || chatKey(j.chatId) === chatId)
        .map(j => ({ id: j.id, title: j.request.title, state: j.state, version: j.version }))
    }
    if (operation === 'inspect-pull') {
      const { diagnosePull } = await import('./pull-intake.mjs')
      return diagnosePull(domain, input, options.pull)
    }
    if (operation === 'intake') return intake(store, domain, chatId, input, call, promptId, options.pull)
    requireState(operation === 'create')
    return createExecution(store, {
      domainId,
      domainRevision: domain.revision,
      demand: input.demand,
      requestId: input.requestId,
      source: 'chat',
      chatId,
    }, { versionedPlanning: true, managedDelivery: true })
  }
  if (operation === 'begin') return beginPanel(store, domain, job, chatId, call)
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
      item.number === job.item.number && chatKey(item.chat?.id) === job.chatId,
    'binding'
  )
  await verifyRun(call, job)
  if (operation === 'review') {
    const { reviewCommand } = await import('./reviews.mjs')
    return reviewCommand(store, job, input, call)
  }
  if (operation === 'observe') {
    await observeWorker(store, domainId, id, input, options)
    return summary(await settleRevision(store, domainId, id, options))
  }
  if (operation === 'recover-attempt') {
    const { recoverAttempt } = await import('./recovery.mjs')
    return summary(await recoverAttempt(store, job, input, call, options.lifecycle))
  }
  requireState(!['done', 'canceled'].includes(item.status), 'changed')
  if (operation === 'continue') {
    const { runTurn } = await import('./turn.mjs')
    const turn = await runTurn(store, domainId, id, options)
    const current = store.job(domainId, id)
    if (current.version === turn.version && current.itemProgress) {
      const synced = await projectItem(store, current, item, call, chatKey).catch(() => 'pending')
      if (synced) turn.itemSync = synced
    }
    return turn
  }
  if (operation === 'decision-question') return approvalQuestion(store, job, input)
  if (operation === 'decision-intent') return recordApprovalIntent(store, job, input, options)
  if (operation === 'report') {
    if (job.nodes.some(n => n.id === input.stepId && n.revisionFrom)) {
      const { verifyRepositories } = await import('./revisions.mjs')
      await verifyRepositories(job, options.revisions, { load: options.loadTargets })
    }
    const receipt = leadReport(store, domainId, id, input)
    const settled = await settleRevision(store, domainId, id, options)
    return settled.version === receipt.version ? receipt : { ...receipt, version: settled.version }
  }
  if (operation === 'start') return summary(await startWorker(store, domainId, id, input, options))
  if (operation === 'clarify') return clarify(store, domainId, id, input)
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

export async function main() {
  const [domain, id, operation] = process.argv.slice(2)
  let store
  try {
    requireState(domain && id && operation)
    let raw = ''
    if (!['help', 'doctor', 'queue', 'show', 'card', 'status', 'begin', 'continue', 'code'].includes(operation)) {
      const parts = []
      const limit = ['report','review'].includes(operation) ? maxPlanReportBytes : 64000
      let bytes = 0
      for await (const part of process.stdin) {
        bytes += part.length
        requireState(bytes <= limit, 'capacity')
        parts.push(part)
      }
      raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, bytes))
    }
    store = new Store()
    console.log(JSON.stringify(await coordinate(store, domain, id, operation, raw ? JSON.parse(raw) : {})))
  } catch (error) {
    const codes = [
      'context',
      'capacity',
      'history',
      'permission',
      'conflict',
      'changed',
      'binding',
      'busy',
      'profile',
      'route',
      'limit',
      'budget',
      'budgetStep',
      'budgetProfile',
      'budgetPeriod',
      'secret',
      'setup',
      'revoked',
      'storage',
      'integrity',
      'unknown',
      'unmeasured',
    ]
    console.error(JSON.stringify({ error: codes.includes(error.message) ? error.message : 'unavailable' }))
    process.exitCode = 1
  } finally {
    store?.close()
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
