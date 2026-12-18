import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { readLocal, root } from './orca.mjs'
import { activeRepository } from './workspace.mjs'
import { Store, requireState, digest } from './store.mjs'
import { catalog, templates, newDomain, updateDomain, legacyPreview } from './domains.mjs'
import { validateProfiles } from './profiles.mjs'
import { bootstrap, previewBootstrap } from './bootstrap.mjs'
import { activeStep, createExecution, safeText, strategy, userAction, latest, policyHash } from './executions.mjs'
import { jobSummary, reportFor, sanitize } from './observability.mjs'
import { activeDomain, counts, registerStatus } from './status.mjs'
import { probeIntegration } from './mcp-broker.mjs'
import { resolveWorkspace } from './runtime.mjs'

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
const owner = (domain, revision) => {
  requireState(domain.revision === revision, 'conflict')
  return domain
}
const jobCommand = job =>
  'node ' + quote(join(root, 'plugin', 'coordinator.mjs')) + ' ' + job.domainId + ' ' + job.id + ' show'
const sessionKey = id => id?.replace(/^chat:/, '')
const local = value => /^[\w:.-]+$/.test(value) && !value.startsWith('bot-group-')

async function contextChat(read, job) {
  const result = await read(['bot', 'chats', '--bot', job.botId])
  const chats = result.chats.filter(
    c =>
      !c.closed &&
      typeof c.id === 'string' &&
      local(sessionKey(c.id)) &&
      (job.chatId ? sessionKey(c.id) === job.chatId : c.home && (c.homeOf || 'owner') === 'owner')
  )
  requireState(chats.length === 1, 'binding')
  return chats[0].id
}

