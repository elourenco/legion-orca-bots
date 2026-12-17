import { execFile } from 'node:child_process'
import { readdir, readFile, lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

export const root = fileURLToPath(new URL('../', import.meta.url))
const macCLI = '/Applications/Orca.app/Contents/Resources/bin/orca'
const localCLI = process.env.ORCA_CLI_COMMAND
const cli = localCLI && isAbsolute(localCLI) ? localCLI
  : process.platform === 'darwin' ? macCLI : process.platform === 'linux' ? 'orca-ide' : 'orca'
const python = process.platform === 'win32' ? 'python' : 'python3'
const limit = 8 * 1024 * 1024

// Only fixed executables and argument lists. Never pass command strings or child output to the frame.
function execute(program, args, signal, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(program, args, {
      cwd: root, signal, timeout: 12000, maxBuffer: limit, encoding: 'buffer', windowsHide: true,
    }, (error, data) => {
      if (error) {
        const missing = program === python ? 'python' : 'cli'
        reject(new Error(error.code === 'ENOENT' ? missing : error.killed ? 'timeout' : 'unavailable'))
      } else resolve(data)
    })
    // A short-lived CLI can close its end before we finish sending a large snapshot.
    child.stdin.on('error', () => reject(new Error('unavailable')))
    child.stdin.end(input)
  })
}

async function orcaRead(args, signal) {
  const data = await execute(cli, ['bot', ...args, '--environment', 'local', '--json'], signal)
  const reply = JSON.parse(data.toString())
  if (!reply.ok || !reply.result) throw new Error('unavailable')
  return reply.result
}

export function pack(settings, signal) {
  return execute(python, ['-I', '-B', 'plugin/setup.py'], signal, JSON.stringify(settings))
}

const file = async path => (await lstat(path).catch(() => null))?.isFile() === true
const directory = async path => (await lstat(path).catch(() => null))?.isDirectory() === true

// Registration folders are not IDs. Only match local registrations, never a paired host by name.
export async function registry(roles, base = join(homedir(), '.orca', 'bots'), wanted) {
  if (!await directory(base)) return []
  const bots = []
  const ids = new Set()
  const ambiguous = new Set()
  for (const row of await readdir(base, { withFileTypes: true })) {
    if (!row.isDirectory()) continue
    const path = join(base, row.name)
    const meta = join(path, 'bot.json')
    if (!await file(meta)) continue
    const bot = await readFile(meta, 'utf8').then(JSON.parse).catch(() => null)
    if (wanted && bot?.id !== wanted) continue
    if (!bot || !/^[\w][\w.-]{0,127}$/.test(bot.id) || typeof bot.id !== 'string' ||
        typeof bot.name !== 'string' || !bot.name.trim() || typeof bot.agent !== 'string') continue
    if (ids.has(bot.id)) ambiguous.add(bot.id)
    ids.add(bot.id)
    const installed = []
    if (await directory(join(path, 'skills'))) {
      for (const role of roles) {
        const skill = role.chave === 'qa-engineer' ? 'qa-report' : `legion-${role.chave}`
        const folder = join(path, 'skills', skill)
        if (await directory(folder) && await file(join(folder, 'SKILL.md'))) installed.push(role.chave)
      }
    }
    bots.push({ id: bot.id, name: bot.name, agent: bot.agent, role: installed.length === 1 ? installed[0] : null })
  }
  const valid = bots.filter(bot => !ambiguous.has(bot.id)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const names = new Set()
  const duplicated = new Set()
  for (const bot of valid) {
    if (names.has(bot.name)) duplicated.add(bot.name)
    names.add(bot.name)
  }
  for (const bot of valid) {
    if (duplicated.has(bot.name)) bot.label = bot.name + ' · ' + bot.id
  }
  return valid
}

const text = (value, size) => typeof value !== 'string' ? '' :
  value.length > size ? value.slice(0, size - 1) + '…' : value
const validDate = at => Number.isSafeInteger(at) && at > 0 && at < 8640000000000000
const validEvent = id => /^e\d{1,15}$/.test(id)

export function summary(item, bot) {
  if (item?.owner?.botId !== bot.id || !Number.isSafeInteger(item.number) || item.number < 1 ||
      typeof item.uid !== 'string' || !item.uid || !validEvent(item.lastEventId) ||
      typeof item.status !== 'string' || !validDate(item.updatedAt)) throw new Error('context')
  const decisions = item.question?.decisions
  const questions = Array.isArray(decisions) ? decisions.map(d => text(d?.question, 400)).filter(Boolean) : []
  return {
    number: item.number, uid: item.uid, title: text(item.title, 400), status: item.status,
    updatedAt: item.updatedAt, lastEventId: item.lastEventId,
    assignee: item.assignee?.kind === 'owner' ? 'Você' : text(item.assignee?.name, 120),
    question: item.status === 'needs_you' ? text(questions.join('\n') || item.question?.gist, 600) : '',
    canOpen: Boolean(item.chat?.kind === 'chat' && !item.chat.gone && usableChat(item.chat.id)),
  }
}

function usableChat(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9][\w:.-]{0,254}$/.test(id)
}

