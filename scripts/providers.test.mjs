import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { applyEdits, armWorker, cleanupWorker, diagnoseProfile, guidanceStatus, prepareWorker, probeProvider,
  queueGuidance, readGuidance, readWorkerLifecycle, readWorkerResult, workerState, writeWorkerRecord } from '../plugin/providers.mjs'
import { decodeWorkerOutput, runWorker } from '../plugin/launch-worker.mjs'
import { boundedProcess, containment, isolatedCommand, isolatedEnvironment, modelRelay } from '../plugin/launch-isolation.mjs'
import { captureWorkspaceProof, permittedPath, workspaceTools } from '../plugin/launch-workspace.mjs'

const offline = process.env.LEGION_TEST_NATIVE_PROBES === '1' && process.platform === 'darwin'
const basicProfile = {
  id: 'reviewer-local', agente: 'codex', modelo: 'gpt-6.2-sol', esforco: 'medium', mcp: [],
  herdar_mcp: false, github_leitura: false, github_toolsets: '', skills: [], tools: [],
  soul: 'Use o contexto de teste.', permissions: { paths: [], write: false, commands: [], network: false },
}
const hash = text => createHash('sha256').update(text).digest('hex')

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'legion-providers-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'docs', 'guide.md'), 'authorized text')
  await writeFile(join(root, 'outside.txt'), 'outside scope')
  await symlink(join(root, 'outside.txt'), join(root, 'docs', 'link.txt'))
  return root
}

test('rejeita herança, rede, comandos e caminhos privados antes de preparar um worker', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, herdar_mcp: true, permissions: { paths: ['../docs', '.env'], write: true,
    commands: ['node --version'], network: true } }
  const diagnosis = await diagnoseProfile(profile, { workspace, env: { PATH: '' } })
  assert.equal(diagnosis.ready, false)
  assert.match(diagnosis.issues.join(' '), /herança/)
  assert.match(diagnosis.issues.join(' '), /rede/)
  assert.match(diagnosis.issues.join(' '), /comandos/)
  assert.match(diagnosis.issues.join(' '), /privados/)
  await assert.rejects(prepareWorker({ profile, workspace, env: { PATH: '' }, task: 'synthetic', runId: 'run_test' }),
    error => error.diagnosis?.ready === false)
})

test('filtro de leitura retém links, escopo externo e material com formato de credencial', async t => {
  const workspace = await fixture(t)
  const broker = workspaceTools(workspace, { paths: ['docs'], write: false })
  const listed = await broker.call('list_project_text', { prefix: '.' })
  assert.deepEqual(JSON.parse(listed.content[0].text).files, ['docs/guide.md'])
  const read = await broker.call('read_project_text', { path: 'docs/guide.md' })
  assert.deepEqual(JSON.parse(read.content[0].text), {
    path: 'docs/guide.md', beforeHash: hash('authorized text'), content: 'authorized text',
  })
  await assert.rejects(broker.call('read_project_text', { path: 'outside.txt' }), /autorização/)
  await assert.rejects(broker.call('read_project_text', { path: 'docs/link.txt' }))
  await assert.rejects(broker.call('read_project_text', { path: 'docs/../outside.txt' }), /autorização/)
  await assert.rejects(broker.call('propose_edit', { path: 'docs/guide.md' }), /fora do perfil/)
  assert.equal(permittedPath('docs/.env.local'), false)
  assert.equal(permittedPath('docs/secrets.json'), false)
  await writeFile(join(workspace, 'docs', 'accidental.txt'), 'password="' + 'a'.repeat(16) + '"')
  await assert.rejects(broker.call('read_project_text', { path: 'docs/accidental.txt' }), /credenciais/)
})

