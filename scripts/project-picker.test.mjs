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

test('grupo sem nome no Orca usa a pasta que reúne todos os projetos dele', () => {
  const inside = (name, root) => ({ id: name, name, root, groupId: 'dona' })
  const named = (...projects) => createProjectSelection({ projects }).groups.get('dona')
  const group = named(inside('app', '/work/Dona/app'), inside('bff', '/work/Dona/bff'))
  assert.equal(group.name, 'Dona')
  assert.equal(group.hasOfficialName, false)
  assert.equal(named(inside('app', '/work/Dona/app'), inside('bff', '/outro/bff')).name, 'Grupo de app')
  assert.equal(named(inside('app', '/work/Dona/app')).name, 'Grupo de app')
  assert.equal(named(inside('app', '/app'), inside('bff', '/bff')).name, 'Grupo de app')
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

// Setup v2 · situações de projetos e equipe
import { planTeam, suggestProjects, teamName } from '../plugin/project-picker.mjs'
import { pickedChoice, projectChoice, projectStep, projectTab, stepAfterBot } from '../plugin/onboarding.mjs'

test('setup: sem projetos mostra como adicionar e um inventário indisponível pede nova verificação', () => {
  assert.deepEqual(suggestProjects(createProjectSelection({ status: 'empty' })), { kind: 'none', key: null, primaryId: '' })
  assert.equal(projectStep({ projects: [], teams: [], status: 'unavailable' }).plan.kind, 'unavailable')
  assert.equal(stepAfterBot({ plan: { kind: 'none' } }), 'projects')
  assert.equal(stepAfterBot({ plan: { kind: 'unavailable' } }), 'projects')
})

test('setup: um projeto é selecionado sem perguntar, mesmo sem foco', () => {
  for (const project of [standalone, atlasAPI]) {
    const model = createProjectSelection({ projects: [project], status: 'ambiguous' })
    const plan = suggestProjects(model)
    assert.equal(plan.kind, 'single')
    assert.equal(plan.primaryId, project.id)
    assert.equal(stepAfterBot({ plan }), 'team')
    const choice = projectChoice(model, plan.key, plan.primaryId)
    assert.deepEqual(choice.projects.map(p => p.id), [project.id])
    assert.equal(choice.groupId, project.groupId)
    assert.equal(planTeam(model, choice).kind, 'new')
  }
})

test('setup: sugere o grupo do projeto em foco com o principal, e as outras opções ficam como alternativa', () => {
  const model = createProjectSelection({ projects, focusId: atlasApp.id })
  const plan = suggestProjects(model)
  assert.deepEqual(plan, { kind: 'group', key: 'group:atlas', primaryId: atlasApp.id })
  const choice = projectChoice(model, plan.key, plan.primaryId)
  assert.deepEqual(choice.projects.map(p => p.id), [atlasAPI.id, atlasApp.id])
  assert.equal(choice.primaryId, atlasApp.id)
  assert.deepEqual([...model.options.keys()].filter(key => key !== plan.key), ['group:boreal', 'project:solo'])
  // An avulso in focus is suggested alone.
  assert.equal(suggestProjects(createProjectSelection({ projects, focusId: standalone.id })).key, 'project:solo')
  // Without a focus, a single group is still suggested; several options need a choice.
  assert.equal(suggestProjects(createProjectSelection({ projects: [atlasAPI, atlasApp] })).kind, 'group')
  assert.deepEqual(suggestProjects(createProjectSelection({ projects })), { kind: 'choice', key: null, primaryId: '' })
  // Depois do bot, o grupo sugerido ainda é conferido em Projetos. Trocar o bot no Resumo volta direto.
  assert.equal(stepAfterBot({ plan: { kind: 'choice' } }), 'projects')
  assert.equal(stepAfterBot({ plan }), 'projects')
  assert.equal(stepAfterBot({ plan, settled: true, ready: true }), 'summary')
  // Sem a equipe carregada (painel recriado), passa pela etapa Equipe antes do Resumo.
  assert.equal(stepAfterBot({ plan, settled: true }), 'team')
  assert.equal(stepAfterBot({ resume: { id: 'dona' } }), 'summary')
  // The focused project is the default primary, an explicit pick wins.
  assert.equal(projectChoice(model, 'group:atlas', atlasAPI.id).primaryId, atlasAPI.id)
  assert.equal(projectChoice(model, 'group:atlas', 'inexistente').primaryId, atlasApp.id)
  assert.equal(projectChoice(model, 'group:inexistente'), null)
})

test('setup: equipe existente com os mesmos projetos é reutilizada sem perguntar', () => {
  const saved = { id: 'team-a', name: 'Atlas', projectIds: [atlasApp.id, atlasAPI.id], groupId: 'atlas', primaryId: atlasAPI.id, botId: 'dona' }
  const model = createProjectSelection({ projects, teams: [saved], focusId: atlasApp.id })
  const choice = projectChoice(model, 'group:atlas')
  // The saved primary wins over the focused project.
  assert.equal(choice.primaryId, atlasAPI.id)
  assert.deepEqual(planTeam(model, choice), { kind: 'reuse', team: saved, exact: [saved], changed: [], name: 'Atlas 2' })
  const twin = { ...saved, id: 'team-b', name: 'Atlas Mobile', groupId: null }
  assert.equal(planTeam(createProjectSelection({ projects, teams: [saved, twin] }), choice).kind, 'choose')
  // Same group, different composition: update by default, keeping profiles.
  const older = { ...saved, projectIds: [atlasAPI.id] }
  assert.equal(planTeam(createProjectSelection({ projects, teams: [older] }), choice).kind, 'update')
})

test('setup: o nome da equipe nova vem do grupo, é válido e não repete um nome salvo', () => {
  assert.equal(teamName({ name: 'Atlas', projects: [atlasAPI, atlasApp] }), 'Atlas')
  assert.equal(teamName({ name: '', projects: [standalone] }), 'docs')
  assert.equal(teamName({ name: 'Atlas', projects: [] }, [{ name: 'atlas' }, { name: 'Atlas 2' }]), 'Atlas 3')
  assert.equal(teamName({ name: '<Produto> & Cia', projects: [] }), 'Produto Cia')
  assert.equal(teamName({ name: '---', projects: [] }), 'Equipe Legion')
})

test('setup: a aba Projetos combina projetos de grupos diferentes e escolhe o principal', () => {
  const model = createProjectSelection({ projects, focusId: atlasApp.id })
  assert.equal(pickedChoice(model, new Set()), null)
  // Inventory order, no group, the focused project as primary unless one is picked.
  const choice = pickedChoice(model, new Set([borealAPI.id, atlasApp.id]))
  assert.deepEqual(ids(choice), [atlasApp.id, borealAPI.id])
  assert.equal(choice.groupId, null)
  assert.equal(choice.key, null)
  assert.equal(choice.primaryId, atlasApp.id)
  assert.equal(pickedChoice(model, new Set([borealAPI.id, atlasApp.id]), borealAPI.id).primaryId, borealAPI.id)
  assert.equal(pickedChoice(model, new Set([borealAPI.id]), atlasApp.id).primaryId, borealAPI.id)
  assert.equal(planTeam(model, choice).kind, 'new')
  // A saved team with the same projects is reused, with its primary.
  const saved = { id: 't', name: 'Mista', projectIds: [atlasApp.id, borealAPI.id], groupId: null, primaryId: borealAPI.id }
  const withTeam = createProjectSelection({ projects, teams: [saved] })
  const again = pickedChoice(withTeam, new Set([atlasApp.id, borealAPI.id]))
  assert.equal(again.primaryId, borealAPI.id)
  assert.equal(planTeam(withTeam, again).kind, 'reuse')
})

test('setup: a etapa Projetos abre em Grupos, salvo projeto avulso ou nenhum grupo', () => {
  const model = createProjectSelection({ projects })
  assert.equal(projectTab(model, null), 'groups')
  assert.equal(projectTab(model, projectChoice(model, 'group:atlas')), 'groups')
  assert.equal(projectTab(model, projectChoice(model, 'project:solo')), 'projects')
  assert.equal(projectTab(createProjectSelection({ projects: [standalone] }), null), 'projects')
})
