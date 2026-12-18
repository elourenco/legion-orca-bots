import { spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { access, mkdir, open, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { basename, dirname, isAbsolute, join } from 'node:path'

const maximumOutput = 2 * 1024 * 1024
const maximumRequest = 1024 * 1024

export const providers = Object.freeze({
  codex: { cli: 'codex', key: 'LEGION_CODEX_API_KEY', host: 'api.openai.com' },
  claude: { cli: 'claude', key: 'LEGION_CLAUDE_API_KEY', host: 'api.anthropic.com' },
  antigravity: { cli: 'agy', key: 'LEGION_ANTIGRAVITY_API_KEY', host: 'generativelanguage.googleapis.com' },
})

export function providerKey(provider, env) {
  const value = env[providers[provider].key]
  return typeof value === 'string' && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value) ? value : null
}

export async function findProgram(name, path) {
  const candidates = isAbsolute(name) ? [name] : (path || '').split(':')
    .filter(dir => isAbsolute(dir)).map(dir => join(dir, name))
  for (const candidate of candidates) {
    try {
      await access(candidate, 1)
      if ((await stat(candidate)).isFile()) return await realpath(candidate)
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
    }
  }
  return null
}

export async function findProvider(provider, env) {
  const { cli } = providers[provider]
  const executable = await findProgram(cli, env.PATH)
  if (!executable || provider !== 'codex' || basename(executable) !== 'codex.js') return executable
  // The npm launcher is JavaScript. Launch the bundled native executable so the
  // OS policy does not have to let the worker start node, sh, or `env`.
  const packagePlatform = `${process.platform}-${process.arch}`
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch]
  const host = { darwin: 'apple-darwin', linux: 'unknown-linux-musl' }[process.platform]
  if (!cpu || !host) return null
  return findProgram(join(dirname(executable), '..', 'node_modules', '@openai',
    `codex-${packagePlatform}`, 'vendor', `${cpu}-${host}`, 'bin', 'codex'))
}

export async function nativeProgram(executable) {
  if (!executable) return false
  const file = await open(executable, 'r')
  try {
    const magic = Buffer.alloc(4)
    await file.read(magic, 0, magic.length, 0)
    return ['cffaedfe', 'feedfacf', 'cafebabe', 'cafebabf', '7f454c46'].includes(magic.toString('hex'))
  } finally {
    await file.close()
  }
}

export async function containment(env) {
  if (process.platform === 'darwin') return findProgram('/usr/bin/sandbox-exec')
  if (process.platform === 'linux') return findProgram('bwrap', env.PATH)
  return null
}

export async function isolatedCommand({ sandbox, binary, session, state, port, provider, args }) {
  if (process.platform === 'darwin') {
    const literal = target => `(literal ${JSON.stringify(target)})`
    const subpath = target => `(subpath ${JSON.stringify(target)})`
    const runtime = ['/usr/lib', '/System/Library', '/private/etc/ssl', '/private/var/db/timezone']
    const tmp = join(state, 'tmp')
    const roots = [session, state, ...runtime].map(subpath).join(' ')
    const devices = ['/dev/null', '/dev/random', '/dev/urandom', '/private/etc/hosts'].map(literal).join(' ')
    const rules = [
      '(version 1)',
      '(deny default)',
      '(allow process-fork)',
      `(allow process-exec ${literal(binary)})`,
      '(allow signal (target same-sandbox))',
      '(allow process-info* (target same-sandbox))',
      '(allow sysctl-read (sysctl-name-prefix "hw.") (sysctl-name "kern.osrelease") (sysctl-name "kern.osproductversion") (sysctl-name "kern.version") (sysctl-name "kern.argmax") (sysctl-name "kern.secure_kernel") (sysctl-name "kern.maxfilesperproc"))',
      '(allow file-read-metadata)',
      `(allow file-read* (literal "/") ${literal(binary)} ${roots} ${devices})`,
      `(allow file-write* ${subpath(state)} (literal "/dev/null"))`,
      `(allow file-map-executable ${literal(binary)} ${subpath('/usr/lib')} ${subpath('/System/Library')})`,
    ]
    if (provider === 'codex') rules.push(
      '(allow ipc-posix-shm-read* (ipc-posix-name-prefix "apple.cfprefs."))',
      '(allow mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))',
    )
    if (provider === 'claude') rules.push('(allow file-read* (subpath "/usr/share/icu"))')
    // AGY's embedded server binds to loopback even when the shared server is disabled.
    if (provider === 'antigravity') rules.push('(allow network-bind network-inbound (local ip "localhost:*"))')
    if (port) rules.push(`(allow network-outbound (remote ip "localhost:${port}"))`)
    return [sandbox, ['-p', rules.join('\n'), binary, ...args], tmp]
  }
  if (process.platform === 'linux' && !port) {
    const mounts = []
    for (const path of ['/usr/lib', '/usr/lib64', '/lib', '/lib64']) {
      if (await stat(path).catch(() => null)) mounts.push('--ro-bind', path, path)
    }
    return [sandbox, ['--unshare-all', '--die-with-parent', '--new-session',
      ...mounts, '--dev', '/dev', '--proc', '/proc', '--ro-bind', binary, binary,
      '--ro-bind', session, session, '--bind', state, state, '--chdir', session,
      '--', binary, ...args], join(state, 'tmp')]
  }
  throw new Error('O host não oferece contenção de rede para esta execução.')
}

