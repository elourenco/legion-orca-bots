import assert from 'node:assert/strict'
import test from 'node:test'
import { botTools, mcpAccess, mcpInventory } from '../plugin/bot-tools.mjs'

const bot = { id: 'bot-local' }
const reader = (tools, servers = []) => {
  const calls = []
  const read = async (args, _signal, options) => {
    calls.push([args.join(' '), options?.timeout])
    return args[0] === 'mcp' ? { servers } : { own: [], inherited: [], hostMcpServers: false, problems: {}, ...tools }
  }
  return { read, calls }
}
const access = async (name, tools, servers) => mcpAccess(name, await botTools(bot, reader(tools, servers).read))

test('MCP do catálogo sem permissão no bot aparece como não entregue', async () => {
  const { read, calls } = reader({ own: [{ name: 'legion' }], inherited: [{ name: 'browser' }] }, [{ name: 'jira' }])
  const result = mcpAccess('jira', await botTools(bot, read))
  assert.equal(result.status, 'unavailable')
  assert.match(result.message, /não entrega jira a este bot/)
  // O Orca leva até 30 s para testar os servidores: o prazo comum de 12 s cortaria a resposta.
  assert.deepEqual(calls, [['bot tools --bot bot-local', 45000]])
})

test('diferencia entregue, sem login, com falha e sem confirmação', async () => {
  const own = [{ name: 'Jira' }]
  assert.equal((await access('jira', { own })).status, 'available')
  assert.equal((await access('jira', { inherited: own })).status, 'available')
  const signIn = await access('jira', { own, problems: { Jira: { kind: 'sign-in' } } })
  assert.equal(signIn.status, 'unavailable')
  assert.match(signIn.message, /entrar na conta/)
  assert.equal((await access('jira', { own, problems: { Jira: { kind: 'failed' } } })).status, 'error')
  assert.equal((await access('jira', { own, problems: { Jira: { kind: 'unconfirmed' } } })).status, 'unknown')
})

test('com os MCPs do computador liberados, só o que está no catálogo pode chegar ao bot', async () => {
  assert.equal((await access('jira', { hostMcpServers: true }, [{ name: 'jira' }])).status, 'unknown')
  assert.equal((await access('jira', { hostMcpServers: true }, [{ name: 'outro' }])).status, 'unavailable')
})

test('resposta sem as listas do bot não vira diagnóstico', async () => {
  await assert.rejects(access('jira', { own: undefined }), /unavailable/)
})

test('o inventário junta Orca, agente e bot, com a origem de cada MCP e sem o servidor do Legion', async () => {
  const tools = await botTools(bot, reader({ own: [{ name: 'legion' }, { name: 'interno' }], inherited: [{ name: 'figma' }],
    problems: { figma: { kind: 'sign-in' } } }).read)
  assert.deepEqual(mcpInventory(tools, ['jira']), [
    { name: 'jira', source: 'orca', access: 'missing' },
    { name: 'figma', source: 'agent', access: 'sign-in' },
    { name: 'interno', source: 'bot', access: 'delivered' },
  ])
})
