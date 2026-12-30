import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { selectionInventory, localProjects } from '../plugin/orca.mjs'
import { registerHandlers } from '../plugin/worker.mjs'
import { activeDomain } from '../plugin/status.mjs'
import { policyHash } from '../plugin/executions.mjs'
import { botStep, firstStep, projectChoice, projectStep, stepAfterBot } from '../plugin/onboarding.mjs'
import { planTeam } from '../plugin/project-picker.mjs'

function inventory(roots) {
  const repos = roots.map((path, i) => ({ id: 'r' + i, path, kind: 'git', projectGroupId: i < 2 ? 'group' : null }))
  const projects = repos.map(r => ({ id: 'p' + r.id, sourceRepoIds: [r.id] }))
  const entries = repos.map(r => ({ ...r, hostId: 'local', name: 'api' }))
  const context = { workspaceId: 'active' }
  const data = {
    'workspace.readContext': context,
    'workspace.list': { workspaces: [{ id: 'active', hostId: 'local', projectId: 'r1' }] },
    'project.list': { projects: entries },
  }
  let stored = null
  return { repos, projects, entries, data, host: { call: async (method, input) => {
    if (method === 'storage.get') return { value: structuredClone(stored) }
    if (method === 'storage.set') {
      stored = structuredClone(input.value)
      return { ok: true }
    }
    return data[method]
  } },
    read: async ([key]) => key === 'repo' ? { repos }
      : key === 'mcp' ? { servers: [{ name: 'GitHub' }, { name: 'codegraph' }] } : { projects } }
}

test('pasta em foco sem host ou projeto mantém o inventário local sem sugerir outro host', async () => {
  const f = inventory(['/a', '/b'])
  const load = () => selectionInventory(f.host, undefined, f.read)
  const workspace = { id: 'active', kind: 'folder', hostId: null }
  f.data['workspace.list'].workspaces = [workspace]
  const local = await load()
  assert.equal(local.status, 'ok')
  assert.equal(local.focusId, undefined)
  assert.deepEqual(local.projects.map(p => p.id), ['pr0', 'pr1'])
  workspace.projectId = 'r1'
  assert.deepEqual(await load(), local)
  delete workspace.projectId
  workspace.hostId = 'local'
  assert.deepEqual(await load(), local)
  workspace.hostId = 'ssh:other'
  assert.deepEqual(await load(), { ...local, status: 'remote' })
})

test('foco do bridge, pasta avulsa, grupo incompleto, inventário ambíguo e remoto', async () => {
  const f = inventory(['/a', '/b', '/c'])
  const load = () => selectionInventory(f.host, undefined, f.read)
  f.entries.push({ hostId: 'local', name: 'Pasta', kind: 'folder', path: '/d' })
  assert.deepEqual((await load()).unavailableFolders, ['Pasta'])
  assert.equal((await load()).focusId, 'pr1')
  f.entries[0].hidden = true
  assert.deepEqual((await load()).projects.map(p => p.groupId), [null, null])
  f.data['workspace.list'].workspaces[0].hostId = 'ssh:other'
  assert.equal((await load()).status, 'remote')
  f.data['project.list'].truncated = true
  assert.deepEqual((await load()).projects, [])
  await assert.rejects(localProjects(undefined, async () => ({ truncated: true })), /partial/)
  f.projects.push({ id: 'other', sourceRepoIds: ['r1'] })
  assert.deepEqual((await localProjects(undefined, f.read)).map(p => p.id), ['pr0', 'pr2'])
})

