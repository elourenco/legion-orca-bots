import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { activeRepository, matchingDraft, projectCoverage } from '../plugin/workspace.mjs'
import { compareProfile, creationRequest, registration, repositoriesFor, summarizeAccess } from '../plugin/review.mjs'

const { bots: roles } = JSON.parse(await readFile(new URL('../config.json', import.meta.url)))
const folder = join(homedir(), 'Workspace', 'Atlas')
const fields = { grupo: 'Atlas', workspace: '~/Workspace/Atlas', scope: 'group',
  ui: 'web', automacao: 'web', repos: 'api, mobile, web, api' }

test('nenhum perfil nem skill fixa o inglês: o idioma vem do perfil ou do projeto', async () => {
  const root = new URL('../', import.meta.url)
  const files = [...roles.map(role => `bots/${role.chave}/SOUL.md`),
    ...new Set(roles.flatMap(role => role.skills).map(name => `skills/${name}/SKILL.md`))]
  for (const file of files) assert.doesNotMatch(await readFile(new URL(file, root), 'utf8'), /em ingl[eê]s/i, file)
  for (const role of roles) assert.doesNotMatch(role.funcao, /ingl[eê]s/i, role.chave)
  assert.match(await readFile(new URL('bots/technical-writer/SOUL.md', root), 'utf8'), /idioma definido nas instruções do perfil ou do projeto/)
})

test('registration reuses the scope and keeps the function specific to each role', () => {
  assert.deepEqual(repositoriesFor(fields), ['web', 'api', 'mobile'])
  assert.deepEqual(repositoriesFor({ ...fields, scope: 'single' }), ['web'])
  for (const role of roles) {
    const identity = registration(role, fields)
    assert.ok(identity.startsWith('Atlas · web, api, mobile'))
    assert.ok(identity.includes(role.funcao))
  }
})

test('the Lead request is a proposal with literal role settings and one shared scope', () => {
  const role = roles.find(r => r.chave === 'reviewer')
  const request = creationRequest(role, { ...fields, grupo: 'Atlas "Web"' })
  assert.match(request, /orca bot create --offer/)
  assert.match(request, /confira orca bot list/)
  const data = JSON.parse(request.split('\n').find(line => line.startsWith('{')))
  assert.equal(data.name, 'Atlas "Web" Reviewer')
  assert.deepEqual([data.agent, data.model, data.effort], [role.agente, role.modelo, role.esforco])
  assert.ok(data.purpose.includes('web, api, mobile'))
  assert.ok(data.purpose.includes(role.funcao))
  assert.ok(!data.purpose.includes(fields.workspace))
})

test('incomplete observations do not confirm the reference model or reasoning effort', () => {
  for (const role of roles) {
    const actual = { agent: role.agente, model: role.modelo, effort: role.esforco }
    assert.equal(compareProfile(role, actual), 'Conforme')
    assert.equal(compareProfile(role, { agent: role.agente }), 'Conferir no Orca')
    assert.equal(compareProfile(role, { ...actual, model: 'other' }), 'Divergente')
    assert.equal(compareProfile(role, { agent: 'other' }), 'Divergente')
  }
  const planner = roles.find(role => role.chave === 'planner')
  assert.equal(compareProfile(planner, { agent: 'codex', effort: 'medium' }), 'Divergente')
})

test('profile comparison accepts verified Orca catalog labels for their specific provider and model', () => {
  const cases = [
    ['planner', 'GPT-6.3-Astra'],
    ['developer', 'GPT-6.2-Sol'],
    ['orchestrator', 'Opus 5.5'],
    ['researcher', 'Gemini 4 Neon'],
  ]
  for (const [key, label] of cases) {
    const role = roles.find(role => role.chave === key)
    const actual = { agent: role.agente, model: label, effort: role.esforco }
    assert.equal(compareProfile(role, actual), 'Conforme')
    assert.equal(compareProfile(role, { ...actual, effort: '' }), 'Conferir no Orca')
    assert.equal(compareProfile(role, { ...actual, effort: 'wrong' }), 'Divergente')
    assert.equal(compareProfile(role, { ...actual, model: label + ' Plus' }), 'Divergente')
    assert.equal(compareProfile(role, { ...actual, agent: 'other' }), 'Divergente')
    assert.equal(compareProfile({ ...role, agente: 'other' }, { ...actual, agent: 'other' }), 'Divergente')
  }

  const planner = roles.find(role => role.chave === 'planner')
  const actual = { agent: 'codex', model: 'GPT-6.2-Sol', effort: planner.esforco }
  assert.equal(compareProfile(planner, actual), 'Divergente')
  const unknown = { agente: 'codex', modelo: 'gpt-7-luna', esforco: 'medium' }
  assert.equal(compareProfile(unknown, { agent: 'codex', model: 'GPT-7-Luna', effort: 'medium' }), 'Divergente')
  assert.equal(compareProfile(unknown, { agent: 'codex', model: 'gpt-7-luna', effort: 'medium' }), 'Conforme')
})

