import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listDeliveryBranches, prepareDeliveryBranches, suggestBase } from '../plugin/branches.mjs'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

async function fixture(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'legion-branches-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  git(directory, 'init', '-q', '--initial-branch=main', 'repo')
  const root = join(directory, 'repo')
  git(root, '-c', 'user.email=lab@example.test', '-c', 'user.name=Lab', 'commit', '-qm', 'Initial', '--allow-empty')
  const head = git(root, 'rev-parse', 'HEAD')
  git(root, 'update-ref', 'refs/remotes/origin/main', head)
  git(root, 'update-ref', 'refs/remotes/backup/release', head)
  const worktrees = [{ path: root, hostId: 'local', id: 'repo::' + root }]
  let launches = 0
  const call = async args => {
    assert.equal(args[0], 'worktree')
    assert.equal(args[args.indexOf('--repo') + 1], 'path:' + root)
    if (args[1] === 'list') return { worktrees, truncated: false }
    launches++
    assert.equal(args[args.indexOf('--setup') + 1], 'skip')
    const branch = args[args.indexOf('--branch') + 1]
    const base = args[args.indexOf('--base-branch') + 1]
    const workspace = join(directory, 'checkout-' + launches)
    git(root, 'worktree', 'add', '-b', branch, workspace, base)
    const row = { path: workspace, hostId: 'local', id: 'repo::' + workspace }
    worktrees.push(row)
    return { worktree: row }
  }
  const domain = { workspace: directory, repos: ['repo'], settings: { write: true, strategy: 'isolated', prefix: 'feature/' } }
  const job = { request: { repos: ['repo'], title: 'Revisão de pagamento', base: 'main' }, id: 'abcdefgh', item: { number: 48 } }
  return { root, domain, job, call, worktrees, head, launches: () => launches }
}

test('proposes a native worktree and persists the verified branch, origin base and identity', async t => {
  const { domain, job, call, head, launches } = await fixture(t)
  const [choice] = await listDeliveryBranches(job, domain, { call })
  assert.equal(choice.suggestedBranch, 'feature/48-revisao-de-pagamento')
  assert.equal(choice.suggestedBase, 'refs/heads/main')
  assert.deepEqual(choice.existing, [])
  assert.deepEqual(choice.bases, ['refs/heads/main', 'refs/remotes/origin/main'])
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/remotes/origin/main', branch: choice.suggestedBranch }]
  const persisted = {}
  const result = await prepareDeliveryBranches(job, domain, choices, {
    call, persist: async (repo, item) => { persisted[repo] = item },
  })
  assert.equal(result.repo.base, 'main')
  assert.equal(result.repo.baseCommit, head)
  assert.equal(result.repo.head, head)
  assert.equal(result.repo.worktreeId, 'repo::' + result.repo.workspace)
  assert.ok(result.repo.workspaceProof)
  assert.deepEqual(result, persisted)
  const resumed = await prepareDeliveryBranches({ ...job, branchBindings: persisted }, domain, choices, { call })
  assert.deepEqual(resumed, result)
  assert.equal(launches(), 1)
})

test('blocks occupied, dirty and source checkouts while allowing an existing managed branch', async t => {
  const { domain, job, call } = await fixture(t)
  const base = 'refs/heads/main'
  const branch = 'feature/reuse'
  const created = await prepareDeliveryBranches(job, domain, [{ repo: 'repo', mode: 'new', base, branch }], { call })
  const choices = [{ repo: 'repo', mode: 'existing', base, branch }]
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, { call, isOccupied: async () => true }), /busy/)
  const existing = await prepareDeliveryBranches(job, domain, choices, { call })
  assert.equal(existing.repo.workspace, created.repo.workspace)
  await writeFile(join(existing.repo.workspace, 'untracked'), 'change')
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, { call }), /changed/)
  await assert.rejects(prepareDeliveryBranches(job, domain, [{ ...choices[0], branch: 'main' }], { call }), /branch/)
})

