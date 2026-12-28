import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { promisify } from 'node:util'
import { newDomain, templates, updateDomain, validateDomain } from '../plugin/domains.mjs'
import { domainForExport } from '../plugin/settings.mjs'
import { digest, Store } from '../plugin/store.mjs'
import {
  repairedRepositoryTargets,
  repositoryIdentity,
  repositoryTargets,
  selectedRepositoryTargets,
  verifiedRepositoryTarget,
  verifyTargetInventory,
} from '../plugin/targets.mjs'
import { includesRepository } from '../plugin/workspace.mjs'

const run = promisify(execFile)

async function repo(root) {
  await mkdir(root, { recursive: true })
  const git = (...args) => run('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Legion Fixture', '-c', 'user.email=legion@example.com',
    '-c', 'commit.gpgsign=false', '-C', root, ...args,
  ])
  await git('init', '-q', '--initial-branch=main')
  await git('commit', '-q', '--allow-empty', '-m', 'Fixture')
  return git
}

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'legion-targets-test-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const projects = [
    { id: 'project-north', path: join(dir, 'Pasta Norte', 'api'), hostId: 'local', name: 'api' },
    { id: 'project-south', path: join(dir, 'Sul', 'api'), hostId: 'local', name: 'api' },
  ]
  const commands = await Promise.all(projects.map(p => repo(p.path)))
  return { dir, projects, commands }
}

test('alvos de projetos homônimos têm aliases distintos, chave estável e principal explícito', async t => {
  const { projects } = await fixture(t)
  const targets = await selectedRepositoryTargets(projects, { primaryProjectId: projects[1].id })
  assert.deepEqual(targets.map(row => row.root), [projects[1].path, projects[0].path])
  assert.deepEqual(targets.map(row => row.primary), [true, false])
  assert.equal(new Set(targets.map(row => row.alias)).size, 2)
  assert(targets.every(row => /^api-[a-f0-9]{12}$/.test(row.alias)))
  const renamed = await selectedRepositoryTargets([...projects].reverse().map(project => ({
    ...project, name: 'Projeto renomeado', alias: targets.find(row => row.projectId === project.id).alias,
  })))
  assert.deepEqual(renamed.map(row => row.key), targets.map(row => row.key))
  assert.deepEqual(renamed.map(row => row.alias), targets.map(row => row.alias))
  assert.equal((await verifyTargetInventory([targets[1]], projects))[0].root, projects[0].path)
  await assert.rejects(() => selectedRepositoryTargets([{ ...projects[0], hostId: 'paired' }]), /target/)
  await assert.rejects(() => selectedRepositoryTargets([projects[0], { ...projects[0], id: 'duplicate-path' }]), /target/)
  await assert.rejects(() => verifyTargetInventory(targets, [...projects, projects[0]]), /binding/)
  await assert.rejects(() => verifyTargetInventory(targets, [{ ...projects[0], path: projects[1].path }, projects[1]]), /binding/)
})

test('Git distingue subpasta, symlink de entrada, worktree vinculada e diretório substituído', async t => {
  const { dir, projects, commands } = await fixture(t)
  const root = projects[0].path
  const linked = join(dir, 'worktree Norte')
  const symlinkPath = join(dir, 'atalho Norte')
  await commands[0]('worktree', 'add', '--detach', linked, 'HEAD')
  await symlink(root, symlinkPath, 'dir')
  const [target] = await selectedRepositoryTargets([{ ...projects[0], path: symlinkPath }])
  assert.equal(target.root, root)
  const checkout = await repositoryIdentity(linked)
  assert.equal(checkout.commonDir, target.commonDir)
  assert.notEqual(checkout.gitDir, checkout.commonDir)
  const subdir = join(root, 'src')
  await mkdir(subdir)
  await assert.rejects(() => repositoryIdentity(subdir), /binding/)
  await assert.rejects(() => verifyTargetInventory([target], [{ ...projects[0], path: linked }]), /binding/)
  const moved = join(dir, 'movido Norte')
  await rename(root, moved)
  await symlink(moved, root, 'dir')
  await assert.rejects(() => verifiedRepositoryTarget(target), /binding/)
  const [repaired] = await repairedRepositoryTargets([target], [{ ...projects[0], path: moved }])
  assert.equal(repaired.root, moved)
  assert.equal(repaired.commonDir, join(moved, '.git'))
  assert.equal(repaired.key, target.key)
  assert.equal(repaired.alias, target.alias)
  assert.equal(repaired.primary, true)
})