export async function isolatedEnvironment({ state, provider, port, secret, mcpSecret }) {
  const home = join(state, 'home')
  const tmp = join(state, 'tmp')
  await Promise.all([mkdir(home, { recursive: true, mode: 0o700 }), mkdir(tmp, { recursive: true, mode: 0o700 })])
  const env = {
    HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp, PATH: '/usr/bin:/bin', LANG: 'C', CI: '1',
    GODEBUG: 'netdns=go',
    XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'),
    CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'),
    CLAUDE_CODE_TMPDIR: tmp, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1',
  }
  await mkdir(env.CODEX_HOME, { recursive: true, mode: 0o700 })
  if (!port) return env
  const base = `http://127.0.0.1:${port}`
  if (provider === 'codex') Object.assign(env, { CODEX_API_KEY: secret, LEGION_MODEL_RELAY_KEY: secret })
  if (provider === 'claude') Object.assign(env, { ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: secret })
  if (provider === 'antigravity') Object.assign(env, { GOOGLE_GEMINI_BASE_URL: base, GEMINI_API_KEY: secret })
  if (mcpSecret) env.LEGION_MCP_RELAY_KEY = mcpSecret
  return env
}

export async function configureLocalMcp(provider, state, port, secret, tools) {
  if (!tools.length) return null
  const names = tools.map(tool => tool.name)
  const address = `http://127.0.0.1:${port}/mcp`
  if (provider === 'codex') return { address, names }
  const headers = { Authorization: `Bearer ${secret}` }
  const path = provider === 'claude' ? join(state, 'legion-mcp.json') : join(state, 'home', '.gemini', 'config', 'mcp_config.json')
  const server = provider === 'claude' ? { type: 'http', url: address, headers } :
    { serverUrl: address, headers, enabledTools: names, timeoutSeconds: 8 }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, JSON.stringify({ mcpServers: { legion: server } }), { mode: 0o600, flag: 'wx' })
  return { path, names }
}

export function cliCommand(provider, { modelo, esforco }, port, mcp) {
  if (provider === 'codex') return {
    args: ['-a', 'never', 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral',
      '--skip-git-repo-check', '--sandbox', 'read-only', '--model', modelo,
      '-c', `model_reasoning_effort=${JSON.stringify(esforco)}`, '-c', 'web_search="disabled"',
      '-c', 'approval_policy="never"',
      '-c', 'mcp_oauth_credentials_store="disabled"', '--disable', 'apps', '--disable', 'plugins',
      '--disable', 'hooks', '--disable', 'multi_agent_v2', '--disable', 'tool_search',
      ...(port ? ['-c', 'model_provider="legion"', '-c', 'model_providers.legion.name="Legion"',
        '-c', `model_providers.legion.base_url="http://127.0.0.1:${port}/v1"`,
        '-c', 'model_providers.legion.env_key="LEGION_MODEL_RELAY_KEY"',
        '-c', 'model_providers.legion.wire_api="responses"', '-c', 'model_providers.legion.supports_websockets=false',
        '-c', 'model_providers.legion.request_max_retries=0', '-c', 'model_providers.legion.stream_max_retries=0'] : []),
      ...(mcp ? ['-c', `mcp_servers.legion.url=${JSON.stringify(mcp.address)}`, '-c', 'mcp_servers.legion.required=true',
        '-c', 'mcp_servers.legion.bearer_token_env_var="LEGION_MCP_RELAY_KEY"',
        '-c', `mcp_servers.legion.enabled_tools=${JSON.stringify(mcp.names)}`] : []),
      '--json', '-'],
    stdin: prompt => prompt,
  }
  if (provider === 'claude') return {
    args: ['--print', '--bare', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', mcp?.path || '{"mcpServers":{}}',
      '--disable-slash-commands', '--settings', '{"disableAllHooks":true}', '--tools', '', '--no-chrome',
      '--no-session-persistence', '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
      ...(mcp ? ['--allowedTools', 'mcp__legion__*'] : []),
      '--model', modelo, '--effort', esforco, '--output-format', 'json'],
    stdin: prompt => prompt,
  }
  return {
    args: ['--no-server', '--sandbox', '--disable-slash-commands',
      '--settings', JSON.stringify({ ...(port ? { modelProvider: 'gemini' } : {}),
        permissions: { allow: (mcp?.names || []).map(name => `mcp(legion/${name})`),
          deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)'] } }),
      '--model', modelo, '--effort', esforco,
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--print', ''],
    stdin: prompt => JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
  }
}

export function boundedProcess(executable, args, { cwd, env, stdin = '', signal, timeout = 30000, detached = true }) {
  return new Promise(resolve => {
    let bytes = 0
    let reason
    const output = []
    const errors = []
    let killTimer
    const child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached })
    const terminate = (cause) => {
      if (reason) return
      reason = cause
      const kill = (sig) => {
        try { if (child.pid) process.kill(detached ? -child.pid : child.pid, sig) } catch {}
      }
      kill('SIGTERM')
      killTimer = setTimeout(() => kill('SIGKILL'), 1000)
      killTimer.unref()
    }
    const capture = (target, chunk) => {
      bytes += chunk.length
      if (bytes > maximumOutput) terminate('limit')
      else target.push(chunk)
    }
    const timer = setTimeout(() => terminate('timeout'), timeout)
    timer.unref()
    const abort = () => terminate('cancelled')
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    child.stdout.on('data', chunk => capture(output, chunk))
    child.stderr.on('data', chunk => capture(errors, chunk))
    child.on('error', () => { reason ||= 'spawn' })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    child.once('close', (code, childSignal) => {
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      resolve({ code, signal: childSignal, reason, stdout: Buffer.concat(output).toString(), stderr: Buffer.concat(errors).toString() })
    })
  })
}

function secretMatches(actual, expected) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false
  const input = Buffer.from(actual)
  const bytes = Buffer.from(expected)
  return input.length === bytes.length && timingSafeEqual(input, bytes)
}

