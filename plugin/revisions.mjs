import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { lstat, realpath, open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import { digest, requireState } from './store.mjs'
import { event, latest, advance } from './executions.mjs'
import { editInScope, readProjectText } from './launch-workspace.mjs'
import { reviewIndex } from './immutable.mjs'

const run = promisify(execFile)
const sha = value => createHash('sha256').update(value).digest('hex')
const git = async (workspace, args) =>
  (
    await run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', workspace, ...args], {
      timeout: 10000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'buffer',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    })
  ).stdout

// Hashing is bounded and never follows a worktree symlink. A changing checkout
// is rejected instead of producing a fingerprint assembled from two revisions.
async function untracked(workspace) {
  const names = (await git(workspace, ['ls-files', '--others', '--exclude-standard', '-z']))
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort()
  requireState(names.length <= 10000, 'capacity')
  const files = []
  let bytes = 0
  for (const name of names) {
    const path = join(workspace, name),
      rel = relative(workspace, path)
    requireState(rel && !rel.startsWith('../') && !isAbsolute(rel) && (await realpath(path)) === path, 'changed')
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const before = await file.stat()
      bytes += before.size
      requireState(before.isFile() && before.nlink === 1 && bytes <= 64 * 1024 * 1024, 'capacity')
      const content = await file.readFile()
      const after = await file.stat(),
        current = await lstat(path)
      requireState(
        before.size === after.size &&
          before.mtimeMs === after.mtimeMs &&
          before.ctimeMs === after.ctimeMs &&
          after.dev === current.dev &&
          after.ino === current.ino,
        'changed'
      )
      files.push([name, after.mode & 0o777, sha(content)])
    } finally {
      await file.close()
    }
  }
  return files
}