test('identidade Git não usa checkout injetado no ambiente e respeita cancelamento', async t => {
  const { projects } = await fixture(t)
  const before = process.env.GIT_DIR
  try {
    process.env.GIT_DIR = join(projects[1].path, '.git')
    assert.equal((await repositoryIdentity(projects[0].path)).commonDir, join(projects[0].path, '.git'))
  } finally {
    if (before === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = before
  }
  await assert.rejects(() => repositoryIdentity(projects[0].path, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('equipes legadas preservam esquema e revisões; a primeira seleção ativa a barreira em transação', async t => {
  const { dir, projects } = await fixture(t)
  const folder = join(dir, 'state')
  const store = new Store(folder)
  const present = new Store(folder)
  const old = new DatabaseSync(join(folder, 'state.sqlite'))
  t.after(() => { old.close(); present.close(); store.close() })
  const legacyInput = { name: 'Atlas', workspace: dirname(projects[0].path), repos: ['api'] }
  const saved = store.saveDomain(await newDomain(legacyInput), randomUUID())
  const original = digest(saved)
  assert.equal(repositoryTargets(saved)[0].root, projects[0].path)
  assert.equal((await verifiedRepositoryTarget(repositoryTargets(saved)[0])).root, projects[0].path)
  assert.equal(includesRepository(saved, projects[0].path), true)
  const legacyWrite = old.prepare('INSERT INTO flags (key,value) VALUES (?,?)')
  legacyWrite.run('legacy-visible', 'true')
  const targets = await selectedRepositoryTargets(projects)
  const next = updateDomain(saved, { targets, projectGroupId: 'orca-group-id',
    settings: { ...saved.settings, parallel: 10 } })
  assert.equal(next.workspace, projects[0].path)
  assert.equal(next.repos[0], targets[0].alias)
  assert.deepEqual(next.profiles, saved.profiles)
  assert.equal(includesRepository(next, projects[1].path), true)
  assert.throws(() => updateDomain(next, { repos: ['api'] }), /target/)
  assert.throws(() => validateDomain({ ...next, workspace: projects[1].path }), /target/)
  assert.throws(() => updateDomain(next, { targets: null }), /target/)
  assert.equal(updateDomain(next, { projectGroupId: null }).projectGroupId, undefined)
  store.db.exec("CREATE TRIGGER fixture_abort BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT,'fixture'); END")
  assert.throws(() => store.saveDomain(next, randomUUID()), /fixture/)
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 1)
  assert.equal(present.domain(saved.id).revision, 1)
  legacyWrite.run('legacy-after-failure', 'true')
  store.db.exec('DROP TRIGGER fixture_abort')
  const requestId = randomUUID()
  const updated = store.saveDomain(next, requestId)
  assert.equal(updated.settings.parallel, 10)
  assert.deepEqual(store.saveDomain(next, requestId), updated)
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 2)
  assert.throws(() => legacyWrite.run('legacy-blocked', 'true'), /legion_targets_v2/)
  assert.throws(() => old.prepare('UPDATE domains SET name=? WHERE id=?').run('Escapou', saved.id), /legion_targets_v2/)
  const rawVersion = old.prepare('SELECT body,hash FROM versions WHERE domain=? AND revision=?')
  const readable = rawVersion.get(saved.id, 1)
  const fenced = rawVersion.get(saved.id, 2)
  assert.equal(digest(JSON.parse(readable.body)), readable.hash)
  assert.notEqual(digest(JSON.parse(fenced.body)), fenced.hash)
  assert.equal(digest(updated), fenced.hash)
  assert.equal(present.domain(saved.id).revision, 2)
  assert.equal(digest(present.domain(saved.id, 1)), original)
  const restored = present.saveDomain({ ...saved, revision: updated.revision }, randomUUID())
  assert.equal(restored.revision, 3)
  assert.equal(restored.settings.parallel, 3)
  assert.equal(restored.targets, undefined)
  assert.deepEqual(present.domain(saved.id, 2), updated)
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 2)
  assert.equal(present.integrity(), true)
  const reopened = new Store(folder)
  t.after(() => reopened.close())
  assert.deepEqual(reopened.domain(saved.id, 2), updated)
  assert.deepEqual(reopened.domain(saved.id), restored)
})

test('a ativação espera reservas e efeitos incertos mesmo quando a fila parece encerrada', async t => {
  const { dir, projects } = await fixture(t)
  const folder = join(dir, 'state')
  const application = new Store(folder)
  const coordinator = new Store(folder)
  t.after(() => { coordinator.close(); application.close() })
  const saved = application.saveDomain(await newDomain({
    name: 'Legado', workspace: dirname(projects[0].path), repos: ['api'],
  }), randomUUID())
  const targets = await selectedRepositoryTargets(projects)
  const selected = await newDomain({ name: 'Seleção', targets })
  const job = {
    id: randomUUID(), domainId: saved.id, domainRevision: saved.revision, state: 'cancelled', version: 1,
    nodes: [], messages: [], limit: 1,
  }
  const attemptId = randomUUID()
  const request = randomUUID()
  const assertPending = () => {
    assert.throws(() => application.saveDomain(selected, request), /migrationBusy/)
    assert.equal(application.db.prepare('PRAGMA user_version').get().user_version, 1)
    assert.equal(application.list().length, 1)
  }
  coordinator.atomic(() => {
    coordinator.put(job)
    assert.equal(coordinator.reserve(job, attemptId, [], 1), true)
  })
  assertPending()
  coordinator.release(attemptId)
  job.start = { id: randomUUID(), at: Date.now() }
  coordinator.put(job)
  assertPending()
  job.runId = 'reconciled-run'
  job.nodes = [{ state: 'cancelled', attempts: [{ id: attemptId, state: 'failed' }] }]
  coordinator.put(job)
  assertPending()
  job.nodes[0].attempts[0].end = Date.now()
  job.nodes[0].attempts[0].applying = true
  coordinator.put(job)
  assertPending()
  job.nodes[0].attempts[0].applying = false
  coordinator.put(job)
  // Enquanto a troca esperava, nenhuma cópia foi gravada. A que fica é o estado de antes, ainda no formato antigo.
  assert.equal(application.flag('backup:schema-2', null), null)
  assert.equal(application.saveDomain(selected, request).revision, 1)
  const backup = application.flag('backup:schema-2', null)
  assert.equal(backup.from, 1)
  assert.equal(dirname(backup.path), join(await realpath(folder), 'backups'))
  const copy = new DatabaseSync(backup.path, { readOnly: true })
  t.after(() => copy.close())
  assert.equal(copy.prepare('PRAGMA user_version').get().user_version, 1)
  assert.deepEqual(copy.prepare('SELECT name FROM domains').all().map(row => row.name), ['Legado'])
  assert.equal(application.db.prepare('PRAGMA user_version').get().user_version, 2)
  // Uma segunda gravação com alvos não copia de novo.
  const again = application.saveDomain({ ...application.domain(application.list().find(row => row.name === 'Seleção').id), settings: { ...selected.settings, timeout: 20 } }, randomUUID())
  assert.equal(again.revision, 2)
  assert.equal(application.flag('backup:schema-2', null).path, backup.path)
})

test('templates e exportação privada preservam contexto de equipes distribuídas', async t => {
  const { projects } = await fixture(t)
  const targets = await selectedRepositoryTargets(projects, { primaryProjectId: projects[1].id })
  const team = await newDomain({ name: 'Atlas', targets }, { agent: 'codex', id: 'local-bot', name: 'Legion' })
  const roles = await templates(team)
  assert(roles.every(role => targets.every(target => role.soul.includes(target.alias))))
  const snapshot = domainForExport({ ...team, updatedAt: 123, id: randomUUID(), revision: 2 })
  assert.deepEqual(snapshot.targets, targets)
  assert.deepEqual(snapshot.repos, team.repos)
  assert.equal(snapshot.workspace, projects[1].path)
  assert.equal(snapshot.botId, '')
  assert.equal(snapshot.botName, '')
  assert.equal(snapshot.revision, 0)
  assert.equal(snapshot.updatedAt, undefined)
  assert.deepEqual(validateDomain(JSON.parse(JSON.stringify(snapshot))), snapshot)
})
