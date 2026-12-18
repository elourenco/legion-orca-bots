import { randomUUID } from 'node:crypto'
import { simulate, classifyRoute, stages } from './routes.mjs'
import { containsCredential } from './profiles.mjs'
import { digest, requireState } from './store.mjs'
import { expandCoverage, assertCoverage } from './coverage.mjs'

const completed = step => step.state === 'done'
const terminal = ['done', 'cancelled']
export const occupied = ['starting', 'running', 'unknown', 'stopping']
export const activeStep = step => occupied.includes(step.state)
export const latest = step => step.attempts.at(-1)
export const safeText = (text, size = 4000) => {
  requireState(typeof text === 'string' && text.length <= size && !text.includes('\0'), 'setup')
  requireState(!containsCredential(text), 'secret')
  return text.trim()
}

export function strategy(domain, input) {
  const stage = input.stage
  const title = safeText(input.title, 160)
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
  }
  const level = classifyRoute(facts)
  const selected = input.routeId
    ? domain.routes.find(r => r.id === input.routeId)
    : domain.routes.find(r => r.level === level)
  requireState(
    selected?.version >= 1 && selected.level >= level && (stage !== 'consulta' || selected.level === 0),
    'route'
  )
  const capacity = Math.min(domain.settings.parallel, domain.settings.limits[selected.level])
  const plan = simulate(selected, { ...facts, capacity, profiles: domain.profiles })
  requireState(plan.valid, 'route')
  const route = plan.reclassify ? domain.routes.find(r => r.level === 0) : selected
  const request = { ...facts, title, repos, routeId: route.id }
  for (const field of ['description', 'source', 'base', 'criteria', 'constraints', 'evidence']) {
    request[field] = safeText(input[field] ?? '')
  }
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
  const covered = expandCoverage(plan, repos, route.corrections || [])
  return {
    request,
    level: plan.level,
    route: route.name,
    routeVersion: route.version,
    limit: plan.limit,
    reclassify: plan.reclassify,
    nodes: covered.nodes,
    waves: covered.waves,
    conflicts: covered.conflicts,
    corrections: covered.corrections,
  }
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
    step.readyAt = Date.now()
    if (['start', 'finish'].includes(step.type)) {
      step.state = 'done'
      continue
    }
    if (step.type === 'approval' || step.type === 'decision') {
      const plan = job.nodes.filter(n => n.result).map(n => ({ id: n.id, summary: n.result.summary }))
      const scope = digest([job.domainId, job.domainRevision, job.request, job.routeVersion, plan])
      step.state = 'decision'
      job.decisions.push({
        id: randomUUID(),
        stepId: step.id,
        scope,
        question: step.label,
        plan,
        at: Date.now(),
        state: 'open',
      })
      event(job, 'decision', step)
    } else step.state = 'ready'
  }
  if (job.nodes.every(completed)) {
    job.state = 'done'
    event(job, 'done')
  } else if (job.nodes.some(n => n.state === 'unknown')) job.state = 'unknown'
  else if (job.decisions.some(d => d.state === 'open')) job.state = 'decision'
  else if (job.nodes.some(n => ['failed', 'blocked', 'cancelled'].includes(n.state))) job.state = 'blocked'
  else job.state = job.runId ? 'running' : 'queued'
}

export function createExecution(store, input) {
  return store.once({ ...input, type: 'create' }, () => {
    const domain = store.domain(input.domainId)
    requireState(domain.revision === input.domainRevision, 'conflict')
    requireState(domain.botId, 'binding')
    const plan = strategy(domain, input.demand)
    const job = {
      ...plan,
      id: randomUUID(),
      domainId: domain.id,
      domainRevision: domain.revision,
      botId: domain.botId,
      state: 'queued',
      version: 0,
      createdAt: Date.now(),
      events: [],
      decisions: [],
      messages: [],
      artifacts: [],
      runId: null,
      item: null,
      chatId: input.chatId || null,
      revision: '',
      nodes: plan.nodes.map(n => ({ ...n, state: 'pending', attempts: [] })),
    }
    event(job, 'requested', null, job.request.title)
    advance(job)
    store.put(job)
    return { id: job.id, version: job.version }
  })
}

function invalidate(job, step) {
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
    node.state = 'pending'
    delete node.result
    delete node.readyAt
  }
  for (const d of job.decisions) if (d.state === 'open' && affected.has(d.stepId)) d.state = 'obsolete'
}

export function userAction(store, action) {
  return store.once(action, () => {
    const job = store.job(action.domainId, action.jobId)
    requireState(job.version === action.version && !terminal.includes(job.state), 'conflict')
    const domain = store.domain(job.domainId, job.domainRevision)
    const step = job.nodes.find(n => n.id === action.stepId)
    const note = safeText(action.note ?? '', 2000)
    requireState(job.state !== 'cancelling', 'busy')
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
            step.state === (decision.type === 'edits' ? 'running' : 'decision') &&
            action.confirmed === true,
          'conflict'
        )
        requireState(action.source === 'panel' && job.state !== 'paused', 'permission')
        decision.state = action.type === 'approve' ? 'approved' : 'changes'
        decision.atResolution = Date.now()
        decision.note = note
        if (decision.type === 'edits') {
          requireState(!step.attempts.at(-1).applying && (action.type === 'approve' || note), 'conflict')
          break
        }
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
        const correction = job.corrections.find(c => c.from === step.id && step.result?.outcome === 'rejected')
        const target = correction ? job.nodes.find(n => n.id === correction.to) : step
        if (correction) {
          correction.count = (correction.count || 0) + 1
          requireState(correction.count <= correction.maxAttempts, 'limit')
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
    return { id: job.id, version: job.version, state: job.state }
  })
}

