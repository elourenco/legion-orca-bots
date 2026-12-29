// Consumo lido dos registros que os próprios agentes gravam neste computador. Sai daqui só número, horário,
// modelo e pasta: o texto das conversas não é guardado nem devolvido.
// Formatos conferidos no Claude Code (~/.claude/projects/<pasta>/<sessão>.jsonl, uso por mensagem, repetido a
// cada bloco da mesma resposta) e no Codex CLI (~/.codex/sessions/AAAA/MM/DD/rollout-*.jsonl, total acumulado
// em token_count). Um formato que mude vira sessão sem número, nunca erro.
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const time = value => { const at = typeof value === 'string' ? Date.parse(value) : value; return Number.isFinite(at) && at > 0 ? at : 0 }
const maxFiles = 400, maxBytes = 512 * 1024 * 1024, day = 24 * 60 * 60 * 1000
const familyOf = agent => /^claude/i.test(agent ?? '') ? 'claude' : /^codex/i.test(agent ?? '') ? 'codex' : null
const zero = () => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 })

export const claudeHome = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const codexHome = (env = process.env) => env.CODEX_HOME || join(homedir(), '.codex')
// O Claude Code nomeia a pasta do projeto trocando por hífen tudo que não é letra nem número.
export const claudeFolder = (cwd, env) => join(claudeHome(env), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))

async function eachLine(file, visit, signal) {
  const stream = createReadStream(file, { encoding: 'utf8', signal })
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) if (visit(line) === false) break
  } finally { stream.destroy() }
}

const listed = async folder => (await readdir(folder, { withFileTypes: true }).catch(() => []))
const recent = async (folder, names, since) => (await Promise.all(names.map(async name => {
  const info = await stat(join(folder, name)).catch(() => null)
  return info?.isFile() && info.mtimeMs >= since && info.size <= maxBytes ? { file: join(folder, name), name, size: info.size } : null
}))).filter(Boolean)

// O marcador "Legion <tentativa>" abre o briefing: achado na sessão, diz de qual tentativa ela é.
function markersIn(line, ids, found) {
  if (found.size === ids.length || !line.includes('Legion ')) return
  for (const id of ids) if (!found.has(id) && line.includes('Legion ' + id)) found.add(id)
}
// Sem o marcador destas tentativas e com o de outra: a sessão é de outra entrega, rodando ao mesmo tempo na mesma
// pasta. Pela pasta e pelo horário ela entraria também na conta desta.
const anyMarker = /Legion [\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12} · /
const elsewhere = session => session.other && !session.markers.length

async function claudeFile(file, ids, signal, session) {
  const byMessage = new Map()
  let seen = 0
  await eachLine(file, line => {
    if (seen++ < 400) { markersIn(line, ids, session.markers); session.other ||= anyMarker.test(line) }
    if (!line.includes('"usage"') || !line.includes('"assistant"')) return
    let row
    try { row = JSON.parse(line) } catch { return }
    const usage = row?.type === 'assistant' && row.message?.usage
    if (!usage || typeof usage !== 'object') return
    const at = time(row.timestamp)
    if (at) { session.start = session.start ? Math.min(session.start, at) : at; session.end = Math.max(session.end, at) }
    if (typeof row.cwd === 'string') session.cwd ||= row.cwd
    if (typeof row.message.model === 'string' && !row.message.model.startsWith('<')) session.model = row.message.model
    // A última linha de cada resposta traz a contagem final dela.
    byMessage.set(row.message.id || row.uuid || seen, usage)
  }, signal)
  for (const usage of byMessage.values()) {
    session.inputTokens += count(usage.input_tokens)
    session.outputTokens += count(usage.output_tokens)
    session.cacheReadTokens += count(usage.cache_read_input_tokens)
    session.cacheWriteTokens += count(usage.cache_creation_input_tokens)
  }
  session.messages += byMessage.size
}

async function claudeSessions(cwd, { since, ids, env, signal }) {
  const folder = claudeFolder(cwd, env)
  const entries = await listed(folder)
  const files = await recent(folder, entries.filter(row => row.isFile() && row.name.endsWith('.jsonl')).map(row => row.name), since)
  const sessions = []
  for (const { file, name } of files.slice(0, maxFiles)) {
    const id = name.slice(0, -'.jsonl'.length)
    const session = { agent: 'claude', id, start: 0, end: 0, model: '', cwd: '', ...zero(), messages: 0, markers: new Set() }
    try {
      await claudeFile(file, ids, signal, session)
      // Subagentes da sessão gravam ao lado e gastam da mesma conta.
      const side = join(folder, id, 'subagents')
      for (const row of await listed(side)) {
        if (row.isFile() && /^agent-.+\.jsonl$/.test(row.name)) await claudeFile(join(side, row.name), [], signal, session)
      }
    } catch (error) {
      if (signal?.aborted) throw error
      continue
    }
    if (session.messages) sessions.push({ ...session, cwd: session.cwd || cwd, markers: [...session.markers] })
  }
  return sessions
}