export async function captureRevision(requested) {
  const workspace = await realpath(requested)
  const root = (await git(workspace, ['rev-parse', '--show-toplevel'])).toString().trim()
  requireState((await realpath(root)) === workspace, 'binding')
  const common = await realpath(
    (await git(workspace, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).toString().trim()
  )
  const sample = async () => {
    const head = (await git(workspace, ['rev-parse', 'HEAD'])).toString().trim()
    requireState(/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(head), 'changed')
    const diff = sha(
      await git(workspace, [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--binary',
        '--no-renames',
        '--ignore-submodules=none',
        'HEAD',
        '--',
      ])
    )
    return { head, diff, untracked: await untracked(workspace) }
  }
  const first = await sample()
  const reviewHash = await reviewIndex(workspace)
  const second = await sample()
  requireState(digest(first) === digest(second), 'changed')
  return { workspace, common, head: first.head, reviewHash, fingerprint: digest([first, reviewHash]) }
}

export async function verifyRevision(expected, workspace = expected?.workspace) {
  requireState(expected?.fingerprint && expected.workspace === workspace, 'changed')
  const observed = await captureRevision(workspace)
  requireState(digest(observed) === digest(expected), 'changed')
  return observed
}

export const revisions = { capture: captureRevision, verify: verifyRevision }

export function repositoryWorkspace(job, repo) {
  const frozen = job.repositoryRevisions?.[repo]?.workspace
  if (frozen) return frozen
  // Once a write attempt has selected a checkout, later stages cannot silently
  // switch back to the source checkout or to a different branch of the repo.
  return job.nodes
    .filter(n => n.access === 'write')
    .flatMap(n => n.attempts)
    .filter(a => a.repo === repo && a.workspace)
    .sort((a, b) => a.start - b.start)[0]?.workspace
}

export async function freezeRepositories(job, domain, ops = revisions) {
  const result = {}
  for (const repo of job.request.repos) {
    result[repo] = await ops.capture(repositoryWorkspace(job, repo) || join(domain.workspace, repo))
  }
  return result
}

export async function verifyRepositories(job, ops = revisions) {
  requireState(
    job.repositoryRevisions && job.request.repos.every(repo => job.repositoryRevisions[repo]),
    'changed'
  )
  for (const repo of job.request.repos) await ops.verify(job.repositoryRevisions[repo])
}

export function applicationIntent(workspace, edits, permissions, scope) {
  requireState(Array.isArray(edits) && edits.length > 0 && edits.length <= 16, 'permission')
  const files = edits.map(edit => {
    const verified = editInScope(permissions, edit)
    return { path: verified.path, beforeHash: verified.beforeHash, afterHash: sha(verified.content) }
  })
  requireState(new Set(files.map(f => f.path)).size === files.length, 'permission')
  return { workspace, scope, files }
}

export async function inspectApplication(intent) {
  requireState(intent?.workspace && intent.files?.length, 'unknown')
  const states = []
  for (const file of intent.files) {
    const value = await readProjectText(intent.workspace, [file.path], file.path, true)
    const actual = value?.beforeHash ?? null
    states.push({ path: file.path, before: actual === file.beforeHash, after: actual === file.afterHash })
  }
  return {
    state: states.every(f => f.after) ? 'applied' : states.every(f => f.before) ? 'unchanged' : 'partial',
    files: states,
  }
}

async function publicationReceipt(task) {
  if (!task.recoveryDir) return false
  try {
    const directory = await lstat(task.recoveryDir)
    requireState(
      directory.isDirectory() &&
        directory.uid === process.getuid() &&
        !(directory.mode & 0o077) &&
        (await realpath(task.recoveryDir)) === task.recoveryDir,
      'integrity'
    )
    const read = async name => {
      const file = await open(
        join(task.recoveryDir, name),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      )
      try {
        const stat = await file.stat()
        requireState(
          stat.isFile() &&
            stat.nlink === 1 &&
            stat.uid === process.getuid() &&
            !(stat.mode & 0o077) &&
            stat.size <= 65536,
          'integrity'
        )
        return JSON.parse(await file.readFile('utf8'))
      } finally {
        await file.close()
      }
    }
    const intent = await read('intent.json'),
      receipt = await read('receipt.json')
    return (
      intent.version === 1 &&
      intent.workspace === task.application.workspace &&
      receipt.ok === true &&
      digest(intent.files) === digest(task.application.files) &&
      digest(receipt.files) === digest(task.application.files)
    )
  } catch {
    return false
  }
}

// This does not undo data. A partial publication remains blocked for manual
// recovery. A crash with no proof the publisher ended remains blocked as well.
export async function reconcileEdits(store, domainId, id, input, { inspect = inspectApplication } = {}) {
  const job = store.job(domainId, id),
    step = job.nodes.find(n => n.id === input.stepId),
    task = step && latest(step)
  requireState(
    job.version === input.version &&
      ['unknown', 'running'].includes(step?.state) &&
      task?.applying &&
      task.application,
    'conflict'
  )
  const result = await inspect(task.application)
  const published = result.state === 'applied' && (await publicationReceipt(task))
  if ((!task.applyFinished && !published) || result.state === 'partial')
    return { ...result, recoverable: false, recoveryDir: task.recoveryDir || null }
  return store.atomic(() => {
    const live = store.job(domainId, id),
      node = live.nodes.find(n => n.id === step.id),
      attempt = latest(node)
    requireState(live.version === job.version && attempt.id === task.id && node.state === step.state, 'conflict')
    requireState(!['cancelling', 'cancelled'].includes(live.state), 'busy')
    attempt.applying = false
    attempt.applyFinished ||= Date.now()
    attempt.state = node.state = 'running'
    if (result.state === 'applied') attempt.applied = task.application.files
    event(
      live,
      'reconciled',
      node,
      result.state === 'applied'
        ? 'Aplicação conferida pelos hashes.'
        : 'Arquivos conferidos sem alterações publicadas.'
    )
    advance(live)
    store.put(live)
    return { state: result.state, recoverable: true, version: live.version }
  })
}
