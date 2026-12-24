import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, mkdtemp, open, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import { digest, requireState } from './store.mjs'
import { gitReadEnvironment } from './immutable.mjs'
import { verifyRevision } from './revisions.mjs'
import { permittedPath, readProjectText } from './launch-workspace.mjs'
import { draftPR, openGitHubPR } from './publication-pr.mjs'
import { createUrl, hostOf } from './hosts.mjs'

const run = promisify(execFile)
const hashPattern = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
const maxDiff = 768 * 1024
const maxFiles = 400
const env = () => ({ ...gitReadEnvironment(), GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_ALLOW_PROTOCOL: 'https:ssh:file' })
const git = async (ctx, args, index, network = false) =>
  (await run('git', ['-c', 'core.fsmonitor=false', ...(index ? ['-c', 'core.hooksPath=/dev/null'] : []), '-C', ctx.workspace, ...args], {
    env: { ...env(), ...(index ? { GIT_INDEX_FILE: index } : {}) },
    timeout: network ? 45000 : 12000, maxBuffer: 2 * 1024 * 1024,
  })).stdout
const read = async (ctx, args, index) => (await git(ctx, args, index)).trim()
const resolve = (ctx, ref) => read(ctx, ['rev-parse', '--verify', '--end-of-options', ref])
const rem = ctx => {
  const name = ctx.remote ?? 'origin'
  requireState(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name), 'binding')
  return name
}
const requireHash = sha => requireState(hashPattern.test(sha || ''), 'changed')
const requireBranch = value => requireState(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,240}$/.test(value || ''), 'binding')

async function checkBranch(ctx) {
  requireBranch(ctx.branch)
  requireBranch(ctx.base)
  requireState(ctx.branch !== ctx.base, 'binding')
  await Promise.all([ctx.branch,ctx.base].map(ref => git(ctx, ['check-ref-format', 'refs/heads/' + ref])))
  requireState(await read(ctx, ['symbolic-ref', 'HEAD']) === 'refs/heads/' + ctx.branch, 'changed')
}

async function withIndex(ctx, fn) {
  const tmp = await mkdtemp(join(tmpdir(), 'legion-index-'))
  try { return await fn(join(tmp, 'index')) }
  finally { await rm(tmp, { recursive: true, force: true }) }
}

function diffArgs(from, tree) {
  return ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=none', from, tree]
}
async function paths(ctx, from, tree) {
  const items = (await git(ctx, [...diffArgs(from, tree), '--name-only', '-z', '--'])).split('\0').filter(Boolean)
  requireState(items.length <= maxFiles, 'capacity')
  requireState(items.every(path => !path.includes('\uFFFD') && permittedPath(path, { file: true })), 'permission')
  return items
}

async function worktreeTree(ctx, index, head) {
  await git(ctx, ['read-tree', head], index)
  await git(ctx, ['add', '-A', '--', '.'], index)
  return read(ctx, ['write-tree'], index)
}
async function baseInfo(ctx) {
  requireHash(ctx.baseSha)
  requireState(await resolve(ctx, ctx.baseSha + '^{commit}') === ctx.baseSha, 'changed')
  return read(ctx, ['merge-base', ctx.baseSha, ctx.revision.head])
}
export async function remoteBinding(ctx) {
  const remote = rem(ctx)
  // Projeto só local: sem remoto não há para onde publicar, e a pessoa precisa saber o que falta.
  requireState((await read(ctx, ['remote'])).split('\n').includes(remote), 'publication-remote')
  const fetch = (await read(ctx, ['remote', 'get-url', '--all', remote])).split('\n')
  const push = (await read(ctx, ['remote', 'get-url', '--push', '--all', remote])).split('\n')
  requireState(fetch.length === 1 && push.length === 1 && fetch[0] && push[0], 'binding')
  return { remote, fetch: fetch[0], push: push[0], remoteFingerprint: digest([remote, ...fetch, ...push]) }
}

// O endereço do remoto sem usuário nem senha, para reconhecer o provedor depois.
const safeRemote = value => value.replace(/^(https?:\/\/)[^@/]+@/, '$1')

