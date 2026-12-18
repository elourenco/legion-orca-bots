import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runWorker } from '../plugin/launch-worker.mjs'
import { modelRelay, providers } from '../plugin/launch-isolation.mjs'
import { prepareWorker, readWorkerLifecycle, readWorkerResult } from '../plugin/providers.mjs'

const exec = promisify(execFile)
const runner = fileURLToPath(import.meta.url)
const orca = '/Applications/Orca.app/Contents/Resources/bin/orca'
const models = { codex: 'gpt-6.2-sol', claude: 'claude-opus-5-5', antigravity: 'gemini-4-neon' }
const parse = source => { try { return JSON.parse(source) } catch { return undefined } }
const quote = value => `'${value.replaceAll("'", "'\\''")}'`
const expectedSummary = provider => `Resposta sintética confirmada para ${provider}.`
const fixtureCommand = (plan, runtimeId, outcome) => 'exec ' +
  [plan.executable, runner, '--terminal-fixture', plan.contextDir, runtimeId, outcome].map(quote).join(' ')

const jsonReply = data => ({ status: 200, type: 'application/json', body: JSON.stringify(data) })
const eventReply = rows => ({ status: 200, type: 'text/event-stream', body: rows.map(row =>
  (row.type ? `event: ${row.type}\n` : '') + `data: ${JSON.stringify(row)}\n\n`).join('') })

function codexReply(model, answer, stream) {
  const content = { type: 'output_text', text: answer, annotations: [] }
  const item = { type: 'message', id: 'msg_legion_fixture', role: 'assistant', status: 'completed', content: [content] }
  const response = { id: 'resp_legion_fixture', object: 'response', created_at: 1, model }
  const usage = { input_tokens: 4, input_tokens_details: { cached_tokens: 0 },
    output_tokens: 8, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 12 }
  const completed = { ...response, status: 'completed', output: [item], usage }
  if (!stream) return jsonReply(completed)
  return eventReply([
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', output_index: 0, content_index: 0, item_id: item.id, part: { ...content, text: '' } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: item.id, delta: answer, logprobs: [] },
    { type: 'response.output_text.done', output_index: 0, content_index: 0, item_id: item.id, text: answer, logprobs: [] },
    { type: 'response.content_part.done', output_index: 0, content_index: 0, item_id: item.id, part: content },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: completed },
  ].map((event, sequence_number) => ({ ...event, sequence_number })))
}

function claudeReply(model, answer, stream) {
  const message = { type: 'message', id: 'msg_legion_fixture', role: 'assistant', model, stop_sequence: null }
  const usage = { input_tokens: 4, output_tokens: 8, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  if (!stream) return jsonReply({ ...message, content: [{ type: 'text', text: answer }], stop_reason: 'end_turn', usage })
  return eventReply([
    { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } },
    { type: 'message_stop' },
  ])
}