function modelRoute(provider, model, req, secret) {
  if (req.method !== 'POST' || !req.url?.startsWith('/') || req.url.startsWith('//')) return null
  const url = new URL(req.url, 'http://localhost')
  if (url.origin !== 'http://localhost') return null
  if (provider === 'codex') {
    if (url.pathname !== '/v1/responses' || url.search || !secretMatches(req.headers.authorization, `Bearer ${secret}`)) return null
    return url.pathname
  }
  if (provider === 'claude') {
    if (!['/v1/messages', '/v1/messages/count_tokens'].includes(url.pathname) ||
        !['', '?beta=true'].includes(url.search) || !secretMatches(req.headers['x-api-key'], secret)) return null
    return url.pathname + url.search
  }
  const base = `/v1beta/models/${model}:`
  if (!['generateContent', 'streamGenerateContent', 'countTokens'].some(method => url.pathname === base + method)) return null
  const provided = req.headers['x-goog-api-key'] || url.searchParams.get('key')
  if (!secretMatches(provided, secret) || [...url.searchParams.keys()].some(key => !['key', 'alt'].includes(key))) return null
  return url.pathname + (url.searchParams.get('alt') === 'sse' ? '?alt=sse' : '')
}

async function requestBody(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > maximumRequest) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function retainTools(provider, payload, tools) {
  const allowed = new Set(tools.map(tool => 'mcp__legion__' + tool.name))
  const shortNames = new Set(tools.map(tool => tool.name))
  const declared = Array.isArray(payload.tools) ? payload.tools : []
  let matched = []
  if (provider === 'antigravity') {
    const functionDeclarations = declared.flatMap(tool => tool?.functionDeclarations || [])
      .filter(tool => allowed.has(tool?.name) || (tools.length && tool?.name === 'call_mcp_tool'))
    if (functionDeclarations.length) matched.push({ functionDeclarations })
  } else {
    matched = declared.flatMap(tool => {
      if (allowed.has(tool?.name) && (!tool.type || tool.type === 'function')) return [tool]
      if (provider === 'codex' && tool?.type === 'namespace' && ['mcp__legion', 'mcp__legion__'].includes(tool.name) && Array.isArray(tool.tools)) {
        const scoped = tool.tools.filter(item => item?.type === 'function' && shortNames.has(item.name))
        if (scoped.length) return [{ ...tool, tools: scoped }]
      }
      return []
    })
  }
  delete payload.tools
  delete payload.additional_tools
  delete payload.mcp_servers
  delete payload.mcpServers
  delete payload.tool_choice
  delete payload.toolConfig
  delete payload.tool_config
  delete payload.parallel_tool_calls
  if (matched.length) payload.tools = matched
  return matched.length > 0
}

const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

