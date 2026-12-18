import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs, promisify } from 'node:util'
import { cliCommand, isolatedCommand, isolatedEnvironment } from '../plugin/launch-isolation.mjs'

const exec = promisify(execFile)
const { values } = parseArgs({ options: {
  orca: { type: 'string' }, codex: { type: 'string' }, claude: { type: 'string' }, agy: { type: 'string' },
} })
const orca = values.orca ?? 'orca'
const command = args => 'exec ' + args.map(value => "'" + value.replaceAll("'", "'\\''") + "'").join(' ')
const report = (kind, data) => console.log(JSON.stringify({ kind, ...data }))
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
const parse = value => {
  try { return JSON.parse(value) } catch { return undefined }
}

async function waitFor(read, limit = 6000) {
  const until = Date.now() + limit
  do {
    const result = await read()
    if (result) return result
    await delay(150)
  } while (Date.now() < until)
  throw new Error('O estado esperado não foi observado a tempo.')
}

function waitForExit(pid) {
  return waitFor(() => {
    try { process.kill(pid, 0); return false } catch (error) {
      if (error.code === 'ESRCH') return true
      throw error
    }
  })
}

async function portOnLoopback() {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  return address.port
}

// The fixtures neither load the plugin nor call a model. The optional authentic
// CLI runs behind an independent OS sandbox that refuses all network traffic.
const supervisor = `
const { existsSync, writeFileSync, readFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const options = JSON.parse(process.argv[2])
if (!process.stdin.isTTY || !process.env.ORCA_TERMINAL_HANDLE ||
    process.env.ORCA_USER_DATA_PATH !== options.profile) process.exit(2)
process.stdin.setRawMode(true)
process.stdin.resume()
process.stdin.on('data', () => {})
const record = (path, value) => writeFileSync(path, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
record(options.ready, { pid: process.pid, terminal: process.env.ORCA_TERMINAL_HANDLE })
console.log('LEGION_WORKER_WAITING')
const timer = setInterval(() => {
  if (!existsSync(options.arm)) return
  clearInterval(timer)
  const { taskId, dispatchId } = JSON.parse(readFileSync(options.arm, 'utf8'))
  const receipt = spawnSync(options.orca, [
    'orchestration', 'send', '--environment', 'local', '--type', 'worker_done',
    '--task-id', taskId, '--dispatch-id', dispatchId, '--outcome', 'succeeded',
    '--subject', 'Resultado da fixture', '--body-file', '-', '--json',
  ], { cwd: options.repository, env: process.env, input: 'Resultado simulado. Nenhum modelo foi iniciado.',
    encoding: 'utf8', timeout: 12000 })
  let response
  try { response = JSON.parse(receipt.stdout) } catch {}
  record(options.result, { ok: response?.ok === true, lifecycle: response?.result?.lifecycle, code: response?.error?.code })
  process.stdin.setRawMode(false)
  process.stdin.pause()
}, 100)
`

const wrapper = `
const { spawn } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { binary, sandbox, ready, mode, executable, args, cwd, env } = JSON.parse(process.argv[2])
const tui = mode === 'tui'
const arguments = tui ? ['--no-alt-screen', '--sandbox', 'read-only', '--ask-for-approval', 'never'] :
  ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '-']
const child = spawn(executable || '/usr/bin/sandbox-exec', args || ['-f', sandbox, binary, ...arguments], {
  cwd, env: env || process.env, detached: false, stdio: tui ? 'inherit' : ['pipe', 'inherit', 'inherit'],
})
writeFileSync(ready, JSON.stringify({ pid: child.pid, mode }), { mode: 0o600, flag: 'wx' })
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => child.kill(signal))
child.once('error', () => { process.exitCode = 2 })
child.once('exit', code => { process.exitCode = code || 0 })
`

