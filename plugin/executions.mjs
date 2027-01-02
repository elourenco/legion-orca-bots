import { randomUUID } from 'node:crypto'
import { absentProfile, simulate, classifyRoute, repositoryOf, stages } from './routes.mjs'
import { containsCredential, verifierIndependence } from './profiles.mjs'
import { digest, requireState } from './store.mjs'
import { expandCoverage, assertCoverage, validSequence } from './coverage.mjs'
import { repositoryTargets } from './targets.mjs'
import { defaultHostLimit, executionCapacity } from './capacity.mjs'
import { documentBody, documentPublication, planningStep, publishDocuments } from './documents.mjs'
// Mensagens de evento ficam gravadas em português; mark() só as expõe à tradução na Atividade.
import { mark, t } from './i18n.mjs'
import { applyUsage, budget, budgetErrors, periodSpent, periodStart } from './consumption.mjs'
import { setting } from './team-options.mjs'
import { injectionSignals } from './guard.mjs'
import { restrict } from './projects.mjs'
import { looping, modelCauses, nextAlternative, recentThrottles } from './failures.mjs'
import { followState } from './follow.mjs'
import { manifestReference, pinDelivery, prepareDelivery } from './delivery-skills.mjs'
import { answerParts, readAnswer } from './answer.mjs'
import { answerQuestion, contractOf, openQuestions, provesCriteria, readProof } from './requirements.mjs'
import { readTaskProof } from './plan-tasks.mjs'

const completed = step => step.state === 'done'
const terminal = ['done', 'cancelled']
// Pareceres que podem vetar o avanço. A arquitetura veta antes da aprovação, os demais na revisão final.
export const verifierTypes = new Set(['qa', 'review', 'design-review', 'architecture-review'])
// Pareceres da revisão final: um vê a revisão, nunca o raciocínio de quem a escreveu nem o parecer do outro.
export const blindTypes = new Set(['qa', 'review', 'design-review'])
// Um parecer aprovado ou dispensado pela pessoa responsável libera a verificação final.
export const cleared = result => result?.outcome === 'passed' || result?.outcome === 'waived'

// O achado que vetou a revisão segue com a correção. Sem ele, quem corrige depende da nota humana.
export function rejectedFindings(job) {
  return job.nodes
    .filter(n => verifierTypes.has(n.type) && n.result?.outcome === 'rejected')
    .map(n => {
      const attempt = latest(n)
      return {
        stepId: n.id,
        label: n.label,
        profileId: n.profileId,
        ...(n.repo ? { repo: n.repo } : {}),
        revision: n.result.revision,
        summary: n.result.summary,
        artifacts: job.artifacts
          .filter(a => a.stepId === n.id && a.attempt === attempt?.id)
          .slice(0, 10)
          .map(({ label, reference }) => ({ label, reference })),
      }
    })
}
export const occupied = ['starting', 'running', 'unknown', 'stopping']
export const activeStep = step => occupied.includes(step.state)
export const latest = step => step.attempts.at(-1)
export const safeText = (text, size = 4000) => {
  requireState(typeof text === 'string' && text.length <= size && !text.includes('\0'), 'setup')
  requireState(!containsCredential(text), 'secret')
  return text.trim()
}

// Quem assume cada condição quando o perfil dela está fora da equipe.
const absences = {
  gap: mark('A investigação fica com quem planeja ou responde, porque {name} está fora da equipe.'),
  ux: mark('A proposta de experiência fica com quem planeja, porque {name} está fora da equipe.'),
  docs: mark('A documentação fica com quem implementa, porque {name} está fora da equipe.'),
  designReview: mark('Não haverá parecer visual, porque {name} está fora da equipe.'),
}

