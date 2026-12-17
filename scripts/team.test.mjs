import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { activeRepository, matchingDraft, projectCoverage } from '../plugin/workspace.mjs'
import { compareProfile, registration, repositoriesFor } from '../plugin/review.mjs'

const { bots: roles } = JSON.parse(await readFile(new URL('../config.json', import.meta.url)))
const folder = join(homedir(), 'Workspace', 'Atlas')
const fields = { grupo: 'Atlas', workspace: '~/Workspace/Atlas', scope: 'group',
  ui: 'web', automacao: 'web', repos: 'api, mobile, web, api' }

test('registration reuses the scope and keeps the function specific to each role', () => {
  assert.deepEqual(repositoriesFor(fields), ['web', 'api', 'mobile'])
  assert.deepEqual(repositoriesFor({ ...fields, scope: 'single' }), ['web'])
  for (const role of roles) {
    const identity = registration(role, fields)
    assert.ok(identity.startsWith('Atlas · web, api, mobile'))
    assert.ok(identity.includes(role.funcao))
  }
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

test('resume requires one explicit scope match by local checkout path, including nested worktrees', async () => {
  const repo = { id: 'repo', path: join(folder, 'api') }
  const worktree = { hostId: 'local', repoId: repo.id, path: '/unrelated/worktree' }
  const read = async args => args[0] === 'worktree' ? { worktree } : { repos: [repo] }
  const active = await activeRepository(undefined, read)
  assert.equal(active, repo.path)
  const a = { id: 'A', fields }
  const b = { id: 'B', fields: { ...fields, workspace: folder + '-fork' } }
  assert.equal(matchingDraft([a, b], active), 'A')
  assert.equal(matchingDraft([b], active), null)
  assert.equal(matchingDraft([a, { id: 'C', fields }], active), null)
  assert.equal(matchingDraft([{ id: 'D', fields: { ...fields, scope: 'single' } }], active), null)
  worktree.hostId = 'paired'
  assert.equal(await activeRepository(undefined, read), null)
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
