import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chatSnapshot, render, respond } from '../plugin/chat.mjs'

const executionId = '212c8fd4-5d38-41c5-9a0e-c93cf2c6d127'
const revision = '123abc'.repeat(10)
const marker = 'sk-proj-' + 'a'.repeat(30)
const request = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params })
const domain = {
  id: 'domain-1', botId: 'bot-1', name: 'Legion local', workspace: '/Users/exemplo/secret-project',
  profiles: [{ id: 'planner', nome: 'Planner', soul: marker }, { id: 'developer', nome: 'Developer' }],
}
const job = {
  id: executionId, domainId: 'domain-1', botId: 'bot-1', state: 'blocked',
  request: { title: 'Compatibilidade de eventos', base: 'base privada' },
  createdAt: 1797400000000, version: 3, route: 'Complexa', routeVersion: 1, revision,
  events: [{ at: 1797400000800, message: 'evento privado' }],
  nodes: [
    { id: 'plano', type: 'task', profileId: 'planner', outputs: ['plano'], state: 'done', label: 'Planejar',
      result: { summary: 'Validado em leitura' }, attempts: [{ metrics: { inputTokens: 42, toolCalls: 0 } }] },
    { id: 'implementar', type: 'task', profileId: 'developer', state: 'failed', label: 'Implementar',
      result: { summary: 'Resposta do provedor: token=' + marker },
      attempts: [{ metrics: { outputTokens: 8 } }, { metrics: { outputTokens: 0 } }, {}] },
    { id: 'decisao', type: 'approval', state: 'decision', label: 'Aprovar', attempts: [] },
  ],
  artifacts: [{ stepId: 'plano', label: 'Parecer', revision, reference: 'https://example.invalid/?secret=' + marker }],
  decisions: [{ id: 'decision-1', stepId: 'decisao', question: 'Revisar a estratégia?', state: 'open', scope: 'escopo privado' }],
  approval: 'aprovação privada',
}
const fixture = () => chatSnapshot(structuredClone(job), structuredClone(domain))

test('projeção do chat preserva métricas observadas e omite dados fora do contrato', () => {
  const snapshot = fixture()
  assert.deepEqual(snapshot.usage, { attempts: 4, observedAttempts: 3, inputTokens: 42, outputTokens: 8, cacheTokens: null, toolCalls: 0 })
  assert.equal(snapshot.execution.updatedAt, job.events.at(-1).at)
  assert.equal(snapshot.steps[0].plan, true)
  assert.equal(snapshot.steps[1].summary, '')
  assert.deepEqual(snapshot.diagnostics, [{ stepId: 'implementar', state: 'failed', label: 'Falhou' }])
  assert.deepEqual(snapshot.evidence, [{ stepId: 'plano', label: 'Parecer', revision }])
  assert.deepEqual(snapshot.decisions, [{ id: 'decision-1', stepId: 'decisao', question: 'Revisar a estratégia?', state: 'open' }])
  assert.doesNotMatch(JSON.stringify(snapshot), /secret-project|base privada|evento privado|example\.invalid|sk-proj-|aprovação privada|escopo privado/)
  assert.throws(() => chatSnapshot(job, { ...domain, id: 'outro-dominio' }), /context/)
})

test('render e schema recusam campos extras, referências inválidas, credenciais e métricas forjadas', () => {
  for (const mutate of [
    snapshot => { snapshot.command = 'rm -rf' },
    snapshot => { snapshot.steps[0].summary = 'https://host.invalid/token' },
    snapshot => { snapshot.steps[0].summary = marker },
    snapshot => { snapshot.steps[0].summary = 'Linha\u0000 inválida' },
    snapshot => { snapshot.steps[1].id = snapshot.steps[0].id },
    snapshot => { snapshot.decisions[0].stepId = 'inexistente' },
    snapshot => { snapshot.usage.observedAttempts = 500 },
    snapshot => { snapshot.schema = 400 },
  ]) {
    const snapshot = fixture()
    mutate(snapshot)
    assert.throws(() => render(snapshot), /input/)
  }
  const result = render(fixture())
  assert.equal(result.content[0].type, 'text')
  assert.match(result.content[0].text, /Compatibilidade de eventos/)
  assert.match(result.content[0].text, /Revisar a estratégia/)
  assert.match(result.content[0].text, /chamadas: 0/)
  assert.doesNotMatch(result.content[0].text, /cache:/)
})

