import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createUrl, hostOf, linkedReview, reviewLink } from '../plugin/hosts.mjs'
import { readBranch } from '../plugin/follow-git.mjs'
import { readReview } from '../plugin/follower.mjs'
import { followState } from '../plugin/follow.mjs'
import { fixForm, followView } from '../plugin/proof-view.mjs'

test('o provedor sai do remoto, e cada um tem a sua página de criação', () => {
  const at = { branch: 'feature/12 é', base: 'main' }
  const cases = [
    ['git@github.com:acme/api.git', 'github', 'https://github.com/acme/api/compare/main...feature%2F12%20%C3%A9?expand=1'],
    ['https://gitlab.com/acme/time/api.git', 'gitlab', 'https://gitlab.com/acme/time/api/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2F12%20%C3%A9&merge_request%5Btarget_branch%5D=main'],
    ['ssh://git@gitlab.empresa.com:2222/time/api.git', 'gitlab', 'https://gitlab.empresa.com/time/api/-/merge_requests/new?'],
    ['git@ssh.dev.azure.com:v3/org/projeto/api', 'azure', 'https://dev.azure.com/org/projeto/_git/api/pullrequestcreate?'],
    ['https://org@dev.azure.com/org/projeto/_git/api', 'azure', 'https://dev.azure.com/org/projeto/_git/api/pullrequestcreate?'],
    ['git@bitbucket.org:acme/api.git', 'bitbucket', 'https://bitbucket.org/acme/api/pull-requests/new?source='],
    ['https://codeberg.org/acme/api', 'gitea', 'https://codeberg.org/acme/api/compare/main...'],
    ['git@interno:acme/api.git', 'other', ''], ['/repos/api.git', 'other', ''],
  ]
  for (const [remote, kind, url] of cases) {
    assert.equal(hostOf(remote).kind, kind, remote)
    assert.ok(url ? createUrl(remote, at).startsWith(url) : createUrl(remote, at) === '', createUrl(remote, at))
  }
})

test('só vale o endereço de uma revisão do mesmo repositório remoto', () => {
  const remote = 'git@gitlab.com:acme/api.git'
  assert.deepEqual(reviewLink('https://gitlab.com/acme/api/-/merge_requests/7/diffs?x=1', remote), { url: 'https://gitlab.com/acme/api/-/merge_requests/7', number: 7 })
  for (const bad of ['https://golpe.com/acme/api/-/merge_requests/7', 'http://gitlab.com/acme/api/-/merge_requests/7', 'https://a:b@gitlab.com/x/-/merge_requests/7', 'https://gitlab.com/acme/api', 'javascript:alert(1)'])
    assert.equal(reviewLink(bad, remote), null)
  // O formato do vínculo do Orca pode variar: vale qualquer endereço de revisão dentro dele.
  assert.equal(linkedReview([{ kind: 'issue', url: 'https://linear.app/x/issue/A-1' }, { review: { href: 'https://gitlab.com/acme/api/-/merge_requests/9' } }], remote).number, 9)
  assert.equal(linkedReview(undefined, remote), null)
})

test('o Git reconhece merge, squash e branch removida em qualquer remoto', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-git-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const run = async (dir, ...args) => (await promisify(execFile)('git', ['-C', dir, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'protocol.file.allow=always', ...args])).stdout.trim()
  await run(root, 'init', '-q', '--bare', '-b', 'main', 'remoto.git')
  for (const name of ['pessoa', 'outra']) await run(root, '-c', 'init.defaultBranch=main', 'clone', '-q', 'remoto.git', name)
  const mine = join(root, 'pessoa'), other = join(root, 'outra')
  await run(mine, 'checkout', '-q', '-B', 'main')
  await writeFile(join(mine, 'a.txt'), '1\n')
  await run(mine, 'add', '.')
  await run(mine, 'commit', '-qm', 'base')
  await run(mine, 'push', '-q', 'origin', 'main')
  const deliver = async (branch, text) => {
    await run(mine, 'checkout', '-q', '-b', branch, 'main')
    await writeFile(join(mine, 'a.txt'), text)
    await run(mine, 'commit', '-qam', branch)
    await run(mine, 'push', '-q', 'origin', branch)
    return { workspace: mine, branch, base: 'main', head: await run(mine, 'rev-parse', 'HEAD'), files: ['a.txt'] }
  }
  const squash = await deliver('f/squash', '2\n')
  assert.equal((await readBranch(squash)).state, 'open')
  await run(other, 'fetch', '-q', 'origin')
  await run(other, 'checkout', '-q', '-B', 'main', 'origin/main')
  await run(other, 'merge', '-q', '--squash', 'origin/f/squash')
  await run(other, 'commit', '-qm', 'squash (#1)')
  await run(other, 'push', '-q', 'origin', 'main')
  const before = await run(mine, 'for-each-ref')
  assert.equal((await readBranch(squash)).state, 'merged')
  assert.equal(await run(mine, 'for-each-ref'), before, 'nenhuma referência da pessoa muda')
  const gone = await deliver('f/gone', '3\n')
  await run(mine, 'push', '-q', 'origin', '--delete', 'f/gone')
  assert.equal((await readBranch(gone)).state, 'gone')
})

test('sem adaptador, a revisão criada fora é reconhecida pelo vínculo do Orca', async () => {
  const target = { repo: 'api', head: 'h', remote: 'git@gitlab.com:acme/api.git', files: [{ path: 'a' }], receipt: { manual: true, url: 'https://gitlab.com/acme/api/-/merge_requests/new?x', number: null } }
  const job = { branchBindings: { api: { workspace: '/w', branch: 'f', base: 'main', worktreeId: 'w1' } }, follow: { pulls: {} }, publication: { phase: 'follow', repos: [target] } }
  const branch = async input => ({ via: 'git', state: 'open', head: input.head, waiting: true, checks: { total: 0, passed: 0, pending: 0, failed: [] }, threads: [] })
  let pull = await readReview(job, target, { call: async () => ({ references: [] }), branch })
  job.follow.pulls.api = pull
  assert.equal(followState(job).stage, 'create')
  const html = followView(job, followState(job))
  assert.match(html, /data-attach="api"/)
  assert.match(html, /merge_requests\/new\?x/)
  pull = await readReview(job, target, { call: async args => (assert.deepEqual(args, ['reference', 'list', '--worktree', 'id:w1']), { references: [{ url: 'https://gitlab.com/acme/api/-/merge_requests/4' }] }), branch, github: () => assert.fail('GitLab não passa pelo adaptador do GitHub') })
  assert.equal(pull.link.number, 4)
  assert.equal(pull.create, undefined)
  target.receipt = pull.link
  job.follow.pulls.api = pull
  assert.equal(followState(job).stage, 'review')
  assert.match(followView(job, followState(job)), /Comentários e verificações ficam na página do PR/)
  assert.match(fixForm(job, followState(job)), /name="note"[^>]*required/)
  // Com o adaptador fora do ar, o Git ainda responde sobre o merge.
  const github = { ...target, remote: 'git@github.com:acme/api.git', receipt: { url: 'https://github.com/acme/api/pull/3', number: 3 } }
  assert.equal((await readReview(job, github, { branch, github: async () => { throw Error('gh') } })).via, 'git')
})