test('rejects a preexisting branch instead of asking Orca to suffix it', async t => {
  const { root, domain, job, call, launches } = await fixture(t)
  git(root, 'branch', 'feature/conflict')
  await assert.rejects(prepareDeliveryBranches(job, domain, [
    { repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/conflict' },
  ], { call }), /conflict/)
  assert.equal(launches(), 0)
})

test('replays only the Orca request after losing a creation reply', async t => {
  const { domain, job, call, launches } = await fixture(t)
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/lost' }]
  job.branchIntents = {}
  let reply
  const persistIntent = async (repo, value) => { job.branchIntents[repo] = value }
  const native = async args => {
    if (args[1] !== 'create') return call(args)
    if (args.includes('--retry-request')) {
      assert.equal(args.at(-1), 'request-1')
      return reply
    }
    assert.equal(job.branchIntents.repo.branch, 'feature/lost')
    reply = await call(args)
    throw Object.assign(new Error('timeout'), { requestId: 'request-1' })
  }
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, { call: native, persistIntent }), /timeout/)
  await assert.rejects(prepareDeliveryBranches(job, domain, [{ ...choices[0], mode: 'existing' }], {
    call: native, persistIntent,
  }), /changed/)
  assert.equal(launches(), 1)
  const result = await prepareDeliveryBranches(job, domain, choices, { call: native, persistIntent })
  assert.equal(result.repo.worktreeId, reply.worktree.id)
  assert.equal(launches(), 1)
})

test('leaves a creation with no request ID pending instead of adopting or retrying', async t => {
  const { domain, job, call, launches } = await fixture(t)
  job.branchIntents = {}
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/unknown' }]
  const options = {
    call: async args => {
      const result = await call(args)
      if (args[1] === 'create') throw new Error('unknown')
      return result
    },
    persistIntent: async (repo, value) => { job.branchIntents[repo] = value },
  }
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, options), /unknown/)
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, options), /unknown/)
  assert.equal(launches(), 1)
})

test('retries a creation with no request ID when it left no branch or worktree', async t => {
  const { domain, job, call, launches } = await fixture(t)
  job.branchIntents = {}
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/refused' }]
  let refuse = true
  const options = {
    call: async args => {
      if (args[1] === 'create' && refuse) {
        refuse = false
        throw new Error('unknown')
      }
      return call(args)
    },
    persistIntent: async (repo, value) => { job.branchIntents[repo] = value },
  }
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, options), /unknown/)
  assert.equal(job.branchIntents.repo.requestId, undefined)
  const result = await prepareDeliveryBranches(job, domain, choices, options)
  assert.equal(result.repo.branch, 'feature/refused')
  assert.equal(launches(), 1)
})

test('never picks an arbitrary base: asks when the request is unknown or nothing is declared', async t => {
  const { root, domain, job, call, head } = await fixture(t)
  const list = request => listDeliveryBranches({ ...job, request: { ...job.request, ...request } }, domain, { call })
  assert.deepEqual((({ suggestedBase, baseSource }) => ({ suggestedBase, baseSource }))((await list({ base: 'main' }))[0]),
    { suggestedBase: 'refs/heads/main', baseSource: 'request' })
  // Um SHA ou uma branch que não existe não cai calado em outra base.
  const [missing] = await list({ base: head })
  assert.deepEqual([missing.suggestedBase, missing.baseSource, missing.requestedBase], ['', 'missing', head])
  const [typo] = await list({ base: 'develpo' })
  assert.deepEqual([typo.suggestedBase, typo.baseSource], ['', 'missing'])
  // Sem pedido, vale a branch padrão que o remoto declarou, antes da convenção.
  git(root, 'update-ref', 'refs/remotes/origin/release', head)
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release')
  const [declared] = await list({ base: undefined })
  assert.deepEqual([declared.suggestedBase, declared.baseSource], ['refs/remotes/origin/release', 'remote'])
  assert.ok(!declared.bases.includes('refs/remotes/origin/HEAD'))
  git(root, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD')
  const [usual] = await list({ base: undefined })
  assert.deepEqual([usual.suggestedBase, usual.baseSource], ['refs/remotes/origin/main', 'convention'])
  assert.deepEqual(suggestBase({ 'refs/heads/alpha': head, 'refs/heads/zeta': head }), { suggestedBase: '', baseSource: 'none' })
})
