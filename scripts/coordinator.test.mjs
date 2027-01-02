import { publicationCommand } from '../plugin/publication.mjs'
import { brief, inJob } from '../plugin/runtime.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { coordinate } from '../plugin/coordinator.mjs'
import { newDomain, updateDomain } from '../plugin/domains.mjs'
import { changeGraph, graphList, saveGraphState } from '../plugin/code-index.mjs'
import { answerSpec, createExecution, strategy, userAction } from '../plugin/executions.mjs'
import { measureRevision, resolveWorkspace, settleRevision, settleStops } from '../plugin/runtime.mjs'
import { captureChanges, unmeasured } from '../plugin/changes.mjs'
import { createCheckRunner, runCommand, saveChecks } from '../plugin/checks.mjs'
import { Store } from '../plugin/store.mjs'
import { jobSummary } from '../plugin/observability.mjs'
import { counts } from '../plugin/status.mjs'
import { selectedRepositoryTargets, targetDomainFields } from '../plugin/targets.mjs'
import { documentBody, documentHistory } from '../plugin/documents.mjs'
import { coverageOf } from '../plugin/requirements.mjs'
import { readDiffs } from '../plugin/diffs.mjs'
import { parsePull } from '../plugin/follow-github.mjs'
import { pullIdentity } from '../plugin/hosts.mjs'
import { createFollower, recordPulls } from '../plugin/follower.mjs'
import { performanceOf } from '../plugin/observability.mjs'

const sha = '0a'.repeat(20)
const altSha = '1b'.repeat(20)
const option = (args, key) => args[args.indexOf(key) + 1]
const task = (job, id) => job.nodes.find(step => step.id === id)
const attempt = (job, id) => task(job, id).attempts.at(-1)
const demand = patch => ({ title: 'Processar eventos', stage: 'entrega', repos: ['api'], ...patch })
const exec = promisify(execFile)

async function gitProject(t, id) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'legion-dual-root-')))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'api')
  const checkout = join(folder, 'branch isolada')
  await mkdir(path)
  const git = (...args) => exec('git', ['-C', path, '-c', 'core.hooksPath=/dev/null', ...args])
  await git('init', '-q')
  await writeFile(join(path, 'code.txt'), 'Original\n')
  await git('add', 'code.txt')
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture')
  await git('worktree', 'add', '-b', 'feature/fixture', checkout, 'HEAD')
  return { project: { id, path, hostId: 'local', name: 'api' }, checkout }
}

async function fixture(t, configure) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const base = await newDomain({ name: 'Legion Teste', workspace: '/tmp/legion-fixtures', repos: ['api'] },
    { id: 'lead-fixture', name: 'Orchestrator de Teste', agent: 'claude' })
  configure?.(base)
  const domain = store.saveDomain(base, randomUUID())
  const host = {
    chatId: 'chat-fixture', home: true, botId: domain.botId, calls: [], preparations: [], cleaned: [],
    dispatches: [], reports: new Map(), runs: new Map(), failStart: false, failRun: false, failSend: false, revision: sha,
  }
  const typed = prefix => prefix + '-' + host.calls.length
  const item = () => ({
    // Uma segunda entrega no mesmo fixture troca host.item antes de operar nela.
    number: host.item ?? 41, uid: 'item-fixture' + (host.item ? '-' + host.item : ''), owner: { botId: host.botId }, status: 'in_progress',
    chat: { id: 'chat:' + host.chatId, gone: false },
  })
  const call = async args => {
    host.calls.push(args)
    switch (args.slice(0, 3).join(' ')) {
      case 'bot item list': return { botId: host.botId, items: [item()] }
      case 'bot item show': return { item: item() }
      case 'orchestration run-create --objective': {
        const run = { id: typed('run'), objective: option(args, '--objective') }
        host.runs.set(run.id, run)
        if (host.failRun) throw Object.assign(new Error('unknown'), { requestId: 'run-receipt' })
        return { run }
      }
      case 'orchestration run-show --id': return { run: host.runs.get(option(args, '--id')) }
      case 'orchestration task-create --run': return { task: { id: typed('task') } }
      case 'orchestration task-update --run': return { task: { id: option(args, '--id'), status: option(args, '--status') } }
      case 'orchestration worker-start --run': {
        if (host.refuseStart) throw Object.assign(new Error('unknown'), { refused: true })
        const id = typed('dispatch')
        const taskId = option(args, '--task')
        const runId = option(args, '--run')
        // O Orca cria o terminal do agente nativo; o Legion não passa terminal nem chave.
        assert.ok(!args.includes('--terminal') && option(args, '--agent') && option(args, '--worktree').startsWith('path:'))
        const terminal = typed('worker')
        host.dispatches.push({ id, taskId, runId, terminal, agent: option(args, '--agent'), status: 'working' })
        if (host.failStart) throw Object.assign(new Error('unknown'), { requestId: 'worker-receipt' })
        return { dispatchId: id, taskId, runId, state: 'ready' }
      }
      case 'orchestration worker-show --dispatch': {
        const dispatch = host.dispatches.find(entry => entry.id === option(args, '--dispatch'))
        if (!dispatch) throw new Error('unknown')
        return { dispatch, worker: { agentTerminalHandle: dispatch.terminal }, ...(dispatch.handedOnTo ? { handedOnTo: dispatch.handedOnTo } : {}) }
      }
      case 'orchestration worker-stop --dispatch': return { state: 'stopped' }
      case 'orchestration send --run':
        if (host.failSend) throw new Error('unknown')
        return { accepted: true }
    }
    if (args.join(' ') === 'bot chats') {
      return { chats: [{ id: 'chat:' + host.chatId, self: true, closed: false, home: host.home, homeOf: 'owner' }] }
    }
    throw new Error('Fake Orca recebeu comando inesperado: ' + args.join(' '))
  }
  const options = {
    call,
    revisions: {
      capture: async workspace => ({workspace,common:'fixture',head:host.revision,fingerprint:host.revision}),
      verify: async expected => { assert.equal(expected.fingerprint,host.revision) },
    },
    // Os checkouts da fixture não existem. Os testes de escopo trocam esta medição pela real.
    capture: async () => ({ head: sha, files: {} }),
    resolve: async (profile, repo, workspace) => workspace ?? '/tmp/legion-fixtures/' + repo,
    prepare: async specification => {
      host.preparations.push(specification)
      const contextDir = '/tmp/legion-fixture-' + host.preparations.length
      return {
        contextDir, transport: 'orca',
        cleanup: async () => { host.cleaned.push(contextDir) },
      }
    },
    readResult: async contextDir => host.reports.get(contextDir),
    cleanup: async contextDir => { host.cleaned.push(contextDir) },
  }
  const perform = (id, operation, input) => coordinate(store, domain.id, id, operation, input, options)
  const fresh = id => store.job(domain.id, id)
  const create = (patch = {}) => perform('-', 'create', { demand: demand(patch), requestId: randomUUID() })
  const begin = async (patch = {}, {legacy = false} = {}) => {
    const { id } = await create(patch)
    if (legacy) {
      const old = fresh(id)
      delete old.managedDelivery
      store.put(old)
    }
    await perform(id, 'bind', { number: item().number })
    return id
  }
  const start = (id, stepId) => perform(id, 'start', { stepId, version: fresh(id).version, workspace: '/tmp/worker-api' })
  const identify = (id, stepId, status) => {
    const row = attempt(fresh(id), stepId)
    const dispatch = host.dispatches.find(value => value.id === row.dispatchId || value.taskId === row.taskId)
    dispatch.status = status
    return { row, dispatch }
  }
  const observe = async (id, stepId, patch = {}) => {
    const { row, dispatch } = identify(id, stepId, patch.status ?? 'completed')
    host.reports.set(row.contextDir, {
      taskId: dispatch.taskId, dispatchId: dispatch.id, summary: 'Evidência verificada',
      ...(stepId === 'plano' ? { documents: { spec: '# Escopo', plan: '# Plano da fixture' } } : {}),
      usage: { inputTokens: 8, outputTokens: 1, toolCalls: 0 }, ...patch.report,
    })
    return perform(id, 'observe', {
      stepId, version: fresh(id).version, dispatchId: dispatch.id,
      outcome: 'passed', ...patch.input,
    })
  }
  const complete = async (id, stepId, patch = {}) => {
    await start(id, stepId)
    return observe(id, stepId, patch)
  }
  const report = (id, stepId, patch = {}) => perform(id, 'report', {
    stepId, version: fresh(id).version, requestId: randomUUID(), outcome: 'passed', summary: 'Conferido',
    ...(stepId === 'plano' ? { documents: { spec: '# Escopo', plan: '# Plano da fixture' } } : {}), ...patch,
  })
  const action = (id, type, patch = {}) => userAction(store, {
    type, source: 'panel', jobId: id, domainId: domain.id, version: fresh(id).version,
    requestId: randomUUID(), confirmed: true, ...patch,
  })
  const approve = (id, patch = {}) => {
    const decision = fresh(id).decisions.at(-1)
    return action(id, 'approve', { stepId: decision.stepId, decisionId: decision.id, scope: decision.scope, ...patch })
  }
  const publication = (id,action,payload={},overrides={}) => publicationCommand(store,
    {domainId:domain.id,jobId:id,version:fresh(id).version,action,payload},overrides)
  const prepare = async (id,paths={})=>{
    assert.equal(fresh(id).gate,'branches')
    await publication(id,'prepare',{}, {prepare:async j=>Object.fromEntries(await Promise.all(j.request.repos.map(async repo=>[repo,{
      workspace:paths[repo]??'/tmp/worker-api',branch:'feature/fixture',base:'main',baseCommit:sha,
      head:paths[repo]?(await exec('git',['-C',paths[repo],'rev-parse','HEAD'])).stdout.trim():sha
    }])))})
  }
  const throughFreeze = async (id, target = sha) => {
    host.revision=target
    // Sem documentação a escrever, o Legion fixa a revisão sozinho quando a implementação termina.
    await complete(id, 'implementar', { report: { docs: { needed: false, reason: 'Nenhum texto público mudou.' } } })
    assert.equal(fresh(id).targets.api, target)
  }
  return { store, domain, host, options, perform, fresh, create, begin, start, observe, complete, report, action, approve, throughFreeze, publication, prepare }
}

test('consulta trivial fica com o Lead e investigação usa somente um Researcher em leitura', async t => {
  // Cada execução possui seu próprio item e Run na fonte Orca.
  const trivial = await fixture(t)
  const consulta = await trivial.begin({ stage: 'consulta' })
  await trivial.report(consulta, 'responder', { summary: 'Conclusão consultiva' })
  assert.equal(trivial.fresh(consulta).state, 'done')
  assert.equal(trivial.host.preparations.length, 0)
  const investigation = await fixture(t)
  const lacuna = await investigation.begin({ gap: true })
  await investigation.complete(lacuna, 'esclarecer')
  assert.equal(investigation.fresh(lacuna).state, 'done')
  assert.equal(investigation.fresh(lacuna).reclassify, true)
  assert.equal(investigation.host.preparations[0].profile.id, 'researcher')
  assert.equal(investigation.host.preparations[0].profile.permissions.write, false)
  assert.equal(investigation.host.preparations.length, 1)
})

test('planejamento do especialista publica somente os documentos do resultado vinculado', async t => {
  const f = await fixture(t)
  const id = await f.begin({ stage: 'plano' })
  await f.start(id, 'plano')
  assert.equal(f.host.preparations.at(-1).planningDocument, true)
  const identity = { domainId: f.domain.id, jobId: id }
  const plan = '# Plano do especialista\n\n' + 'Medir duração do lote.\n'.repeat(3000)
  const oldVersion = f.fresh(id).version
  await assert.rejects(f.observe(id, 'plano', { input: { version: oldVersion - 1 },
    report: { documents: { plan } } }), /conflict/)
  assert.deepEqual(documentHistory(f.store, identity).publications, [])
  const result = await f.observe(id, 'plano', {
    input: { documents: { plan: '# Corpo distinto enviado pelo coordenador' } },
    report: { documents: { plan } },
  })
  assert.equal(result.state, 'done')
  assert.equal(result.documents.revision, 1)
  assert.equal(documentBody(f.store, { ...identity, revision: 1, kind: 'plan' }), plan)
  assert.equal(documentHistory(f.store, identity).publications.length, 1)
})

test('plano de entrega sem especificação vira tentativa falha em vez de travar a observação', async t => {
  const f = await fixture(t)
  const id = await f.begin({ stage: 'entrega' })
  await f.start(id, 'plano')
  await f.observe(id, 'plano', { report: { documents: { plan: '# Só o plano' } } })
  assert.notEqual(f.fresh(id).nodes.find(node => node.id === 'plano').state, 'running')
  assert.equal(f.fresh(id).nodes.find(node => node.id === 'plano').attempts.at(-1).state, 'failed')
  assert.equal(f.fresh(id).documents, undefined)
})

test('nova demanda pelo Home exige o plano integral no fechamento do Orchestrator', async t => {
  const f = await fixture(t)
  const id = await f.begin({ stage: 'plano', local: true })
  const before = f.fresh(id)
  await assert.rejects(f.report(id, 'plano', { documents: undefined }), /setup/)
  assert.deepEqual(f.fresh(id), before)
  const receipt = await f.report(id, 'plano')
  assert.equal(receipt.documents.revision, 1)
  assert.equal(f.fresh(id).state, 'done')
})

