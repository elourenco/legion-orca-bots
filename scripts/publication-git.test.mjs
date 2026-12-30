import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { captureRevision } from '../plugin/revisions.mjs'
import { openGitHubPR } from '../plugin/publication-pr.mjs'
import { branchHead, commitRepo, inspectRepo, planCommits, pushRepo, worktreeEdited } from '../plugin/publication-git.mjs'

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

test('freeze includes implementation and tests in one result, and push reconciles exact remote SHA', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-publication-')))
  const checkout = join(root, 'checkout')
  try {
    git(root, 'init', '-q', '--bare', 'remote.git')
    git(root, 'init', '-q', '-b', 'main', 'checkout')
    git(checkout, 'config', 'user.name', 'Fixture')
    git(checkout, 'config', 'user.email', 'fixture@example.test')
    await writeFile(join(checkout, 'index.js'), 'export const initial = 1\n')
    await mkdir(join(checkout, '.github'))
    await writeFile(join(checkout, '.github', 'PULL_REQUEST_TEMPLATE.md'), '## Contexto\n\n## Testes\n- [ ] CI\n')
    git(checkout, 'add', '.')
    git(checkout, 'commit', '-qm', 'Initial')
    git(checkout, 'remote', 'add', 'origin', join(root, 'remote.git'))
    git(checkout, 'push', '-q', 'origin', 'main')
    git(checkout, 'switch', '-qc', 'feature/test')
    await writeFile(join(checkout, 'index.js'), 'export const initial = 2\n')
    await writeFile(join(checkout, 'index.test.js'), 'export const check = true\n')
    const baseSha = git(checkout, 'rev-parse', 'main')
    const ctx = { workspace: checkout, repo: 'fixture', branch: 'feature/test', base: 'main', baseSha, initialHead: baseSha,
      summary: 'Corrige a retentativa.', title: 'Corrigir a retentativa', revision: await captureRevision(checkout) }
    git(checkout, 'remote', 'rename', 'origin', 'outro')
    await assert.rejects(inspectRepo(ctx), /publication-remote/)
    git(checkout, 'remote', 'rename', 'outro', 'origin')
    const snapshot = await inspectRepo(ctx)
    assert.deepEqual(snapshot.files.map(f => f.path), ['index.js', 'index.test.js'])
    assert.match(snapshot.files[1].diff, /new file/)
    assert.deepEqual(snapshot.groups.map(group => group.message), ['Corrigir a retentativa'])
    assert.equal(snapshot.pr.template, '.github/PULL_REQUEST_TEMPLATE.md')
    assert.match(snapshot.pr.body, /Corrige a retentativa./)
    assert.match(snapshot.pr.body, /- \[ \] CI/)

    const operation = { ...ctx, snapshot, tree: snapshot.tree }
    await assert.rejects(commitRepo(operation, []), /changed/)
    assert.equal(git(checkout, 'rev-parse', 'HEAD'), baseSha)
    await writeFile(join(checkout, 'index.js'), 'export const initial = 3\n')
    await assert.rejects(commitRepo(operation, snapshot.groups), /changed/)
    await writeFile(join(checkout, 'index.js'), 'export const initial = 2\n')
    const hook = join(checkout, '.git', 'hooks', 'pre-commit')
    await writeFile(hook, '#!/bin/sh\nexit 42\n', { mode: 0o700 })
    await assert.rejects(commitRepo(operation, snapshot.groups), /publication-commit-hooks/)
    await rm(hook)
    assert.equal(await worktreeEdited(ctx, snapshot), false)
    const committed = await commitRepo(operation, snapshot.groups)
    assert.equal(await worktreeEdited(ctx, { ...snapshot, ...committed, committed }), false)
    assert.equal(git(checkout, 'rev-list', '--count', 'main..HEAD'), '1')
    assert.equal(git(checkout, 'status', '--porcelain'), '')
    assert.deepEqual(await commitRepo(operation, snapshot.groups), committed)
    const remote = join(root, 'remote.git')
    git(root, 'init', '-q', '--bare', 'elsewhere.git')
    git(checkout, 'remote', 'set-url', 'origin', join(root, 'elsewhere.git'))
    await assert.rejects(pushRepo({ ...operation, ...committed }), /changed/)
    git(checkout, 'remote', 'set-url', 'origin', remote)

    const pushHook = join(checkout, '.git', 'hooks', 'pre-push')
    await writeFile(pushHook, '#!/bin/sh\nprintf "%s" "$1" > hook-called\nexit 42\n', { mode: 0o700 })
    // The hook creates an ignored fixture marker and refuses the authorized push.
    await writeFile(join(checkout, '.git', 'info', 'exclude'), '/hook-called\n')
    await assert.rejects(pushRepo({ ...operation, ...committed }), /publication-uncertain/)
    assert.equal(await readFile(join(checkout, 'hook-called'), 'utf8'), 'origin')
    assert.equal(git(remote, 'branch', '--list', 'feature/test'), '')
    await rm(pushHook)
    assert.deepEqual(await pushRepo({ ...operation, ...committed }), { head: committed.head })
    assert.deepEqual(await pushRepo({ ...operation, ...committed }), { head: committed.head })
    assert.equal(git(join(root, 'remote.git'), 'rev-parse', 'refs/heads/feature/test'), committed.head)

    // A pessoa edita depois do push: uma linha nova e um arquivo de volta ao original.
    await writeFile(join(checkout, 'index.js'), 'export const initial = 1\n')
    await writeFile(join(checkout, 'index.test.js'), 'export const check = false\n')
    assert.equal(await worktreeEdited(ctx, { ...snapshot, ...committed, committed }), true)
    assert.equal(await branchHead(ctx), committed.head)
    await assert.rejects(branchHead({ ...ctx, initialHead: 'f'.repeat(40) }), /changed/)
    const next = { ...ctx, initialHead: committed.head, revision: await captureRevision(checkout) }
    const again = await inspectRepo(next)
    assert.deepEqual(again.files.map(f => f.path), ['index.js', 'index.test.js'])
    assert.match(again.files[0].diff, /-export const initial = 2\n\+export const initial = 1/)
    assert.deepEqual(again.pending, ['index.js', 'index.test.js'])
    const fix = await commitRepo({ ...next, snapshot: again, tree: again.tree }, again.groups)
    assert.equal(git(checkout, 'merge-base', '--is-ancestor', committed.head, fix.head), '')
    assert.deepEqual(await pushRepo({ ...next, snapshot: again, tree: again.tree, ...fix }), { head: fix.head })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('open PR reconciles a lost response and never creates a duplicate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'legion-gh-'))
  const previousPath = process.env.PATH
  try {
    const fixtureHead = 'a'.repeat(40)
    const url = 'https://github.com/acme/repo/pull/42'
    const ghFixture = `#!/usr/bin/env node
const fs=require('node:fs');
const args=process.argv.slice(2);
const file='receipt.json';
if(args[0]==='api') {
  process.stdout.write(fs.existsSync(file)?fs.readFileSync(file):'[]');
} else if(fs.existsSync('fail')) {
  fs.unlinkSync('fail');
  fs.appendFileSync('calls','failed'+String.fromCharCode(10));
  process.exit(1);
} else {
  const arg=(key)=>args.find(x=>x.startsWith(key+'=')).slice(key.length+1);
  const headRef=arg('--head'), baseRef=arg('--base'), full_name='acme/repo';
  const row={head:{sha:'${fixtureHead}',ref:headRef,repo:{full_name}},base:{ref:baseRef,repo:{full_name}},
    title:arg('--title'),body:fs.readFileSync(arg('--body-file'),'utf8'),draft:args.includes('--draft'),html_url:'${url}',number:42};
  fs.writeFileSync(file,JSON.stringify([row]));
  fs.appendFileSync('calls','create'+String.fromCharCode(10));
  process.exit(1);
}
`
    await writeFile(join(dir, 'gh'), ghFixture, { mode: 0o700 })
    process.env.PATH = dir + ':' + previousPath
    const ctx = { workspace: dir, branch: 'feature/test', base: 'main', head: fixtureHead }
    const pr = { title: 'Corrigir teste', body: '## Resumo\nRecebi o resultado.\n', draft: true }
    const remote = { push: 'https://github.com/acme/repo.git' }
    // A create that fails before GitHub records anything can be retried.
    await writeFile(join(dir, 'fail'), '')
    await assert.rejects(openGitHubPR(ctx, pr, remote, async () => {}), /publication-pr-failed/)
    const first = await openGitHubPR(ctx, pr, remote, async () => {})
    assert.deepEqual(first, { head: fixtureHead, url, number: 42 })
    assert.deepEqual(await openGitHubPR(ctx, pr, remote, async () => assert.fail('unexpected replay')), first)
    assert.equal(await readFile(join(dir, 'calls'), 'utf8'), 'failed\ncreate\n')
    await assert.rejects(openGitHubPR(ctx, { ...pr, body: 'Outro texto' }, remote, async () => assert.fail()), /publication-conflict/)
    // Usuário na URL e porta do SSH apontam para o mesmo repositório. Outro provedor continua de fora.
    for (const push of ['https://pessoa@github.com/acme/repo.git', 'ssh://git@github.com:22/acme/repo.git', 'git@github.com:acme/repo.git'])
      assert.deepEqual(await openGitHubPR(ctx, pr, { push }, async () => assert.fail('unexpected replay')), first, push)
    for (const push of ['https://gitlab.com/acme/repo.git', 'https://github.com/acme/repo/extra.git', 'https://github.com/acme'])
      await assert.rejects(openGitHubPR(ctx, pr, { push }, async () => assert.fail()), /provider/, push)
  } finally {
    process.env.PATH = previousPath
    await rm(dir, { recursive: true, force: true })
  }
})

async function gitFixture(fn) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-git-preparation-')))
  const workspace = join(root, 'checkout')
  try {
    git(root, 'init', '-q', '--bare', 'remote.git')
    git(root, 'init', '-q', '-b', 'main', 'checkout')
    git(workspace, 'config', 'user.name', 'Fixture')
    git(workspace, 'config', 'user.email', 'fixture@example.test')
    git(workspace, 'config', 'commit.gpgsign', 'false')
    await writeFile(join(workspace, 'shared.js'), 'export const a = 0\nexport const b = 0\n')
    git(workspace, 'add', '.')
    git(workspace, 'commit', '-qm', 'Initial')
    git(workspace, 'remote', 'add', 'origin', join(root, 'remote.git'))
    git(workspace, 'push', '-q', 'origin', 'main')
    const baseSha = git(workspace, 'rev-parse', 'HEAD')
    git(workspace, 'switch', '-qc', 'feature/results')
    const context = async extra => ({ workspace, repo: 'fixture', branch: 'feature/results', base: 'main', baseSha,
      initialHead: baseSha, title: 'Entregar resultados', revision: await captureRevision(workspace), ...extra })
    await fn({ root, workspace, baseSha, context })
  } finally { await rm(root, { recursive: true, force: true }) }
}

