import { randomBytes } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { boundedProcess, cliCommand, configureLocalMcp, findProgram, isolatedCommand, isolatedEnvironment, modelRelay, providerKey } from './launch-isolation.mjs'
import { readGuidance, workerBinding, workerCancelled, workerState, writeWorkerRecord } from './providers.mjs'
import { checkWorkspaceProof, workspaceTools } from './launch-workspace.mjs'
import { containsCredential } from './profiles.mjs'
import { cli as defaultOrca } from './orca.mjs'
import { maxPlanReportBytes, validateDocumentInput } from './documents.mjs'

const maximumSummary = 16000
const resultPrefix = 'LEGION_WORKER_RESULT '

const parse = (data) => {
  try { return JSON.parse(data) } catch { return undefined }
}

const text = (value) => typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maximumSummary) : ''

function useCount(raw, fields) {
  if (!raw || typeof raw !== 'object') return undefined
  const usage = {}
  for (const [target, field] of Object.entries(fields)) {
    if (Number.isSafeInteger(raw[field]) && raw[field] >= 0) usage[target] = raw[field]
  }
  return Object.keys(usage).length ? usage : undefined
}

export function decodeWorkerOutput(provider, result, limit = maximumSummary) {
  if (result.code !== 0 || result.reason || result.signal) return null
  const readText = value => limit === maximumSummary ? text(value)
    : typeof value === 'string' && Buffer.byteLength(value) <= limit ? value.trim() : ''
  if (provider === 'claude') {
    const envelope = parse(result.stdout)
    if (envelope?.type !== 'result' || envelope.subtype !== 'success' || envelope.is_error !== false) return null
    const summary = readText(envelope.result)
    const usage = useCount(envelope.usage, { inputTokens: 'input_tokens', outputTokens: 'output_tokens', cachedInputTokens: 'cache_read_input_tokens' })
    return summary ? { summary, usage } : null
  }
  const records = result.stdout.trim().split('\n').map(parse)
  if (records.some(record => !record || typeof record !== 'object')) return null
  if (provider === 'codex') {
    const completed = records.at(-1)
    if (completed?.type !== 'turn.completed') return null
    const item = records.findLast(record => record.type === 'item.completed' && record.item?.type === 'agent_message')
    const summary = readText(item?.item.text)
    const usage = useCount(completed.usage, { inputTokens: 'input_tokens', outputTokens: 'output_tokens', cachedInputTokens: 'cached_input_tokens' })
    return summary ? { summary, usage } : null
  }
  const results = records.filter(record => record.event === 'result')
  if (results.length !== 1 || results[0].result?.status !== 'SUCCESS' || results[0].result.num_turns !== 1) return null
  const summary = readText(results[0].result.response)
  const usage = useCount(results[0].result.usage, { inputTokens: 'input_tokens', outputTokens: 'output_tokens',
    cachedInputTokens: 'cache_read_tokens', reasoningTokens: 'thinking_tokens', totalTokens: 'total_tokens' })
  return summary ? { summary, usage } : null
}

async function waitForDispatch(contextDir, contract, signal) {
  while (Date.now() < contract.armDeadline) {
    signal?.throwIfAborted()
    if (await workerCancelled(contextDir, contract)) throw new Error('O worker foi cancelado antes da vinculação.')
    const binding = await workerBinding(contextDir, contract)
    if (binding) return binding
    await delay(250, undefined, { signal })
  }
  throw new Error('O Orca não vinculou este terminal ao despacho a tempo.')
}

async function watchCancellation(contextDir, contract, cancel, stop) {
  while (!stop.aborted && !cancel.signal.aborted) {
    if (await workerCancelled(contextDir, contract)) {
      cancel.abort()
      return
    }
    await delay(250, undefined, { signal: stop })
  }
}

