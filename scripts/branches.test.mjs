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
  // O que o Orca responde sobre o repositório. repo: undefined simula uma versão que não sabe responder.
  const orca = { repo: { id: 'repo', path: root }, prefix: 'pessoa/' }
  const created = []
  const call = async args => {
    assert.equal(args[args.indexOf('--repo') + 1], 'path:' + root)
    if (args[0] === 'repo') {
      assert.equal(args[1], 'show')
      if (!orca.repo) throw new Error('unknown')
      return { repo: orca.repo }
    }
    assert.equal(args[0], 'worktree')
    if (args[1] === 'list') return { worktrees, truncated: false }
    launches++
    // O setup nunca roda dentro da criação: o Orca não avisaria quando ele termina.
    assert.equal(args[args.indexOf('--setup') + 1], 'skip')
    const name = args[args.indexOf('--name') + 1]
    // Sem --branch, quem dá o nome é o Orca, com o prefixo configurado nele.
    const branch = args.includes('--branch') ? args[args.indexOf('--branch') + 1] : orca.prefix + name
    const base = args[args.indexOf('--base-branch') + 1]
    const workspace = join(directory, 'checkout-' + launches)
    git(root, 'worktree', 'add', '-b', branch, workspace, base)
    const row = { path: workspace, hostId: 'local', id: 'repo::' + workspace, branch: 'refs/heads/' + branch }
    worktrees.push(row)
    created.push(args)
    return { worktree: row }
  }
  const domain = { workspace: directory, repos: ['repo'], settings: { write: true, strategy: 'isolated', prefix: 'feature/' } }
  const job = { request: { repos: ['repo'], title: 'Revisão de pagamento', base: 'main' }, id: 'abcdefgh', item: { number: 48 } }
  return { root, domain, job, call, worktrees, head, orca, created, launches: () => launches }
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

test('a base que a pessoa fixou no Orca vale quando o pedido não traz outra, e a diferença aparece na prévia', async t => {
  const { root, domain, job, call, orca } = await fixture(t)
  git(root, 'branch', 'develop')
  orca.repo.worktreeBaseRef = 'develop'
  const [fromOrca] = await listDeliveryBranches({ ...job, request: { ...job.request, base: '' } }, domain, { call })
  assert.equal(fromOrca.suggestedBase, 'refs/heads/develop')
  assert.equal(fromOrca.baseSource, 'orca')
  assert.deepEqual(fromOrca.divergences, [])
  // O pedido da entrega fala mais perto que a configuração do repositório, e o Legion mostra que divergem.
  const [asked] = await listDeliveryBranches(job, domain, { call })
  assert.equal(asked.suggestedBase, 'refs/heads/main')
  assert.equal(asked.baseSource, 'request')
  assert.deepEqual(asked.divergences, [{ kind: 'base', orca: 'develop', legion: 'main' }])
  // 'origin/main' é como o Orca grava uma base remota. Uma base que sumiu do repositório não é seguida.
  orca.repo.worktreeBaseRef = 'origin/main'
  assert.equal((await listDeliveryBranches({ ...job, request: { ...job.request, base: '' } }, domain, { call }))[0].suggestedBase, 'refs/remotes/origin/main')
  orca.repo.worktreeBaseRef = 'origin/apagada'
  const [gone] = await listDeliveryBranches({ ...job, request: { ...job.request, base: '' } }, domain, { call })
  assert.equal(gone.baseSource, 'convention')
  // Sem resposta do Orca, nada muda em relação ao que já era.
  orca.repo = undefined
  assert.equal((await listDeliveryBranches(job, domain, { call }))[0].baseSource, 'request')
})

