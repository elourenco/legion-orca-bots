import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { listDeliveryBranches, prepareDeliveryBranches } from '../plugin/branches.mjs'
import { environmentDoctor } from '../plugin/runtime.mjs'

const exec = promisify(execFile)
const orca = process.argv[2] || 'orca'
const root = await mkdtemp('/private/tmp/legion-branches-orca-')
const [home, profile, scratch, repository] = ['home', 'profile', 'tmp', 'repo'].map(name => join(root, name))
const env = {
  HOME: home, TMPDIR: scratch, SHELL: '/bin/sh', LANG: 'C',
  PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
  GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  ORCA_USER_DATA_PATH: profile, ORCA_SERVE_RUNTIME: 'orcad',
  ORCA_DISABLE_BUN_AOT_RUNTIME: '1', ORCA_INSTANCE_ID: root.split('/').at(-1),
}
let runtime
let stopped
let runtimeId
const listener = createServer()
async function call(args) {
  const { stdout } = await exec(orca, [...args, '--environment', 'local', '--json'], {
    cwd: repository, env, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024,
  })
  const data = JSON.parse(stdout)
  assert.equal(data._meta?.runtimeId, runtimeId)
  assert.equal(data.ok, true)
  return data.result
}

try {
  await Promise.all([home, profile, scratch].map(path => mkdir(path, { mode: 0o700 })))
  await exec('git', ['clone', '--quiet', '--local', '--no-hardlinks', '--no-checkout', process.cwd(), repository], { env })
  await exec('git', ['remote', 'remove', 'origin'], { env, cwd: repository })
  await exec('git', ['switch', '-c', 'main'], { env, cwd: repository })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  runtime = spawn(orca, ['serve', '--port', String(port), '--bind', '127.0.0.1', '--no-pairing',
    '--refuse-public', '--project-root', repository, '--json'], { env, cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  stopped = once(runtime, 'exit')
  let output = ''
  runtime.stdout.on('data', chunk => { output = (output + chunk).slice(-8192) })
  let ready
  for (let attempt = 0; !ready && attempt < 100 && runtime.exitCode == null; attempt++) {
    await delay(150)
    ready = output.split('\n').flatMap(line => {
      try { return [JSON.parse(line)] } catch { return [] }
    }).find(row => row.type === 'orca_server_ready')
  }
  assert.ok(ready, 'Runtime isolado não iniciou')
  const descriptor = JSON.parse(await readFile(join(profile, 'orca-runtime.json'), 'utf8'))
  runtimeId = ready.runtimeId
  assert.equal(runtimeId, descriptor.runtimeId)
  assert.equal(ready.health.pid, descriptor.pid)
  assert.equal(ready.boundEndpoint, 'ws://127.0.0.1:' + port)
  assert.equal(ready.pairing.available, false)
  assert.ok(descriptor.transports.some(item => item.kind === 'unix' && item.endpoint.startsWith(profile + '/')))
  assert.deepEqual((await call(['repo', 'list'])).repos, [])
  assert.equal((await call(['repo', 'add', '--path', repository])).repo.path, repository)
  assert.deepEqual((await call(['repo', 'list'])).repos.map(item => item.path), [repository])

  const domain = { workspace: root, repos: ['repo'], settings: { write: true, strategy: 'isolated', prefix: 'feature/' } }
  const job = { request: { repos: ['repo'], title: 'Fixture nativa' }, id: 'abcdefgh', item: { number: 11 } }
  const [inventory] = await listDeliveryBranches(job, domain, { call })
  assert.equal(inventory.suggestedBase, 'refs/heads/main')
  const choice = { repo: 'repo', mode: 'new', base: inventory.suggestedBase, branch: inventory.suggestedBranch }
  const { repo: result } = await prepareDeliveryBranches(job, domain, [choice], { call })
  assert.equal(result.branch, 'feature/11-fixture-nativa')
  assert.equal(result.head, result.baseCommit)
  assert.ok(result.worktreeId)
  assert.ok(result.workspace.startsWith(root + '/'))
  const [updated] = await listDeliveryBranches(job, domain, { call })
  assert.deepEqual(updated.existing.map(row => row.branch), [result.branch])
  const reused = await prepareDeliveryBranches(job, domain, [{ ...choice, mode: 'existing' }], { call })
  assert.equal(reused.repo.worktreeId, result.worktreeId)

  // A base fixada no Orca para o repositório vale quando a entrega não pede outra.
  await exec('git', ['branch', 'develop'], { env, cwd: repository })
  assert.equal((await call(['repo', 'set-base-ref', '--repo', 'path:' + repository, '--ref', 'develop'])).repo.worktreeBaseRef, 'develop')
  const [configured] = await listDeliveryBranches(job, domain, { call })
  assert.equal(configured.suggestedBase, 'refs/heads/develop')
  assert.equal(configured.baseSource, 'orca')

  // Seguindo o Orca, o Legion não manda --branch: o nome vem do recibo, com o prefixo que o Orca tiver.
  const following = { ...domain, settings: { ...domain.settings, branchNaming: 'orca' } }
  const [named] = await listDeliveryBranches({ ...job, item: { number: 12 } }, following, { call })
  assert.equal(named.suggestedBranch, '12-fixture-nativa')
  const { repo: byOrca } = await prepareDeliveryBranches({ ...job, item: { number: 12 } }, following,
    [{ repo: 'repo', mode: 'new', base: named.suggestedBase, branch: named.suggestedBranch }], { call })
  assert.ok(byOrca.branch === '12-fixture-nativa' || byOrca.branch.endsWith('/12-fixture-nativa'), byOrca.branch)
  assert.equal(byOrca.requested, '12-fixture-nativa')
  assert.equal(byOrca.base, 'develop')

  // O setup do orca.yaml roda até o fim, pelo próprio Orca, antes de a worktree ser dada como pronta.
  await exec('git', ['checkout', '-q', 'main', '--', '.'], { env, cwd: repository }).catch(() => {})
  await writeFile(join(repository, 'orca.yaml'), 'scripts:\n  setup: |\n    sleep 1\n    echo "$ORCA_WORKTREE_PATH" > .legion-setup\n')
  await writeFile(join(repository, '.git', 'info', 'exclude'), '.legion-setup\n')
  await exec('git', ['add', 'orca.yaml'], { env, cwd: repository })
  await exec('git', ['-c', 'user.email=lab@example.test', '-c', 'user.name=Lab', 'commit', '-qm', 'setup'], { env, cwd: repository })
  const running = { ...domain, settings: { ...domain.settings, setup: 'run' } }
  const doctor = (path, options) => environmentDoctor(path, { ...options, env, command: orca })
  const { repo: installed } = await prepareDeliveryBranches({ ...job, item: { number: 13 } }, running,
    [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/13-setup' }], { call, doctor })
  assert.equal(installed.setup, 'orca')
  assert.equal((await readFile(join(installed.workspace, '.legion-setup'), 'utf8')).trim(), installed.workspace)
  // Um setup que falha para a preparação com o motivo, sem deixar a worktree dada como pronta.
  await writeFile(join(repository, 'orca.yaml'), 'scripts:\n  setup: |\n    echo sem-dependencias >&2\n    exit 3\n')
  await exec('git', ['-c', 'user.email=lab@example.test', '-c', 'user.name=Lab', 'commit', '-qam', 'setup quebrado'], { env, cwd: repository })
  const notes = []
  await assert.rejects(prepareDeliveryBranches({ ...job, item: { number: 14 } }, running,
    [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/14-setup' }],
    { call, doctor, report: async (repo, note) => { notes.push(note) } }), /projectSetup/)
  assert.equal(notes[0].setup, 'failed')
  assert.match(notes[0].detail, /code 3/)
  console.log(JSON.stringify({ isolated: true, branch: result.branch, worktreeId: result.worktreeId, orcaBranch: byOrca.branch, setup: installed.setup, failure: notes[0].detail }))
} finally {
  if (listener.listening) listener.close()
  if (runtime && runtime.exitCode == null && runtime.signalCode == null) {
    runtime.kill('SIGTERM')
    const exited = await Promise.race([stopped.then(() => true), delay(3000).then(() => false)])
    if (!exited) {
      runtime.kill('SIGKILL')
      await stopped
    }
  }
  await rm(root, { recursive: true, force: true })
}