async function main() {
  assert.equal(process.platform, 'darwin', 'Este teste usa o runtime Orca e Seatbelt no macOS.')
  for (const path of [values.codex, values.claude, values.agy].filter(Boolean)) {
    assert.ok(isAbsolute(path), 'Informe o caminho absoluto do binário nativo do provedor.')
  }
  const base = await mkdtemp('/private/tmp/legion-orca-')
  const home = join(base, 'home')
  const profile = join(base, 'profile')
  const repository = join(base, 'repo')
  const scratch = join(base, 'tmp')
  const fixture = join(base, 'supervisor.cjs')
  const launcher = join(base, 'wrapper.cjs')
  const codexHome = join(home, '.codex')
  const terminals = []
  const dispatches = []
  const termination = new AbortController()
  const interrupted = () => termination.abort()
  process.on('SIGINT', interrupted)
  process.on('SIGTERM', interrupted)
  let runtime
  let stopped
  let identity
  const env = {
    HOME: home, TMPDIR: scratch, SHELL: '/bin/sh', LANG: 'C',
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    ORCA_USER_DATA_PATH: profile, ORCA_SERVE_RUNTIME: 'orcad',
    ORCA_DISABLE_BUN_AOT_RUNTIME: '1', ORCA_INSTANCE_ID: base.split('/').at(-1),
  }
  async function cli(args, required = true, signal = termination.signal) {
    let raw
    try {
      raw = (await exec(orca, [...args, '--environment', 'local', '--json'], {
        cwd: repository, env, signal, encoding: 'utf8', timeout: 14000, maxBuffer: 1024 * 1024,
      })).stdout
    } catch (error) {
      if (!error.stdout) throw new Error(args.slice(0, 2).join(' ') + ': ' + (error.code ?? error.name))
      raw = error.stdout
    }
    const data = parse(raw)
    const projected = args[0] === 'orchestration' && !args.includes('--full')
    if ((data?.ok && !projected) || data?._meta?.runtimeId !== undefined) {
      assert.equal(data?._meta?.runtimeId, identity,
        args.slice(0, 2).join(' ') + ' ficou sem resposta do runtime descartável. ' + (data?.error?.code ?? 'resposta inválida'))
    }
    if (!data) throw new Error(args.slice(0, 2).join(' ') + ' devolveu resposta inválida.')
    if (required) assert.equal(data.ok, true, args.slice(0, 2).join(' ') + ': ' + (data.error?.code ?? 'falha'))
    return data
  }
  const terminalRecord = async handle => (await cli(['terminal', 'show', '--terminal', handle])).result.terminal
  async function createTerminal(title, startup) {
    const reply = await cli(['terminal', 'create', '--worktree', 'path:' + repository, '--title', title,
      ...(startup ? ['--command', startup] : [])])
    const terminal = reply.result.terminal.handle
    assert.match(terminal, /^term_/)
    terminals.push(terminal)
    return terminalRecord(terminal)
  }
  async function inspect(dispatchId) {
    const [full, concise] = await Promise.all([true, false].map(async expanded => (await cli([
      'orchestration', 'worker-show', '--dispatch', dispatchId, ...(expanded ? ['--full'] : []),
    ])).result))
    const { id, runId, taskId, status, assigneeHandle, processIncarnation } = full.dispatch
    assert.equal(concise.dispatchId, id)
    assert.equal(concise.runId, runId)
    assert.equal(concise.taskId, taskId)
    return {
      full: { id, runId, taskId, status, terminal: assigneeHandle, processIncarnation,
        workerTerminal: full.worker?.agentTerminalHandle, liveness: full.projection?.liveness?.verdict },
      concise: { id: concise.dispatchId, runId: concise.runId, taskId: concise.taskId,
        status: concise.status, terminal: concise.terminal },
    }
  }

  try {
    await Promise.all([home, profile, repository, scratch].map(path => mkdir(path, { mode: 0o700 })))
    await exec('git', ['init', '-q', '-b', 'main', repository], { env, cwd: base })
    await exec('git', ['-c', 'user.email=legion-fixture@invalid', '-c', 'user.name=Legion Fixture',
      'commit', '--allow-empty', '-qm', 'Fixture isolada'], { env, cwd: repository })
    await writeFile(fixture, supervisor, { mode: 0o600 })
    const port = await portOnLoopback()
    runtime = spawn(orca, ['serve', '--port', String(port), '--bind', '127.0.0.1', '--no-pairing',
      '--refuse-public', '--project-root', repository, '--json'], { env, cwd: base, stdio: ['ignore', 'pipe', 'ignore'] })
    stopped = once(runtime, 'exit')
    let output = ''
    runtime.stdout.on('data', chunk => { output = (output + chunk).slice(-8192) })
    const ready = await waitFor(() => output.split('\n').map(parse).find(row => row?.type === 'orca_server_ready'), 15000)
    const descriptor = await readJson(join(profile, 'orca-runtime.json'))
    assert.equal(ready.runtimeId, descriptor.runtimeId)
    assert.equal(ready.health.pid, descriptor.pid)
    assert.equal(ready.boundEndpoint, 'ws://127.0.0.1:' + port)
    assert.equal(ready.pairing.available, false)
    assert.ok(descriptor.transports.some(item => item.kind === 'unix' && item.endpoint.startsWith(profile + '/')))
    identity = ready.runtimeId
    assert.deepEqual((await cli(['repo', 'list'])).result.repos, [])
    assert.equal((await cli(['repo', 'add', '--path', repository])).result.repo.path, repository)
    assert.deepEqual((await cli(['repo', 'list'])).result.repos.map(repo => repo.path), [repository])
    report('runtime', { identity, endpoint: ready.boundEndpoint, pairing: false })

    const coordinator = await createTerminal('Coordenador de teste')
    const from = ['--from', coordinator.handle]
    const createdRun = (await cli(['orchestration', 'run-create', '--objective', 'Fixture Legion isolada', ...from, '--full'])).result
    const runId = createdRun.run?.id ?? createdRun.runId
    assert.ok(runId)
    const run = ['--run', runId]
    async function createTask(title) {
      const data = (await cli(['orchestration', 'task-create', ...run, '--task-title', title,
        '--spec', 'Fixture local para validar o protocolo, sem chamadas de modelo.', ...from, '--full'])).result
      const id = data.task?.id ?? data.taskId
      assert.ok(id)
      return id
    }
    async function startRaw(name) {
      const keyPrefix = String(terminals.length)
      const paths = Object.fromEntries(['ready', 'arm', 'result'].map(key => [key, join(base, keyPrefix + '-' + key + '.json')]))
      const terminal = await createTerminal(name, command([process.execPath, fixture,
        JSON.stringify({ ...paths, profile, repository, orca })]))
      let presence
      try { presence = await waitFor(() => readJson(paths.ready).catch(() => null)) }
      catch {
        const info = await cli(['terminal', 'show', '--terminal', terminal.handle], false).catch(error => ({ error }))
        throw new Error('A fixture do supervisor não iniciou. ' + (info.result?.terminal?.preview ?? info.error?.message ?? ''))
      }
      assert.equal(presence.terminal, terminal.handle)
      return { terminal, presence, paths }
    }
    const taskId = await createTask('Concluir despacho sintético')
    const raw = await startRaw('Supervisor sintético')
    const attempt = await cli(['orchestration', 'worker-start', ...run, '--task', taskId,
      '--terminal', raw.terminal.handle, ...from, '--timeout-ms', '6000', '--full'], false)
    assert.equal(attempt.error?.code, 'agent_unconfigured')
    async function attach(id, model, full) {
      const receipt = (await cli(['orchestration', 'dispatch', ...run, '--task', id,
        '--to', model.terminal.handle, ...from, ...(full ? ['--full'] : [])])).result
      const dispatchId = receipt.dispatch?.id ?? receipt.dispatchId
      assert.match(dispatchId, /^ctx_/)
      dispatches.push(dispatchId)
      assert.equal(receipt.injected, false)
      const identity = await inspect(dispatchId)
      assert.equal(identity.full.runId, runId)
      assert.equal(identity.full.taskId, id)
      assert.equal(identity.full.terminal, model.terminal.handle)
      assert.equal(identity.full.processIncarnation, model.terminal.ptyId + ':' + model.terminal.incarnationId)
      report('dispatch', { expanded: full, receiptKeys: Object.keys(receipt), ...identity })
      return dispatchId
    }
    const dispatchId = await attach(taskId, raw, true)
    await writeFile(raw.paths.arm, JSON.stringify({ taskId, dispatchId }), { mode: 0o600, flag: 'wx' })
    const done = await waitFor(() => readJson(raw.paths.result).catch(() => null), 14000)
    assert.equal(done.ok, true)
    assert.equal(done.lifecycle, 'completed')
    const final = await inspect(dispatchId)
    assert.equal(final.full.status, 'completed')
    report('completed', final)

    const cancelledTask = await createTask('Cancelar despacho sintético')
    const other = await startRaw('Supervisor a cancelar')
    const cancelled = await attach(cancelledTask, other, false)
    const guidance = await cli(['orchestration', 'send', ...run, '--to', 'dispatch:' + cancelled,
      ...from, '--type', 'question', '--delivery', 'immediate', '--subject', 'Fixture de orientação',
      '--body', 'Mensagem sintética.'], false)
    const fenced = (await cli(['orchestration', 'worker-stop', '--dispatch', cancelled, '--full'])).result
    assert.equal(fenced.processAction, 'none')
    process.kill(other.presence.pid, 0)
    const release = await cli(['orchestration', 'worker-release', '--dispatch', cancelled, '--full'], false)
    await cli(['terminal', 'close', '--terminal', other.terminal.handle], false)
    await waitForExit(other.presence.pid)
    report('cancelled', {
      guidance: guidance.error?.code ?? 'accepted', effectsApplied: guidance.error?.data?.effectsApplied,
      fence: fenced.state, processAction: fenced.processAction,
      release: release.result?.state ?? release.error?.code,
      releaseProcessAction: release.result?.processAction, processGone: true, ...await inspect(cancelled),
    })

    await writeFile(launcher, wrapper, { mode: 0o600 })
    async function probeWrapper(provider, mode, options, providerEnv) {
      const realTask = await createTask(provider + ' genuíno sem rede ' + mode)
      const proof = join(base, 'wrapper-' + provider + '-' + mode + '.json')
      const real = await createTerminal(provider + ' wrapper ' + mode, command([
        '/usr/bin/env', '-i', ...Object.entries(providerEnv).map(([key, value]) => key + '=' + value),
        process.execPath, launcher, JSON.stringify({ ...options, ready: proof, mode }),
      ]))
      const child = await waitFor(() => readJson(proof).catch(() => null))
      try { process.kill(child.pid, 0) } catch (error) {
        if (error.code !== 'ESRCH') throw error
        report('provider-wrapper', { provider, mode, code: 'exited_before_adoption' })
        return
      }
      const startAt = Date.now()
      const started = await cli(['orchestration', 'worker-start', ...run, '--task', realTask, '--terminal', real.handle,
        ...from, '--timeout-ms', '6000', '--full'], false)
      const nativeDispatch = started.result?.dispatchId ?? started.error?.data?.dispatchId
      if (nativeDispatch) dispatches.push(nativeDispatch)
      report('provider-wrapper', {
        provider, mode, durationMs: Date.now() - startAt, code: started.error?.code, state: started.result?.state,
        stage: started.result?.stage, blockedReason: started.result?.blockedReason, readyBy: started.result?.readyBy,
        ...(nativeDispatch ? await inspect(nativeDispatch) : {}),
      })
      if (nativeDispatch) await cli(['orchestration', 'worker-stop', '--dispatch', nativeDispatch, '--full'], false)
      await cli(['terminal', 'close', '--terminal', real.handle], false)
      await waitForExit(child.pid)
      report('provider-wrapper-exit', { provider, mode, processGone: true })
    }
    if (values.codex) {
      const binary = await realpath(values.codex)
      await mkdir(codexHome, { mode: 0o700, recursive: true })
      await writeFile(join(codexHome, 'config.toml'), `cli_auth_credentials_store = "file"
check_for_update_on_startup = false
[projects."${repository}"]
trust_level = "trusted"
[analytics]
enabled = false
`, { mode: 0o600 })
      const sandbox = join(base, 'codex.sb')
      await writeFile(sandbox, `(version 1)
(allow default)
(deny network*)
(deny file-read* file-write* (subpath "/Users"))
(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.security.agent"))
`, { mode: 0o600 })
      const providerEnv = { HOME: home, TMPDIR: scratch, PATH: env.PATH, CODEX_HOME: codexHome, TERM: 'xterm-256color' }
      const deny = `const s=require('node:net').connect(${port},'127.0.0.1');
        s.on('connect',()=>process.exit(2));s.on('error',e=>process.exit(['EPERM','EACCES'].includes(e.code)?0:3));`
      await exec('/usr/bin/sandbox-exec', ['-f', sandbox, process.execPath, '-e', deny], { cwd: repository, env: providerEnv })
      const version = (await exec('/usr/bin/sandbox-exec', ['-f', sandbox, binary, '--version'],
        { cwd: repository, env: providerEnv })).stdout.trim()
      assert.match(version, /^codex-cli /)
      report('cli', { version, networkDenied: true })
      for (const mode of ['tui', 'headless']) {
        await probeWrapper('codex', mode, { binary, sandbox }, providerEnv)
      }
    }
    for (const [provider, path] of [['claude', values.claude], ['antigravity', values.agy]]) {
      if (!path) continue
      const binary = await realpath(path)
      const state = join(base, 'provider-' + provider)
      const port = 9
      const relayEnv = await isolatedEnvironment({ state, provider, port, secret: 'fixture-only-synthetic-value' })
      const { bots } = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'))
      const { modelo, esforco } = bots.find(profile => profile.agente === provider)
      const invocation = cliCommand(provider, { modelo, esforco }, port)
      const [executable, args] = await isolatedCommand({
        sandbox: '/usr/bin/sandbox-exec', binary, session: repository, state, port: 0, provider, args: invocation.args,
      })
      assert.ok(!args[1].includes('(allow network-outbound'), 'A fixture não pode liberar egress.')
      report('cli', { provider, outboundDenied: true })
      await probeWrapper(provider, 'headless', { executable, args, cwd: repository, env: relayEnv },
        { HOME: home, TMPDIR: scratch, PATH: env.PATH, TERM: 'xterm-256color' })
    }
  } finally {
    const cleanup = new AbortController().signal
    if (identity) {
      for (const id of dispatches.reverse()) await cli(['orchestration', 'worker-stop', '--dispatch', id], false, cleanup).catch(() => {})
      for (const handle of terminals.reverse()) await cli(['terminal', 'close', '--terminal', handle], false, cleanup).catch(() => {})
    }
    if (runtime) {
      runtime.kill('SIGINT')
      if (await Promise.race([stopped, delay(5000, 'timeout')]) === 'timeout') {
        runtime.kill('SIGKILL')
        await stopped
      }
      report('shutdown', { exitCode: runtime.exitCode, signal: runtime.signalCode })
    }
    process.off('SIGINT', interrupted)
    process.off('SIGTERM', interrupted)
    await rm(base, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
