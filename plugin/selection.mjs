import { identifySelections } from './mcp-catalog.mjs'
import { realpath } from 'node:fs/promises'
import { mark, t } from './i18n.mjs'
import { selectionInventory } from './orca.mjs'
import { digest, requireState } from './store.mjs'
import { contextualProfile } from './profiles.mjs'
import { fixedProfiles } from './routes.mjs'
import { fitProfiles, modelSummary, profileGap } from './environment.mjs'
import { newDomain, updateDomain } from './domains.mjs'
import { repairedRepositoryTargets, repositoryTargets, selectedRepositoryTargets, verifyTargetInventory } from './targets.mjs'

// Texto de uma pendência de cobertura (o painel conta as linhas com ele).
export const coverageIssue = mark('Confira o cadastro e a raiz Git')

const equalSet = (a, b) => a.length === b.length && a.every(id => b.includes(id))

function teamEntry(domain, projects) {
  const targets = repositoryTargets(domain)
  const ids = targets.map(t => t.projectId || projects.find(p => p.path === t.root)?.id)
  if (ids.some(id => !id)) return null
  return {
    id: domain.id, revision: domain.revision, name: domain.name, projectIds: ids,
    primaryId: ids[targets.findIndex(t => t.primary)] || ids[0], groupId: domain.projectGroupId || null,
    botId: domain.botId || null,
  }
}