async function mcpRequest(req, res, mcp, onList, signal) {
  if (!mcp || !secretMatches(req.headers.authorization, `Bearer ${mcp.secret}`) || req.headers.origin) {
    res.writeHead(403).end()
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end()
    return
  }
  const source = await requestBody(req)
  const call = source && JSON.parse(source.toString())
  if (!call || call.jsonrpc !== '2.0' || Array.isArray(call)) {
    res.writeHead(400).end()
    return
  }
  if (call.method === 'notifications/initialized') {
    res.writeHead(202).end()
    return
  }
  const id = call.id
  if (!['string', 'number'].includes(typeof id)) {
    res.writeHead(400).end()
    return
  }
  const args = call.params || {}
  let result
  let error
  if (call.method === 'initialize') {
    const protocolVersion = protocolVersions.includes(args.protocolVersion) ? args.protocolVersion : protocolVersions[0]
    result = { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legion', version: '1' } }
  } else if (call.method === 'tools/list') {
    result = { tools: mcp.tools }
    onList()
  } else if (call.method === 'ping') {
    result = {}
  } else if (call.method === 'tools/call') {
    if (!mcp.tools.some(tool => tool.name === args.name)) {
      error = { code: -32602, message: 'Tool outside worker scope' }
    } else {
      try {
        result = await mcp.call(args.name, args.arguments || {}, { signal: signal ?
          AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) })
        if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw new Error('limit')
      } catch {
        result = { content: [{ type: 'text', text: 'A ferramenta não pôde concluir a operação neste escopo.' }], isError: true }
      }
    }
  } else {
    error = { code: -32601, message: 'Unsupported method' }
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...(error ? { error } : { result }) }))
}

export async function modelRelay({ provider, model, key, secret, probe, probeResponse, mcp, signal }) {
  const { host } = providers[provider]
  let served = 0
  let pending = 0
  let observed = false
  let toolsListed = false
  let toolsAdvertised = false
  let mcpRequests = 0
  let mcpPending = 0
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 15000 }, async (req, res) => {
    try {
      if (req.url === '/mcp') {
        if (mcpRequests >= 64 || mcpPending >= 4) {
          res.writeHead(429).end()
          return
        }
        mcpRequests++
        mcpPending++
        res.once('close', () => { mcpPending-- })
        await mcpRequest(req, res, mcp, () => { toolsListed = true }, signal)
        return
      }
      const route = modelRoute(provider, model, req, secret)
      if (!route || pending >= 2 || served >= 24) {
        res.writeHead(403).end()
        return
      }
      pending++
      served++
      res.once('close', () => { pending-- })
      const source = await requestBody(req)
      if (!source) {
        res.writeHead(413).end()
        return
      }
      const payload = JSON.parse(source.toString())
      if (!payload || Array.isArray(payload) || typeof payload !== 'object' ||
          (provider !== 'antigravity' && payload.model !== model)) {
        res.writeHead(422).end()
        return
      }
      observed = true
      if (retainTools(provider, payload, mcp?.tools || [])) toolsAdvertised = true
      if (probe) {
        const reply = probeResponse?.({ route, stream: payload.stream === true }) || { status: 400,
          type: 'application/json', body: '{"error":{"message":"Legion offline model probe"}}' }
        res.writeHead(reply.status, { 'content-type': reply.type }).end(reply.body)
        return
      }
      // Filter client declarations. Keep provider-hosted search, code execution
      // and remote MCP off the wire. The only calls left return to this relay.
      const body = Buffer.from(JSON.stringify(payload))
      const headers = { 'content-type': 'application/json', 'content-length': body.length }
      if (provider === 'codex') headers.authorization = `Bearer ${key}`
      if (provider === 'claude') {
        headers['x-api-key'] = key
        headers['anthropic-version'] = req.headers['anthropic-version'] || '2023-06-01'
        if (req.headers['anthropic-beta']) headers['anthropic-beta'] = req.headers['anthropic-beta']
      }
      if (provider === 'antigravity') headers['x-goog-api-key'] = key
      const upstream = request({ hostname: host, path: route, method: 'POST', headers, timeout: 300000 }, response => {
        if (response.statusCode >= 300 && response.statusCode < 400) {
          response.resume()
          res.writeHead(502).end()
          return
        }
        res.writeHead(response.statusCode || 502, { 'content-type': response.headers['content-type'] || 'application/json' })
        response.pipe(res)
      })
      res.once('close', () => upstream.destroy())
      upstream.once('timeout', () => upstream.destroy())
      upstream.once('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
      upstream.end(body)
    } catch {
      if (!res.headersSent && !res.destroyed) res.writeHead(400)
      res.end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    port: server.address().port,
    observed: () => observed,
    observedTools: () => toolsListed && toolsAdvertised,
    close() { server.close(); server.closeAllConnections() },
  }
}
