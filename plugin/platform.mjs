import { boundSideChat } from './bound-chat.mjs'
import { detectStack } from './project-stack.mjs'
import { registerDocuments } from './document-navigation.mjs'
import { registerSelection } from './selection.mjs'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { openDocuments, openPanel, openReview, readLocal, root, selectionInventory } from './orca.mjs'
import { backupState, home, Store, requireState, digest } from './store.mjs'
import { catalog, templates, newDomain, updateDomain, legacyPreview, validSettings } from './domains.mjs'
import { validHostLimit } from './capacity.mjs'
import { EFFORTS, containsCredential, contextualProfile, defaultProfiles, profileMcpNotice, validateProfiles } from './profiles.mjs'
import { applyBootstrap, bootstrap, previewBootstrap } from './bootstrap.mjs'
import { answerSpec, pendingReviews, createExecution, safeText, strategy, userAction, latest } from './executions.mjs'
import { jobSummary, reportFor, sanitize } from './observability.mjs'
import { counts, focusedTeam, registerStatus } from './status.mjs'
import { botTools, mcpAccess, mcpInventory } from './bot-tools.mjs'
import { computer, fitProfiles, modelLabel } from './environment.mjs'
import { launcherPath } from './launcher.mjs'
import { cardsCommand, chatCards } from './chat-cards.mjs'
import { agentLabel, isAgentId } from './agents.mjs'
import { setLocale, t } from './i18n.mjs'
import { identifySelections, discovery, changedBindings, eligible, sameBinding } from './mcp-catalog.mjs'
import { repositoryTargets } from './targets.mjs'
import { listHttpTools, policyCatalog, probeIntegration } from './mcp-broker.mjs'
import { chatKey, native, resolveWorkspace, settleRevision, settleStops, sideChat } from './runtime.mjs'
import { createRadar, orcaSupport } from './radar.mjs'
import { createFollower } from './follower.mjs'
import { readDiffs } from './diffs.mjs'
import { coverageOf, readProof } from './requirements.mjs'
import { readTaskProof, taskProgress, taskReports } from './plan-tasks.mjs'
import { planTasksOf } from './documents.mjs'
import { registerSources } from './source-panel.mjs'
import { createCheckRunner, loginEnvironment, readChecks, saveChecks, suggestChecks } from './checks.mjs'
import { graphSnapshot } from './code-index.mjs'
import { registerCodeIndex } from './code-index-panel.mjs'

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
const owner = (domain, revision) => {
  requireState(domain.revision === revision, 'conflict')
  return domain
}
const jobCommand = (job, operation = 'show') =>
  'node ' + quote(launcherPath()) + ' ' + job.domainId + ' ' + job.id + ' ' + operation
const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const receiptHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
const settledWake = new Set(['answered', 'fenced', 'refused', 'failed'])

// O chat grava por outro processo. A consulta usa o índice da sequência e só envia quando há novidade.
export function deliveryInvalidations(getStore, post, interval = 500) {
  let cursor = 0
  let latestJob
  let running = false
  let pending = false
  let disposed = false
  async function changed() {
    pending = true
    if (running || disposed) return
    running = true
    try {
      while (pending && !disposed) {
        pending = false
        const next = getStore().deliveryChanges(cursor)
        const legacy = latestJob !== undefined && latestJob !== next.latestJob && !next.domains.length
        if (legacy || next.domains.length) {
          await post('changed', {
            from: cursor,
            sequence: next.sequence,
            domains: legacy || next.domains.length > 64 ? null : next.domains,
          })
        }
        cursor = next.sequence
        latestJob = next.latestJob
      }
    } catch {
      // Keep the missed range until the next heartbeat can publish it.
    } finally {
      running = false
    }
  }
  const timer = setInterval(changed, interval)
  timer.unref?.()
  return {
    changed,
    dispose() {
      disposed = true
      clearInterval(timer)
    },
  }
}

async function contextChat(read, job, bot, signal) {
  const result = await read(['bot', 'chats', '--bot', job.botId], signal)
  return selectContextChat(result, job, bot)
}

function selectContextChat(result, job, bot) {
  requireState((result?.bot === bot.name || result?.bot === bot.id) &&
    Array.isArray(result.chats) && !result.truncated, 'binding')
  const bound = chatKey(job.chatId)
  requireState(!job.chatId || bound, 'binding')
  const chats = result.chats.filter(chat => {
    const id = chatKey(chat?.id)
    return id && !chat.closed && (!chat.hostId || chat.hostId === 'local') &&
      (bound ? id === bound : chat.home === true && (chat.homeOf ?? 'owner') === 'owner')
  })
  requireState(chats.length === 1, 'binding')
  return chats[0]
}

// Orca hides a chat it closed for being quiet, or whose tab an app restart dropped. The delivery
// still belongs to it, so a confirmed panel action reopens that exact chat in the background.
async function reachableChat(read, job, bot, signal) {
  const id = chatKey(job.chatId)
  if (id) {
    const listed = await read(['bot', 'chats', '--bot', job.botId], signal)
    if (Array.isArray(listed?.chats) && !listed.chats.some(chat => chatKey(chat?.id) === id && !chat.closed)) {
      const all = await read(['bot', 'chats', '--bot', job.botId, '--all'], signal)
      requireState(all?.chats?.filter(chat => chatKey(chat?.id) === id && (!chat.hostId || chat.hostId === 'local')).length === 1, 'binding')
      await read(['bot', 'chats', 'open', id, '--bot', job.botId], signal)
    }
  }
  return contextChat(read, job, bot, signal)
}

function wakeReceipt(result, chatId, requestId) {
  const receipt = result?.receipt
  const chat = receipt?.chat
  if (result?.status !== 'accepted' || receipt?.v !== 1 || receipt.kind !== 'chat' ||
    chatKey(receipt.orcaSessionId) !== chatId || !uuid(receipt.requestId) ||
    result.mutation?.requestId !== receipt.requestId || (requestId && requestId !== receipt.requestId) ||
    !['admitted_queued', 'admitted_submitted'].includes(receipt.delivery) || !chatKey(chat?.sessionId) ||
    !uuid(chat.epoch) || !Number.isSafeInteger(chat.fence) || chat.fence < 0 ||
    typeof chat.operationId !== 'string' || !/^[\w.-]{1,160}$/.test(chat.operationId) ||
    !receiptHash(chat.fingerprint) || !receiptHash(chat.commandFingerprint)) return null
  return {
    requestId: receipt.requestId,
    delivery: receipt.delivery,
    chat: {
      sessionId: chat.sessionId, epoch: chat.epoch, fence: chat.fence, operationId: chat.operationId,
      fingerprint: chat.fingerprint, commandFingerprint: chat.commandFingerprint,
    },
  }
}

function noticeText(job) {
  return `Reaviso do painel Legion. Consulte o registro ${job.id}, versão ${job.version}, no domínio ${job.domainId}. Siga a seção de reaviso da skill subagentes. Este aviso não autoriza operações.`
}

// Sent after a confirmed action that released work. The message only wakes the bot:
// what it may do is whatever the record says when it reads it.
function continueText(job) {
  return `Continuação solicitada pelo painel Legion. A pessoa responsável confirmou uma ação na entrega ${job.id}, versão ${job.version}, no domínio ${job.domainId}. Retome agora, sem stdin:\n\n${jobCommand(job, 'continue')}\n\nSiga a seção de continuação da skill subagentes. As autorizações são somente as gravadas no registro.`
}

function panelStartText(job) {
  return `Início solicitado pelo painel Legion. Abra a entrega ${job.id}, versão ${job.version}, no domínio ${job.domainId}. Execute agora neste Home Chat, sem stdin:\n\n${jobCommand(job, 'begin')}\n\nContinue a demanda registrada até responder, apresentar o plano ou chegar à próxima aprovação exigida. Reutilize a entrega existente e siga o fluxo da skill subagentes.`
}

