import { execFile } from 'node:child_process'
import { mkdtemp, realpath, stat, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pack, root } from './orca.mjs'
import { AGENTS, containsCredential, validateSkillMarkdown } from './profiles.mjs'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const sha256 = /^[0-9a-f]{64}$/
const offline = 'Para usar o instalador offline, feche o Orca antes de aplicar.'

export async function bootstrap(domain, bot, signal) {
  const coordinator = join(root, 'plugin', 'coordinator.mjs')
  if (await realpath(coordinator) !== coordinator || !(await stat(coordinator)).isFile()) throw new Error('bootstrap')
  signal?.throwIfAborted()
  const profile = domain?.profiles?.find(item => item.id === 'orchestrator')
  if (!bot?.id || domain?.botId !== bot.id || !AGENTS.includes(bot.agent) || !profile?.enabled) {
    throw new Error('binding')
  }
  if (!uuid.test(domain.id) || !Number.isSafeInteger(domain.revision) || domain.revision < 0 ||
      validateSkillMarkdown(profile.soul) || [bot.id, bot.name, domain.name, domain.workspace].some(containsCredential)) {
    throw new Error('setup')
  }
  return pack({
    mode: 'domain',
    binding: { id: bot.id, name: bot.name, agent: bot.agent },
    domainId: domain.id,
    revision: domain.revision,
    name: domain.name,
    workspace: domain.workspace,
    soul: profile.soul,
  }, signal)
}

function runInstaller(path, signal, args = ['--previa-json']) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    execFile('python3', ['-I', '-B', path, ...args], {
      cwd: root, signal, timeout: 12000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    }, (error, output) => {
      if (signal?.aborted) return reject(signal.reason)
      if (error) return reject(new Error(error.code === 'ENOENT' ? 'python' : error.killed ? 'timeout' : 'bootstrap'))
      try {
        resolve(args[0] === '--aplicar' ? null : JSON.parse(output))
      } catch {
        reject(new Error('bootstrap'))
      }
    })
  })
}

export async function previewBootstrap(domain, bot, signal) {
  const coordinator = join(root, 'plugin', 'coordinator.mjs')
  const archive = await bootstrap(domain, bot, signal)
  const temp = await mkdtemp(join(tmpdir(), 'legion-bootstrap-'))
  try {
    const path = join(temp, 'legion.pyz')
    await writeFile(path, archive, { mode: 0o600, flag: 'wx', signal })
    const preview = await runInstaller(path, signal)
    if (!sha256.test(preview?.hash) || !Array.isArray(preview.changes)) throw new Error('bootstrap')
    const changes = preview.changes.map(row => ({
      ...row,
      beforeText: containsCredential(row.beforeText) ? undefined : row.beforeText,
      afterText: containsCredential(row.afterText) ? undefined : row.afterText,
    }))
    return { ...preview, changes, message: offline,
      coordinatorChanged: changes.some(row => row.path === 'SOUL.md' && row.beforeText?.includes('coordinator.mjs') &&
        !row.beforeText.includes(coordinator)) }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function assertIdle(read, bot, signal) {
  const [roster, sessions] = await Promise.all([
    read(['bot', 'list'], signal), read(['bot', 'chats', '--bot', bot.id], signal),
  ])
  const matches = roster.bots.filter(row => row.id === bot.id && !row.server && !row.client)
  const [current] = matches
  if (matches.length !== 1 || current.name !== bot.name || current.agent !== bot.agent ||
      current.paused !== false || !Array.isArray(sessions.chats) || sessions.truncated ||
      !Number.isSafeInteger(current.chats?.count) || sessions.chats.length < current.chats.count) throw new Error('binding')
  const key = id => id?.replace(/^(chat|orca_session_id):/, '')
  const agents = await read(['agent', 'list'], signal)
  if (agents.truncated !== false || sessions.chats.some(chat => {
    if (chat.closed) return false
    const active = agents.agents.filter(agent => key(agent.orcaSessionId) === key(chat.id))
    return !chat.id || active.length !== 1 || active[0].state !== 'done'
  })) throw new Error('busy')
}

export async function applyBootstrap(domain, bot, hash, database, read, signal) {
  if (typeof hash !== 'string' || !sha256.test(hash)) throw new Error('confirmation')
  const archive = await bootstrap(domain, bot, signal)
  const temp = await mkdtemp(join(tmpdir(), 'legion-activate-'))
  try {
    const path = join(temp, 'legion.pyz')
    await writeFile(path, archive, { mode: 0o600, flag: 'wx', signal })
    await assertIdle(read, bot, signal)
    await runInstaller(path, signal, ['--aplicar', hash, '--worker-db', database])
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
  const receipt = await previewBootstrap(domain, bot, signal)
  if (!receipt.verified) throw new Error('bootstrap')
  return receipt
}
