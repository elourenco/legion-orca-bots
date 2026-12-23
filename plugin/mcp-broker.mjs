import { httpGrant, httpConnection, bridgeEnvironment, readTool } from './orca-http.mjs'
import { spawn } from 'node:child_process'
import { lstat, realpath, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { httpTransport, containsCredential, isCatalogName, isProfileId } from './profiles.mjs'
import { t, tn } from './i18n.mjs'

// Only an owner-managed file may nominate executables. The panel and model
// choose from the allowlist and cannot provide commands, credentials or paths.
const id = /^[a-zA-Z][\w-]{0,63}$/
const protocol = '2025-11-25'
const supported = [protocol, '2025-06-18', '2025-03-26', '2024-11-05']
const fail = () => {
  throw new Error('permission')
}
const hash = record => createHash('sha256').update(JSON.stringify(record)).digest('hex')
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const scalar = value =>
  typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' || typeof value === 'boolean'
function matchesType(value, schema) {
  if (typeof schema === 'boolean') return schema
  if (!object(schema)) return false
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  return (
    (!schema.type || types.some(type => (type === 'integer' ? Number.isInteger(value) : typeof value === type))) &&
    (!Object.hasOwn(schema, 'const') || value === schema.const) &&
    (!Array.isArray(schema.enum) || schema.enum.includes(value))
  )
}
const validArgument = value =>
  scalar(value) &&
  String(value).length <= 2000 &&
  !/(?:^\/|\\|\.\.\/|\0)/.test(String(value)) &&
  !containsCredential(String(value))
async function registry() {
  const path = join(homedir(), '.orca', 'legion', 'mcp.json')
  const stat = await lstat(path)
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > 262144 ||
    stat.mode & 0o077 ||
    stat.uid !== process.getuid?.() ||
    (await realpath(path)) !== path
  )
    fail()
  const data = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(data.servers) || data.version !== 1) fail()
  return data.servers
}

export async function policyCatalog({ load = registry } = {}) {
  const servers = await load()
  if (!Array.isArray(servers)) fail()
  return servers.filter(s => object(s) && id.test(s.id) && isCatalogName(s.name) &&
    Array.isArray(s.profiles) && s.profiles.every(isProfileId))
    .map(s => ({ id: s.id, name: s.name, profiles: [...s.profiles] }))
}

async function resolveGrant(name, profile, workspace, servers, binding) {
  const matches = servers.filter(
    s => s.name === name && (!binding || s.id === binding.id) &&
      s.profiles?.includes(profile.id) && s.workspaces?.includes(workspace)
  )
  if (matches.length !== 1) fail()
  const server = matches[0]
  // Read-only annotations are declarations, not an account capability boundary.
  if (/asaas/i.test([name, server.id, server.command, ...(server.args || [])].join(' '))) fail()
  if (
    !id.test(server.id) ||
    !isAbsolute(server.command) ||
    !Array.isArray(server.args) ||
    !server.args.every(s => typeof s === 'string' && !containsCredential(s)) ||
    !Array.isArray(server.tools) ||
    !server.tools.length ||
    !server.tools.every(
      t =>
        id.test(t.name) &&
        object(t.fixed) &&
        !containsCredential(JSON.stringify(t.fixed)) &&
        Array.isArray(t.inputs) &&
        t.inputs.every(field => id.test(field) && !Object.hasOwn(t.fixed, field)) &&
        (name !== 'GitHub' ||
          (profile.github_leitura === true &&
            t.toolset &&
            profile.github_toolsets?.split(',').includes(t.toolset)))
    )
  )
    fail()
  if (!(server.env || []).every(k => /^LEGION_MCP_[A-Z0-9_]+$/.test(k))) fail()
  if (Object.hasOwn(server, 'probe')) {
    const probe = server.probe
    if (
      !object(probe) ||
      Object.keys(probe).length !== 2 ||
      !object(probe.arguments) ||
      !server.tools.some(
        tool =>
          tool.name === probe.name &&
          Object.entries(probe.arguments).every(
            ([key, value]) => tool.inputs.includes(key) && validArgument(value)
          )
      )
    )
      fail()
  }
  const stat = await lstat(workspace)
  return { id: server.id, name, profileId: profile.id, workspace,
    workspaceIdentity: [stat.dev, stat.ino], hash: hash(server) }
}