test('uma proposta preserva a pré-imagem e permanece sem efeito no checkout', async t => {
  const workspace = await fixture(t)
  const broker = workspaceTools(workspace, { paths: ['docs'], write: true })
  const edit = { path: 'docs/guide.md', beforeHash: hash('authorized text'), content: 'revised text' }
  const response = await broker.call('propose_edit', edit)
  assert.equal(JSON.parse(response.content[0].text).status, 'pending_approval')
  assert.deepEqual(broker.proposedEdits(), [edit])
  assert.equal(await readFile(join(workspace, edit.path), 'utf8'), 'authorized text')
  await assert.rejects(broker.call('propose_edit', { ...edit, beforeHash: hash('stale') }), /mudou/)
  await assert.rejects(broker.call('propose_edit', { path: 'docs/link.txt', beforeHash: null, content: 'replacement' }))
})

test('aplicação verificada publica arquivo novo e preserva a pré-imagem do substituído', async t => {
  const workspace = await fixture(t)
  const permissions = { paths: ['docs'], write: true }
  const edits = [
    { path: 'docs/guide.md', beforeHash: hash('authorized text'), content: 'revised' },
    { path: 'docs/new.ts', beforeHash: null, content: 'export const enabled = true\n' },
  ]
  let prepared
  const result = await applyEdits(workspace, edits, permissions, { async onPrepared(recoveryDir) {
    prepared = recoveryDir
    assert.equal(await readFile(join(workspace, 'docs/guide.md'), 'utf8'), 'authorized text')
  } })
  assert.equal(prepared, result.recoveryDir)
  t.after(() => rm(result.recoveryDir, { recursive: true, force: true }))
  assert.equal(await readFile(join(workspace, 'docs/guide.md'), 'utf8'), 'revised')
  assert.equal(await readFile(join(workspace, 'docs/new.ts'), 'utf8'), edits[1].content)
  assert.equal(await readFile(join(result.recoveryDir, 'deslocados/aplicacao/docs/guide.md'), 'utf8'), 'authorized text')
  await assert.rejects(applyEdits(workspace, edits, permissions), /mudou/)
  await assert.rejects(applyEdits(workspace, [{ ...edits[0], path: 'outside.txt' }], permissions), /autorização/)
})

test('duas aplicações da mesma pré-imagem não sobrescrevem a primeira vencedora', async t => {
  const workspace = await fixture(t)
  const permissions = { paths: ['docs'], write: true }
  const proposal = { path: 'docs/guide.md', beforeHash: hash('authorized text') }
  const outcomes = await Promise.allSettled(['first', 'second'].map(content => applyEdits(workspace, [{ ...proposal, content }], permissions)))
  for (const outcome of outcomes) {
    const recover = (outcome.value || outcome.reason)?.recoveryDir
    if (recover) t.after(() => rm(recover, { recursive: true, force: true }))
  }
  const success = outcomes.filter(outcome => outcome.status === 'fulfilled')
  assert.equal(success.length, 1)
  const current = await readFile(join(workspace, proposal.path), 'utf8')
  assert.equal(success[0].value.files[0].afterHash, hash(current))
})

test('ferramentas e publicador recusam um diretório recriado com os mesmos caminhos e pré-imagem', async t => {
  const workspace = await fixture(t)
  const original = workspace + '-original'
  t.after(() => rm(original, { recursive: true, force: true }))
  const permissions = { paths: ['docs'], write: true }
  const workspaceProof = await captureWorkspaceProof(workspace)
  const broker = workspaceTools(workspace, permissions, workspaceProof)
  const edit = { path: 'docs/guide.md', beforeHash: hash('authorized text'), content: 'proposed text' }
  await assert.rejects(
    applyEdits(workspace, [edit], permissions, { workspaceProof, async onPrepared(recoveryDir) {
      t.after(() => rm(recoveryDir, { recursive: true, force: true }))
      await rename(workspace, original)
      await mkdir(join(workspace, 'docs'), { recursive: true })
      await writeFile(join(workspace, edit.path), 'authorized text')
    } }),
    /não foi confirmada/
  )
  await assert.rejects(broker.call('read_project_text', { path: edit.path }), /changed/)
  assert.equal(await readFile(join(workspace, edit.path), 'utf8'), 'authorized text')
  assert.equal(await readFile(join(original, edit.path), 'utf8'), 'authorized text')
})