export function claimStep(store, domainId, jobId, stepId, workspaces, version) {
  return store.atomic(() => {
    const job = store.job(domainId, jobId)
    const step = job.nodes.find(s => s.id === stepId)
    requireState(
      job.version === version &&
        step?.state === 'ready' &&
        job.runId &&
        ['running', 'decision', 'blocked'].includes(job.state),
      'conflict'
    )
    const snapshot = store.domain(domainId, job.domainRevision)
    const current = store.domain(domainId)
    const base = snapshot.profiles.find(p => p.id === step.profileId)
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
    requireState(!step.revisionFrom || job.revision, 'changed')
    const used = job.nodes
      .flatMap(n => n.attempts)
      .reduce((sum, t) => sum + (t.metrics?.inputTokens || 0) + (t.metrics?.outputTokens || 0), 0)
    requireState(!current.settings.tokenLimit || used < current.settings.tokenLimit, 'budget')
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
    locks.push('w:profile:' + job.id + ':' + profile.id)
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
    requireState(store.reserve(job, task.id, locks, current.settings.parallel), 'busy')
    step.state = 'starting'
    step.attempts.push(task)
    event(job, 'starting', step)
    store.put(job)
    return { job, step, task, profile, snapshot }
  })
}

export function policyHash(profile, domain) {
  const { permissions, mcp, tools, github_toolsets, communication, memory } = profile
  const { workspace, repos, settings } = domain
  return digest([
    permissions,
    mcp,
    tools,
    github_toolsets,
    communication,
    memory,
    workspace,
    repos,
    settings.network,
    settings.write,
    settings.communication,
  ])
}

export function finishStep(store, job, step, report) {
  const attempt = latest(step)
  requireState(
    ['running', 'starting', 'stopping', 'unknown'].includes(step.state) && attempt.id === report.attempt,
    'conflict'
  )
  const outcome = report.outcome
  requireState(['failed', 'rejected', 'passed', 'cancelled'].includes(outcome), 'setup')
  const cancelled = step.state === 'stopping' || outcome === 'cancelled'
  const accepted = !cancelled && outcome === 'passed'
  if (accepted) assertCoverage(job, step, attempt)
  const summary = safeText(report.summary, 16000)
  requireState(summary, 'setup')
  if (accepted && step.type === 'freeze-revision') {
    requireState(
      report.targets &&
        job.request.repos.every(name => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(report.targets[name])),
      'changed'
    )
    job.revision = digest(
      job.request.repos.map(name => [name, report.targets[name], job.repositoryRevisions?.[name]?.fingerprint])
    )
    job.targets = Object.fromEntries(job.request.repos.map(name => [name, report.targets[name]]))
  }
  if (accepted && step.revisionFrom) {
    requireState(job.revision && attempt.revision === job.revision && report.revision === job.revision, 'changed')
  }
  if (accepted && step.type === 'verify') {
    requireState(
      report.ci === true &&
        report.documentation === true &&
        job.nodes
          .filter(n => ['qa', 'review', 'design-review'].includes(n.type))
          .every(n => n.result?.revision === job.revision && n.result.outcome === 'passed'),
      'changed'
    )
  }
  const result = {
    summary,
    outcome: cancelled ? 'cancelled' : outcome,
    revision: job.revision,
    ...(step.repo ? { repo: step.repo } : {}),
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
  for (const k of ['inputTokens', 'outputTokens', 'cacheTokens', 'toolCalls']) {
    const n = report.usage?.[k] ?? (k === 'cacheTokens' ? report.usage?.cachedInputTokens : undefined)
    if (Number.isSafeInteger(n) && n >= 0) metrics[k] = n
  }
  step.state = cancelled ? 'cancelled' : accepted ? 'done' : outcome === 'failed' ? 'failed' : 'blocked'
  step.result = result
  Object.assign(attempt, { state: step.state, end: Date.now(), result, metrics })
  store.release(attempt.id)
  event(job, step.state === 'done' ? 'completed' : step.state, step, summary)
  advance(job)
  const limit = store.domain(job.domainId).settings.tokenLimit
  if (
    limit &&
    !terminal.includes(job.state) &&
    !job.budgetAt &&
    job.nodes
      .flatMap(n => n.attempts)
      .reduce((sum, t) => sum + (t.metrics?.inputTokens || 0) + (t.metrics?.outputTokens || 0), 0) >= limit
  ) {
    job.budgetAt = Date.now()
    event(job, 'budget', step, 'Limite de tokens observados atingido. Revise o limite antes de novos despachos.')
  }
  store.put(job)
}