export function strategy(domain, input, hostLimit = defaultHostLimit) {
  const stage = input.stage
  const fullTitle = safeText(input.title, 64000)
  const title = fullTitle.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '')
  const body = input.body ?? (fullTitle.length > 160 ? input.title : '')
  safeText(body, 64000)
  const repos = input.repos
  requireState(
    stages.includes(stage) &&
      title &&
      Array.isArray(repos) &&
      repos.length &&
      repos.every(repo => domain.repos.includes(repo)) &&
      new Set(repos).size === repos.length,
    'setup'
  )
  const facts = {
    stage,
    local: !!input.local,
    critical: !!input.critical,
    integration: repos.length > 1 || !!input.integration,
    ux: !!input.ux,
    designReview: !!input.designReview,
    gap: !!input.gap,
    docs: !!input.docs,
    tests: !!input.tests,
  }
  // Quem ficou fora da equipe não derruba o pedido: outra pessoa da rota assume, e o aviso registra a troca.
  const handovers = []
  const cover = (route, key, text) => {
    const profile = facts[key] && absentProfile(route, key, domain.profiles)
    if (!profile) return
    facts[key] = false
    handovers.push(t(text, { name: profile.nome || profile.id }))
  }
  cover(domain.routes.find(r => r.level === 0), 'gap', absences.gap)
  const level = classifyRoute(facts)
  const selected = input.routeId
    ? domain.routes.find(r => r.id === input.routeId)
    : domain.routes.find(r => r.level === level)
  requireState(
    selected?.version >= 1 && selected.level >= level && (stage !== 'consulta' || selected.level === 0),
    'route'
  )
  // Pedir testes não pode derrubar o pedido: sem escrita no perfil de QA, quem implementa cuida deles.
  const tester = facts.tests && stage === 'entrega' && !facts.gap &&
    domain.profiles.find(p => p.id === selected.nodes.find(n => n.when?.tests && n.access === 'write')?.profileId)
  const handover = tester && tester.permissions?.write !== true
    ? t('Os testes que faltam ficam com quem implementa, porque o perfil {name} não tem escrita.', { name: tester.nome || tester.id }) : ''
  if (handover) {
    facts.tests = false
    handovers.push(handover)
  }
  if (stage !== 'consulta' && !facts.gap) {
    cover(selected, 'ux', absences.ux)
    if (stage === 'entrega') for (const key of ['docs', 'designReview']) cover(selected, key, absences[key])
  }
  const reclassify = facts.gap && stage !== 'consulta'
  const route = reclassify ? domain.routes.find(r => r.level === 0) : selected
  const capacity = executionCapacity({
    teamLimit: domain.settings.parallel,
    hostLimit,
    levelLimit: domain.settings.limits[route.level],
    routeLimit: route.maxParallel,
  })
  const plan = simulate(selected, { ...facts, lean: true, capacity: capacity.limit, profiles: domain.profiles })
  requireState(plan.valid, 'route')
  const request = { ...facts, title, repos, routeId: route.id, ...(body ? { body } : {}) }
  for (const field of ['description', 'source', 'base', 'criteria', 'constraints', 'evidence']) {
    // The bot often sends acceptance criteria as a list. Keep one text in the record.
    const value = input[field] ?? ''
    requireState(!Array.isArray(value) || value.every(line => typeof line === 'string'), 'setup')
    request[field] = safeText(Array.isArray(value) ? value.map(line => '- ' + line.trim()).join('\n') : value)
  }
  if (handovers.length) request.criteria = safeText([request.criteria, ...handovers.map(text => '- ' + text)].filter(Boolean).join('\n'))
  // Rótulo opcional para comparar braços de um benchmark controlado.
  const experiment = safeText(input.experiment ?? '', 80)
  requireState(!experiment || /^[\w .:-]+$/.test(experiment), 'setup')
  if (experiment) request.experiment = experiment
  const specialists = [...new Set(input.specialists ?? [])]
  requireState(
    specialists.every(id => id !== 'orchestrator' && domain.profiles.some(p => p.id === id && p.enabled)),
    'profile'
  )
  request.specialists = specialists
  // Explicit extra opinions run in read-only mode before planning. They never
  // replace the mandatory reviewer, QA, or a human decision.
  const extras = specialists.filter(id => !plan.nodes.some(n => n.profileId === id))
  if (extras.length) {
    const start = plan.nodes.find(n => n.type === 'start')
    const additional = extras.map(profileId => ({
      id: 'advice-' + profileId,
      type: 'task',
      profileId,
      label: domain.profiles.find(p => p.id === profileId).nome + ' · parecer',
      access: 'read',
      deps: [start.id],
    }))
    requireState(!additional.some(n => plan.nodes.some(s => s.id === n.id)), 'route')
    for (const n of plan.nodes) if (n.deps.includes(start.id)) n.deps.push(...additional.map(a => a.id))
    plan.nodes.splice(plan.nodes.indexOf(start) + 1, 0, ...additional)
    const waves = []
    for (let i = 0; i < additional.length; i += plan.limit)
      waves.push(additional.slice(i, i + plan.limit).map(n => n.id))
    plan.waves.splice(1, 0, ...waves)
  }
  requireState(!plan.nodes.some(n => n.access === 'write' && !domain.settings.write), 'permission')
  const primary = domain.targets?.length
    ? repositoryTargets(domain).find(target => target.primary && repos.includes(target.alias))?.alias || repos[0]
    : undefined
  const sequence = input.sequence ?? []
  requireState(validSequence(sequence, repos), 'setup')
  if (sequence.length) request.sequence = [...sequence]
  // Sem ordem pedida para esta entrega, vale o que a equipe declarou entre os projetos. Os independentes andam juntos.
  const graph = sequence.length || repos.length < 2 ? null : restrict(setting(domain, 'projectDependencies'), repos)
  if (graph && Object.keys(graph).length) request.dependencies = graph
  const covered = expandCoverage(plan, repos, route.corrections || [], primary, sequence, request.dependencies ?? null)
  if (stage === 'entrega' && !reclassify && (setting(domain, 'gitPreparation') === 'developer' || input.preparePublication === true)) {
    const finish = covered.nodes.find(n => n.type === 'finish')
    const id = 'preparar-publicacao'
    requireState(finish && !covered.nodes.some(n => n.id === id) &&
      domain.profiles.some(p => p.id === 'developer' && p.enabled), 'route')
    const validation = covered.nodes.find(n => n.type === 'verify')
    const prepare = { id, type:'task', profileId:'developer', access:'read', deps:[...finish.deps],
      label:'Developer · Preparar publicação', inputs:['revisão imutável'], outputs:['plano de commits'],
      ...(validation?.revisionFrom ? {revisionFrom:validation.revisionFrom} : {}) }
    covered.nodes.splice(covered.nodes.indexOf(finish),0,prepare)
    const index = covered.waves.findIndex(w => w.includes(finish.id))
    requireState(index >= 0, 'route')
    covered.waves.splice(index,0,[id])
    finish.deps = [id]
    request.preparePublication = true
  }
  // Nas rotas que a equipe chamou de simples, cada perfil parte da alternativa mais leve escolhida para elas.
  const light = lightSelections(domain, plan.level)
  if (light) covered.nodes = covered.nodes.map(node => light[node.profileId] ? { ...node, selection: light[node.profileId], routed: true } : node)
  return {
    request,
    level: plan.level,
    route: route.name,
    routeVersion: route.version,
    limit: plan.limit,
    limitFactors: capacity.factors,
    reclassify: plan.reclassify,
    nodes: covered.nodes,
    waves: covered.waves,
    conflicts: covered.conflicts,
    corrections: covered.corrections,
    ...(route.evidence?.length ? { requiredEvidence: [...route.evidence] } : {}),
    // Só os perfis que a rota usa nesta demanda contam para o aviso.
    warnings: [...handovers,
      ...verifierIndependence(domain.profiles.filter(p => covered.nodes.some(n => n.profileId === p.id)))],
  }
}

const sameChoice = (a, b) => a.agente === b.agente && a.modelo === b.modelo && a.esforco === b.esforco
// Só entra o que ainda é alternativa autorizada do perfil. O modelo principal continua valendo para o resto.
export function lightSelections(domain, level) {
  const max = setting(domain, 'lightLevel')
  if (max < 0 || level > max || domain.settings.modelFallback !== 'ask') return null
  const chosen = setting(domain, 'lightModels'), out = {}
  for (const profile of domain.profiles) {
    const choice = chosen[profile.id]
    const allowed = choice && profile.enabled && profile.id !== 'orchestrator' && profile.alternativas?.find(item => sameChoice(item, choice))
    if (allowed) out[profile.id] = { agente: allowed.agente, modelo: allowed.modelo, esforco: allowed.esforco }
  }
  return Object.keys(out).length ? out : null
}

export function event(job, kind, step = null, message = '') {
  job.events.push({
    seq: job.events.length + 1,
    at: Date.now(),
    kind,
    stepId: step?.id || '',
    profileId: step?.profileId || '',
    revision: job.revision || '',
    message,
  })
}

export function dependencies(job, step) {
  return step.deps.map(id => job.nodes.find(n => n.id === id))
}

function decisionDocuments(job, step) {
  if (!job.documents) return null
  const pending = [...step.deps]
  const visited = new Set()
  while (pending.length) {
    const id = pending.pop()
    if (id === job.documentStep) return {
      documentRevision: job.documents.revision,
      documentHashes: Object.fromEntries(job.documents.documents.map(({ kind, hash }) => [kind, hash])),
    }
    if (visited.has(id)) continue
    visited.add(id)
    pending.push(...(job.nodes.find(node => node.id === id)?.deps ?? []))
  }
  return null
}