function wakeHistory(history, chatId, message) {
  if (history?.kind !== 'chat' || history.source !== 'chat' || chatKey(history.orcaSessionId) !== chatId ||
      !Array.isArray(history.entries) || history.entries.length > 32) return 'unverified'
  if (history.limited !== false || history.entries.some(entry => entry?.shortened)) return 'limited'
  const matches = history.entries.reduce((indexes, entry, index) => {
    if (entry?.kind === 'message' && entry.role === 'user' && entry.text === message) indexes.push(index)
    return indexes
  }, [])
  if (matches.length > 1) return 'ambiguous'
  if (!matches.length) return 'missing'
  for (const entry of history.entries.slice(matches[0] + 1)) {
    if (entry?.kind === 'message' && entry.role === 'user') break
    if (entry?.kind === 'message' && entry.role === 'assistant' && typeof entry.text === 'string' && entry.text.trim())
      return 'reply'
  }
  return 'observed'
}

function storeWake(db, key, before, updates) {
  return db.atomic(() => {
    const current = db.flag(key)
    let next
    if (updates.requestId || updates.receipt) {
      // The sender can receive proof after a concurrent reader saw only the intent.
      const requestId = updates.requestId ?? updates.receipt.requestId
      if (current.requestId && current.requestId !== requestId) return current
      next = { ...current, requestId }
      if (updates.receipt) {
        next.receipt = updates.receipt
        if (['unknown', 'reconciled', 'unproven'].includes(current.status)) next.status = 'accepted'
      }
    } else {
      // An observation based on an older receipt cannot overwrite newer evidence.
      if (digest(current) !== digest(before)) return current
      next = { ...current, ...updates }
    }
    db.setFlag(key, next)
    return next
  })
}

async function observeWake(call, signal, address, message, row, save, replay) {
  if (settledWake.has(row.status)) return row
  async function wait(requestId) {
    const reply = await call(['agent', 'wait', requestId, '--timeout', '2'], signal).catch(() => null)
    if (reply?.requestId !== requestId || (reply.orcaSessionId && chatKey(reply.orcaSessionId) !== row.chatId))
      return null
    return reply
  }
  let waited = row.requestId ? await wait(row.requestId) : null
  if (waited?.status === 'fenced' || waited?.status === 'refused') return save(row, { status: waited.status })
  const history = await call(['agent', 'read', address, '--limit', '32'], signal).catch(() => null)
  const evidence = wakeHistory(history, row.chatId, message)
  if (replay && !row.receipt && row.requestId && waited?.status !== 'done' && waited?.status !== 'timed_out') {
    signal?.throwIfAborted()
    const result = await call(['agent', 'send', address, message, '--retry-request', row.requestId], signal)
      .catch(() => null)
    const receipt = wakeReceipt(result, row.chatId, row.requestId)
    if (receipt) {
      row = save(row, { receipt, status: 'accepted' })
      waited = await wait(row.requestId)
    }
  }
  if (settledWake.has(row.status)) return row
  if (waited?.status === 'fenced' || waited?.status === 'refused') return save(row, { status: waited.status })
  let status = row.receipt ? 'accepted' : 'unknown'
  const observed = evidence === 'reply' || evidence === 'observed'
  if (waited?.status === 'done' && chatKey(waited.orcaSessionId) === row.chatId) {
    if (['failure', 'cancellation'].includes(waited.outcome)) status = 'failed'
    else if (waited.outcome === 'success' && waited.turn === 'own' && evidence === 'reply') status = 'answered'
    else if (waited.outcome === 'success') status = 'unproven'
  } else if (waited?.status === 'timed_out' && chatKey(waited.orcaSessionId) === row.chatId) {
    status = 'timed_out'
  } else if (waited?.status === 'unproven') {
    status = observed ? 'reconciled' : 'unproven'
  } else if (status === 'unknown' && observed) status = 'reconciled'
  return save(row, { status, history: evidence })
}

const wakeKey = (jobId, version) => 'wake:' + jobId + ':' + version
const panelStartKey = (jobId, version) => 'panel-start:' + jobId + ':' + version
const canNotify = state => !['done', 'cancelled'].includes(state)
const canBegin = job => job.source === 'panel' && job.state === 'queued' &&
  !job.chatId && !job.start && !job.item && !job.runId

// Repeating a start is safe: begin always reuses the same item and Run. Still, wait
// for a send in flight and for a request that is visible in the chat or can be replayed.
function canResendStart(row) {
  if (settledWake.has(row.status)) return true
  if (['reconciled', 'unproven'].includes(row.status) && row.history === 'reply') return true
  if (['observed', 'reply', 'ambiguous'].includes(row.history)) return false
  if (row.requestId) return row.status === 'unproven'
  return row.finished === true || Date.now() - row.at > 15000
}

function wakeSummary(row) {
  return { status: row.status, requestId: row.requestId ?? null, history: row.history ?? null }
}

