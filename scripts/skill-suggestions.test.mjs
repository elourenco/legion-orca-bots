import assert from 'node:assert/strict'
import test from 'node:test'
import { catalog, newDomain, templates } from '../plugin/domains.mjs'
import { contextualProfile, contextualValues, newProfile, profileForExport, skillsForTarget, validateProfiles } from '../plugin/profiles.mjs'
import { skillSuggestions } from '../plugin/skill-suggestions.mjs'
import { repositoryTargets } from '../plugin/targets.mjs'

const domain = await newDomain({ name: 'Skills', workspace: '~/Workspace', repos: ['app', 'api'] })
const roles = await templates(domain)
const library = await catalog(domain)
const profile = id => domain.profiles.find(item => item.id === id)
const selected = (id, tags) => skillSuggestions(profile(id), roles, library, tags).map(row => row.name)

test('papel e stack restringem as sugestões sem editar o domínio nem remover skills compartilhadas', () => {
  const before = structuredClone(domain)
  for (const role of roles.filter(r => r.chave !== 'orchestrator')) {
    assert.ok(selected(role.chave, []).includes('legion-' + role.chave))
  }
  assert.ok(selected('qa-engineer', ['react-native','detox']).includes('detox-skill'))
  assert.ok(!selected('qa-engineer', ['react-native']).includes('detox-skill'))
  assert.ok(!selected('reviewer', ['detox']).includes('detox-skill'))
  assert.ok(selected('developer', ['web', 'vite']).includes('webapp-testing'))
  assert.ok(!selected('developer', ['backend','go']).includes('frontend-design'))
  assert.ok(!selected('qa-engineer', ['backend']).includes('webapp-testing'))
  assert.deepEqual(domain, before)
  assert.ok(profile('qa-engineer').skills.includes('webapp-testing'))
})

test('skills do domínio são consideradas por descrição, papel e stack, sem incluir entradas inválidas', () => {
  const entries = [
    { name:'local-api', description:'Revisão de serviços Golang', status:'available', override:true },
    { name:'local-qa', description:'Testes de React Native', status:'available', override:true },
    { name:'bad', description:'Revisão Go', status:'invalid', override:true },
  ]
  const custom = { ...profile('reviewer'), id:'review-mobile' }
  const names = (p, stack) => skillSuggestions(p, roles, entries, stack).map(row => row.name)
  assert.deepEqual(names(custom, ['go']), ['local-api'])
  assert.deepEqual(names(profile('qa-engineer'), ['go']), [])
  assert.deepEqual(names(profile('qa-engineer'), ['react-native']), ['local-qa'])
  assert.deepEqual(names(custom, []), [])
})

test('skills de projeto usam identidade e união sem duplicatas, sobrevivem à edição contextual e não vazam na cópia', () => {
  const [app,api] = repositoryTargets(domain)
  const qa = structuredClone(profile('qa-engineer'))
  qa.projectSkills = [{targetKey:app.key, skills:['detox-skill','qa-report']}]
  const edited = contextualProfile(qa, { ...contextualValues(qa), esforco:'low' })
  assert.deepEqual(skillsForTarget(edited, app), [...qa.skills, 'detox-skill'])
  assert.deepEqual(skillsForTarget(edited, { ...api, alias:app.alias }), qa.skills)
  assert.deepEqual(skillsForTarget(edited), qa.skills)
  assert.equal(newProfile('copy', qa).projectSkills, undefined)
  assert.equal(profileForExport(qa).profile.projectSkills, undefined)
  assert.deepEqual(validateProfiles([profile('orchestrator'), qa]), [])
  qa.projectSkills.push(qa.projectSkills[0])
  assert.match(validateProfiles([profile('orchestrator'), qa]).join(' '), /skills por projeto/)
})
