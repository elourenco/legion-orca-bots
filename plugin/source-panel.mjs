// Fontes externas no painel. Consultar exige um clique; abrir o painel, conversar ou despachar nunca acessa a origem.
import { inferApplicability } from './applicability.mjs'
import { containsCredential, LIMITS, skillsForTarget } from './profiles.mjs'
import { catalog, templates } from './domains.mjs'
import { deliveryManifest, deliverySteps } from './delivery-skills.mjs'
import { detectProject } from './project-stack.mjs'
import { evidenceSuggestions } from './skill-suggestions.mjs'
import { proposals, propose, review } from './learning.mjs'
import { adoptSources, approvals, approvalReasons, approve, backupState, bind, isRevoked, readContent, readPreferences, revertSelection, revoke, selection, selectionHistory, writePreferences } from './source-store.mjs'
import { approvalStatus, compareItems, readSource, sourceRegistry } from './sources.mjs'
import { SourceIndex } from './source-index.mjs'
import { sharedReads } from './shared-read.mjs'
import { digest, home, requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'
import nativeIndex from './legion-index.mjs'

const page = 24
const retryAfter = 60 * 1000
const maxBriefing = 256 * 1024
const flat = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : ''
  requireState(text && text.length <= max && !/[\x00-\x1f\x7f]/.test(text), 'setup')
  requireState(!containsCredential(text), 'secret')
  return text
}

