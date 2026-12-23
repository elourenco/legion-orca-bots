import test from 'node:test'
import assert from 'node:assert/strict'
import { mapLegacySelection, parseDomainFields, receiveBootstrap } from '../plugin/domain-editor.mjs'

test('create form preserves repository order, trims entries and accepts an unbound domain', () => {
  assert.deepEqual(parseDomainFields({ name: ' Atlas ', workspace: ' ~/Workspace/Atlas ',
    repos: 'atlas-mobile, atlas-api\natlas-mobile\n docs ' }), {
    parsed: { name: 'Atlas', workspace: '~/Workspace/Atlas', repos: ['atlas-mobile', 'atlas-api', 'docs'] },
    issues: [],
  })
  assert.deepEqual(parseDomainFields({ name: 'Átlas', workspace: '/tmp/atlas', repos: 'atlas-app', botId: 'lead' }), {
    parsed: { name: 'Átlas', workspace: '/tmp/atlas', repos: ['atlas-app'], botId: 'lead' },
    issues: [],
  })
})

test('create form rejects paths and identity values outside the domain contract', () => {
  for (const fields of [
    { name: '<img src=x>', workspace: '/a', repos: 'repo' },
    { name: 'Atlas', workspace: '../root', repos: 'repo' },
    { name: 'Atlas', workspace: '/a\n/b', repos: 'repo' },
    { name: 'Atlas', workspace: '/a', repos: '../repo' },
    { name: 'Atlas', workspace: '/a', repos: '/' },
  ]) assert.equal(parseDomainFields(fields).issues.length, 1)
})

test('legacy selection keeps exact inventory IDs and rejects missing, mismatched and reused bots', () => {
  const roles = [{ chave: 'orchestrator' }, { chave: 'developer' }, { chave: 'reviewer' }, { chave: 'researcher' }]
  const roster = [{ id: 'lead', name: 'Mesmo nome', role: 'orchestrator', agent: 'claude' },
    { id: 'other', name: 'Mesmo nome', role: null, agent: 'codex' }]
  const result = mapLegacySelection({
    orchestrator: 'lead',
    developer: 'other',
    reviewer: 'other',
    researcher: 'missing',
  }, roster, roles)
  assert.deepEqual(result.selection, { orchestrator: 'lead', developer: 'other' })
  assert.match(result.issues[0], /reviewer.*Cada cadastro/)
  assert.match(result.issues[1], /researcher.*fora do inventário/)
  assert.match(mapLegacySelection({ developer: 'lead' }, roster, roles).issues[0], /developer.*fora do inventário/)
})

test('bootstrap assembles exactly the declared number of bytes in worker order', async () => {
  const size = 384 * 1024 + 3
  const archive = Buffer.alloc(size, 42)
  archive[size - 1] = 99
  const indices = []
  const data = await receiveBootstrap({ token: 'test', size, count: 2 }, async ({ token, index }) => {
    assert.equal(token, 'test')
    indices.push(index)
    const start = index * 384 * 1024
    return archive.subarray(start, start + 384 * 1024).toString('base64')
  })
  assert.deepEqual(indices, [0, 1])
  assert.deepEqual(Buffer.from(data), archive)
})

test('bootstrap rejects malformed headers and incomplete data and respects cancellation', async () => {
  const failRead = () => { throw new Error('should not read') }
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 2 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: '', size: 4, count: 1 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 8 * 1024 * 1024 + 1, count: 30 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 1 }, () => '!!!!===='), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 3, count: 1 }, () => 'YQ=='), /expired/)
  const signal = AbortSignal.abort(new Error('cancelled'))
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 1 }, failRead, signal), /cancelled/)
})

// Setup v2 · situações do orquestrador
import { botChoices, ignoredReason, recommendBot } from '../plugin/domain-editor.mjs'
import { botStep, firstStep } from '../plugin/onboarding.mjs'

const dona = { id: 'dona', name: 'Dona', agent: 'claude', model: 'claude-opus-5-5' }
const helper = { id: 'helper', name: 'Assistente', agent: 'codex' }
const research = { id: 'research', name: 'Pesquisa', agent: 'antigravity' }

