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
    // A functional result includes its implementation, tests and documentation.
    // Multiple results are explicit; filenames never decide commit boundaries.
    const title = (ctx.title ?? '').replace(/\s+/g, ' ').trim() || 'Atualizar ' + ctx.repo
    const groups = ctx.commitGroups ?? (pending.length || ctx.mergeParents?.length === 2 ? [{ message: title, paths: pending }] : [])
    const policy = await publicationPolicy(ctx)
    const hooks = await verifyCommitHooks(ctx).then(() => ({ status: 'clear' }), error => {
      if (error.message === 'publication-commit-hooks') return { status: 'blocked', reason: error.message }
      throw error
    })
    const snapshot = { head, tree, mergeBase, files, groups, pending, remote: safeRemote(binding.push), remoteFingerprint: binding.remoteFingerprint, policy, hooks }
    snapshot.commitPlan = await planCommits({ ...ctx, tree, snapshot }, groups)
    return { ...snapshot, groups: snapshot.commitPlan.map(({ parents, ...group }) => group), validationScope: 'final-tree' }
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
  if (ctx.mergeParents && head !== ctx.revision.head) {
    const policy = await publicationPolicy(ctx)
    for (const parent of policy.parents) requireState(await git(ctx, ['merge-base', '--is-ancestor', parent, head]).then(() => true, () => false), 'changed')
  }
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
  const ids = new Set()
  for (const [index, g] of groups.entries()) {
    requireState(g && typeof g.message === 'string' && g.message.trim() === g.message && g.message.length && g.message.length <= 4096 &&
      !g.message.includes('\0') && Array.isArray(g.paths) && g.paths.every(p => typeof p === 'string' && permittedPath(p,{file:true})) &&
      new Set(g.paths).size === g.paths.length, 'context')
    const id = g.id ?? 'group-' + (index + 1)
    requireState(typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id) && !ids.has(id), 'context')
    ids.add(id)
    for (const key of ['criteria', 'tests']) requireState(g[key] === undefined || (Array.isArray(g[key]) && g[key].length <= maxFiles &&
      g[key].every(value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0'))), 'context')
    requireState(g.proposal === undefined || typeof g.proposal === 'string' && g.proposal.length <= 4096 && !g.proposal.includes('\0'), 'context')
    if (g.tree !== undefined) requireHash(g.tree)
    names.push(...g.paths)
  }
  requireState(digest([...new Set(names)].sort()) === digest([...new Set(pending)].sort()), 'changed')
  // Shared files need explicit intermediate trees; applying the final blob twice loses a result.
  const shared = names.filter((name, i) => names.indexOf(name) !== i)
  requireState(groups.every(g => !g.paths.some(path => shared.includes(path)) || g.tree), 'context')
}

async function publicationPolicy(ctx) {
  const mode = ctx.historyPolicy?.mode ?? 'preserve'
  requireState(['preserve', 'linear'].includes(mode) && (ctx.historyPolicy?.requireSignature === undefined || typeof ctx.historyPolicy.requireSignature === 'boolean'), 'context')
  const configured = await read(ctx, ['config', '--bool', '--get', 'commit.gpgsign']).catch(error => {
    if (error.code === 1) return 'false'
    throw error
  })
  const parents = ctx.mergeParents ?? [ctx.revision.head]
  requireState(Array.isArray(parents) && parents.length >= 1 && parents.length <= 2 && parents[0] === ctx.revision.head && new Set(parents).size === parents.length, 'changed')
  for (const parent of parents) {
    requireHash(parent)
    requireState(await resolve(ctx, parent + '^{commit}') === parent, 'changed')
  }
  requireState(mode !== 'linear' || parents.length === 1, 'publication-history-policy')
  const mergeHeadPath = await read(ctx, ['rev-parse', '--git-path', 'MERGE_HEAD'])
  const mergeHead = await readFile(absolute(ctx.workspace, mergeHeadPath), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  requireState(!mergeHead, 'publication-merge-state')
  if (ctx.pullRequest) {
    const pr = ctx.pullRequest
    requireState(Number.isSafeInteger(pr.number) && pr.number > 0 && typeof pr.url === 'string' && /^https:\/\//.test(pr.url), 'binding')
    requireHash(pr.head); requireHash(pr.base)
    requireBranch(pr.headRef); requireBranch(pr.baseRef)
    requireState(pr.baseRef === ctx.base && pr.base === ctx.baseSha, 'changed')
    requireState(ctx.branch === pr.headRef, 'changed')
    if (pr.head !== ctx.revision.head) {
      requireState(ctx.confirmedLocalHead === ctx.revision.head && parents.length === 1, 'changed')
      await git(ctx, ['merge-base','--is-ancestor',pr.head,ctx.revision.head])
      if (pr.mode === 'conflict') await git(ctx, ['merge-base','--is-ancestor',pr.base,ctx.revision.head])
    }
    if (parents.length === 2) requireState(parents[1] === (parents[0] === pr.head ? pr.base : pr.head), 'changed')
  }
  return { mode, requireSignature: configured === 'true' || ctx.historyPolicy?.requireSignature === true, parents }
}

// Deterministic preparation uses isolated indexes and objects only, never moves a ref.
export async function planCommits(ctx, groups) {
  const expected = expectedSnapshot(ctx)
  const pending = await paths(ctx, ctx.revision.head, expected.tree)
  validateGroups(groups, pending)
  const policy = await publicationPolicy(ctx)
  requireState(groups.every(group => group.paths.length || policy.parents.length === 2), 'context')
  requireState(policy.parents.length === 1 || groups.length === 1, 'publication-history-policy')
  return withIndex(ctx, async index => {
    await git(ctx, ['read-tree', ctx.revision.head], index)
    let previousTree = await read(ctx, ['write-tree'], index)
    const plan = []
    for (const [number, group] of groups.entries()) {
      const source = group.tree ?? expected.tree
      requireState(await resolve(ctx, source + '^{tree}') === source, 'changed')
      if (group.paths.length) await git(ctx, ['restore', '--source=' + source, '--staged', '--', ...group.paths], index)
      const tree = await read(ctx, ['write-tree'], index)
      requireState(digest((await paths(ctx, previousTree, tree)).sort()) === digest([...group.paths].sort()), 'changed')
      if (group.tree) requireState(tree === group.tree, 'changed')
      const diff = await git(ctx, [...diffArgs(previousTree, tree), '--full-index', '--'])
      requireState(Buffer.byteLength(diff) <= maxDiff && !diff.includes('\uFFFD'), 'capacity')
      requireState(!/^Binary files /m.test(diff) && !/^(?:old mode|new mode|new file mode|deleted file mode|index .+) (?:120000|160000)$/m.test(diff), 'permission')
      plan.push({ id: group.id ?? 'group-' + (number + 1), message: group.message, paths: [...group.paths],
        criteria: [...(group.criteria ?? [])], tests: [...(group.tests ?? [])], proposal: group.proposal ?? '', tree,
        parents: number ? ['previous-group'] : [...policy.parents], validationScope: 'final-tree' })
      previousTree = tree
    }
    requireState(previousTree === expected.tree, 'changed')
    return plan
  })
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
  const hooksPath = await read(ctx, ['config', '--path', '--get', 'core.hooksPath']).catch(error => {
    if (error.code === 1) return read(ctx, ['rev-parse', '--git-path', 'hooks'])
    throw error
  })
  for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-index-change', 'reference-transaction']) {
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
  const policy = await publicationPolicy(ctx)
  if (expected.policy) requireState(digest(policy) === digest(expected.policy), 'changed')
  const plan = await planCommits(ctx, groups)
  if (ctx.approvedCommitPlan) requireState(digest(plan) === digest(ctx.approvedCommitPlan), 'changed')
  const head = await resolve(ctx, 'HEAD')
  return withIndex(ctx, async index => {
    const receipts = []
    if (head !== oldHead) {
      requireState(await resolve(ctx, head + '^{tree}') === expected.tree, 'changed')
      let ancestor = head
      for (const group of [...plan].reverse()) {
        requireState(await read(ctx, ['show', '-s', '--format=%B', ancestor]) === group.message, 'changed')
        const parents = (await read(ctx, ['show', '-s', '--format=%P', ancestor])).split(' ').filter(Boolean)
        requireState(parents.length === (group.parents[0] === 'previous-group' ? 1 : group.parents.length), 'changed')
        if (group.parents[0] !== 'previous-group') requireState(digest(parents) === digest(group.parents), 'changed')
        requireState(await resolve(ctx, ancestor + '^{tree}') === group.tree, 'changed')
        if (policy.requireSignature) await git(ctx, ['verify-commit', ancestor])
        receipts.unshift({ ...group, sha: ancestor, parents })
        ancestor = parents[0]
      }
      requireState(ancestor === oldHead, 'changed')
      requireState(await worktreeTree(ctx, index, head) === expected.tree, 'changed')
      const indexTree = await read(ctx, ['write-tree'])
      if (indexTree !== expected.tree) {
        requireState(indexTree === await resolve(ctx, oldHead + '^{tree}'), 'changed')
        await advanceIndex(ctx, index, oldHead, oldHead)
      }
      return { head, tree: expected.tree, receipts }
    }
    await verifyRevision(ctx.revision, ctx.workspace)
    requireState(await worktreeTree(ctx, index, oldHead) === expected.tree, 'changed')
    if (!plan.length) return { head, tree: expected.tree, receipts }
    let candidate = oldHead
    for (const group of plan) {
      const parents = group.parents[0] === 'previous-group' ? [candidate] : group.parents
      candidate = await read(ctx, ['commit-tree', group.tree, ...parents.flatMap(parent => ['-p', parent]), ...(policy.requireSignature ? ['-S'] : []), '-m', group.message])
      if (policy.requireSignature) await git(ctx, ['verify-commit', candidate])
      receipts.push({ ...group, sha: candidate, parents: [...parents] })
    }
    requireState(await resolve(ctx, candidate + '^{tree}') === expected.tree, 'changed')
    requireState(digest(await publicationPolicy(ctx)) === digest(policy), 'changed')
    await git(ctx, ['read-tree', expected.tree], index)
    await advanceIndex(ctx, index, oldHead, candidate)
    return { head: candidate, tree: expected.tree, receipts }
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
  if (ctx.pullRequest) requireState(ctx.branch === ctx.pullRequest.headRef && found === ctx.pullRequest.head, 'changed')
  requireState(await remoteBranch(ctx, binding.remote, ctx.base) === ctx.baseSha, 'changed')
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