export function registerSources({ handle, store, folder = home, diagnosticPath, changed = () => {}, registry = sourceRegistry(), read = readSource }) {
  let database
  const index = () => (database ??= new SourceIndex(folder))
  const syncs = sharedReads()
  const projects = sharedReads()
  const waiting = new Map()
  const team = (id, revision) => {
    requireState(!store().deletedDomains().has(id), 'conflict')
    const domain = store().domain(id)
    requireState(revision === undefined || domain.revision === revision, 'conflict')
    return domain
  }
  const enabled = (domainId, sourceId) => readPreferences(store(), domainId).sources[sourceId]?.enabled === true
  const generation = (domainId, sourceId, expected) => {
    const current = index().current(domainId, sourceId)
    requireState(current && (expected === undefined || current.generation === expected), 'conflict')
    return current
  }

  function overview(domainId) {
    const domain = team(domainId)
    const db = store()
    const preferences = readPreferences(db, domainId)
    const chosen = selection(db, domainId)
    const sources = registry.list().map(source => {
      const current = index().current(domainId, source.id)
      return { ...source, enabled: preferences.sources[source.id]?.enabled === true, current: current && {
        generation: current.generation, revision: current.revision, release: current.release, trusted: current.trusted, at: current.at, count: current.count,
        skills: index().tally(domainId, source.id, current.generation),
        // Índice feito por outra versão do adaptador não decide nada: a fonte precisa ser consultada de novo.
        stale: current.adapter !== source.version } }
    })
    return {
      sources, evidence: preferences.evidence, learning: preferences.learning,
      targets: repositoryTargets(domain).map(({ alias, key }) => ({ alias, key })),
      profiles: domain.profiles.filter(row => row.enabled && row.id !== 'orchestrator').map(({ id, nome }) => ({ id, name: nome || id })),
      ready: db.sourcesReady(), selection: chosen, history: selectionHistory(db, domainId),
      approvals: approvals(db, domainId).map(row => {
        const current = index().current(domainId, row.source)
        const item = current && index().item(domainId, row.source, current.generation, row.item)
        return { ...row, status: current ? approvalStatus(row, item) : 'current' }
      }),
      proposals: proposals(db, domainId),
    }
  }
  handle('sources', ({ domainId }) => overview(domainId))

  handle('sourcePreference', ({ domainId, sourceId, enabled: on, evidence, learning, requestId }) => {
    const db = store()
    const change = { ...(sourceId === undefined ? {} : { sourceId: registry.get(sourceId).id, enabled: on === true }),
      ...(evidence === undefined ? {} : { evidence: evidence === true }), ...(learning === undefined ? {} : { learning: learning === true }) }
    db.once({ type: 'sourcePreference', domainId, ...change, requestId }, () => {
      team(domainId)
      const current = readPreferences(db, domainId)
      writePreferences(db, domainId, { ...(change.evidence === undefined ? {} : { evidence: change.evidence }), ...(change.learning === undefined ? {} : { learning: change.learning }),
        ...(change.sourceId ? { sources: { ...current.sources, [change.sourceId]: { ...current.sources[change.sourceId], enabled: change.enabled } } } : {}) })
      return { ok: true }
    })
    changed()
    return overview(domainId)
  })

  handle('sourceSync', async ({ domainId, sourceId, mode, path, ref }, signal) => {
    team(domainId)
    const adapter = registry.get(sourceId)
    requireState(enabled(domainId, sourceId), 'permission')
    const lane = sourceId + ':' + mode
    requireState(mode !== 'remote' || Date.now() >= (waiting.get(lane) ?? 0), 'sourceWait')
    const key = JSON.stringify([domainId, sourceId, mode, mode === 'local' ? path : adapter.remote.ref, mode === 'local' ? ref || 'HEAD' : null])
    // Uma consulta por vez neste computador. A mesma consulta, aberta em duas abas, vira uma só.
    requireState(syncs.has(key) || syncs.size() === 0, 'busy')
    return syncs.run(key, signal, async shared => {
      const expected = index().current(domainId, sourceId)?.generation ?? 0
      const known = readPreferences(store(), domainId).sources[sourceId]?.verified ?? []
      let found
      try {
        found = await read(adapter, { mode, path, ref: ref || undefined, verified: known, signal: shared })
      } catch (error) {
        if (mode === 'remote' && ['sourceNetwork', 'timeout'].includes(error.message)) waiting.set(lane, Date.now() + retryAfter)
        throw error
      }
      shared.throwIfAborted()
      team(domainId)
      requireState(enabled(domainId, sourceId), 'permission')
      const next = index().publish(domainId, found, expected)
      if (mode === 'remote') store().atomic(() => {
        const { sources } = readPreferences(store(), domainId)
        const verified = [...new Set([found.revision, ...(sources[sourceId]?.verified ?? [])])].slice(0, 20)
        writePreferences(store(), domainId, { sources: { ...sources, [sourceId]: { ...sources[sourceId], verified } } })
      })
      return { generation: next, revision: found.revision, count: found.items.length }
    })
  })

  function listed(domainId, sourceId) {
    const current = generation(domainId, sourceId)
    const previous = index().current(domainId, sourceId, 1)
    const items = index().items(domainId, sourceId, current.generation)
    const changes = previous ? compareItems(index().items(domainId, sourceId, previous.generation), items) : new Map()
    const approved = new Map()
    for (const row of approvals(store(), domainId)) if (row.source === sourceId && !row.revoked && !approved.has(row.item)) approved.set(row.item, row)
    return { current, items, changes, approved }
  }
  handle('sourceItems', ({ domainId, sourceId, kind, query = '', filter = 'all', offset = 0 }) => {
    team(domainId)
    requireState(Number.isSafeInteger(offset) && offset >= 0 && typeof query === 'string' && query.length <= 200, 'setup')
    const { current, items, changes, approved } = listed(domainId, sourceId)
    const term = query.trim().toLowerCase()
    const rows = items.filter(item => (!kind || item.kind === kind) && (!term || (item.id + ' ' + item.description).toLowerCase().includes(term)) &&
      (filter === 'all' || (filter === 'changed' ? ['new', 'changed'].includes(changes.get(item.key)) : filter === 'approved' ? approved.has(item.key) : item.state === filter)))
    const tally = {}
    for (const value of changes.values()) tally[value] = (tally[value] ?? 0) + 1
    return { generation: current.generation, total: rows.length, changes: tally, removed: [...changes].filter(([, value]) => value === 'removed').map(([key]) => key).slice(0, 50),
      items: rows.slice(offset, offset + page).map(({ key, kind, id, description, state, reasons, bytes, license, resources }) => ({ key, kind, id, description, state, reasons, bytes, license,
        resources: resources.length, change: changes.get(key) ?? null, approved: approved.get(key)?.id ?? null })) }
  })
  handle('sourceItem', ({ domainId, sourceId, key, generation: expected }) => {
    team(domainId)
    const current = generation(domainId, sourceId, expected)
    const item = index().item(domainId, sourceId, current.generation, key)
    requireState(item, 'changed')
    const text = item.hash && index().text(domainId, item.hash)
    const latest = approvals(store(), domainId).find(row => row.source === sourceId && row.item === key && !row.revoked)
    const previous = index().current(domainId, sourceId, 1)
    const before = previous && index().item(domainId, sourceId, previous.generation, key)
    return { generation: current.generation, revision: current.revision, item: { ...item, resources: item.resources.slice(0, 40), resourceCount: item.resources.length },
      // Conteúdo com cara de credencial não sai do índice nem para a prévia.
      text: text && !containsCredential(text) ? text : null,
      previous: before?.hash && before.hash !== item.hash && !before.reasons.includes('credential') ? index().text(domainId, before.hash) : null,
      approved: latest ? { ...latest, text: readContent(store(), domainId, latest.hash), status: approvalStatus(latest, item) } : null }
  })

  handle('sourceAdopt', ({ domainId, revision, confirmed, requestId }) => {
    requireState(confirmed === true, 'confirmation')
    const result = adoptSources(store(), { domainId, revision, requestId }, { folder, backup: backupState(folder) })
    changed()
    return { ...overview(domainId), backup: result.backup ?? null }
  })
  handle('sourceApprove', ({ domainId, sourceId, key, generation: expected, hash, content, confirmed, requestId }) => {
    requireState(confirmed === true, 'confirmation')
    team(domainId)
    const current = generation(domainId, sourceId, expected)
    const item = index().item(domainId, sourceId, current.generation, key)
    requireState(item?.hash && item.hash === hash && current.adapter === registry.get(sourceId).version, 'changed')
    const text = content === undefined ? index().text(domainId, hash) : content
    requireState(typeof text === 'string', 'changed')
    approve(store(), { domainId, index: current, item, text, requestId })
    changed()
    return overview(domainId)
  })
  handle('sourceCheck', ({ domainId, sourceId, key, content }) => {
    team(domainId)
    const item = index().item(domainId, sourceId, generation(domainId, sourceId).generation, key)
    requireState(item && typeof content === 'string', 'changed')
    return { reasons: approvalReasons(item, content) }
  })
  handle('sourceBind', ({ domainId, revision, version, approvalId, profileId, targetKey = null, enabled: on, requestId }) => {
    const domain = team(domainId, revision)
    if (on) {
      // Quantidade e tamanho são conferidos com todas as origens juntas.
      const profile = domain.profiles.find(row => row.id === profileId)
      const chosen = selection(store(), domainId)
      const known = approvals(store(), domainId)
      const candidate = known.find(row => row.id === approvalId)
      requireState(profile && chosen && candidate, 'profile')
      for (const target of repositoryTargets(domain).filter(row => targetKey === null || row.key === targetKey)) {
        const external = chosen.bindings.filter(row => row.profileId === profileId && [null, target.key].includes(row.targetKey)).map(row => known.find(item => item.id === row.approvalId))
          .filter(row => row && (row.source !== candidate.source || row.item !== candidate.item))
        const native = skillsForTarget(profile, target)
        const bytes = native.reduce((sum, name) => sum + (Object.hasOwn(domain.skillOverrides, name) ? Buffer.byteLength(domain.skillOverrides[name]) : nativeIndex.skills[name]?.bytes ?? 0), Buffer.byteLength(profile.soul))
        requireState(native.length + external.length + 1 <= LIMITS.skills && bytes + external.reduce((sum, row) => sum + row.bytes, candidate.bytes) <= maxBriefing, 'capacity')
      }
    }
    bind(store(), { domainId, revision, version, approvalId, profileId, targetKey, enabled: on === true, requestId })
    changed()
    return overview(domainId)
  })
  handle('sourceRevert', ({ domainId, revision, version, selected, confirmed, requestId }) => {
    requireState(confirmed === true, 'confirmation')
    const { skipped } = revertSelection(store(), { domainId, revision, version, selected, requestId })
    changed()
    return { ...overview(domainId), skipped }
  })
  handle('sourceRevoke', ({ domainId, approvalId, reason, confirmed, requestId }) => {
    requireState(confirmed === true, 'confirmation')
    team(domainId)
    revoke(store(), { domainId, approvalId, reason: flat(reason, 300), requestId })
    changed()
    return overview(domainId)
  })
  handle('sourceDelivery', ({ domainId, jobId }) => {
    const job = store().job(domainId, jobId)
    const manifest = deliveryManifest(store(), job)
    if (!manifest) return null
    const mark = row => row.approvalId && isRevoked(store(), row.approvalId) ? { ...row, revoked: true } : row
    return { selection: manifest.selection, entries: manifest.entries.map(row => ({ ...row, skills: row.skills.map(mark) })), steps: deliverySteps(store(), job) }
  })

  handle('learningPropose', input => { propose(store(), input); changed(); return overview(input.domainId) })
  handle('learningReview', input => { team(input.domainId); review(store(), input); changed(); return overview(input.domainId) })

  // Sugestões por evidência. Desligado, o editor segue com o seletor atual e nada aqui é lido.
  handle('skillEvidence', async ({ domainId, revision, profileId, repo, skills }, signal) => {
    const domain = team(domainId, revision)
    const preferences = readPreferences(store(), domainId)
    if (!preferences.evidence) return { enabled: false }
    const target = repositoryTargets(domain).find(row => row.alias === repo)
    const saved = [...domain.profiles, ...domain.draftProfiles].find(row => row.id === profileId)
    requireState(target && saved, 'binding')
    const project = await projects.run(JSON.stringify([domainId, revision, target.key]), signal, async shared =>
      detectProject(await diagnosticPath(domain, repo, undefined, false, shared), shared))
    const [roles, library] = await Promise.all([templates(domain), catalog(domain)])
    signal?.throwIfAborted()
    team(domainId, revision)
    const entries = library.map(row => {
      const own = Object.hasOwn(domain.skillOverrides, row.name)
      const native = !own && nativeIndex.skills[row.name]
      // Override homônimo não herda o descritor do pacote, nem um descritor de outro conteúdo.
      return { ...row, key: (own ? 'domain/' : 'legion/') + row.name, source: own ? 'domain' : 'legion',
        applies: native && native.hash === row.hash ? native.applies : inferApplicability(row.name) }
    })
    const chosen = selection(store(), domainId)
    for (const source of registry.list()) {
      if (preferences.sources[source.id]?.enabled !== true) continue
      const current = index().current(domainId, source.id)
      if (!current || current.adapter !== source.version) continue
      const approved = new Set(approvals(store(), domainId).filter(row => row.source === source.id && !row.revoked).map(row => row.item))
      const bound = new Set(!chosen ? [] : approvals(store(), domainId).filter(row => chosen.bindings.some(item => item.approvalId === row.id && item.profileId === profileId && [null, target.key].includes(item.targetKey))).map(row => row.item))
      for (const item of index().items(domainId, source.id, current.generation)) {
        if (item.kind === 'skill') entries.push({ key: source.id + '/' + item.id, name: item.id, source: source.id, status: 'available', state: item.state, hash: item.fingerprint, bytes: item.bytes,
          applies: item.applies, approved: approved.has(item.key), bound: bound.has(item.key), item: item.key })
      }
    }
    const profile = { ...saved, ...(Array.isArray(skills) ? { skills } : {}) }
    const found = evidenceSuggestions({ profile, roles, entries, modules: project.modules, declined: preferences.declined, target: target.key })
    return { enabled: true, partial: project.partial, tags: project.tags, modules: project.modules.map(({ path, tags }) => ({ path, tags })), total: found.length,
      suggestions: found.slice(0, 40).map(({ key, name, source, hash, bytes, matched, technologies, modules, evidence, pending, approved, bound, item }) =>
        ({ key, name, source, hash, bytes, matched, technologies, modules, evidence, pending, approved: approved === true, bound: bound === true, item })) }
  })
  handle('skillDecline', ({ domainId, profileId, targetKey, key, hash, declined, requestId }) => {
    requireState([key, hash, profileId, targetKey].every(value => typeof value === 'string' && value.length <= 200), 'setup')
    const db = store()
    return db.once({ type: 'skillDecline', domainId, profileId, targetKey, key, hash, declined, requestId }, () => {
      team(domainId)
      const row = { profileId, targetKey, key, hash }
      const rest = readPreferences(db, domainId).declined.filter(item => digest(item) !== digest(row))
      writePreferences(db, domainId, { declined: declined ? [...rest, row].slice(-500) : rest })
      return { ok: true }
    })
  })

  return {
    // A equipe excluída leva o índice de prévia dela. O das outras não é tocado.
    forget(domainId) { try { index().purge(domainId) } catch {} },
    dispose() { database?.close(); database = undefined },
  }
}