export async function diagnoseMcp(profile, { workspace, target, env = process.env, load = registry }) {
  const issues = [],
    grants = []
  if (profile.herdar_mcp !== false) return { issues: [t('Desative a herança de MCPs.')], grants }
  if (!profile.mcp.length) return { issues, grants }
  const config = await load(env).catch(() => [])
  const root = await realpath(workspace).catch(() => null)
  for (const name of profile.mcp) {
    const bindings = (profile.mcpBindings || []).filter(binding => binding.name === name)
    if (bindings.length === 1 && httpTransport(bindings[0])) {
      const scope = bindings[0].access?.find(row => target?.key && row.targetKey === target.key && row.repo === target.alias)
      try {
        if (!root || !scope?.tools?.length) fail()
        grants.push(httpGrant(bindings[0], profile, scope.tools, root, await lstat(root)))
      } catch {
        issues.push(name + ' · sem ferramentas HTTP autorizadas para este projeto.')
      }
      continue
    }
    if (bindings.length && (bindings.length !== 1 || bindings[0].source !== 'policy' ||
        bindings[0].host !== 'local' || bindings[0].transport !== 'stdio')) {
      issues.push(name + ' · catalogado, requer conexão restrita por ferramenta e checkout.')
      continue
    }
    try {
      if (!root) fail()
      const grant = await resolveGrant(name, profile, root, config, bindings[0])
      if (grants.some(g => g.id === grant.id)) fail()
      grants.push(grant)
    } catch {
      issues.push(t('{name} · falta uma política de leitura local para o perfil e o checkout.', { name }))
    }
  }
  return { issues, grants }
}

function connect(config, env, signal, bridgeRoot, start = spawn) {
  signal?.throwIfAborted()
  const vars = bridgeRoot ? bridgeEnvironment(env) : { PATH: '/usr/bin:/bin', LANG: 'C' }
  for (const variable of config.env || []) {
    if (!env[variable]) fail()
    vars[variable] = env[variable]
  }
  const proc = start(config.command, config.args, {
    cwd: bridgeRoot || '/',
    env: vars,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  })
  const pending = new Map()
  let cursor = 0,
    text = '',
    closed = false
  function close() {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', close)
    for (const { finish } of pending.values()) finish(null)
    proc.stdin.destroy()
    try {
      if (process.platform !== 'win32' && proc.pid) process.kill(-proc.pid, 'SIGKILL')
      else if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL')
    } catch {}
  }
  proc.on('error', close)
  proc.on('exit', close)
  proc.stdin.on('error', close)
  proc.stdout.on('error', close)
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', chunk => {
    text += chunk
    if (text.length > 1024 * 1024) return close()
    let line
    while ((line = text.indexOf('\n')) !== -1) {
      const raw = text.slice(0, line)
      text = text.slice(line + 1)
      try {
        const msg = JSON.parse(raw)
        if (msg.method === 'notifications/tools/list_changed') return close()
        if (msg.jsonrpc === '2.0' && !msg.method) pending.get(msg.id)?.finish(msg.result)
      } catch {
        return close()
      }
    }
  })
  signal?.addEventListener('abort', close, { once: true })
  function send(message) {
    if (closed) fail()
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }
  function request(method, params, operation) {
    operation?.throwIfAborted()
    if (closed || pending.size >= 8) fail()
    const id = ++cursor
    return new Promise((resolve, reject) => {
      const timer = setTimeout(close, 7000)
      pending.set(id, {
        finish(result) {
          clearTimeout(timer)
          operation?.removeEventListener('abort', close)
          pending.delete(id)
          if (object(result)) resolve(result)
          else reject(new Error('unavailable'))
        },
      })
      operation?.addEventListener('abort', close, { once: true })
      send({ id, method, params })
    })
  }
  return { request, send, close }
}

const listing = Symbol('list-only')
export async function listHttpTools(binding, profile, workspace, options = {}) {
  const root = await realpath(workspace)
  const grant = httpGrant(binding, profile, listing, root, await lstat(root))
  const broker = await openMcp([grant], { ...options, workspace: root })
  try {
    if (broker.issues.length) fail()
    return { tools: broker.tools.map(row => ({ name: row.name.slice(grant.id.length + 2), description: row.description })) }
  } finally {
    await broker.cleanup()
  }
}