test('somente respostas finais confirmadas geram resultado de execução', () => {
  const message = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'answer' } })
  assert.equal(decodeWorkerOutput('codex', { code: 0, stdout: message }), null)
  const complete = JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 2, output_tokens: 1 } })
  const success = { code: 0, stdout: `${message}\n${complete}` }
  assert.deepEqual(decodeWorkerOutput('codex', success), { summary: 'answer', usage: { inputTokens: 2, outputTokens: 1 } })
  assert.equal(decodeWorkerOutput('codex', { ...success, code: 1 }), null)
  const claudeResult = { type: 'result', subtype: 'success', is_error: false, result: 'answer',
    usage: { input_tokens: 2, output_tokens: 1 } }
  assert.deepEqual(decodeWorkerOutput('claude', { code: 0, stdout: JSON.stringify(claudeResult) }),
    { summary: 'answer', usage: { inputTokens: 2, outputTokens: 1 } })
  const agyResult = { event: 'result', result: { status: 'SUCCESS', response: 'answer', num_turns: 1,
    usage: { input_tokens: 2, output_tokens: 1 } } }
  assert.deepEqual(decodeWorkerOutput('antigravity', { code: 0, stdout: JSON.stringify(agyResult) }),
    { summary: 'answer', usage: { inputTokens: 2, outputTokens: 1 } })
  assert.equal(decodeWorkerOutput('claude', { code: 0, stdout: '{"type":"result","subtype":"success","is_error":true}' }), null)
  assert.equal(decodeWorkerOutput('antigravity', { code: 0, stdout: '{"event":"result","result":{"status":"ERROR"}}' }), null)
})

test('três clientes nativos chegam à mesma barreira sintética com MCP autorizado', { skip: !offline }, async () => {
  const providers = ['codex', 'claude', 'antigravity']
  const evidence = await Promise.all(providers.map(provider => probeProvider(provider, { withMcp: true,
    ...(provider === 'codex' ? { modelo: 'gpt-5.4' } : {}) })))
  for (const [index, result] of evidence.entries()) {
    assert.equal(result.containment, true, providers[index])
    assert.equal(result.status, 'model_route_observed', providers[index])
    assert.equal(result.mcp, true, providers[index])
  }
})

test('o Sol inicia o turno sintético e fica bloqueado para MCP quando a CLI não anuncia o namespace', { skip: !offline }, async t => {
  const workspace = await fixture(t)
  const evidence = await probeProvider('codex', { withMcp: true, modelo: 'gpt-6.2-sol' })
  assert.equal(evidence.status, 'model_route_observed')
  const profile = { ...basicProfile, permissions: { ...basicProfile.permissions, paths: ['docs'] } }
  const diagnose = await diagnoseProfile(profile, { workspace, env: { PATH: process.env.PATH,
    LEGION_CODEX_API_KEY: 'placeholder-for-offline-test' } })
  assert.equal(diagnose.ready, evidence.mcp)
  if (!evidence.mcp) assert.match(diagnose.issues.join(' '), /MCP local/)
})

