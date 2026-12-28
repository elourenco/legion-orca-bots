// Consumo de tokens por tentativa, lido dos totais que o Orca grava por sessão de agente.
// São arquivos privados do Orca: o formato pode mudar sem aviso, e eles só são regravados quando o Orca
// varre as sessões, o que pode levar dias. sources.*.updatedAt diz de quando é a leitura.
// Só totais, horários e pastas entram aqui, nunca o texto das conversas. Sem medição, o chamador estima.
//
// Conferido no Orca 1.4.324 (schemaVersion 7 nos dois arquivos, scanState.lastScanCompletedAt em ms):
// - Claude e Codex gravam firstTimestamp e lastTimestamp em ISO.
// - Só o Claude tem lastCwd. No Codex a pasta vem de locationBreakdown[].locationKey, que é
//   'cwd:<caminho>' ou 'worktree:<repoId>::<caminho>'. primaryWorktreeId é '<repoId>::<caminho>' ou null.
// - No Codex totalTokens = entrada + saída: o cache está dentro da entrada e o raciocínio dentro da saída.
// - No Claude a entrada não inclui leitura de cache, e a escrita de 1h é parte da escrita de cache.
import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, posix, resolve, sep, win32 } from 'node:path'

const files = { claude: 'orca-claude-usage.json', codex: 'orca-codex-usage.json' }
const schema = 7
const fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']
const zero = () => Object.fromEntries(fields.map(key => [key, 0]))

// Mesma pasta de dados que o Orca usa, inclusive quando ela foi trocada por ORCA_USER_DATA_PATH.
export function usageFolder(env = process.env, platform = process.platform) {
  const path = platform === 'win32' ? win32 : posix
  const home = env.HOME || env.USERPROFILE || homedir()
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'orca')
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'orca')
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orca')
}

// Campo ruim vale 0: um número torto não pode virar consumo.
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const time = value => {
  const at = typeof value === 'string' ? Date.parse(value) : value
  return Number.isFinite(at) && at > 0 ? at : 0
}
// Sem resolver links: os dois lados são comparados como foram escritos.
const folderOf = value => typeof value === 'string' && isAbsolute(value) ? resolve(value) : ''
const worktreeOf = id => typeof id === 'string' && id.includes('::') ? folderOf(id.slice(id.indexOf('::') + 2)) : ''
// Por segmento: '/a/bc' não está dentro de '/a/b'.
const inside = (folder, parent) => folder === parent || folder.startsWith(parent.endsWith(sep) ? parent : parent + sep)
// Só Claude e Codex têm arquivo de consumo por sessão. Os outros agentes ficam sem medição.
const familyOf = agent => typeof agent !== 'string' ? '' : agent.startsWith('claude') ? 'claude' : agent === 'codex' ? 'codex' : ''

// Sessão sem pasta própria fica com a do local onde mais gastou.
function mainFolder(rows) {
  let best = '', most = -1
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = typeof row?.locationKey === 'string' ? row.locationKey : ''
    const folder = key.startsWith('cwd:') ? folderOf(key.slice(4)) : worktreeOf(row?.worktreeId)
    const spent = count(row?.inputTokens) + count(row?.outputTokens)
    if (folder && spent > most) [best, most] = [folder, spent]
  }
  return best
}

const tokens = {
  claude: row => ({
    inputTokens: count(row.totalInputTokens), outputTokens: count(row.totalOutputTokens),
    cacheReadTokens: count(row.totalCacheReadTokens), cacheWriteTokens: count(row.totalCacheWriteTokens), reasoningTokens: 0,
  }),
  codex: row => {
    const [input, cached, output, sum] = ['totalInputTokens', 'totalCachedInputTokens', 'totalOutputTokens', 'totalTokens'].map(key => count(row[key]))
    // O cache só fica fora da entrada quando o próprio total diz isso, ou quando nem caberia nela.
    const apart = cached > input || (cached > 0 && sum === input + cached + output)
    // O raciocínio segue dentro da saída: reasoningTokens informa a parcela, não soma de novo.
    return {
      inputTokens: apart ? input : input - cached, outputTokens: output,
      cacheReadTokens: cached, cacheWriteTokens: 0, reasoningTokens: count(row.totalReasoningOutputTokens),
    }
  },
}