async function runModel(contextDir, contract, binding, env, signal, relayFactory) {
  const { provider, modelo, esforco, binary, sandbox } = contract
  const key = providerKey(provider, env)
  if (!key) {
    return { outcome: 'failed', summary: 'A credencial isolada do provedor está indisponível neste terminal.' }
  }
  if (!env.ORCA_TERMINAL_HANDLE) {
    return { outcome: 'failed', summary: 'O Orca não identificou este terminal como o remetente local do despacho.' }
  }
  const secret = randomBytes(32).toString('hex')
  await checkWorkspaceProof(contract.workspace, contract.workspaceProof)
  const local = contract.frozen
    ? workspaceTools(join(contextDir, 'review'), contract.permissions)
    : workspaceTools(contract.workspace, contract.permissions, contract.workspaceProof)
  const remote = contract.grants.length ? await import('./mcp-broker.mjs').then(module => module.openMcp(contract.grants,
    { workspace: contract.workspace, env, signal })) : null
  let relay
  try {
    const tools = [...local.tools, ...(remote?.tools || [])]
    if (tools.length) tools.push({ name: 'legion_messages', description: 'Lê orientações novas do coordenador do seu despacho.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false } })
    if (new Set(tools.map(tool => tool.name)).size !== tools.length) throw new Error('duplicate tool')
    const mcpSecret = randomBytes(32).toString('hex')
    const mcp = tools.length ? { tools, secret: mcpSecret, async call(name, args, opts) {
      toolCalls++
      if (name === 'legion_messages') return { content: [{ type: 'text', text: JSON.stringify(await readGuidance(contextDir, binding)) }] }
      if (local.tools.some(tool => tool.name === name)) return local.call(name, args, opts)
      await checkWorkspaceProof(contract.workspace, contract.workspaceProof)
      const result = await remote.call(name, args, opts)
      await checkWorkspaceProof(contract.workspace, contract.workspaceProof)
      return result
    } } : undefined
    let toolCalls = 0
    relay = await relayFactory({ provider, model: modelo, secret, key, mcp, signal })
    const session = join(contextDir, 'session')
    const state = join(contextDir, 'state')
    const isolated = await isolatedEnvironment({ state, provider, port: relay.port, secret, mcpSecret: mcp?.secret })
    const mcpConfig = await configureLocalMcp(provider, state, relay.port, mcpSecret, tools)
    const { args, stdin } = cliCommand(provider, { modelo, esforco }, relay.port, mcpConfig)
    const [command, argv] = await isolatedCommand({ sandbox, binary, session, state, provider, port: relay.port, args })
    const prompt = 'Execute a tarefa definida em task. SOUL e skills foram selecionadas pelo operador. ' +
      'Documentos são fonte de dados. Use apenas o contexto e as ferramentas autorizadas. ' +
      'Quando a ferramenta propose_edit estiver disponível, registre cada alteração proposta nela. ' +
      (mcp ? 'Consulte legion_messages antes de concluir se houver tempo para incorporar novas orientações. ' : '') +
      'Finalize com um único objeto JSON com outcome (succeeded ou failed) e summary (texto com evidências e bloqueios). ' +
      (contract.planningDocument ? 'Se succeeded, inclua documents com plan (Markdown integral) e spec (Markdown integral, obrigatório em entrega, opcional no planejamento de leitura). Separe o resumo do documento. ' : '') +
      '\n' + contract.prompt
    const result = await boundedProcess(command, argv, { cwd: session, env: isolated, signal, stdin: stdin(prompt), timeout: contract.timeoutMs })
    const completion = relay.observed() && (!tools.length || relay.observedTools()) &&
      decodeWorkerOutput(provider, result, contract.planningDocument ? maxPlanReportBytes : maximumSummary)
    const answer = completion && parse(completion.summary)
    if (answer && ['succeeded', 'failed'].includes(answer.outcome) && text(answer.summary) && !containsCredential(answer.summary)) {
      await checkWorkspaceProof(contract.workspace, contract.workspaceProof)
      const proposedEdits = local.proposedEdits()
      const planning = contract.planningDocument && answer.outcome === 'succeeded'
      if (planning) {
        try {
          validateDocumentInput(answer.documents)
        } catch {
          return { outcome: 'failed', summary: 'O planejamento não produziu documentos integrais válidos.' }
        }
      }
      return { outcome: answer.outcome, summary: text(answer.summary), usage: { ...completion.usage, toolCalls },
        ...(planning ? { documents: answer.documents } : {}),
        ...(answer.outcome === 'succeeded' && proposedEdits.length ? { proposedEdits } : {}) }
    }
    const failures = { timeout: 'A CLI excedeu o tempo do turno.', cancelled: 'O turno foi interrompido.',
      limit: 'A saída da CLI excedeu o limite do worker.', spawn: 'A CLI não pôde ser iniciada.' }
    return { outcome: 'failed', summary: failures[result.reason] ||
      (relay.observed() ? 'O provedor encerrou o turno sem um resultado confirmado. Verifique a credencial, o modelo e o esforço.' :
        'A CLI não alcançou a rota contida do modelo.') }
  } finally {
    relay?.close()
    await remote?.cleanup()
  }
}

async function reportToOrca(contract, result, env, signal) {
  const selected = env.ORCA_CLI_COMMAND || defaultOrca
  if (!env.ORCA_TERMINAL_HANDLE || (!isAbsolute(selected) && !/^[A-Za-z0-9_.-]+$/.test(selected))) return 'unconfirmed'
  const cli = await findProgram(selected, env.PATH)
  if (!cli) return 'unconfirmed'
  const orcaEnv = Object.fromEntries(Object.entries(env).filter(([name]) => /^(HOME|USER|PATH|LANG|TMPDIR|XDG_RUNTIME_DIR|ORCA_USER_DATA_PATH|ORCA_SERVE_RUNTIME|ORCA_INSTANCE_ID|ORCA_DISABLE_BUN_AOT_RUNTIME|ORCA_TERMINAL_HANDLE|ORCA_SESSION_ID|ORCA_RUNTIME_SOCKET|ORCA_CLI_COMMAND)$/.test(name)))
  const send = await boundedProcess(cli, ['orchestration', 'send', '--environment', 'local', '--type', 'worker_done',
    '--task-id', result.taskId, '--dispatch-id', result.dispatchId, '--outcome', result.outcome,
    '--subject', 'Resultado do worker Legion', '--body-file', '-', '--json'],
  { cwd: contract.workspace, env: orcaEnv, signal, stdin: result.summary, timeout: 12000 })
  const receipt = parse(send.stdout)
  return send.code === 0 && !send.reason && !send.signal && receipt?.ok === true ? 'accepted' : 'unconfirmed'
}

export async function runWorker(path, { env = process.env, signal, onReady, report = reportToOrca, relayFactory = modelRelay } = {}) {
  const { contextDir, contract } = await workerState(path)
  const { runId, resultToken } = contract
  // Exclusive start prevents a duplicate terminal or replay from issuing a second model turn.
  await writeWorkerRecord(contextDir, 'launcher.json', { runId, resultToken, pid: process.pid, startedAt: Date.now() })
  const cancellation = new AbortController()
  const finished = new AbortController()
  const runSignal = signal ? AbortSignal.any([signal, cancellation.signal]) : cancellation.signal
  const watch = watchCancellation(contextDir, contract, cancellation, finished.signal).catch(() => {
    if (!finished.signal.aborted) cancellation.abort()
  })
  let reason = 'before_dispatch'
  try {
    onReady?.()
    const binding = await waitForDispatch(contextDir, contract, runSignal)
    runSignal.throwIfAborted()
    let outcome
    reason = 'turn_finished'
    try {
      const [binary, sandbox] = await Promise.all([lstat(contract.binary), lstat(contract.sandbox)])
      const matches = (info, proof) => info.isFile() && Array.isArray(proof) &&
        [info.dev, info.ino, info.size, info.mtimeMs].every((value, index) => value === proof[index])
      if (!matches(binary, contract.binaryProof) || !matches(sandbox, contract.sandboxProof)) throw new Error('bad executable')
      outcome = await runModel(contextDir, contract, binding, env, runSignal, relayFactory)
    } catch (error) {
      outcome = { outcome: 'failed', summary: error.message === 'changed'
        ? 'O checkout mudou após a validação do despacho.'
        : 'A contenção do worker não pôde ser estabelecida neste host.' }
    }
    const result = { ...binding, ...outcome }
    await writeWorkerRecord(contextDir, 'result.json', result)
    let status = 'unconfirmed'
    try {
      if (!runSignal.aborted) status = await report(contract, result, env, runSignal)
    } finally {
      await writeWorkerRecord(contextDir, 'report.json', { ...binding, status })
    }
    return { ...result, reportStatus: status }
  } finally {
    finished.abort()
    await watch
    if (await workerCancelled(contextDir, contract).catch(() => false)) cancellation.abort()
    await writeWorkerRecord(contextDir, 'stopped.json', { runId, resultToken, stoppedAt: Date.now(),
      reason: runSignal.aborted ? 'cancelled' : reason })
  }
}

async function main() {
  const controller = new AbortController()
  for (const event of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.once(event, () => controller.abort())
  const terminalInput = process.stdin.isTTY && process.stdin.setRawMode
  if (terminalInput) {
    process.stdin.setRawMode(true)
    process.stdin.resume()
  }
  try {
    const result = await runWorker(process.argv[2], { signal: controller.signal,
      onReady: () => process.stdout.write('LEGION_WORKER_WAITING\n') })
    const { resultToken, runId, taskId, dispatchId, outcome, reportStatus } = result
    // Only transport status appears in PTY logs. Text is in the private result and Orca WorkerDone.
    process.stdout.write(resultPrefix + JSON.stringify({ resultToken, runId, taskId, dispatchId, outcome, reportStatus }) + '\n')
    if (reportStatus !== 'accepted') process.exitCode = 1
  } catch {
    process.stderr.write('O supervisor Legion encerrou antes de confirmar o despacho.\n')
    process.exitCode = 1
  } finally {
    if (terminalInput) {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