test('despacha raízes homônimas em worktrees separadas e exige QA e revisão nos dois checkouts congelados', async t => {
  const [a, b] = await Promise.all([gitProject(t, 'project-a'), gitProject(t, 'project-b')])
  const projects = [a.project, b.project]
  const refs = await selectedRepositoryTargets(projects, { primaryProjectId: b.project.id })
  const fields = targetDomainFields(refs)
  const f = await fixture(t, domain => Object.assign(domain, fields))
  Object.assign(f.options, { resolve: resolveWorkspace, revisions: undefined, loadTargets: async () => projects })
  const [primary, other] = fields.repos
  const id = await f.begin({ repos: [other, primary] })
  const run = (stepId, workspace) => f.perform(id, 'start', { stepId, version: f.fresh(id).version, workspace })
  const settle = (stepId, input) => f.observe(id, stepId, { input: { revision: f.fresh(id).revision, ...input } })
  const aliasToCheckout = { [primary]: b.checkout, [other]: a.checkout }
  const immutableSteps = f.fresh(id).nodes.filter(step => step.revisionFrom && step.repo)
  assert.deepEqual(f.fresh(id).repositoryBindings.map(target => target.alias), [other, primary])
  assert.equal(f.fresh(id).nodes.find(step => step.globalFreeze).repo, primary)

  // A cached project ID pointing to a different root must not create a Task or terminal.
  f.options.loadTargets = async () => [projects[0], { ...projects[1], path: a.project.path }]
  await assert.rejects(run('plano'), /binding/)
  assert.equal(f.host.preparations.length, 0)
  assert.equal(f.host.calls.some(args => args[1] === 'task-create' || args[0] === 'terminal'), false)
  f.options.loadTargets = async () => projects
  await run('plano')
  assert.equal(f.host.preparations.at(-1).workspace, b.project.path)
  assert.equal(f.host.preparations.at(-1).target.key, refs.find(target => target.alias === primary).key)
  assert.equal(f.host.preparations.at(-1).target.alias, primary)
  await settle('plano')
  f.approve(id)
  await f.prepare(id,aliasToCheckout)

  const implementation = f.fresh(id).nodes.find(step => step.originId === 'implementar' && step.repo === other)
  await assert.rejects(run(implementation.id, b.checkout), /binding/)
  await assert.rejects(run(implementation.id, a.project.path), /permission/)
  while (!f.fresh(id).revision) {
    const step = f.fresh(id).nodes.find(node => node.state === 'ready')
    assert.ok(step)
    await run(step.id, step.access === 'write' ? aliasToCheckout[step.repo] : undefined)
    await settle(step.id)
  }
  const frozen = f.fresh(id)
  for (const step of immutableSteps) {
    await run(step.id)
    const active = f.host.preparations.at(-1)
    assert.equal(active.workspace, aliasToCheckout[step.repo])
    assert.equal(active.frozen.fingerprint, frozen.repositoryRevisions[step.repo].fingerprint)
    assert.equal(active.profile.permissions.write, false)
    await settle(step.id)
  }
  await f.report(id, 'verificar', { revision: frozen.revision, ci: true, documentation: true })
  assert.equal(f.fresh(id).gate,'publication')
  assert.equal(f.fresh(id).state,'decision')
  const attempts = []
  const ops = {
    inspectRepo: async ({repo}) => ({tree:sha,head:sha,pending:['a.js'],files:[{path:'a.js',diff:'+x'}],
      groups:[{paths:['a.js'],message:'Atualizar '+repo}],pr:{title:repo,summary:'Resumo',body:'Resumo',draft:true}}),
    commitRepo: async () => ({tree:sha,head:altSha}),
    pushRepo: async ({head}) => ({head}),
    branchHead: async () => sha,
    createPR: async ({repo,head},pr) => {
      assert.equal(pr.title,repo)
      attempts.push(repo)
      if (attempts.length === 2) throw Error('publication-uncertain')
      return {url:'https://github.com/example/test/pull/'+attempts.length,number:attempts.length,head}
    },
  }
  const send = (action,payload)=>f.publication(id,action,payload,{ops,verify:async()=>{}})
  await send('inspect')
  const repos = f.fresh(id).publication.repos.map(({repo,groups,pr})=>({repo,groups,pr}))
  for (const {repo} of repos) await send('seen',{repo,path:'a.js',seen:true})
  await send('approve')
  await assert.rejects(send('commit',{repos:repos.map(r=>({...r,groups:[]}))}),/changed/)
  await send('commit',{repos})
  await send('push')
  repos[0].pr.body = 'Resumo atualizado e testes'
  await send('draft',repos[0])
  assert.equal(f.fresh(id).publication.repos[0].pr.body,repos[0].pr.body)
  assert.equal(f.fresh(id).publication.repos[1].pr.body,'Resumo')
  // Excluir tira o PR da entrega, fica visível para o orquestrador e pode ser desfeito.
  await send('skip',{repo:other,skipped:true})
  assert.deepEqual((await f.perform(id, 'show')).skippedPullRequests,[other])
  await send('skip',{repo:other,skipped:false})
  await assert.rejects(send('pr',{repos}),/publication-uncertain/)
  await assert.rejects(send('skip',{repo:other,skipped:true}),/permission/)
  const partial = f.fresh(id)
  assert.equal(partial.state,'decision')
  assert.equal(partial.publication.repos[0].receipt.number,1)
  assert.equal(partial.publication.repos[1].receipt,undefined)
  await send('pr',{repos:repos.slice(1)})
  assert.deepEqual(attempts,[other,primary,primary])
  // Com os PRs criados, a entrega acompanha até o merge. A pessoa também pode concluir antes.
  assert.equal(f.fresh(id).state,'running')
  assert.equal(f.fresh(id).gate,'merge')
  await assert.rejects(send('fix',{threads:[],checks:[]}),/changed/)
  await send('finish')
  assert.equal(f.fresh(id).state,'done')
  assert.equal(f.fresh(id).publication.phase,'done')
  await assert.rejects(send('pr',{repos}),/conflict/)
})

test('entrega legada aguarda decisão humana, encerra com QA e Reviewer independentes e verifica CI da mesma revisão', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true }, {legacy:true})
  await assert.rejects(f.start(id, 'implementar'), /conflict/)
  await f.report(id, 'plano')
  assert.equal(f.fresh(id).state, 'decision')
  assert.throws(() => f.approve(id, { source: 'chat' }), /permission/)
  f.approve(id)
  await f.throughFreeze(id)
  const base = f.fresh(id)
  assert.equal(base.targets.api, sha)
  assert.ok(base.revision)
  assert.equal(task(base, 'aceite').state, 'ready')
  assert.equal(task(base, 'revisao').state, 'ready')
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  for (const { task: prompt } of f.host.preparations) {
    const payload = JSON.parse(prompt.split('--- DADOS ---\n')[1].split('\n--- FIM ---')[0])
    assert.deepEqual(payload.approvedDocuments, { revision: 1, spec: '# Escopo', plan: '# Plano da fixture' })
  }
  assert.equal(task(f.fresh(id), 'aceite').state, 'running')
  assert.equal(task(f.fresh(id), 'revisao').state, 'running')
  assert.notEqual(attempt(f.fresh(id), 'aceite').dispatchId, attempt(f.fresh(id), 'revisao').dispatchId)
  await assert.rejects(f.observe(id, 'revisao', { input: { revision: altSha } }), /changed/)
  await f.observe(id, 'aceite', {
    input: { revision: base.revision },
    report: { usage: { inputTokens: 8, outputTokens: 1, cachedInputTokens: 4, totalTokens: 9, toolCalls: 0 } },
  })
  assert.deepEqual(attempt(f.fresh(id), 'aceite').metrics, {
    inputTokens: 8, outputTokens: 1, cacheTokens: 4, totalTokens: 9, toolCalls: 0,
  })
  assert.equal(task(f.fresh(id), 'verificar').state, 'pending')
  await f.observe(id, 'revisao', { input: { revision: base.revision } })
  await assert.rejects(f.report(id, 'verificar', { revision: base.revision, ci: false, documentation: true }), /changed/)
  assert.equal(task(f.fresh(id), 'verificar').attempts.length, 0)
  await f.report(id, 'verificar', { revision: base.revision, ci: true, documentation: true })
  const finished = f.fresh(id)
  assert.equal(finished.state, 'done')
  assert.equal(task(finished, 'aceite').result.revision, finished.revision)
  assert.equal(task(finished, 'revisao').result.revision, finished.revision)
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-start').length, 3)
  assert.equal(f.host.cleaned.length, 3)
})

test('parecer negativo só permite correção após o par estabilizar e invalida a revisão e os pareceres afetados', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const previous = f.fresh(id).revision
  await f.observe(id, 'revisao', { input: { outcome: 'rejected', revision: previous } })
  assert.equal(f.fresh(id).state, 'blocked')
  assert.throws(() => f.action(id, 'retry', { stepId: 'revisao' }), /busy/)
  await f.observe(id, 'aceite', { input: { revision: previous } })
  f.action(id, 'retry', { stepId: 'revisao' })
  const invalidated = f.fresh(id)
  assert.equal(invalidated.revision, '')
  assert.equal(task(invalidated, 'aceite').result, undefined)
  assert.equal(task(invalidated, 'revisao').result, undefined)
  assert.equal(task(invalidated, 'implementar').state, 'ready')
  assert.ok(invalidated.approval)
  await f.throughFreeze(id, altSha)
  const corrected = f.fresh(id)
  assert.notEqual(corrected.revision, previous)
  assert.equal(task(corrected, 'aceite').state, 'ready')
  assert.equal(task(corrected, 'verificar').state, 'pending')
})

test('timeout de Run exige conciliar recibo, e timeout de dispatch conserva a reserva até cancelamento comprovado', async t => {
  const f = await fixture(t)
  const { id } = await f.create({ gap: true })
  f.host.failRun = true
  await assert.rejects(f.perform(id, 'bind', { number: 41 }), /unknown/)
  assert.equal(f.fresh(id).state, 'unknown')
  assert.equal(f.fresh(id).start.receipt, 'run-receipt')
  await assert.rejects(f.perform(id, 'bind', { number: 41 }), /conflict/)
  const [runId] = f.host.runs.keys()
  await f.perform(id, 'recover', { runId })
  assert.equal(f.fresh(id).runId, runId)
  assert.equal(f.host.runs.size, 1)
  f.host.failStart = true
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.equal(task(f.fresh(id), 'esclarecer').state, 'unknown')
  assert.equal(attempt(f.fresh(id), 'esclarecer').receipt, 'worker-receipt')
  assert.equal(f.host.calls.filter(args => args[1] === 'terminal').length, 0)
  assert.equal(f.host.cleaned.length, 0)
  await assert.rejects(f.start(id, 'esclarecer'), /conflict/)
  f.action(id, 'cancel')
  assert.equal(f.fresh(id).state, 'cancelling')
  await f.observe(id, 'esclarecer', { status: 'working' })
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 1)
  assert.equal(f.fresh(id).state, 'cancelling')
  await f.observe(id, 'esclarecer', { status: 'completed' })
  assert.equal(f.fresh(id).state, 'cancelled')
  assert.equal(task(f.fresh(id), 'esclarecer').state, 'cancelled')
  assert.equal(f.host.cleaned.length, 1)
})

test('cancelar no painel termina sem o turno do orquestrador: o especialista que já saiu é encerrado na hora', async t => {
  const f = await fixture(t)
  const id = await f.begin({ gap: true })
  await f.start(id, 'esclarecer')
  const dispatch = f.host.dispatches.at(-1)
  // O especialista terminou, mas ninguém colheu o resultado antes de a pessoa cancelar.
  dispatch.status = 'completed'
  f.action(id, 'cancel')
  assert.deepEqual([f.fresh(id).state, task(f.fresh(id), 'esclarecer').state], ['cancelling', 'stopping'])
  // Fora da conversa do orquestrador a observação comum continua recusada.
  f.host.chatId = 'outra-conversa'
  await assert.rejects(f.perform(id, 'observe', { stepId: 'esclarecer', version: f.fresh(id).version, outcome: 'auto' }))
  assert.equal(f.fresh(id).state, 'cancelling')
  await settleStops(f.store, f.domain.id, id, f.options)
  assert.deepEqual([f.fresh(id).state, task(f.fresh(id), 'esclarecer').state], ['cancelled', 'cancelled'])
  assert.equal(task(f.fresh(id), 'esclarecer').result.summary, 'Cancelada no painel.')
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 0)
  assert.equal(f.host.cleaned.length, 1)
  // Repetir não muda nada: já não há etapa parando.
  const version = f.fresh(id).version
  await settleStops(f.store, f.domain.id, id, f.options)
  assert.equal(f.fresh(id).version, version)
})

test('cancelar no painel com o especialista ainda trabalhando pede a parada uma vez e conclui quando o Orca confirma', async t => {
  const f = await fixture(t)
  const id = await f.begin({ gap: true })
  await f.start(id, 'esclarecer')
  const dispatch = f.host.dispatches.at(-1)
  f.action(id, 'cancel')
  f.host.chatId = 'outra-conversa'
  await settleStops(f.store, f.domain.id, id, f.options)
  await settleStops(f.store, f.domain.id, id, f.options)
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 1)
  assert.equal(f.fresh(id).state, 'cancelling')
  dispatch.status = 'completed'
  await settleStops(f.store, f.domain.id, id, f.options)
  assert.deepEqual([f.fresh(id).state, task(f.fresh(id), 'esclarecer').state], ['cancelled', 'cancelled'])
  // Só a etapa que a pessoa mandou parar é tocada: uma etapa em curso de outra entrega fica como está.
  const other = await (f.host.item = 42, f.begin({ gap: true }))
  await f.start(other, 'esclarecer')
  await settleStops(f.store, f.domain.id, other, f.options)
  assert.equal(task(f.fresh(other), 'esclarecer').state, 'running')
})

test('worker nativo: início recusado falha sem travar, prazo vencido para o worker e nova tentativa cria outra Task', async t => {
  const f = await fixture(t)
  const id = await f.begin({ gap: true })
  f.host.refuseStart = true
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.equal(attempt(f.fresh(id), 'esclarecer').state, 'failed')
  assert.ok(f.host.calls.some(args => args[1] === 'task-update' && option(args, '--status') === 'failed'))
  f.host.refuseStart = false
  f.action(id, 'retry', { stepId: 'esclarecer' })
  await f.start(id, 'esclarecer')
  const tasks = f.host.calls.filter(args => args[1] === 'task-create')
  assert.equal(tasks.length, 2)
  assert.ok(!f.host.calls.some(args => args.includes('--retry-of')))
  const job = f.fresh(id)
  attempt(job, 'esclarecer').deadline = Date.now() - 1
  f.store.put(job)
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 1)
  assert.ok(f.fresh(id).events.some(row => row.kind === 'stopping' && /Tempo máximo/.test(row.message)))
  await f.observe(id, 'esclarecer', { status: 'completed' })
  const settled = attempt(f.fresh(id), 'esclarecer')
  assert.equal(settled.state, 'failed')
  assert.match(JSON.stringify(task(f.fresh(id), 'esclarecer').result ?? f.fresh(id).events.at(-1)), /Tempo máximo/)
})

