import { spawn } from 'node:child_process'
import { lstat, realpath, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { containsCredential } from './profiles.mjs'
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

async function resolveGrant(name, profile, workspace, servers) {
  const matches = servers.filter(
    s => s.name === name && s.profiles?.includes(profile.id) && s.workspaces?.includes(workspace)
  )
  if (matches.length !== 1) fail()
  const server = matches[0]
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
  return { id: server.id, name, profileId: profile.id, hash: hash(server) }
}

export async function diagnoseMcp(profile, { workspace, env = process.env, load = registry }) {
  const issues = [],
    grants = []
  if (profile.herdar_mcp !== false) return { issues: [t('Desative a herança de MCPs.')], grants }
  if (!profile.mcp.length) return { issues, grants }
  const config = await load(env).catch(() => [])
  const root = await realpath(workspace).catch(() => null)
  for (const name of profile.mcp) {
    try {
      if (!root) fail()
      const grant = await resolveGrant(name, profile, root, config)
      if (grants.some(g => g.id === grant.id)) fail()
      grants.push(grant)
    } catch {
      issues.push(t('{name} · falta uma política de leitura local para o perfil e o checkout.', { name }))
    }
  }
  return { issues, grants }
}

function connect(config, env, signal) {
  const vars = { PATH: '/usr/bin:/bin', LANG: 'C' }
  for (const variable of config.env || []) {
    if (!env[variable]) fail()
    vars[variable] = env[variable]
  }
  const proc = spawn(config.command, config.args, {
    cwd: '/',
    env: vars,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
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
    if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL')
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
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }
  function request(method, params) {
    if (closed || pending.size >= 8) fail()
    const id = ++cursor
    return new Promise((resolve, reject) => {
      const timer = setTimeout(close, 7000)
      pending.set(id, {
        finish(result) {
          clearTimeout(timer)
          pending.delete(id)
          if (object(result)) resolve(result)
          else reject(new Error('unavailable'))
        },
      })
      send({ id, method, params })
    })
  }
  return { request, send, close }
}

export async function openMcp(grants, { workspace, env = process.env, signal, load = registry }) {
  const mapping = new Map(),
    probes = new Map(),
    clients = [],
    tools = []
  const cleanup = async () => {
    for (const client of clients) client.close()
  }
  async function call(name, args, { signal: operation } = {}) {
    operation?.throwIfAborted()
    const entry = mapping.get(name)
    if (!entry || !object(args)) fail()
    const { client, policy, inputSchema } = entry
    if (
      !inputSchema.required.every(key => Object.hasOwn(args, key)) ||
      !Object.entries(args).every(
        ([key, value]) =>
          policy.inputs.includes(key) && validArgument(value) && matchesType(value, inputSchema.properties[key])
      )
    )
      fail()
    const result = await client.request('tools/call', {
      name: policy.name,
      arguments: { ...args, ...policy.fixed },
    })
    if (result.isError || !Array.isArray(result.content)) fail()
    const content = result.content
      .filter(c => c.type === 'text' && !containsCredential(c.text) && typeof c.text === 'string')
      .slice(0, 10)
      .map(c => ({ type: 'text', text: c.text.slice(0, 4096) }))
    if (!content.length) fail()
    return { content }
  }
  try {
    if (grants.length) {
      const servers = await load(env)
      const root = await realpath(workspace)
      for (const grant of grants) {
        signal?.throwIfAborted()
        const config = servers.find(
          s =>
            hash(s) === grant.hash &&
            s.id === grant.id &&
            s.workspaces.includes(root) &&
            s.profiles.includes(grant.profileId)
        )
        if (!config) fail()
        const client = connect(config, env, signal)
        clients.push(client)
        const reply = await client.request('initialize', {
          protocolVersion: protocol,
          capabilities: {},
          clientInfo: { name: 'legion', version: '1' },
        })
        if (!supported.includes(reply.protocolVersion) || !reply.capabilities?.tools) fail()
        client.send({ method: 'notifications/initialized' })
        let cursor,
          page = 0
        do {
          if (++page > 10) fail()
          const data = await client.request('tools/list', cursor ? { cursor } : {})
          for (const tool of data.tools) {
            const policy = config.tools.find(t => t.name === tool.name)
            if (!policy || tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true)
              continue
            const name = config.id + '__' + tool.name
            if (mapping.has(name) || !id.test(name)) fail()
            const properties = Object.fromEntries(
              policy.inputs.map(k => [k, tool.inputSchema?.properties?.[k] ?? { type: 'string' }])
            )
            const required = (tool.inputSchema?.required || []).filter(k => !Object.hasOwn(policy.fixed, k))
            if (required.some(k => !policy.inputs.includes(k))) fail()
            const inputSchema = { type: 'object', properties, required, additionalProperties: false }
            for (const [key, value] of Object.entries(policy.fixed)) {
              const schema = tool.inputSchema?.properties?.[key]
              if (schema !== undefined && !matchesType(value, schema)) fail()
            }
            mapping.set(name, { client, policy, inputSchema })
            tools.push({
              name,
              description: 'Consulta autorizada · ' + grant.name + ' · ' + tool.name,
              inputSchema,
            })
          }
          cursor = data.nextCursor
        } while (cursor)
        if (!config.tools.every(t => mapping.has(config.id + '__' + t.name))) fail()
        if (config.probe) probes.set(config.id, config.probe)
      }
    }
    return {
      tools,
      cleanup,
      call,
      async probe(id) {
        const probe = probes.get(id)
        if (!probe) return false
        const result = await call(id + '__' + probe.name, probe.arguments, { signal })
        if (!result.content.some(part => part.text.trim())) fail()
        return true
      },
    }
  } catch (e) {
    await cleanup()
    throw e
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