export async function inspectRepo(ctx) {
  await checkBranch(ctx)
  const head = ctx.revision.head
  await verifyRevision(ctx.revision, ctx.workspace)
  const mergeBase = await baseInfo(ctx)
  const binding = await remoteBinding(ctx)
  const result = await withIndex(ctx, async index => {
    const tree = await worktreeTree(ctx, index, head)
    const names = await paths(ctx, mergeBase, tree)
    const pending = await paths(ctx, head, tree)
    // A change that cancels earlier commits may have no line in the final diff.
    // The owner still inspects it: that path is compared with the last commit.
    const inspected = [...new Set([...names, ...pending])].sort()
    requireState(inspected.length <= maxFiles, 'capacity')
    const files = []
    let size = 0
    for (const path of inspected) {
      const diff = await git(ctx, [...diffArgs(names.includes(path) ? mergeBase : head, tree), '--full-index', '--', path])
      size += Buffer.byteLength(diff)
      requireState(size <= maxDiff && !!diff && !diff.includes('\uFFFD'), 'capacity')
      requireState(!/^Binary files /m.test(diff) && !/^(?:old mode|new mode|new file mode|deleted file mode|index .+) (?:120000|160000)$/m.test(diff), 'permission')
      if (pending.includes(path) && !/^deleted file mode /m.test(diff)) await readProjectText(ctx.workspace, ['.'], path, true)
      files.push({ path, diff })
    }
    await verifyRevision(ctx.revision, ctx.workspace)
    await checkBranch(ctx)
    requireState((await remoteBinding(ctx)).remoteFingerprint === binding.remoteFingerprint, 'changed')
    const test = pending.filter(path => /(^|\/)(?:test|tests|__tests__|spec)(\/|$)|\.(?:test|spec)\.[^/]+$/i.test(path))
    const rest = pending.filter(path => !test.includes(path))
    const groups = []
    // O título da entrega diz o que mudou. A pessoa ainda pode editar cada mensagem antes de autorizar.
    const title = (ctx.title ?? '').replace(/\s+/g, ' ').trim() || 'Atualizar ' + ctx.repo
    if (rest.length) groups.push({ message: title, paths: rest })
    if (test.length) groups.push({ message: rest.length ? title + ' (tests)' : title, paths: test })
    return { head, tree, mergeBase, files, groups, pending, remote: safeRemote(binding.push), remoteFingerprint: binding.remoteFingerprint }
  })
  const { variants, ...pr } = await draftPR(ctx, {
    git: args => git(ctx, args), head, files: result.files, remote: binding.remote,
  })
  return {...result,pr,variants}
}

// HEAD atual da branch da entrega. Só vale se ela seguiu a partir do ponto que o Legion conhecia.
export async function branchHead(ctx) {
  await checkBranch(ctx)
  requireHash(ctx.initialHead)
  const head = await resolve(ctx, 'HEAD')
  requireState(await git(ctx, ['merge-base', '--is-ancestor', ctx.initialHead, head]).then(() => true, () => false), 'changed')
  return head
}

export async function worktreeEdited(ctx, target) {
  if (!target?.committed) return verifyRevision(ctx.revision, ctx.workspace).then(() => false, () => true)
  const head = await resolve(ctx, 'HEAD')
  return head !== target.head || await withIndex(ctx, index => worktreeTree(ctx, index, head)) !== target.tree
}

export function validateGroups(groups, pending) {
  requireState(Array.isArray(groups) && Array.isArray(pending) && groups.length <= maxFiles, 'context')
  const names = []
  for (const g of groups) {
    requireState(typeof g.message === 'string' && g.message.trim() === g.message && g.message.length && g.message.length <= 4096 &&
      !g.message.includes('\0') && Array.isArray(g.paths) && g.paths.length && g.paths.every(p => permittedPath(p,{file:true})), 'context')
    names.push(...g.paths)
  }
  requireState(digest([...names].sort()) === digest([...pending].sort()), 'changed')
}
function expectedSnapshot(ctx) {
  requireHash(ctx.tree)
  requireHash(ctx.revision.head)
  requireState(ctx.snapshot?.tree === ctx.tree && typeof ctx.snapshot.remoteFingerprint === 'string', 'changed')
  return ctx.snapshot
}
async function verifyRemote(ctx) {
  const binding = await remoteBinding(ctx)
  requireState(binding.remoteFingerprint === expectedSnapshot(ctx).remoteFingerprint, 'changed')
  return binding
}
async function verifyCommitHooks(ctx) {
  const hooksPath = await read(ctx, ['rev-parse', '--git-path', 'hooks'])
  for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-index-change']) {
    try { await access(absolute(ctx.workspace, hooksPath, hook), 1) }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'ENOTDIR') continue
      throw error
    }
    throw new Error('publication-commit-hooks')
  }
}
async function advanceIndex(ctx, index, oldHead, head) {
  const realIndex = join(ctx.revision.gitDir, 'index')
  const lock = realIndex + '.lock'
  const file = await open(lock, 'wx', 0o600)
  let ownsLock = true
  try {
    requireState(!(await git(ctx, ['diff', '--cached', '--name-only', '-z', oldHead, '--'])), 'changed')
    const bytes = await readFile(index)
    await file.writeFile(bytes)
    await file.sync()
    await file.close()
    if (oldHead !== head) {
      await verifyRevision(ctx.revision, ctx.workspace)
      await verifyCommitHooks(ctx)
      await verifyRemote(ctx)
      await checkBranch(ctx)
      await git(ctx, ['update-ref', 'refs/heads/' + ctx.branch, head, oldHead])
    }
    await rename(lock, realIndex)
    ownsLock = false
  } finally {
    await file.close().catch(() => {})
    if (ownsLock) await rm(lock, { force: true })
  }
}