test('a sessão em curso mostra o consumo medido, e a que passa do limite da etapa é parada sem repetir', async t => {
  const f = await fixture(t, domain => { domain.settings.tokenLimitStep = 1000 })
  const id = await f.begin({ gap: true })
  await f.start(id, 'esclarecer')
  const running = attempt(f.fresh(id), 'esclarecer')
  let tokens = 400
  f.options.measure = async job => ({ at: Date.now(), shared: {}, usage: new Map([[attempt(job, 'esclarecer').id,
    { inputTokens: tokens, outputTokens: 50, cacheReadTokens: 9000, cacheWriteTokens: 0, reasoningTokens: 0, sessions: 1, source: 'log' }]]) })
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(attempt(f.fresh(id), 'esclarecer').usage.inputTokens, 400)
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 0)
  // Sem número novo, nada é regravado.
  const version = f.fresh(id).version
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(f.fresh(id).version, version)
  tokens = 1200
  await f.observe(id, 'esclarecer', { status: 'working' })
  assert.equal(f.host.calls.filter(args => args[1] === 'worker-stop').length, 1)
  assert.ok(f.fresh(id).events.some(row => row.kind === 'stopping' && /Limite de consumo da etapa/.test(row.message)))
  assert.ok(f.fresh(id).events.some(row => row.kind === 'budget' && /etapa/.test(row.message)))
  await f.observe(id, 'esclarecer', { status: 'completed' })
  const settled = attempt(f.fresh(id), 'esclarecer')
  assert.equal(settled.id, running.id)
  assert.equal(settled.state, 'failed')
  assert.match(JSON.stringify(task(f.fresh(id), 'esclarecer').result ?? f.fresh(id).events.at(-1)), /Limite de consumo da etapa excedido/)
  // Repetir gastaria de novo: a etapa só volta com um limite maior.
  f.action(id, 'retry', { stepId: 'esclarecer' })
  await assert.rejects(f.start(id, 'esclarecer'), /budgetStep/)
})

test('equipe que pede passos separados não publica tudo de uma vez, e a trilha guarda cada pedido', async t => {
  const f = await fixture(t, domain => { domain.settings.publicationSteps = 'separate' })
  const id = await f.begin({local:true})
  await f.report(id,'plano')
  f.approve(id)
  await f.prepare(id)
  const file = {repo:'api',path:'src/app.ts'}
  const ops = {
    inspectRepo: async () => ({head:sha,tree:sha,files:[{path:file.path,diff:'+x'}]}),
    branchHead: async () => sha,
  }
  const send = (action,payload)=>f.publication(id,action,payload,{ops,verify:async j=>assert.ok(j.revision)})
  await f.throughFreeze(id,sha)
  const {revision} = f.fresh(id)
  for (const step of ['aceite','revisao']) await f.complete(id,step,{input:{revision}})
  await f.report(id,'verificar',{revision,ci:true,documentation:true})
  await send('inspect')
  await send('seen',{...file,seen:true})
  await send('approve')
  assert.deepEqual([f.fresh(id).publication.phase, f.fresh(id).publication.separate], ['commit', true])
  // O atalho que faz commit, push e PR juntos é recusado. O passo pedido sozinho passa da trava e esbarra só no que falta informar.
  await assert.rejects(send('publish',{repos:[]}),/publication-separate/)
  await assert.rejects(send('commit',{}),/setup/)
  assert.equal(f.fresh(id).publication.phase,'commit')
  const trail = f.store.auditTrail(f.domain.id,{job:id}).map(row => row.action)
  for (const action of ['delivery:create','action:approve','dispatch','attempt:done','publication:approve']) assert.ok(trail.includes(action), action)
  assert.ok(!trail.includes('publication:publish'))
  const dispatched = f.store.auditTrail(f.domain.id,{job:id}).find(row => row.action === 'dispatch').detail
  assert.deepEqual(Object.keys(dispatched).sort(), ['access','agent','attempt','model','policy','profile','revision','step'])
  assert.deepEqual(f.store.auditCheck().ok, true)
})

test('quem vai escrever recebe as portas ocupadas por outros workspaces, e a leitura que falha não segura o despacho', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  const asked = []
  let own = '/sem-checkout'
  f.options.ports = async () => { asked.push(1); return { ports: [
    { port: 3000, kind: 'workspace', path: '/outro/checkout', name: 'api-outra' },
    { port: 4000, kind: 'workspace', path: own + '/web', name: 'api' },
    { port: 5432, kind: 'external', path: '', name: '' },
  ] } }
  const data = () => JSON.parse(f.host.preparations.at(-1).task.split('--- DADOS ---\n')[1].split('\n--- FIM ---')[0])
  await f.report(id, 'plano')
  assert.equal(asked.length, 0)
  f.approve(id)
  await f.prepare(id)
  // A porta do próprio checkout não entra na lista: só a que está com outro workspace.
  own = Object.values(f.fresh(id).branchBindings)[0].workspace
  await f.start(id, 'implementar')
  assert.equal(f.host.preparations.at(-1).workspace, own)
  assert.deepEqual([asked.length, data().busyPorts], [1, [{ port: 3000, workspace: 'api-outra' }]])
  assert.match(data().portsNote, /use outra porta/)
  await f.observe(id, 'implementar', { report: { docs: { needed: false, reason: 'Nenhum texto público mudou.' } } })
  // A leitura que falha não segura o despacho: a etapa seguinte sai sem a lista.
  f.options.ports = async () => { asked.push(1); throw new Error('unknown') }
  const { revision } = f.fresh(id)
  await f.start(id, 'aceite')
  assert.deepEqual([asked.length, data().busyPorts], [2, undefined])
  await f.observe(id, 'aceite', { input: { revision } })
})

const spare = { agente: 'claude', modelo: 'claude-sonnet-5-6', esforco: 'medium' }
const withSpare = extra => domain => {
  for (const profile of domain.profiles) if (profile.id !== 'orchestrator') profile.alternativas = [{ ...spare }]
  Object.assign(domain.settings, extra)
}
const started = f => f.host.calls.filter(args => args[1] === 'worker-start').map(args => [option(args, '--agent'), option(args, '--model')])

test('modelo recusado pelo Orca: a etapa segue sozinha com a alternativa autorizada, uma vez cada', async t => {
  const f = await fixture(t, withSpare({ modelRetry: 'auto' }))
  const id = await f.begin({ gap: true })
  const base = f.domain.profiles.find(profile => profile.id === task(f.fresh(id), 'esclarecer').profileId)
  f.host.refuseStart = true
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  let step = task(f.fresh(id), 'esclarecer')
  assert.deepEqual([step.state, step.attempts.at(-1).cause, step.selection], ['ready', 'unavailable', spare])
  assert.ok(f.fresh(id).events.some(row => row.kind === 'fallback' && row.message === 'claude · claude-sonnet-5-6'))
  assert.deepEqual(f.store.auditTrail(f.domain.id, { job: id }).find(row => row.action === 'fallback').detail,
    { step: 'esclarecer', cause: 'unavailable', agent: 'claude', model: 'claude-sonnet-5-6' })
  // A alternativa também é recusada: não há outra, a etapa para e espera a pessoa.
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  step = task(f.fresh(id), 'esclarecer')
  assert.deepEqual([step.state, step.attempts.length, step.attempts.at(-1).cause], ['failed', 2, 'unavailable'])
  assert.deepEqual(started(f), [[base.agente, base.modelo], ['claude', 'claude-sonnet-5-6']])
  assert.equal(f.fresh(id).events.filter(row => row.kind === 'fallback').length, 1)
})

test('sem a troca automática a falha fica com a causa gravada, e a mesma falha repetida vira aviso', async t => {
  const f = await fixture(t, withSpare({ attempts: 4 }))
  const id = await f.begin({ gap: true })
  f.host.refuseStart = true
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.deepEqual([task(f.fresh(id), 'esclarecer').state, attempt(f.fresh(id), 'esclarecer').cause, task(f.fresh(id), 'esclarecer').selection], ['failed', 'unavailable', undefined])
  assert.equal(f.fresh(id).events.some(row => ['fallback', 'loop'].includes(row.kind)), false)
  f.action(id, 'retry', { stepId: 'esclarecer' })
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.equal(f.fresh(id).events.filter(row => row.kind === 'loop').length, 1)
  // A terceira repetição não empilha outro aviso.
  f.action(id, 'retry', { stepId: 'esclarecer' })
  await assert.rejects(f.start(id, 'esclarecer'), /unknown/)
  assert.equal(f.fresh(id).events.filter(row => row.kind === 'loop').length, 1)
})

test('rota simples parte do modelo mais leve, e volta ao principal se a alternativa sair do perfil', async t => {
  const f = await fixture(t, domain => {
    withSpare({ lightLevel: 4 })(domain)
    domain.settings.lightModels = Object.fromEntries(domain.profiles.filter(profile => profile.id !== 'orchestrator').map(profile => [profile.id, { ...spare }]))
  })
  const id = await f.begin({ gap: true })
  const step = task(f.fresh(id), 'esclarecer')
  assert.deepEqual([step.selection, step.routed], [spare, true])
  assert.equal(task(f.fresh(id), 'plano')?.selection, undefined)
  await f.start(id, 'esclarecer')
  assert.deepEqual(started(f), [['claude', 'claude-sonnet-5-6']])
  await f.observe(id, 'esclarecer')
  // Outra entrega, e a equipe tira a alternativa do perfil antes do despacho: sai com o modelo principal, sem travar.
  f.host.item = 42
  const other = await f.begin({ gap: true })
  const profileId = task(f.fresh(other), 'esclarecer').profileId
  const current = f.store.domain(f.domain.id)
  const base = current.profiles.find(profile => profile.id === profileId)
  f.store.saveDomain(updateDomain(current, { profiles: current.profiles.map(profile => profile.id === profileId ? { ...profile, alternativas: [] } : profile) }), randomUUID())
  await f.start(other, 'esclarecer')
  assert.deepEqual(started(f).at(-1), [base.agente, base.modelo])
  assert.deepEqual([task(f.fresh(other), 'esclarecer').selection, task(f.fresh(other), 'esclarecer').routed], [undefined, undefined])
})

test('cota batendo no provedor reduz as sessões da equipe por alguns minutos e deixa o motivo na entrega', async t => {
  const f = await fixture(t, domain => { domain.settings.parallel = 2 })
  const first = await f.begin({ gap: true })
  f.host.item = 42
  const second = await f.begin({ gap: true })
  const on = id => { f.host.item = id === first ? undefined : 42; return id }
  // Duas falhas recentes por cota, gravadas como o coletor grava.
  for (const id of [first, second]) {
    on(id)
    await f.start(id, 'esclarecer')
    await f.observe(id, 'esclarecer', { status: 'failed', report: { outcome: 'failed', summary: 'Usage limit reached for this model.' } })
    assert.equal(attempt(f.fresh(id), 'esclarecer').cause, 'throttled')
    f.action(id, 'retry', { stepId: 'esclarecer' })
  }
  await f.start(on(first), 'esclarecer')
  // O limite da equipe é 2, mas com a cota batendo só uma sessão sobe por vez.
  await assert.rejects(f.start(on(second), 'esclarecer'), /busySessions/)
  assert.equal(f.fresh(second).events.filter(row => row.kind === 'cooling').length, 1)
  await assert.rejects(f.start(second, 'esclarecer'), /busySessions/)
  assert.equal(f.fresh(second).events.filter(row => row.kind === 'cooling').length, 1)
  assert.equal(task(f.fresh(second), 'esclarecer').state, 'ready')
  // Com a redução desligada, o limite da equipe volta a valer.
  const current = f.store.domain(f.domain.id)
  f.store.saveDomain(updateDomain(current, { settings: { ...current.settings, throttleBackoff: false } }), randomUUID())
  await f.start(second, 'esclarecer')
  assert.equal(task(f.fresh(second), 'esclarecer').state, 'running')
})

test('reserva cuja tentativa já terminou não segura a fila: é solta quando a vaga faz falta', async t => {
  const f = await fixture(t, domain => { domain.settings.parallel = 1 })
  const id = await f.begin({ gap: true })
  // Uma reserva sobrou de uma tentativa que não existe mais.
  f.store.atomic(() => f.store.reserve(f.fresh(id), 'tentativa-que-sumiu', [], 1))
  assert.equal(f.store.orphanClaims(f.domain.id).length, 1)
  await f.start(id, 'esclarecer')
  assert.equal(task(f.fresh(id), 'esclarecer').state, 'running')
  assert.equal(f.store.orphanClaims(f.domain.id).length, 0)
})

test('com o ambiente limpo, os testes do projeto rodam sem as variáveis com nome de segredo', async t => {
  const seen = []
  const run = async (cwd, command, options) => { seen.push(options); return { command, passed: true, code: 0, ms: 1, tail: '' } }
  const environment = async () => ({ PATH: '/bin', GH_TOKEN: 'x', NPM_TOKEN: 'y', NODE_ENV: 'test' })
  for (const [mode, keep] of [['inherit', []], ['scrubbed', ['NPM_TOKEN']]]) {
    const f = await fixture(t, domain => { Object.assign(domain.settings, mode === 'scrubbed' ? { checksEnv: mode, checksEnvKeep: keep } : {}) })
    const id = await f.begin({ local: true })
    await f.report(id, 'plano')
    f.approve(id)
    await f.prepare(id)
    saveChecks(f.store, f.domain, { api: ['npm test'] })
    const runner = createCheckRunner(() => f.store, { interval: 3600000, capture: async () => ({ head: 'h', files: {} }), run, environment,
      measure: (store, job) => measureRevision(store, job, f.options) })
    t.after(() => runner.dispose())
    await f.start(id, 'implementar')
    await f.observe(id, 'implementar')
    await runner.tick()
  }
  const [inherited, scrubbed] = seen
  assert.deepEqual([inherited.env, inherited.login], [undefined, undefined])
  assert.deepEqual([scrubbed.env, scrubbed.login], [{ PATH: '/bin', NPM_TOKEN: 'y', NODE_ENV: 'test' }, false])
})

test('cartão de execução exige o chat confirmado e entrega só projeção da consulta', async t => {
  const f = await fixture(t)
  const { id } = await f.create({ stage: 'consulta', description: 'descrição particular' })
  const snapshot = await f.perform(id, 'card')
  assert.equal(snapshot.execution.id, id)
  assert.equal(snapshot.execution.state, 'queued')
  assert.doesNotMatch(JSON.stringify(snapshot), /chat-fixture|lead-fixture|descrição particular|tmp/)
  f.host.home = false
  f.host.chatId = 'outro-chat'
  await assert.rejects(f.perform(id, 'show'), /binding/)
  await assert.rejects(f.perform(id, 'card'), /binding/)
  await assert.rejects(f.perform('-', 'queue'), /binding/)
  const panel = createExecution(f.store, {
    domainId: f.domain.id, domainRevision: f.domain.revision, requestId: randomUUID(),
    source: 'panel', demand: demand({ stage: 'consulta' }),
  })
  await assert.rejects(f.perform(panel.id, 'card'), /binding/)
  f.host.home = true
  await assert.rejects(f.perform(panel.id, 'card'), /binding/)
  f.host.chatId = 'chat-fixture'
  f.host.botId = 'outro-lead'
  await assert.rejects(f.perform(id, 'card'), /binding/)
})