export async function openMcp(grants, { workspace, read, start, env = process.env, signal, load = registry,
  required = [], connectionTimeoutMs = 10000 } = {}) {
  if (!Array.isArray(grants) || grants.length > 24 || !Number.isSafeInteger(connectionTimeoutMs) ||
      connectionTimeoutMs < 1 || connectionTimeoutMs > 30000) fail()
  signal?.throwIfAborted()
  const mapping = new Map(), probes = new Map(), clients = new Set(), tools = [], issues = []
  let closed = false
  const root = await realpath(workspace)
  const rootStat = await lstat(root)
  const cleanup = async () => {
    closed = true
    for (const client of clients) client.close()
  }
  async function applicable(grant, operation = signal) {
    if (closed) fail()
    signal?.throwIfAborted()
    const current = await realpath(workspace)
    const stat = await lstat(current)
    if (current !== root || stat.dev !== rootStat.dev || stat.ino !== rootStat.ino ||
        (grant.workspace && grant.workspace !== root) ||
        (grant.workspaceIdentity && (stat.dev !== grant.workspaceIdentity[0] || stat.ino !== grant.workspaceIdentity[1]))) fail()
    if (grant.orca) return httpConnection(grant, operation, read)
    const servers = await load(env)
    const matches = servers.filter(s => hash(s) === grant.hash && s.id === grant.id &&
      s.name === grant.name && s.workspaces?.includes(root) && s.profiles?.includes(grant.profileId))
    if (matches.length !== 1) fail()
    return matches[0]
  }
  async function call(name, args, { signal: operation } = {}) {
    operation?.throwIfAborted()
    const entry = mapping.get(name)
    if (!entry || !object(args)) fail()
    if (!entry.grant.orca) return invoke(entry, args, operation)
    // Orca resolves per-workspace exclusions at connect time. Never use the
    // connection from discovery for a later request or replay a tools/call.
    const fresh = await open({ ...entry.grant, tools: [entry.policy.name] }, operation)
    if (!fresh) fail()
    try {
      const current = fresh.entries.get(name)
      if (!current || hash(current.inputSchema) !== hash(entry.inputSchema)) fail()
      return await invoke(current, args, operation)
    } finally {
      fresh.client.close()
      clients.delete(fresh.client)
    }
  }
  async function invoke({ client, policy, inputSchema, grant }, args, operation) {
    try {
      if (!grant.orca) await applicable(grant)
    } catch (error) {
      client.close()
      throw error
    }
    if (!inputSchema.required.every(key => Object.hasOwn(args, key)) ||
        !Object.entries(args).every(([key, value]) => policy.inputs.includes(key) &&
          (validArgument(value) || (grant.orca && key === 'libraryId' && typeof value === 'string' &&
            /^\/[\w.-]+(?:\/[\w.-]+){1,4}$/.test(value) && value.length <= 200 && !value.includes('..') && !containsCredential(value))) &&
          matchesType(value, inputSchema.properties[key]))) fail()
    const result = await client.request('tools/call', {
      name: policy.name, arguments: { ...args, ...policy.fixed },
    }, operation)
    // A revocation while the request was pending also withholds the result.
    await applicable(grant, operation).catch(error => { client.close(); throw error })
    if (result.isError || !Array.isArray(result.content)) fail()
    const content = result.content
      .filter(c => c?.type === 'text' && typeof c.text === 'string' && !containsCredential(c.text))
      .slice(0, 10).map(c => ({ type: 'text', text: c.text.slice(0, 4096) }))
    if (!content.length) fail()
    return { content }
  }
  async function open(grant, requestSignal) {
    let client
    // One deadline covers initialization and all tool pages, not each request.
    const deadline = AbortSignal.timeout(connectionTimeoutMs)
    const operation = AbortSignal.any([signal, requestSignal, deadline].filter(Boolean))
    try {
      operation.throwIfAborted()
      const config = await applicable(grant, operation)
      operation.throwIfAborted()
      client = connect(config, env, signal, grant.orca ? root : undefined, start)
      clients.add(client)
      const reply = await client.request('initialize', {
        protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'legion', version: '1' },
      }, operation)
      if (!supported.includes(reply.protocolVersion) || !reply.capabilities?.tools) fail()
      client.send({ method: 'notifications/initialized' })
      const entries = new Map(), exposed = []
      let cursor, page = 0
      do {
        operation.throwIfAborted()
        if (++page > 10) fail()
        const data = await client.request('tools/list', cursor ? { cursor } : {}, operation)
        if (!Array.isArray(data.tools) || data.tools.length > 256 ||
            (data.nextCursor !== undefined && typeof data.nextCursor !== 'string')) fail()
        for (const tool of data.tools) {
          if (grant.orca && grant.tools !== listing && !grant.tools.includes(tool?.name)) continue
          const policy = grant.orca ? readTool(tool) : config.tools.find(t => t.name === tool?.name)
          if (!policy || tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true) continue
          // Codex converts hyphens to underscores. Keep wire names distinct even
          // for servers that publish both spellings of the same operation.
          const name = grant.orca && grant.tools !== listing ?
            config.id + '_' + hash(tool.name).slice(0, 8) + '__' + tool.name.replaceAll('-', '_').slice(0, 40) :
            config.id + '__' + tool.name
          if (entries.has(name) || !id.test(name) || !object(tool.inputSchema) ||
              !object(tool.inputSchema.properties) ||
              (tool.inputSchema.required !== undefined && !Array.isArray(tool.inputSchema.required))) fail()
          const properties = policy.properties ?? Object.fromEntries(policy.inputs.map(k => [k, tool.inputSchema.properties[k] ?? { type: 'string' }]))
          const required = (tool.inputSchema.required || []).filter(k => !Object.hasOwn(policy.fixed, k))
          if (required.some(k => !policy.inputs.includes(k))) fail()
          const inputSchema = { type: 'object', properties, required, additionalProperties: false }
          for (const [key, value] of Object.entries(policy.fixed)) {
            const schema = tool.inputSchema.properties[key]
            if (schema !== undefined && !matchesType(value, schema)) fail()
          }
          entries.set(name, { client, policy, inputSchema, grant })
          exposed.push({ name, ...(grant.orca ? { annotations: { readOnlyHint: true, ...(tool.annotations.destructiveHint === false ? { destructiveHint: false } : {}) } } : {}),
            description: grant.orca ? grant.name + ' · ' + tool.name + ' · ' + policy.description : 'Consulta autorizada · ' + grant.name + ' · ' + tool.name, inputSchema })
        }
        cursor = data.nextCursor
      } while (cursor)
      if (grant.orca) {
        if (grant.tools !== listing && !entries.size) fail()
      } else if (!config.tools.every(t => entries.has(config.id + '__' + t.name))) fail()
      await applicable(grant, operation)
      operation.throwIfAborted()
      return { grant, client, entries, exposed, probe: config.probe }
    } catch {
      client?.close()
      clients.delete(client)
      requestSignal?.throwIfAborted()
      signal?.throwIfAborted()
      issues.push(grant.name + ' · conexão ou concessão indisponível neste checkout.')
      return null
    }
  }
  try {
    // Bound process creation independently of the number of profile preferences.
    const results = new Array(grants.length)
    let cursor = 0
    await Promise.all(Array.from({ length: Math.min(3, grants.length) }, async () => {
      while (cursor < grants.length) {
        const index = cursor++
        results[index] = await open(grants[index])
      }
    }))
    signal?.throwIfAborted()
    for (const result of results) {
      if (!result) continue
      if (result.grant.orca) {
        result.client.close()
        clients.delete(result.client)
      }
      if ([...result.entries.keys()].some(name => mapping.has(name))) {
        result.client.close()
        issues.push(result.grant.name + ' · identidade de ferramenta duplicada.')
        continue
      }
      for (const [name, entry] of result.entries) mapping.set(name, entry)
      tools.push(...result.exposed)
      if (result.probe) probes.set(result.grant.id, result.probe)
    }
    if (required.some(name => !results.some(result => result?.grant.name === name &&
        [...result.entries.keys()].every(key => mapping.get(key)?.client === result.client)))) {
      throw new Error('Integração obrigatória indisponível.')
    }
    return { tools, issues, cleanup, call, async probe(id) {
      const probe = probes.get(id)
      if (!probe) return false
      const result = await call(id + '__' + probe.name, probe.arguments, { signal })
      if (!result.content.some(part => part.text.trim())) fail()
      return true
    } }
  } catch (error) {
    await cleanup()
    throw error
  }
}

