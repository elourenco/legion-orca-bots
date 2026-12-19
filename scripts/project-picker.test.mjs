import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjectSelection } from '../plugin/project-picker.mjs'

const atlasAPI = { id: 'api-atlas', name: 'api', root: '/code/Atlas/api', groupId: 'atlas', groupName: 'Atlas' }
const atlasApp = { id: 'app-atlas', name: 'app', root: '/code/Atlas/app', groupId: 'atlas' }
const borealAPI = { id: 'api-boreal', name: 'api', root: '/code/Boreal/api', groupId: 'boreal' }
const standalone = { id: 'solo', name: 'docs', root: '/outro local/docs', groupId: null }
const projects = [atlasAPI, atlasApp, borealAPI, standalone]
const ids = selection => selection.projects.map(project => project.id)

test('suggests the existing group by focused project ID and preserves avulsos', () => {
  const model = createProjectSelection({ projects, focusId: atlasApp.id })
  assert.equal(model.mode, 'group')
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, atlasApp.id])
  assert.equal(model.selection().groupId, 'atlas')
  assert.equal(model.selection().name, 'Atlas')
  assert.equal(model.groups.get('boreal').hasOfficialName, false)
  assert.equal(model.groups.get('boreal').name, 'Grupo de api')
  assert.deepEqual(model.sections.at(-1).projects, [standalone])
  assert.equal(model.groups.size, 2)

  const scalar = createProjectSelection({ projects, focusId: standalone.id })
  assert.deepEqual(ids(scalar.selection()), [standalone.id])
  assert.equal(scalar.selection().groupId, null)
})

test('requires a user choice without a known local focus', () => {
  for (const focusId of [undefined, '', 'inexistente']) {
    assert.deepEqual(ids(createProjectSelection({ projects, focusId }).selection()), [])
  }
  for (const status of ['ambiguous', 'remote', 'unavailable', 'empty']) {
    assert.deepEqual(ids(createProjectSelection({ projects, status, focusId: atlasAPI.id }).selection()), [], status)
  }
  assert.equal(createProjectSelection({ projects, status: 'partial', focusId: atlasAPI.id }).selection().groupId, 'atlas')
  assert.equal(createProjectSelection({ status: 'empty' }).options.size, 0)
})

test('preserves independent choices across modes and uses IDs for projects with the same name', () => {
  const model = createProjectSelection({ projects })
  model.selectGroup('group:atlas')
  model.setMode('multi')
  assert.deepEqual(ids(model.selection()), [])
  model.selectProject(atlasAPI.id)
  model.selectProject(borealAPI.id)
  model.selectProject(standalone.id)
  assert.equal(model.names.get('api'), 2)
  model.setMode('group')
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, atlasApp.id])
  model.selectProject(standalone.id)
  assert.deepEqual(ids(model.selection()), [standalone.id])
  model.setMode('multi')
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, borealAPI.id, standalone.id])
  assert.equal(model.selection().groupId, null)
  model.selectProject(atlasAPI.id)
  model.selectProject('inexistente')
  assert.deepEqual(ids(model.selection()), [borealAPI.id, standalone.id])
})

test('matches teams by exact project set and reports divergence separately', () => {
  const exactA = { id: 'team-a', name: 'Atlas', projectIds: [atlasApp.id, atlasAPI.id], groupId: 'atlas', primaryId: atlasAPI.id }
  const exactB = { id: 'team-b', name: 'Atlas Mobile', projectIds: [atlasAPI.id, atlasApp.id], groupId: null, primaryId: atlasApp.id }
  const changed = { id: 'team-c', name: 'Equipe antiga', projectIds: [atlasAPI.id], groupId: 'atlas', primaryId: atlasAPI.id }
  const foreign = { id: 'team-d', name: 'Outra API', projectIds: [borealAPI.id], groupId: 'boreal' }
  const model = createProjectSelection({ projects, teams: [exactA, changed, exactB, foreign], focusId: atlasAPI.id })
  assert.deepEqual(model.matchingTeams(), { exact: [exactA, exactB], changed: [changed] })
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, atlasApp.id])
  assert.equal(model.useSaved(changed), true)
  assert.deepEqual(ids(model.selection()), [atlasAPI.id])
  assert.deepEqual(model.matchingTeams(), { exact: [changed], changed: [] })
  model.setMode('group')
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, atlasApp.id])
})

test('does not restore a partial saved team with unavailable projects', () => {
  const changed = { id: 'team-a', projectIds: [atlasAPI.id, 'removido'], groupId: 'atlas' }
  const model = createProjectSelection({ projects, teams: [changed], focusId: atlasAPI.id })
  assert.deepEqual(model.matchingTeams(), { exact: [], changed: [changed] })
  assert.equal(model.useSaved(changed), false)
  assert.equal(model.mode, 'group')
  assert.deepEqual(ids(model.selection()), [atlasAPI.id, atlasApp.id])
})