test('confirmação relê membros, preserva equipe e exige revisão para reparar raiz', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-selection-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const roots = ['a b/api', 'c/api', 'd/api'].map(path => join(folder, path))
  for (const path of roots) execFileSync('git', ['init', '-q', path])
  const f = inventory(roots)
  const handlers = new Map()
  const app = registerHandlers({ host: f.host, panels: { handle: (key, fn) => handlers.set(key, fn) } },
    { folder: join(folder, 'db'), local: f.read })
  t.after(() => app.dispose())
  const rpc = (key, data = {}) => handlers.get(key)(data, { signal: AbortSignal.timeout(10000) })
  const ask = async (...args) => {
    const result = await rpc(...args)
    assert.equal(result.ok, true, args[0] + ' ' + result.error)
    return result.data
  }
  const { projects } = await ask('projectSelection')
  const payload = { requestId: randomUUID(), name: 'Grupo', groupId: 'group', primaryId: 'pr1',
    projectIds: ['pr0', 'pr1'], tokens: projects.slice(0, 2).map(p => p.token) }
  f.repos[2].projectGroupId = 'group'
  assert.equal((await rpc('confirmProjects', payload)).error, 'changed')
  f.repos[2].projectGroupId = null
  const d = await ask('confirmProjects', payload)
  assert.deepEqual(await ask('confirmProjects', payload), d)
  assert.equal(d.targets[0].projectId, 'pr1')
  assert.notEqual(d.repos[0], d.repos[1])
  assert.equal(activeDomain([d], d.targets[1].root).id, d.id)
  const context = { domainId: d.id, revision: d.revision }
  assert.deepEqual(await ask('targetCoverage', context), ['Projeto · api', 'Projeto · api'])
  assert.deepEqual(await ask('confirmProjects', { ...payload, teamId: d.id, revision: 1 }), d)
  assert.equal((await rpc('createDomain', { ...d, requestId: randomUUID() })).error, 'setup')
  const moved = join(folder, 'novo')
  await rename(roots[0], moved)
  f.repos[0].path = f.entries[0].path = moved
  assert.equal((await rpc('confirmProjects', payload)).error, 'changed')
  const preview = await ask('previewTargetRepair', context)
  assert.equal(preview.changed, true)
  const repair = { ...context, targets: preview.targets, requestId: randomUUID() }
  const next = await ask('saveTargetRepair', repair)
  assert.deepEqual(await ask('saveTargetRepair', repair), next)
  assert.equal(next.revision, 2)
  assert.deepEqual(next.profiles, d.profiles)
  assert.deepEqual(await ask('domain', context), d)
  assert.deepEqual(next.repos, d.repos)
  f.repos[2].projectGroupId = 'group'
  const roster = await ask('projectSelection')
  assert.deepEqual(roster.teams[0].projectIds, ['pr1', 'pr0'])
  const update = {
    ...payload, update: true, revision: 2, teamId: d.id, requestId: randomUUID(),
    projectIds: roster.projects.map(p => p.id), tokens: roster.projects.map(p => p.token),
  }
  const expanded = await ask('confirmProjects', update)
  assert.deepEqual(await ask('confirmProjects', update), expanded)
  assert.equal((await rpc('confirmProjects', { ...update, requestId: randomUUID() })).error, 'conflict')
  assert.equal(expanded.revision, 3)
  assert.deepEqual(expanded.profiles, d.profiles)
  assert.deepEqual(expanded.repos.slice(0, 2), d.repos)
  assert.equal(expanded.targets.length, 3)
  assert.equal((await ask('domain', context)).targets.length, 2)
})

