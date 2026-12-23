import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { newDomain } from '../plugin/domains.mjs'
import { claimStep, createExecution, policyHash } from '../plugin/executions.mjs'
import { inJob } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'
import { repositoryTargets } from '../plugin/targets.mjs'

test('revogar ferramenta de um binding MCP impede iniciar a etapa do snapshot anterior', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const base = await newDomain({ name: 'Runtime MCP', workspace: '/tmp/legion-fixtures', repos: ['api'] },
    { id: 'lead-runtime', name: 'Runtime Orchestrator', agent: 'claude' })
  const target = repositoryTargets(base)[0]
  const planner = base.profiles.find(profile => profile.id === 'planner')
  planner.mcp = ['Fixture']
  planner.mcpBindings = [{ name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id', transport: 'http',
    access: [{ targetKey: target.key, repo: target.alias, tools: ['lookup', 'get_details'] }] }]
  const domain = store.saveDomain(base, randomUUID())
  const { id } = createExecution(store, { domainId: domain.id, domainRevision: domain.revision,
    source: 'panel', requestId: randomUUID(), demand: { title: 'Revisar integração', stage: 'entrega', repos: ['api'] } })
  inJob(store, domain.id, id, job => {
    job.start = { id: randomUUID() }
    job.runId = 'run-runtime'
    job.state = 'running'
    job.chatId = randomUUID()
    job.item = { number: 1, uid: randomUUID() }
  })
  const current = store.domain(domain.id)
  current.profiles.find(profile => profile.id === 'planner').mcpBindings[0].access[0].tools = ['lookup']
  store.saveDomain(current, randomUUID())
  const job = store.job(domain.id, id)
  assert.throws(() => claimStep(store, domain.id, id, 'plano', ['/tmp/legion-fixtures/api'], job.version), /revoked/)
  assert.equal(store.job(domain.id, id).nodes.find(step => step.id === 'plano').attempts.length, 0)
})

test('mudanças de identidade e escopo MCP alteram a política, sem alterar snapshots sem bindings', async () => {
  const domain = await newDomain({ name: 'Runtime policy', workspace: '/tmp/legion-fixtures', repos: ['api'] },
    { id: 'lead-runtime', name: 'Runtime Orchestrator', agent: 'claude' })
  const profile = domain.profiles.find(profile => profile.id === 'planner')
  assert.equal(policyHash(profile, domain), policyHash({ ...profile, mcpBindings: [] }, domain))
  const bound = { ...profile, mcpBindings: [{ name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id',
    transport: 'http', access: [{ targetKey: repositoryTargets(domain)[0].key, repo: 'api', tools: ['lookup'] }] }] }
  for (const change of [
    binding => { binding.source = 'pending' }, binding => { binding.id = 'another-id' },
    binding => { binding.access[0].targetKey = 'project-' + 'a'.repeat(64) },
    binding => { binding.access[0].repo = 'mobile' }, binding => { binding.access[0].tools = ['get_details'] },
  ]) {
    const changed = structuredClone(bound)
    change(changed.mcpBindings[0])
    assert.notEqual(policyHash(bound, domain), policyHash(changed, domain))
  }
})

test('a última revisão de uma equipe excluída conserva o formato do histórico', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  for (const withSkills of [false, true]) {
    const base = await newDomain({ name: 'Histórico ' + Number(withSkills), workspace: '/tmp/legion-history', repos: ['api'] })
    const developer = base.profiles.find(p => p.id === 'developer')
    developer.mcp = ['Docs']
    developer.mcpBindings = [{ name:'Docs', id:'local-docs', host:'local', source:'orca', transport:'http' }]
    if (withSkills) developer.projectSkills = [{ targetKey:repositoryTargets(base)[0].key, skills:['research'] }]
    const saved = store.saveDomain(base, randomUUID())
    const deleted = store.deleteDomain({id:saved.id, revision:saved.revision, requestId:randomUUID()})
    assert.deepEqual(store.domain(saved.id, deleted.revision).profiles, saved.profiles)
    assert.deepEqual(store.domain(saved.id, saved.revision), saved)
  }
})
