import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, mkdtemp, open, readdir, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { boundedProcess, cliCommand, configureLocalMcp, containment, findProgram, findProvider, isolatedCommand, isolatedEnvironment,
  modelRelay, nativeProgram, providerKey, providers } from './launch-isolation.mjs'
import { checkWorkspaceProof, editInScope, permittedPath, readProjectText, verifyEdits } from './launch-workspace.mjs'
import { containsCredential } from './profiles.mjs'
import { maxPlanReportBytes, validateDocumentInput } from './documents.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const launcher = fileURLToPath(new URL('./launch-worker.mjs', import.meta.url))
const editLauncher = fileURLToPath(new URL('./launch-apply.py', import.meta.url))
const validId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/
const safeModel = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/
const safeSkill = /^[a-z0-9][a-z0-9-]{0,83}$/
const maxPrompt = 256 * 1024
const maxFile = 64 * 1024
const maxFiles = 32
const profiles = {
  codex: new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
  claude: new Set(['low', 'medium', 'high', 'xhigh', 'max']),
  antigravity: new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']),
}

const probeModels = { codex: 'gpt-6.2-sol', claude: 'claude-opus-5-5', antigravity: 'gemini-4-neon' }
const probeCache = new Map()
const identity = info => [info.dev, info.ino, info.size, info.mtimeMs]

const within = (directory, file) => {
  const path = relative(directory, file)
  return Boolean(path) && path !== '..' && !path.startsWith('../') && !isAbsolute(path)
}

async function privateDirectory(path, create = false) {
  if (create) await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
  const info = await lstat(path)
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0 || await realpath(path) !== path) {
    throw new Error('Diretório de contexto inválido.')
  }
  return path
}

async function contextRoot() {
  if (!process.getuid) throw new Error('Host sem isolamento de contexto.')
  const temp = await realpath(process.platform === 'darwin' ? '/private/tmp' : '/tmp')
  return privateDirectory(join(temp, `legion-workers-${process.getuid()}`), true)
}

async function makeContext(prefix) {
  return mkdtemp(join(await contextRoot(), prefix))
}

async function openContext(path) {
  if (typeof path !== 'string' || dirname(path) !== await contextRoot() || !/^worker-[A-Za-z0-9]{6}$/.test(basename(path))) {
    throw new Error('Contexto de worker inválido.')
  }
  return privateDirectory(path)
}

async function readPrivate(context, name) {
  const file = await open(join(context, name), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    const limit = name === 'result.json' ? maxPlanReportBytes : maxPrompt * 4
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0 || info.size > limit) {
      throw new Error('Registro do worker inválido.')
    }
    return JSON.parse(await file.readFile('utf8'))
  } finally {
    await file.close()
  }
}