test('rascunho contextual concorre por revisão, materializa uma vez e preserva a política', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-team-draft-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const root = join(folder, 'atlas')
  execFileSync('git', ['init', '-q', root])
  const f = inventory([root])
  const handlers = new Map()
  const app = registerHandlers({ host: f.host, panels: { handle: (key, fn) => handlers.set(key, fn) } },
    { folder: join(folder, 'db'), local: f.read })
  t.after(() => app.dispose())
  const rpc = (key, input = {}) => handlers.get(key)(input, { signal: AbortSignal.timeout(10000) })
  const ask = async (...args) => {
    const response = await rpc(...args)
    assert.equal(response.ok, true, args[0] + ' ' + response.error)
    return response.data
  }
  const { projects } = await ask('projectSelection')
  const choice = { projectIds: ['pr0'], primaryId: 'pr0', tokens: [projects[0].token],
    name: 'Atlas 03', groupId: 'group' }
  const baseline = await ask('previewSelectedTeam', choice)
  assert.equal(baseline.draftRevision, 0)
  assert.equal(baseline.team.profiles.length, 8)
  const { agente, skills, mcp, permissions } = baseline.team.profiles.find(p => p.id === 'developer')
  const values = { agente, modelo: 'modelo-03', esforco: 'high', skills, mcp: [...mcp] }
  const edit = { choice, profileId: 'developer', values, draftRevision: 0 }
  const competing = [edit, { ...edit, values: { ...values, modelo: 'outro-modelo' } }]
  const replies = await Promise.all(competing.map(input => rpc('saveSelectedProfile', input)))
  assert.equal(replies.filter(reply => reply.ok).length, 1)
  const winner = replies.findIndex(reply => reply.ok)
  assert.equal(replies[1 - winner].error, 'conflict')
  assert.deepEqual(await ask('saveSelectedProfile', competing[winner]), replies[winner].data)
  assert.deepEqual(await ask('drafts'), [])
  assert.deepEqual((await ask('overview')).domains, [])
  const reopened = await ask('previewSelectedTeam', choice)
  assert.equal(reopened.draftRevision, 1)
  assert.equal(reopened.team.profiles.find(p => p.id === 'developer').modelo, competing[winner].values.modelo)
  // Simulate a persisted draft from the release that preselected integrations.
  const stored = (await f.host.call('storage.get', {})).value
  stored[0].profiles.developer.mcp = ['GitHub', 'legion-context7']
  await f.host.call('storage.set', { value: stored })
  const legacy = (await ask('previewSelectedTeam', choice)).team.profiles.find(p => p.id === 'developer')
  assert.deepEqual(legacy.mcp, ['GitHub', 'legion-context7'])
  assert.equal(legacy.mcpBindings, undefined)
  // Tirar e incluir: só perfis de etapas condicionais saem, e o rascunho guarda a escolha.
  assert.deepEqual([...baseline.team.fixed].sort(), ['developer', 'orchestrator', 'planner', 'qa-engineer', 'reviewer'])
  const place = (id, enabled, draftRevision) => {
    const { agente, modelo, esforco, skills, mcp } = baseline.team.profiles.find(p => p.id === id)
    return rpc('saveSelectedProfile', { choice, profileId: id, draftRevision, values: { agente, modelo, esforco, skills, mcp, enabled } })
  }
  for (const id of baseline.team.fixed) assert.equal((await place(id, false, 1)).error, 'profile', id)
  assert.equal((await place('technical-writer', 'não', 1)).error, 'profile')
  const removed = await place('technical-writer', false, 1)
  assert.deepEqual([removed.data.profile.enabled, removed.data.draftRevision], [false, 2])
  const without = (await ask('previewSelectedTeam', choice)).team.profiles
  assert.deepEqual(without.filter(p => !p.enabled).map(p => p.id), ['technical-writer'])
  assert.equal((await place('technical-writer', true, 2)).data.profile.enabled, true)
  assert.equal((await place('technical-writer', false, 3)).ok, true)
  const confirmation = { ...choice, draftRevision: 4, requestId: randomUUID() }
  assert.equal((await rpc('confirmProjects', { ...confirmation, draftRevision: 0 })).error, 'conflict')
  const [created, retried] = await Promise.all([
    ask('confirmProjects', confirmation), ask('confirmProjects', { ...confirmation, requestId: randomUUID() }),
  ])
  assert.deepEqual(created, retried)
  assert.equal(created.botId, '')
  assert.equal(created.profiles.find(p => p.id === 'technical-writer').enabled, false)
  assert.equal(created.targets[0].projectId, 'pr0')
  assert.deepEqual(created.profiles.find(p => p.id === 'developer').permissions, permissions)
  assert.equal((await ask('overview')).domains.length, 1)
  assert.equal((await rpc('saveSelectedProfile', edit)).error, 'conflict')
  // Em uma equipe já salva, a composição não muda por aqui.
  assert.equal((await rpc('saveContextualProfile', { domainId: created.id, revision: 1, profileId: 'researcher',
    requestId: randomUUID(), values: { ...values, enabled: false } })).error, 'profile')
  assert.equal((await ask('previewSelectedTeam', choice)).draftRevision, 0)

  const editExisting = { domainId: created.id, revision: 1, profileId: 'developer', requestId: randomUUID(),
    values: { ...values, esforco: 'low', mcp: [] } }
  const updated = await ask('saveContextualProfile', editExisting)
  assert.equal(updated.revision, 2)
  const previousProfile = created.profiles.find(profile => profile.id === 'developer')
  const revokedProfile = updated.profiles.find(profile => profile.id === 'developer')
  assert.deepEqual(previousProfile.mcpBindings, legacy.mcpBindings)
  assert.deepEqual(revokedProfile.mcp, [])
  assert.equal(revokedProfile.github_leitura, false)
  assert.notEqual(policyHash(previousProfile, created), policyHash(revokedProfile, updated))
  assert.equal(policyHash(previousProfile, created), policyHash({ ...previousProfile, esforco: 'low' }, created))
  assert.deepEqual(updated.draftProfiles, created.draftProfiles)
  assert.deepEqual(updated.routes, created.routes)
  assert.deepEqual(updated.settings, created.settings)
  assert.deepEqual(await ask('saveContextualProfile', editExisting), updated)
  assert.equal((await rpc('saveContextualProfile', { ...editExisting, requestId: randomUUID() })).error, 'conflict')
  // A pessoa pode marcar qualquer MCP do computador. As outras permissões não mudam.
  const linked = await ask('saveContextualProfile', { ...editExisting, revision: 2, requestId: randomUUID(),
    values: { ...editExisting.values, mcp: ['jira', 'GitHub'] } })
  const developer = linked.profiles.find(p => p.id === 'developer')
  assert.deepEqual(developer.mcp, ['jira', 'GitHub'])
  assert.equal(developer.github_leitura, true)
  assert.deepEqual(developer.permissions, permissions)
  assert.equal((await rpc('saveContextualProfile', { ...editExisting, revision: 3, requestId: randomUUID(),
    values: { ...editExisting.values, mcp: ['../fora'] } })).error, 'profile')
  assert.deepEqual(await ask('confirmProjects', { ...choice, teamId: created.id, revision: 3 }), linked)
})

