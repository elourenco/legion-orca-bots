import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, rm, writeFile, symlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  captureRevision,
  verifyRevision,
  verifyRepositories,
  applicationIntent,
  inspectApplication,
  reconcileEdits,
} from '../plugin/revisions.mjs'
import { createHash } from 'node:crypto'
import { materializeReview } from '../plugin/immutable.mjs'
import { readProjectText } from '../plugin/launch-workspace.mjs'

const execute = promisify(execFile)
const hash = text => createHash('sha256').update(text).digest('hex')
async function repository(t) {
  const temporary = await mkdtemp(join(tmpdir(), 'legion-revision-'))
  const folder = await realpath(temporary)
  t.after(() => rm(folder, { recursive: true, force: true }))
  const workspace = join(folder, 'repo')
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

test('publication recovery distinguishes unchanged, fully applied and partial hashes', async t => {
  const { workspace } = await repository(t)
  await writeFile(join(workspace, 'second.txt'), 'old')
  const edits = [
    { path: 'code.txt', beforeHash: hash('one\n'), content: 'updated' },
    { path: 'second.txt', beforeHash: hash('old'), content: 'new' },
  ]
  const intent = applicationIntent(workspace, edits, { write: true, paths: ['.'] }, 'approved-scope')
  assert.equal((await inspectApplication(intent)).state, 'unchanged')
  await writeFile(join(workspace, 'code.txt'), 'updated')
  assert.equal((await inspectApplication(intent)).state, 'partial')
  await writeFile(join(workspace, 'second.txt'), 'new')
  assert.equal((await inspectApplication(intent)).state, 'applied')
  await writeFile(join(workspace, 'second.txt'), 'foreign change')
  assert.equal((await inspectApplication(intent)).state, 'partial')
})

test('unknown publisher liveness cannot release the reservation even with matching hashes', async () => {
  const task = { id: 'attempt', applying: true, application: { workspace: '/unused', files: [] } }
  let job = {
    id: 'job',
    domainId: 'domain',
    version: 1,
    state: 'unknown',
    nodes: [{ id: 'step', state: 'unknown', attempts: [task] }],
    events: [],
  }
  const store = {
    job() {
      return structuredClone(job)
    },
    atomic(fn) {
      return fn()
    },
    put(value) {
      job = value
      job.version++
    },
  }
  const result = await reconcileEdits(
    store,
    'domain',
    'job',
    { stepId: 'step', version: 1 },
    { inspect: async () => ({ state: 'applied', files: [] }) }
  )
  assert.equal(result.recoverable, false)
  assert.equal(job.nodes[0].state, 'unknown')
  assert.equal(job.version, 1)
})

test('settled publication can resume only after all before or all after hashes match', async () => {
  for (const state of ['applied', 'unchanged', 'partial']) {
    const task = {
      id: 'attempt',
      state: 'unknown',
      applying: true,
      applyFinished: 123,
      application: {
        workspace: '/unused',
        scope: 'scope',
        files: [{ path: 'a.txt', beforeHash: null, afterHash: 'hash' }],
      },
    }
    let job = {
      id: 'job',
      domainId: 'domain',
      version: 1,
      state: 'unknown',
      runId: 'run',
      revision: '',
      waves: [['step']],
      decisions: [],
      nodes: [{ id: 'step', type: 'task', state: 'unknown', deps: [], attempts: [task] }],
      events: [],
    }
    const store = {
      job() {
        return structuredClone(job)
      },
      atomic(fn) {
        return fn()
      },
      put(value) {
        job = value
        job.version++
      },
    }
    const result = await reconcileEdits(
      store,
      'domain',
      'job',
      { stepId: 'step', version: 1 },
      { inspect: async () => ({ state, files: [] }) }
    )
    assert.equal(result.recoverable, state !== 'partial')
    assert.equal(job.nodes[0].state, state === 'partial' ? 'unknown' : 'running')
    assert.equal(Boolean(job.nodes[0].attempts[0].applied), state === 'applied')
  }
})