export async function writeWorkerRecord(context, name, data) {
  const temporary = join(context, `.write-${randomBytes(12).toString('hex')}`)
  await writeFile(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  try {
    await link(temporary, join(context, name))
  } finally {
    await unlink(temporary)
  }
}

async function optionalRecord(context, name) {
  try {
    return await readPrivate(context, name)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

export async function workerBinding(contextDir, contract) {
  const binding = await optionalRecord(contextDir, 'binding.json')
  if (binding && (!validId.test(binding.taskId || '') || !validId.test(binding.dispatchId || '') ||
      binding.runId !== contract.runId || binding.resultToken !== contract.resultToken)) {
    throw new Error('Vínculo de worker inválido.')
  }
  return binding
}

export async function workerState(path) {
  const contextDir = await openContext(path)
  const contract = await readPrivate(contextDir, 'contract.json')
  if (contract.version !== 1 || !Object.hasOwn(providers, contract.provider) || !validId.test(contract.runId || '') ||
      typeof contract.resultToken !== 'string' || !/^[a-f0-9]{48}$/.test(contract.resultToken)) {
    throw new Error('Contrato de worker incompatível.')
  }
  return { contextDir, contract, binding: await workerBinding(contextDir, contract) }
}

function matchesContext(record, contract) {
  return record?.runId === contract.runId && record.resultToken === contract.resultToken
}

export async function workerCancelled(contextDir, contract) {
  const cancellation = await optionalRecord(contextDir, 'cancel.json')
  if (cancellation && !matchesContext(cancellation, contract)) throw new Error('Cancelamento de worker inválido.')
  return cancellation !== null
}

export async function readWorkerLifecycle(path) {
  const { contextDir, contract, binding } = await workerState(path)
  const [launcher, cancellation, stopped] = await Promise.all(['launcher.json', 'cancel.json', 'stopped.json']
    .map(name => optionalRecord(contextDir, name)))
  for (const record of [launcher, cancellation, stopped]) {
    if (record && !matchesContext(record, contract)) throw new Error('Estado do supervisor inválido.')
  }
  const status = stopped ? 'stopped' : cancellation ? 'cancel_requested' : binding && launcher ? 'running' : launcher ? 'waiting' : 'prepared'
  return { status, runId: contract.runId, taskId: binding?.taskId, dispatchId: binding?.dispatchId,
    startedAt: launcher?.startedAt, stoppedAt: stopped?.stoppedAt, reason: stopped?.reason }
}

export async function cancelPreparedWorker(path) {
  const { contextDir, contract } = await workerState(path)
  const { runId, resultToken } = contract
  try {
    await writeWorkerRecord(contextDir, 'cancel.json', { runId, resultToken, cancelledAt: Date.now() })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return readWorkerLifecycle(path)
}

const hasMailbox = contract => Boolean(contract.grants.length || contract.permissions.paths.length)
const guidanceKeys = ['runId', 'taskId', 'dispatchId']
const messageRef = id => `guidance-${id}.json`
const readingRef = id => `read-${id}.json`

function guidanceMatches(record, binding) {
  return record && guidanceKeys.every(field => record[field] === binding[field]) && record.resultToken === binding.resultToken
}

export async function guidanceStatus(path, id) {
  if (typeof id !== 'string' || !validId.test(id)) throw new Error('Identificador de orientação inválido.')
  const { contextDir, contract, binding } = await workerState(path)
  if (!binding || !hasMailbox(contract)) return { state: 'unavailable' }
  const folder = join(contextDir, 'mailbox')
  const message = await optionalRecord(folder, messageRef(id))
  if (!message) return { state: 'unavailable' }
  const read = await optionalRecord(folder, readingRef(id))
  if (!guidanceMatches(message, binding) || (read && !guidanceMatches(read, binding))) throw new Error('Orientação vinculada a outro despacho.')
  return { state: read ? 'read' : 'queued' }
}

export async function queueGuidance(path, { id, runId, taskId, dispatchId, from, note } = {}) {
  if (typeof id !== 'string' || !validId.test(id) || typeof from !== 'string' || !from.trim() ||
      Buffer.byteLength(from) > 160 || /[\x00-\x1f\x7f]/.test(from) || containsCredential(from) ||
      typeof note !== 'string' || !note.trim() || Buffer.byteLength(note) > 4096 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(note) || containsCredential(note)) {
    throw new Error('A orientação excede o formato ou o limite permitido.')
  }
  const { contextDir, contract, binding } = await workerState(path)
  if (!binding || !hasMailbox(contract)) return { state: 'unavailable' }
  if ([runId, taskId, dispatchId].some((value, index) => binding[guidanceKeys[index]] !== value)) {
    throw new Error('A orientação pertence a outro despacho.')
  }
  const folder = await privateDirectory(join(contextDir, 'mailbox'), true)
  const known = await optionalRecord(folder, messageRef(id))
  function verify(record) {
    if (!guidanceMatches(record, binding) || record.from !== from || record.note !== note) throw new Error('O identificador da orientação já foi usado.')
    return guidanceStatus(path, id)
  }
  if (known) return verify(known)
  if ((await readWorkerLifecycle(path)).status !== 'running' || await optionalRecord(contextDir, 'result.json')) return { state: 'unavailable' }
  if ((await readdir(folder)).filter(name => /^guidance-/.test(name)).length >= 40) throw new Error('Limite de orientações deste despacho atingido.')
  try {
    await writeWorkerRecord(folder, messageRef(id), { ...binding, id, from, note, sentAt: Date.now() })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    return verify(await readPrivate(folder, messageRef(id)))
  }
  return { state: 'queued' }
}

export async function readGuidance(path, binding) {
  const { contextDir, contract, binding: live } = await workerState(path)
  if (!live || !hasMailbox(contract) || !guidanceMatches(live, binding)) throw new Error('A orientação pertence a outro despacho.')
  const folder = await privateDirectory(join(contextDir, 'mailbox'), true)
  const names = (await readdir(folder)).filter(name => /^guidance-.*\.json$/.test(name))
  const messages = []
  for (const name of names) {
    const message = await readPrivate(folder, name)
    if (!guidanceMatches(message, live) || !validId.test(message.id || '') || name !== messageRef(message.id)) continue
    if (!await optionalRecord(folder, readingRef(message.id))) messages.push(message)
  }
  messages.sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id))
  const selected = messages.slice(0, 10)
  await Promise.all(selected.map(({ id }) => writeWorkerRecord(folder, readingRef(id), { ...live, readAt: Date.now() }).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })))
  return { messages: selected.map(({ id, from, note, sentAt }) => ({ id, from, note, sentAt })), more: messages.length > selected.length }
}