async function codexFile(file, ids, signal) {
  const session = { agent: 'codex', id: '', start: 0, end: 0, model: '', cwd: '', ...zero(), markers: new Set() }
  let banked = zero(), last = null, seen = 0
  const bank = usage => {
    if (!usage) return
    const cached = count(usage.cached_input_tokens), written = count(usage.cache_write_input_tokens)
    // A entrada do Codex já inclui o cache, e a saída já inclui o raciocínio.
    banked.inputTokens += Math.max(0, count(usage.input_tokens) - cached - written)
    banked.outputTokens += count(usage.output_tokens)
    banked.cacheReadTokens += cached
    banked.cacheWriteTokens += written
    banked.reasoningTokens += count(usage.reasoning_output_tokens)
  }
  await eachLine(file, line => {
    if (seen++ < 400) { markersIn(line, ids, session.markers); session.other ||= anyMarker.test(line) }
    const meta = seen === 1 || line.includes('"session_meta"'), context = line.includes('"turn_context"'), tokens = line.includes('"token_count"')
    if (!meta && !context && !tokens) return
    let row
    try { row = JSON.parse(line) } catch { return }
    const payload = row?.payload
    if (!payload || typeof payload !== 'object') return
    const at = time(row.timestamp)
    if (at) { session.start ||= at; session.end = Math.max(session.end, at) }
    if (row.type === 'session_meta') {
      if (typeof payload.cwd === 'string') session.cwd = payload.cwd
      if (typeof payload.id === 'string') session.id = payload.id
      session.start = time(payload.timestamp) || session.start
    } else if (row.type === 'turn_context') {
      if (typeof payload.model === 'string') session.model = payload.model
      if (typeof payload.cwd === 'string') session.cwd ||= payload.cwd
    } else if (row.type === 'event_msg' && payload.type === 'token_count') {
      const total = payload.info?.total_token_usage
      if (!total || typeof total !== 'object') return
      // O total é acumulado. Se ele recuar, a contagem recomeçou: o trecho anterior fica guardado.
      if (last && count(total.total_tokens ?? total.input_tokens) < count(last.total_tokens ?? last.input_tokens)) bank(last)
      last = total
    }
  }, signal)
  bank(last)
  return { ...session, ...banked, markers: [...session.markers] }
}

async function codexSessions(folders, { since, until, ids, env, signal }) {
  const root = join(codexHome(env), 'sessions')
  const sessions = []
  let budget = maxFiles
  // As sessões ficam na pasta do dia em que começaram. O dia anterior cobre fuso e virada.
  for (let at = since - day; at <= until + day && budget > 0; at += day) {
    const date = new Date(at)
    const folder = join(root, String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'))
    const names = (await listed(folder)).filter(row => row.isFile() && row.name.endsWith('.jsonl')).map(row => row.name)
    for (const { file } of (await recent(folder, names, since)).slice(0, budget)) {
      budget--
      let session
      try { session = await codexFile(file, ids, signal) } catch (error) {
        if (signal?.aborted) throw error
        continue
      }
      if (session.cwd && folders.some(cwd => session.cwd === cwd || session.cwd.startsWith(cwd + '/'))) {
        sessions.push({ ...session, id: session.id || file })
      }
    }
  }
  return sessions
}

// attempts: [{ id, agent, cwd, start, end }]. Devolve as sessões que podem ser delas e o estado de cada fonte:
// 'ok' quando a pasta dos registros existe, 'missing' quando não, null quando nenhuma tentativa usa o agente.
export async function readTranscripts(attempts, { env = process.env, now = Date.now(), slack = 5000, signal } = {}) {
  const rows = attempts.map(row => ({ ...row, family: familyOf(row.agent) })).filter(row => row.family && row.cwd && time(row.start))
  const sources = { claude: null, codex: null }
  const sessions = []
  for (const family of ['claude', 'codex']) {
    const mine = rows.filter(row => row.family === family)
    if (!mine.length) continue
    const root = family === 'claude' ? join(claudeHome(env), 'projects') : join(codexHome(env), 'sessions')
    const present = await stat(root).then(info => info.isDirectory(), () => false)
    sources[family] = { status: present ? 'ok' : 'missing' }
    if (!present) continue
    const since = Math.min(...mine.map(row => row.start)) - slack
    const until = Math.max(...mine.map(row => time(row.end) || now)) + slack
    const ids = mine.map(row => row.id)
    const folders = [...new Set(mine.map(row => row.cwd))]
    if (family === 'codex') sessions.push(...await codexSessions(folders, { since, until, ids, env, signal }))
    else for (const cwd of folders) sessions.push(...await claudeSessions(cwd, { since, ids, env, signal }))
  }
  return { sessions: sessions.filter(session => !elsewhere(session)).map(({ other, ...session }) => session), sources }
}