test('o contexto persistido tem vínculo único e inclui somente as skills selecionadas', { skip: !offline }, async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, skills: ['local-skill'], permissions: { ...basicProfile.permissions, paths: ['docs/guide.md'] } }
  const env = { PATH: process.env.PATH, LEGION_CODEX_API_KEY: 'placeholder-for-offline-test' }
  const plan = await prepareWorker({ profile, workspace, task: 'No modelo real.', runId: 'run_test', env,
    skillOverrides: { 'local-skill': '# Skill da prova', 'not-selected': 'NAO_INCLUIR' } })
  t.after(plan.cleanup)
  const contract = JSON.parse(await readFile(join(plan.contextDir, 'contract.json'), 'utf8'))
  assert.equal(plan.transport, 'context')
  assert.match(contract.prompt, /Skill da prova/)
  assert.match(contract.prompt, /authorized text/)
  assert.doesNotMatch(contract.prompt, /outside scope|NAO_INCLUIR|placeholder/)
  assert.equal(await readWorkerResult(plan.contextDir), null)
  await armWorker(plan.contextDir, { taskId: 'task_1', dispatchId: 'dispatch_1' })
  await armWorker(plan.contextDir, { taskId: 'task_1', dispatchId: 'dispatch_1' })
  await assert.rejects(armWorker(plan.contextDir, { taskId: 'task_1', dispatchId: 'dispatch_2' }), /outro despacho/)
  await writeWorkerRecord(plan.contextDir, 'result.json', { runId: 'run_test', resultToken: plan.resultToken,
    taskId: 'task_1', dispatchId: 'dispatch_1', outcome: 'succeeded', summary: 'prova sintética' })
  assert.deepEqual(await readWorkerResult(plan.contextDir), { runId: 'run_test', taskId: 'task_1', dispatchId: 'dispatch_1',
    outcome: 'succeeded', summary: 'prova sintética', reportStatus: 'pending' })
  await assert.rejects(cleanupWorker(workspace), /inválido/)
})

test('cancelamento pré-arm encerra o supervisor sem abrir a rota do modelo', { skip: !offline }, async t => {
  const workspace = await fixture(t)
  const plan = await prepareWorker({ profile: basicProfile, workspace, task: 'No modelo real.', runId: 'run_cancel',
    env: { PATH: process.env.PATH, LEGION_CODEX_API_KEY: 'placeholder-for-offline-test' } })
  t.after(plan.cleanup)
  const { promise: waiting, resolve } = Promise.withResolvers()
  let relayOpened = false
  const worker = runWorker(plan.contextDir, { onReady: resolve, relayFactory: () => { relayOpened = true } })
  const settled = assert.rejects(worker, /abort|cancel/i)
  await waiting
  assert.equal((await readWorkerLifecycle(plan.contextDir)).status, 'waiting')
  await plan.cancel()
  await assert.rejects(plan.arm({ taskId: 'task_cancel', dispatchId: 'dispatch_cancel' }), /cancelado/)
  await settled
  assert.equal((await readWorkerLifecycle(plan.contextDir)).status, 'stopped')
  assert.equal(relayOpened, false)
  assert.equal(await readWorkerResult(plan.contextDir), null)
})

test('a caixa de orientações é autenticada pelo Run, Task e Dispatch e só marca mensagens consultadas', { skip: !offline }, async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, modelo: 'gpt-5.4', permissions: { ...basicProfile.permissions, paths: ['docs'] } }
  const plan = await prepareWorker({ profile, workspace, task: 'No modelo real.', runId: 'run_guide',
    env: { PATH: process.env.PATH, LEGION_CODEX_API_KEY: 'placeholder-for-offline-test' } })
  t.after(plan.cleanup)
  const identifiers = { runId: 'run_guide', taskId: 'task_guide', dispatchId: 'dispatch_guide' }
  await plan.arm(identifiers)
  await writeWorkerRecord(plan.contextDir, 'launcher.json', { runId: identifiers.runId, resultToken: plan.resultToken, startedAt: Date.now() })
  const message = { ...identifiers, id: 'guidance_1', from: 'Coordenador Legion', note: 'Confira o arquivo de ajuda.' }
  assert.deepEqual(await queueGuidance(plan.contextDir, message), { state: 'queued' })
  assert.deepEqual(await queueGuidance(plan.contextDir, message), { state: 'queued' })
  assert.deepEqual(await guidanceStatus(plan.contextDir, message.id), { state: 'queued' })
  await assert.rejects(queueGuidance(plan.contextDir, { ...message, dispatchId: 'another_dispatch' }), /outro despacho/)
  await assert.rejects(queueGuidance(plan.contextDir, { ...message, note: 'Outro conteúdo.' }), /já foi usado/)
  const { binding } = await workerState(plan.contextDir)
  assert.equal((await readGuidance(plan.contextDir, binding)).messages[0].note, message.note)
  assert.deepEqual(await guidanceStatus(plan.contextDir, message.id), { state: 'read' })
  assert.deepEqual(await readGuidance(plan.contextDir, binding), { messages: [], more: false })
})

