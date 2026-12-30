import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { lstat, realpath, open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import { digest, requireState } from './store.mjs'
import { checkWorkspaceProof, captureWorkspaceProof } from './launch-workspace.mjs'
import { gitReadEnvironment, reviewIndex } from './immutable.mjs'
import { localProjects } from './orca.mjs'
import { repositoryIdentity, repositoryTargets, verifiedRepositoryTarget, verifyTargetInventory } from './targets.mjs'

const run = promisify(execFile)
const sha = value => createHash('sha256').update(value).digest('hex')
const git = async (workspace, args, network = false) =>
  (
    await run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', workspace, ...args], {
      timeout: network ? 45000 : 10000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'buffer',
      env: { ...gitReadEnvironment(), ...(network ? { GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https:ssh:file' } : {}) },
    })
  ).stdout

// Com rede, a credencial é a que a pessoa já configurou no Git, sem perguntar nada.
export const gitText = async (workspace, args, { network = false } = {}) => (await git(workspace, args, network)).toString('utf8')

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
  const { root: workspace, commonDir: common, gitDir } = await repositoryIdentity(requested)
  const [checkout, metadata] = await Promise.all([captureWorkspaceProof(workspace), captureWorkspaceProof(gitDir)])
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
  await Promise.all([checkWorkspaceProof(workspace, checkout), checkWorkspaceProof(gitDir, metadata)])
  return { workspace, common, gitDir, checkout, metadata, head: first.head, reviewHash, fingerprint: digest([first, reviewHash]) }
}

export async function verifyRevision(expected, workspace = expected?.workspace) {
  requireState(expected?.fingerprint && expected.workspace === workspace, 'changed')
  const observed = await captureRevision(workspace).catch(() => { throw new Error('changed') })
  const { gitDir, checkout, metadata, ...legacy } = observed
  requireState(digest(expected.gitDir ? observed : legacy) === digest(expected), 'changed')
  return observed
}

export const revisions = { capture: captureRevision, verify: verifyRevision }

export async function verifyBranchCheckout(job,repo,workspace) {
  const binding = job.branchBindings?.[repo]
  if (!binding) return
  requireState(workspace === binding.workspace,'changed')
  await checkWorkspaceProof(workspace,binding.workspaceProof)
  const [ref,head] = await Promise.all([
    git(workspace,['symbolic-ref','-q','HEAD']),
    git(workspace,['rev-parse','HEAD']),
  ]).catch(()=>{throw new Error('changed')})
  requireState(ref.toString().trim() === 'refs/heads/'+binding.branch && head.toString().trim() === binding.head,'changed')
}

export function repositoryWorkspace(job, repo) {
  return repositoryCheckout(job, repo)?.workspace
}

export function repositoryCheckoutProof(job, repo) {
  const binding = repositoryCheckout(job, repo)
  return binding?.checkout || binding?.workspaceProof
}

function repositoryCheckout(job, repo) {
  const frozen = job.repositoryRevisions?.[repo]?.workspace
  if (frozen) return job.repositoryRevisions[repo]
  // Once a write attempt has selected a checkout, later stages cannot silently
  // switch back to the source checkout or to a different branch of the repo.
  return job.nodes
    .filter(n => n.access === 'write')
    .flatMap(n => n.attempts)
    .filter(a => a.repo === repo && a.workspace)
    .sort((a, b) => a.start - b.start)[0] || job.branchBindings?.[repo]
}

export async function validateRepositoryBindings(targets, { load = localProjects, signal } = {}) {
  const registered = targets.filter(target => target.projectId)
  if (!registered.length) return []
  let projects
  try {
    projects = await load(signal)
  } catch (error) {
    throw new Error('binding', { cause: error })
  }
  return verifyTargetInventory(registered, projects, { signal })
}

export async function resolveRepositoryCheckout(target, requested, {
  verifiedSource, isolated = false, sourceRoots = [], signal,
} = {}) {
  try {
    const source = verifiedSource || await verifiedRepositoryTarget(target, { signal })
    const path = requested || source.root
    const canonical = await realpath(path)
    const workspaceProof = await captureWorkspaceProof(canonical)
    const checkout = await repositoryIdentity(canonical, { signal })
    requireState(checkout.root === canonical && checkout.commonDir === source.commonDir, 'binding')
    requireState(
      !isolated || (checkout.gitDir !== checkout.commonDir && canonical !== source.root && !sourceRoots.includes(canonical)),
      'permission'
    )
    await checkWorkspaceProof(canonical, workspaceProof)
    return { workspace: canonical, workspaceProof }
  } catch (error) {
    if (error.message === 'permission') throw error
    throw new Error('binding', { cause: error })
  }
}

export async function freezeRepositories(job, domain, ops = revisions, options) {
  const targets = job.repositoryBindings || repositoryTargets(domain).filter(target => job.request.repos.includes(target.alias))
  const verified = await validateRepositoryBindings(targets, options)
  const entries = []
  for (const repo of job.request.repos) {
    const target = targets.find(item => item.alias === repo)
    requireState(target, 'binding')
    const selected = repositoryWorkspace(job, repo)
    const workspace = ops === revisions
      ? (await resolveRepositoryCheckout(target, selected, {
        verifiedSource: verified.find(source => source.alias === repo),
        signal: options?.signal,
      })).workspace
      : selected || target.root
    requireState(!selected || workspace === selected, 'changed')
    const previous = repositoryCheckoutProof(job, repo)
    await checkWorkspaceProof(workspace, previous)
    const revision = await ops.capture(workspace)
    requireState(revision.workspace === workspace && (!target.commonDir || target.commonDir === revision.common), 'changed')
    if (previous) requireState(digest(revision.checkout) === digest(previous), 'changed')
    entries.push([repo, revision])
  }
  return Object.fromEntries(entries)
}

export async function verifyRepositories(job, ops = revisions, { inventory = true, ...options } = {}) {
  requireState(
    job.repositoryRevisions && job.request.repos.every(repo => job.repositoryRevisions[repo]),
    'changed'
  )
  if (job.repositoryBindings) {
    if (inventory) await validateRepositoryBindings(job.repositoryBindings, options)
    requireState(job.repositoryBindings.length === job.request.repos.length, 'changed')
    for (const target of job.repositoryBindings) {
      requireState(
        job.request.repos.includes(target.alias) && job.repositoryRevisions[target.alias]?.common === target.commonDir,
        'changed'
      )
    }
  }
  for (const repo of job.request.repos) await ops.verify(job.repositoryRevisions[repo])
}

// Reuse is a repository-content claim. A global revision label alone is insufficient.
export function assertReusedRevisions(validation, previous, observed) {
  for (const repo of validation?.reused ?? []) requireState(
    Boolean(previous?.[repo]?.fingerprint) && previous[repo].fingerprint === observed?.[repo]?.fingerprint,
    'changed'
  )
}