test('perguntas entre especialistas respeitam concessão e limite; envio incerto não repete mensagem', async t => {
  const f = await fixture(t, domain => {
    domain.profiles.find(profile => profile.id === 'qa-engineer').communication = ['reviewer']
  })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const ask = (fromStep, stepId) => f.perform(id, 'ask', {
    fromStep, stepId, version: f.fresh(id).version, requestId: randomUUID(), note: 'Confirme o caso limítrofe.',
  })
  await assert.rejects(ask('revisao', 'aceite'), /permission/)
  const { messageId } = await ask('aceite', 'revisao')
  const queued = f.fresh(id).messages[0]
  assert.equal(queued.from, attempt(f.fresh(id), 'aceite').dispatchId)
  assert.equal(queued.to, attempt(f.fresh(id), 'revisao').dispatchId)
  assert.equal(queued.revision, f.fresh(id).revision)
  f.host.failSend = true
  await assert.rejects(f.perform(id, 'guide', { messageId }), /unknown/)
  assert.equal(f.fresh(id).messages[0].state, 'unknown')
  await assert.rejects(f.perform(id, 'guide', { messageId }), /conflict/)
  assert.equal(f.host.calls.filter(args => args[1] === 'send').length, 1)
  const accepted = await ask('aceite', 'revisao')
  await assert.rejects(ask('aceite', 'revisao'), /limit/)
  f.host.failSend = false
  await f.perform(id, 'guide', accepted)
  assert.equal(f.fresh(id).messages[1].state, 'sent')
})

test('revogar comunicação da origem invalida pergunta já enfileirada', async t => {
  const f=await fixture(t,d=>{d.profiles.find(p=>p.id==='qa-engineer').communication=['reviewer']})
  const id=await f.begin({local:true})
  await f.report(id,'plano'); f.approve(id); await f.prepare(id); await f.throughFreeze(id)
  await f.start(id,'aceite'); await f.start(id,'revisao')
  const message=await f.perform(id,'ask',{fromStep:'aceite',stepId:'revisao',version:f.fresh(id).version,
    requestId:randomUUID(),note:'Confira o contrato.'})
  const domain=f.store.domain(f.domain.id)
  domain.profiles.find(p=>p.id==='qa-engineer').communication=[]
  f.store.saveDomain(domain,randomUUID())
  await assert.rejects(f.perform(id,'guide',message),/revoked/)
  assert.equal(f.host.calls.filter(args=>args[1]==='send').length,0)
})

test('parecer usa checkout fixado e mudança posterior impede aceitar seu resultado',async t=>{
  const f=await fixture(t)
  const id=await f.begin({local:true})
  await f.report(id,'plano'); f.approve(id); await f.prepare(id); await f.throughFreeze(id)
  await assert.rejects(f.perform(id,'start',{stepId:'revisao',version:f.fresh(id).version,workspace:'/tmp/outro-checkout'}),/changed/)
  await f.perform(id,'start',{stepId:'revisao',version:f.fresh(id).version})
  assert.equal(attempt(f.fresh(id),'revisao').workspace,'/tmp/worker-api')
  f.host.revision=altSha
  await assert.rejects(f.observe(id,'revisao',{input:{revision:f.fresh(id).revision}}))
  assert.equal(task(f.fresh(id),'revisao').state,'running')
  f.host.revision=sha
  await f.observe(id,'revisao',{input:{revision:f.fresh(id).revision}})
  assert.equal(task(f.fresh(id),'revisao').state,'done')
})

test('Home recebe consulta, plano e entrega sem duplicar item, execução ou Run', async t => {
  for (const stage of ['consulta', 'plano', 'entrega']) {
    const f = await fixture(t)
    const input = { number: 41, demand: { stage, title: 'Conferir Atlas' } }
    const receive = () => f.perform('-', 'intake', input)
    const attempts = await Promise.allSettled([receive(), receive()])
    assert.ok(attempts.some(a => a.status === 'fulfilled'))
    for (const a of attempts) if (a.status === 'rejected') assert.match(a.reason.message, /conflict/)
    const job = await receive()
    assert.equal(job.item.uid, 'item-fixture')
    assert.equal(job.intake.kind, stage === 'plano' ? 'planejamento' : stage)
    assert.deepEqual(job.request.repos, ['api'])
    assert.equal(f.host.runs.size, 1)
    assert.equal(f.host.dispatches.length, 0)
    assert.equal(f.store.jobs(f.domain.id).length, 1)
    assert.equal(f.fresh(job.id).version, job.version)
    if (stage === 'consulta') {
      await f.report(job.id, 'responder')
      assert.equal((await receive()).state, 'done')
      assert.equal(f.host.runs.size, 1)
    }
  }
})

test('o diagnóstico pelo chat só lê: aponta o que a equipe decidiu sem perceber e não toca no Orca', async t => {
  const f = await fixture(t)
  const report = await f.perform('-', 'doctor')
  assert.deepEqual(Object.keys(report), ['summary', 'skipped', 'text'])
  assert.equal(report.summary.error, 0)
  assert.deepEqual(report.skipped, [])
  assert.match(report.text, /ATENÇÃO · .+ pede escrita e .+ não tem/)
  assert.match(report.text, /correção: Manter como está/)
  assert.deepEqual(f.host.calls, [])
  assert.equal(f.store.domain(f.domain.id).revision, f.domain.revision)
})

test('Ajuda Legion funciona em aba paralela sem consultar o Orca ou criar trabalho', async t => {
  const f = await fixture(t)
  f.host.home = false
  const help = await f.perform('-', 'help')
  assert.deepEqual(Object.keys(help), ['text'])
  for (const term of ['Consulta:', 'Plano:', 'Entrega:', 'status', 'aba Home', 'Fluxo']) {
    assert.ok(help.text.includes(term), term)
  }
  assert.deepEqual(f.host.calls, [])
  assert.equal(f.store.jobs(f.domain.id).length, 0)
  assert.equal(f.host.runs.size, 0)
})

test('triagem, Home lateral e identidade da Run impedem avanço indevido', async t => {
  const f = await fixture(t)
  assert.deepEqual((await f.perform('-', 'intake', { demand: { repos: ['fora'] } })).gaps,
    ['etapa', 'objetivo', 'projetos'])
  const input = { number: 41, demand: demand({ stage: 'consulta' }) }
  f.host.home = false
  await assert.rejects(f.perform('-', 'intake', input), /binding/)
  await assert.rejects(f.create(), /binding/)
  f.host.home = true
  await assert.rejects(f.perform('-', 'intake', { ...input, number: 40 }), /binding/)
  assert.equal(f.store.jobs(f.domain.id).length, 0)
  const job = await f.perform('-', 'intake', input)
  f.host.runs.get(job.runId).objective = 'Outra demanda'
  await assert.rejects(f.report(job.id, 'responder'), /binding/)
  assert.equal(f.fresh(job.id).version, job.version)
})

test('pergunta de escopo aparece no Fluxo, segura as etapas e a resposta chega ao Planner', async t => {
  const f = await fixture(t)
  const { id, state } = await f.perform('-', 'intake', { number: 41, demand: demand() })
  assert.equal(state, 'running')
  const question = 'Só minor e patch ou também majors?'
  const clarify = patch => f.perform(id, 'clarify', { requestId: randomUUID(), version: f.fresh(id).version, ...patch })
  await assert.rejects(clarify({ answer: 'Minor' }), /conflict/)
  await assert.rejects(clarify({ question, answer: 'Minor' }), /conflict/)
  await assert.rejects(clarify({ question: ' ' }), /setup/)
  const input = { requestId: randomUUID(), version: f.fresh(id).version, question }
  const asked = await f.perform(id, 'clarify', input)
  assert.equal(asked.state, 'decision')
  assert.deepEqual(await f.perform(id, 'clarify', input), asked)
  assert.deepEqual(jobSummary(f.fresh(id)).decisions, [question])
  assert.equal(counts(f.store, f.domain.id).decisions, 1)
  assert.equal((await f.perform(id, 'show')).clarification, question)
  await assert.rejects(clarify({ question }), /conflict/)
  await assert.rejects(f.start(id, 'plano'), /conflict/)
  f.action(id, 'pause')
  await assert.rejects(clarify({ answer: 'Minor' }), /conflict/)
  f.action(id, 'resume')
  assert.equal(f.fresh(id).state, 'decision')
  assert.equal((await clarify({ answer: 'Só minor e patch' })).state, 'running')
  assert.deepEqual(f.fresh(id).request.clarifications, [{ question, answer: 'Só minor e patch' }])
  assert.equal(f.fresh(id).clarification, undefined)
  await f.start(id, 'plano')
  assert.match(f.host.preparations.at(-1).task, /Só minor e patch/)
  // Com a etapa em curso a pergunta ainda aparece no Fluxo, e a resposta não mexe na demanda já combinada.
  const later = 'Concluo por aqui ou abro outra entrega?'
  assert.equal((await clarify({ question: later })).state, 'decision')
  assert.deepEqual(jobSummary(f.fresh(id)).decisions, [later])
  assert.equal(counts(f.store, f.domain.id).decisions, 1)
  await assert.rejects(clarify({ question }), /conflict/)
  const request = structuredClone(f.fresh(id).request)
  assert.equal((await clarify({ answer: 'Por aqui' })).state, 'running')
  assert.deepEqual(f.fresh(id).request, request)
  assert.deepEqual((await f.perform(id, 'show')).clarifications, [{ question: later, answer: 'Por aqui' }])
  assert.equal(f.fresh(id).gate, undefined)
})

test('intake aceita critérios de aceite em lista', async t => {
  const f = await fixture(t)
  const receive = criteria => f.perform('-', 'intake', { number: 41, demand: demand({ criteria }) })
  await assert.rejects(receive(['CI verde', 3]), /setup/)
  assert.equal((await receive(['CI verde', 'Sem majors'])).request.criteria, '- CI verde\n- Sem majors')
})

test('pergunta de escopo também segura a etapa do orquestrador', async t => {
  const f = await fixture(t)
  const { id } = await f.perform('-', 'intake', { number: 41, demand: demand({ routeId: 'dependencias' }) })
  await f.perform(id, 'clarify', { requestId: randomUUID(), version: f.fresh(id).version, question: 'Qual escopo?' })
  await assert.rejects(f.report(id, 'plano'), /conflict/)
  await f.perform(id, 'clarify', { requestId: randomUUID(), version: f.fresh(id).version, answer: 'Só segurança' })
  await f.report(id, 'plano')
  assert.equal(f.fresh(id).decisions.at(-1).state, 'open')
})

test('perda do recibo no intake preserva a reserva e exige reconciliação exata', async t => {
  const f = await fixture(t)
  f.host.failRun = true
  const input = { number: 41, demand: demand({ stage: 'consulta' }) }
  await assert.rejects(f.perform('-', 'intake', input), /unknown/)
  const job = await f.perform('-', 'intake', input)
  assert.equal(job.bindingReceipt, 'run-receipt')
  assert.equal(job.state, 'unknown')
  const [runId] = f.host.runs.keys()
  await f.perform(job.id, 'recover', { runId })
  assert.equal((await f.perform('-', 'intake', input)).runId, runId)
  assert.equal(f.host.runs.size, 1)
})

test('sessão local normalizada exige exatamente um Home próprio e aberto', async () => {
  const { ownChat } = await import('../plugin/runtime.mjs')
  const id = randomUUID()
  const current = { self: true, home: true, homeOf: 'owner', id }
  const resolve = chats => ownChat(async args => args[1] === 'chats' ? { chats } : { botId: 'lead' },
    { botId: 'lead', domainId: 'team', chatId: 'chat:' + id, versionedPlanning: true })
  for (const key of [id, 'chat:' + id, 'orca_session_id:' + id.toUpperCase(), 'chat:orca_session_id:' + id]) {
    assert.equal(await resolve([{ ...current, id: key }]), id)
  }
  for (const patch of [{ hostId: 'remote' }, { closed: true }, { homeOf: 'bot' }, { id: 'chat:chat:' + id }]) {
    await assert.rejects(resolve([{ ...current, ...patch }]), /binding/)
  }
  await assert.rejects(resolve([current, current]), /binding/)
  // A job bound by an older release keeps working from its own non-Home chat.
  const legacy = ownChat(async args => args[1] === 'chats' ? { chats: [{ ...current, home: false }] } : { botId: 'lead' },
    { botId: 'lead', domainId: 'team', chatId: 'chat:' + id })
  assert.equal(await legacy, id)
})

test('criação concorrente reserva uma vez sem persistir o texto do chat e reconcilia item sem reenvio', async t => {
  for (const lost of [true, false]) {
    const f = await fixture(t)
    const original = f.options.call
    let added = 0
    let shortened = false
    f.options.call = async args => {
      if (args[0] === 'agent') return {
        orcaSessionId: f.host.chatId, kind: 'chat', source: 'chat', limited: true,
        entries: [{ kind: 'message', role: 'user', text: 'Texto particular da conversa', shortened }],
      }
      if (args[2] !== 'add') return original(args)
      added++
      if (lost) throw new Error('unknown')
      return { item: { number: 41 } }
    }
    const input = { newItem: true, demand: demand({ stage: 'consulta' }) }
    const receive = () => f.perform('-', 'intake', input)
    await Promise.allSettled([receive(), receive()])
    if (lost) await assert.rejects(receive(), /unknown/)
    else assert.equal((await receive()).item.number, 41)
    const job = await f.perform('-', 'intake', { number: 41, demand: input.demand })
    assert.equal(added, 1)
    assert.equal(f.host.runs.size, 1)
    assert.doesNotMatch(JSON.stringify([job, f.store.db.prepare('SELECT * FROM flags').all()]), /Texto particular/)
    shortened = true
    await assert.rejects(receive(), /history/)
  }
})

test('pedido com testes entra mesmo sem escrita no QA e mesmo depois de muitos comandos do bot', async t => {
  const f = await fixture(t)
  const original = f.options.call
  const busy = Array.from({ length: 60 }, () => ({ kind: 'tool', name: 'Bash', state: 'completed' }))
  f.options.call = async args => {
    if (args[0] === 'agent') return { orcaSessionId: f.host.chatId, kind: 'chat', source: 'chat', limited: true,
      entries: [{ kind: 'message', role: 'user', text: 'Conte os convites pendentes. Inclua testes.' }, ...busy].slice(-args.at(-1)) }
    return args[2] === 'add' ? { item: { number: 41 } } : original(args)
  }
  const job = await f.perform('-', 'intake', { newItem: true, demand: demand({ tests: true, criteria: 'Conta sem resposta' }) })
  assert.equal(job.state, 'running')
  assert.equal(job.request.tests, false)
  assert.match(job.request.criteria, /^Conta sem resposta\n- Os testes que faltam ficam com quem implementa/)
  assert.ok(!job.steps.some(step => step.id === 'automatizar-testes'))

  const writer = await fixture(t, base => {
    base.profiles.find(p => p.id === 'qa-engineer').permissions = { write: true, paths: ['test'] }
  })
  const kept = await writer.perform('-', 'intake', { number: 41, demand: demand({ tests: true }) })
  assert.equal(kept.request.tests, true)
  assert.ok(kept.steps.some(step => step.id === 'automatizar-testes'))
})

