import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, rm, rename, writeFile, symlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  captureRevision,
  freezeRepositories,
  verifyRevision,
  verifyRepositories,
} from '../plugin/revisions.mjs'
import { createHash } from 'node:crypto'
import { materializeReview } from '../plugin/immutable.mjs'
import { readProjectText } from '../plugin/launch-workspace.mjs'
import { selectedRepositoryTargets, targetDomainFields } from '../plugin/targets.mjs'

const execute = promisify(execFile)
const hash = text => createHash('sha256').update(text).digest('hex')
async function repository(t, name = 'repo') {
  const temporary = await mkdtemp(join(tmpdir(), 'legion-revision-'))
  const folder = await realpath(temporary)
  t.after(() => rm(folder, { recursive: true, force: true }))
  const workspace = join(folder, name)
  await mkdir(workspace)
  const git = (...args) =>
    execute('git', ['-C', workspace, ...args], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
  await git('init', '-q')
  await writeFile(join(workspace, 'code.txt'), 'one\n')
  await git('add', 'code.txt')
  await git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'fixture'
  )
  return { folder, workspace, git }
}

test('revision fences dirty and untracked content even when HEAD stays unchanged', async t => {
  const { workspace } = await repository(t)
  const first = await captureRevision(workspace)
  await verifyRevision(first)
  await writeFile(join(workspace, 'code.txt'), 'two\n')
  const dirty = await captureRevision(workspace)
  assert.equal(dirty.head, first.head)
  assert.notEqual(dirty.fingerprint, first.fingerprint)
  await assert.rejects(verifyRevision(first), /changed/)
  await writeFile(join(workspace, 'code.txt'), 'one\n')
  await verifyRevision(first)
  await writeFile(join(workspace, 'new.txt'), 'untracked')
  await assert.rejects(verifyRevision(first), /changed/)
})

test('same Git object store does not authorize a different checkout for a frozen review', async t => {
  const { workspace, folder, git } = await repository(t)
  const other = join(folder, 'other')
  await git('worktree', 'add', '--detach', other, 'HEAD')
  const expected = await captureRevision(workspace)
  await assert.rejects(verifyRevision(expected, other), /changed/)
  const second = await captureRevision(other)
  assert.equal(expected.common, second.common)
})

test('a frozen revision also identifies the original directory and Git worktree metadata', async t => {
  const { workspace, folder, git } = await repository(t)
  const worktree = join(folder, 'worktree')
  await git('worktree', 'add', '--detach', worktree, 'HEAD')
  const frozen = await captureRevision(worktree)
  const { gitDir, checkout, metadata, ...legacy } = frozen
  await verifyRevision(legacy)
  const moved = join(folder, 'original')
  await rename(worktree, moved)
  await assert.rejects(captureRevision(moved), /binding/)
  await git('worktree', 'prune', '--expire', 'now')
  await git('worktree', 'add', '--detach', worktree, 'HEAD')
  const replacement = await captureRevision(worktree)
  assert.equal(replacement.workspace, frozen.workspace)
  assert.equal(replacement.common, frozen.common)
  assert.equal(replacement.fingerprint, frozen.fingerprint)
  await assert.rejects(verifyRevision(frozen), /changed/)
})

test('freeze resolves each homonymous project against its own root and pins chosen worktrees', async t => {
  const [a, b] = await Promise.all([repository(t, 'api'), repository(t, 'api')])
  const checkout = join(a.folder, 'checkout com espaços')
  await a.git('worktree', 'add', '--detach', checkout, 'HEAD')
  const projects = [a, b].map(({ workspace: path }, index) => ({ hostId: 'local', id: 'p-' + index, name: 'api', path }))
  const targets = await selectedRepositoryTargets(projects)
  const domain = targetDomainFields(targets)
  const [aliasA, aliasB] = domain.repos
  assert.notEqual(aliasA, aliasB)
  const job = {
    request: { repos: domain.repos },
    repositoryBindings: targets,
    nodes: [{ access: 'write', attempts: [{ repo: aliasA, workspace: checkout, start: 1 }] }],
  }
  const options = { load: async () => projects }
  job.repositoryRevisions = await freezeRepositories(job, domain, undefined, options)
  assert.equal(job.repositoryRevisions[aliasA].workspace, checkout)
  assert.equal(job.repositoryRevisions[aliasB].workspace, b.workspace)
  await verifyRepositories(job, undefined, options)
  await writeFile(join(b.workspace, 'new.txt'), 'mudou apenas no segundo repositório')
  await assert.rejects(verifyRepositories(job, undefined, options), /changed/)
  const relocated = [projects[0], { ...projects[1], path: a.workspace }]
  await assert.rejects(freezeRepositories(job, domain, undefined, { load: async () => relocated }), /binding/)
})

test('reviewers only see the approved bytes, including dirty and untracked files, even after a later edit', async t => {
  const { workspace, folder } = await repository(t)
  await writeFile(join(workspace, 'new.txt'), 'draft')
  await writeFile(join(workspace, 'code.txt'), 'approved')
  const frozen = await captureRevision(workspace)
  const policy = { paths: ['code.txt'], write: false }
  const snapshot = await materializeReview(frozen, policy, join(folder, 'read'))
  await writeFile(join(workspace, 'code.txt'), 'different')
  assert.equal((await readProjectText(snapshot, ['.'], 'code.txt')).content, 'approved')
  await assert.rejects(readProjectText(snapshot, ['.'], 'new.txt'))
  await assert.rejects(materializeReview(frozen, policy, join(folder, 'other')), /changed/)
  await writeFile(join(workspace, 'code.txt'), 'approved')
  await verifyRevision(frozen)
})

test('every repository must still match before accepting a cross-repository review', async t => {
  const a = await repository(t),
    b = await repository(t)
  const job = {
    request: { repos: ['a', 'b'] },
    repositoryRevisions: { a: await captureRevision(a.workspace), b: await captureRevision(b.workspace) },
  }
  await verifyRepositories(job)
  await writeFile(join(b.workspace, 'code.txt'), 'changed elsewhere')
  await assert.rejects(verifyRepositories(job), /changed/)
})

test('untracked symlinks cannot widen the frozen content scope', async t => {
  const { workspace, folder } = await repository(t)
  await writeFile(join(folder, 'outside.txt'), 'outside')
  await symlink(join(folder, 'outside.txt'), join(workspace, 'linked.txt'))
  await assert.rejects(captureRevision(workspace), /changed/)
})
