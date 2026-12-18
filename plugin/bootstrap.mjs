import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pack, root } from './orca.mjs'
import { AGENTS, containsCredential, validateSkillMarkdown } from './profiles.mjs'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const sha256 = /^[0-9a-f]{64}$/
const offline = 'Feche o Orca e execute o instalador para confirmar a ativação no cadastro local.'

export async function bootstrap(domain, bot, signal) {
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

function readPreview(path, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    execFile('python3', ['-I', '-B', path, '--previa-json'], {
      cwd: root, signal, timeout: 12000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    }, (error, output) => {
      if (signal?.aborted) return reject(signal.reason)
      if (error) return reject(new Error(error.code === 'ENOENT' ? 'python' : error.killed ? 'timeout' : 'bootstrap'))
      try {
        resolve(JSON.parse(output))
      } catch {
        reject(new Error('bootstrap'))
      }
    })
  })
}

export async function previewBootstrap(domain, bot, signal) {
  const archive = await bootstrap(domain, bot, signal)
  const temp = await mkdtemp(join(tmpdir(), 'legion-bootstrap-'))
  try {
    const path = join(temp, 'legion.pyz')
    await writeFile(path, archive, { mode: 0o600, flag: 'wx', signal })
    const preview = await readPreview(path, signal)
    if (!sha256.test(preview?.hash) || !Array.isArray(preview.changes)) throw new Error('bootstrap')
    const changes = preview.changes.map(row => ({
      ...row,
      beforeText: containsCredential(row.beforeText) ? undefined : row.beforeText,
      afterText: containsCredential(row.afterText) ? undefined : row.afterText,
    }))
    return { ...preview, changes, message: offline }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function applyBootstrap(domain, bot, { hash, confirm } = {}, signal) {
  if (confirm !== true || !sha256.test(hash)) throw new Error('confirmation')
  const preview = await previewBootstrap(domain, bot, signal)
  if (preview.hash !== hash) throw new Error('conflict')
  return preview
}