test('intake repete a criação após recusa definida e abre outro item quando o anterior foi concluído', async t => {
  const f = await fixture(t)
  const original = f.options.call
  let added = 0
  let refuse = true
  let closed = false
  f.options.call = async args => {
    if (args[0] === 'agent') return {
      orcaSessionId: f.host.chatId, kind: 'chat', source: 'chat', limited: true,
      entries: [{ kind: 'message', role: 'user', text: 'Corrigir o login' }],
    }
    if (args[2] === 'show' && args[3] === '40' && closed) return { item: { number: 40, status: 'done' } }
    if (args[2] !== 'add') return original(args)
    added++
    if (refuse) {
      refuse = false
      throw Object.assign(new Error('unknown'), { refused: true })
    }
    return { item: { number: added === 2 ? 40 : 41 } }
  }
  const input = { newItem: true, demand: demand({ stage: 'consulta' }) }
  await assert.rejects(f.perform('-', 'intake', input), /unknown/)
  // The refused add left nothing behind, so the next intake adds again. Item 40 is not the fixture's.
  await assert.rejects(f.perform('-', 'intake', input), /binding/)
  assert.equal(added, 2)
  closed = true
  const job = await f.perform('-', 'intake', input)
  assert.equal(job.item.number, 41)
  assert.equal(added, 3)
})

test('revisão documental exige o Home, a Run e a versão da execução', async t => {
  const f = await fixture(t)
  const id = await f.begin({ stage: 'plano', local: true })
  await f.report(id, 'plano')
  const read = revision => f.perform(id, 'review', { action: 'read', revision, kind: 'plan' })
  assert.equal(await read(1), '# Plano da fixture')
  await assert.rejects(read(2), /changed/)
  await assert.rejects(f.perform(id, 'review', { action: 'approve', source: 'Sim' }), /setup/)
  f.host.home = false
  await assert.rejects(read(1), /binding/)
  f.host.home = true
  f.host.runs.clear()
  await assert.rejects(read(1), /binding/)
})

test('o resultado gravado no checkout é congelado para QA e revisão', async t => {
  const { project, checkout } = await gitProject(t, 'guest-search')
  const f = await fixture(t, domain => { domain.workspace = join(project.path, '..') })
  Object.assign(f.options, { resolve: resolveWorkspace, revisions: undefined })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id,{api:checkout})
  const start = stepId => f.perform(id, 'start', { stepId, version: f.fresh(id).version, workspace: checkout })
  await start('implementar')
  const edit = { path: 'search.mjs', content: 'export const matches = (a, b) => a === b\n' }
  await writeFile(join(checkout, edit.path), edit.content)
  await f.observe(id, 'implementar')
  await assert.rejects(readFile(join(project.path, edit.path)), { code: 'ENOENT' })
  await assert.rejects(f.observe(id, 'implementar'), /conflict/)
  const { revision, repositoryRevisions } = f.fresh(id)
  assert.ok(revision)
  for (const step of ['aceite', 'revisao']) {
    await start(step)
    assert.equal(f.host.preparations.at(-1).frozen.fingerprint, repositoryRevisions.api.fingerprint)
  }
  for (const step of ['aceite', 'revisao']) await f.observe(id, step, { input: { revision } })
  await f.report(id, 'verificar', { revision, documentation: true, ci: true })
  assert.equal(f.fresh(id).gate, 'publication')
  assert.equal(f.fresh(id).state, 'decision')
})

test('entrega gerenciada exige branches e revisão humana da versão atual antes de publicar', async t => {
  const f = await fixture(t)
  const id = await f.begin({local:true})
  await f.report(id,'plano')
  f.approve(id)
  await assert.rejects(f.start(id,'implementar'),/conflict/)
  await f.prepare(id)
  const file = {repo:'api',path:'src/app.ts'}
  let diff = '+x'
  const same = {repo:'api',path:'src/igual.ts'}
  const ops = {
    inspectRepo: async () => ({head:sha,tree:sha,files:[{path:file.path,diff},{path:same.path,diff:'+igual'}]}),
    commitRepo: async () => ({tree:sha,head:altSha}),
    branchHead: async () => f.fresh(id).publication.repos[0].committed?.head ?? sha,
  }
  const send = (action,payload)=>f.publication(id,action,payload,{ops,verify:async j=>assert.ok(j.revision)})
  async function round(hash) {
    await f.throughFreeze(id,hash)
    const {revision} = f.fresh(id)
    for (const step of ['aceite','revisao']) await f.complete(id,step,{input:{revision}})
    await f.report(id,'verificar',{revision,ci:true,documentation:true})
    assert.equal(f.fresh(id).gate,'publication')
    await send('inspect')
    // Só o arquivo que mudou volta a pedir leitura.
    assert.deepEqual(f.fresh(id).publication.seen,f.fresh(id).reviewRounds ? [same] : [])
    if (!f.fresh(id).reviewRounds) await send('seen',{...same,seen:true})
    await assert.rejects(send('approve'),/reviews/)
    await send('seen',{...file,seen:true})
  }
  await round(sha)
  await send('comment',{...file,line:2,text:'Engano'})
  await assert.rejects(send('uncomment',{id:'outro'}),/changed/)
  await send('uncomment',{id:f.fresh(id).publication.comments[0].id})
  assert.deepEqual(f.fresh(id).publication.comments,[])
  await send('comment',{...file,line:1,text:'Ajustar limite'})
  await send('adjust',{note:'Rever o limite'})
  assert.equal(f.fresh(id).revision,'')
  assert.equal(f.fresh(id).reviewRounds[0].comments[0].text,'Ajustar limite')
  diff = '+y'
  await round(altSha)
  await send('seen',{...file,seen:false})
  await assert.rejects(send('approve'),/reviews/)
  await send('seen',{...file,seen:true})
  await assert.rejects(f.publication(id,'approve',{}, {verify:async()=>{throw Error('changed')}}),/changed/)
  await send('approve')
  assert.equal(f.fresh(id).publication.phase,'commit')
  await assert.rejects(send('push'),/permission/)

  // Aprovar não tranca a entrega: depois do commit, a pessoa ainda edita ou pede ajustes.
  await assert.rejects(send('seen',{...file,seen:false}),/permission/)
  inJob(f.store,f.domain.id,id,row => { row.publication.phase = 'push'; row.publication.repos[0].committed = {head:altSha,tree:sha} })
  await send('comment',{...file,line:3,text:'Conferir o texto'})
  await send('edited')
  const edited = f.fresh(id)
  assert.equal(edited.publication,undefined)
  assert.equal(edited.branchBindings.api.head,altSha)
  assert.equal(edited.nodes.find(n => n.id === 'implementar').state,'done')
  assert.equal(edited.nodes.find(n => n.id === 'fixar-revisao').state,'ready')
  assert.equal(edited.nodes.find(n => n.id === 'revisao').state,'pending')
  diff = '+z'
  f.host.revision = altSha
  await settleRevision(f.store, f.domain.id, id, f.options)
  const {revision} = f.fresh(id)
  for (const step of ['aceite','revisao']) await f.complete(id,step,{input:{revision}})
  await f.report(id,'verificar',{revision,ci:true,documentation:true})
  await send('inspect')
  assert.equal(f.fresh(id).publication.comments[0].text,'Conferir o texto')
  assert.deepEqual(f.fresh(id).publication.seen,[same])
  await send('seen',{...file,seen:true})
  await send('approve')
  await send('adjust',{note:'Trocar o nome'})
  assert.equal(f.fresh(id).nodes.find(n => n.id === 'implementar').state,'ready')

  // Com o PR criado, os ajustes passam a ser feitos nele.
  inJob(f.store,f.domain.id,id,row => {
    row.gate = 'publication'
    row.state = 'decision'
    row.revision = 'r'
    row.publication = {phase:'pr',revision:'r',seen:[],comments:[],repos:[{repo:'api',files:[{path:file.path,diff}],receipt:{number:1}}]}
  })
  await assert.rejects(send('adjust',{note:'Tarde'}),/permission/)
  await assert.rejects(send('edited'),/permission/)
})

const briefOf = (host, index = -1) => JSON.parse(host.preparations.at(index).task.split('--- DADOS ---\n')[1].split('\n--- FIM ---')[0])

test('correção leva os vetos da rodada ao Developer e os pareceres seguintes avaliam às cegas', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true }, { legacy: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  // Nenhum verificador recebe o relato do Developer: só o resultado das dependências.
  const qa = briefOf(f.host, -2)
  const review = briefOf(f.host, -1)
  assert.deepEqual(qa.dependencies, [{ id: 'fixar-revisao', outcome: 'passed' }])
  assert.equal(qa.authorClaims, undefined)
  assert.equal(review.authorClaims[0].claim, 'Revisão fixada pelo Legion.\nSem impacto na documentação: Nenhum texto público mudou.')
  const previous = f.fresh(id).revision
  await f.observe(id, 'aceite', { input: { revision: previous } })
  await f.observe(id, 'revisao', { input: { outcome: 'rejected', revision: previous, summary: 'P1: o parser aceita evento duplicado.' } })
  f.action(id, 'retry', { stepId: 'revisao', note: 'Corrija o achado do Reviewer.' })
  const reopened = f.fresh(id)
  assert.deepEqual(reopened.findings.items.map(item => [item.stepId, item.summary]),
    [['revisao', 'P1: o parser aceita evento duplicado.']])
  await f.start(id, 'implementar')
  const fix = briefOf(f.host)
  assert.equal(fix.findings[0].summary, 'P1: o parser aceita evento duplicado.')
  assert.equal(fix.findings[0].revision, previous)
  f.host.revision = altSha
  await f.observe(id, 'implementar')
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const blindQa = briefOf(f.host, -2)
  const recheck = briefOf(f.host, -1)
  // O QA não vê o veto do Reviewer nem a nota escrita para ele. O Reviewer reconfere o próprio achado.
  assert.equal(blindQa.findings, undefined)
  assert.equal(blindQa.previousFinding, undefined)
  assert.deepEqual(blindQa.feedback, [])
  assert.equal(recheck.previousFinding[0].summary, 'P1: o parser aceita evento duplicado.')
  assert.equal(recheck.feedback.at(-1).message, 'Corrija o achado do Reviewer.')
})

test('a pessoa desempata um veto: contesta uma vez na mesma revisão ou dispensa com justificativa', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true }, { legacy: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.start(id, 'revisao')
  const revision = f.fresh(id).revision
  await f.observe(id, 'aceite', { input: { revision } })
  assert.throws(() => f.action(id, 'waive', { stepId: 'aceite', note: 'Sem veto' }), /conflict/)
  await f.observe(id, 'revisao', { input: { outcome: 'rejected', revision, summary: 'P2: nome de variável confuso.' } })
  assert.throws(() => f.action(id, 'contest', { stepId: 'revisao' }), /setup/)
  assert.throws(() => f.action(id, 'contest', { stepId: 'revisao', note: 'x', source: 'chat' }), /permission/)
  f.action(id, 'contest', { stepId: 'revisao', note: 'O nome segue o contrato público da API.' })
  const contested = f.fresh(id)
  // A contestação não toca a implementação: mesma revisão, só o parecer contestado volta.
  assert.equal(contested.revision, revision)
  assert.equal(task(contested, 'aceite').result.outcome, 'passed')
  assert.equal(task(contested, 'revisao').state, 'ready')
  await f.start(id, 'revisao')
  const brief = briefOf(f.host)
  assert.equal(brief.contest.argument, 'O nome segue o contrato público da API.')
  assert.equal(brief.contest.finding, 'P2: nome de variável confuso.')
  await f.observe(id, 'revisao', { input: { outcome: 'rejected', revision, summary: 'P2 mantido.' } })
  assert.throws(() => f.action(id, 'contest', { stepId: 'revisao', note: 'De novo' }), /limit/)
  assert.throws(() => f.action(id, 'waive', { stepId: 'revisao' }), /setup/)
  f.action(id, 'waive', { stepId: 'revisao', note: 'Nome fixado pelo contrato v2. Risco aceito.' })
  const waived = task(f.fresh(id), 'revisao')
  assert.equal(waived.state, 'done')
  assert.equal(waived.result.outcome, 'waived')
  assert.equal(waived.result.waiver.finding, 'P2 mantido.')
  await f.report(id, 'verificar', { revision, ci: true, documentation: true })
  assert.equal(f.fresh(id).state, 'done')
})

test('o plano pode ajustar etapas condicionais e a aprovação humana cobre o grafo ajustado', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true }, { legacy: true })
  assert.equal(task(f.fresh(id), 'documentar'), undefined)
  await assert.rejects(f.report(id, 'plano', { routeAdjustments: { docs: true } }), /setup/)
  await assert.rejects(f.report(id, 'plano', { routeAdjustments: { ux: true, reason: 'Pre-plano' } }), /setup/)
  // A automação pelo QA exige escrita autorizada no perfil.
  await assert.rejects(f.report(id, 'plano', { routeAdjustments: { tests: true, reason: 'Faltam testes' } }), /route/)
  await f.report(id, 'plano', { routeAdjustments: { docs: true, reason: 'O contrato público muda.' } })
  const adjusted = f.fresh(id)
  assert.equal(adjusted.request.docs, true)
  assert.equal(task(adjusted, 'documentar').state, 'pending')
  assert.equal(task(adjusted, 'plano').state, 'done')
  const decision = adjusted.decisions.at(-1)
  assert.deepEqual(decision.routeChange.changes, [{ key: 'docs', from: false, to: true }])
  assert.ok(adjusted.events.some(e => e.kind === 'route-adjusted'))
  f.approve(id)
  assert.equal(task(f.fresh(id), 'implementar').state, 'ready')
})

test('o plano define a ordem entre projetos e a aprovação mostra a mudança', async t => {
  const f = await fixture(t, base => { base.repos = ['api', 'site'] })
  const id = await f.begin({ repos: ['site', 'api'] }, { legacy: true })
  const first = (job, repo) => job.nodes.find(n => n.originId === 'implementar' && n.repo === repo)
  assert.ok(!first(f.fresh(id), 'site').deps.includes(first(f.fresh(id), 'api').id))
  // Com mais de um projeto, quem planeja é o Planner.
  await f.start(id, 'plano')
  await assert.rejects(f.observe(id, 'plano', { input: { routeAdjustments: { sequence: ['api'], reason: 'Só um' } } }), /setup/)
  await assert.rejects(f.observe(id, 'plano', { input: { routeAdjustments: { sequence: ['api', 'outro'], reason: 'Fora da demanda' } } }), /setup/)
  await f.observe(id, 'plano', { input: { routeAdjustments: { sequence: ['api', 'site'], reason: 'O site usa o contrato novo.' } } })
  const adjusted = f.fresh(id)
  assert.deepEqual(adjusted.request.sequence, ['api', 'site'])
  assert.deepEqual(adjusted.decisions.at(-1).routeChange.changes, [{ key: 'sequence', from: [], to: ['api', 'site'] }])
  f.approve(id)
  assert.equal(first(f.fresh(id), 'api').state, 'ready')
  assert.equal(first(f.fresh(id), 'site').state, 'pending')
})