function syntheticSuccess(provider, model, { route, stream }) {
  const answer = JSON.stringify({ outcome: 'succeeded', summary: expectedSummary(provider) })
  if (provider === 'codex') return codexReply(model, answer, stream)
  if (provider === 'claude') return route.includes('/count_tokens') ? jsonReply({ input_tokens: 4 }) : claudeReply(model, answer, stream)
  if (route.includes(':countTokens')) return jsonReply({ totalTokens: 4 })
  const content = { candidates: [{ index: 0, content: { role: 'model', parts: [{ text: answer }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 8, totalTokenCount: 12 }, modelVersion: model, responseId: 'legion-fixture' }
  if (route.includes('alt=sse')) return eventReply([content])
  return jsonReply(route.includes(':streamGenerateContent') ? [content] : content)
}

async function waitFor(check, timeout = 12000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    const result = await check()
    if (result) return result
    await delay(200)
  }
  throw new Error('Estado esperado não observado na instância temporária.')
}

async function terminalFixture(contextDir, expectedRuntime, expectedOutcome) {
  assert.ok(['succeeded', 'failed'].includes(expectedOutcome))
  const dataDir = process.env.ORCA_USER_DATA_PATH
  assert.match(dataDir, /^\/private\/tmp\/legion-providers-orca-[A-Za-z0-9]{6}\/profile$/)
  assert.equal(parse(await readFile(join(dataDir, 'orca-runtime.json'), 'utf8'))?.runtimeId, expectedRuntime)
  assert.ok(process.env.ORCA_TERMINAL_HANDLE)
  assert.ok(process.stdin.isTTY)
  const controller = new AbortController()
  for (const signal of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.once(signal, () => controller.abort())
  process.stdin.setRawMode(true)
  process.stdin.resume()
  let requestObserved = false
  try {
    const env = { ...process.env }
    for (const provider of Object.values(providers)) env[provider.key] = 'disposable-offline-placeholder'
    const result = await runWorker(contextDir, { env, signal: controller.signal,
      relayFactory: async ({ provider, model, secret, mcp, signal }) => {
        const isolated = await modelRelay({ provider, model, secret, mcp, signal, probe: true,
          probeResponse: expectedOutcome === 'succeeded' ? request => syntheticSuccess(provider, model, request) : undefined })
        return { ...isolated, close() { requestObserved = isolated.observed(); isolated.close() } }
      } })
    console.log(JSON.stringify({ fixture: 'provider', requestObserved, reportStatus: result.reportStatus, outcome: result.outcome }))
  } finally {
    process.stdin.setRawMode(false)
    process.stdin.pause()
  }
}

async function runtimeFixture({ repo, runtimeId, coordinator, command, terminals, plans, path }) {
  const [{ newDomain }, { Store }, { createExecution }, { bindItem, startWorker, observeWorker }] = await Promise.all([
    import('../plugin/domains.mjs'), import('../plugin/store.mjs'), import('../plugin/executions.mjs'), import('../plugin/runtime.mjs'),
  ])
  const provider = 'codex'
  const botId = 'legion-offline-fixture'
  const chatId = 'fixture-local-chat'
  const repository = basename(repo)
  const requested = await newDomain({ name: 'Legion Runtime Fixture', workspace: dirname(repo), repos: [repository] },
    { id: botId, name: 'Coordenador sintético', agent: 'claude' })
  const researcher = requested.profiles.find(profile => profile.id === 'researcher')
  assert.ok(researcher)
  Object.assign(researcher, {
    agente: provider, modelo: models[provider], esforco: 'medium', skills: [], mcp: [], tools: [], herdar_mcp: false,
    github_leitura: false, github_toolsets: '', soul: 'Analise somente a documentação sintética da fixture.',
    permissions: { paths: ['README.md'], commands: [], network: false, write: false },
  })

  const item = { number: 1, uid: 'runtime-fixture-item', status: 'in_progress', owner: { botId }, chat: { id: 'chat:' + chatId }, links: [] }
  const mocked = new Set()
  let attachment
  let observed
  async function call(args) {
    const [group, action, verb, value, ref] = args
    if (group === 'bot' && action === 'item' && verb === 'list' && args.includes('--here')) {
      mocked.add('item-list')
      return { botId, items: [structuredClone(item)] }
    }
    if (group === 'bot' && action === 'chats' && args.length === 2) {
      mocked.add('chats')
      return { chats: [{ id: 'chat:' + chatId, self: true, home: true, homeOf: 'owner' }] }
    }
    if (group === 'bot' && action === 'item' && ['show', 'link'].includes(verb)) {
      mocked.add('item-link-show')
      assert.equal(Number(value), item.number)
      if (verb === 'link') {
        assert.equal(ref, 'dispatch:' + attachment.dispatch.id)
        item.links.push({ kind: 'dispatch', ref: ref.slice('dispatch:'.length) })
      }
      return { item: structuredClone(item) }
    }
    assert.notEqual(group, 'bot', 'Uma chamada de bot escapou da fixture.')
    const from = group === 'orchestration' && ['run-create', 'task-create', 'dispatch'].includes(action)
      ? ['--from', coordinator] : []
    const response = await command(...args, ...from)
    if (group === 'terminal' && action === 'create') terminals.push(response.terminal.handle)
    if (group === 'orchestration' && action === 'dispatch') attachment = response
    if (group === 'orchestration' && action === 'worker-show') observed = response.dispatch
    return response
  }

  const store = new Store(':memory:')
  try {
    const domain = store.saveDomain(requested, randomUUID())
    const { id } = createExecution(store, { domainId: domain.id, domainRevision: domain.revision, requestId: randomUUID(),
      demand: { title: 'Esclarecer um fato do README sintético', stage: 'consulta', gap: true, repos: [repository] } })
    const bound = await bindItem(store, domain.id, id, item.number, call)
    const step = bound.nodes.find(node => node.id === 'esclarecer')
    assert.equal(step?.state, 'ready')
    const prepare = async specification => {
      const plan = await prepareWorker({ ...specification, env: { PATH: path, [providers[provider].key]: 'disposable-offline-placeholder' } })
      plans.push(plan)
      return { ...plan, command: fixtureCommand(plan, runtimeId, 'succeeded') }
    }
    let running
    try {
      running = await startWorker(store, domain.id, id, { stepId: step.id, version: bound.version }, { call, prepare })
    } catch (error) {
      const current = store.job(domain.id, id).nodes.find(node => node.id === step.id).attempts.at(-1)
      console.error(JSON.stringify({ fixture: 'legion-runtime', phase: current?.phase, error: error.message,
        attachmentFields: Object.keys(attachment?.dispatch || {}), observedFields: Object.keys(observed || {}),
        incarnation: Boolean(attachment?.dispatch?.process_incarnation) }))
      throw error
    }
    const attempt = running.nodes.find(node => node.id === step.id).attempts.at(-1)
    assert.equal(attempt?.state, 'running')
    assert.equal(attempt.contextOnly, true)
    assert.equal(attachment.dispatch.run_id, running.runId)
    assert.equal(attachment.dispatch.task_id, attempt.taskId)
    assert.equal(attachment.dispatch.assignee_handle, attempt.terminal)
    assert.equal(attachment.dispatch.process_incarnation, attempt.incarnation)
    assert.ok(attempt.incarnation)
    assert.equal(observed.processIncarnation, attempt.incarnation)
    await waitFor(async () => (await readWorkerLifecycle(attempt.contextDir)).status === 'stopped')
    const finished = await observeWorker(store, domain.id, id, { stepId: step.id, version: running.version, outcome: 'passed' }, { call })
    const completed = finished.nodes.find(node => node.id === step.id)
    assert.equal(finished.state, 'done')
    assert.equal(completed.result.outcome, 'passed')
    assert.equal(completed.result.summary, expectedSummary(provider))
    assert.equal(completed.attempts.at(-1).metrics.inputTokens, 4)
    assert.equal(completed.attempts.at(-1).metrics.outputTokens, 8)
    assert.equal(observed.status, 'completed')
    assert.deepEqual([...mocked].sort(), ['chats', 'item-link-show', 'item-list'])
    console.log(JSON.stringify({ fixture: 'legion-runtime', run: 'native', task: 'native', dispatch: 'native', incarnation: 'confirmed',
      state: finished.state, summary: completed.result.summary, metrics: completed.attempts.at(-1).metrics }))
  } finally {
    store.close()
  }
}

async function test(runtimeMode = false) {
  assert.equal(process.platform, 'darwin')
  const parent = await mkdtemp('/private/tmp/legion-providers-orca-')
  const home = join(parent, 'home')
  const profile = join(parent, 'profile')
  const repo = join(parent, 'checkout')
  const tmp = join(parent, 'tmp')
  const terminals = []
  const plans = []
  let runtime
  let runtimeClosed
  let runtimeId
  const destination = await new Promise((resolve, reject) => {
    const socket = createServer()
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address()
      socket.close(error => error ? reject(error) : resolve(port))
    })
  })
  const env = { HOME: home, PATH: process.env.PATH, LANG: 'C', SHELL: '/bin/sh', TMPDIR: tmp,
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ORCA_CLI_COMMAND: orca,
    ORCA_USER_DATA_PATH: profile, ORCA_SERVE_RUNTIME: 'orcad', ORCA_DISABLE_BUN_AOT_RUNTIME: '1', ORCA_INSTANCE_ID: parent.split('/').at(-1) }

  async function command(...args) {
    const { stdout } = await exec(orca, [...args, '--environment', 'local', '--json'], { cwd: repo, env, timeout: 12000 })
    const reply = parse(stdout)
    assert.equal(reply?._meta?.runtimeId, runtimeId, 'A CLI deve responder pela instância temporária.')
    assert.equal(reply?.ok, true, args.slice(0, 2).join(' '))
    return reply.result
  }
  async function terminal(title, startup) {
    const result = await command('terminal', 'create', '--worktree', 'path:' + repo, '--title', title,
      ...(startup ? ['--command', startup] : []))
    assert.match(result.terminal.handle, /^term_/)
    terminals.push(result.terminal.handle)
    return result.terminal.handle
  }

  try {
    await Promise.all([home, profile, repo, tmp].map(path => mkdir(path, { mode: 0o700 })))
    await exec('/usr/bin/git', ['init', '-q', '-b', 'main', repo], { env, cwd: parent })
    await writeFile(join(repo, 'README.md'), 'Arquivo sintético do checkout temporário.\n')
    await exec('/usr/bin/git', ['add', 'README.md'], { env, cwd: repo })
    await exec('/usr/bin/git', ['-c', 'user.email=offline-fixture@invalid', '-c', 'user.name=Offline fixture',
      'commit', '-qm', 'Fixture isolada'], { env, cwd: repo })
    runtime = spawn(orca, ['serve', '--port', String(destination), '--bind', '127.0.0.1', '--no-pairing',
      '--refuse-public', '--project-root', repo, '--json'], { env, cwd: parent, stdio: ['ignore', 'pipe', 'ignore'] })
    runtimeClosed = once(runtime, 'exit')
    let lines = ''
    runtime.stdout.on('data', chunk => { lines = (lines + chunk).slice(-16000) })
    const ready = await waitFor(() => lines.split('\n').map(parse).find(row => row?.type === 'orca_server_ready'))
    const descriptor = parse(await readFile(join(profile, 'orca-runtime.json'), 'utf8'))
    assert.equal(ready.runtimeId, descriptor.runtimeId)
    assert.equal(ready.boundEndpoint, `ws://127.0.0.1:${destination}`)
    assert.equal(ready.pairing.available, false)
    assert.ok(descriptor.transports.some(item => item.kind === 'unix' && item.endpoint.startsWith(profile + '/')))
    runtimeId = ready.runtimeId
    assert.deepEqual((await command('repo', 'list')).repos, [])
    assert.equal((await command('repo', 'add', '--path', repo)).repo.path, repo)
    const coordinator = await terminal('Coordenador sintético')
    if (runtimeMode) {
      await runtimeFixture({ repo, runtimeId, coordinator, command, terminals, plans, path: env.PATH })
      return
    }
    const run = await command('orchestration', 'run-create', '--objective', 'Prova offline dos provedores', '--from', coordinator, '--full')
    const runId = run.run?.id || run.runId
    assert.ok(runId)

    async function executeCase(provider, model, expectedOutcome) {
      const plan = await prepareWorker({ runId, workspace: repo, task: 'Teste de leitura offline da documentação local.',
        profile: { id: `offline-${provider}`, agente: provider, modelo: model, esforco: 'medium',
          soul: 'Use somente o conteúdo sintético da fixture.', herdar_mcp: false, github_leitura: false, github_toolsets: '',
          skills: [], mcp: [], tools: [], permissions: { paths: ['README.md'], write: false, network: false, commands: [] } },
        env: { PATH: env.PATH, [providers[provider].key]: 'disposable-offline-placeholder' } })
      plans.push(plan)
      const task = await command('orchestration', 'task-create', '--run', runId, '--task-title', provider + ' ' + expectedOutcome,
        '--spec', 'O supervisor usa relay sintético.', '--from', coordinator, '--full')
      const taskId = task.task?.id || task.taskId
      const target = await terminal(`Worker sintético ${provider}`, fixtureCommand(plan, runtimeId, expectedOutcome))
      await waitFor(async () => (await readWorkerLifecycle(plan.contextDir)).status === 'waiting')
      assert.equal(await readWorkerResult(plan.contextDir), null)
      const attachment = await command('orchestration', 'dispatch', '--run', runId, '--task', taskId,
        '--to', target, '--from', coordinator, '--full')
      assert.equal(attachment.injected, false)
      const dispatchId = attachment.dispatchId || attachment.dispatch?.id
      const ticket = (await command('orchestration', 'worker-show', '--dispatch', dispatchId, '--full')).dispatch
      assert.equal(ticket.taskId, taskId)
      assert.equal(ticket.runId, runId)
      assert.equal(ticket.assigneeHandle, target)
      await plan.arm({ taskId, dispatchId })
      const finished = await waitFor(async () => (await readWorkerLifecycle(plan.contextDir)).status === 'stopped')
      assert.equal(finished, true)
      const result = await readWorkerResult(plan.contextDir)
      assert.equal(result?.reportStatus, 'accepted', `${provider} ${expectedOutcome}`)
      assert.equal(result.outcome, expectedOutcome, `${provider}: ${result.summary}`)
      if (expectedOutcome === 'succeeded') {
        assert.equal(result.summary, expectedSummary(provider))
        assert.equal(result.usage?.inputTokens, 4)
        assert.equal(result.usage?.outputTokens, 8)
      } else {
        assert.match(result.summary, /provedor encerrou o turno/)
      }
      const observed = (await command('orchestration', 'worker-show', '--dispatch', dispatchId, '--full')).dispatch
      assert.equal(observed.status, expectedOutcome === 'succeeded' ? 'completed' : 'failed')
      assert.equal(observed.id, dispatchId)
      if (result.outcome === 'succeeded') {
        const messages = (await command('orchestration', 'inbox', '--terminal', 'run:' + runId, '--limit', '24', '--full')).messages
        const completion = messages.find(row => row.type === 'worker_done' && row.body === result.summary)
        assert.ok(completion, `${provider}: o resumo precisa chegar ao mailbox do coordenador`)
        const saved = completion.payload
        const payload = typeof saved === 'string' ? parse(saved) : saved
        assert.equal(completion.run_id, runId)
        assert.equal(payload?.dispatchId ?? payload?.dispatch_id, dispatchId)
        assert.equal(payload?.taskId ?? payload?.task_id, taskId)
        assert.equal(payload?.outcome, 'succeeded')
      }
      console.log(JSON.stringify({ provider, outcome: result.outcome, receivedSyntheticRequest: true, nativeDispatchFinished: true,
        ...(result.outcome === 'succeeded' ? { summary: result.summary, usage: result.usage } : {}) }))
    }
    for (const [provider, model] of Object.entries(models)) {
      for (const outcome of ['succeeded', 'failed']) await executeCase(provider, model, outcome)
    }
  } finally {
    if (runtimeId) {
      await Promise.allSettled(plans.map(plan => plan.cancel()))
      for (const target of terminals.reverse()) await command('terminal', 'close', '--terminal', target).catch(() => {})
    }
    if (runtime && runtime.exitCode === null && runtime.signalCode === null) runtime.kill('SIGTERM')
    if (runtimeClosed) {
      const killed = await Promise.race([runtimeClosed.then(() => true), delay(3000, false)])
      if (!killed) { runtime.kill('SIGKILL'); await runtimeClosed }
    }
    await Promise.allSettled(plans.map(plan => plan.cleanup()))
    await rm(parent, { force: true, recursive: true })
  }
}

if (process.argv[2] === '--terminal-fixture') await terminalFixture(process.argv[3], process.argv[4], process.argv[5])
else if (process.argv[2] === '--runtime') await test(true)
else if (process.argv.length === 2) await test()
else throw new Error('Use o modo padrão ou --runtime.')
