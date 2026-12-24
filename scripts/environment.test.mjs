import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createdForLegion, hasOwnIdentity } from '../plugin/bot-identity.mjs'
import { computer, fitProfiles, matchServers, modelSummary, profileGap } from '../plugin/environment.mjs'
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
  assert.deepEqual(adjusted, [{ id: 'planner', name: 'planner', reason: 'agent', from: 'codex', to: 'claude', model: 'claude-padrao' }])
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

// Catálogos no formato de `orca agent models`, na ordem em que o Orca lista.
const efforts = ['low', 'medium', 'high'].map(value => ({ value }))
const rows = (first, ...ids) => [first, ...ids].map(id => ({ id, label: id.toUpperCase(), efforts, isDefault: id === first }))
const catalogs = {
  claude: rows('claude-opus-5-5', 'claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6'),
  codex: rows('gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol'),
  antigravity: [...rows('gemini-4-neon', 'gemini-4-carbon', 'gemini-helium'), { id: 'gemini-pro-orchestrator', efforts: [] }],
}
const team = [
  profile('planner', 'codex', 'gpt-6.3-astra'), profile('developer', 'codex', 'gpt-6.2-sol'),
  profile('researcher', 'antigravity', 'gemini-4-neon'), profile('qa-engineer', 'antigravity', 'gemini-4-neon'),
  profile('reviewer', 'claude', 'claude-opus-5-5'), profile('product-designer', 'claude', 'claude-opus-5-5'),
]
const suggestion = (agents, models = catalogs) => {
  const machine = { agents, fallback: agents[0], servers: [], models: Object.fromEntries(agents.map(id => [id, models[id] ?? []])) }
  const { profiles } = fitProfiles(team, machine)
  for (const item of profiles) assert.equal(profileGap(item, machine), null, item.id)
  return Object.fromEntries(profiles.map(item => [item.id, item.modelo]))
}

test('com um provedor só, quem escreve, testa e revisa recebe modelos diferentes que existem no Orca', () => {
  for (const agent of Object.keys(catalogs)) {
    const picked = suggestion([agent])
    assert.equal(new Set([picked.developer, picked['qa-engineer'], picked.reviewer]).size, 3, agent)
    assert.notEqual(picked.developer, picked['product-designer'], agent)
    assert.equal(picked.researcher, catalogs[agent][0].id, agent)
    assert.ok(!Object.values(picked).includes('gemini-pro-orchestrator'))
  }
})

test('com dois provedores, quem verifica fica fora do provedor de quem escreveu', () => {
  assert.deepEqual(suggestion(['claude', 'codex']), { planner: 'gpt-6.3-astra', developer: 'gpt-6.2-sol', researcher: 'claude-opus-5-5',
    'qa-engineer': 'claude-opus-5-6', reviewer: 'claude-opus-5-5', 'product-designer': 'claude-opus-5-5' })
  const picked = suggestion(['codex', 'antigravity'])
  assert.deepEqual([picked['qa-engineer'], picked.reviewer], ['gemini-4-neon', 'gemini-4-carbon'])
})

test('modelo aposentado vira o mais novo da mesma família e o pacote fica como está quando existe', () => {
  assert.deepEqual(suggestion(['claude', 'codex', 'antigravity']), Object.fromEntries(team.map(item => [item.id, item.modelo])))
  const without = Object.fromEntries(Object.entries(catalogs).map(([id, list]) =>
    [id, list.filter(row => !['claude-opus-5-5', 'gpt-6.2-sol', 'gpt-6.3-astra'].includes(row.id))]))
  const picked = suggestion(['claude', 'codex', 'antigravity'], without)
  assert.deepEqual([picked.reviewer, picked.developer, picked.planner], ['claude-opus-5-6', 'gpt-6.1-sol', 'gpt-6.2-astra'])
})

test('o resumo agrupa os papéis por modelo e avisa quando o Orca não listou os modelos', async () => {
  const load = computer(async args => {
    if (args[0] === 'mcp') return { servers: [] }
    if (args[1] === 'installed') return { agents: [{ id: 'claude', default: true }, { id: 'codex' }, { id: 'amp' }] }
    if (args[3] !== 'claude') throw new Error('timeout')
    return { models: catalogs.claude }
  })
  const found = await load([...team, profile('extra', 'amp', '')])
  assert.deepEqual(found.unread, ['codex'])
  assert.deepEqual(modelSummary(team.filter(item => item.agente !== 'antigravity'), found), [
    { agent: 'codex', model: 'gpt-6.3-astra', ids: ['planner'], names: ['planner'] }, { agent: 'codex', model: 'gpt-6.2-sol', ids: ['developer'], names: ['developer'] },
    { agent: 'claude', model: 'CLAUDE-OPUS-5-5', ids: ['reviewer', 'product-designer'], names: ['reviewer', 'product-designer'] }])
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