test('dois workers do mesmo perfil trabalham ao mesmo tempo, um em cada projeto', async t => {
  const f = await fixture(t, base => { base.repos = ['api', 'site'] })
  const id = await f.begin({ repos: ['api', 'site'] }, { legacy: true })
  await f.complete(id, 'plano')
  f.approve(id)
  const node = repo => f.fresh(id).nodes.find(n => n.originId === 'implementar' && n.repo === repo)
  const start = (repo, workspace) => f.perform(id, 'start', { stepId: node(repo).id, version: f.fresh(id).version, repo, workspace })
  await start('api', '/tmp/worker-api')
  // Uma recusa por recurso ocupado não derruba quem já está trabalhando.
  await assert.rejects(start('site', '/tmp/worker-api'), /busySessions|binding|changed/)
  assert.equal(node('api').state, 'running')
  await start('site', '/tmp/worker-site')
  assert.deepEqual(['api', 'site'].map(repo => node(repo).state), ['running', 'running'])
  await f.observe(id, node('site').id)
  assert.deepEqual(['api', 'site'].map(repo => node(repo).state), ['running', 'done'])
})

test('rota de manutenção exige o scanner rodado de novo na revisão final', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true, routeId: 'dependencias', experiment: 'braco-legion' }, { legacy: true })
  const job = f.fresh(id)
  assert.equal(job.route, 'Manutenção · dependências')
  assert.deepEqual(job.requiredEvidence, ['scanner'])
  assert.equal(job.request.experiment, 'braco-legion')
  assert.equal(task(job, 'planejar-qa'), undefined)
  await f.report(id, 'plano')
  f.approve(id)
  await f.throughFreeze(id)
  const revision = f.fresh(id).revision
  for (const stepId of ['aceite', 'revisao']) await f.complete(id, stepId, { input: { revision } })
  await assert.rejects(f.report(id, 'verificar', { revision, ci: true, documentation: true }), /changed/)
  await f.report(id, 'verificar', { revision, ci: true, documentation: true, scanner: true })
  assert.equal(f.fresh(id).state, 'done')
})

async function panelRequest(t, { lost = false } = {}) {
  const f = await fixture(t)
  const { id, version } = createExecution(f.store, {
    domainId: f.domain.id, domainRevision: f.domain.revision, source: 'panel',
    demand: demand({ stage: 'consulta' }), requestId: randomUUID(),
  }, { versionedPlanning: true })
  const original = f.options.call
  let adds = 0
  f.options.call = async args => {
    if (args[2] !== 'add') return original(args)
    adds++
    assert.equal(option(args, '--title'), 'Processar eventos')
    if (lost) throw new Error('unknown')
    return { item: { number: 41 } }
  }
  const authorize = patch => f.store.setFlag(`panel-start:${id}:${version}`, {
    v: 1, source: 'panel', intent: 'begin', domainId: f.domain.id, jobId: id,
    version, domainRevision: f.domain.revision, botId: f.domain.botId, chatId: f.host.chatId, ...patch,
  })
  return { ...f, id, authorize, adds: () => adds, submit: () => f.perform(id, 'begin') }
}

test('início do painel exige intenção da versão e do Home exatos antes de criar item', async t => {
  const f = await panelRequest(t)
  await assert.rejects(f.submit(), /binding/)
  for (const patch of [{ botId: 'other' }, { chatId: 'other' }, { jobId: 'other' }, { version: 7 },
    { domainRevision: 0 }, { domainId: 'other' }, { intent: 'wake' }, { source: 'chat' }]) {
    f.authorize(patch)
    await assert.rejects(f.submit(), /binding/)
  }
  f.authorize()
  f.host.home = false
  await assert.rejects(f.submit(), /binding/)
  assert.equal(f.adds(), 0)
  assert.equal(f.host.runs.size, 0)
})

test('editar a equipe mantém o bind manual da fila e recusa o início antigo do painel', async t => {
  const f = await panelRequest(t)
  f.authorize()
  const edited = f.store.saveDomain({ ...f.store.domain(f.domain.id) }, randomUUID())
  assert.equal(edited.revision, f.domain.revision + 1)
  await assert.rejects(f.submit(), /binding/)
  assert.equal(f.adds(), 0)
  const bound = await f.perform(f.id, 'bind', { number: 41 })
  assert.equal(bound.state, 'running')
  assert.equal(f.fresh(f.id).domainRevision, f.domain.revision)
})

test('inícios concorrentes e replay após fechamento usam um item e uma Run na mesma entrega', async t => {
  const f = await panelRequest(t)
  f.authorize()
  const attempts = await Promise.allSettled([f.submit(), f.submit()])
  assert.ok(attempts.some(row => row.status === 'fulfilled'))
  const result = await f.submit()
  assert.equal(result.id, f.id)
  assert.equal(result.item.number, 41)
  assert.equal(result.state, 'running')
  await f.report(f.id, 'responder')
  assert.equal((await f.submit()).state, 'done')
  assert.equal(f.adds(), 1)
  assert.equal(f.host.runs.size, 1)
  assert.equal(f.store.jobs(f.domain.id, { closed: true }).length, 1)
  assert.equal(f.store.jobs(f.domain.id).length, 0)
})

test('resposta perdida na criação do item ou da Run não repete o efeito externo', async t => {
  for (const lost of [true, false]) {
    const f = await panelRequest(t, { lost })
    f.authorize()
    f.host.failRun = !lost
    await assert.rejects(f.submit(), /unknown/)
    if (lost) await assert.rejects(f.submit(), /unknown/)
    else assert.equal((await f.submit()).state, 'unknown')
    assert.equal(f.adds(), 1)
    assert.equal(f.host.runs.size, lost ? 0 : 1)
  }
})

test('da dúvida ao merge: a resposta vira critério, a prova é por critério e o PR volta para correção', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  const spec = '# Cupom\n\n### R1 · Cupom\n- **R1.1** O total diminui.\n\n## Perguntas\n- [ ] Q1 Vale para o frete?\n  - Só produtos → R1.2 Vale só para os produtos.\n  - Tudo → R1.2 Vale para tudo.\n'
  await f.report(id, 'plano', { documents: { spec, plan: '# Plano' } })
  assert.equal(jobSummary(f.fresh(id)).questions, 1)
  assert.throws(() => f.approve(id), /questions/)
  const answer = (patch = {}) => answerSpec(f.store, { domainId: f.domain.id, jobId: id, version: f.fresh(id).version, revision: 1, questionId: 'Q1', choice: 0, requestId: randomUUID(), ...patch })
  assert.throws(() => answer({ version: 1 }), /changed/)
  assert.throws(() => answer({ questionId: 'Q2' }), /changed/)
  const first = f.fresh(id).decisions.at(-1)
  assert.equal(answer().revision, 2)
  assert.throws(() => answer({ revision: 2 }), /changed/)
  let job = f.fresh(id)
  assert.match(documentBody(f.store, { domainId: f.domain.id, jobId: id, revision: 2, kind: 'spec' }), /- \*\*R1\.2\*\* Vale só para os produtos\./)
  assert.equal(job.decisions.find(row => row.id === first.id).state, 'obsolete')
  assert.equal(job.decisions.at(-1).documentRevision, 2)
  f.approve(id)
  await f.prepare(id)
  const proof = state => ['R1.1', 'R1.2'].map(key => ({ id: key, state, ...(state === 'done' ? { files: ['src/' + key + '.ts'] } : { evidence: 'teste ' + key }) }))
  const ops = {
    inspectRepo: async () => ({ head: sha, tree: sha, pending: ['src/a.ts'], files: [{ path: 'src/a.ts', diff: '+x' }], groups: [{ paths: ['src/a.ts'], message: 'A' }], pr: { title: 'A', summary: 'S', body: 'S', draft: false } }),
    branchHead: async () => altSha, commitRepo: async () => ({ tree: sha, head: altSha }), pushRepo: async ({ head }) => ({ head }),
    createPR: async ({ head }) => { created++; return { url: 'https://github.com/example/test/pull/7', number: 7, head } },
  }
  let created = 0
  const send = (action, payload) => f.publication(id, action, payload, { ops, verify: async () => {} })
  async function round(target) {
    f.host.revision = target
    await f.start(id, 'implementar')
    assert.deepEqual(f.host.preparations.at(-1).criteria, { role: 'build', ids: ['R1.1', 'R1.2'] })
    await f.observe(id, 'implementar', { report: { criteria: { criteria: proof('done') } } })
    const { revision } = f.fresh(id)
    await f.start(id, 'aceite')
    assert.equal(f.host.preparations.at(-1).criteria.role, 'prove')
    await f.observe(id, 'aceite', { input: { revision }, report: { criteria: { criteria: proof('passed') } } })
    await f.complete(id, 'revisao', { input: { revision } })
    await f.report(id, 'verificar', { revision, ci: true, documentation: true })
    assert.equal(coverageOf(f.fresh(id)).proven, 2)
    await send('inspect')
    if (!f.fresh(id).publication.seen.length) await send('seen', { repo: 'api', path: 'src/a.ts', seen: true })
    await send('approve')
    const repos = f.fresh(id).publication.repos.map(({ repo, groups, pr }) => ({ repo, groups, pr }))
    await send('commit', { repos })
    await send('push')
    return repos
  }
  await send('pr', { repos: await round(sha) })
  assert.equal(f.fresh(id).gate, 'merge')
  assert.equal(f.fresh(id).state, 'running')

  const thread = { id: 't1', isResolved: false, path: 'src/a.ts', line: 1, first: { nodes: [{ body: 'Diga o dia.', author: { login: 'pessoa' } }] }, comments: { nodes: [{ body: 'Diga o dia.', createdAt: '2026-01-02T00:00:00Z' }] } }
  let row = { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: altSha, reviewThreads: { nodes: [thread] } }
  let reads = 0, fail = false
  const done = []
  const watch = () => createFollower(() => f.store, { interval: 3600000, onDone: value => { done.push(value.id) },
    read: async (job, target) => {
      reads++; if (fail) throw new Error('rede')
      const pull = parsePull(target.receipt.url, row)
      // A merged fixture includes provider evidence; a raw state label is insufficient.
      return row.state !== 'MERGED' ? pull : { ...pull, identity: pullIdentity(target.receipt.url), mergeCommit: sha,
        testedHead: altSha, baseRef: job.branchBindings[target.repo].base,
        reading: { complete: true, stable: true }, review: { complete: true },
        checks: { ...pull.checks, complete: true, policyKnown: true, satisfied: true } }
    } })
  const look = async () => { const follower = watch(); await follower.tick(); follower.dispose() }
  await look()
  job = f.fresh(id)
  assert.equal(job.state, 'decision')
  assert.equal(jobSummary(job).follow, 'comments')
  const nextAction = await f.perform(id, 'continue')
  assert.equal(nextAction.next, 'person')
  assert.equal(nextAction.gate, 'merge')
  // Sem novidade, a versão não anda; sem rede, a última leitura fica e o erro aparece.
  await look()
  assert.equal(f.fresh(id).version, job.version)
  fail = true
  await look()
  assert.equal(f.fresh(id).follow.error, 'review')
  assert.equal(f.fresh(id).follow.pulls.api.threads.length, 1)
  fail = false
  await look()
  assert.equal(reads, 4)

  await assert.rejects(send('fix'), /setup/)
  await assert.rejects(send('fix', { threads: ['t1', 'outro'], checks: [] }), /changed/)
  // Um commit feito no GitHub aparece antes de gastar uma rodada inteira.
  inJob(f.store, f.domain.id, id, row => { row.follow.pulls.api.head = sha })
  await assert.rejects(send('fix', { threads: ['t1'], checks: [] }), /pull-ahead/)
  inJob(f.store, f.domain.id, id, row => { row.follow.pulls.api.head = altSha })
  // A leitura do PR muda a versão a cada minuto. A seleção da pessoa continua valendo.
  await publicationCommand(f.store, { domainId: f.domain.id, jobId: id, version: 1, action: 'fix', payload: { threads: ['t1'], checks: [], note: 'Só a data' } }, { ops })
  job = f.fresh(id)
  assert.equal(job.state, 'running')
  assert.equal(job.gate, undefined)
  assert.equal(job.reviewRounds.at(-1).comments[0].text, 'Diga o dia.')
  assert.deepEqual(coverageOf(job).items.map(item => item.state), ['old', 'old'])
  // O texto do PR chega como texto de terceiros, separado da orientação da pessoa.
  const data = JSON.parse(brief(job, task(job, 'implementar'), f.domain, []).split('--- DADOS ---\n')[1].split('\n--- FIM ---')[0])
  assert.deepEqual(data.humanReview, { revision: job.reviewRounds.at(-1).revision, note: 'Só a data' })
  assert.match(data.pullRequestRequests.origin, /terceiros/)
  assert.deepEqual(data.pullRequestRequests.comments, [{ repo: 'api', path: 'src/a.ts', line: 1, author: 'pessoa', text: 'Diga o dia.' }])
  // O PR já existe: o push da nova rodada o atualiza e volta a acompanhar, sem criar outro.
  await round(altSha)
  assert.equal(created, 1)
  job = f.fresh(id)
  assert.equal(job.gate, 'merge')
  assert.equal(job.followSpans.length, 2)
  await look()
  assert.equal(jobSummary(f.fresh(id)).follow, 'ready')
  row = { ...row, state: 'MERGED' }
  await look()
  job = f.fresh(id)
  assert.equal(job.state, 'done')
  assert.deepEqual(done, [id])
  assert.ok(performanceOf(job).elapsed >= 0)
  assert.equal(coverageOf(job).proven, 2)
})

test('um critério reprovado impede o parecer aprovado', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano', { documents: { spec: '### R1 · A\n- R1.1 Funciona.', plan: '# Plano' } })
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  await f.start(id, 'aceite')
  await f.observe(id, 'aceite', { input: { revision: f.fresh(id).revision }, report: { criteria: [{ id: 'R1.1', state: 'failed' }] } })
  assert.equal(task(f.fresh(id), 'aceite').result.outcome, 'rejected')
  assert.equal(coverageOf(f.fresh(id)).items[0].state, 'bad')
})