test('repository access counts confirmed, denied and pending observations separately', () => {
  assert.deepEqual(summarizeAccess([]), { confirmed: 0, denied: 0, pending: 0 })
  assert.deepEqual(summarizeAccess(['', '']), { confirmed: 0, denied: 0, pending: 2 })
  assert.deepEqual(summarizeAccess(['yes', 'no', 'yes', '']), { confirmed: 2, denied: 1, pending: 1 })
  assert.deepEqual(summarizeAccess(['no', 'no']), { confirmed: 0, denied: 2, pending: 0 })
})

test('resolve the workspace in focus by host identity even for an external worktree', async () => {
  const context = { workspaceId: 'identity:feature' }
  const worktree = { id: context.workspaceId, hostId: 'local', projectId: 'repo', path: '/external/feature' }
  const repo = { id: 'repo', hostId: 'local', path: join(folder, 'api') }
  const data = {
    'workspace.readContext': context, 'workspace.list': { workspaces: [worktree] },
    'project.list': { projects: [repo] },
  }
  const host = { call: async method => data[method] }
  const active = await activeRepository(host)
  assert.equal(active, repo.path)
  const a = { id: 'A', fields }
  const b = { id: 'B', fields: { ...fields, workspace: folder + '-fork' } }
  assert.equal(matchingDraft([a, b], active), 'A')
  assert.equal(matchingDraft([b], active), null)
  assert.equal(matchingDraft([a, { id: 'C', fields }], active), null)
  assert.equal(matchingDraft([{ id: 'D', fields: { ...fields, scope: 'single' } }], active), null)
  repo.path = join(folder + '-fork', 'api')
  assert.equal(matchingDraft([a, b], await activeRepository(host)), 'B')
  worktree.hostId = 'paired'
  assert.equal(await activeRepository(host), null)
  worktree.hostId = 'local'
  repo.hostId = 'paired'
  assert.equal(await activeRepository(host), null)
  repo.hostId = 'local'
  context.workspaceId = 'unknown'
  assert.equal(await activeRepository(host), null)
  data['workspace.readContext'] = null
  assert.equal(await activeRepository(host), null)
  await assert.rejects(activeRepository({ call: async () => { throw new Error('not_permitted') } }), /not_permitted/)
})

test('project discovery joins by path and source ID, never by a similar name or group', async () => {
  const repos = [
    { id: 'a', path: join(folder, 'web') },
    { id: 'b', path: join(folder, 'api') },
    { id: 'other', path: join(folder, 'another', 'web') },
  ]
  const projects = [
    { displayName: 'Web', sourceRepoIds: ['a'] },
    { displayName: 'Other Web', sourceRepoIds: ['other'] },
  ]
  const input = { workspace: folder, names: ['web', 'api', 'mobile', '../web'] }
  const read = async args => args[0] === 'repo' ? { repos } : { projects }
  assert.deepEqual(await projectCoverage(input, undefined, read), [
    'Projeto · Web', 'Sem projeto identificado', 'Pasta fora do inventário', 'Confira o caminho',
  ])
  projects.push({ displayName: 'Both', sourceRepoIds: ['a', 'b'] })
  assert.deepEqual((await projectCoverage(input, undefined, read)).slice(0, 2),
    ['Vários projetos no Orca', 'Projeto · Both'])
  await assert.rejects(projectCoverage(input, undefined, async () => ({})), /unavailable/)
})