export function platform(orca, { handle, localBot, inventory, download, base, read = readLocal, folder }) {
  let database
  const store = () => (database ??= new Store(folder))
  const status =
    orca.commands && orca.events
      ? registerStatus(orca, store, read, JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8')).id)
      : null
  const get = id => store().domain(id)
  const assigned = async (domain, signal) => {
    const bot = await localBot(domain.botId, signal)
    requireState(bot.name === domain.botName, 'binding')
    return bot
  }
  async function signalStops(domainId) {
    const db = store()
    const current = db.domain(domainId)
    const holders = db.db.prepare('SELECT distinct job FROM claims WHERE domain=?').all(domainId)
    for (const holder of holders) {
      const job = db.job(domainId, holder.job)
      const pinned = db.domain(domainId, job.domainRevision)
      for (const node of job.nodes.filter(activeStep)) {
        const task = latest(node)
        if (!task?.contextOnly || !task.contextDir) continue
        const profile = current.profiles.find(p => p.id === node.profileId)
        const original = pinned.profiles.find(p => p.id === node.profileId)
        const revoked = !profile?.enabled || policyHash(profile, current) !== policyHash(original, pinned)
        if (!revoked && node.state !== 'stopping') continue
        // A signal is not proof of exit. The coordinator still reconciles the
        // native assignment before releasing resources in observeWorker.
        const { cancelPreparedWorker } = await import('./providers.mjs')
        await cancelPreparedWorker(task.contextDir)
      }
    }
  }
  const save = async (domain, requestId) => {
    const result = store().saveDomain(domain, requestId)
    status?.changed()
    await signalStops(result.id).catch(() => {
      throw new Error('unknown')
    })
    return result
  }
  handle('overview', async (_, signal) => {
    const db = store()
    const repo = await activeRepository(orca.host, signal).catch(() => null)
    const all = db.list().map(d => db.domain(d.id))
    const navigation = db.flag('navigation', null)
    return {
      domains: all.map(d => ({
        id: d.id,
        name: d.name,
        revision: d.revision,
        workspace: d.workspace,
        botId: d.botId,
        counts: counts(db, d.id),
      })),
      active: activeDomain(all, repo)?.id ?? null,
      hostLimit: db.flag('hostLimit', 3),
      navigation: navigation && navigation.at > Date.now() - 30000 ? navigation : null,
    }
  })
  handle('domain', ({ domainId, revision }) => store().domain(domainId, revision))
  handle('createDomain', async (input, signal) => {
    const bot = input.botId ? await localBot(input.botId, signal) : null
    const domain = await newDomain(input, bot)
    return save(domain, input.requestId)
  })
  handle('saveDomain', async ({ domainId, revision, patch, botId, requestId }, signal) => {
    const domain = store().domain(domainId, revision)
    const bot = botId ? await localBot(botId, signal) : null
    return save(updateDomain(domain, patch, bot), requestId)
  })
  handle('history', ({ domainId, before }) => store().history(domainId, before))
  handle('restoreDomain', ({ domainId, revision, selected, hash, requestId }) => {
    const current = store().domain(domainId, revision)
    const old = store().domain(domainId, selected)
    requireState(digest(old) === hash && selected < revision, 'changed')
    return save({ ...old, botId: current.botId, botName: current.botName, revision }, requestId)
  })
  handle('hostLimit', ({ value }) => {
    requireState(Number.isSafeInteger(value) && value >= 1 && value <= 16, 'setup')
    store().setFlag('hostLimit', value)
    return value
  })
  handle('integrity', () => store().integrity())
  handle('memories', ({ domainId }) => store().memories(domainId))
  handle('memory', input =>
    store().once({ ...input, type: 'memory' }, () => {
      const d = owner(get(input.domainId), input.revision)
      requireState(!input.profile || d.profiles.some(p => p.id === input.profile), 'profile')
      const content = safeText(input.content || '', 2000),
        origin = safeText(input.origin || '', 160)
      if (input.operation === 'propose') requireState(content && origin, 'setup')
      store().memory({ ...input, content, origin })
      return { ok: true }
    })
  )

  handle('teamCatalog', async ({ domainId }, signal) => {
    const db = store()
    const domain = domainId
      ? get(domainId)
      : await newDomain({ name: 'Legion', workspace: '~/Workspace', repos: ['exemplo'] })
    const [roles, skills, mcp] = await Promise.all([
      templates(domain),
      catalog(domain),
      read(['mcp', 'list'], signal).catch(() => null),
    ])
    const versions = domainId
      ? db
          .history(domainId, domain.revision)
          .slice(0, 5)
          .map(v => {
            const old = db.domain(domainId, v.revision)
            return { ...v, profiles: old.profiles }
          })
      : []
    const models = {}
    for (const p of [...roles, ...domain.profiles]) {
      const ids = (models[p.agente] ??= [])
      if (p.modelo && !ids.includes(p.modelo)) ids.push(p.modelo)
    }
    const command = domain.botId
      ? 'orca bot tools add ' +
        quote('node ' + JSON.stringify(join(root, 'plugin', 'chat.mjs')) + ' --stdio') +
        ' --name legion --bot ' +
        quote(domain.botId) +
        ' --json'
      : ''
    return {
      roles,
      skills,
      models,
      versions,
      command,
      integrations: (mcp?.servers || []).map(server => ({ name: server.name, status: 'available' })),
    }
  })
  handle('providerModels', async ({ agent }, signal) => {
    requireState(['claude', 'codex', 'antigravity'].includes(agent), 'profile')
    const { agents } = await read(['agent', 'installed'], signal)
    requireState(
      agents.some(row => row.id === agent),
      'profile'
    )
    const result = await read(['agent', 'models', '--agent', agent], signal)
    return result.models
      .map(row => row.id)
      .filter(value => typeof value === 'string' && /^[\w.:/-]{1,100}$/.test(value))
  })
  handle('skillRead', async ({ domainId, name }) => ({
    content: await (await import('./domains.mjs')).skillRead(name, get(domainId)),
  }))
  handle('profileDiagnosis', async ({ domainId, revision, profile, repo, workspace }, signal) => {
    const d = owner(get(domainId), revision)
    const issues = validateProfiles([...d.profiles.filter(p => p.id !== profile.id), profile])
    requireState(!issues.length, 'profile')
    if (profile.id === 'orchestrator') {
      const bot = await assigned(d, signal)
      const unavailable = profile.skills.filter(
        name => !d.profiles[0].skills.includes(name) && !d.skillOverrides[name]
      )
      if (
        bot.agent !== profile.agente ||
        (bot.model && bot.model !== profile.modelo) ||
        (bot.effort && bot.effort !== profile.esforco)
      )
        issues.push('A configuração do bot difere da referência.')
      if (unavailable.length) issues.push('Confira as skills adicionais no bot.')
      return {
        ready: false,
        issues,
        message: 'Cadastro local localizado. Verifique login, modelo e acesso no chat do Legion.',
      }
    }
    const { diagnoseProfile } = await import('./providers.mjs')
    const name = repo || d.repos[0]
    requireState(d.repos.includes(name), 'binding')
    const target = workspace
      ? await resolveWorkspace(d, name, workspace, profile.permissions.write)
      : join(d.workspace, name)
    const result = await diagnoseProfile(profile, { workspace: target, signal, skillOverrides: d.skillOverrides })
    if (!workspace && profile.permissions.write && d.settings.strategy === 'isolated') {
      result.ready = false
      result.issues.push('Confira a worktree isolada da entrega em Equipe → Diagnóstico.')
    }
    return {
      ...result,
      message: result.ready
        ? 'Ambiente preparado. Acesso real ao modelo ainda precisa de validação.'
        : result.issues.join(' '),
    }
  })
  handle('probeMcp', ({ domainId, revision, profileId, name }, signal) => {
    const d = owner(get(domainId), revision)
    const profile = d.profiles.find(p => p.id === profileId)
    requireState(profile?.mcp.includes(name), 'profile')
    return probeIntegration(profile, name, join(d.workspace, d.repos[0]), signal)
  })
  for (const method of ['previewLegacy', 'importLegacy'])
    handle(method, async (input, signal) => {
      const domain = store().domain(input.domainId, input.revision)
      const { bots } = await inventory(signal)
      const preview = await legacyPreview(domain, input.selection, bots, base)
      const hash = digest(preview)
      if (method === 'previewLegacy') return { hash, changes: preview.changes, warnings: preview.warnings }
      requireState(input.hash === hash, 'changed')
      return save(preview.domain, input.requestId)
    })
  handle('bootstrapPreview', async ({ domainId, revision }, signal) => {
    const domain = owner(get(domainId), revision)
    return previewBootstrap(domain, await assigned(domain, signal), signal)
  })
  handle('prepareBootstrap', async ({ domainId, revision }, signal) => {
    const domain = owner(get(domainId), revision)
    return download(await bootstrap(domain, await assigned(domain, signal), signal))
  })

  handle('plan', ({ domainId, revision, demand }) => strategy(owner(get(domainId), revision), demand))
  handle('start', async ({ domainId, revision, demand, requestId }, signal) => {
    const domain = owner(get(domainId), revision)
    await assigned(domain, signal)
    const result = createExecution(store(), {
      domainId,
      domainRevision: revision,
      demand,
      requestId,
      source: 'panel',
    })
    status?.changed()
    return result
  })
  handle('action', async (input, signal) => {
    const d = get(input.domainId)
    if (!['pause', 'cancel', 'stop'].includes(input.type)) await assigned(d, signal)
    const result = userAction(store(), { ...input, source: 'panel' })
    status?.changed()
    if (['stop', 'cancel'].includes(input.type)) {
      await signalStops(d.id).catch(() => {
        throw new Error('unknown')
      })
    }
    return result
  })
  handle('deliveries', ({ domainId, closed, before }) => {
    const db = store()
    const rows = db.jobs(domainId, { closed: !!closed, before })
    const items = rows.slice(0, 50).map(jobSummary)
    const last = items.at(-1)
    const since = Date.now() - 86400000
    const done = db.db
      .prepare("SELECT count(*) AS n FROM jobs WHERE domain=? AND state='done' AND updated>=?")
      .get(domainId, since).n
    return {
      items,
      done,
      totals: counts(db, domainId),
      next: rows.length > 50 ? { at: last.updatedAt, id: last.id } : null,
    }
  })
  handle('delivery', ({ domainId, jobId }) => {
    const job = store().job(domainId, jobId)
    return { ...sanitize(job), command: jobCommand(job) }
  })
  handle('exportReport', ({ domainId, jobId, format }) => reportFor(store().job(domainId, jobId), format))
  handle('proposedEdits', async ({ domainId, jobId, version, decisionId }) => {
    const job = store().job(domainId, jobId)
    const decision = job.decisions.find(d => d.id === decisionId && d.type === 'edits' && d.state === 'open')
    requireState(job.version === version && decision, 'changed')
    const task = latest(job.nodes.find(n => n.id === decision.stepId))
    const { readWorkerResult } = await import('./providers.mjs')
    const { proposedEdits } = await readWorkerResult(task.contextDir)
    requireState(digest([job.approval, task.id, proposedEdits]) === decision.scope, 'changed')
    for (const e of proposedEdits) safeText(e.content, 65536)
    return proposedEdits
  })
  handle('openSession', async ({ domainId, jobId, stepId, version }, signal) => {
    const job = store().job(domainId, jobId)
    requireState(job.version === version, 'changed')
    await assigned(get(domainId), signal)
    if (!stepId) {
      const chat = await contextChat(read, job)
      await read(['bot', 'chats', 'open', chat, '--bot', job.botId, '--focus'], signal)
    } else {
      const step = job.nodes.find(n => n.id === stepId)
      const task = step && latest(step)
      requireState(task?.terminal && task.dispatchId, 'context')
      const info = await read(['orchestration', 'worker-show', '--dispatch', task.dispatchId, '--full'], signal)
      const row = info.dispatch
      requireState(
        row?.id === task.dispatchId &&
          row.runId === job.runId &&
          row.assigneeHandle === task.terminal &&
          row.taskId === task.taskId &&
          !info.handedOnTo &&
          (!task.incarnation || row.processIncarnation === task.incarnation),
        'binding'
      )
      const { terminal } = await read(['terminal', 'show', '--terminal', task.terminal], signal)
      requireState(
        terminal.handle === task.terminal &&
          row.processIncarnation === terminal.ptyId + ':' + terminal.incarnationId,
        'binding'
      )
      await read(['terminal', 'switch', '--terminal', task.terminal], signal)
    }
    return true
  })
  // A wake is only a pointer, never a user approval. The coordinator re-reads
  // the job inside its own chat and never takes executable text from the frame.
  handle('notifyLead', async ({ domainId, jobId, version, confirmed }, signal) => {
    const db = store()
    const job = db.job(domainId, jobId)
    requireState(confirmed === true && job.version === version, 'changed')
    await assigned(get(domainId), signal)
    const id = sessionKey(await contextChat(read, job))
    requireState(/^orca_session_id:[a-z0-9-]+$/i.test(id), 'binding')
    const key = 'wake:' + jobId + ':' + version
    db.atomic(() => {
      requireState(!db.flag(key) && db.job(domainId, jobId).version === version, 'conflict')
      db.setFlag(key, { status: 'unknown', at: Date.now() })
    })
    const message = `Consulte o registro Legion ${job.id}, versão ${version}, no domínio ${job.domainId}. Siga a skill subagentes. Este aviso não autoriza operações.`
    try {
      await read(['agent', 'send', id, message], signal)
      db.setFlag(key, { status: 'sent', at: Date.now() })
      return true
    } catch {
      throw new Error('unknown')
    }
  })
  return {
    dispose() {
      status?.dispose()
      database?.close()
    },
  }
}