test('o veto gravado pelo Reviewer vale mesmo que o orquestrador informe aprovação', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  const { revision } = f.fresh(id)
  await f.start(id, 'aceite')
  assert.equal(f.host.preparations.at(-1).verdict, true)
  await f.observe(id, 'aceite', { input: { revision, verdict: { outcome: 'passed' } } })
  // O arquivo é a única fonte da assinatura: o que o orquestrador envia não conta.
  assert.equal(task(f.fresh(id), 'aceite').result.signed, false)
  await f.start(id, 'revisao')
  await f.observe(id, 'revisao', { input: { revision, summary: 'Tudo certo' }, report: { verdict: { outcome: 'rejected', reason: 'Falta validar a entrada.' } } })
  const { result, state } = task(f.fresh(id), 'revisao')
  assert.deepEqual([state, result.outcome, result.summary, result.signed], ['blocked', 'rejected', 'Falta validar a entrada.', true])
  assert.equal(f.host.preparations.find(entry => !entry.verdict) !== undefined, true)
})

test('publicar em um passo confere tudo antes da primeira escrita e retoma de onde parou', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  const { revision } = f.fresh(id)
  for (const step of ['aceite', 'revisao']) await f.complete(id, step, { input: { revision } })
  await f.report(id, 'verificar', { revision, ci: true, documentation: true })
  const done = []
  let offline = true
  const ops = {
    inspectRepo: async () => ({ head: sha, tree: sha, pending: ['a.js'], files: [{ path: 'a.js', diff: '+a' }, { path: 'b.js', diff: '+b' }], groups: [{ paths: ['a.js'], message: 'A' }], pr: { title: 'A', summary: 'S', body: 'S', draft: true } }),
    commitRepo: async () => { done.push('commit'); return { tree: sha, head: altSha } },
    pushRepo: async ({ head }) => { done.push('push'); if (offline) throw Error('publication-uncertain'); return { head } },
    createPR: async ({ head }) => { done.push('pr'); return { url: 'https://github.com/example/test/pull/9', number: 9, head } },
  }
  const send = (action, payload) => f.publication(id, action, payload, { ops, verify: async () => {} })
  await send('inspect')
  await assert.rejects(send('seen', { seen: true, files: [{ repo: 'api', path: 'outro.js' }] }), /changed/)
  await send('seen', { seen: true, files: [{ repo: 'api', path: 'a.js' }, { repo: 'api', path: 'b.js' }] })
  await assert.rejects(send('publish', {}), /reviews/)
  await send('approve')
  const repos = f.fresh(id).publication.repos.map(({ repo, groups, pr }) => ({ repo, groups, pr }))
  await assert.rejects(send('publish', { repos: [{ ...repos[0], pr: { ...repos[0].pr, title: '' } }] }), /setup/)
  assert.deepEqual(done, [])
  await send('draft', { repo: 'api', pr: { ...repos[0].pr, title: 'Novo título' } })
  repos[0].pr = f.fresh(id).publication.repos[0].pr
  await assert.rejects(send('publish', { repos }), /publication-uncertain/)
  assert.equal(f.fresh(id).publication.phase, 'push')
  offline = false
  await send('publish', { repos })
  assert.deepEqual(done, ['commit', 'push', 'push', 'pr'])
  assert.equal(f.fresh(id).gate, 'merge')
  assert.equal(f.fresh(id).publication.repos[0].pr.title, 'Novo título')
})

test('o Legion fixa a revisão sem sessão de agente, registra a falha e deixa repetir', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  assert.equal(f.fresh(id).nodes.some(step => step.id === 'impacto-docs'), false)
  const { capture } = f.options.revisions
  f.options.revisions.capture = async () => { throw Error('capacity') }
  await f.complete(id, 'implementar', { report: { docs: { needed: true, reason: 'O README cita o limite antigo.' } } })
  const failed = task(f.fresh(id), 'fixar-revisao')
  assert.equal(failed.state, 'failed')
  assert.match(failed.result.summary, /capacity/)
  assert.equal(f.fresh(id).state, 'blocked')
  f.options.revisions.capture = capture
  f.action(id, 'retry', { stepId: 'fixar-revisao' })
  await settleRevision(f.store, f.domain.id, id, f.options)
  const job = f.fresh(id)
  assert.match(task(job, 'fixar-revisao').result.summary, /Falta documentar: O README cita o limite antigo\./)
  assert.equal(task(job, 'aceite').state, 'ready')
  assert.equal(f.host.dispatches.length, 1)
  // Com documentação na rota a sessão de impacto também sai: quem documenta depende direto de quem implementou.
  const { nodes } = strategy(f.domain, demand({ local: true, docs: true }))
  assert.equal(nodes.some(step => step.id === 'impacto-docs'), false)
  assert.deepEqual(nodes.find(step => step.id === 'documentar').deps, ['implementar'])
  // Uma etapa que a equipe mudou no editor de rotas fica como ela definiu.
  const own = structuredClone(f.domain)
  for (const route of own.routes) for (const step of route.nodes) if (['impacto-docs', 'fixar-revisao'].includes(step.id)) step.label = 'Developer: rodar o build final'
  const kept = strategy(own, demand({ local: true })).nodes
  assert.ok(kept.some(step => step.id === 'impacto-docs'))
  assert.equal(kept.find(step => step.id === 'fixar-revisao').profileId, 'developer')
})

test('com documentação na rota, quem implementa deixa o apontamento e o Technical Writer parte dele', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true, docs: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.start(id, 'implementar')
  assert.equal(f.host.preparations.at(-1).docsClaim, 'writer')
  const pointed = { needed: true, reason: 'O README cita o limite antigo.' }
  await f.observe(id, 'implementar', { report: { docs: pointed } })
  assert.equal(task(f.fresh(id), 'documentar').state, 'ready')
  await f.start(id, 'documentar')
  assert.equal(f.host.preparations.at(-1).docsClaim, undefined)
  assert.deepEqual(briefOf(f.host).dependencies.map(row => [row.id, row.result.docs]), [['implementar', pointed]])
  await f.observe(id, 'documentar')
  // Duas sessões até a revisão fixada: o Reviewer lê o apontamento como o pedido que a documentação atendeu.
  assert.match(task(f.fresh(id), 'fixar-revisao').result.summary, /Documentação pedida por quem implementou: O README cita o limite antigo\./)
  assert.equal(f.host.dispatches.length, 2)
})

test('a rota que mantém a própria etapa de impacto não pede o apontamento a quem implementa', async t => {
  const f = await fixture(t, base => {
    for (const route of base.routes) for (const step of route.nodes) if (step.id === 'impacto-docs') step.label = 'Developer: conferir impacto e changelog'
  })
  const id = await f.begin({ local: true, docs: true })
  assert.deepEqual(task(f.fresh(id), 'documentar').deps, ['impacto-docs'])
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.start(id, 'implementar')
  assert.equal(f.host.preparations.at(-1).docsClaim, undefined)
})

test('uma chamada por despertar colhe, fixa a revisão e inicia o que está pronto', async t => {
  const f = await fixture(t)
  const id = await f.begin()
  const turn = () => f.perform(id, 'continue')
  // O worker_done chega pela caixa do Orca: aqui, o relatório e o estado do despacho.
  const finish = (stepId, report = {}) => {
    const row = attempt(f.fresh(id), stepId), dispatch = f.host.dispatches.find(value => value.id === row.dispatchId)
    dispatch.status = 'completed'
    f.host.reports.set(row.contextDir, { taskId: dispatch.taskId, dispatchId: dispatch.id, outcome: 'succeeded', summary: 'Feito ' + stepId, ...report })
  }
  let result = await turn()
  assert.deepEqual([result.started, result.next], [['plano'], 'wait'])
  assert.deepEqual((await turn()).started, undefined)
  // Um ajuste que não vale não derruba o plano; um que vale entra na aprovação.
  finish('plano', { documents: { spec: '### R1 · A\n- R1.1 Funciona.', plan: '# Plano' }, routeAdjustments: { tests: 'sim', reason: 'x' } })
  result = await turn()
  assert.deepEqual([result.finished[0].outcome, result.next, result.decisions.length], ['passed', 'person', 1])
  assert.equal(f.fresh(id).routeAdjustment, undefined)
  f.approve(id)
  await f.prepare(id, { api: undefined })
  result = await turn()
  assert.deepEqual([result.started, result.next], [['implementar'], 'wait'])
  finish('implementar')
  result = await turn()
  assert.deepEqual(result.started, ['aceite', 'revisao'])
  assert.ok(result.revision)
  // Sem o parecer assinado, a decisão volta para quem pode ler o relato.
  finish('aceite')
  finish('revisao', { verdict: { outcome: 'passed' } })
  result = await turn()
  assert.deepEqual([result.next, result.verdicts, result.finished.map(row => row.stepId)], ['verdict', [{ stepId: 'aceite', summary: 'Feito aceite' }], ['revisao']])
  finish('aceite', { verdict: { outcome: 'passed' }, criteria: [] })
  result = await turn()
  assert.deepEqual([result.next, result.report.map(row => row.stepId), result.unproven], ['report', ['verificar'], ['R1.1']])
  assert.ok(JSON.stringify(result).length < 1500, 'a resposta precisa ser curta: ela entra na conversa do orquestrador')
  await f.report(id, 'verificar', { revision: f.fresh(id).revision, ci: true, documentation: true })
  assert.deepEqual((({ next, gate }) => [next, gate])(await turn()), ['person', 'publication'])
})

test('pedido direto à sessão que já concluiu não trava a etapa: ela espera o pedido e guarda o próprio resultado', async t => {
  const f = await fixture(t)
  const id = await f.begin()
  const turn = () => f.perform(id, 'continue')
  await turn()
  const row = attempt(f.fresh(id), 'plano'), dispatch = f.host.dispatches[0]
  // Sem ter concluído, um despacho que perdeu o terminal não é mais o desta etapa.
  const later = { id: 'dispatch-depois', taskId: 'task-depois', runId: dispatch.runId, terminal: dispatch.terminal, status: 'working' }
  f.host.dispatches.push(later)
  dispatch.handedOnTo = later.id
  assert.deepEqual((await turn()).problems, [{ stepId: 'plano', error: 'binding' }])
  // O orquestrador pediu um ajuste à sessão depois que ela terminou: o Orca passa o terminal ao novo despacho.
  dispatch.status = 'completed'
  f.host.reports.set(row.contextDir, { taskId: dispatch.taskId, dispatchId: dispatch.id, outcome: 'succeeded', summary: 'Plano',
    documents: { spec: '# Escopo', plan: '# Plano' } })
  let result = await turn()
  assert.deepEqual([result.next, result.running, result.problems, result.finished], ['wait', ['plano'], undefined, undefined])
  // Um pedido de outra Run no mesmo terminal não conta como continuação desta etapa.
  later.runId = 'run-de-fora'
  assert.deepEqual((await turn()).problems, [{ stepId: 'plano', error: 'binding' }])
  later.runId = dispatch.runId
  later.status = 'completed'
  result = await turn()
  assert.deepEqual([result.finished, result.next], [[{ stepId: 'plano', outcome: 'passed', summary: 'Plano' }], 'person'])
  assert.equal(f.fresh(id).events.filter(event => event.kind === 'reconciled' && event.stepId === 'plano').length, 1)
})

test('parar a etapa não espera o pedido direto que a sessão ainda atende', async t => {
  const f = await fixture(t)
  const id = await f.begin()
  await f.perform(id, 'continue')
  const dispatch = f.host.dispatches[0]
  dispatch.status = 'completed'
  f.host.dispatches.push({ id: 'dispatch-depois', taskId: 'task-depois', runId: dispatch.runId, terminal: dispatch.terminal, status: 'working' })
  dispatch.handedOnTo = 'dispatch-depois'
  f.action(id, 'stop', { stepId: 'plano' })
  await f.perform(id, 'continue')
  assert.equal(task(f.fresh(id), 'plano').state, 'cancelled')
})

test('o ajuste de rota gravado pelo Planner entra na aprovação do plano', async t => {
  const f = await fixture(t)
  const id = await f.begin()
  await f.perform(id, 'continue')
  const row = attempt(f.fresh(id), 'plano'), dispatch = f.host.dispatches[0]
  dispatch.status = 'completed'
  f.host.reports.set(row.contextDir, { taskId: dispatch.taskId, dispatchId: dispatch.id, outcome: 'succeeded', summary: 'Plano',
    documents: { spec: '# Escopo', plan: '# Plano' }, routeAdjustments: { docs: true, reason: 'O README muda.' } })
  await f.perform(id, 'continue')
  assert.deepEqual(f.fresh(id).routeAdjustment.changes, [{ key: 'docs', from: false, to: true }])
  assert.ok(f.fresh(id).nodes.some(step => step.id === 'documentar'))
})

test('os testes do projeto vêm antes dos pareceres: a falha volta uma vez sozinha e depois espera a pessoa', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  saveChecks(f.store, f.domain, { api: ['npm test'] })
  let code = 1
  const woken = []
  const runner = createCheckRunner(() => f.store, { interval: 3600000, capture: async () => ({ head: 'h', files: {} }),
    run: async (cwd, command) => ({ command, passed: code === 0, code, ms: 5, tail: 'esperava 2, veio 3' }),
    measure: (store, job) => measureRevision(store, job, f.options), notify: async job => { woken.push(job.state) } })
  t.after(() => runner.dispose())
  await f.start(id, 'implementar')
  await f.observe(id, 'implementar')
  // Com testes configurados, o coordenador não mede: ele diz para esperar.
  assert.equal(task(f.fresh(id), 'fixar-revisao').state, 'ready')
  assert.equal((await f.perform(id, 'continue')).next, 'checks')
  await runner.tick()
  let job = f.fresh(id)
  assert.deepEqual([task(job, 'implementar').state, job.checkRounds, woken.length], ['ready', 1, 1])
  await f.start(id, 'implementar')
  assert.match(f.host.preparations.at(-1).task, /esperava 2, veio 3/)
  await f.observe(id, 'implementar')
  await runner.tick()
  job = f.fresh(id)
  assert.deepEqual([job.state, task(job, 'fixar-revisao').state], ['blocked', 'blocked'])
  // Seguir com o teste vermelho exige motivo e vale só para este código.
  assert.throws(() => f.action(id, 'waive', { stepId: 'fixar-revisao' }), /conflict/)
  f.action(id, 'retry', { stepId: 'fixar-revisao' })
  assert.equal(f.fresh(id).checkRounds, 2)
  await f.start(id, 'implementar')
  await f.observe(id, 'implementar')
  code = 0
  await runner.tick()
  job = f.fresh(id)
  assert.match(task(job, 'fixar-revisao').result.summary, /Testes rodados pelo Legion: npm test\./)
  assert.ok(job.revision)
  await f.start(id, 'aceite')
  assert.match(f.host.preparations.at(-1).task, /projectChecks/)
})