function normalize(agent, row) {
  const model = row.model ?? row.primaryModel
  return {
    agent, id: typeof row.sessionId === 'string' ? row.sessionId : '',
    start: time(row.firstTimestamp), end: time(row.lastTimestamp), model: typeof model === 'string' ? model : '',
    cwd: folderOf(row.lastCwd) || mainFolder(row.locationBreakdown), worktree: worktreeOf(row.primaryWorktreeId),
    ...tokens[agent](row),
  }
}

async function load(agent, folder, maxBytes) {
  const none = status => ({ sessions: [], source: { status, updatedAt: 0 } })
  // Pasta relativa leria o que estivesse no diretório atual.
  if (typeof folder !== 'string' || !isAbsolute(folder)) return none('missing')
  const file = join(folder, files[agent])
  let info, data
  try {
    info = await lstat(file)
    // Link, pasta ou arquivo gigante não é o que o Orca grava.
    if (!info.isFile() || info.size > maxBytes) return none('unreadable')
    data = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    return none(['ENOENT', 'ENOTDIR'].includes(error?.code) ? 'missing' : 'unreadable')
  }
  const updatedAt = time(data?.scanState?.lastScanCompletedAt) || Math.round(info.mtimeMs)
  const version = data?.schemaVersion
  const known = version == null || (typeof version === 'number' && version <= schema)
  if (!known || !Array.isArray(data?.sessions)) return { sessions: [], source: { status: 'unsupported', updatedAt } }
  const sessions = data.sessions.filter(row => row && typeof row === 'object').map(row => normalize(agent, row))
  return { sessions, source: { status: 'ok', updatedAt } }
}

export async function readUsage({ folder = usageFolder(), maxBytes = 64 * 1024 * 1024 } = {}) {
  const [claude, codex] = await Promise.all(Object.keys(files).map(agent => load(agent, folder, maxBytes)))
  return { sessions: [...claude.sessions, ...codex.sessions], sources: { claude: claude.source, codex: codex.source } }
}

function add(byAttempt, id, session) {
  const metrics = byAttempt.get(id) ?? { ...zero(), sessions: 0, source: 'orca' }
  for (const key of fields) metrics[key] += count(session[key])
  metrics.sessions++
  byAttempt.set(id, metrics)
}

// Uma sessão é da tentativa quando é do mesmo agente, roda no checkout dela e começou enquanto ela rodava.
// Casar com mais de uma não escolhe nenhuma: a divisão seria inventada.
export function attribute(sessions, attempts, { now = Date.now(), slack = 5000 } = {}) {
  const rows = attempts.map(attempt => ({
    id: attempt.id, family: familyOf(attempt.agent), cwd: folderOf(attempt.cwd), start: time(attempt.start), end: time(attempt.end) || now,
  })).filter(row => row.family && row.cwd)
  const byAttempt = new Map(), shared = []
  let unmatched = 0
  for (const session of sessions) {
    const folders = [session.cwd, session.worktree].map(folderOf).filter(Boolean)
    const here = rows.filter(row => row.family === session.agent && folders.some(folder => inside(folder, row.cwd)))
    // Sem horário, a pasta só basta quando não há outra tentativa do mesmo agente ali.
    const hits = session.start ? here.filter(row => row.start && session.start >= row.start - slack && session.start <= row.end + slack)
      : here.length === 1 ? here : []
    if (hits.length > 1) shared.push(session)
    else if (hits.length) add(byAttempt, hits[0].id, session)
    else unmatched++
  }
  return { byAttempt, shared, unmatched }
}

// As contas puras ficam onde o painel também alcança.
export { billable, estimate, total } from './consumption.mjs'