test('seguindo o Orca, o Legion pede só o nome e grava a branch que o Orca criou', async t => {
  const { root, domain, job, call, created, launches } = await fixture(t)
  domain.settings.branchNaming = 'orca'
  const [choice] = await listDeliveryBranches(job, domain, { call })
  assert.equal(choice.suggestedBranch, '48-revisao-de-pagamento')
  assert.equal(choice.naming, 'orca')
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: choice.suggestedBranch }]
  const persisted = {}
  const result = await prepareDeliveryBranches(job, domain, choices, { call, persist: async (repo, item) => { persisted[repo] = item } })
  assert.equal(created[0].includes('--branch'), false)
  assert.equal(created[0][created[0].indexOf('--name') + 1], '48-revisao-de-pagamento')
  assert.equal(result.repo.branch, 'pessoa/48-revisao-de-pagamento')
  assert.equal(result.repo.requested, '48-revisao-de-pagamento')
  assert.equal(git(result.repo.workspace, 'symbolic-ref', '--short', 'HEAD'), 'pessoa/48-revisao-de-pagamento')
  // A retomada reencontra a branch pelo recibo, mesmo que a equipe tenha voltado ao prefixo próprio.
  domain.settings.branchNaming = 'legion'
  assert.deepEqual(await prepareDeliveryBranches({ ...job, branchBindings: persisted }, domain, choices, { call }), result)
  assert.equal(launches(), 1)
  // Uma criação sem confirmação que deixou a branch prefixada não é repetida às cegas.
  domain.settings.branchNaming = 'orca'
  const pending = { ...job, branchIntents: { repo: { baseRef: 'refs/heads/main', baseCommit: git(root, 'rev-parse', 'main'), branch: '48-revisao-de-pagamento' } } }
  await assert.rejects(prepareDeliveryBranches(pending, domain, choices, { call }), /unknown/)
  assert.equal(launches(), 1)
})

test('o setup do projeto roda até o fim antes da implementação, e a falha não cria outra worktree', async t => {
  const { domain, job, call, orca, launches } = await fixture(t)
  domain.settings.setup = 'run'
  const choices = [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch: 'feature/setup' }]
  const persisted = [], notes = []
  const options = { call, persist: async (repo, item) => { persisted.push(item) }, report: async (repo, note) => { notes.push(note) } }
  const failing = async () => [{ id: 'setup.run', status: 'fail', message: 'Setup script exited with code 3.', remediation: 'quebrou' }]
  await assert.rejects(prepareDeliveryBranches(job, domain, choices, { ...options, doctor: failing }), /projectSetup/)
  assert.deepEqual(notes, [{ setup: 'failed', detail: 'Setup script exited with code 3. quebrou' }])
  assert.equal(persisted.length, 1)
  assert.equal(persisted[0].setup, 'pending')
  // A nova tentativa parte do recibo: mesma worktree, setup de novo, sem criar outra.
  const asked = []
  const passing = async (workspace, { setup }) => { asked.push([workspace, setup]); return [{ id: 'setup.run', status: 'pass' }] }
  const result = await prepareDeliveryBranches({ ...job, branchBindings: { repo: persisted[0] } }, domain, choices, { ...options, doctor: passing })
  assert.equal(result.repo.setup, 'orca')
  assert.deepEqual(asked, [[persisted[0].workspace, true]])
  assert.equal(persisted.at(-1).setup, 'orca')
  assert.equal(launches(), 1)
  // Pronta, a worktree não roda o setup outra vez.
  await prepareDeliveryBranches({ ...job, branchBindings: { repo: persisted.at(-1) } }, domain, choices, { ...options, doctor: async () => assert.fail('setup repetido') })
  // Sem script no orca.yaml, vale o script local do repositório, com as variáveis que o Orca entrega.
  orca.repo.hookSettings = { setupRunPolicy: 'run-by-default', scripts: { setup: 'test "$ORCA_WORKTREE_PATH" = "$PWD" && test -d "$ORCA_ROOT_PATH/.git"' } }
  const local = await prepareDeliveryBranches(job, domain, [{ ...choices[0], branch: 'feature/local' }], {
    call, doctor: async () => [{ id: 'setup.script', status: 'pass' }],
  })
  assert.equal(local.repo.setup, 'local')
  orca.repo.hookSettings.scripts.setup = 'echo sem dependencias >&2; exit 7'
  notes.length = 0
  await assert.rejects(prepareDeliveryBranches(job, domain, [{ ...choices[0], branch: 'feature/quebra' }], {
    ...options, doctor: async () => [{ id: 'setup.script', status: 'pass' }],
  }), /projectSetup/)
  assert.match(notes[0].detail, /código 7 sem dependencias/)
  // Setup que deixa arquivo versionável na worktree para a preparação e diz qual.
  orca.repo.hookSettings.scripts.setup = 'echo x > sobra.txt'
  notes.length = 0
  await assert.rejects(prepareDeliveryBranches(job, domain, [{ ...choices[0], branch: 'feature/sobra' }], {
    ...options, doctor: async () => [{ id: 'setup.script', status: 'pass' }],
  }), /setupChanged/)
  assert.deepEqual(notes, [{ setup: 'changed', detail: 'sobra.txt' }])
  await assert.rejects(prepareDeliveryBranches({ ...job, branchBindings: { repo: persisted.at(-1) } }, domain,
    [{ ...choices[0], branch: 'feature/sobra' }], options), /setupChanged/)
})