export function platform(orca, { handle, localBot, inventory, download, base, read = readLocal, folder, draftSelection, pulls, graph = {} }) {
  const agent = read === readLocal ? native : read
  let database
  const store = () => (database ??= new Store(folder))
  const disposeDocuments = registerDocuments(orca, handle, store, folder)
  const invalidations = typeof orca.panels.post === 'function' ?
    deliveryInvalidations(store, (name, frame) => orca.panels.post(name, frame)) : null
  function changed() {
    void invalidations?.changed()
    status?.changed()
  }
  // Radar: pedidos escritos em qualquer conversa do orquestrador chegam ao painel e à barra de status.
  const radar = createRadar({ store, read, post: (name, frame) => {
    if (typeof orca.panels.post === 'function') void Promise.resolve(orca.panels.post(name, frame)).catch(() => {})
    status?.changed()
  } })
  const supports = orcaSupport(read)
  const status =
    orca.commands && orca.events
      ? registerStatus(orca, store, read, JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8')).id, radar.reading)
      : null
  if (status) radar.start()
  handle('radar', ({ domainId }) => radar.snapshot(get(domainId).id))
  // Reconectar só relê o Orca. A leitura é compartilhada com o ciclo automático.
  handle('radarRefresh', async ({ domainId }) => {
    const domain = get(domainId)
    await radar.refresh(domain)
    return { entries: radar.snapshot(domainId), health: radar.health(domainId) }
  })
  handle('radarDismiss', ({ domainId, chatId, expectedAt }) => {
    radar.dismiss(get(domainId).id, chatKey(chatId), expectedAt)
    return { ok: true }
  })
  const get = id => store().domain(id)
  // A parada pedida no painel é conferida aqui, sem esperar o orquestrador: um especialista que já saiu
  // não tem quem confirme. Tenta na hora e repete de cinco em cinco segundos enquanto houver etapa parando.
  const stopping = new Map()
  function watchStops(domainId, jobId, attempts = 24) {
    const key = domainId + ':' + jobId
    if (stopping.has(key)) return
    const run = async () => {
      let pending = false
      try {
        const before = store().job(domainId, jobId).version
        const after = await settleStops(store(), domainId, jobId, { call: agent })
        pending = after.nodes.some(step => step.state === 'stopping' && !step.auto)
        if (after.version !== before) changed()
      } catch {
        // O Orca pode estar fora do ar: a próxima leitura da entrega tenta de novo.
      }
      if (pending && --attempts > 0) stopping.set(key, setTimeout(run, 5000))
      else stopping.delete(key)
    }
    stopping.set(key, setTimeout(run, 0))
  }
  const stuck = job => !['done', 'cancelled'].includes(job.state) && job.nodes.some(step => step.state === 'stopping' && !step.auto)
  // Idioma do Orca: o painel informa ao abrir. Fica guardado para o worker já
  // começar no idioma certo e para os cartões do chat (outro processo).
  try {
    const saved = store().flag('locale', null)
    if (typeof saved === 'string') void setLocale(saved)
  } catch {}
  handle('locale', async ({ tag }) => {
    requireState(typeof tag === 'string' && tag.length <= 64)
    const id = await setLocale(tag)
    if (store().flag('locale', null) !== id) store().setFlag('locale', id)
    return { locale: id }
  })
  const assigned = async (domain, signal) => {
    const bot = await localBot(domain.botId, signal)
    requireState(bot.name === domain.botName, 'binding')
    return bot
  }
  const save = async (domain, requestId, submitted) => {
    const result = store().saveDomain(domain, requestId, submitted)
    changed()
    return result
  }
  const discover = discovery(read, policyCatalog)
  const codeIndex = registerCodeIndex({ handle, host: orca.host, store, read, changed, environment: loginEnvironment, ...graph,
    post: typeof orca.panels.post === 'function' ? (name, frame) => void Promise.resolve(orca.panels.post(name, frame)).catch(() => {}) : null })
  handle('refreshMcp', (_, signal) => discover(true, signal))
  const machine = computer(read)
  registerSelection({ handle, host: orca.host, api: orca.api, read, store, save, draftSelection, machine, discover })
  handle('overview', async (_, signal) => {
    const db = store()
    const all = db.list().map(d => db.domain(d.id))
    const focus = await focusedTeam(orca.host, all, signal)
    const navigation = db.flag('navigation', null)
    const usage = db.sessionUsage()
    return {
      domains: all.map(d => ({
        id: d.id,
        name: d.name,
        revision: d.revision,
        workspace: d.workspace,
        botId: d.botId,
        botName: d.botName || '',
        repos: d.repos.slice(0, 12),
        counts: counts(db, d.id),
        // Configurada, mas ainda sem Começar: o painel volta à conclusão do setup.
        start: awaitingStart(db, d),
        sessionsInUse: usage.byTeam.get(d.id) ?? 0,
      })),
      active: focus.domain?.id ?? null,
      // Chat de bot em foco: o painel mostra o fluxo da equipe dele ou avisa que falta uma.
      bot: focus.bot,
      hostLimit: db.hostLimit(),
      hostSessionsInUse: usage.used,
      navigation: navigation && navigation.at > Date.now() - 30000 ? navigation : null,
      // Boas-vindas: só antes da primeira equipe e uma vez por banco do Legion.
      welcome: !all.length && !db.flag('welcomeSeen', false),
      graphNew: codeIndex.fresh(),
    }
  })
  // A conclusão do setup espera por Começar, mesmo que o painel ou o Orca fechem antes.
  // Uma entrega aberta pelo chat também conta como início.
  const startKey = id => 'setup-ready:' + id
  const awaitingStart = (db, { id, botId }) => {
    const ready = botId ? db.flag(startKey(id), null) : null
    return ready && !db.db.prepare('SELECT 1 FROM jobs WHERE domain=? LIMIT 1').get(id) ? ready : null
  }
  handle('setupReady', ({ domainId, existing }) => {
    requireState(store().domain(domainId).botId, 'binding')
    store().setFlag(startKey(domainId), { existing: existing === true })
    return { ok: true }
  })
  handle('setupStarted', ({ domainId }) => {
    if (store().flag(startKey(store().domain(domainId).id), null)) store().setFlag(startKey(domainId), null)
    return { ok: true }
  })
  handle('welcomeSeen', () => {
    store().setFlag('welcomeSeen', true)
    return { ok: true }
  })
  handle('domain', ({ domainId, revision }) => store().domain(domainId, revision))
  handle('createDomain', async (input, signal) => {
    requireState(!Object.hasOwn(input, 'targets') && !Object.hasOwn(input, 'projectGroupId'), 'setup')
    const bot = input.botId ? await localBot(input.botId, signal) : null
    const domain = await newDomain(input, bot)
    return save(domain, input.requestId)
  })
  handle('saveDomain', async ({ domainId, revision, patch, botId, requestId }, signal) => {
    requireState(!Object.hasOwn(patch, 'targets') && !Object.hasOwn(patch, 'projectGroupId'), 'setup')
    const domain = store().domain(domainId, revision)
    const bot = botId ? await localBot(botId, signal) : null
    const next = updateDomain(domain, patch, bot)
    const targets = repositoryTargets(next)
    for (const profile of [...next.profiles, ...next.draftProfiles]) {
      for (const scope of profile.projectSkills ?? []) {
        // Retain inactive historic scopes when projects are detached. Never
        // transfer their selections to a new project with the same alias.
        if (targets.some(target => target.key === scope.targetKey)) continue
        const previous = [...domain.profiles, ...domain.draftProfiles].filter(item => item.id === profile.id)
        requireState(previous.some(item => item.projectSkills?.some(old => old.targetKey === scope.targetKey &&
          scope.skills.every(name => old.skills.includes(name)))), 'binding')
      }
      for (const binding of profile.mcpBindings ?? []) {
        for (const scope of binding.access ?? []) {
          if (!scope.targetKey) {
            const target = targets.find(row => row.alias === scope.repo)
            requireState(target, 'binding')
            scope.targetKey = target.key
          }
        }
      }
    }
    if (!store().receipt({ requestId, type: 'domain', value: next })) {
      const changes = changedBindings(domain, next)
      if (changes.length) {
        const { integrations } = await discover(true, signal)
        let ownTools
        for (const { profile, binding, added, name } of changes) {
          if (!binding) {
            if (integrations.some(row => row.source === 'orca' && row.status === 'unverified' && row.name === name)) continue
            requireState(domain.botId && !integrations.some(row => row.name === name && row.id), 'profile')
            ownTools ??= mcpInventory(await botTools(await assigned(domain, signal), read, signal))
            requireState(ownTools.some(row => row.name === name), 'profile')
            continue
          }
          const matches = integrations.filter(row => sameBinding(binding, row))
          requireState(matches.length === 1 && eligible(matches[0], profile), 'changed')
          for (const scope of added) {
            requireState(targets.some(t => t.key === scope.targetKey && t.alias === scope.repo), 'binding')
            const { tools } = await httpInventory(next, binding, profile, scope.repo, signal)
            requireState(scope.tools.every(name => tools.some(tool => tool.name === name)), 'permission')
          }
        }
      }
    }
    return save(next, requestId)
  })
  // Excluir a equipe pede o nome digitado, como confirmação. O bot fica livre
  // para outra equipe; os arquivos instalados nele continuam até a próxima ativação.
  handle('deleteDomain', ({ domainId, revision, name, requestId }) => {
    const domain = owner(get(domainId), revision)
    requireState(typeof name === 'string' && name.trim().toLocaleLowerCase() === domain.name.toLocaleLowerCase(), 'confirmation')
    const result = store().deleteDomain({ id: domain.id, revision, requestId })
    sources.forget(domain.id)
    void codeIndex.indexer.tick()
    changed()
    return result
  })
  handle('saveContextualProfile', async ({ domainId, revision, profileId, values, requestId }, signal) => {
    const current = store().domain(domainId, revision)
    const profile = current.profiles.find(item => item.id === profileId)
    // Em uma equipe já em uso, ativar ou desativar um perfil passa por Perfis e acessos.
    requireState(profile && !Object.hasOwn(values ?? {}, 'enabled'), 'profile')
    const profiles = current.profiles.map(item => item === profile ? contextualProfile(item, values) : item)
    // Replaying a committed edit must not depend on today's host inventory.
    const submitted = updateDomain(current, { profiles })
    if (store().receipt({ requestId, type: 'domain', value: submitted })) return save(submitted, requestId)
    const next = await identifySelections(current, structuredClone(submitted), discover, signal)
    return save(updateDomain(next, {}), requestId, submitted)
  })
  handle('history', ({ domainId, before }) => store().history(domainId, before))
  handle('restoreDomain', ({ domainId, revision, selected, hash, requestId }) => {
    const current = store().domain(domainId, revision)
    const old = store().domain(domainId, selected)
    requireState(digest(old) === hash && selected < revision, 'changed')
    requireState(validSettings(old.settings), 'setup')
    return save({ ...old, botId: current.botId, botName: current.botName, revision }, requestId)
  })
  handle('hostLimit', ({ value, requestId }) => {
    requireState(validHostLimit(value), 'setup')
    const update = () => {
      store().setFlag('hostLimit', value)
      return value
    }
    return requestId === undefined ? update() : store().once({ type: 'hostLimit', requestId, value }, update)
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
      discover(!domainId, signal),
    ])
    const suggested = defaultProfiles(roles)
    const found = await machine(suggested, signal, { fresh: true, inventory: mcp })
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
    const command = domain.botId && /^[a-f0-9-]{36}$/i.test(domain.botId)
      ? 'orca bot tools add ' +
        quote(cardsCommand(domain.botId)) +
        ' --name legion --bot ' +
        quote(domain.botId) +
        ' --json'
      : ''
    return {
      roles,
      skillTargets: repositoryTargets(domain).map(({ alias, key }) => ({ alias, key })),
      defaults: fitProfiles(suggested, found).profiles.map(({ soul, ...profile }) => profile),
      skills,
      models,
      // Nomes dos modelos no Orca, para a equipe mostrar "Opus 5.6" em vez do identificador.
      labels: Object.fromEntries([...suggested, ...domain.profiles].filter(({ modelo }) => modelo)
        .map(profile => [profile.agente + ' ' + profile.modelo, modelLabel(profile, found)])
        .concat(Object.entries(found.models).flatMap(([agent, rows]) => rows.slice(0, 64)
          .filter(row => typeof row.label === 'string' && row.label && !containsCredential(row.label))
          .map(row => [agent + ' ' + row.id, row.label.slice(0, 80)])))),
      versions,
      command,
      ...mcp,
      integrationsFailed: !['ready', 'partial'].includes(mcp.discoveryStatus),
      agents: (found.agents ?? []).slice(0, 64),
    }
  })
  // MCPs que chegam pelo bot ou pelo agente dele. O Orca testa cada servidor, então demora.
  handle('botIntegrations', async ({ domainId, botId }, signal) => {
    const bot = domainId ? await assigned(get(domainId), signal) : await localBot(botId, signal)
    const [tools, found] = await Promise.all([botTools(bot, read, signal), machine([], signal)])
    return mcpInventory(tools, found.servers ?? [])
  })
  handle('providerModels', async ({ agent }, signal) => {
    requireState(isAgentId(agent), 'profile')
    const { agents } = await read(['agent', 'installed'], signal)
    requireState(
      agents.some(row => row.id === agent),
      'profile'
    )
    const result = await read(['agent', 'models', '--agent', agent], signal)
    // Rótulo, descrição, padrão e esforços alimentam o seletor de modelo do painel.
    const text = (value, max) => typeof value === 'string' && !containsCredential(value) ? value.slice(0, max) : ''
    return result.models
      .filter(row => typeof row?.id === 'string' && /^[\w.:/-]{1,100}$/.test(row.id))
      .slice(0, 64)
      .map(row => ({
        id: row.id,
        label: text(row.label, 80),
        description: text(row.description, 160),
        isDefault: row.isDefault === true,
        // Apelidos, como `opus`, apontam para o modelo que o Orca usa hoje.
        resolved: /^[\w.:/-]{1,100}$/.test(row.resolvedModel ?? '') ? row.resolvedModel : '',
        efforts: (Array.isArray(row.efforts) ? row.efforts : [])
          .map(item => item?.value).filter(value => EFFORTS.includes(value)),
        defaultEffort: EFFORTS.includes(row.defaultEffort) ? row.defaultEffort : '',
      }))
  })
  handle('skillRead', async ({ domainId, name }) => ({
    content: await (await import('./domains.mjs')).skillRead(name, get(domainId)),
  }))
  const diagnosticPath = (domain, alias, workspace, write, signal) =>
    resolveWorkspace(domain, alias, workspace, write, {
      signal, load: async signal => (await selectionInventory(orca.host, signal, read)).projects,
    })
  const sources = registerSources({ handle, store, folder, diagnosticPath, changed })
  handle('projectStack', async ({ domainId, revision, repo }, signal) => {
    const domain = owner(get(domainId), revision)
    requireState(domain.repos.includes(repo), 'binding')
    const workspace = await diagnosticPath(domain, repo, undefined, false, signal)
    const result = await detectStack(workspace, signal)
    signal.throwIfAborted()
    owner(get(domainId), revision)
    return result
  })
  async function httpInventory(domain, binding, profile, repo, signal) {
    requireState(domain.repos.includes(repo), 'binding')
    const workspace = await diagnosticPath(domain, repo, undefined, false, signal)
    return listHttpTools(binding, profile, workspace, { signal, read })
  }
  handle('listHttpTools', async ({ domainId, revision, binding, profileId, agent, repo }, signal) => {
    const domain = owner(get(domainId), revision)
    const result = await httpInventory(domain, binding, { id: profileId, agente: agent }, repo, signal)
    owner(get(domainId), revision)
    return result
  })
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
        issues.push(t('A configuração do bot difere da referência.'))
      if (unavailable.length) issues.push(t('Confira as skills adicionais no bot.'))
      const warnings = []
      if (profile.mcp.length) {
        const tools = await botTools(bot, read, signal).catch(() => null)
        signal?.throwIfAborted()
        const missing = tools && profile.mcp.filter(name => mcpAccess(name, tools).status !== 'available')
        if (!tools) warnings.push(profileMcpNotice(profile))
        else if (missing.length) warnings.push(t('MCPs sem acesso confirmado no bot: {names}. Teste cada um em Integrações.', { names: missing.join(', ') }))
      }
      return {
        ready: false,
        issues,
        warnings,
        message: t('Cadastro local localizado. Verifique login, modelo e acesso no chat do Legion.'),
      }
    }
    const { diagnoseProfile } = await import('./providers.mjs')
    const name = repo || d.repos[0]
    requireState(d.repos.includes(name), 'binding')
    const target = workspace
      ? await diagnosticPath(d, name, workspace, profile.permissions.write, signal)
      : d.targets ? await diagnosticPath(d, name, undefined, false, signal) : join(d.workspace, name)
    const result = await diagnoseProfile(profile, { workspace: target, read, target: repositoryTargets(d).find(t => t.alias === name), signal, skillOverrides: d.skillOverrides })
    if (!workspace && profile.permissions.write && d.settings.strategy === 'isolated') {
      result.ready = false
      result.issues.push(t('Confira a worktree isolada da entrega em Equipe → Diagnóstico.'))
    }
    const { agents } = await machine([profile], signal)
    if (agents && !agents.includes(profile.agente)) {
      result.issues.push(t('O Orca não encontrou o {agent} neste computador.', { agent: agentLabel(profile.agente) }))
      result.ready = false
    }
    // O worker nativo usa o agente do Orca: o modelo e o esforço precisam existir nele.
    const offered = await read(['agent', 'models', '--agent', profile.agente], signal).catch(() => null)
    const catalog = (Array.isArray(offered) ? offered.find(row => row.agent === profile.agente) : offered)?.models
    if (Array.isArray(catalog)) {
      const model = catalog.find(row => row.id === profile.modelo || row.resolvedModel === profile.modelo)
      const efforts = model?.efforts?.map(row => row.value) ?? []
      if (!profile.modelo) { /* o Orca inicia o agente com o modelo configurado nele */ }
      else if (!model) result.issues.push(t('O Orca não oferece o modelo {model} para este agente.', { model: profile.modelo }))
      else if (efforts.length && !efforts.includes(profile.esforco)) {
        result.issues.push(t('O modelo {model} não aceita o esforço {effort} no Orca.', { model: profile.modelo, effort: profile.esforco }))
      }
      result.ready = result.issues.length === 0
    }
    return {
      ...result,
      message: result.ready
        ? t('Perfil pronto. O especialista usa a conta do Orca para este agente.')
        : result.issues.join(' '),
    }
  })
  // Diagnóstico completo da equipe. Cada fonte é lida por conta própria: a que falha aparece como não conferida.
  handle('doctor', async ({ domainId, revision }, signal) => {
    const d = owner(get(domainId), revision)
    const { diagnose } = await import('./doctor.mjs')
    const { checksEnvFindings, codeIndexFindings, environmentFindings, inheritedMcpFindings, portFindings, usageFindings } = await import('./doctor-host.mjs')
    const targets = repositoryTargets(d)
    return diagnose(d, {
      signal, store: store(),
      machine: () => machine(d.profiles.filter(profile => profile.enabled), signal, { fresh: true }),
      repositories: async () => {
        const { repositoryFacts } = await import('./branches.mjs')
        return Promise.all(targets.map(target => repositoryFacts(target, { call: agent, signal })))
      },
      profiles: async () => {
        const { diagnoseProfile } = await import('./providers.mjs')
        const primary = targets.find(target => target.primary) ?? targets[0]
        const rows = []
        // O orquestrador é o bot da equipe e tem verificação própria. Aqui entram os especialistas, no projeto principal.
        for (const profile of d.profiles.filter(item => item.enabled && item.id !== 'orchestrator')) {
          const diagnosis = await diagnoseProfile(profile, { workspace: primary.root, read, target: primary, signal, skillOverrides: d.skillOverrides })
          rows.push({ profile, repo: primary.alias, diagnosis })
        }
        return rows
      },
      extra: {
        environment: async () => [...await environmentFindings(), ...codeIndexFindings(d, { snapshot: graphSnapshot(store(), d), installed: await codeIndex.indexer.tool().installed() })], consumption: () => usageFindings(d),
        security: async () => [
          ...checksEnvFindings(d, { configured: Object.values(readChecks(store(), d.id) ?? {}).some(list => list?.length) }),
          ...await inheritedMcpFindings(d, targets.map(target => target.root)),
        ],
        ports: async () => {
          const { readPorts } = await import('./ports.mjs')
          const deliveries = store().jobs(d.id).map(job => ({ title: job.request.title,
            workspaces: Object.fromEntries(Object.entries(job.branchBindings ?? {}).map(([repo, row]) => [repo, row.workspace])) }))
          return deliveries.length ? portFindings(d, { reading: await readPorts(agent, signal), deliveries }) : []
        },
      },
    })
  })
  handle('doctorRepair', async ({ domainId, revision, repair: kind }) => {
    const d = owner(get(domainId), revision)
    const { repair } = await import('./doctor.mjs')
    const db = store()
    // Uma cópia conferida do banco antes de apagar qualquer coisa.
    const backup = db.folder ? backupState(db.folder)(db.db) : null
    const result = repair(db, d, kind)
    db.audit(d.id, 'repair:' + kind, { repaired: result.repaired })
    return { ...result, backup }
  })
  // A trilha é só de leitura para o painel: os últimos registros e a conferência da cadeia inteira.
  handle('audit', async ({ domainId, revision, jobId }) => {
    const d = owner(get(domainId), revision)
    const db = store()
    return { entries: db.auditTrail(d.id, { limit: 100, job: typeof jobId === 'string' ? jobId : null }), check: db.auditCheck() }
  })
  // Indicadores das entregas criadas no período. Só leitura: nada aqui muda a equipe ou as entregas.
  handle('insights', async ({ domainId, days }) => {
    const d = get(domainId)
    const { insights } = await import('./insights.mjs')
    const span = [7, 30, 90].includes(days) ? days : 30, now = Date.now(), since = now - span * 24 * 60 * 60 * 1000
    return { days: span, ...insights(store().jobsSince(d.id, since), { since, now }) }
  })
  handle('probeMcp', async ({ domainId, revision, profileId, name, repo }, signal) => {
    const d = owner(get(domainId), revision)
    const profile = d.profiles.find(p => p.id === profileId)
    requireState(profile?.mcp.includes(name), 'profile')
    if (profileId === 'orchestrator') return mcpAccess(name, await botTools(await assigned(d, signal), read, signal))
    const target = repositoryTargets(d).find(t => t.alias === (repo ?? d.repos[0]))
    requireState(target, 'binding')
    const path = await diagnosticPath(d, target.alias, undefined, false, signal)
    return probeIntegration(profile, name, path, signal, { target, read })
  })
  for (const method of ['previewLegacy', 'importLegacy'])
    handle(method, async (input, signal) => {
      const domain = store().domain(input.domainId, input.revision)
      const { bots } = await inventory(signal)
      const preview = await legacyPreview(domain, input.selection, bots, base)
      const hash = digest(preview)
      // O hash cobre os nomes; o aviso é montado no idioma do painel só na resposta.
      if (method === 'previewLegacy') return { hash, changes: preview.changes,
        warnings: preview.missingModels.map(name => t('{name} · confirmar o modelo no Orca', { name })) }
      requireState(input.hash === hash, 'changed')
      return save(preview.domain, input.requestId)
    })
  // Cartões do Legion no chat do orquestrador. Ler é livre; cadastrar é uma ação da pessoa na aba Ativação.
  const cards = chatCards(read)
  handle('chatCards', async ({ domainId }, signal) => {
    const domain = get(domainId)
    return { state: await cards.state((await assigned(domain, signal)).id, signal) }
  })
  handle('connectChatCards', async ({ domainId, revision }, signal) => {
    const domain = owner(get(domainId), revision)
    const state = await cards.connect((await assigned(domain, signal)).id, signal)
    store().audit(domain.id, 'chat-cards:connect', { state })
    return { state }
  })
  handle('bootstrapPreview', async ({ domainId, revision }, signal) => {
    const domain = owner(get(domainId), revision)
    return previewBootstrap(domain, await assigned(domain, signal), signal)
  })
  handle('activateDomain', async ({ domainId, revision, hash, replacements = [], rebind = false }, signal) => {
    const domain = owner(get(domainId), revision)
    const bot = await assigned(domain, signal)
    const receipt = await applyBootstrap(domain, bot, hash, join(folder ?? home, 'state.sqlite'), read, signal,
      { replacements, rebind })
    owner(get(domainId), revision)
    // Ativar o orquestrador liga também os cartões do Legion no chat dele: é a mesma decisão da pessoa.
    // A ativação já valeu. Se o Orca recusar o cadastro, a aba Ativação mostra o estado e o botão.
    const linked = await cards.connect(bot.id, signal).catch(() => null)
    if (linked) store().audit(domain.id, 'chat-cards:connect', { state: linked, source: 'activation' })
    return { ...receipt, chatCards: linked }
  })
  // Opens a conversation for a new request. A chat the person already opened from the panel comes
  // back; an untouched one is reused, so repeated clicks leave no empty tabs behind. Otherwise Orca
  // starts a chat in the bot's own folder workspace, where the intake accepts requests typed by the person.
  // Without that workspace, the owner Home of the bound bot is the way in.
  handle('openLeadChat', async ({ domainId, chatId: asked, jobId }, signal) => {
    const domain = get(domainId)
    // O painel não recebe o endereço da conversa de uma entrega: ele pede pela entrega.
    const chatId = chatKey(jobId ? store().job(domainId, jobId).chatId : asked)
    requireState(!(asked || jobId) || chatId, 'binding')
    requireState(domain.botId, 'binding')
    const bot = await assigned(domain, signal)
    // Uma única listagem validada determina o Home e quais abas estão vazias.
    const listing = await read(['bot', 'chats', '--bot', bot.id], signal)
    const home = selectContextChat(listing, { botId: bot.id }, bot)
    const { chats } = listing
    const open = chats.filter(chat => chatKey(chat?.id) && !chat.closed && (!chat.hostId || chat.hostId === 'local'))
    // Conversas novas que ficaram vazias saem do caminho. Num Orca sem o comando, o painel avisa da versão.
    const tidy = async id => {
      if (!chatId) radar.track(domain, id, open.find(chat => chatKey(chat.id) === id) ?? null)
      const empty = open.filter(chat => chatKey(chat.id) !== id && sideChat(chat) && chat.lastAsked === null && chat.lastSaid === null)
      if (!empty.length) return { chatId: id }
      const { supported, version, needed } = await supports('closeChats', signal)
      if (supported) await read(['bot', 'chats', 'close', ...empty.map(chat => chatKey(chat.id)), '--bot', bot.id], signal).catch(() => {})
      return { chatId: id, ...(!supported && version && { update: { needed, current: version } }) }
    }
    const show = async id => {
      await read(['bot', 'chats', 'open', id, '--bot', bot.id, '--focus'], signal)
      return tidy(id)
    }
    const known = open.find(chat => chatId && chatKey(chat.id) === chatId) ??
      open.find(chat => sideChat(chat) && chat.lastAsked === null && chat.lastSaid === null)
    if (chatId && chatKey(known?.id) !== chatId) {
      // O Orca fecha conversas quietas. A pedida volta com o histórico, em vez de abrir outra.
      const all = await read(['bot', 'chats', '--bot', bot.id, '--all'], signal)
      requireState(!all.truncated && (all.bot === bot.name || all.bot === bot.id) &&
        all.chats?.some(chat => chatKey(chat?.id) === chatId && (!chat.hostId || chat.hostId === 'local')), 'binding')
      return show(chatId)
    }
    if (known) return show(chatKey(known.id))
    const homeId = chatKey(home.id)
    const place = await read(['agent', 'show', 'orca_session_id:' + homeId], signal)
      .then(session => session?.places?.find(row => row?.hostId === 'local' && /^folder:[\w-]+$/.test(row.worktreeId)), () => null)
    signal?.throwIfAborted()
    if (!place) return show(homeId)
    const launched = await read(['agent', 'launch', '--agent', bot.agent, '--worktree', place.worktreeId, '--surface', 'chat',
      ...(typeof bot.model === 'string' && bot.model ? ['--model', bot.model] : []), '--focus'], signal, { timeout: 30000 })
      .catch(error => {
        // Orca recusou a conversa nova. Uma resposta perdida não vira segunda tentativa: o próximo clique a encontra vazia.
        if (error.message !== 'unavailable') throw error
        return null
      })
    const created = launched?.outcome?.kind === 'structured' && chatKey(launched.outcome.sessionId)
    return created ? tidy(created) : show(homeId)
  })
  handle('prepareBootstrap', async ({ domainId, revision }, signal) => {
    const domain = owner(get(domainId), revision)
    return download(await bootstrap(domain, await assigned(domain, signal), signal))
  })

  handle('plan', ({ domainId, revision, demand }) =>
    strategy(owner(get(domainId), revision), demand, store().hostLimit()))
  handle('start', async ({ domainId, revision, demand, requestId, intent }, signal) => {
    requireState(intent === undefined || intent === 'begin', 'context')
    const domain = owner(get(domainId), revision)
    await assigned(domain, signal)
    const db = store()
    const result = createExecution(db, {
      domainId,
      domainRevision: revision,
      demand,
      requestId,
      source: 'panel',
      ...(intent === 'begin' ? { intent } : {}),
    }, { versionedPlanning: true, managedDelivery: true })
    changed()
    if (intent !== 'begin') return result
    const prior = db.flag(panelStartKey(result.id, result.version))
    if (prior) return { ...result, notice: prior.status }
    const notice = await notifyLead({
      domainId, jobId: result.id, version: result.version, confirmed: true,
    }, signal, true, true).catch(() => ({ status: 'unknown' }))
    return { ...result, notice: notice.status }
  })
  async function ownerContext(db, domain, job, signal) {
    const domainId = domain.id
    const pinned = db.domain(domainId, job.domainRevision)
    const bot = await assigned(domain, signal)
    requireState(bot.id === job.botId && pinned.botId === job.botId && pinned.botName === bot.name, 'binding')
    const chat = await reachableChat(read, job, bot, signal)
    const chatId = chatKey(chat.id)
    // Jobs from older releases stay with the chat they were bound to, which could be outside the Home.
    requireState(boundSideChat(job, chat) || (job.chatId && !job.versionedPlanning) || (chat.home === true && (chat.homeOf ?? 'owner') === 'owner'), 'binding')
    const address = 'orca_session_id:' + chatId
    const [session, itemResult, runResult] = await Promise.all([
      agent(['agent', 'show', address], signal),
      job.item ? read(['bot', 'item', 'show', String(job.item.number)], signal) : null,
      job.runId ? read(['orchestration', 'run-show', '--id', job.runId, '--full'], signal) : null,
    ])
    requireState(session?.kind === 'chat' && chatKey(session.orcaSessionId) === chatId &&
      Array.isArray(session.places) && session.places.length === 1 && session.places[0]?.hostId === 'local' &&
      session.places[0].kind === 'chat' && chatKey(session.places[0].orcaSessionId) === chatId, 'binding')
    if (job.item) {
      const item = itemResult?.item
      requireState(item?.number === job.item.number && item.uid === job.item.uid && item.owner?.botId === bot.id &&
        chatKey(item.chat?.id) === chatId && !item.chat.gone &&
        ['planned', 'in_progress', 'waiting', 'needs_you'].includes(item.status), 'binding')
    }
    if (job.runId) {
      const run = runResult?.run
      requireState(job.item && run?.id === job.runId && !run.legacy &&
        run.objective === `Legion ${job.id} · ${job.request.title}` &&
        (run.coordinator_handle === null || chatKey(run.coordinator_handle) === chatId), 'binding')
    }
    signal?.throwIfAborted()
    // Com uma pergunta aberta na conversa, o aviso fica na fila até a pessoa responder a ela.
    return {bot, chatId, address, asking: session.places[0].state === 'waiting'}
  }
  handle('approvalReviews', ({domainId, jobId, version}) => {
    const job = store().job(domainId,jobId)
    requireState(job.version === version, 'changed')
    const rows = pendingReviews(store(),job)
    return { count:rows.length, open:rows.filter(row => !row.resolved).length, snapshot:digest(rows) }
  })
  handle('action', async (input, signal) => {
    requireState(!input.source || input.source === 'panel', 'permission')
    const action = { ...input, source: 'panel' }
    // Stop and cancel still need their existing signal reconciliation on replay.
    const receipt = ['stop', 'cancel'].includes(input.type) ? undefined : store().receipt(action)
    if (receipt !== undefined) {
      // A replay reads the saved outcome even if the Home has since disappeared.
      if (input.confirmed !== true || !canNotify(receipt.state) || !get(input.domainId).botId) return receipt
      const wake = store().flag(wakeKey(receipt.id, receipt.version))
      return { ...receipt, notice: wake?.status ?? 'unknown' }
    }
    const d = get(input.domainId)
    if (input.type === 'approve') {
      const job = store().job(d.id,input.jobId)
      requireState(job.item?.uid && job.runId && job.chatId, 'binding')
      await ownerContext(store(), d, job, signal)
    } else if (!['pause', 'cancel', 'stop'].includes(input.type)) await assigned(d, signal)
    let result = userAction(store(), action)
    // Uma nova tentativa pode liberar a medição da revisão, que não espera o orquestrador.
    const settled = await settleRevision(store(), d.id, result.id).catch(() => null)
    if (settled && settled.version !== result.version) result = { ...result, version: settled.version, state: settled.state }
    changed()
    if (['cancel', 'stop'].includes(input.type)) watchStops(d.id, result.id)
    // A cancelled delivery that already lives in a chat still has an open item to settle there.
    const cancelled = result.state === 'cancelled' && Boolean(store().job(d.id, result.id).item)
    // Com as branches preparadas em seguida, um aviso só basta: ele sai quando o trabalho estiver liberado.
    if (input.hold === true || input.confirmed !== true || !(canNotify(result.state) || cancelled) || !d.botId) return result
    // The action is already committed. A transport failure must never turn it into a failed action.
    const notice = await notifyLead({
      domainId: d.id, jobId: result.id, version: result.version, confirmed: true,
    }, signal, true, false, !['pause', 'stop', 'cancel'].includes(input.type)).catch(() => ({ status: 'unknown' }))
    return { ...result, notice: notice.status }
  })
  handle('deliveries', ({ domainId, closed, before, since, result, watch, follow }) => {
    const db = store()
    const rows = db.jobs(domainId, {
      closed: !!closed, before,
      since: closed && Number.isSafeInteger(since) && since > 0 ? since : null,
      state: closed && ['done', 'cancelled'].includes(result) ? result : null,
    })
    const summary = job => ({ ...jobSummary(job), hasChat: Boolean(chatKey(job.chatId)) })
    // O mesmo vale para a lista: quem ficou em "Cancelando" termina de cancelar.
    if (!closed) for (const job of rows.slice(0, 50)) if (stuck(job)) watchStops(domainId, job.id, 3)
    const items = rows.slice(0, 50).map(summary)
    const last = items.at(-1)
    const lastDay = Date.now() - 86400000
    const done = db.db
      .prepare("SELECT count(*) AS n FROM jobs WHERE domain=? AND state='done' AND updated>=?")
      .get(domainId, lastDay).n
    const usage = db.sessionUsage()
    const latest = db.flag('latest-intake:' + domainId)
    const chat = watch && chatKey(follow?.chatId)
    let incoming = latest
    if (chat && latest && Number.isSafeInteger(follow.after) && latest.at > follow.after) {
      // Uma segunda conversa pode ter registrado outra entrega antes desta leitura.
      // Só procure no intervalo novo, inclusive as consultas que já saíram da fila.
      const candidates = db.db.prepare(`SELECT id, json_extract(body,'$.createdAt') AS at, json_extract(body,'$.chatId') AS chat
        FROM jobs WHERE domain=? AND updated>=? AND json_extract(body,'$.createdAt')>?
        AND json_extract(body,'$.source')='chat' AND json_extract(body,'$.intake') IS NOT NULL
        ORDER BY at DESC, id`).all(domainId, follow.after, follow.after)
      const match = candidates.find(row => chatKey(row.chat) === chat)
      incoming = match ? { id: match.id, at: match.at } : null
    }
    return {
      items,
      // As concluídas de hoje fecham a lista de Agora.
      ...(closed ? {} : { recent: db.jobs(domainId, { closed: true, before: null, state: 'done', since: new Date().setHours(0, 0, 0, 0) }).slice(0, 5).map(summary) }),
      done,
      latestIntake: incoming,
      ...(watch && { radar: {
        entries: radar.snapshot(domainId), health: radar.health(domainId),
        through: latest?.at, tracked: Boolean(chat && radar.tracked(domainId, chat)),
      } }),
      totals: counts(db, domainId),
      // Vagas do computador: todas as equipes dividem o mesmo limite.
      sessions: {
        limit: db.hostLimit(),
        used: usage.used,
        team: usage.byTeam.get(domainId) ?? 0,
        teamLimit: db.domain(domainId).settings.parallel,
      },
      next: rows.length > 50 ? { at: last.updatedAt, id: last.id } : null,
    }
  })
  handle('branchOptions', async ({domainId,jobId,version},signal) => {
    const job = store().job(domainId,jobId)
    // Antes da aprovação do plano, as opções entram no mesmo diálogo.
    requireState(job.version === version && (job.gate === 'branches' || (job.managedDelivery && !job.approval && job.state === 'decision')),'conflict')
    const {listDeliveryBranches} = await import('./branches.mjs')
    return listDeliveryBranches(job,get(domainId),{call:agent,signal})
  })
  handle('publication', async (input,signal) => {
    const {domainId,jobId,version,action,payload} = input
    const db = store()
    const job = db.job(domainId,jobId)
    requireState((job.version === version || (job.gate === 'merge' && ['fix','finish','attach'].includes(action))) && job.managedDelivery,'conflict')
    if (action === 'diff') {
      const target = job.publication?.repos.find(r => r.repo === payload.repo)
      requireState(target?.files.some(f => f.path === payload.path) && !payload.path.startsWith('-'),'binding')
      await agent(['file','diff',payload.path,'--worktree','path:'+job.branchBindings[target.repo].workspace,'--focus'],signal)
      return
    }
    if (action === 'edit') {
      const file = job.publication?.repos.find(r => r.repo === payload.repo)?.files.find(f => f.path === payload.path)
      const line = payload.line ?? 1
      requireState(file && !payload.path.startsWith('-') && (file.kind ? file.kind !== 'D' : !/^deleted file mode /m.test(file.diff)) &&
        Number.isSafeInteger(line) && line > 0,'binding')
      await agent(['file','open',payload.path,'--line',String(line),'--worktree','path:'+job.branchBindings[payload.repo].workspace,'--focus'],signal)
      return
    }
    if (action === 'check') {
      const {publicationEdited} = await import('./publication.mjs')
      return {edited:await publicationEdited(job)}
    }
    if (action === 'tab') {
      requireState(job.publication,'binding')
      const bot = await assigned(get(domainId),signal)
      requireState(bot.id === job.botId,'binding')
      await openReview(job,{base,read:agent,signal})
      return
    }
    if (['prepare','approve','commit','push','pr','publish','fix','finish','answers','attach','milestone'].includes(action)) {
      requireState(input.confirmed === true,'permission')
      await ownerContext(db,get(domainId),job,signal)
    }
    const {publicationCommand} = await import('./publication.mjs')
    try {
      await publicationCommand(db,input,{call:agent,signal})
      await settleRevision(db,domainId,jobId).catch(() => {})
    } finally { changed() }
    const live = db.job(domainId,jobId)
    if (['answers','publish'].includes(action) && live.answerBatch) {
      return notifyLead({domainId,jobId,version:live.version,confirmed:true},signal,true).catch(()=>({status:'unknown'}))
    }
    if (['pr','publish'].includes(action) && live.state === 'done') {
      return notifyLead({domainId,jobId,version:live.version,confirmed:true},signal,true).catch(()=>({status:'unknown'}))
    }
    if (action === 'finish' && live.state === 'done') {
      return notifyLead({domainId,jobId,version:live.version,confirmed:true},signal,true).catch(()=>({status:'unknown'}))
    }
    // O PR acabou de nascer ou mudou: a primeira leitura não espera o próximo ciclo.
    if (live.gate === 'merge') void follower.refresh(domainId,jobId).catch(() => {})
    if (['prepare','adjust','edited','fix'].includes(action) && live.state === 'running') {
      return notifyLead({domainId,jobId,version:live.version,confirmed:true},signal,true,false,true).catch(()=>({status:'unknown'}))
    }
  })
  handle('delivery', ({ domainId, jobId, watch }) => {
    const job = store().job(domainId, jobId)
    // Uma parada que ficou para trás é retomada quando a pessoa abre a entrega.
    if (stuck(job)) watchStops(domainId, jobId, 3)
    const result = sanitize(job)
    // As tarefas do plano vigente acompanham a entrega; o andamento delas chega por `coverage`.
    const planned = planTasksOf(store(), job)
    if (planned.length) result.planTasks = planned
    // Only expose the publication receipts. Orca dispatch receipts remain private.
    if (job.publication) {
      result.publication = job.publication
      result.reviewRounds = job.reviewRounds
      // A pessoa lê exatamente o texto que será enviado. Ele já foi limpo na leitura.
      if (job.follow) result.follow = job.follow
    }
    return { ...result, hasChat: Boolean(chatKey(job.chatId)), command: jobCommand(job), latestIntake: store().flag('latest-intake:' + domainId),
      ...(watch && { radar: { health: radar.health(domainId) } }) }
  })
  // O andamento por critério de quem ainda trabalha. Sai direto do contexto do worker, sem mudar a versão da entrega.
  handle('coverage', async ({ domainId, jobId }) => {
    const job = store().job(domainId, jobId)
    const live = {}, tasks = {}
    const planned = planTasksOf(store(), job)
    // A versão que espera a aprovação da pessoa: o leitor mostra as ações junto do documento.
    const open = job.state === 'decision' && !job.approval ? job.decisions.find(d => d.state === 'open' && d.documentRevision) : null
    const decision = open ? { id: open.id, stepId: open.stepId, question: safeText(open.question, 300), revision: open.documentRevision } : null
    if (!job.contract && !planned.length) return { version: job.version, live, decision, proof: null }
    const { readProofFile } = await import('./providers.mjs')
    for (const step of job.nodes.filter(node => ['starting', 'running'].includes(node.state))) {
      const folder = latest(step)?.contextDir
      const file = folder ? await readProofFile(folder) : null
      const rows = job.contract ? readProof(file, job.contract) : [], told = readTaskProof(file)
      if (rows.length) live[step.id] = rows
      if (told.length) tasks[step.id] = told
    }
    const coverage = coverageOf(job, live)
    // O andamento das tarefas do plano: o leitor mostra pronto; o painel refaz a conta com o relato parcial.
    const plan = planned.length ? { ...taskProgress(planned, coverage, taskReports(job, tasks)), revision: job.documents.revision,
      working: job.nodes.some(node => ['starting', 'running'].includes(node.state)), closed: ['done', 'cancelled'].includes(job.state) } : null
    if (!coverage) return { version: job.version, live, tasks, plan, decision, proof: null }
    const saved = job.specPath && job.publication?.repos?.some(row => row.repo === job.specPath.repo && row.files.some(file => file.path === job.specPath.path))
    return { version: job.version, live, tasks, plan, decision, proof: { ...coverage, revision: job.documents?.revision ?? 0, approved: Boolean(job.approval),
      answerable: job.state === 'decision' && !job.approval && job.decisions.some(d => d.state === 'open' && d.documentRevision),
      working: job.nodes.some(node => ['starting', 'running'].includes(node.state)), done: job.state === 'done', saved: saved ? job.specPath.path : '' } }
  })
  handle('answerSpec', input => {
    requireState(input.confirmed === true, 'permission')
    const result = answerSpec(store(), input)
    changed()
    return result
  })
  // Lê o documento em uma aba central, ao lado do chat e do painel.
  handle('openDocuments', async ({ domainId, jobId, focus, kind }, signal) => {
    const job = store().job(domainId, jobId)
    requireState(job.documents?.revision, 'binding')
    const bot = await assigned(get(domainId), signal)
    requireState(bot.id === job.botId, 'binding')
    await openDocuments(job, { base, read: agent, signal, focus, kind })
    return true
  })
  // A aba do documento pede a decisão. Quem confirma é o painel lateral, que mostra o escopo e as branches:
  // a aba só leva a pessoa até lá, sem aprovar nada.
  handle('decide', async ({ domainId, jobId, decisionId, act }, signal) => {
    const job = store().job(domainId, jobId)
    requireState(['approve', 'adjust'].includes(act) && job.decisions.some(d => d.id === decisionId && d.state === 'open'), 'changed')
    const bot = await assigned(get(domainId), signal)
    requireState(bot.id === job.botId, 'binding')
    const target = { at: Date.now(), domainId, view: { jobId, decisionId, act } }
    store().setFlag('navigation', target)
    await openPanel({ read: agent, signal })
    if (typeof orca.panels.post === 'function') await Promise.resolve(orca.panels.post('navigate', target)).catch(() => {})
    return true
  })
  // Comandos de teste por projeto. Ficam fora da revisão da equipe: mudar um comando não derruba uma aprovação aberta.
  handle('checks', ({ domainId }) => readChecks(store(), get(domainId).id))
  handle('saveChecks', ({ domainId, checks, confirmed }) => {
    requireState(confirmed === true, 'permission')
    saveChecks(store(), get(domainId), checks)
    return readChecks(store(), domainId)
  })
  handle('suggestChecks', async ({ domainId, repo }, signal) => {
    const domain = get(domainId)
    requireState(domain.repos.includes(repo), 'binding')
    const root = domain.targets ? repositoryTargets(domain).find(row => row.alias === repo).root : join(domain.workspace, repo)
    signal?.throwIfAborted()
    return suggestChecks(root)
  })
  handle('followRefresh', ({ domainId, jobId }) => follower.refresh(domainId, jobId))
  handle('diffs', ({ domainId, jobId, hashes }) => readDiffs(store(), store().job(domainId, jobId).id, hashes))
  handle('exportReport', ({ domainId, jobId, format }) => reportFor(store().job(domainId, jobId), format))
  handle('openSession', async ({ domainId, jobId, stepId, version }, signal) => {
    const job = store().job(domainId, jobId)
    requireState(job.version === version, 'changed')
    const bot = await assigned(get(domainId), signal)
    requireState(bot.id === job.botId, 'binding')
    const step = job.nodes.find(n => n.id === stepId)
    const task = step && latest(step)
    requireState(task?.terminal && task.dispatchId, 'context')
    const info = await read(['orchestration', 'worker-show', '--dispatch', task.dispatchId, '--full'], signal)
    const row = info.dispatch
    requireState(
      row?.id === task.dispatchId &&
        row.runId === job.runId &&
        row.taskId === task.taskId &&
        !info.handedOnTo &&
        (task.native
          ? info.worker?.agentTerminalHandle === task.terminal || row.assigneeHandle === task.terminal
          : row.assigneeHandle === task.terminal && (!task.incarnation || row.processIncarnation === task.incarnation)),
      'binding'
    )
    // Um worker nativo pode ser uma sessão de chat sem PTY: o Orca decide como mostrá-lo.
    if (task.native) {
      await read(['terminal', 'switch', '--terminal', task.terminal], signal)
      return true
    }
    const { terminal } = await read(['terminal', 'show', '--terminal', task.terminal], signal)
    requireState(
      terminal.handle === task.terminal &&
        row.processIncarnation === terminal.ptyId + ':' + terminal.incarnationId,
      'binding'
    )
    await read(['terminal', 'switch', '--terminal', task.terminal], signal)
    return true
  })
  handle('notifyLead', (input, signal) => notifyLead(input, signal, false))
  handle('beginDelivery', (input, signal) => notifyLead(input, signal, false, true))
  async function notifyLead({ domainId, jobId, version, confirmed }, signal, automatic, begin = false, released = false) {
    const db = store()
    const job = db.job(domainId, jobId)
    requireState(confirmed === true && job.version === version && (canNotify(job.state) || (automatic &&
      (job.state === 'cancelled' || (job.publication?.phase === 'done' && job.state === 'done')))), 'changed')
    const domain = get(domainId)
    if (begin) {
      requireState(canBegin(job) && domain.revision === job.domainRevision, 'binding')
    }
    const {bot, chatId, address, asking} = await ownerContext(db, domain, job, signal)
    const queued = wake => asking && ['accepted', 'timed_out'].includes(wake.status) ? { ...wake, status: 'question' } : wake
    const key = begin ? panelStartKey(jobId, version) : wakeKey(jobId, version)
    const proceed = released && job.state === 'running'
    const text = begin ? panelStartText(job) : proceed ? continueText(job) : noticeText(job)
    // Only an explicit retry passes the row it replaces. A concurrent change keeps the newer one.
    const reserve = replaced => db.atomic(() => {
      const live = db.job(domainId, jobId)
      requireState(get(domainId).revision === domain.revision && live.version === version, 'changed')
      if (begin) requireState(canBegin(live) && live.botId === bot.id && live.domainRevision === domain.revision, 'binding')
      const prior = db.flag(key)
      if (prior && (!replaced || digest(prior) !== digest(replaced))) return [prior, false]
      const row = {
        status: 'unknown', v: 1, chatId, botId: bot.id, at: Date.now(),
        ...(begin ? { intent: 'begin', source: 'panel', domainId, jobId, version, domainRevision: job.domainRevision } : {}),
        ...(begin || proceed ? { message: text } : {}),
      }
      db.setFlag(key, row)
      return [row, true]
    })
    let [record, fresh] = reserve()
    // Earlier versions only recorded sent/unknown, without any durable request id.
    if (record.v !== 1) return wakeSummary({ status: 'unknown' })
    const save = (prior, patch) => storeWake(db, key, prior, patch)
    if (begin && !fresh && !automatic && record.botId === bot.id) {
      // A request saved for a Home that no longer exists cannot start the job from the current one.
      if (record.chatId === chatId) {
        record = await observeWake(agent, signal, address, record.message ?? text, record, save, true)
        if (!canResendStart(record)) return wakeSummary(record)
      }
      [record, fresh] = reserve(record)
    }
    requireState(record.chatId === chatId && record.botId === bot.id, 'binding')
    // A manual follow-up on the same version checks the message that was actually sent.
    const message = record.message ?? text
    let row = record
    if (fresh) {
      try {
        const result = await agent(['agent', 'send', address, message], signal)
        const receipt = wakeReceipt(result, chatId)
        if (receipt) row = save(row, { status: 'accepted', requestId: receipt.requestId, receipt })
      } catch (error) {
        if (uuid(error.requestId)) row = save(row, { requestId: error.requestId })
        else if (begin) row = save(row, { finished: true, ...(error.refused ? { status: 'refused' } : {}) })
      }
    }
    // Keep the action response independent of model latency. Manual follow-up reconciles the receipt.
    if (automatic) return queued(wakeSummary(row))
    return queued(wakeSummary(await observeWake(agent, signal, address, message, row, save, !fresh)))
  }
  // Quando todos os PRs entram, a entrega termina e o orquestrador fecha o item no chat.
  const follower = createFollower(store, { call: agent, ...(pulls ? { read: pulls } : {}), onChange: () => changed(),
    recoverTicket: async job => {
      const { syncTicket } = await import('./ticket-sync.mjs')
      if (await syncTicket(store(),job)) changed()
    },
    onDone: async job => {
      if (job.ticketPlan) {
        const { syncTicket } = await import('./ticket-sync.mjs')
        await syncTicket(store(),job).catch(() => {})
        job = store().job(job.domainId,job.id)
        changed()
      }
      await notifyLead({ domainId: job.domainId, jobId: job.id, version: job.version, confirmed: true }, undefined, true).catch(() => {})
    } })
  const checker = createCheckRunner(store, { onChange: () => changed(),
    notify: job => notifyLead({ domainId: job.domainId, jobId: job.id, version: job.version, confirmed: true }, undefined, true, false, true).catch(() => {}) })
  return {
    dispose() {
      for (const timer of stopping.values()) clearTimeout(timer)
      stopping.clear()
      sources.dispose()
      checker.dispose()
      follower.dispose()
      codeIndex.dispose()
      disposeDocuments()
      invalidations?.dispose()
      radar.dispose()
      status?.dispose()
      database?.close()
    },
  }
}
