import { hasOwnIdentity } from './bot-identity.mjs'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { t } from './i18n.mjs'

export const root = fileURLToPath(new URL('../', import.meta.url))
const macCLI = '/Applications/Orca.app/Contents/Resources/bin/orca'
const localCLI = process.env.ORCA_CLI_COMMAND
export const cli = localCLI && isAbsolute(localCLI) ? localCLI
  : process.platform === 'darwin' ? macCLI : process.platform === 'linux' ? 'orca-ide' : 'orca'
const python = process.platform === 'win32' ? 'python' : 'python3'
const limit = 8 * 1024 * 1024

// Only fixed executables and argument lists. Never pass command strings or child output to the frame.
function execute(program, args, signal, input, timeout = 12000) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = execFile(program, args, {
      cwd: root, signal, timeout, maxBuffer: limit, encoding: 'buffer', windowsHide: true,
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

function orcaRead(args, signal) {
  return readLocal(['bot', ...args], signal)
}

export async function readLocal(args, signal, { timeout } = {}) {
  const data = await execute(cli, [...args, '--environment', 'local', '--json'], signal, undefined, timeout)
  const reply = JSON.parse(data.toString())
  if (reply.ok !== true || !reply.result) throw new Error('unavailable')
  return reply.result
}

function readRows(result, field, error = 'unavailable') {
  const rows = result?.[field]
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error(error)
  }
  return rows
}

// "active" na CLI resolve o diretório de trabalho do comando. Somente o
// bridge do painel informa o workspace em foco no host.
export async function focusedProject(host, signal) {
  signal?.throwIfAborted()
  const context = await host.call('workspace.readContext', {})
  signal?.throwIfAborted()
  if (!context?.workspaceId) return null
  if (typeof context.workspaceId !== 'string') throw new Error('unavailable')
  const [workspaceList, projectList] = await Promise.all([
    host.call('workspace.list', {}), host.call('project.list', {}),
  ])
  signal?.throwIfAborted()
  if (workspaceList.truncated || projectList.truncated) return null
  const workspaces = readRows(workspaceList, 'workspaces').filter(row => row.id === context.workspaceId)
  const [current] = workspaces
  if (workspaces.length !== 1 || current.hostId !== 'local' || !current.projectId) return null
  const projects = readRows(projectList, 'projects').filter(row => row.id === current.projectId && row.hostId === 'local' && !row.hidden)
  return projects.length === 1 ? projects[0] : null
}

// O chat de um bot abre o workspace de pasta da casa dele (~/.orca/bots/<pasta>).
// O bot.json dessa pasta diz qual bot está em foco. Fora disso, nenhum bot.
export async function focusedBot(host, signal, base = join(homedir(), '.orca', 'bots')) {
  signal?.throwIfAborted()
  const context = await host.call('workspace.readContext', {})
  signal?.throwIfAborted()
  const id = context?.workspaceId
  if (typeof id !== 'string' || !id) return null
  const rows = readRows(await host.call('workspace.list', {}), 'workspaces').filter(row => row.id === id)
  signal?.throwIfAborted()
  if (rows.length !== 1) return null
  const [row] = rows
  if (row.kind !== 'folder' || (row.hostId && row.hostId !== 'local') ||
      typeof row.path !== 'string' || !isAbsolute(row.path)) return null
  const folder = join(row.path, '.')
  if (dirname(folder) !== join(base, '.')) return null
  let bot
  try {
    bot = JSON.parse(await fs.readFile(join(folder, 'bot.json'), { encoding: 'utf8', signal }))
  } catch (error) {
    signal?.throwIfAborted()
    return null
  }
  if (typeof bot?.id !== 'string' || !bot.id.trim()) return null
  const name = typeof bot.name === 'string' && bot.name.trim() ? bot.name.trim() : String(row.name || '')
  return { id: bot.id, name: name.slice(0, 128) }
}

export async function projectInventory(signal, read = readLocal) {
  signal?.throwIfAborted()
  const [repoList, projectList] = await Promise.all([
    read(['repo', 'list'], signal), read(['project', 'list'], signal),
  ])
  signal?.throwIfAborted()
  if (repoList?.truncated || projectList?.truncated) throw new Error('partial')
  return { repos: readRows(repoList, 'repos'), projects: readRows(projectList, 'projects') }
}

export function pack(settings, signal) {
  return execute(python, ['-I', '-B', 'plugin/setup.py'], signal, JSON.stringify(settings))
}

async function statIfPresent(path) {
  try {
    return await fs.lstat(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

const file = async path => (await statIfPresent(path))?.isFile() === true
const directory = async path => (await statIfPresent(path))?.isDirectory() === true

// --environment local selects the runtime. Its roster still includes paired
// servers (entry.server) and a separate clients collection. Rows the Legion
// cannot use are reported with a reason so the setup can explain them.
async function localRoster(read, signal) {
  const result = await read(['list'], signal)
  const local = new Map()
  const duplicates = new Map()
  const remote = []
  for (const row of readRows(result, 'bots')) {
    if (typeof row.id !== 'string' || !row.id.trim()) throw new Error('unavailable')
    if ('server' in row || 'client' in row || ('host' in row && row.host !== 'local')) {
      remote.push(skippedRow(row, 'remote'))
      continue
    }
    if (typeof row.name !== 'string' || !row.name.trim() ||
        typeof row.agent !== 'string' || !row.agent.trim()) throw new Error('unavailable')
    if (local.get(row.id)) duplicates.set(row.id, local.get(row.id))
    local.set(row.id, local.has(row.id) ? null : row)
  }
  return { local, remote, duplicates }
}

// Um bot com SOUL.md própria já tem uma função. Sem conseguir ler, o aviso também vale.
async function ownIdentity(path, name, signal) {
  try {
    const { size } = await fs.stat(path)
    return size > 256 * 1024 || hasOwnIdentity(name, await fs.readFile(path, { encoding: 'utf8', signal }))
  } catch (error) {
    signal?.throwIfAborted()
    return error?.code !== 'ENOENT'
  }
}

function skippedRow(row, reason) {
  const name = typeof row?.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 128) : String(row.id).slice(0, 128)
  const entry = { id: String(row.id).slice(0, 128), name, reason }
  if (typeof row?.agent === 'string' && row.agent.trim() && row.agent.length <= 64) entry.agent = row.agent.trim()
  return entry
}

export async function registry(roles, { base = join(homedir(), '.orca', 'bots'), wanted, signal, read = orcaRead } = {}) {
  signal?.throwIfAborted()
  const { local, remote, duplicates } = await localRoster(read, signal)
  signal?.throwIfAborted()
  // Only the full inventory explains skipped bots. A lookup by ID stays silent.
  const skipped = wanted === undefined ? remote : []
  if ((wanted !== undefined && !local.get(wanted)) || !local.size) {
    return { bots: [], partial: false, unverifiedBotIds: [], skipped }
  }
  // A missing or inaccessible registry while the runtime has local bots
  // is a failed refresh, not evidence that every bot was removed.
  if (!await directory(base)) throw new Error('unavailable')
  const records = new Map()
  let partial = false

  function markUnreadable(error) {
    signal?.throwIfAborted()
    if (!error?.syscall) throw error
    partial = true
  }

  for (const row of await fs.readdir(base, { withFileTypes: true })) {
    signal?.throwIfAborted()
    if (!row.isDirectory()) continue
    const path = join(base, row.name)
    const meta = join(path, 'bot.json')
    let raw
    try {
      if (!await file(meta)) continue
      raw = await fs.readFile(meta, { encoding: 'utf8', signal })
    } catch (error) {
      markUnreadable(error)
      continue
    }
    let bot
    try {
      bot = JSON.parse(raw)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      partial = true
      continue
    }
    if (!local.get(bot?.id) || (wanted !== undefined && bot.id !== wanted)) continue
    // Count duplicates before checking metadata, even when one copy is stale.
    records.set(bot.id, records.has(bot.id) ? null : { bot, path })
  }
  const bots = []
  const unverifiedBotIds = []
  for (const [id, current] of local) {
    signal?.throwIfAborted()
    if (wanted !== undefined && id !== wanted) continue
    if (!current) {
      skipped.push(skippedRow(duplicates.get(id) ?? { id }, 'duplicate'))
      continue
    }
    if (!/^[\w][\w.-]{0,127}$/.test(id)) {
      skipped.push(skippedRow(current, 'metadata'))
      continue
    }
    const record = records.get(id)
    if (record === null) {
      skipped.push(skippedRow(current, 'metadata'))
      continue
    }
    if (!record || record.bot.name !== current.name || record.bot.agent !== current.agent) {
      unverifiedBotIds.push(id)
      skipped.push(skippedRow(current, 'metadata'))
      continue
    }
    const { bot, path } = record
    const installed = []
    let legion = false
    const skills = join(path, 'skills')
    try {
      if (await directory(skills)) {
        const entries = await fs.readdir(skills, { withFileTypes: true })
        const folders = new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
        for (const role of roles) {
          const skill = role.chave === 'qa-engineer' ? 'qa-report' : `legion-${role.chave}`
          if (folders.has(skill) && await file(join(skills, skill, 'SKILL.md'))) installed.push(role.chave)
        }
        // The domain activation installs legion-domain. The offline installer
        // of earlier releases installed legion-orchestrator.
        legion = installed.includes('orchestrator') ||
          (folders.has('legion-domain') && await file(join(skills, 'legion-domain', 'SKILL.md')))
      }
    } catch (error) {
      markUnreadable(error)
      unverifiedBotIds.push(id)
      skipped.push(skippedRow(current, 'metadata'))
      continue
    }
    const entry = { id: bot.id, name: bot.name, agent: bot.agent, role: installed.length === 1 ? installed[0] : null }
    if (legion) entry.legion = true
    else if (await ownIdentity(join(path, 'SOUL.md'), bot.name, signal)) entry.inUse = true
    for (const field of ['model', 'effort']) {
      const value = current[field]
      if (typeof value === 'string' && value.trim() && value.length <= 128) entry[field] = value.trim()
    }
    bots.push(entry)
  }
  signal?.throwIfAborted()
  bots.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const names = new Set()
  const duplicated = new Set()
  for (const bot of bots) {
    if (names.has(bot.name)) duplicated.add(bot.name)
    names.add(bot.name)
  }
  for (const bot of bots) {
    if (duplicated.has(bot.name)) bot.label = bot.name + ' · ' + bot.id
  }
  return { bots, partial: partial || unverifiedBotIds.length > 0, unverifiedBotIds, skipped: wanted === undefined ? skipped : [] }
}

const text = (value, size) => typeof value !== 'string' ? '' :
  value.length > size ? value.slice(0, size - 1) + '…' : value
const validDate = at => Number.isSafeInteger(at) && at > 0 && at < 8640000000000000
const validEvent = id => /^e\d{1,15}$/.test(id)

export function summary(item, bot) {
  if (item?.owner?.botId !== bot.id || !Number.isSafeInteger(item.number) || item.number < 1 ||
      typeof item.uid !== 'string' || !item.uid || !validEvent(item.lastEventId) ||
      typeof item.status !== 'string' || !validDate(item.updatedAt)) throw new Error('context')
  const chat = item.chat
  const session = nativeSession(chat?.id)
  // Orca uses this session namespace for members of collective rooms, even when kind is "chat".
  const groupChat = session?.startsWith('bot-group-member-') ?? false
  const decisions = item.question?.decisions
  const questions = Array.isArray(decisions) ? decisions.map(d => text(d?.question, 400)).filter(Boolean) : []
  return {
    number: item.number, uid: item.uid, title: text(item.title, 400), status: item.status,
    updatedAt: item.updatedAt, lastEventId: item.lastEventId,
    assignee: item.assignee?.kind === 'owner' ? t('Você') : text(item.assignee?.name, 120),
    question: item.status === 'needs_you' ? text(questions.join('\n') || item.question?.gist, 600) : '',
    groupChat,
    canOpen: !groupChat && session !== null && chat.kind === 'chat' && !chat.gone,
  }
}

function nativeSession(id) {
  if (typeof id !== 'string' || id.length > 255) return null
  const session = id.replace(/^chat:/, '')
  return /^[a-zA-Z0-9][\w:.-]*$/.test(session) ? session : null
}

export async function listItems(bot, { closed, cursor }, signal, read = orcaRead) {
  if (typeof closed !== 'boolean' || (cursor != null && (typeof cursor !== 'string' ||
      cursor.length > 2048 || cursor.startsWith('-') || /[\0\r\n]/.test(cursor)))) throw new Error('context')
  const result = await read(['item', 'list', '--bot', bot.id, '--limit', '50',
    ...(closed ? ['--status', 'done,canceled'] : []), ...(cursor ? ['--cursor', cursor] : [])], signal)
  if (result?.botId !== bot.id) throw new Error('context')
  const rows = readRows(result, 'items', 'context')
  return { items: rows.map(item => summary(item, bot)), next: result.nextCursor ?? null }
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
    const status = kind === 'made' ? data?.status : data?.to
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
  signal?.throwIfAborted()
  const result = await read(['item', 'show', String(number)], signal)
  signal?.throwIfAborted()
  const item = summary(result.item, bot)
  if (item.number !== number || item.uid !== uid || item.lastEventId !== lastEventId) throw new Error('changed')
  if (request.open === true) {
    if (!item.canOpen) throw new Error('context')
    await read(['chats', 'open', result.item.chat.id, '--bot', bot.id, '--focus'], signal)
    return { opened: true }
  }
  readRows(result, 'events', 'history')
  return { ...activity(result), history: bot.role === 'orchestrator' ? await milestones(result, signal) : null }
}

// The host lists sidebar entries by checkout. The CLI also exposes durable
// project IDs, which may own more than one checkout. Never guess an owner.
function visibleLocal(row) {
  return (!Object.hasOwn(row, 'hostId') || row.hostId === 'local') &&
    !row.hidden && !row.connectionId && !row.sshConnectionId && !row.remoteHostId
}

function uniqueIndex(rows, key) {
  const index = new Map()
  for (const row of rows) index.set(row[key], index.has(row[key]) ? null : row)
  return index
}

function normalizeProjects({ repos, projects }, sidebar) {
  const ids = uniqueIndex(projects, 'id')
  const sources = uniqueIndex(repos, 'id')
  const paths = uniqueIndex(repos, 'path')
  const hosts = sidebar && uniqueIndex(sidebar.filter(p => p.hostId === 'local'), 'path')
  const owners = uniqueIndex(projects.flatMap(p =>
    Array.isArray(p.sourceRepoIds) ? p.sourceRepoIds.map(id => ({ id, project: p })) : []), 'id')
  const rows = []
  const incomplete = new Set()
  let ambiguous = false, remote = false, partial = false
  for (const repo of repos) {
    const project = owners.get(repo.id)?.project
    const entry = hosts?.get(repo.path)
    const groupId = repo.projectGroupId || null
    if (!visibleLocal(repo) || !project || !visibleLocal(project) || !project.id || !repo.id ||
        sources.get(repo.id) !== repo || ids.get(project.id) !== project || paths.get(repo.path) !== repo ||
        project.sourceRepoIds.length !== 1 || typeof repo.path !== 'string' || !isAbsolute(repo.path) ||
        (hosts && (!entry || entry.hidden || entry.kind !== 'git')) || repo.kind !== 'git') {
      if (groupId) incomplete.add(groupId)
      if (!visibleLocal(repo) && repo.hostId && repo.hostId !== 'local') remote = true
      else if (!project || sources.get(repo.id) === null || ids.get(project.id) === null ||
          project.sourceRepoIds.length !== 1 || paths.get(repo.path) === null || entry === null) ambiguous = true
      else if (repo.kind !== 'folder' || groupId) partial = true
      continue
    }
    rows.push({ id: project.id, hostId: 'local', path: repo.path, name: entry?.name || repo.displayName ||
      project.displayName || project.id, groupId, groupName: repo.projectGroupName })
  }
  // A partial group cannot be confirmed as a whole. Its visible members
  // remain individually selectable.
  for (const row of rows) if (incomplete.has(row.groupId)) row.groupId = null
  const status = ambiguous ? 'ambiguous' : partial ? 'partial' : remote ? 'remote' : rows.length ? 'ok' : 'empty'
  return { projects: rows, status }
}

export async function localProjects(signal, read) {
  return normalizeProjects(await projectInventory(signal, read)).projects
}

export async function selectionInventory(host, signal, read) {
  const [before, sidebar, inventory] = await Promise.all([
    host.call('workspace.readContext', {}), host.call('project.list', {}), projectInventory(signal, read),
  ])
  if (sidebar.truncated) return { projects: [], status: 'partial' }
  const entries = readRows(sidebar, 'projects')
  const result = normalizeProjects(inventory, entries)
  result.unavailableFolders = entries.filter(p => p.hostId === 'local' && !p.hidden && p.kind === 'folder')
    .map(p => p.name)
  if (!before?.workspaceId) return result
  const workspaces = await host.call('workspace.list', {})
  const after = await host.call('workspace.readContext', {})
  signal?.throwIfAborted()
  if (before.workspaceId !== after?.workspaceId) return result
  if (workspaces.truncated) return { ...result, status: 'partial' }
  const matches = readRows(workspaces, 'workspaces').filter(w => w.id === before.workspaceId)
  if (matches.length !== 1) return { ...result, status: 'ambiguous' }
  const [{ hostId, projectId }] = matches
  // Folder workspaces in a bot chat may have no host or project association.
  if (typeof hostId !== 'string' || !hostId.trim()) return result
  if (hostId !== 'local') return { ...result, status: 'remote' }
  if (typeof projectId !== 'string' || !projectId.trim()) return result
  const focused = entries.filter(p => p.id === projectId && p.hostId === 'local')
  if (focused.length !== 1) return { ...result, status: 'ambiguous' }
  return { ...result, focusId: result.projects.find(p => p.path === focused[0].path)?.id }
}

// Um arquivo .legion abre como aba central. Na pasta do bot, a aba fica junto do chat e nada entra no Git da entrega.
// Fora de um workspace conhecido, o Orca criaria um projeto novo na barra lateral.
export const openReview = (job, options) => openTab(job, 'code-review-', { review: { domainId: job.domainId, jobId: job.id } }, options)
export const openDocuments = (job, { focus, ...options }) => openTab(job, 'especificacao-',
  { documents: { domainId: job.domainId, jobId: job.id, at: Date.now(), ...(/^[RQ]\d{1,3}(?:\.\d{1,3})?$/.test(focus) ? { focus } : {}) } }, options)

async function openTab(job, prefix, content, { base = join(homedir(), '.orca', 'bots'), read, signal }) {
  let home
  for (const row of await fs.readdir(base, { withFileTypes: true })) {
    if (!row.isDirectory()) continue
    const bot = await fs.readFile(join(base, row.name, 'bot.json'), { encoding: 'utf8', signal }).then(JSON.parse).catch(() => null)
    if (bot?.id === job.botId) home = join(base, row.name)
  }
  const { plugins } = await read(['plugin', 'list'], signal)
  const [plugin, other] = plugins.filter(p => ['local.legion', 'elourenco.legion'].includes(p.pluginKey) &&
    ['running', 'idle'].includes(p.status))
  if (!home || !plugin || other) throw new Error('binding')
  const folder = join(home, 'legion')
  await fs.mkdir(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, prefix + (job.item?.number ?? job.id.slice(0, 8)) + '.legion')
  await fs.writeFile(path, JSON.stringify(content) + '\n', { mode: 0o600, signal })
  await read(['plugin', 'open', plugin.pluginKey, '--editor', path], signal)
}