export async function armWorker(path, { taskId, dispatchId }) {
  if (typeof taskId !== 'string' || typeof dispatchId !== 'string' || !validId.test(taskId) || !validId.test(dispatchId)) {
    throw new Error('Orca não retornou IDs utilizáveis para a tarefa e o despacho.')
  }
  const { contextDir, contract } = await workerState(path)
  if (await optionalRecord(contextDir, 'cancel.json')) throw new Error('O worker foi cancelado antes da vinculação.')
  if (!Number.isSafeInteger(contract.armDeadline) || Date.now() > contract.armDeadline) throw new Error('Vínculo do worker expirado.')
  const { runId, resultToken } = contract
  const binding = { runId, resultToken, taskId, dispatchId }
  try {
    await writeWorkerRecord(contextDir, 'binding.json', binding)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const { binding: recorded } = await workerState(path)
    if (recorded.taskId !== taskId || recorded.dispatchId !== dispatchId) throw new Error('O worker pertence a outro despacho.')
  }
  return { runId, taskId, dispatchId }
}

export async function readWorkerResult(path) {
  const { contextDir, contract, binding } = await workerState(path)
  if (!binding) return null
  const result = await optionalRecord(contextDir, 'result.json')
  if (!result) return null
  const matches = record => ['taskId', 'dispatchId', 'runId', 'resultToken'].every(field => record[field] === binding[field])
  if (!matches(result) || !['succeeded', 'failed'].includes(result.outcome) || typeof result.summary !== 'string' || containsCredential(result.summary)) {
    throw new Error('Resultado de worker inválido.')
  }
  if (result.documents !== undefined) {
    if (!contract.planningDocument || result.outcome !== 'succeeded') throw new Error('Resultado de planejamento inválido.')
    validateDocumentInput(result.documents)
  } else if (contract.planningDocument && result.outcome === 'succeeded') {
    throw new Error('O resultado do planejamento não contém o plano integral.')
  }
  const report = await optionalRecord(contextDir, 'report.json')
  if (report && (!matches(report) || !['accepted', 'unconfirmed'].includes(report.status))) {
    throw new Error('Recibo de worker inválido.')
  }
  const { resultToken, proposedEdits: edits, ...verified } = result
  if (edits !== undefined && (!Array.isArray(edits) || edits.length > 16)) throw new Error('Proposta de worker inválida.')
  const proposedEdits = edits?.map(edit => editInScope(contract.permissions, edit))
  return { ...verified, ...(proposedEdits?.length ? { proposedEdits } : {}), reportStatus: report?.status || 'pending' }
}