export function registerSelection({ handle, host, api, read, store, save, draftSelection, machine, discover }) {
  async function load(signal) {
    const inventory = await selectionInventory(host, signal, read, api)
    for (let i = 0; i < inventory.projects.length; i += 16) {
      signal?.throwIfAborted()
      await Promise.all(inventory.projects.slice(i, i + 16).map(async project => {
        const root = await realpath(project.path).catch(() => null)
        project.token = digest([project.id, project.path, root, project.groupId, project.name])
        project.root = root
      }))
    }
    return inventory
  }
  handle('projectSelection', async (_, signal) => {
    let inventory
    try {
      inventory = await load(signal)
    } catch (error) {
      signal?.throwIfAborted()
      return { projects: [], teams: [], status: error.message === 'partial' ? 'partial' : 'unavailable' }
    }
    const { projects } = inventory
    const db = store()
    const teams = db.list().map(d => teamEntry(db.domain(d.id), projects)).filter(Boolean)
    return {
      ...inventory, teams,
      projects: projects.map(({ path, ...p }) => ({ ...p, root: p.root || path })),
    }
  })

  async function prepare(input, signal, options) {
    const { projectIds, primaryId, groupId, name, teamId, update, revision, tokens } = input
    requireState(Array.isArray(projectIds) && projectIds.includes(primaryId) &&
      new Set(projectIds).size === projectIds.length, 'setup')
    const { projects } = await load(signal)
    const selected = projectIds.map((id, i) => {
      const p = projects.find(p => p.id === id)
      requireState(p?.root && tokens?.[i] === p.token, 'changed')
      return p
    })
    // Replay the exact reviewed revision. Store.once resolves a lost response
    // before checking the current revision for a genuinely new write.
    const current = teamId ? store().domain(teamId, update ? revision : null) : null
    if (current) requireState(current.revision === revision, 'conflict')
    if (groupId) requireState(equalSet(projects.filter(p => p.groupId === groupId).map(p => p.id), projectIds), 'changed')
    if (current && !update) {
      const team = teamEntry(current, projects)
      requireState(team && equalSet(team.projectIds, projectIds) && primaryId === team.primaryId, 'changed')
      if (current.targets) await verifyTargetInventory(current.targets, projects, { signal })
      else await selectedRepositoryTargets(selected, { primaryProjectId: primaryId, signal })
      return { domain: current, reuse: true }
    }
    if (update) requireState(current && groupId && groupId === current.projectGroupId, 'binding')
    const targets = await selectedRepositoryTargets(selected.map(p => ({
      ...p, alias: current?.targets?.find(t => t.projectId === p.id)?.alias,
    })), { primaryProjectId: primaryId, signal })
    for (const target of targets) {
      const previous = current?.targets?.find(t => t.key === target.key)
      requireState(target.root === selected.find(p => p.id === target.projectId).root, 'changed')
      requireState(!previous || (target.root === previous.root && target.commonDir === previous.commonDir), 'binding')
    }
    const fields = groupId ? { targets, projectGroupId: groupId } : { targets }
    let domain = current ? updateDomain(current, fields) : await newDomain({ ...fields, name })
    // A equipe nova parte do que este computador tem. A equipe salva fica como está.
    let adjusted = []
    if (!current) {
      const fitted = fitProfiles(domain.profiles, await machine(domain.profiles, signal, options))
      domain = updateDomain(domain, { profiles: fitted.profiles })
      adjusted = fitted.adjusted
    }
    signal?.throwIfAborted()
    return { domain, adjusted, key: current ? null : digest([[...projectIds].sort(), primaryId, groupId ?? null, domain.name]) }
  }

  function applyDraft(domain, draft) {
    return updateDomain(domain, { profiles: domain.profiles.map(profile => {
      const values = draft.profiles[profile.id]
      return values ? contextualProfile(profile, values) : profile
    }) })
  }

  const summary = domain => {
    const withoutInstructions = ({ soul, ...profile }) => profile
    return {
      id: domain.id, revision: domain.revision, name: domain.name,
      profiles: domain.profiles.map(withoutInstructions),
      draftProfiles: domain.draftProfiles.map(withoutInstructions),
      settings: { write: domain.settings.write, network: domain.settings.network },
      skills: Object.keys(domain.skillOverrides),
      fixed: [...fixedProfiles(domain.routes)],
    }
  }

  // Compara a equipe com o que existe neste computador: agentes, modelos e MCPs.
  handle('teamReadiness', async ({ domainId, choice }, signal) => {
    const fresh = { fresh: true }
    let domain
    let adjusted = []
    if (domainId) domain = store().domain(domainId)
    else {
      const prepared = await prepare(choice, signal, fresh)
      domain = prepared.domain
      if (prepared.key) await draftSelection(prepared.key, signal, draft => {
        domain = applyDraft(domain, draft)
        adjusted = prepared.adjusted.filter(row => !Object.hasOwn(draft.profiles, row.id))
      })
    }
    const profiles = domain.profiles.filter(profile => profile.enabled)
    const found = await machine(profiles, signal, adjusted.length ? undefined : fresh)
    return {
      agents: found.agents,
      adjusted,
      unread: found.unread,
      models: modelSummary(profiles, found),
      // O orquestrador roda no agente do próprio bot.
      gaps: profiles.filter(profile => profile.id !== 'orchestrator').map(profile =>
        ({ id: profile.id, name: profile.nome || profile.id, agent: profile.agente, reason: profileGap(profile, found) }))
        .filter(row => row.reason),
      mcp: found.servers && { servers: found.servers, selected: [...new Set(profiles.flatMap(profile => profile.mcp))] },
    }
  })

  handle('previewSelectedTeam', async (input, signal) => {
    const { domain, key } = await prepare(input, signal)
    if (!key) return { team: summary(domain) }
    return draftSelection(key, signal, draft => ({
      team: summary(applyDraft(domain, draft)), draftRevision: draft.revision,
    }))
  })

  handle('saveSelectedProfile', async ({ choice, draftRevision, profileId, values }, signal) => {
    const { domain, key } = await prepare(choice, signal)
    const profile = domain.profiles.find(item => item.id === profileId)
    requireState(key && profile && Number.isSafeInteger(draftRevision), 'setup')
    requireState(values?.enabled !== false || !fixedProfiles(domain.routes).has(profileId), 'profile')
    return draftSelection(key, signal, async (draft, write) => {
      // A stale onboarding surface must never update a materialized team.
      requireState(!store().list().some(item => item.name.toLowerCase() === domain.name.toLowerCase() &&
        item.workspace === domain.workspace), 'conflict')
      const updated = contextualProfile(profile, values)
      applyDraft(domain, { profiles: { ...draft.profiles, [profile.id]: values } })
      const saved = await write(draftRevision, profile, values)
      const { soul, ...visible } = updated
      return { profile: visible, draftRevision: saved.revision }
    })
  })

  handle('confirmProjects', async (input, signal) => {
    const { domain, key, reuse } = await prepare(input, signal)
    if (reuse) return domain
    if (!key || !draftSelection) return save(domain, input.requestId)
    return draftSelection(key, signal, async (draft, _write, consume) => {
      const contextual = input.draftRevision !== undefined
      const revision = input.draftRevision ?? 0
      requireState(Number.isSafeInteger(revision) && revision >= 0, 'setup')
      // The same selection and saved draft revision share a receipt across panels.
      const requestId = contextual ? 'team-' + digest([key, [...input.tokens].sort(), revision]) : input.requestId
      if (contextual) {
        const prior = store().selectedTeamReceipt(requestId)
        if (prior) {
          if (draft.revision === revision) await consume().catch(() => {})
          return prior
        }
      }
      requireState(draft.revision === revision, 'conflict')
      const next = contextual ? await identifySelections(domain, applyDraft(domain, draft), discover, signal) : domain
      const result = await save(updateDomain(next, {}), requestId)
      if (contextual) await consume().catch(() => {}) // The SQLite receipt is authoritative.
      return result
    })
  })

  async function repair({ domainId, revision }, signal, saving = false) {
    const domain = store().domain(domainId, saving ? revision : null)
    requireState(domain.revision === revision && domain.targets, 'conflict')
    const { projects } = await load(signal)
    const targets = await repairedRepositoryTargets(domain.targets, projects, { signal })
    return { domain, targets, changed: digest(domain.targets) !== digest(targets) }
  }
  handle('previewTargetRepair', async (input, signal) => {
    const { targets, changed } = await repair(input, signal)
    return { targets, changed }
  })
  handle('saveTargetRepair', async (input, signal) => {
    const { domain, targets, changed } = await repair(input, signal, true)
    requireState(changed && digest(targets) === digest(input.targets), 'changed')
    return save(updateDomain(domain, { targets }), input.requestId)
  })

  // O painel conta as pendências pelo texto da falha: mesmo idioma dos dois lados,
  // com o original em português aceito caso o worker ainda não saiba o idioma.
  handle('targetCoverage', async ({ domainId, revision }, signal) => {
    const d = store().domain(domainId, revision)
    const { projects } = await load(signal)
    const results = []
    for (const target of d.targets) {
      try {
        await verifyTargetInventory([target], projects, { signal })
        results.push(t('Projeto · {name}', { name: projects.find(p => p.id === target.projectId).name }))
      } catch {
        signal?.throwIfAborted()
        results.push(t(coverageIssue))
      }
    }
    return results
  })
}