export async function probeIntegration(profile, name, workspace, signal, options = {}) {
  signal?.throwIfAborted()
  if (!profile?.mcp?.includes(name)) {
    return { status: 'unavailable', message: t('Integração sem vínculo com este perfil.') }
  }
  const { grants, issues } = await diagnoseMcp({ ...profile, mcp: [name] }, { ...options, workspace })
  signal?.throwIfAborted()
  if (!grants.length || issues.length) return { status: 'unavailable', message: issues.join(' ') }
  let broker
  try {
    broker = await openMcp(grants, { ...options, workspace, signal })
    if (broker.issues.length) return { status: 'error', message: broker.issues.join(' ') }
    if (grants[0].orca) return { status: 'unknown', message: broker.tools.length +
      ' ferramenta(s) HTTP autorizada(s) anunciada(s) pelo Orca neste checkout. Nenhuma consulta de dados executada.' }
    if (await broker.probe(grants[0].id)) {
      return { status: 'operational', message: t('A consulta de verificação autorizada foi concluída.') }
    }
    return {
      status: 'unknown',
      message: tn(broker.tools.length,
        '{n} ferramenta listada. Configure uma consulta de verificação para confirmar a operação.',
        '{n} ferramentas listadas. Configure uma consulta de verificação para confirmar a operação.'),
    }
  } catch {
    signal?.throwIfAborted()
    return { status: 'error', message: t('O MCP falhou ao iniciar ou concluir a consulta de verificação.') }
  } finally {
    await broker?.cleanup()
  }
}