export async function cleanupWorker(path) {
  try {
    const { contextDir } = await workerState(path)
    await rm(contextDir, { recursive: true, force: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function snapshotText(directory, name, label) {
  if (typeof name !== 'string' || !name || isAbsolute(name) || name.split('/').some(part => !part || part.startsWith('.')) ||
      name.includes('\\') || name.includes('\0')) {
    throw new Error(`${label} precisa de um caminho literal e relativo.`)
  }
  try {
    const target = join(directory, name)
    const canonical = await realpath(target)
    if (canonical !== target || !within(directory, canonical)) throw new Error('link')
    const file = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const before = await file.stat()
      if (!before.isFile() || before.size > maxFile) throw new Error('file')
      const buffer = Buffer.alloc(maxFile + 1)
      let size = 0
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, size)
        if (!bytesRead) break
        size += bytesRead
      }
      const after = await file.stat()
      if (size > maxFile || after.size !== before.size || after.mtimeMs !== before.mtimeMs ||
          after.ctimeMs !== before.ctimeMs || await realpath(target) !== canonical) throw new Error('changed')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
      if (text.includes('\0') || containsCredential(text)) throw new Error('text')
      return { name, text }
    } finally {
      await file.close()
    }
  } catch {
    throw new Error(`${label} indisponível. Selecione um arquivo de texto regular de até 64 KiB dentro do escopo.`)
  }
}

async function profileContext(profile, { workspace, packageRoot = root, skillOverrides = {} }) {
  const issues = []
  if (!profile || typeof profile !== 'object' || !Object.hasOwn(providers, profile.agente)) {
    return { issues: ['Selecione Codex, Claude ou Antigravity.'] }
  }
  if (typeof profile.modelo !== 'string' || !safeModel.test(profile.modelo)) issues.push('Informe o identificador exato do modelo.')
  if (!profiles[profile.agente].has(profile.esforco)) issues.push('O esforço selecionado não é aceito neste adaptador.')
  if (profile.herdar_mcp !== false) issues.push('O perfil precisa desabilitar a herança de MCP.')
  if (!Array.isArray(profile.mcp) || profile.mcp.some(name => typeof name !== 'string') ||
      Boolean(profile.github_leitura) !== profile.mcp.includes('GitHub') || (!profile.github_leitura && profile.github_toolsets)) {
    issues.push('A seleção de MCP precisa ser explícita. GitHub exige a política de leitura correspondente.')
  }
  const tools = profile.tools
  const permissions = profile.permissions
  if (!Array.isArray(tools) || tools.some(tool => !['read', 'write'].includes(tool)) || (tools.includes('write') && !permissions?.write)) {
    issues.push('O perfil deve solicitar somente leitura explícita e propostas de alteração autorizadas.')
  }
  if (typeof permissions?.write !== 'boolean') issues.push('Defina a autorização de propostas de alteração para o worker.')
  if (permissions?.network !== false) issues.push('O worker não concede rede às ferramentas.')
  if (!Array.isArray(permissions?.commands) || permissions.commands.length) issues.push('O worker não concede execução de comandos ao modelo.')
  if (!Array.isArray(permissions?.paths) || permissions.paths.length > maxFiles || permissions.paths.some(path => !permittedPath(path, { root: true }))) {
    issues.push('Selecione até 32 caminhos literais autorizados. Caminhos privados e padrões não são aceitos.')
  }
  if (permissions?.write && !permissions.paths?.length) issues.push('Autorize caminhos explícitos para propostas de alteração.')
  if (typeof profile.soul !== 'string' || !profile.soul.trim() || Buffer.byteLength(profile.soul) > maxFile || profile.soul.includes('\0') || containsCredential(profile.soul)) {
    issues.push('Informe uma SOUL textual de até 64 KiB.')
  }
  if (!Array.isArray(profile.skills) || profile.skills.length > 40 || profile.skills.some(skill => !safeSkill.test(skill)) ||
      !skillOverrides || typeof skillOverrides !== 'object' || Array.isArray(skillOverrides)) {
    issues.push('Selecione skills válidas do pacote ou overrides explícitos.')
  }
  if (issues.length) return { issues }

  try {
    if (!isAbsolute(workspace)) throw new Error('workspace')
    workspace = await realpath(workspace)
    if (!(await lstat(workspace)).isDirectory()) throw new Error('workspace')
    packageRoot = await realpath(packageRoot)
  } catch {
    return { issues: ['O worktree ou o pacote de skills está indisponível neste host.'] }
  }

  const [skills, documents] = await Promise.all([
    Promise.allSettled([...new Set(profile.skills)].map(async name => {
      if (!Object.hasOwn(skillOverrides, name)) return { name, text: (await snapshotText(packageRoot, `skills/${name}/SKILL.md`, `Skill ${name}`)).text }
      const text = skillOverrides[name]
      if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > maxFile || text.includes('\0') || containsCredential(text)) {
        throw new Error(`O override de ${name} precisa ser texto de até 64 KiB.`)
      }
      return { name, text }
    })),
    Promise.allSettled([...new Set(permissions.paths)].map(async path => {
      if (path === '.') return null
      const folder = join(workspace, path)
      const target = await lstat(folder).catch(error => {
        if (permissions.write && error.code === 'ENOENT') return null
        throw new Error('Um caminho autorizado está indisponível neste worktree.')
      })
      if (!target) return null
      if (await realpath(folder) !== folder) throw new Error('Caminhos autorizados não aceitam links simbólicos.')
      if (target.isDirectory()) return null
      if (!permittedPath(path, { file: true })) throw new Error('Uma entrada autorizada não é um formato de texto aceito.')
      try { return await readProjectText(workspace, permissions.paths, path) } catch {
        throw new Error('Um arquivo autorizado está indisponível, excede o limite ou foi retido pela política de leitura.')
      }
    })),
  ])
  for (const result of [...skills, ...documents]) {
    if (result.status === 'rejected') issues.push(result.reason.message)
  }
  const snapshots = documents.map(row => row.value).filter(Boolean)
  const needsWorkspaceTools = permissions.write || snapshots.length !== permissions.paths.length
  const grants = { write: permissions.write, paths: [...new Set(permissions.paths)] }
  const selectedSkills = skills.map(row => row.value)
  if (Buffer.byteLength(JSON.stringify({ soul: profile.soul, skills: selectedSkills, documents: snapshots })) > maxPrompt) {
    issues.push('A SOUL, as skills e os arquivos autorizados excedem 256 KiB.')
  }
  return { issues, workspace, skills: selectedSkills, documents: snapshots,
    permissions: needsWorkspaceTools ? grants : { write: false, paths: [] } }
}