// Bind the immutable route and the owner Home to this particular question.
// Runtime state, retries and later results are not part of the planning summary.
export function approvalScope(job, decision) {
  return digest(['local', 'owner', job.botId, job.chatId, job.start?.id, job.item, job.runId,
    job.id, job.domainId, job.domainRevision, job.request, job.routeVersion, job.repositoryBindings,
    job.nodes.map(({id,type,access,deps,repo,writes}) => [id,type,access,deps,repo,writes]),
    decision.id, decision.stepId, decision.question, decision.plan, job.documents])
}

// Chat resolutions are useful for review, but their author is not proven.
// The panel confirms resolved threads and explicitly waives the open ones.
export function pendingReviews(store, job) {
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_comments'").get()) return []
  return store.db.prepare(`SELECT c.id,c.kind,c.revision,c.resolved,e.origin FROM review_comments c
    JOIN review_events e ON e.comment=c.id WHERE c.job=?
    AND e.rowid=(SELECT max(rowid) FROM review_events WHERE comment=c.id) ORDER BY c.id`).all(job.id)
}

// Jobs created before versioned planning keep the approval rules they were created with.
export const legacyApproval = job => !job.versionedPlanning && !job.documents &&
  !job.decisions?.some(decision => decision.documentRevision)

function checkApproval(store, job, decision, action) {
  const current = store.domain(job.domainId)
  requireState(current.revision === job.domainRevision && current.botId === job.botId && current.settings.write, 'revoked')
  requireState(job.request.stage === 'entrega' && job.item?.uid && Number.isSafeInteger(job.item.number) &&
    job.item.number > 0 && job.runId && job.chatId && job.start?.id && job.botId &&
    decision && decision.scope === approvalScope(job, decision), 'binding')
  const step = job.nodes.find(n => n.id === decision.stepId)
  requireState(step, 'binding')
  const docs = decisionDocuments(job, step)
  requireState(step.type === 'approval' && step.label === decision.question && docs?.documentHashes.spec &&
    docs.documentHashes.plan && docs.documentRevision === decision.documentRevision &&
    digest(docs.documentHashes) === digest(decision.documentHashes), 'changed')
  const key = {domainId:job.domainId, jobId:job.id, revision:docs.documentRevision}
  const latestRevision = store.db.prepare('SELECT max(revision) AS revision FROM document_publications WHERE job=?').get(job.id)
  requireState(latestRevision.revision === key.revision, 'changed')
  requireState(digest(documentPublication(store,key)) === digest(job.documents), 'changed')
  if (action) {
    // Uma dúvida aberta muda o que será implementado: ela vem antes da aprovação.
    requireState(!openQuestions(job.contract).length, 'questions')
    for (const kind of ['spec','plan']) documentBody(store,{...key,kind})
    const reviews = pendingReviews(store,job)
    if (reviews.length || action.reviewSnapshot !== undefined) {
      requireState(action.reviewSnapshot === digest(reviews), 'reviews')
    }
    if (reviews.length) {
      const open = reviews.filter(row => !row.resolved)
      requireState(!open.length || action.waive === 'on', 'reviews')
      decision.waived = open
      decision.confirmedResolutions = reviews.filter(row => row.resolved)
    }
  } else {
    // A comment added after consumption is feedback for a future review.
    // It cannot retroactively rewrite a receipt or strand an active worker.
    requireState(decision.state === 'approved' && decision.resolutionSource === 'panel', 'permission')
  }
}

// Build the handoff outside the reservation transaction. Never persist bodies in the job.
export function approvedDocuments(store, job) {
  if (!job.approval || legacyApproval(job)) return
  checkApproval(store, job, job.decisions.find(d => d.scope === job.approval))
  const key = { domainId: job.domainId, jobId: job.id, revision: job.documents.revision }
  return {
    revision: key.revision,
    spec: documentBody(store, { ...key, kind: 'spec' }),
    plan: documentBody(store, { ...key, kind: 'plan' }),
  }
}

export function checkWrite(store, job, step) {
  if (step.access !== 'write') return
  if (legacyApproval(job)) return
  requireState(job.request.stage === 'entrega' && job.approval, 'permission')
  checkApproval(store,job,job.decisions.find(d => d.scope === job.approval))
}

export function advance(job) {
  if (job.state === 'cancelling') {
    if (!job.nodes.some(activeStep)) {
      job.state = 'cancelled'
      event(job, 'cancelled')
    }
    return
  }
  if (terminal.includes(job.state) || job.state === 'paused') return
  for (const id of job.waves.flat()) {
    const step = job.nodes.find(n => n.id === id)
    if (step.state !== 'pending' || !dependencies(job, step).every(completed)) continue
    if (job.managedDelivery && job.approval && !job.branchReady) {
      if (!job.gate) event(job,'decision',step,mark('Confirme as branches antes de implementar.'))
      job.gate = 'branches'
      continue
    }
    if (job.managedDelivery && step.type === 'finish' && job.publication?.phase !== 'done') {
      // Com o PR criado, a entrega acompanha até o merge.
      if (job.publication?.phase === 'follow') job.gate = 'merge'
      else {
        if (!job.gate) event(job,'decision',step,mark('Revise os arquivos da entrega.'))
        job.gate = 'publication'
      }
      continue
    }
    step.readyAt = Date.now()
    if (['start', 'finish'].includes(step.type)) {
      step.state = 'done'
      continue
    }
    if (step.type === 'approval' || step.type === 'decision') {
      const plan = job.nodes.filter(n => n.result).map(n => ({ id: n.id, summary: n.result.summary }))
      const documents = decisionDocuments(job, step)
      const scope = digest([job.domainId, job.domainRevision, job.request, job.routeVersion, plan,
        ...(documents ? [documents] : [])])
      step.state = 'decision'
      job.decisions.push({
        id: randomUUID(),
        stepId: step.id,
        scope,
        question: step.label,
        plan,
        at: Date.now(),
        state: 'open',
        ...documents,
        ...(step.type === 'approval' && job.routeAdjustment ? { routeChange: job.routeAdjustment } : {}),
      })
      if (step.type === 'approval' && (documents || job.versionedPlanning)) {
        const decision = job.decisions.at(-1)
        decision.scope = approvalScope(job, decision)
      }
      event(job, 'decision', step)
    } else step.state = 'ready'
  }
  if (job.nodes.every(completed)) {
    job.state = 'done'
    event(job, 'done')
  } else if (job.nodes.some(n => n.state === 'unknown')) job.state = 'unknown'
  else if ((job.gate && job.gate !== 'merge') || job.decisions.some(d => d.state === 'open') || followState(job)?.attention) job.state = 'decision'
  else if (job.nodes.some(n => ['failed', 'blocked', 'cancelled'].includes(n.state))) job.state = 'blocked'
  else job.state = job.runId ? 'running' : 'queued'
}