export async function commitRepo(ctx, groups) {
  await checkBranch(ctx)
  await verifyRemote(ctx)
  const expected = expectedSnapshot(ctx)
  await verifyCommitHooks(ctx)
  const oldHead = ctx.revision.head
  const head = await resolve(ctx, 'HEAD')
  const pending = await paths(ctx, oldHead, expected.tree)
  validateGroups(groups, pending)
  return withIndex(ctx, async index => {
    if (head !== oldHead) {
      requireState(await resolve(ctx, head + '^{tree}') === expected.tree, 'changed')
      let ancestor = head
      for (const group of [...groups].reverse()) {
        requireState(await read(ctx, ['show', '-s', '--format=%B', ancestor]) === group.message, 'changed')
        const parent = await resolve(ctx, ancestor + '^')
        requireState(digest((await paths(ctx, parent, ancestor)).sort()) === digest([...group.paths].sort()), 'changed')
        ancestor = parent
      }
      requireState(ancestor === oldHead, 'changed')
      requireState(await worktreeTree(ctx, index, head) === expected.tree, 'changed')
      const indexTree = await read(ctx, ['write-tree'])
      if (indexTree !== expected.tree) {
        requireState(indexTree === await resolve(ctx, oldHead + '^{tree}'), 'changed')
        await advanceIndex(ctx, index, oldHead, oldHead)
      }
      return { head, tree: expected.tree }
    }
    await verifyRevision(ctx.revision, ctx.workspace)
    requireState(await worktreeTree(ctx, index, oldHead) === expected.tree, 'changed')
    if (!pending.length) return { head, tree: expected.tree }
    await git(ctx, ['read-tree', oldHead], index)
    let candidate = oldHead
    const sign = await read(ctx, ['config', '--bool', '--get', 'commit.gpgsign']).catch(e => {
      if (e.code === 1) return 'false'
      throw e
    })
    for (const group of groups) {
      // Build each commit from the frozen tree and leave the checked-out files untouched.
      await git(ctx, ['restore', '--source=' + expected.tree, '--staged', '--', ...group.paths], index)
      const tree = await read(ctx, ['write-tree'], index)
      candidate = await read(ctx, ['commit-tree', tree, '-p', candidate, ...(sign === 'true' ? ['-S'] : []), '-m', group.message])
    }
    requireState(await resolve(ctx, candidate + '^{tree}') === expected.tree, 'changed')
    await advanceIndex(ctx, index, oldHead, candidate)
    return { head: candidate, tree: expected.tree }
  })
}

async function verifyPublishedCandidate(ctx) {
  requireHash(ctx.head)
  await checkBranch(ctx)
  const binding = await verifyRemote(ctx)
  requireState(await resolve(ctx, 'HEAD') === ctx.head && await resolve(ctx, 'HEAD^{tree}') === ctx.tree, 'changed')
  requireState(!(await git(ctx, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])), 'changed')
  return binding
}
async function remoteBranch(ctx, remote, name) {
  const ref = 'refs/heads/' + name
  const value = (await git(ctx, ['ls-remote', '--refs', remote, ref], null, true)).trim()
  if (!value) return null
  const [sha, nameFound] = value.split('\t')
  requireHash(sha)
  requireState(nameFound === ref, 'changed')
  return sha
}
export async function pushRepo(ctx) {
  const binding = await verifyPublishedCandidate(ctx)
  requireState(binding.fetch === binding.push, 'binding')
  const found = await remoteBranch(ctx, binding.remote, ctx.branch)
  if (found === ctx.head) return { head: ctx.head }
  if (found) requireState(await git(ctx, ['merge-base', '--is-ancestor', found, ctx.head]).then(() => true, () => false), 'changed')
  await verifyPublishedCandidate(ctx)
  await git(ctx, ['push', '--no-force', '--no-follow-tags', binding.remote, ctx.head + ':refs/heads/' + ctx.branch], null, true).catch(() => {})
  if (await remoteBranch(ctx, binding.remote, ctx.branch) !== ctx.head) throw new Error('publication-uncertain')
  await verifyRemote(ctx)
  return { head: ctx.head }
}

export const pullState = async url => hostOf(url).kind === 'github' ? (await (await import('./follow-github.mjs')).readPull(url)).state : 'open'

export async function createPR(ctx, pr) {
  const binding = await verifyPublishedCandidate(ctx)
  requireState(binding.fetch === binding.push, 'binding')
  const manual = { manual: true, url: createUrl(binding.push, ctx), number: null, head: ctx.head }
  // Sem adaptador para o provedor, a branch já está no remoto: a pessoa cria a revisão, e o Legion a reconhece.
  if (hostOf(binding.push).kind !== 'github') return manual
  return openGitHubPR(ctx, pr, binding, async () => {
    const current = await verifyPublishedCandidate(ctx)
    const [head, base] = await Promise.all([remoteBranch(ctx, current.remote, ctx.branch), remoteBranch(ctx, current.remote, ctx.base)])
    requireState(head === ctx.head && base === ctx.baseSha, 'changed')
  }).catch(error => {
    // Sem o GitHub CLI ou sem login nele, vale o mesmo caminho manual.
    if (error.code === 'ENOENT' || error.code === 4) return manual
    throw error
  })
}
