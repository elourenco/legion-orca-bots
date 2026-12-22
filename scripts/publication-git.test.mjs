import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { captureRevision } from '../plugin/revisions.mjs'
import { openGitHubPR } from '../plugin/publication-pr.mjs'
import { branchHead, commitRepo, inspectRepo, pushRepo, worktreeEdited } from '../plugin/publication-git.mjs'

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

test('freeze includes new files, commits split groups, and push reconciles exact remote SHA', async () => {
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
    assert.deepEqual(snapshot.groups.map(group => group.message), ['Corrigir a retentativa', 'Corrigir a retentativa (tests)'])
    assert.equal(snapshot.pr.template, '.github/PULL_REQUEST_TEMPLATE.md')
    assert.match(snapshot.pr.body, /Corrige a retentativa./)
    assert.match(snapshot.pr.body, /- \[ \] CI/)

    const operation = { ...ctx, snapshot, tree: snapshot.tree }
    await assert.rejects(commitRepo(operation, snapshot.groups.slice(0, 1)), /changed/)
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
    assert.equal(git(checkout, 'rev-list', '--count', 'main..HEAD'), '2')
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
  } finally {
    process.env.PATH = previousPath
    await rm(dir, { recursive: true, force: true })
  }
})