export function createExecution(store, input, { versionedPlanning = false, managedDelivery = false, intakeReservation } = {}) {
  const action = { ...input, type: 'create' }
  // Equipe que adotou o conteúdo fixado: a leitura das skills acontece antes da transação.
  const pinned = store.receipt(action) === undefined ? prepareDelivery(store, input) : null
  return store.once(action, () => {
    if (intakeReservation) requireState(store.flag(intakeReservation.key)?.token === intakeReservation.token, 'conflict')
    const domain = store.domain(input.domainId)
    requireState(domain.revision === input.domainRevision, 'conflict')
    requireState(domain.botId, 'binding')
    const plan = strategy(domain, input.demand, store.hostLimit())
    const bindings = domain.targets?.length ? repositoryTargets(domain) : null
    const job = {
      ...plan,
      id: randomUUID(),
      domainId: domain.id,
      domainRevision: domain.revision,
      deliveryContract: { version: 1, domainRevision: domain.revision, policies: structuredClone(domain.settings) },
      botId: domain.botId,
      state: 'queued',
      version: 0,
      createdAt: Date.now(),
      events: [],
      decisions: [],
      messages: [],
      artifacts: [],
      runId: null,
      item: input.intake?.item ?? null,
      ...(input.intake ? { intake: input.intake } : {}),
      ...(managedDelivery && !plan.reclassify && plan.request.stage === "entrega" ? { managedDelivery: true } : {}),
      ...(versionedPlanning ? { versionedPlanning: true } : {}),
      source: input.source,
      chatId: input.chatId || null,
      revision: '',
      ...(bindings
        ? { repositoryBindings: plan.request.repos.map(alias => bindings.find(target => target.alias === alias)) }
        : {}),
      nodes: plan.nodes.map(n => ({ ...n, state: 'pending', attempts: [] })),
      ...(pinned ? { skillManifest: manifestReference(pinned) } : {}),
    }
    if (intakeReservation && job.intake?.pull) {
      const pull = job.intake.pull
      requireState(job.request.repos.length === 1 && job.request.repos[0] === pull.repo, 'binding')
      job.request.pull = pull
      if (intakeReservation.points) job.initialReview = intakeReservation.points
      if (pull.mode === 'review') {
        requireState(job.request.stage === 'consulta' && !job.nodes.some(n => n.access === 'write') &&
          job.nodes.some(n => n.profileId === 'reviewer'), 'permission')
      } else {
        requireState(job.managedDelivery && pull.writable, 'permission')
        job.pullRequests = { [pull.repo]: { number: pull.number, url: pull.url } }
      }
    }
    event(job, 'requested', null, job.request.title)
    // Texto de fora que fala com o agente em vez de descrever a demanda: a pessoa vê o aviso antes de aprovar.
    const signals = injectionSignals(job.request)
    if (signals.length) {
      job.caution = signals
      event(job, 'caution', null, cautionNote)
    }
    advance(job)
    store.put(job)
    if (intakeReservation) store.setFlag(intakeReservation.key, { ...store.flag(intakeReservation.key),
      jobId: job.id, number: job.item.number, uid: job.item.uid, status: 'registered' })
    store.audit(domain.id, 'delivery:create', { source: input.source ?? null, route: plan.route ?? null, ...(signals.length ? { caution: signals } : {}) }, job.id)
    if (pinned) pinDelivery(store, job, pinned)
    if (job.source === 'chat' && job.intake) {
      store.setFlag('latest-intake:' + domain.id, { id: job.id, at: job.createdAt })
    }
    return { id: job.id, version: job.version }
  })
}

export function invalidate(job, step) {
  const affected = new Set([step.id])
  for (const id of job.waves.flat()) {
    const node = job.nodes.find(n => n.id === id)
    if (node.deps.some(dep => affected.has(dep))) affected.add(id)
  }
  for (const node of job.nodes.filter(n => affected.has(n.id))) {
    requireState(!activeStep(node), 'busy')
    if (node.type === 'freeze-revision') {
      job.revision = ''
      delete job.targets
      delete job.repositoryRevisions
    }
    if (node.type === 'approval') job.approval = null
    // Uma dispensa dos testes vale para o código daquele momento.
    if (node.access === 'write' && !node.auto) delete job.checksWaived
    node.state = 'pending'
    delete node.result
    delete node.readyAt
  }
  for (const d of job.decisions) if (d.state === 'open' && affected.has(d.stepId)) d.state = 'obsolete'
  if (affected.has(job.documentStep)) {
    delete job.documents
    delete job.documentStep
    delete job.contract
  }
}

// Teste que não passou volta a quem implementou, com a saída do comando. Só os projetos que falharam reabrem.
export const maxCheckRounds = 3
export function correctChecks(job, step) {
  requireState(step.auto && step.result?.outcome === 'rejected', 'conflict')
  job.checkRounds = (job.checkRounds ?? 0) + 1
  requireState(job.checkRounds <= maxCheckRounds, 'limit')
  const repos = step.result.failedRepos ?? []
  job.findings = { correction: 'testes', at: Date.now(), items: [{ stepId: step.id, label: step.label, revision: '', summary: step.result.summary, artifacts: [] }] }
  const writers = job.nodes.filter(n => n.type === 'task' && n.access === 'write' && n.profileId === 'developer' && !n.localFreeze && (!n.repo || !repos.length || repos.includes(n.repo)))
  requireState(writers.length, 'route')
  for (const writer of writers) invalidate(job, writer)
}