test('two functional results preserve shared-file intermediate trees and group receipts on replay', async () => gitFixture(async ({ workspace, baseSha, context }) => {
  await writeFile(join(workspace, 'shared.js'), 'export const a = 1\nexport const b = 0\n')
  git(workspace, 'add', '.')
  const firstTree = git(workspace, 'write-tree')
  await writeFile(join(workspace, 'shared.js'), 'export const a = 1\nexport const b = 1\n')
  git(workspace, 'add', '.')
  const finalTree = git(workspace, 'write-tree')
  git(workspace, 'reset', '-q', 'HEAD')
  const commitGroups = [
    { id: 'a', message: 'Entregar A', paths: ['shared.js'], tree: firstTree, criteria: ['AC-A'], tests: ['test A passed'], proposal: 'Resultado A' },
    { id: 'b', message: 'Entregar B', paths: ['shared.js'], tree: finalTree, criteria: ['AC-B'], tests: ['test B passed'], proposal: 'Resultado B' },
  ]
  const ctx = await context({ commitGroups })
  const snapshot = await inspectRepo(ctx)
  const operation = { ...ctx, snapshot, tree: snapshot.tree }
  assert.equal(snapshot.commitPlan.length, 2)
  await assert.rejects(planCommits(operation, [{ message: 'Outro arquivo', paths: ['stranger.js'] }]), /changed/)
  await assert.rejects(commitRepo({ ...operation, approvedCommitPlan: snapshot.commitPlan }, snapshot.groups.map((group, i) => i ? group : { ...group, message: 'Mudou mensagem' })), /changed/)
  await assert.rejects(planCommits(operation, commitGroups.map(({ tree, ...group }) => group)), /context/)
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), baseSha)
  const receipt = await commitRepo(operation, snapshot.groups)
  assert.equal(receipt.receipts.length, 2)
  assert.equal(receipt.receipts[0].tree, firstTree)
  assert.equal(receipt.receipts[1].tree, finalTree)
  assert.deepEqual(receipt.receipts[0].parents, [baseSha])
  assert.deepEqual(receipt.receipts[1].parents, [receipt.receipts[0].sha])
  assert.deepEqual(receipt.receipts.map(row => row.criteria), [['AC-A'], ['AC-B']])
  assert.ok(receipt.receipts.every(row => row.validationScope === 'final-tree'))
  assert.deepEqual(await commitRepo(operation, snapshot.groups), receipt)
  assert.equal(git(workspace, 'rev-list', '--count', 'main..HEAD'), '2')
}))