test('setup: inventário real resolve sem projetos, um projeto, grupo e equipe existente; bots trazem motivos', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-setup-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const roots = ['dona/app', 'dona/bff', 'site'].map(path => join(folder, path))
  for (const path of roots) execFileSync('git', ['init', '-q', path])
  const f = inventory([])
  const base = join(folder, 'bots')
  const bots = [
    { id: 'dona', name: 'Dona', agent: 'claude' },
    { id: 'remote', name: 'Servidor Dona', agent: 'claude', server: { name: 'mac-mini' } },
  ]
  await mkdir(join(base, 'dona'), { recursive: true })
  await writeFile(join(base, 'dona', 'bot.json'), JSON.stringify(bots[0]))
  const handlers = new Map()
  const app = registerHandlers({ host: f.host, panels: { handle: (key, fn) => handlers.set(key, fn) } },
    { folder: join(folder, 'db'), local: f.read, base, read: async ([command]) => {
      if (command === 'list') return { bots }
      throw new Error('Operação real proibida no teste.')
    } })
  t.after(() => app.dispose())
  const rpc = (key, data = {}) => handlers.get(key)(data, { signal: AbortSignal.timeout(10000) })
  const ask = async (...args) => {
    const result = await rpc(...args)
    assert.equal(result.ok, true, args[0] + ' ' + result.error)
    return result.data
  }
  const step = async () => projectStep(await ask('projectSelection'))

  // Sem projetos
  assert.equal((await step()).plan.kind, 'none')
  // Um projeto
  const add = (path, i, groupId = null) => {
    const repo = { id: 'r' + i, path, kind: 'git', projectGroupId: groupId, projectGroupName: groupId ? 'Dona' : undefined }
    f.repos.push(repo)
    f.projects.push({ id: 'pr' + i, sourceRepoIds: [repo.id] })
    f.entries.push({ ...repo, hostId: 'local', name: path.split('/').at(-1) })
  }
  add(roots[2], 2)
  assert.equal((await step()).plan.kind, 'single')
  // Grupo: o projeto em foco sugere o grupo inteiro
  add(roots[0], 0, 'dona')
  add(roots[1], 1, 'dona')
  f.data['workspace.list'].workspaces[0].projectId = 'r1'
  const grouped = await step()
  assert.deepEqual(grouped.plan, { kind: 'group', key: 'group:dona', primaryId: 'pr1' })
  const choice = projectChoice(grouped.model, grouped.plan.key, grouped.plan.primaryId)
  assert.equal(planTeam(grouped.model, choice).kind, 'new')

  // Bots: um livre, o remoto explicado
  const roster = await ask('profiles')
  assert.deepEqual(roster.bots.map(bot => bot.id), ['dona'])
  assert.deepEqual(roster.skipped.map(row => [row.name, row.reason]), [['Servidor Dona', 'remote']])
  const bot = botStep({ roster, teamName: 'Dona' })
  assert.equal(bot.recommended.why, 'Mesmo nome')
  assert.equal(firstStep({ bots: bot }), 'bot')
  assert.equal(stepAfterBot({ plan: grouped.plan }), 'projects')

  // Equipe existente: confirmada uma vez, reaparece com o mesmo conjunto e é reutilizada
  const inventoryNow = await ask('projectSelection')
  const payload = { requestId: randomUUID(), name: 'Dona', groupId: 'dona', primaryId: 'pr1', teamId: null,
    projectIds: choice.projects.map(p => p.id),
    tokens: choice.projects.map(p => inventoryNow.projects.find(row => row.id === p.id).token) }
  const team = await ask('confirmProjects', payload)
  const again = await step()
  const reuse = planTeam(again.model, projectChoice(again.model, 'group:dona'))
  assert.equal(reuse.kind, 'reuse')
  assert.equal(reuse.team.id, team.id)
  assert.equal(reuse.team.botId, null)
  // O bot de outra equipe não fica livre para esta
  const busy = botStep({ roster, domains: [{ id: 'outra', name: 'Outra', botId: 'dona' }], teamName: 'Dona', ownId: team.id })
  assert.deepEqual(busy.available, [])
  assert.deepEqual(busy.ignored.map(row => row.reason), ['bound', 'remote'])

  // Os especialistas usam as contas do Orca: o Legion não pede chave de API
  assert.equal(handlers.has('providerReadiness'), false)
  // Sem bot não há conversa para abrir, nem conclusão esperando por Começar
  assert.equal((await rpc('openLeadChat', { domainId: team.id })).error, 'binding')
  assert.equal((await rpc('setupReady', { domainId: team.id })).error, 'binding')
  // Com o bot, a conclusão espera até Começar ou até a primeira entrega aberta pelo chat
  const bound = await ask('saveDomain', { domainId: team.id, revision: team.revision, patch: {}, botId: 'dona', requestId: randomUUID() })
  const start = async () => (await ask('overview')).domains[0].start
  assert.equal(await start(), null)
  await ask('setupReady', { domainId: team.id, existing: false })
  assert.deepEqual(await start(), { existing: false })
  await ask('setupStarted', { domainId: team.id })
  assert.equal(await start(), null)
  await ask('setupReady', { domainId: team.id, existing: true })
  assert.deepEqual(await start(), { existing: true })
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(folder, 'db', 'state.sqlite'))
  db.function('legion_targets_v2', () => 1)
  db.prepare("INSERT INTO jobs VALUES('entrega',?,?,'done',0,'{}','')").run(team.id, bound.revision)
  db.close()
  assert.equal(await start(), null)
})

test('API 1.11 distingue hosts indisponíveis sem perder a seleção local', async () => {
  const f = inventory(['/a', '/b'])
  const load = minor => selectionInventory(f.host, undefined, f.read, { major: 1, minor })
  const local = await load(10)
  f.data['workspace.list'].skippedHosts = [{ hostId: 'runtime:one', reason: 'timeout' }, { reason: 'offline' }]
  assert.deepEqual(await load(10), local)
  assert.deepEqual(await load(11), { ...local, status: 'partial', skippedHosts: ['timeout', 'offline'] })
  f.data['workspace.list'].workspaces[0].hostId = 'runtime:two'
  assert.equal((await load(11)).focusId, undefined)
})