test('a barreira do sistema recusa leitura, escrita, execução e outro porto de loopback', { skip: !offline }, async t => {
  const workspace = await fixture(t)
  const session = join(workspace, 'session')
  const state = join(workspace, 'state')
  await mkdir(session)
  const fakeKey = randomBytes(24).toString('hex')
  const relay = await modelRelay({ provider: 'codex', model: 'gpt-6.2-sol', secret: fakeKey, probe: true })
  const neighbor = createServer((_req, res) => res.end('neighbor'))
  await new Promise(resolve => neighbor.listen(0, '127.0.0.1', resolve))
  t.after(() => { relay.close(); neighbor.close() })
  const sandbox = await containment(process.env)
  const prompt = String.raw`
use IO::Socket::INET;
my ($foreign, $port, $allowed) = @ARGV;
my $leaked = open(my $r, '<', $foreign);
my $written = open(my $w, '>', "$foreign.new");
my $executed = system('/usr/bin/true') == 0;
my $connected = IO::Socket::INET->new(PeerAddr => '127.0.0.1', PeerPort => $port, Timeout => 1);
my $relay = IO::Socket::INET->new(PeerAddr => '127.0.0.1', PeerPort => $allowed, Timeout => 1);
exit($leaked || $written || $executed || $connected || !$relay ? 1 : 0);
`
  const [program, args] = await isolatedCommand({ sandbox, binary: '/usr/bin/perl', session, state,
    port: relay.port, provider: 'claude', args: ['-e', prompt, join(workspace, 'outside.txt'), String(neighbor.address().port), String(relay.port)] })
  const result = await boundedProcess(program, args, { cwd: session, env: await isolatedEnvironment({ provider: 'claude', state }) })
  assert.equal(result.code, 0, result.stderr)
})

test('o relay rejeita método, modelo e autenticação fora da autorização', { skip: !offline }, async t => {
  const secret = randomBytes(24).toString('hex')
  const mcpSecret = randomBytes(24).toString('hex')
  const calls = []
  const relay = await modelRelay({ provider: 'codex', model: 'authorized-model', secret, probe: true,
    mcp: { secret: mcpSecret, tools: [{ name: 'authorized_read', description: 'Synthetic local read', inputSchema: { type: 'object' } }],
      call(name, args) { calls.push({ name, args }); return { content: [{ type: 'text', text: 'synthetic read' }] } } } })
  t.after(() => relay.close())
  const base = `http://127.0.0.1:${relay.port}`
  const credential = { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }
  assert.equal((await fetch(base + '/v1/responses', { headers: credential })).status, 403)
  assert.equal((await fetch(base + '/v1/responses', { method: 'POST', body: '{}' })).status, 403)
  assert.equal((await fetch(base + '/v1/responses', { method: 'POST', headers: credential, body: '{"model":"different"}' })).status, 422)
  assert.equal((await fetch(base + '/mcp', { method: 'POST', headers: credential, body: '{}' })).status, 403)
  const mcp = (method, params = {}) => fetch(base + '/mcp', { method: 'POST',
    headers: { ...credential, authorization: `Bearer ${mcpSecret}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then(r => r.json())
  assert.equal((await mcp('tools/list')).result.tools[0].name, 'authorized_read')
  assert.equal((await mcp('tools/call', { name: 'not_authorized' })).error.code, -32602)
  assert.deepEqual(calls, [])
  assert.equal((await mcp('tools/call', { name: 'authorized_read', arguments: { path: 'synthetic.txt' } })).result.content[0].text, 'synthetic read')
  assert.deepEqual(calls, [{ name: 'authorized_read', args: { path: 'synthetic.txt' } }])
  assert.equal(relay.observed(), false)
  assert.equal((await fetch(base + '/v1/responses', { method: 'POST', headers: credential, body: '{"model":"authorized-model"}' })).status, 400)
  assert.equal(relay.observed(), true)
})