test('setup: nenhum bot livre explica por que cada bot ficou de fora', () => {
  const roster = {
    bots: [{ id: 'atlas-orq', name: 'Atlas Orq', agent: 'claude' }, { id: 'custom', name: 'Custom', agent: 'GPT CLI!' }],
    skipped: [
      { id: 'server', name: 'Servidor Dona', reason: 'remote' },
      { id: 'stale', name: 'Antigo', reason: 'metadata' },
      { id: 'twin', name: 'Gêmeo', reason: 'duplicate' },
      { id: 'other', name: 'Ignorado', reason: 'desconhecido' },
    ],
  }
  const domains = [{ id: 'atlas', name: 'Atlas', botId: 'atlas-orq' }, { id: 'dona', name: 'Dona', botId: null }]
  const step = botStep({ roster, domains, teamName: 'Dona', ownId: 'dona' })
  assert.deepEqual(step.available, [])
  assert.equal(step.pending, true)
  assert.equal(firstStep({ bots: step }), 'bot')
  assert.deepEqual(step.ignored.map(row => [row.name, ignoredReason(row)]), [
    ['Atlas Orq', 'já coordena a equipe Atlas. Exclua essa equipe para usar o bot aqui.'],
    ['Custom', 'o Orca informou um agente inválido (GPT CLI!)'],
    ['Servidor Dona', 'está em outro computador; o Legion só usa bots locais'],
    ['Antigo', 'o bot.json não confere com o cadastro do Orca'],
    ['Gêmeo', 'aparece mais de uma vez no Orca'],
  ])
  // The team that owns a bot still sees it as available.
  assert.deepEqual(botChoices({ bots: roster.bots, domains, ownId: 'atlas' }).available.map(bot => bot.id), ['atlas-orq'])
})

test('setup: aceita qualquer agente que o Orca saiba iniciar', () => {
  const grok = { id: 'capgemini', name: 'Capgemini', agent: 'grok' }
  const step = botStep({ roster: { bots: [grok, { id: 'oc', name: 'OC', agent: 'opencode2' }], skipped: [] }, teamName: 'Capgemini' })
  assert.deepEqual(step.available.map(bot => bot.id), ['capgemini', 'oc'])
  assert.deepEqual(step.ignored, [])
  assert.equal(step.recommended.bot, grok)
})

test('setup: um bot livre é pré-selecionado e o setup abre no Orquestrador para confirmar', () => {
  const step = botStep({ roster: { bots: [helper], skipped: [] }, teamName: 'Dona' })
  assert.equal(step.recommended.bot, helper)
  assert.equal(step.recommended.why, '')
  assert.equal(step.pending, false)
  assert.equal(firstStep({ bots: step }), 'bot')
})

test('setup: com vários bots recomenda o de mesmo nome ou o que já tem a skill Legion', () => {
  assert.deepEqual(recommendBot([helper, dona, research], 'dona '), { bot: dona, why: 'Mesmo nome' })
  assert.deepEqual(recommendBot([helper, dona], 'Dôna'), { bot: dona, why: 'Mesmo nome' })
  const skilled = { ...research, legion: true }
  assert.deepEqual(recommendBot([helper, skilled], 'Atlas'), { bot: skilled, why: 'Já tem a skill Legion' })
  assert.deepEqual(recommendBot([helper, { ...research, role: 'orchestrator' }], 'Atlas').why, 'Já tem a skill Legion')
  assert.deepEqual(recommendBot([helper, research], 'Atlas'), { bot: null, why: '' })
  const step = botStep({ roster: { bots: [helper, dona, research] }, teamName: 'Dona' })
  assert.equal(step.pending, true)
  assert.equal(step.recommended.bot, dona)
  assert.equal(firstStep({ bots: step }), 'bot')
})

test('setup: equipe existente com bot vinculado não pede outro bot', () => {
  const domains = [{ id: 'team-dona', name: 'Dona', botId: 'dona' }]
  const step = botStep({ roster: { bots: [dona, helper] }, domains, ownId: 'team-dona', boundId: 'dona' })
  assert.equal(step.bound, dona)
  assert.equal(step.pending, false)
  assert.equal(firstStep({ resume: domains[0], bots: step }), 'summary')
  const lost = botStep({ roster: { bots: [helper] }, domains, ownId: 'team-dona', boundId: 'dona' })
  assert.equal(lost.missing, true)
  assert.equal(lost.pending, true)
  assert.equal(firstStep({ resume: domains[0], bots: lost }), 'bot')
})

test('setup: bot com instruções próprias não é escolhido sozinho nem recomendado', () => {
  const personal = { ...dona, inUse: true }
  const step = botStep({ roster: { bots: [personal], skipped: [] }, teamName: 'Dona' })
  assert.deepEqual(step.available, [personal])
  assert.deepEqual(step.free, [])
  assert.equal(step.recommended.bot, null)
  assert.equal(firstStep({ bots: step }), 'bot')
  assert.equal(recommendBot([personal, helper], 'Dona').bot, helper)
})