export async function listItems(bot, { closed, cursor }, signal, read = orcaRead) {
  if (typeof closed !== 'boolean' || (cursor != null && (typeof cursor !== 'string' ||
      cursor.length > 2048 || cursor.startsWith('-') || /[\0\r\n]/.test(cursor)))) throw new Error('context')
  const result = await read(['item', 'list', '--bot', bot.id, '--limit', '50',
    ...(closed ? ['--status', 'done,canceled'] : []), ...(cursor ? ['--cursor', cursor] : [])], signal)
  if (result.botId !== bot.id || !Array.isArray(result.items)) throw new Error('context')
  return { items: result.items.map(item => summary(item, bot)), next: result.nextCursor ?? null }
}

function activity(result) {
  const seen = new Map()
  for (const event of result.events) {
    if (!validEvent(event.id) || !validDate(event.at)) throw new Error('history')
    if (seen.has(event.id) && !isDeepStrictEqual(seen.get(event.id), event)) throw new Error('history')
    seen.set(event.id, event)
  }
  const events = [...seen.values()].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
  if (events[0]?.kind !== 'made' || events.at(-1).id !== result.item.lastEventId) throw new Error('history')
  const changes = []
  let since = null
  for (const { id, at, kind, data, actor } of events) {
    if (kind !== 'made' && kind !== 'status') continue
    const status = kind === 'made' ? data.status : data.to
    if (typeof status !== 'string') throw new Error('history')
    if (status !== changes.at(-1)?.status) since = at
    changes.push({ id, at, status, by: actor?.kind === 'owner' ? 'owner' : actor?.kind === 'bot' ? 'bot' : null })
  }
  return { changes: changes.slice(-20).reverse(), since: changes.at(-1)?.status === result.item.status ? since : null }
}

async function milestones(result, signal) {
  if (!result.events.some(e => e.kind === 'commented' && e.data?.text?.startsWith('Marco · '))) return null
  try {
    // Reuse the inline visual's authority, revision and stale-answer checks.
    const output = await execute(python, ['-I', '-B', 'skills/legion-orchestrator/painel.py',
      String(result.item.number), '--json'], signal, JSON.stringify({ ok: true, result }))
    const data = JSON.parse(output.toString())
    return data.total ? data : null
  } catch (error) {
    return { error: error.message === 'python' ? 'python' : 'history' }
  }
}

export async function detail(bot, request, signal, read = orcaRead) {
  const { number, uid, lastEventId } = request
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('context')
  const result = await read(['item', 'show', String(number)], signal)
  const item = summary(result.item, bot)
  if (item.number !== number || item.uid !== uid || item.lastEventId !== lastEventId) throw new Error('changed')
  if (request.open === true) {
    if (!item.canOpen) throw new Error('context')
    await read(['chats', 'open', result.item.chat.id, '--bot', bot.id, '--focus'], signal)
    return { opened: true }
  }
  if (!Array.isArray(result.events)) throw new Error('history')
  return { ...activity(result), history: bot.role === 'orchestrator' ? await milestones(result, signal) : null }
}