test('herdar o setup segue a política do repositório no Orca e para quando ela não pôde ser lida', async t => {
  const { domain, job, call, orca, launches } = await fixture(t)
  domain.settings.setup = 'inherit'
  const choice = branch => [{ repo: 'repo', mode: 'new', base: 'refs/heads/main', branch }]
  const never = async () => assert.fail('o setup não devia rodar')
  // O repositório não roda setup por padrão: a worktree nasce como antes, sem campo novo no recibo.
  orca.repo.hookSettings = { setupRunPolicy: 'ask', scripts: { setup: 'exit 1' } }
  assert.equal((await listDeliveryBranches(job, domain, { call }))[0].setupRuns, false)
  assert.equal((await prepareDeliveryBranches(job, domain, choice('feature/a'), { call, doctor: never })).repo.setup, undefined)
  orca.repo.hookSettings.setupRunPolicy = 'run-by-default'
  assert.equal((await listDeliveryBranches(job, domain, { call }))[0].setupRuns, true)
  const ran = await prepareDeliveryBranches(job, domain, choice('feature/b'), { call, doctor: async () => [{ id: 'setup.run', status: 'pass' }] })
  assert.equal(ran.repo.setup, 'orca')
  // Uma branch que já existia fica como a pessoa deixou.
  const reused = await prepareDeliveryBranches(job, domain, [{ repo: 'repo', mode: 'existing', base: 'refs/heads/main', branch: 'feature/a' }], { call, doctor: never })
  assert.equal(reused.repo.setup, undefined)
  // Sem a política, herdar seria adivinhar. Nada é criado.
  orca.repo = undefined
  const before = launches(), notes = []
  assert.equal((await listDeliveryBranches(job, domain, { call }))[0].setupRuns, null)
  await assert.rejects(prepareDeliveryBranches(job, domain, choice('feature/c'), { call, doctor: never, report: async (repo, note) => { notes.push(note) } }), /projectSetup/)
  assert.deepEqual(notes, [{ setup: 'unread' }])
  assert.equal(launches(), before)
  // A equipe que pula o setup enquanto o Orca o roda por padrão vê a diferença, sem ser bloqueada.
  domain.settings.setup = 'skip'
  orca.repo = { hookSettings: { setupRunPolicy: 'run-by-default', scripts: { setup: 'yarn install' } } }
  assert.deepEqual((await listDeliveryBranches(job, domain, { call }))[0].divergences, [{ kind: 'setup' }])
})

test('PR externo divergente usa a ponta da origem e mantém o destino para a publicação',async t=>{
  const {root,job,domain,call,head,created}=await fixture(t)
  git(root,'remote','add','origin','https://github.com/acme/api.git')
  const commit=msg=>git(root,'-c','user.email=lab@example.test','-c','user.name=Lab','commit-tree','HEAD^{tree}','-p',head,'-m',msg)
  const from=commit('from'), to=commit('to')
  git(root,'update-ref','refs/remotes/origin/feature',from)
  git(root,'update-ref','refs/remotes/origin/main',to)
  const url='https://github.com/acme/api/pull/42'
  job.request.pull={url,number:42,repo:'repo',mode:'conflict',head:from,base:to,headRef:'feature',baseRef:'main',ancestor:head}
  const readPull=async()=>({...job.request.pull,state:'open',permission:'WRITE',reading:{complete:true,stable:true},
    identity:{instance:'github.com',number:42,repository:'acme/api'},sourceRepository:'acme/api'})
  const [preview]=await listDeliveryBranches(job,domain,{call})
  assert.equal(preview.pullMode,'new')
  const choice={repo:'repo',base:preview.suggestedBase,branch:'feature',mode:'new'}
  await assert.rejects(prepareDeliveryBranches(job,domain,[choice],{call,readPull:async()=>({...await readPull(),head:to})}),/changed/)
  const bindings=await prepareDeliveryBranches(job,domain,[choice],{call,readPull})
  assert.equal(bindings.repo.head,from)
  assert.equal(bindings.repo.baseCommit,to)
  assert.equal(git(root,'rev-parse','HEAD'),head)
  assert.equal(created.length,1)
  await assert.rejects(prepareDeliveryBranches(job,domain,[choice],{call,readPull}),/changed/)
})