export function publicationBusy(lock) {
  if (!lock) return false
  try { process.kill(lock.pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}

export function userAction(store, action) {
  return store.once(action, () => {
    const job = store.job(action.domainId, action.jobId)
    requireState(job.version === action.version && !terminal.includes(job.state), 'conflict')
    const domain = store.domain(job.domainId, job.domainRevision)
    const step = job.nodes.find(n => n.id === action.stepId)
    const note = safeText(action.note ?? '', 2000)
    requireState(job.state !== 'cancelling' && !publicationBusy(job.publicationLock), 'busy')
    if (job.publicationLock) delete job.publicationLock
    switch (action.type) {
      case 'pause':
        requireState(job.state !== 'paused', 'conflict')
        job.state = 'paused'
        break
      case 'resume':
        requireState(job.state === 'paused', 'conflict')
        job.state = 'running'
        break
      case 'approve':
      case 'adjust': {
        const decision = job.decisions.find(d => d.id === action.decisionId)
        requireState(
          decision &&
            decision.state === 'open' &&
            decision.scope === action.scope &&
            step?.id === decision.stepId &&
            step.state === 'decision' &&
            action.confirmed === true,
          'conflict'
        )
        requireState(action.source === 'panel' && job.state !== 'paused', 'permission')
        if (action.type === 'approve' && step.type === 'approval' && !legacyApproval(job)) {
          requireState(job.request.stage === 'entrega', 'permission')
          checkApproval(store, job, decision, action)
        }
        decision.state = action.type === 'approve' ? 'approved' : 'changes'
        decision.atResolution = Date.now()
        decision.note = note
        if (decision.documentRevision) decision.resolutionSource = action.source
        if (action.type === 'approve') {
          if (step.type === 'approval') job.approval = decision.scope
          step.state = 'done'
        } else {
          requireState(note, 'setup')
          const plan = job.nodes.find(n => n.outputs?.includes('plano')) || dependencies(job, step).at(-1)
          requireState(plan && plan.type !== 'start', 'route')
          invalidate(job, plan)
        }
        break
      }
      case 'cancel':
      case 'stop': {
        requireState(action.confirmed === true, 'permission')
        if (action.type === 'cancel') job.state = 'cancelling'
        else
          requireState(
            step && !completed(step) && !['start', 'finish', 'approval', 'decision'].includes(step.type)
          )
        for (const target of action.type === 'cancel' ? job.nodes : [step]) {
          if (activeStep(target)) target.state = 'stopping'
          else if (!completed(target)) target.state = 'cancelled'
        }
        for (const d of job.decisions)
          if (d.state === 'open' && (action.type === 'cancel' || d.stepId === step.id)) {
            d.state = 'cancelled'
            d.atResolution = Date.now()
          }
        break
      }
      case 'retry':
      case 'reassign': {
        requireState(
          step && ['failed', 'cancelled', 'blocked'].includes(step.state) && action.confirmed === true,
          'conflict'
        )
        if (action.type === 'retry' && step.auto && step.result?.outcome === 'rejected') {
          correctChecks(job, step)
          break
        }
        const correction = job.corrections.find(c => c.from === step.id && step.result?.outcome === 'rejected')
        const target = correction ? job.nodes.find(n => n.id === correction.to) : step
        if (correction) {
          correction.count = (correction.count || 0) + 1
          requireState(correction.count <= correction.maxAttempts, 'limit')
          // Guarde todos os vetos desta rodada antes que a invalidação apague os resultados.
          job.findings = { correction: correction.id, at: Date.now(), items: rejectedFindings(job) }
        }
        if (action.type === 'reassign') {
          const to = domain.profiles.find(p => p.id === action.profileId && p.enabled)
          requireState(
            to &&
              target.type === 'task' &&
              target.access !== 'write' &&
              !['orchestrator', 'developer'].includes(to.id),
            'permission'
          )
          target.profileId = to.id
          delete target.selection
        } else if (Number.isSafeInteger(action.alternative)) {
          const profile = domain.profiles.find(p => p.id === target.profileId)
          const allowed = profile?.alternativas?.[action.alternative]
          requireState(
            domain.settings.modelFallback === 'ask' &&
              allowed &&
              target === step &&
              step.state === 'failed' &&
              step.profileId !== 'orchestrator',
            'permission'
          )
          target.selection = allowed
        }
        invalidate(job, target)
        break
      }
      // Desempate humano de um veto, sem retrabalho: reavaliar com o contra-argumento
      // ou aceitar o risco com justificativa registrada.
      case 'contest':
      case 'waive': {
        if (action.type === 'waive' && step?.auto) {
          // Seguir com um teste vermelho é escolha da pessoa, com motivo registrado. A revisão ainda precisa ser fixada.
          requireState(step.state === 'blocked' && step.result?.outcome === 'rejected' && action.confirmed === true && action.source === 'panel' && note, 'conflict')
          job.checksWaived = { note, at: Date.now() }
          invalidate(job, step)
          break
        }
        requireState(
          step && blindTypes.has(step.type) && step.state === 'blocked' && step.result?.outcome === 'rejected' &&
            job.revision && step.result.revision === job.revision && action.confirmed === true,
          'conflict'
        )
        requireState(action.source === 'panel', 'permission')
        requireState(note, 'setup')
        if (action.type === 'contest') {
          // Uma contestação por parecer e revisão: depois dela, corrija ou dispense.
          requireState(step.contest?.revision !== job.revision, 'limit')
          step.contest = { revision: job.revision, note, finding: step.result.summary, at: Date.now() }
          invalidate(job, step)
        } else {
          step.result = { ...step.result, outcome: 'waived', waiver: { note, at: Date.now(), finding: step.result.summary } }
          step.state = 'done'
        }
        break
      }
      case 'orient':
        requireState(step?.state === 'running' && latest(step)?.dispatchId && note && action.confirmed === true)
        job.messages.push({
          id: action.requestId,
          from: 'owner',
          to: latest(step).dispatchId,
          stepId: step.id,
          note,
          state: 'queued',
          at: Date.now(),
          revision: job.revision,
        })
        break
      default:
        throw new Error('context')
    }
    event(job, action.type, step, note)
    advance(job)
    store.put(job)
    // Toda decisão da pessoa fica na trilha: o que foi pedido, sobre qual etapa e em qual revisão.
    store.audit(job.domainId, 'action:' + action.type, { step: action.stepId ?? null, decision: action.decisionId ?? null,
      scope: action.scope ?? null, source: action.source ?? null, revision: job.revision || null }, job.id)
    return { id: job.id, version: job.version, state: job.state }
  })
}

export const cautionNote = mark('O texto da demanda parece trazer instruções para o agente. Leia com atenção antes de aprovar.')

// Posição da entrega em cada limite da equipe. O do período só é somado quando a equipe o usa.
export function budgetRows(store, domain, job, step) {
  const periodic = setting(domain, 'tokenLimitPeriod')
    ? periodSpent(store.jobsSince(domain.id, periodStart(domain)).map(row => row.id === job.id ? job : row), periodStart(domain)) : null
  return budget(domain, job, { step, profileId: step?.profileId, periodSpent: periodic })
}

const budgetNotes = {
  delivery: mark('Limite de tokens observados atingido. Revise o limite antes de novos despachos.'),
  step: mark('Limite de consumo da etapa atingido. Revise o limite antes de repetir a etapa.'),
  profile: mark('Limite de consumo do perfil nesta entrega atingido. Revise o limite antes de novos despachos.'),
  period: mark('Limite de consumo da equipe no período atingido. Novos despachos aguardam o período ou um limite maior.'),
}

const nearNotes = {
  delivery: mark('O consumo da entrega está perto do limite.'),
  step: mark('O consumo da etapa está perto do limite.'),
  profile: mark('O consumo do perfil nesta entrega está perto do limite.'),
  period: mark('O consumo da equipe está perto do limite do período.'),
}

// Avisa uma vez ao passar do percentual combinado e uma vez ao bater em cada limite. Quem decide é a pessoa.
export function budgetSignals(store, job, step = null) {
  const domain = store.domain(job.domainId)
  const rows = budgetRows(store, domain, job, step)
  const alert = setting(domain, 'tokenAlert')
  for (const row of rows) {
    const seen = (job.budgetSeen ??= {})
    const key = row.scope === 'step' ? 'step:' + step.id : row.scope === 'profile' ? 'profile:' + step.profileId : row.scope
    if (row.over) {
      if (seen[key] === 'over') continue
      seen[key] = 'over'
      if (row.scope === 'delivery') job.budgetAt ??= Date.now()
      event(job, 'budget', step, budgetNotes[row.scope])
    } else if (alert && row.ratio * 100 >= alert && !seen[key]) {
      seen[key] = 'near'
      event(job, 'budgetNear', step, nearNotes[row.scope])
    }
  }
  return rows
}

const loopNote = mark('A mesma falha se repetiu com o mesmo agente e modelo. Repetir de novo tende a gastar o mesmo e terminar igual: mude o modelo, a orientação ou o escopo antes.')
const coolingNote = mark('O provedor limitou o uso há pouco. O Legion reduziu as sessões simultâneas da equipe por alguns minutos.')

// Depois de uma falha com causa conhecida. Quando a causa é do modelo e a equipe autorizou, a etapa volta à fila
// com a próxima alternativa que ainda não foi tentada nesta revisão. Quando a mesma falha se repete, fica o aviso.
export function afterFailure(store, job, step) {
  const attempt = latest(step)
  // Entrega pausada, em cancelamento ou encerrada não volta sozinha para a fila.
  if (!attempt?.cause || ['paused', 'cancelling', ...terminal].includes(job.state)) return false
  const current = store.domain(job.domainId)
  const failed = step.attempts.filter(row => row.state === 'failed' && row.revision === job.revision)
  if (modelCauses.has(attempt.cause) && current.settings.modelFallback === 'ask' && setting(current, 'modelRetry') === 'auto' &&
    step.profileId !== 'orchestrator' && failed.length < current.settings.attempts) {
    const profile = current.profiles.find(row => row.id === step.profileId && row.enabled)
    const index = nextAlternative(step, job.revision, profile)
    if (index !== null) {
      const choice = profile.alternativas[index]
      step.selection = choice
      invalidate(job, step)
      event(job, 'fallback', step, choice.agente + ' · ' + choice.modelo)
      store.audit(job.domainId, 'fallback', { step: step.id, cause: attempt.cause, agent: choice.agente, model: choice.modelo }, job.id)
      return true
    }
  }
  if (looping(step, job.revision)?.times === 2) event(job, 'loop', step, loopNote)
  return false
}

export function claimStep(store, domainId, jobId, stepId, workspaces, version, options) {
  const claimed = claim(store, domainId, jobId, stepId, workspaces, version, options)
  // A recusa por limite já ficou gravada na entrega: o erro sai depois de confirmada.
  requireState(!claimed.refused, claimed.refused)
  return claimed
}

function claim(store, domainId, jobId, stepId, workspaces, version, { usage } = {}) {
  return store.atomic(() => {
    const job = store.job(domainId, jobId)
    const step = job.nodes.find(s => s.id === stepId)
    requireState(
      job.version === version &&
        step?.state === 'ready' &&
        job.gate !== 'clarify' &&
        job.runId &&
        ['running', 'decision', 'blocked'].includes(job.state),
      'conflict'
    )
    const snapshot = store.domain(domainId, job.domainRevision)
    const current = store.domain(domainId)
    const base = snapshot.profiles.find(p => p.id === step.profileId)
    // A escolha que veio do roteamento não trava a etapa: se deixou de ser autorizada, ela sai com o modelo principal.
    if (step.selection && step.routed && !(current.settings.modelFallback === 'ask' &&
      current.profiles.find(p => p.id === step.profileId)?.alternativas?.some(item => digest(item) === digest(step.selection)))) {
      delete step.selection
      delete step.routed
    }
    const profile = step.selection ? { ...base, ...step.selection } : base
    if (step.selection) {
      requireState(
        current.settings.modelFallback === 'ask' &&
          current.profiles
            .find(p => p.id === step.profileId)
            ?.alternativas?.some(item => digest(item) === digest(step.selection)),
        'revoked'
      )
    }
    requireState(profile?.enabled && profile.id !== 'orchestrator', 'profile')
    const effective = current.profiles.find(p => p.id === profile.id)
    requireState(effective?.enabled && policyHash(profile, snapshot) === policyHash(effective, current), 'revoked')
    requireState(
      step.access !== 'write' || (profile.permissions.write && job.approval && snapshot.settings.write),
      'permission'
    )
    checkWrite(store, job, step)
    requireState(!step.revisionFrom || job.revision, 'changed')
    // A medição mais recente entra antes da conta. Um limite batido recusa o despacho e fica registrado na entrega.
    applyUsage(job, usage)
    const over = budgetSignals(store, job, step).find(row => row.over)
    if (over) {
      store.put(job)
      store.audit(domainId, 'refused:' + budgetErrors[over.scope], { step: step.id, used: over.used, limit: over.limit }, job.id)
      return { refused: budgetErrors[over.scope] }
    }
    const recent = step.attempts.filter(t => t.state === 'failed' && t.revision === job.revision)
    requireState(recent.length < snapshot.settings.attempts, 'limit')
    const locks = [...current.settings.resources.map(r => 'w:asset:' + r)]
    const writes = step.writes?.length ? step.writes : step.access === 'write' ? ['workspace'] : []
    for (const [mode, names] of [
      ['r', step.reads],
      ['w', writes],
    ]) {
      for (const name of names || []) {
        const scope = name === 'workspace' || name.startsWith('workspace:') ? job.id + ':' : ''
        locks.push(mode + ':asset:' + scope + name)
      }
    }
    // Um perfil faz uma etapa por vez em cada projeto. Sem projeto definido, ele fica reservado inteiro.
    const own = 'profile:' + job.id + ':' + profile.id
    const repo = repositoryOf(step)
    locks.push(...(repo ? ['r:' + own, 'w:' + own + ':' + repo] : ['w:' + own]))
    locks.push((step.exclusive ? 'w' : 'r') + ':execution:' + job.id)
    const workspaceMode = step.access === 'write' ? 'w:' : 'r:'
    locks.push(...workspaces.map(w => workspaceMode + 'checkout:' + w))
    const task = {
      id: randomUUID(),
      start: Date.now(),
      queued: Date.now() - step.readyAt,
      revision: job.revision,
      state: 'starting',
      model: profile.modelo,
      provider: profile.agente,
      profileId: profile.id,
    }
    // Cota batendo no provedor: menos sessões ao mesmo tempo por alguns minutos, em vez de várias falhando juntas.
    const cooling = current.settings.parallel > 1 && setting(current, 'throttleBackoff') && recentThrottles(store.jobs(domainId)) >= 2
    if (!store.reserve(job, task.id, locks, cooling ? Math.max(1, Math.floor(current.settings.parallel / 2)) : current.settings.parallel)) {
      requireState(cooling && store.reserve(job, task.id, locks, current.settings.parallel), 'busySessions')
      // A vaga existe no limite normal e foi negada só pela redução: solte-a e deixe o motivo gravado na entrega.
      store.release(task.id)
      if (!(job.coolingAt > Date.now() - 10 * 60 * 1000)) {
        job.coolingAt = Date.now()
        event(job, 'cooling', step, coolingNote)
        store.put(job)
      }
      return { refused: 'busySessions' }
    }
    step.state = 'starting'
    step.attempts.push(task)
    event(job, 'starting', step)
    store.put(job)
    // O que cada sessão recebeu ao nascer: perfil, agente, modelo, acesso e a política em vigor.
    store.audit(domainId, 'dispatch', { step: step.id, ...(repositoryOf(step) ? { repo: repositoryOf(step) } : {}), attempt: task.id, profile: profile.id, agent: profile.agente, model: profile.modelo || null,
      access: step.access, policy: policyHash(profile, snapshot), revision: job.revision || null }, job.id)
    return { job, step, task, profile, snapshot }
  })
}

export function policyHash(profile, domain) {
  const { permissions, mcp, tools, github_toolsets, communication, memory } = profile
  const { workspace, repos, settings } = domain
  const bindings = domain.targets?.length
    ? repositoryTargets(domain).map(({ key, hostId, projectId, root, commonDir, alias, primary }) =>
      [key, hostId, projectId, root, commonDir, alias, primary])
    : null
  return digest([
    permissions,
    mcp,
    ...(profile.mcpBindings?.length ? [profile.mcpBindings] : []),
    tools,
    github_toolsets,
    communication,
    memory,
    workspace,
    repos,
    settings.network,
    settings.write,
    settings.communication,
    settings.strategy,
    ...(bindings ? [bindings] : []),
  ])
}

// Condições que o orquestrador pode propor junto com o plano. Elas só agem depois da aprovação,
// e a aprovação humana do plano cobre o grafo ajustado.
export const adjustableConditions = ['docs', 'designReview', 'tests']

export function adjustRoute(store, job, step, proposal) {
  requireState(
    proposal && typeof proposal === 'object' && !Array.isArray(proposal) &&
      job.request.stage === 'entrega' && !job.approval && !job.reclassify && planningStep(job, step),
    'setup'
  )
  const reason = safeText(proposal.reason ?? '', 1000)
  requireState(reason, 'setup')
  const changes = []
  for (const [key, value] of Object.entries(proposal)) {
    if (key === 'reason') continue
    if (key === 'sequence') {
      requireState(validSequence(value, job.request.repos), 'setup')
      const from = job.request.sequence ?? []
      if (digest(from) !== digest(value)) changes.push({ key, from, to: value })
      continue
    }
    requireState(adjustableConditions.includes(key) && typeof value === 'boolean', 'setup')
    if (!!job.request[key] !== value) changes.push({ key, from: !!job.request[key], to: value })
  }
  if (!changes.length) return
  const domain = store.domain(job.domainId, job.domainRevision)
  const plan = strategy(domain, { ...job.request, ...Object.fromEntries(changes.map(c => [c.key, c.to])) }, store.hostLimit())
  // No ajuste do plano o orquestrador escolhe a condição. Uma que a equipe não atende é recusada, não trocada.
  requireState(changes.every(c => c.key === 'sequence' || plan.request[c.key] === c.to), 'route')
  const previous = new Map(job.nodes.map(n => [n.id, n]))
  for (const node of job.nodes) {
    // Só o trabalho ainda não iniciado pode sair da rota.
    if (!plan.nodes.some(n => n.id === node.id)) requireState(node.state === 'pending' && !node.attempts.length, 'conflict')
  }
  // Preserve os objetos existentes: a etapa de plano em conclusão continua sendo a mesma referência.
  job.nodes = plan.nodes.map(n => {
    const prev = previous.get(n.id)
    if (!prev) return { ...n, state: 'pending', attempts: [] }
    for (const key of Object.keys(prev)) {
      if (!['state', 'attempts', 'result', 'readyAt', 'contest'].includes(key) && !Object.hasOwn(n, key)) delete prev[key]
    }
    return Object.assign(prev, n)
  })
  const counts = new Map((job.corrections || []).map(c => [c.id, c.count]))
  Object.assign(job, {
    request: plan.request,
    limit: plan.limit,
    limitFactors: plan.limitFactors,
    waves: plan.waves,
    conflicts: plan.conflicts,
    corrections: plan.corrections.map(c => (counts.get(c.id) ? { ...c, count: counts.get(c.id) } : c)),
    routeAdjustment: { stepId: step.id, changes, reason, at: Date.now() },
  })
  event(job, 'route-adjusted', step, changes.map(c => c.key === 'sequence' ? c.to.join(' → ') || '−sequence' : (c.to ? '+' : '−') + c.key).join(' ') + ' · ' + reason)
}

// Os critérios numerados da especificação vigente. Sem numeração, a entrega segue como antes.
export function setContract(job, spec) {
  const contract = spec === undefined ? null : contractOf(spec)
  if (contract) job.contract = contract
  else delete job.contract
}

// A resposta entra na especificação como uma nova versão, e a decisão recomeça sobre ela.
export function answerSpec(store, input) {
  const { domainId, jobId, version, revision, questionId, choice } = input
  return store.once({ domainId, jobId, version, revision, questionId, choice, requestId: input.requestId, type: 'answer' }, () => {
    const job = store.job(domainId, jobId)
    requireState(job.version === version && job.documents?.revision === revision, 'changed')
    const step = job.nodes.find(n => n.id === job.documentStep)
    const decision = job.decisions.find(d => d.state === 'open' && d.documentRevision === revision)
    requireState(job.state === 'decision' && !job.approval && step?.state === 'done' && decision &&
      Number.isSafeInteger(choice) && openQuestions(job.contract).some(row => row.id === questionId), 'changed')
    const batches = store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_batches'").get()
    requireState(!batches || !store.db.prepare('SELECT 1 FROM review_batches WHERE job=? AND target IS NULL').get(job.id), 'busy')
    const key = { domainId, jobId, revision }
    const spec = answerQuestion(documentBody(store, { ...key, kind: 'spec' }), questionId, choice)
    job.documents = publishDocuments(store, job, step, { id: randomUUID() }, { plan: documentBody(store, { ...key, kind: 'plan' }), spec })
    setContract(job, spec)
    decision.state = 'obsolete'
    job.nodes.find(n => n.id === decision.stepId).state = 'pending'
    event(job, 'documents', step, questionId)
    advance(job)
    store.put(job)
    return { id: job.id, version: job.version, revision: job.documents.revision }
  })
}

export function finishStep(store, job, step, report) {
  const attempt = latest(step)
  requireState(
    ['running', 'starting', 'stopping', 'unknown'].includes(step.state) && attempt.id === report.attempt,
    'conflict'
  )
  let outcome = report.outcome
  requireState(['failed', 'rejected', 'passed', 'cancelled'].includes(outcome), 'setup')
  const criteria = outcome === 'cancelled' ? [] : readProof(report.criteria, job.contract)
  // O mesmo arquivo traz o andamento das tarefas do plano, que continua à vista depois da etapa.
  const tasks = outcome === 'cancelled' ? [] : readTaskProof(report.criteria)
  const proves = provesCriteria(job, step)
  // O veto é de quem verificou: nem o critério reprovado nem o parecer gravado viram aprovação no caminho.
  const verifies = verifierTypes.has(step.type), claimed = outcome
  if (claimed === 'passed' && ((proves && criteria.some(row => row.state === 'failed')) || (verifies && report.verdict?.outcome === 'rejected'))) outcome = 'rejected'
  const cancelled = step.state === 'stopping' || outcome === 'cancelled'
  const accepted = !cancelled && outcome === 'passed'
  if (accepted) assertCoverage(job, step, attempt)
  const vetoed = outcome !== claimed
  const summary = safeText(vetoed && (report.verdict?.reason || report.ownSummary?.slice(0, 16000)) || report.summary, 16000)
  requireState(summary, 'setup')
  if (accepted && step.type === 'freeze-revision') {
    requireState(
      report.targets &&
        job.request.repos.every(name => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(report.targets[name])),
      'changed'
    )
    const revisions = job.request.repos.map(name => [name, report.targets[name], job.repositoryRevisions?.[name]?.fingerprint])
    if (job.repositoryBindings) {
      requireState(job.repositoryBindings.every(target =>
        job.repositoryRevisions?.[target.alias]?.common === target.commonDir), 'changed')
      job.revision = digest([job.repositoryBindings, job.repositoryRevisions])
    } else job.revision = digest(revisions)
    job.targets = Object.fromEntries(job.request.repos.map(name => [name, report.targets[name]]))
  }
  if (accepted && step.revisionFrom) {
    requireState(job.revision && attempt.revision === job.revision && report.revision === job.revision, 'changed')
  }
  if (accepted && step.type === 'verify') {
    requireState(
      (job.managedDelivery ? report.ci !== false : report.ci === true) &&
        report.documentation === true &&
        // Rotas de manutenção também exigem o scanner rodado de novo na revisão final.
        (job.requiredEvidence ?? []).every(kind => report[kind] === true) &&
        job.nodes
          .filter(n => ['qa', 'review', 'design-review'].includes(n.type))
          .every(n => n.result?.revision === job.revision && cleared(n.result)),
      'changed'
    )
  }
  if (report.documents !== undefined) requireState(planningStep(job, step), 'setup')
  if (report.routeAdjustments !== undefined) requireState(planningStep(job, step), 'setup')
  if (accepted && report.routeAdjustments !== undefined) adjustRoute(store, job, step, report.routeAdjustments)
  if (accepted && planningStep(job, step)) {
    if (report.documents !== undefined) {
      if (job.versionedPlanning && job.request.stage === 'entrega') requireState(report.documents?.spec, 'setup')
      job.documents = publishDocuments(store, job, step, attempt, report.documents)
      job.documentStep = step.id
      attempt.documentRevision = job.documents.revision
      setContract(job, report.documents.spec)
    } else {
      // Existing clients can still finish legacy jobs with only a summary.
      // An already versioned planning step cannot silently lose its revision.
      requireState(!job.versionedPlanning && !step.attempts.some(entry => entry.documentRevision), 'setup')
    }
  }
  // As partes da resposta passam pela mesma recusa de credenciais que o resumo.
  const answer = accepted && job.request.stage === 'consulta' ? readAnswer(report.answer) : undefined
  if (answer) safeText(answerParts(answer).join('\n'), 20000)
  const result = {
    summary,
    ...(answer ? { answer } : {}),
    outcome: cancelled ? 'cancelled' : outcome,
    revision: job.revision,
    ...(step.repo ? { repo: step.repo } : {}),
    ...(criteria.length ? { criteria } : {}),
    ...(tasks.length ? { tasks } : {}),
    ...(accepted && report.docs ? { docs: report.docs } : {}),
    ...(step.auto && report.failedRepos?.length ? { failedRepos: report.failedRepos } : {}),
    // Sem o arquivo do verificador, o parecer é o que o orquestrador informou.
    ...(verifies && !cancelled && outcome !== 'failed' ? { signed: Boolean(report.verdict) } : {}),
  }
  if (accepted && proves) for (const row of criteria) {
    if (row.state === 'passed') (job.proven ??= {})[row.id] = { at: Date.now(), ...(row.evidence ? { evidence: row.evidence } : {}) }
  }
  const artifacts = report.artifacts || []
  requireState(Array.isArray(artifacts) && artifacts.length <= 30, 'setup')
  for (const artifact of artifacts) {
    job.artifacts.push({
      stepId: step.id,
      attempt: attempt.id,
      at: Date.now(),
      revision: job.revision,
      label: safeText(artifact.label, 120),
      reference: safeText(artifact.reference, 1000),
    })
  }
  const metrics = {}
  for (const k of ['inputTokens', 'outputTokens', 'cacheTokens', 'totalTokens', 'toolCalls']) {
    const n = report.usage?.[k] ?? (k === 'cacheTokens' ? report.usage?.cachedInputTokens : undefined)
    if (Number.isSafeInteger(n) && n >= 0) metrics[k] = n
  }
  step.state = cancelled ? 'cancelled' : accepted ? 'done' : outcome === 'failed' ? 'failed' : 'blocked'
  step.result = result
  Object.assign(attempt, { state: step.state, end: Date.now(), result, metrics, ...(report.cause && step.state === 'failed' ? { cause: report.cause } : {}) })
  store.release(attempt.id)
  event(job, step.state === 'done' ? 'completed' : step.state, step, summary)
  if (step.state === 'failed') afterFailure(store, job, step)
  advance(job)
  if (!terminal.includes(job.state)) budgetSignals(store, job, step)
  store.put(job)
  store.audit(job.domainId, 'attempt:' + step.state, { step: step.id, attempt: attempt.id, revision: job.revision || null }, job.id)
}
