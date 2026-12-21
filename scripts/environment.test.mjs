import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createdForLegion, hasOwnIdentity } from '../plugin/bot-identity.mjs'
import { computer, fitProfiles, matchServers, profileGap } from '../plugin/environment.mjs'
import { mergeIntegrations } from '../plugin/mcp-list.mjs'
import { creationRequest } from '../plugin/review.mjs'

const profile = (id, agente, modelo, extra = {}) => ({ id, nome: id, agente, modelo, esforco: 'high', mcp: [],
  github_toolsets: '', ...extra })
const claude = [{ id: 'claude-padrao', isDefault: true, efforts: [{ value: 'low' }, { value: 'medium' }], defaultEffort: 'medium' }]

test('agente ausente vira o agente instalado, com o modelo e o esforço que ele aceita', () => {
  const machine = { agents: ['claude'], fallback: 'claude', servers: [], models: { claude } }
  const team = [profile('planner', 'codex', 'gpt'), profile('reviewer', 'claude', 'claude-padrao')]
  const { profiles, adjusted } = fitProfiles(team, machine)
  assert.deepEqual(profiles.map(p => [p.agente, p.modelo, p.esforco]), [['claude', 'claude-padrao', 'medium'], ['claude', 'claude-padrao', 'high']])
  assert.deepEqual(adjusted, [{ id: 'planner', name: 'planner', reason: 'agent', from: 'codex', to: 'claude' }])
  assert.equal(profileGap(team[0], machine), 'agent')
  assert.equal(profileGap(profile('x', 'claude', 'antigo'), machine), 'model')
})

test('sem leitura ou sem agente instalado, a equipe não é trocada', () => {
  const team = [profile('planner', 'codex', 'gpt')]
  for (const agents of [null, []]) {
    const result = fitProfiles(team, { agents, fallback: null, servers: null, models: {} })
    assert.equal(result.profiles[0].agente, 'codex')
    assert.deepEqual(result.adjusted, [])
  }
  assert.equal(profileGap(team[0], { agents: null, models: {} }), null)
})

test('só ficam marcados os MCPs sugeridos que existem, com o nome cadastrado pela pessoa', () => {
  assert.deepEqual(matchServers(['Sentry (leitura sob demanda)', 'context7', 'legion-context7', 'GA4'], ['sentry', 'context7', 'jira']), ['sentry', 'context7'])
  const team = [profile('researcher', 'claude', 'm', { mcp: ['GitHub', 'GA4'], github_toolsets: 'repos' })]
  const machine = servers => ({ agents: ['claude'], fallback: 'claude', servers, models: {} })
  assert.equal(fitProfiles(team, machine(['GitHub'])).profiles[0].github_toolsets, 'repos')
  const without = fitProfiles(team, machine(['jira'])).profiles[0]
  assert.deepEqual([without.mcp, without.github_toolsets], [[], ''])
})

test('a leitura do computador separa falha de vazio e reaproveita a resposta até pedirem de novo', async () => {
  let calls = 0
  let servers = { servers: [{ name: 'jira' }] }
  const load = computer(async args => {
    calls++
    if (args[0] === 'mcp') { if (!servers) throw new Error('timeout'); return servers }
    return args[1] === 'installed' ? { agents: [{ id: 'codex' }, { id: 'claude', default: true }] } : { models: claude }
  })
  const team = [profile('a', 'claude', 'm')]
  const first = await load(team)
  assert.deepEqual([first.agents, first.fallback, first.servers], [['codex', 'claude'], 'claude', ['jira']])
  const count = calls
  await load(team)
  assert.equal(calls, count)
  servers = null
  assert.equal((await load(team, undefined, { fresh: true })).servers, null)
})

test('o estado vindo do bot completa a lista do Orca sem trocar a origem', () => {
  assert.deepEqual(mergeIntegrations([{ name: 'jira', source: 'orca' }], [{ name: 'jira', source: 'orca', access: 'missing' },
    { name: 'figma', source: 'agent', access: 'delivered' }]), [
    { name: 'jira', source: 'orca', access: 'missing' }, { name: 'figma', source: 'agent', access: 'delivered' }])
})

test('bot novo ou criado pelo pedido do Legion não conta como em uso', async () => {
  const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'))
  const role = config.bots.find(bot => bot.chave === 'orchestrator')
  const request = creationRequest(role, { grupo: 'Dona', scope: 'group', ui: 'app', repos: '' }, { name: 'Dona' })
  const { purpose } = JSON.parse(request.split('\n').find(line => line.startsWith('{')))
  const created = `# Dona\n\n${purpose}\n\n## How I work\n\nI look at the project.\n`
  assert.equal(createdForLegion(created), true)
  assert.equal(hasOwnIdentity('Dona', created), false)
  assert.equal(hasOwnIdentity('Dona', '# Dona\n\nDescribe Dona here: what it is for, how it talks, and what it must never do.\n'), false)
  assert.equal(hasOwnIdentity('Dona', ''), false)
  assert.equal(hasOwnIdentity('Dona', '# Dona\n\nCuido da minha agenda.\n'), true)
})