test('merge preserves divergent base and ordered parents, with linear policy rejection', async () => gitFixture(async ({ workspace, context }) => {
  await writeFile(join(workspace, 'feature.js'), 'export const feature = true\n')
  git(workspace, 'add', '.')
  git(workspace, 'commit', '-qm', 'Feature')
  const featureHead = git(workspace, 'rev-parse', 'HEAD')
  git(workspace, 'switch', '-q', 'main')
  await writeFile(join(workspace, 'base.js'), 'export const base = true\n')
  git(workspace, 'add', '.')
  git(workspace, 'commit', '-qm', 'Base progressed')
  const baseSha = git(workspace, 'rev-parse', 'HEAD')
  git(workspace, 'push', '-q', 'origin', 'main')
  git(workspace, 'switch', '-q', 'feature/results')
  await writeFile(join(workspace, 'base.js'), 'export const base = true\n')
  const ctx = await context({ baseSha, initialHead: featureHead, mergeParents: [featureHead, baseSha],
    pullRequest: { number: 42, url: 'https://github.com/acme/fixture/pull/42', head: featureHead, base: baseSha, headRef: 'feature/results', baseRef: 'main' } })
  await assert.rejects(inspectRepo({ ...ctx, historyPolicy: { mode: 'linear' } }), /publication-history-policy/)
  await writeFile(join(workspace, '.git', 'MERGE_HEAD'), baseSha + '\n')
  await assert.rejects(inspectRepo(ctx), /publication-merge-state/)
  await rm(join(workspace, '.git', 'MERGE_HEAD'))
  assert.equal(await branchHead(ctx),featureHead)
  const snapshot = await inspectRepo(ctx)
  const operation = { ...ctx, snapshot, tree: snapshot.tree }
  await assert.rejects(commitRepo(operation, [{ message: 'Arquivo 1', paths: ['base.js'] }, { message: 'Arquivo 2', paths: [] }]), /publication-history-policy/)
  const receipt = await commitRepo(operation, snapshot.groups)
  assert.equal(git(workspace, 'show', '-s', '--format=%P', receipt.head), featureHead + ' ' + baseSha)
  assert.deepEqual(receipt.receipts[0].parents, [featureHead, baseSha])
  assert.deepEqual(await commitRepo(operation, snapshot.groups), receipt)
  assert.equal(await branchHead(ctx), receipt.head)
  await writeFile(join(workspace,'followup.js'),'export const fix = true\n')
  const next = await context({baseSha,initialHead:receipt.head,pullRequest:{...ctx.pullRequest,mode:'conflict'}})
  await assert.rejects(inspectRepo(next), /changed/)
  const updated = await inspectRepo({...next,confirmedLocalHead:receipt.head})
  assert.deepEqual(updated.commitPlan[0].parents,[receipt.head])
}))