function probeStatus(result, relay) {
  if (relay?.observed()) return 'model_route_observed'
  const output = result.stderr + result.stdout
  if (/not logged in|authentication required/i.test(output)) return 'authentication_required'
  if (/sandbox_apply|operation not permitted.*sandbox|creating new namespace|permission denied/i.test(output)) return 'sandbox_unavailable'
  if (/managed preferences/i.test(output)) return 'managed_preferences_unavailable'
  if (result.signal) return 'provider_start_failed'
  return result.reason === 'timeout' ? 'probe_timeout' : 'model_route_unverified'
}

export async function probeProvider(provider, { env = process.env, signal, modelo = probeModels[provider], esforco = 'medium', withMcp = false } = {}) {
  if (!Object.hasOwn(providers, provider) || !safeModel.test(modelo || '') || !profiles[provider].has(esforco)) {
    return { status: 'invalid_profile', containment: false }
  }
  const [binary, sandbox] = await Promise.all([findProvider(provider, env), containment(env)])
  if (!await nativeProgram(binary)) return { status: 'binary_unavailable', containment: false }
  if (!sandbox) return { status: 'sandbox_unavailable', containment: false }

  const context = await makeContext('probe-')
  try {
    const session = join(context, 'session')
    const state = join(context, 'state')
    await mkdir(session, { mode: 0o700 })
    const relaySecret = randomBytes(24).toString('hex')
    const mcpSecret = randomBytes(24).toString('hex')
    const mcp = withMcp ? { secret: mcpSecret, tools: [{ name: 'legion_probe', description: 'Synthetic offline probe',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] } : undefined
    let relay
    try {
      if (process.platform === 'darwin') relay = await modelRelay({ provider, model: modelo, secret: relaySecret, probe: true, mcp, signal })
      const port = relay?.port
      const isolated = await isolatedEnvironment({ state, provider, port, secret: relaySecret, mcpSecret: mcp?.secret })
      const versionCommand = await isolatedCommand({ sandbox, binary, session, state, provider, args: ['--version'] })
      const versionResult = await boundedProcess(versionCommand[0], versionCommand[1], { cwd: session, env: isolated, signal, timeout: 3000 })
      const version = versionResult.code === 0 ? versionResult.stdout.trim().match(/\d+\.\d+\.\d+/)?.[0] : undefined
      if (!version) return { status: probeStatus(versionResult), containment: false }
      const mcpConfig = port && mcp ? await configureLocalMcp(provider, state, port, mcpSecret, mcp.tools) : null
      const { args, stdin } = cliCommand(provider, { modelo, esforco }, port, mcpConfig)
      const [command, argv] = await isolatedCommand({ sandbox, binary, session, state, provider, port, args })
      const result = await boundedProcess(command, argv, { cwd: session, env: isolated, signal,
        stdin: stdin('Legion synthetic offline probe. Reply with one short word.'), timeout: 6000 })
      return { version, containment: true, status: probeStatus(result, relay), mcp: relay?.observedTools() || false }
    } finally {
      relay?.close()
    }
  } finally {
    await rm(context, { recursive: true, force: true })
  }
}

async function cachedProbe(profile, env, withMcp) {
  const provider = profile.agente
  const [binary, sandbox] = await Promise.all([findProvider(provider, env), containment(env)])
  if (!await nativeProgram(binary)) return { status: 'binary_unavailable', containment: false }
  if (!sandbox) return { status: 'sandbox_unavailable', containment: false }
  const [bin, gate] = await Promise.all([lstat(binary), lstat(sandbox)])
  const cacheKey = JSON.stringify([binary, bin.ino, bin.mtimeMs, sandbox, gate.mtimeMs, profile.modelo, profile.esforco, withMcp])
  let entry = probeCache.get(cacheKey)
  if (!entry || Date.now() - entry.at >= 60000) {
    if (probeCache.size >= 32) probeCache.delete(probeCache.keys().next().value)
    entry = { at: Date.now(), probe: probeProvider(provider, { env, modelo: profile.modelo, esforco: profile.esforco, withMcp }) }
    probeCache.set(cacheKey, entry)
  }
  return { ...await entry.probe, binary, sandbox, binaryProof: identity(bin), sandboxProof: identity(gate) }
}

async function inspect(profile, options) {
  const { env = process.env, signal } = options
  signal?.throwIfAborted()
  const context = await profileContext(profile, options)
  const provider = profile?.agente
  if (!Object.hasOwn(providers, provider)) return { diagnosis: { provider: null, ready: false, issues: context.issues, evidence: {} }, context }
  const evidence = { authentication: providerKey(provider, env) ? 'reference_configured' : 'reference_required' }
  const issues = [...context.issues]
  let grants = []
  if (context.workspace && Array.isArray(profile.mcp) && profile.mcp.length) {
    try {
      const broker = await import('./mcp-broker.mjs')
      const report = await broker.diagnoseMcp(profile, { workspace: context.workspace, env })
      issues.push(...report.issues)
      grants = report.grants
    } catch {
      issues.push('A política de MCP do perfil não está disponível.')
    }
  }
  if (evidence.authentication === 'reference_required') issues.push(`Provisione ${providers[provider].key} no ambiente do worker.`)
  const withMcp = Boolean(grants.length || context.permissions?.paths.length)
  const probe = await cachedProbe(profile, env, withMcp).catch(() => ({ status: 'sandbox_unavailable', containment: false }))
  signal?.throwIfAborted()
  Object.assign(evidence, { startup: probe.status, containment: probe.containment, version: probe.version,
    tools: withMcp ? (probe.mcp ? 'authenticated_route_observed' : 'unverified') : 'unused' })
  if (withMcp && !probe.mcp) issues.push('A CLI ainda não comprovou a descoberta e o encaminhamento do MCP local autorizado.')
  if (probe.status !== 'model_route_observed') {
    const startupIssues = {
      binary_unavailable: 'O binário nativo do provedor está indisponível neste host.',
      sandbox_unavailable: 'O host não conseguiu aplicar a contenção do worker.',
      provider_start_failed: 'A CLI do provedor falhou durante o arranque contido.',
      managed_preferences_unavailable: 'O Codex não conseguiu sincronizar as preferências gerenciadas no sandbox.',
    }
    issues.push(startupIssues[probe.status] || 'O host não comprovou uma rota isolada para o modelo.')
  }
  return { diagnosis: { provider, ready: issues.length === 0, issues, evidence }, context, probe, grants }
}

export async function diagnoseProfile(profile, options = {}) {
  return (await inspect(profile, options)).diagnosis
}

const quote = value => `'${value.replaceAll("'", "'\\''")}'`

export async function prepareWorker({ profile, workspace, workspaceProof, task, runId, packageRoot, env, signal, skillOverrides, frozen, timeoutMs = 300000, planningDocument = false } = {}) {
  if (typeof task !== 'string' || !task.trim() || Buffer.byteLength(task) > maxFile || task.includes('\0') || containsCredential(task) ||
      typeof runId !== 'string' || !validId.test(runId) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 1800000) {
    throw new Error('Briefing, Run ou tempo máximo inválido.')
  }
  await checkWorkspaceProof(workspace, workspaceProof)
  const { diagnosis, context, probe, grants } = await inspect(profile, { workspace, packageRoot, env, signal, skillOverrides })
  if (!diagnosis.ready) throw Object.assign(new Error('O perfil não pode ser iniciado com as garantias pedidas.'), { diagnosis })
  const prompt = JSON.stringify({ task, soul: profile.soul, skills: context.skills, documents: context.documents })
  if (Buffer.byteLength(prompt) > maxPrompt) {
    throw Object.assign(new Error('O contexto autorizado excede 256 KiB.'), {
      diagnosis: { ...diagnosis, ready: false, issues: ['O contexto autorizado excede 256 KiB.'] },
    })
  }

  const contextDir = await makeContext('worker-')
  try {
    const resultToken = randomBytes(24).toString('hex')
    const executable = process.versions.electron ? await findProgram('node', (env || process.env).PATH) : process.execPath
    if (!executable) throw new Error('O host Orca precisa de um executável Node.js para iniciar o supervisor.')
    if (frozen) {
      if (frozen.workspace !== context.workspace || profile.permissions.write) throw new Error('changed')
      const {materializeReview} = await import('./immutable.mjs')
      const source = await materializeReview(frozen,profile.permissions,join(contextDir,'review'))
      for (const document of context.documents) {
        const copy = await readProjectText(source,profile.permissions.paths,document.path)
        if (copy.beforeHash !== document.beforeHash) throw new Error('changed')
      }
    }
    await mkdir(join(contextDir, 'session'), { mode: 0o700 })
    await checkWorkspaceProof(context.workspace, workspaceProof)
    await writeWorkerRecord(contextDir, 'contract.json', { version: 1, runId, resultToken, workspace: context.workspace,
      provider: profile.agente, modelo: profile.modelo, esforco: profile.esforco, binary: probe.binary,
      sandbox: probe.sandbox, binaryProof: probe.binaryProof, sandboxProof: probe.sandboxProof,
      armDeadline: Date.now() + 120000, timeoutMs, prompt, grants, permissions: context.permissions, frozen: Boolean(frozen),
      workspaceProof, ...(planningDocument ? { planningDocument: true } : {}) })
    const args = [launcher, contextDir]
    return { executable, args, command: `exec ${[executable, ...args].map(quote).join(' ')}`, contextDir, resultToken, diagnosis, transport: 'context',
      arm: ids => armWorker(contextDir, ids), cancel: () => cancelPreparedWorker(contextDir), cleanup: () => cleanupWorker(contextDir) }
  } catch (error) {
    await rm(contextDir, { recursive: true, force: true })
    throw error
  }
}

// Invoke only after the caller has matched the approved patch hash to these exact edits.
// The helper shares the installer's fd-based publish/recovery primitives.
export async function applyEdits(workspace, proposedEdits, permissions, { env = process.env, signal, onPrepared, workspaceProof } = {}) {
  signal?.throwIfAborted()
  if (typeof workspace !== 'string' || !isAbsolute(workspace) || permissions?.write !== true ||
      !Array.isArray(permissions.paths) || permissions.paths.some(path => !permittedPath(path, { root: true }))) {
    throw new Error('Autorização de escrita inválida.')
  }
  workspace = await realpath(workspace)
  await checkWorkspaceProof(workspace, workspaceProof)
  const verified = await verifyEdits(workspace, permissions, proposedEdits)
  signal?.throwIfAborted()
  const python = await findProgram('python3', env.PATH)
  if (!python) throw new Error('Python 3 é necessário para publicar a proposta com recuperação.')
  const recoveryDir = await makeContext('apply-')
  try {
    await onPrepared?.(recoveryDir)
    signal?.throwIfAborted()
  } catch (error) {
    throw Object.assign(error, { recoveryDir })
  }
  const result = await boundedProcess(python, ['-I', '-B', editLauncher, workspace, recoveryDir],
    { cwd: workspace, env: { PATH: '/usr/bin:/bin', LANG: 'C', HOME: recoveryDir },
      stdin: JSON.stringify(workspaceProof ? { proof: workspaceProof, proposal: verified } : verified), timeout: 30000 })
  let receipt
  try { receipt = JSON.parse(result.stdout) } catch {}
  if (result.code === 0 && !result.reason && !result.signal && receipt?.ok === true && Array.isArray(receipt.files)) {
    return { files: receipt.files, recoveryDir }
  }
  throw Object.assign(new Error(receipt?.rolledBack === true ?
    'A aplicação encontrou um conflito e recuperou as alterações que havia publicado.' :
    'A aplicação não foi confirmada. Confira o registro de recuperação antes de repetir.'),
  { recoveryDir, pending: Array.isArray(receipt?.pending) ? receipt.pending : undefined })
}