test('MCP anuncia somente ferramenta de leitura e uma UI sem acesso externo', async () => {
  const list = await respond(request(3, 'tools/list'))
  assert.equal(list.result.tools.length, 1)
  const tool = list.result.tools[0]
  assert.equal(tool.name, 'legion_execution')
  assert.equal(tool.annotations.readOnlyHint, true)
  const response = await respond(request(4, 'resources/read', { uri: tool._meta.ui.resourceUri }))
  const [resource] = response.result.contents
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  assert.match(resource.text, /ui\/message/)
  assert.match(resource.text, /event\.isTrusted/)
  assert.match(resource.text, /connect-src 'none'/)
  assert.match(resource.text, /<script>window\.legionI18n=/)
  assert.doesNotMatch(resource.text, /fetch\(|tools\/call|api\/|<script[^>]*src=/)
  assert.equal((await respond(request(5, 'resources/read', { uri: 'file:///secret' }))).error.code, -32002)
  assert.equal((await respond(request(6, 'tools/call', { name: 'approve', arguments: {} }))).error.code, -32602)
})

test('stdio responde em JSON-RPC, ignora notificações e recupera após protocolo inválido', () => {
  const script = fileURLToPath(new URL('../plugin/chat.mjs', import.meta.url))
  const fixtureRequests = [
    request(1, 'initialize', { protocolVersion: '2025-06-18' }),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    request(2, 'tools/call', { name: 'legion_execution', arguments: fixture() }),
    'linha inválida',
    'b'.repeat(262145),
    request(3, 'tools/call', { name: 'legion_execution', arguments: { id: executionId } }),
    request(4, 'ping'),
  ]
  const input = fixtureRequests.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join('\r\n') + '\r\n'
  const stdout = execFileSync(process.execPath, [script, '--stdio'], { encoding: 'utf8', cwd: '/tmp', input })
  const results = stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(results.map(reply => reply.id), [1, 2, null, null, 3, 4])
  assert.equal(results[0].result.protocolVersion, '2025-06-18')
  assert.deepEqual(results[1].result.structuredContent, fixture())
  assert.equal(results[2].error.code, -32700)
  assert.equal(results[3].error.code, -32700)
  assert.equal(results[4].result.isError, true)
  assert.deepEqual(results[5].result, {})
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 1)
})

test('MCP vinculado mantém consulta, separa cartão compacto e restringe abertura à UI', async () => {
  const {result:{tools}} = await respond(request(1,'tools/list'), 'bot')
  assert.deepEqual(tools.map(t => t.name), ['legion_execution','legion_documents','legion_open_document'])
  assert.deepEqual(tools[2]._meta.ui.visibility, ['app'])
  assert.ok(tools.every(t => t.annotations.readOnlyHint))
  const uri = tools[1]._meta.ui.resourceUri
  const {result:{contents:[card]}} = await respond(request(2,'resources/read',{uri}), 'bot')
  assert.equal(card.text.match(/>Visualizar</g).length,2)
  // O bloco de idioma embutido traduz com textContent: o cartão inteiro segue sem innerHTML.
  assert.match(card.text,/<script>window\.legionI18n=/)
  assert.doesNotMatch(card.text,/innerHTML|fetch\(|<details|ui\/message|fullscreen|<img/)
  assert.match(card.text,/isTrusted/)
  assert.match(card.text,/connect-src 'none'/)
  assert.equal((await respond(request(3,'resources/read',{uri}))).error.code,-32002)
})