test('arquivo fora dos caminhos do perfil para na etapa, e repetir sem desfazer não passa', async t => {
  const { project } = await gitProject(t, 'project-escopo')
  const f = await fixture(t, domain => { domain.profiles.find(row => row.id === 'developer').permissions.paths = ['src'] })
  Object.assign(f.options, { resolve: async () => project.path, capture: captureChanges })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id, { api: project.path })
  const go = () => f.perform(id, 'start', { stepId: 'implementar', version: f.fresh(id).version, workspace: project.path })
  await go()
  await writeFile(join(project.path, 'fora.md'), 'x\n')
  await f.observe(id, 'implementar')
  assert.equal(task(f.fresh(id), 'implementar').state, 'failed')
  assert.match(task(f.fresh(id), 'implementar').result.summary, /fora dos caminhos do perfil: fora\.md/)
  f.action(id, 'retry', { stepId: 'implementar' })
  await go()
  assert.match(f.host.preparations.at(-1).task, /previousAttempt/)
  await f.observe(id, 'implementar')
  assert.equal(task(f.fresh(id), 'implementar').state, 'failed')
  assert.deepEqual(Object.keys(f.fresh(id).outside.api), ['fora.md'])
  assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM flags WHERE key LIKE 'scope:%'").get().n, 0)
})

test('tentativa que falha ou é cancelada também é medida: o que ela deixou fora do combinado não some na repetição', async t => {
  const { project } = await gitProject(t, 'project-falha')
  const f = await fixture(t, domain => {
    domain.profiles.find(row => row.id === 'developer').permissions.paths = ['src']
    domain.settings.attempts = 5
  })
  Object.assign(f.options, { resolve: async () => project.path, capture: captureChanges })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id, { api: project.path })
  const go = () => f.perform(id, 'start', { stepId: 'implementar', version: f.fresh(id).version, workspace: project.path })
  const state = () => task(f.fresh(id), 'implementar')
  const retry = () => f.action(id, 'retry', { stepId: 'implementar' })
  await go()
  await mkdir(join(project.path, 'src'))
  await writeFile(join(project.path, 'src', 'dentro.txt'), 'x\n')
  await writeFile(join(project.path, 'fora.md'), 'x\n')
  // O worker falhou no Orca. Antes desta correção, o retrato da repetição já nascia com fora.md dentro.
  await f.observe(id, 'implementar', { status: 'failed', report: { outcome: 'failed', summary: 'O build quebrou.' } })
  assert.equal(state().state, 'failed')
  assert.match(state().result.summary, /O build quebrou\. Arquivos alterados fora dos caminhos do perfil: fora\.md/)
  assert.deepEqual(Object.keys(f.fresh(id).outside.api), ['fora.md'])
  retry()
  await go()
  await f.observe(id, 'implementar')
  assert.equal(state().state, 'failed')
  assert.match(state().result.summary, /fora dos caminhos do perfil: fora\.md/)
  // Desfeito o que saiu do combinado, o trabalho dentro dos caminhos continua valendo.
  await rm(join(project.path, 'fora.md'))
  retry()
  await go()
  await f.observe(id, 'implementar', { status: 'failed', report: { outcome: 'failed', summary: 'Outro erro.' } })
  assert.equal(state().result.summary, 'Outro erro.')
  assert.deepEqual(f.fresh(id).outside, {})
  retry()
  await go()
  await f.observe(id, 'implementar')
  assert.equal(state().state, 'done')
  assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM flags WHERE key LIKE 'scope:%' OR key LIKE 'unmeasured:%'").get().n, 0)
})

test('etapa que não pôde ser medida falha, e a repetição ainda enxerga o que ela deixou', async t => {
  const { project } = await gitProject(t, 'project-medida')
  const f = await fixture(t, domain => {
    domain.profiles.find(row => row.id === 'developer').permissions.paths = ['src']
    domain.settings.attempts = 5
  })
  let broken = false
  const capture = async workspace => { if (broken) throw unmeasured(); return captureChanges(workspace) }
  Object.assign(f.options, { resolve: async () => project.path, capture })
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id, { api: project.path })
  const go = () => f.perform(id, 'start', { stepId: 'implementar', version: f.fresh(id).version, workspace: project.path })
  const state = () => task(f.fresh(id), 'implementar')
  const retry = () => f.action(id, 'retry', { stepId: 'implementar' })
  await go()
  await writeFile(join(project.path, 'fora.md'), 'x\n')
  broken = true
  await f.observe(id, 'implementar')
  assert.equal(state().state, 'failed')
  assert.match(state().result.summary, /não conseguiu medir/)
  // O retrato da repetição já contém fora.md. Ele continua contando como mudança da etapa.
  broken = false
  retry()
  await go()
  await f.observe(id, 'implementar')
  assert.match(state().result.summary, /fora dos caminhos do perfil: fora\.md/)
  // Uma tentativa sem medição não apaga o que já estava registrado.
  retry()
  await go()
  broken = true
  await f.observe(id, 'implementar')
  assert.deepEqual(Object.keys(f.fresh(id).outside.api), ['fora.md'])
  broken = false
  await rm(join(project.path, 'fora.md'))
  retry()
  await go()
  await f.observe(id, 'implementar')
  assert.equal(state().state, 'done')
  assert.deepEqual(f.fresh(id).outside, {})
  assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM flags WHERE key LIKE 'scope:%' OR key LIKE 'unmeasured:%'").get().n, 0)
})

test('sem o retrato inicial a etapa não começa, não gasta tentativa e o motivo aparece', async t => {
  const f = await fixture(t)
  const { capture } = f.options
  f.options.capture = async () => captureChanges('/tmp/legion-fixtures/nao-existe')
  const id = await f.begin()
  for (let i = 0; i < 3; i++) assert.match((await f.perform(id, 'continue')).problems[0].error, /não conseguiu medir/)
  assert.deepEqual([task(f.fresh(id), 'plano').state, task(f.fresh(id), 'plano').attempts, f.host.dispatches], ['ready', [], []])
  f.options.capture = capture
  assert.deepEqual((await f.perform(id, 'continue')).started, ['plano'])
})

test('a falha em um repositório cancela os testes do outro e só então registra o resultado', async t => {
  const f = await fixture(t, domain => { domain.repos = ['api', 'web'] })
  const id = await f.begin({ local: true, repos: ['api', 'web'] })
  await f.complete(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  saveChecks(f.store, f.domain, { api: ['npm test'], web: ['npm test'] })
  for (let step; (step = f.fresh(id).nodes.find(row => row.state === 'ready' && !row.auto)) && !f.fresh(id).nodes.some(row => row.auto && row.state === 'ready');) await f.complete(id, step.id)
  let calls = 0, ended = null, begun
  const running = new Promise(resolve => { begun = resolve })
  const runner = createCheckRunner(() => f.store, { interval: 3600000,
    capture: async () => {
      if (calls++) return { head: 'h', files: {} }
      await running
      throw unmeasured()
    },
    run: async (cwd, command, options) => {
      begun()
      return ended = await runCommand(tmpdir(), 'sleep 20', { ...options, shell: '/bin/sh' })
    },
    measure: () => assert.fail('nada a fixar') })
  t.after(() => runner.dispose())
  await runner.tick()
  assert.equal(ended?.stopped, 'cancelled')
  const job = f.fresh(id), step = job.nodes.find(row => row.auto)
  // O comando que o Legion interrompeu não é teste vermelho: nada volta para quem implementou.
  assert.equal(step.result.outcome, 'failed')
  assert.match(step.result.summary, /não conseguiu medir/)
  assert.deepEqual([job.checkRounds, job.checks.repos], [undefined, {}])
})

test('mais de trinta pedidos no PR aparecem aos poucos, e textos longos vão em arquivo', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  const long = 'Parágrafo do plano. '.repeat(1200)
  await f.report(id, 'plano', { documents: { spec: '# Escopo', plan: long } })
  f.approve(id)
  await f.prepare(id)
  await f.start(id, 'implementar')
  const { attachments, task: text } = f.host.preparations.at(-1)
  assert.deepEqual(attachments.map(file => file.name), ['aprovado-especificacao.md', 'aprovado-plano.md'])
  assert.ok(text.length < 8000 && !text.includes('Parágrafo do plano.'))
  const threads = Array.from({ length: 40 }, (_, i) => ({ id: 't' + i, path: 'a.js', line: i, author: 'p', text: 'pedido ' + i, at: 5 }))
  const pull = { url: 'https://github.com/example/test/pull/7', state: 'open', head: altSha, draft: false, conflict: false, unknown: false, waiting: false, checks: { total: 0, passed: 0, pending: 0, failed: [] }, threads }
  inJob(f.store, f.domain.id, id, row => {
    row.publication = { phase: 'follow', repos: [{ repo: 'api', files: [], receipt: { url: pull.url, number: 7 } }] }
    row.gate = 'merge'
    row.follow = { at: 1, changedAt: 1, pulls: {}, handled: Object.fromEntries(threads.slice(0, 30).map(row => [row.id, 5])) }
  })
  recordPulls(f.store, f.domain.id, id, { api: pull })
  assert.deepEqual(f.fresh(id).follow.pulls.api.threads.map(row => row.id), threads.slice(30).map(row => row.id))
})

test('uma leitura que falha enquanto os testes rodam não derruba o processo', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  saveChecks(f.store, f.domain, { api: ['npm test'] })
  let closed = false
  // O plugin fecha o banco ao encerrar. O timer que acompanha a etapa ainda dispara até o comando terminar.
  const run = async (cwd, command) => {
    closed = true
    await new Promise(resolve => setTimeout(resolve, 1700))
    closed = false
    return { command, passed: true, code: 0, ms: 1, tail: '' }
  }
  const runner = createCheckRunner(() => closed ? { job() { throw new Error('database is not open') } } : f.store, { interval: 3600000,
    capture: async () => ({ head: 'h', files: {} }), run, measure: (store, job) => measureRevision(store, job, f.options) })
  t.after(() => runner.dispose())
  await f.start(id, 'implementar')
  await f.observe(id, 'implementar')
  await runner.tick()
  assert.equal(f.fresh(id).nodes.find(row => row.auto).result.outcome, 'passed')
})

test('o diff sai do registro da entrega e continua disponível por conteúdo', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.throughFreeze(id)
  const { revision } = f.fresh(id)
  for (const step of ['aceite', 'revisao']) await f.complete(id, step, { input: { revision } })
  await f.report(id, 'verificar', { revision, ci: true, documentation: true })
  const diff = 'new file mode 100644\n@@ -0,0 +1,2000 @@\n' + '+linha de código\n'.repeat(2000)
  const ops = { inspectRepo: async () => ({ head: sha, tree: sha, pending: ['a.js'], files: [{ path: 'a.js', diff }], groups: [], pr: {} }), branchHead: async () => sha }
  const send = (action, payload) => f.publication(id, action, payload, { ops, verify: async () => {} })
  await send('inspect')
  const [file] = f.fresh(id).publication.repos[0].files
  assert.deepEqual([file.kind, file.added, file.removed, file.diff], ['A', 2000, 0, undefined])
  assert.ok(JSON.stringify(f.fresh(id).publication).length < 2000)
  assert.equal(readDiffs(f.store, id, [file.hash])[file.hash], diff)
  assert.deepEqual(readDiffs(f.store, 'outra', [file.hash]), {})
  assert.throws(() => readDiffs(f.store, id, ["x' OR 1=1"]), /setup/)
  // O mesmo conteúdo numa nova rodada continua visto.
  await send('seen', { repo: 'api', path: 'a.js', seen: true })
  await send('adjust', { note: 'Ajuste' })
  assert.deepEqual(f.fresh(id).reviewDraft.seen, [{ repo: 'api', path: 'a.js', hash: file.hash }])
})

test('uma etapa aberta até a v1.0.4 falha com o motivo e pode ser repetida', async t => {
  const f = await fixture(t)
  const id = await f.begin({ local: true })
  await f.report(id, 'plano')
  f.approve(id)
  await f.prepare(id)
  await f.start(id, 'implementar')
  // O formato antigo: supervisor próprio, proposta à espera de aprovação e uma aplicação interrompida.
  inJob(f.store, f.fresh(id).domainId, id, job => {
    const step = job.nodes.find(node => node.id === 'implementar'), old = step.attempts.at(-1)
    delete old.native
    Object.assign(old, { contextOnly: true, applying: true })
    job.decisions.push({ id: randomUUID(), type: 'edits', stepId: step.id, attemptId: old.id, scope: 'antigo', question: 'Aplicar a proposta em api?', state: 'open', at: Date.now(), plan: [] })
  })
  await f.observe(id, 'implementar')
  const job = f.fresh(id), step = job.nodes.find(node => node.id === 'implementar')
  assert.equal(step.state, 'failed')
  assert.match(step.result?.summary ?? step.attempts.at(-1).result.summary, /versão antiga do Legion/)
  assert.equal(step.attempts.at(-1).applying, undefined)
  assert.equal(job.decisions.at(-1).state, 'obsolete')
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM claims').get().n, 0)
  userAction(f.store, { domainId: job.domainId, jobId: id, version: job.version, type: 'retry', stepId: 'implementar', source: 'panel', confirmed: true, requestId: randomUUID(), note: 'De novo' })
  assert.equal(f.fresh(id).nodes.find(node => node.id === 'implementar').state, 'ready')
})

test('o índice do código chega a quem lê e escreve, nunca a quem verifica nem a equipe sem Graph', async t => {
  const f = await fixture(t)
  const stage = async (stepId, prepare) => {
    const id = await f.begin({ stage: 'plano' })
    await prepare?.(id)
    await f.start(id, stepId)
    return f.host.preparations.at(-1)
  }
  assert.equal((await stage('plano')).codeIndex, undefined)
  const [project] = graphList(f.store, f.domain).projects
  changeGraph(f.store, f.domain, { action: 'on', key: project.key })
  saveGraphState(f.store, f.domain.id, { at: Date.now(), projects: { [project.key]: { at: 1, folder: project.folder, root: project.root, branch: 'develop', commit: sha } } })
  f.host.item = 42
  const reader = (await stage('plano')).codeIndex
  assert.equal(reader.own, project.root)
  assert.deepEqual(reader.projects.map(row => [row.folder, row.branch]), [['api', 'develop']])
  f.host.item = 43
  const verifier = await stage('plano', id => {
    const job = f.store.job(f.domain.id, id)
    job.nodes.find(step => step.id === 'plano').type = 'review'
    f.store.put(job)
  })
  assert.equal(verifier.verdict, true)
  assert.equal(verifier.codeIndex, undefined)
})