test('custom hook path is refused without running modifiers and required signing fails before moving refs', async () => gitFixture(async ({ workspace, baseSha, context }) => {
  await writeFile(join(workspace, 'shared.js'), 'export const a = 1\nexport const b = 0\n')
  await mkdir(join(workspace, '.git', 'project-hooks'))
  const hook = join(workspace, '.git', 'project-hooks', 'commit-msg')
  await writeFile(hook, '#!/bin/sh\nprintf modified > modifier-ran\n', { mode: 0o700 })
  git(workspace, 'config', 'core.hooksPath', '.git/project-hooks')
  const ctx = await context()
  const snapshot = await inspectRepo(ctx)
  assert.equal(snapshot.hooks.status, 'blocked')
  await assert.rejects(commitRepo({ ...ctx, snapshot, tree: snapshot.tree }, snapshot.groups), /publication-commit-hooks/)
  await assert.rejects(readFile(join(workspace, 'modifier-ran')), { code: 'ENOENT' })
  await rm(hook)
  git(workspace, 'config', 'gpg.program', '/nonexistent/legion-fixture-gpg')
  git(workspace, 'config', 'user.signingkey', 'fixture')
  const signedCtx = { ...ctx, historyPolicy: { requireSignature: true } }
  const signed = await inspectRepo(signedCtx)
  assert.equal(signed.policy.requireSignature, true)
  await assert.rejects(commitRepo({ ...signedCtx, snapshot: signed, tree: signed.tree }, signed.groups), /commit-tree|gpg/)
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), baseSha)
  assert.notEqual(git(workspace, 'status', '--porcelain'), '')
}))
