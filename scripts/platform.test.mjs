import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newProfile } from '../plugin/profiles.mjs'
import { Store } from '../plugin/store.mjs'
import { advance, claimStep, createExecution } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { registerHandlers } from '../plugin/worker.mjs'

async function fixture(t, local) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-platform-test-'))
  const botsFolder = join(folder, 'bots')
  const workspace = join(folder, 'workspace')
  const bot = { id: 'fixture-lead', name: 'Lead local', agent: 'claude' }
  const old = { id: 'fixture-review', name: 'Reviewer local', agent: 'codex' }
  for (const [record, soul] of [[bot, '# Lead local'], [old, '# Origem legada']]) {
    const path = join(botsFolder, record.id)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'bot.json'), JSON.stringify(record))
    await writeFile(join(path, 'SOUL.md'), soul)
  }
  const handlers = new Map(), commands = new Map()
  let servers = [{ name: 'Local Fixture', id: 'local-1', transport: 'http' }]
  const cli = [], posts = []
  const roster = [bot, old, { id: 'paired', name: 'Remoto', agent: 'claude', server: 'remote' }]
  let projects = [{ id: 'fixture-project', path: join(workspace, 'repo'), hostId: 'local' }]
  let pendingProjects
  let plugins = [{ pluginKey: 'local.legion', status: 'running' }, { pluginKey: 'other.legion', status: 'idle' }]
  const storage = new Map()
  const worker = registerHandlers({
    panels: { handle: (name, fn) => handlers.set(name, fn), post: (...args) => posts.push(args) },
    commands: { register: (name, fn) => commands.set(name, fn) },
    events: { on: () => ({ dispose() {} }) },
    host: { call: async (command, input) => {
      switch (command) {
        case 'workspace.readContext': return { workspaceId: 'fixture-wt' }
        case 'workspace.list': return { workspaces: [{ id: 'fixture-wt', hostId: 'local', projectId: 'fixture-project' }] }
        case 'project.list': {
          const snapshot = projects
          const wait = pendingProjects
          pendingProjects = undefined
          if (wait) {
            wait.started()
            await wait.released
          }
          return { projects: snapshot }
        }
        case 'storage.get': return { value: storage.get(input.key) }
        case 'storage.set':
          storage.set(input.key, structuredClone(input.value))
          return { ok: true }
        case 'statusBar.update': return { ok: true }
        default: assert.fail('Unexpected host method ' + command)
      }
    } },
  }, {
    base: botsFolder,
    folder: join(folder, 'state'),
    read: async args => {
      assert.deepEqual(args, ['list'])
      return { bots: roster }
    },
    local: async args => {
      cli.push(args)
      if (args.join(' ') === 'plugin list') return { plugins }
      if (args.join(' ') === 'mcp list') return { servers }
      if (args.join(' ') === 'plugin open local.legion --panel legion') return {}
      if (local) return local(args, bot)
      assert.fail('Unexpected CLI call ' + args.join(' '))
    },
  })
  t.after(async () => {
    worker.dispose()
    await rm(folder, { recursive: true, force: true })
  })
  const call = (name, input = {}) => handlers.get(name)(input, { signal: new AbortController().signal })
  const ask = async (name, input) => {
    const reply = await call(name, input)
    assert.equal(reply.ok, true, name + ' returned ' + reply.error)
    return reply.data
  }
  const create = (name, extra) => ask('createDomain', { name, workspace, repos: ['repo'], requestId: randomUUID(), ...extra })
  function deferProjectList() {
    let started, release
    const requested = new Promise(resolve => { started = resolve })
    const released = new Promise(resolve => { release = resolve })
    pendingProjects = { started, released }
    return { requested, release }
  }
  return { setServers: value => { servers = value }, bot, old, botsFolder, workspace, folder: join(folder, 'state'), ask, call, create, commands, cli, posts, deferProjectList,
    projects: value => { projects = value }, plugins: value => { plugins = value } }
}

test('domínio, rascunho isolado, versões, restauração e idempotência do recibo', async t => {
  const { ask, call, create } = await fixture(t)
  const domain = await create('Atlas')
  const initial = await ask('overview')
  assert.equal(initial.domains[0].id, domain.id)
  assert.deepEqual(initial.domains[0].counts, { running: 0, decisions: 0, blocked: 0, queued: 0, paused: 0 })
  const action = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    patch: { draftProfiles: [newProfile('novo-perfil')] } }
  const saved = await ask('saveDomain', action)
  assert.deepEqual(await ask('saveDomain', action), saved)
  assert.equal(saved.draftProfiles.length, 1)
  assert.equal(saved.profiles.some(profile => profile.id === 'novo-perfil'), false)
  assert.equal((await call('saveDomain', { ...action, requestId: randomUUID() })).error, 'conflict')
  assert.equal((await call('saveDomain', { ...action, patch: { name: 'Outro' } })).error, 'conflict')
  const [old] = await ask('history', { domainId: domain.id, before: saved.revision })
  assert.equal(old.revision, domain.revision)
  assert.deepEqual(await ask('domain', { domainId: domain.id, revision: old.revision }), domain)
  const restore = { domainId: domain.id, revision: saved.revision, selected: old.revision, hash: old.hash, requestId: randomUUID() }
  assert.equal((await call('restoreDomain', { ...restore, hash: 'f'.repeat(64) })).error, 'changed')
  const restored = await ask('restoreDomain', restore)
  assert.equal(restored.revision, saved.revision + 1)
  assert.deepEqual(restored.draftProfiles, [])
  assert.equal(await ask('integrity'), true)
})

test('tetos de sessões são independentes, inteiros e idempotentes no escopo certo', async t => {
  const { ask, call, create } = await fixture(t)
  const original = await create('Capacidade')
  assert.equal(original.settings.parallel, 3)
  assert.equal((await ask('overview')).hostLimit, 3)
  const save = (domain, parallel) => ({
    domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    patch: { settings: { ...domain.settings, parallel } },
  })
  for (const value of [0, 11, 1.5, '4']) {
    assert.equal((await call('saveDomain', save(original, value))).error, 'setup')
  }
  let domain = original
  for (const value of [1, 3, 4, 10]) {
    const request = save(domain, value)
    domain = await ask('saveDomain', request)
    assert.equal(domain.settings.parallel, value)
    assert.deepEqual(await ask('saveDomain', request), domain)
  }
  assert.equal((await ask('overview')).hostLimit, 3)
  for (const value of [0, 17, 4.5, '16']) assert.equal((await call('hostLimit', { value })).error, 'setup')
  const host = { value: 16, requestId: randomUUID() }
  assert.equal(await ask('hostLimit', host), 16)
  assert.equal(await ask('hostLimit', { value: 1, requestId: randomUUID() }), 1)
  assert.equal(await ask('hostLimit', host), 16)
  assert.equal((await call('hostLimit', { ...host, value: 4 })).error, 'conflict')
  assert.equal((await ask('overview')).hostLimit, 1)

  const demand = { title: 'Integração', stage: 'entrega', repos: ['repo'], integration: true, docs: true }
  const plan = await ask('plan', { domainId: domain.id, revision: domain.revision, demand })
  assert.equal(plan.limit, 1)
  assert.deepEqual(plan.limitFactors, ['host'])
  assert.ok(!plan.nodes.some(node => node.id === 'planejar-qa'))

  const revisions = await ask('history', { domainId: domain.id })
  const [restore10, restore3] = [revisions[0], revisions.find(row => row.revision === original.revision)]
  for (const [selected, limit] of [[restore3, 3], [restore10, 10]]) {
    const restore = {
      domainId: domain.id, selected: selected.revision, revision: domain.revision,
      hash: selected.hash, requestId: randomUUID(),
    }
    domain = await ask('restoreDomain', restore)
    assert.equal(domain.settings.parallel, limit)
    assert.deepEqual(await ask('restoreDomain', restore), domain)
    assert.equal((await ask('overview')).hostLimit, 1)
  }
})

test('overview conta reservas persistidas por equipe e no host', async t => {
  const { ask, create, bot, folder } = await fixture(t)
  const team = await create('Capacidade', { botId: bot.id, settings: { parallel: 10 } })
  const other = await create('Outra equipe')
  const store = new Store(folder)
  t.after(() => store.close())
  const { id } = createExecution(store, {
    domainId: team.id, domainRevision: team.revision, requestId: randomUUID(),
    demand: { title: 'Integração', stage: 'entrega', repos: ['repo'] },
  })
  const job = inJob(store, team.id, id, row => {
    row.runId = 'fixture-run'
    advance(row)
  })
  const held = claimStep(store, team.id, job.id, 'plano', ['/tmp/legion-overview'], job.version)
  inJob(store, team.id, job.id, row => {
    const step = row.nodes.find(node => node.id === held.step.id)
    step.state = 'unknown'
    step.attempts.at(-1).state = 'unknown'
    row.state = 'unknown'
  })
  const overview = await ask('overview')
  assert.equal(overview.hostSessionsInUse, 1)
  assert.equal(overview.domains.find(item => item.id === team.id).sessionsInUse, 1)
  assert.equal(overview.domains.find(item => item.id === other.id).sessionsInUse, 0)
})

test('navegação relê o workspace mesmo com atualização do status anterior em andamento', async t => {
  const { create, commands, projects, posts, deferProjectList } = await fixture(t)
  const domain = await create('Atlas')
  assert.match(await commands.get('status')(), /^Atlas/)
  const held = deferProjectList()
  const refresh = commands.get('status')()
  await held.requested
  projects([{ id: 'fixture-project', path: join(domain.workspace, 'repo'), hostId: 'remote' }])
  const navigate = commands.get('decisions')()
  held.release()
  await refresh
  assert.equal(await navigate, 'Legion')
  assert.equal(posts.at(-1)[1].domainId, null)
})

test('memória usa confirmação por domínio, recusa credenciais e deduplica propostas', async t => {
  const { ask, call, create } = await fixture(t)
  const here = await create('Atlas')
  const other = await create('Outro')
  const input = { domainId: here.id, revision: here.revision, requestId: randomUUID(), profile: 'orchestrator',
    operation: 'propose', content: 'A equipe exige validação de contratos.', origin: 'solicitação local' }
  await ask('memory', input)
  await ask('memory', input)
  const [memory] = await ask('memories', { domainId: here.id })
  assert.equal((await ask('memories', { domainId: here.id })).length, 1)
  assert.equal(memory.approved, 0)
  const approve = { operation: 'approve', id: memory.id, revision: here.revision, requestId: randomUUID(), domainId: here.id }
  assert.equal((await call('memory', { ...approve, domainId: other.id })).ok, false)
  await ask('memory', approve)
  assert.equal((await ask('memories', { domainId: here.id }))[0].approved, 1)
  assert.deepEqual(await ask('memories', { domainId: other.id }), [])
  assert.equal((await call('memory', { ...input, requestId: randomUUID(), content: 'ghp_' + 'x'.repeat(36) })).ok, false)
  assert.equal((await call('skillRead', { domainId: here.id, name: '../../config' })).ok, false)
  assert.equal((await call('saveDomain', { domainId: here.id, revision: here.revision, requestId: randomUUID(),
    patch: { skillOverrides: JSON.parse('{"__proto__":"# Unsafe"}') } })).ok, false)
})

test('migração prende o hash à origem local e recusa symlinks, bots remotos e bootstrap sem vínculo', async t => {
  const { ask, call, create, old, botsFolder, workspace } = await fixture(t)
  const domain = await create('Atlas', { settings: { parallel: 10 } })
  const draft = { id: '', revision: 0, fields: { scope: 'single', grupo: 'Legado', workspace, ui: 'repo' },
    selection: { reviewer: old.id } }
  const savedDraft = await ask('saveDraft', draft)
  assert.deepEqual(await ask('saveDraft', draft), savedDraft)
  assert.deepEqual(await ask('drafts'), [savedDraft])
  const base = { domainId: domain.id, revision: domain.revision }
  assert.equal((await call('bootstrapPreview', base)).ok, false)
  assert.equal((await call('prepareBootstrap', base)).ok, false)
  assert.equal((await call('previewLegacy', { ...base, selection: { reviewer: 'paired' } })).error, 'binding')
  const selected = { ...base, selection: { reviewer: old.id } }
  const preview = await ask('previewLegacy', selected)
  assert.equal(preview.changes[0].afterSoul, '# Origem legada')
  const soul = join(botsFolder, old.id, 'SOUL.md')
  const importRequest = { ...selected, hash: preview.hash, requestId: randomUUID() }
  await writeFile(soul, '# Alteração concorrente')
  assert.equal((await call('importLegacy', importRequest)).error, 'changed')
  await rm(soul)
  await symlink(join(botsFolder, 'fixture-lead', 'SOUL.md'), soul)
  assert.equal((await call('previewLegacy', selected)).ok, false)
  await rm(soul)
  await writeFile(soul, '# Origem legada')
  const updatedPreview = await ask('previewLegacy', selected)
  const updated = await ask('importLegacy', { ...importRequest, hash: updatedPreview.hash })
  assert.equal(updated.profiles.find(profile => profile.id === 'reviewer').soul, '# Origem legada')
  assert.equal(updated.settings.parallel, 10)
  assert.equal(await readFile(soul, 'utf8'), '# Origem legada')
})

test('execuções não cruzam domínios e o status só abre a instalação local inequívoca', async t => {
  const { ask, call, create, bot, commands, cli, posts, plugins, projects } = await fixture(t)
  const domain = await create('Atlas', { botId: bot.id })
  const start = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    demand: { title: 'Analisar escopo', stage: 'consulta', repos: ['repo'] } }
  assert.equal((await call('createDomain', { name: 'Outra', workspace: domain.workspace, repos: ['repo'],
    requestId: randomUUID(), botId: bot.id })).error, 'binding')
  const job = await ask('start', start)
  assert.deepEqual(await ask('start', start), job)
  const view = await ask('overview')
  assert.equal(view.active, domain.id)
  assert.equal(view.domains[0].counts.queued, 1)
  assert.equal(await commands.get('decisions')(), 'Legion')
  assert.deepEqual(cli.at(-1), ['plugin', 'open', 'local.legion', '--panel', 'legion'])
  assert.equal(posts.at(-1)[1].view, 'decisions')
  assert.equal(posts.at(-1)[1].domainId, domain.id)
  plugins([{ pluginKey: 'local.legion', status: 'running' }, { pluginKey: 'elourenco.legion', status: 'running' }])
  assert.match(await commands.get('flow')(), /Abra Legion na lateral/)
  assert.deepEqual(cli.at(-1), ['plugin', 'list'])
  projects([{ id: 'fixture-project', path: join(domain.workspace, 'repo'), hostId: 'remote' }])
  assert.equal((await ask('overview')).active ?? null, null)
  const other = await create('Outro')
  assert.equal((await call('delivery', { domainId: other.id, jobId: job.id })).ok, false)
  const paused = { domainId: domain.id, jobId: job.id, version: job.version, type: 'pause', requestId: randomUUID() }
  const pauseResult = await ask('action', paused)
  assert.deepEqual(await ask('action', paused), pauseResult)
  assert.equal((await call('action', { ...paused, requestId: randomUUID() })).error, 'conflict')
  const delivery = await ask('deliveries', { domainId: domain.id })
  assert.equal(delivery.totals.paused, 1)
  assert.equal(delivery.totals.queued, 0)
})

async function wakeFixture(t, stage = 'consulta') {
  const chatId = randomUUID(), requestId = randomUUID(), epoch = randomUUID()
  const address = 'orca_session_id:' + chatId
  const history = { kind: 'chat', source: 'chat', orcaSessionId: chatId, limited: false, entries: [] }
  const shadowConversation = randomUUID()
  const receipt = {
    status: 'accepted', mutation: { requestId, replayed: false },
    receipt: { v: 1, kind: 'chat', orcaSessionId: chatId, requestId, delivery: 'admitted_submitted', chat: {
      sessionId: shadowConversation, epoch, operationId: '1797650965442-bd59c', fence: 2,
      fingerprint: 'a'.repeat(64), commandFingerprint: 'b'.repeat(64),
    } },
  }
  const live = {
    chats: [{ id: 'chat:' + chatId, home: true, homeOf: 'owner', closed: false }],
    session: { kind: 'chat', orcaSessionId: chatId, places: [{ kind: 'chat', orcaSessionId: address, hostId: 'local' }] },
    nativeWait: { requestId, orcaSessionId: chatId, status: 'timed_out', stage: 'turn_running' },
    item: { number: 41, uid: 'item-fixture', status: 'in_progress', chat: { id: 'chat:' + address, gone: false } },
    run: { id: 'run-fixture', coordinator_handle: null },
    closed: [],
    send: async () => receipt,
    beforeShow: async () => {},
    history,
  }
  const f = await fixture(t, async (args, bot) => {
    switch (args.slice(0, 2).join(' ')) {
      case 'bot chats':
        if (args[2] === 'close') return { closed: args.slice(3, -2) }
        if (args[2] === 'open' && live.closed.length) live.chats = live.closed.map(chat => ({ ...chat, closed: false }))
        return { bot: bot.name, chats: args.includes('--all') ? [...live.chats, ...live.closed] : live.chats }
      case 'bot item': return { item: live.item }
      case 'orchestration run-show': return { run: live.run }
      case 'agent show':
        assert.equal(args[2], address)
        await live.beforeShow()
        return live.session
      case 'agent send':
        assert.equal(args[2], address)
        return live.send(args)
      case 'agent wait':
        assert.deepEqual(args, ['agent', 'wait', requestId, '--timeout', '2'])
        return live.nativeWait
      case 'agent read':
        assert.deepEqual(args, ['agent', 'read', address, '--limit', '32'])
        return live.history
      case 'plugin open': case 'file open': return {}
      case 'agent launch': return live.launch(args)
      case 'status': return { runtime: { appVersion: live.version ?? '1.4.321' } }
      default: assert.fail('Unexpected local command ' + args.join(' '))
    }
  })
  const domain = await f.create('Atlas', { botId: f.bot.id })
  const db = new Store(f.folder)
  t.after(() => db.close())
  const job = await f.ask('start', { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    demand: { title: 'Conferir o escopo', stage, local:true, repos: ['repo'] } })
  live.item.owner = { botId: f.bot.id }
  live.run.objective = `Legion ${job.id} · Conferir o escopo`
  const bind = () => inJob(db, domain.id, job.id, row => {
    row.start = {id:randomUUID()}
    row.chatId = address
    row.item = { number: live.item.number, uid: live.item.uid }
    row.runId = live.run.id
  })
  const input = { domainId: domain.id, jobId: job.id, version: job.version, confirmed: true }
  return { ...f, live, input, job, domain, bind, requestId, receipt, db, address,
    wakes: () => f.cli.filter(args => args[0] === 'agent' && args[1] === 'send') }
}

test('início pelo painel registra autorização vinculada antes de um único envio concorrente', async t => {
  const { ask, live, domain, address, receipt, db, wakes } = await wakeFixture(t)
  const request = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(), intent: 'begin',
    demand: { title: 'Iniciar diagnóstico', stage: 'consulta', repos: ['repo'] } }
  let release, started
  const sending = new Promise(resolve => { started = resolve })
  live.send = async () => {
    await new Promise(resolve => { release = resolve; started() })
    return receipt
  }
  const start = ask('start', request)
  await sending
  const [, , target, message] = wakes()[0]
  try {
    const job = db.jobs(domain.id).find(row => row.request.title === 'Iniciar diagnóstico')
    const key = `panel-start:${job.id}:${job.version}`
    const intent = db.flag(key)
    assert.deepEqual(intent, {
      v: 1, source: 'panel', intent: 'begin', status: 'unknown', jobId: job.id, version: job.version,
      domainId: domain.id, domainRevision: domain.revision, botId: domain.botId,
      chatId: address.slice('orca_session_id:'.length), at: intent.at, message,
    })
    assert.equal(target, address)
    assert.match(message, /^Início solicitado pelo painel Legion\./)
    assert.match(message, /sem stdin/)
    assert.ok(message.includes(` ${domain.id} ${job.id} begin\n`))
    assert.deepEqual(await ask('start', request), { id: job.id, version: job.version, notice: 'unknown' })
    assert.equal(wakes().length, 1)
  } finally {
    release()
  }
  const accepted = await start
  assert.equal(accepted.notice, 'accepted')
  assert.deepEqual(await ask('start', request), accepted)
  assert.equal(wakes().length, 1)
})

test('fila e reaviso não concedem início e reuso do requestId não promove uma criação anterior', async t => {
  const { ask, call, domain, db, wakes } = await wakeFixture(t)
  const enqueue = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    demand: { title: 'Só enfileirar diagnóstico', stage: 'consulta', repos: ['repo'] } }
  const job = await ask('start', enqueue)
  const key = `panel-start:${job.id}:${job.version}`
  assert.equal(wakes().length, 0)
  assert.equal(db.flag(key), undefined)
  assert.equal((await call('start', { ...enqueue, intent: 'begin' })).error, 'conflict')
  await ask('notifyLead', { domainId: domain.id, jobId: job.id, version: job.version, confirmed: true, intent: 'begin' })
  assert.equal(wakes().length, 1)
  assert.match(wakes()[0][3], /^Reaviso do painel Legion\./)
  assert.equal(db.flag(key), undefined)
})

test('novo pedido de início reenvia só o que não chegou e nunca concorre com um envio ativo', async t => {
  const { ask, call, live, domain, receipt, db, wakes } = await wakeFixture(t)
  const saved = await ask('start', { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    intent: 'begin', demand: { title: 'Repetir o início', stage: 'consulta', repos: ['repo'] } })
  assert.equal(saved.notice, 'accepted')
  const input = { domainId: domain.id, jobId: saved.id, version: saved.version, confirmed: true }
  const key = `panel-start:${saved.id}:${saved.version}`
  const base = { ...db.flag(key), status: 'unknown', at: Date.now() }
  delete base.requestId
  delete base.receipt
  // Aceito pelo Orca: consulta o recibo.
  assert.equal((await ask('beginDelivery', input)).status, 'timed_out')
  assert.equal(wakes().length, 1)
  // Envio ainda em curso em outra chamada.
  db.setFlag(key, base)
  assert.equal((await ask('beginDelivery', input)).status, 'unknown')
  assert.equal(wakes().length, 1)
  // Mensagem já visível na conversa.
  live.history.entries.push({ kind: 'message', role: 'user', text: base.message })
  db.setFlag(key, { ...base, finished: true })
  assert.equal((await ask('beginDelivery', input)).status, 'reconciled')
  assert.equal(wakes().length, 1)
  live.history.entries.length = 0
  // Recusa definitiva e resposta perdida liberam outro envio.
  live.send = async () => { throw Object.assign(new Error('unknown'), { refused: true }) }
  db.setFlag(key, { ...base, finished: true })
  assert.equal((await ask('beginDelivery', input)).status, 'refused')
  live.send = async () => { throw new Error('unknown') }
  assert.equal((await ask('beginDelivery', input)).status, 'unknown')
  live.send = async () => receipt
  assert.equal((await ask('beginDelivery', input)).status, 'timed_out')
  assert.equal(wakes().length, 4)
  assert.ok(wakes().every(args => args[3] === base.message))
  assert.equal(db.flag(key).intent, 'begin')
  // Um pedido feito a um Home anterior passa para o atual.
  db.setFlag(key, { ...base, chatId: randomUUID() })
  assert.equal((await ask('beginDelivery', input)).status, 'timed_out')
  assert.equal(db.flag(key).chatId, base.chatId)
  assert.equal(wakes().length, 5)
  assert.equal((await call('beginDelivery', { ...input, confirmed: false })).error, 'changed')
  inJob(db, domain.id, saved.id, row => { row.item = { number: 41, uid: 'item-fixture' } })
  assert.equal((await call('beginDelivery', { ...input, version: db.job(domain.id, saved.id).version })).error, 'binding')
  assert.equal(wakes().length, 5)
})

test('entrega salva sem Home aberto pode ser iniciada depois', async t => {
  const { ask, live, domain, db, wakes } = await wakeFixture(t)
  const chats = live.chats
  live.chats = []
  const saved = await ask('start', { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    intent: 'begin', demand: { title: 'Iniciar com o Home fechado', stage: 'consulta', repos: ['repo'] } })
  assert.equal(saved.notice, 'unknown')
  assert.equal(wakes().length, 0)
  live.chats = chats
  const input = { domainId: domain.id, jobId: saved.id, version: saved.version, confirmed: true }
  await ask('beginDelivery', input)
  assert.equal(wakes().length, 1)
  assert.match(wakes()[0][3], /^Início solicitado pelo painel Legion\./)
  assert.equal(db.flag(`panel-start:${saved.id}:${saved.version}`).intent, 'begin')
})

test('início pelo painel exige o Home local e a versão ainda sem vínculo no envio', async t => {
  const { ask, live, domain, address, db, wakes } = await wakeFixture(t)
  const request = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(), intent: 'begin',
    demand: { title: 'Conferir o endereço do início', stage: 'consulta', repos: ['repo'] } }
  live.session.places[0].hostId = 'remote'
  const saved = await ask('start', request)
  const key = `panel-start:${saved.id}:${saved.version}`
  assert.equal(saved.notice, 'unknown')
  assert.equal(db.flag(key), undefined)
  live.session.places[0].hostId = 'local'
  live.beforeShow = async () => {
    inJob(db, domain.id, saved.id, row => { row.chatId = address })
  }
  assert.equal((await ask('start', request)).notice, 'unknown')
  assert.equal(db.flag(key), undefined)
  assert.equal(wakes().length, 0)
})

test('reaviso concorrente admite um envio e reconcilia a resposta sem persistir a transcrição', async t => {
  const { ask, call, live, input, requestId, receipt, db, wakes } = await wakeFixture(t)
  assert.equal((await call('notifyLead', { ...input, confirmed: false })).error, 'changed')
  let release, started
  const sending = new Promise(resolve => { started = resolve })
  live.send = async () => {
    await new Promise(resolve => { release = resolve; started() })
    return receipt
  }
  const first = ask('notifyLead', input)
  await sending
  assert.equal((await ask('notifyLead', input)).status, 'unknown')
  release()
  assert.equal((await first).status, 'timed_out')
  assert.equal(wakes().length, 1)
  const [[, , , notice]] = wakes()
  live.nativeWait = { ...live.nativeWait, status: 'done', outcome: 'success', turn: 'own' }
  live.history.entries = [
    { kind: 'message', role: 'user', text: notice },
    { kind: 'message', role: 'assistant', text: 'Resposta de laboratório, fica somente no chat.' },
  ]
  assert.deepEqual(await ask('notifyLead', input), { status: 'answered', requestId, history: 'reply' })
  const persisted = db.flag(`wake:${input.jobId}:${input.version}`)
  assert.equal(persisted.receipt.requestId, requestId)
  assert.equal(JSON.stringify(persisted).includes('Resposta de laboratório'), false)
  assert.equal(wakes().length, 1)
})

test('recepção perdida repete apenas a requisição nativa original e /clear impede nova tentativa', async t => {
  const { ask, live, receipt, requestId, input, wakes } = await wakeFixture(t)
  live.nativeWait = { ...live.nativeWait, status: 'unproven', reason: 'admission_unknown' }
  live.send = async args => {
    if (args[4] === '--retry-request') return receipt
    throw Object.assign(new Error('unknown'), { requestId })
  }
  const first = await ask('notifyLead', input)
  assert.equal(first.status, 'unproven')
  assert.equal(first.requestId, requestId)
  assert.equal(wakes().length, 1)
  assert.equal((await ask('notifyLead', input)).status, 'unproven')
  assert.deepEqual(wakes()[1], [...wakes()[0], '--retry-request', requestId])
  live.nativeWait = { ...live.nativeWait, status: 'fenced', reason: 'context_replaced' }
  assert.equal((await ask('notifyLead', input)).status, 'fenced')
  assert.equal((await ask('notifyLead', input)).status, 'fenced')
  assert.equal(wakes().length, 2)
})

test('histórico truncado, resposta adjacente ambígua e envio sem requisição não viram confirmação', async t => {
  const { ask, live, input, wakes } = await wakeFixture(t)
  live.send = async () => { throw new Error('unknown') }
  assert.equal((await ask('notifyLead', input)).status, 'unknown')
  const [[, , , notice]] = wakes()
  const entry = { kind: 'message', role: 'user', text: notice }
  const response = { kind: 'message', role: 'assistant', text: 'A demanda está em análise.' }
  live.history.entries = [entry, response]
  live.history.limited = true
  assert.deepEqual(await ask('notifyLead', input), { status: 'unknown', requestId: null, history: 'limited' })
  live.history.limited = false
  live.history.entries = [entry, response, entry]
  assert.deepEqual(await ask('notifyLead', input), { status: 'unknown', requestId: null, history: 'ambiguous' })
  live.history.entries = [entry, { kind: 'message', role: 'user', text: 'Outra demanda.' }, response]
  assert.deepEqual(await ask('notifyLead', input), { status: 'reconciled', requestId: null, history: 'observed' })
  assert.equal(wakes().length, 1)
})

test('reaviso rejeita host, Home, item, Run e revisão divergentes antes do envio', async t => {
  const { ask, call, live, input, domain, bind, address, wakes } = await wakeFixture(t)
  assert.equal((await call('notifyLead', { ...input, version: input.version + 1 })).error, 'changed')
  live.session.places[0].hostId = 'remote'
  assert.equal((await call('notifyLead', input)).error, 'binding')
  live.session.places[0].hostId = 'local'
  live.chats[0].homeOf = 'other'
  assert.equal((await call('notifyLead', input)).error, 'binding')
  live.chats[0].homeOf = 'owner'
  input.version = bind().version
  live.item.owner = { botId: 'other-bot' }
  assert.equal((await call('notifyLead', input)).error, 'binding')
  live.item.owner = { botId: domain.botId }
  live.run.coordinator_handle = 'orca_session_id:' + randomUUID()
  assert.equal((await call('notifyLead', input)).error, 'binding')
  live.run.coordinator_handle = address
  live.chats[0].home = false
  assert.equal((await call('notifyLead', input)).error, 'binding')
  live.chats[0].home = true
  live.beforeShow = async () => {
    live.beforeShow = async () => {}
    await ask('saveDomain', { domainId: domain.id, revision: domain.revision, patch: { name: 'Revisado' }, requestId: randomUUID() })
  }
  assert.equal((await call('notifyLead', input)).error, 'changed')
  assert.equal(wakes().length, 0)
  assert.equal((await ask('notifyLead', input)).status, 'timed_out')
  assert.equal(wakes().length, 1)
})

test('o painel valida Home, item e Run antes de aprovar e recupera recibo mesmo se o Home desaparecer', async t => {
  const {live, db, input, bind, ask, call, wakes} = await wakeFixture(t,'entrega')
  const job = bind()
  leadReport(db,input.domainId,input.jobId,{version:job.version,stepId:'plano',outcome:'passed',
    requestId:randomUUID(),summary:'Plano',documents:{spec:'Objetivo',plan:'Passos'}})
  const current = db.job(input.domainId,input.jobId)
  const decision = current.decisions.at(-1)
  const action = {...input,version:current.version,stepId:decision.stepId,decisionId:decision.id,
    type:'approve',scope:decision.scope,requestId:randomUUID()}
  for (const [record,key,value] of [[live.chats[0],'homeOf','guest'],[live.session.places[0],'hostId','other'],
    [live.item.owner,'botId',null],[live.item,'uid','other'],[live.run,'objective','outra demanda']]) {
    const prior = record[key]
    record[key] = value
    assert.equal((await call('action',action)).error,'binding')
    record[key] = prior
  }
  assert.equal((await call('action',{...action,source:'chat'})).error,'permission')
  assert.equal(wakes().length, 0)
  const reply = await ask('action',action)
  assert.equal(reply.notice, 'accepted')
  assert.equal(wakes().length, 1)
  assert.match(wakes()[0][3], new RegExp('versão ' + reply.version + ','))
  live.chats = []
  assert.deepEqual(await ask('action',action),reply)
  assert.equal((await call('action',{...action,note:'outro'})).error,'conflict')
  assert.equal(wakes().length, 1)
})

test('ação confirmada grava antes de avisar e compartilha o recibo com o reaviso manual', async t => {
  const { ask, input, db, wakes, live, receipt, requestId } = await wakeFixture(t)
  let saved
  live.send = async () => {
    saved = db.job(input.domainId, input.jobId)
    return receipt
  }
  const action = { ...input, type: 'pause', requestId: randomUUID() }
  const result = await ask('action', action)
  assert.equal(saved.state, 'paused')
  assert.equal(saved.version, result.version)
  assert.equal(result.notice, 'accepted')
  assert.equal(wakes().length, 1)
  const manual = await ask('notifyLead', { ...input, version: result.version })
  assert.equal(manual.requestId, requestId)
  assert.equal(manual.status, 'timed_out')
  assert.equal(wakes().length, 1)
  assert.deepEqual(db.job(input.domainId, input.jobId), saved)
})

test('ação que libera trabalho pede continuação no chat e o reaviso manual confere a mesma mensagem', async t => {
  const { ask, input, db, bind, live, wakes } = await wakeFixture(t)
  inJob(db, input.domainId, input.jobId, row => { row.state = 'running' })
  const version = bind().version
  const paused = await ask('action', { ...input, version, type: 'pause', requestId: randomUUID() })
  assert.match(wakes()[0][3], /^Reaviso do painel Legion\./)
  const resumed = await ask('action', { ...input, version: paused.version, type: 'resume', requestId: randomUUID() })
  assert.equal(resumed.state, 'running')
  assert.equal(resumed.notice, 'accepted')
  const message = wakes()[1][3]
  assert.match(message, /^Continuação solicitada pelo painel Legion\./)
  assert.ok(message.includes('versão ' + resumed.version + ',') && message.includes(` ${input.domainId} ${input.jobId} continue\n`))
  live.history.entries = [{ kind: 'message', role: 'user', text: message }]
  live.nativeWait = { ...live.nativeWait, status: 'unproven' }
  const manual = await ask('notifyLead', { ...input, version: resumed.version })
  assert.deepEqual([manual.status, manual.history], ['reconciled', 'observed'])
  assert.equal(wakes().length, 2)
})

test('cancelamento de entrega vinculada avisa a conversa para encerrar o item', async t => {
  const { ask, call, input, bind, wakes } = await wakeFixture(t)
  const end = await ask('action', { ...input, version: bind().version, type: 'cancel', requestId: randomUUID() })
  assert.equal(end.state, 'cancelled')
  assert.equal(end.notice, 'accepted')
  assert.match(wakes()[0][3], /^Reaviso do painel Legion\./)
  assert.equal((await call('notifyLead', { ...input, version: end.version })).error, 'changed')
  assert.equal(wakes().length, 1)
})

test('a releitura do Fluxo recupera o pedido da conversa certa mesmo após outro intake e sem expor o chat', async t => {
  const { ask, db, domain, live } = await wakeFixture(t)
  const domainId = domain.id
  const chatId = randomUUID()
  live.chats.push({ id: chatId, home: false, closed: false, lastAsked: null, lastSaid: null })
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId })
  const follow = { chatId, after: Date.now() - 1000 }
  const read = () => ask('deliveries', { domainId, watch: true, follow })
  assert.equal((await read()).radar.tracked, true)
  const intake = (address, number) => createExecution(db, {
    domainId, domainRevision: domain.revision, requestId: randomUUID(), source: 'chat', chatId: address,
    intake: { kind: 'consulta', gaps: [], item: { number, uid: randomUUID() } },
    demand: { title: 'Conferir o projeto ' + number, stage: 'consulta', repos: ['repo'] },
  })
  const other = intake(randomUUID(), 51)
  assert.equal((await read()).latestIntake, null)
  assert.equal((await ask('deliveries', { domainId })).latestIntake.id, other.id)
  const target = intake('orca_session_id:' + chatId, 52)
  inJob(db, domainId, target.id, job => { job.state = 'done' })
  const newer = intake(randomUUID(), 53)
  const result = await read()
  assert.equal(result.latestIntake.id, target.id)
  assert.equal(result.radar.through, db.job(domainId, newer.id).createdAt)
  assert.equal(result.recent.find(row => row.id === target.id).hasChat, true)
  assert.ok(!JSON.stringify(result).includes(chatId))
  assert.equal((await ask('deliveries', { domainId })).latestIntake.id, newer.id)
})

test('Abrir chat cria uma conversa nova, reaproveita a vazia e volta à que já foi aberta', async t => {
  const { ask, call, input, bot, live, cli, wakes, address, db } = await wakeFixture(t)
  const home = address.slice('orca_session_id:'.length)
  const { domainId } = input
  const opened = () => cli.filter(args => args[2] === 'open').map(args => args[3])
  const launches = () => cli.filter(args => args[1] === 'launch')
  // Sem a pasta do bot no Orca, o Home continua sendo a entrada.
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: home })
  assert.deepEqual([opened(), launches().length], [[home], 0])
  // Com ela, nasce uma conversa na pasta do bot, com foco, sem enviar nada por ele.
  live.session.places[0].worktreeId = 'folder:bot-home'
  const fresh = randomUUID()
  live.launch = async () => ({ outcome: { kind: 'structured', sessionId: fresh } })
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: fresh })
  assert.deepEqual(launches(), [['agent', 'launch', '--agent', bot.agent, '--worktree', 'folder:bot-home', '--surface', 'chat', '--focus']])
  // A conversa vazia é reaproveitada: outro clique não cria mais uma aba.
  live.chats = [{ id: fresh, home: false, closed: false, lastAsked: null, lastSaid: null }, ...live.chats]
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: fresh })
  assert.deepEqual([opened().at(-1), launches().length], [fresh, 1])
  // Depois do pedido, Voltar ao chat retorna à mesma conversa; um novo pedido abre outra.
  live.chats = live.chats.map(chat => chat.id === fresh ? { ...chat, lastAsked: 'atualize as libs' } : chat)
  assert.deepEqual(await ask('openLeadChat', { domainId, chatId: fresh }), { chatId: fresh })
  assert.equal(launches().length, 1)
  const next = randomUUID()
  live.launch = async () => ({ outcome: { kind: 'structured', sessionId: next } })
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: next })
  // Conversas que ficaram vazias são fechadas ao abrir outra. Num Orca antigo, o painel recebe o alerta de versão.
  const closes = () => cli.filter(args => args[2] === 'close')
  assert.equal(closes().length, 0)
  const [idle, spare] = [randomUUID(), randomUUID()]
  const empty = id => ({ id, home: false, closed: false, lastAsked: null, lastSaid: null })
  live.chats = [empty(idle), empty(spare), ...live.chats]
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: idle })
  assert.deepEqual(closes(), [['bot', 'chats', 'close', spare, '--bot', bot.id]])
  live.version = '1.4.320'
  const old = await wakeFixture(t)
  old.live.version = '1.4.320'
  old.live.chats = [empty(idle), empty(spare), ...old.live.chats]
  assert.deepEqual(await old.ask('openLeadChat', { domainId: old.input.domainId }), { chatId: idle, update: { needed: '1.4.321', current: '1.4.320' } })
  assert.equal(old.cli.filter(args => args[2] === 'close').length, 0)
  live.chats = live.chats.filter(chat => ![idle, spare].includes(chat.id))
  // Uma entrega leva à conversa que a pediu, sem expor o endereço dela, mesmo que o Orca a tenha fechado.
  const origin = randomUUID()
  inJob(db, domainId, input.jobId, row => { row.chatId = 'orca_session_id:' + origin })
  const delivery = await ask('delivery', { domainId, jobId: input.jobId })
  assert.equal(delivery.hasChat, true)
  assert.equal(delivery.chatId, undefined)
  const kept = live.chats
  live.closed = [...kept, { id: origin, home: false, closed: true, lastAsked: 'pedido', lastSaid: 'resposta' }]
  assert.deepEqual(await ask('openLeadChat', { domainId, jobId: input.jobId }), { chatId: origin })
  live.closed = []
  live.chats = kept
  // Um vínculo que sumiu nunca abre outra conversa vazia em seu lugar.
  const beforeMissing = [opened().length, launches().length]
  assert.equal((await call('openLeadChat', { domainId, jobId: input.jobId })).error, 'binding')
  assert.deepEqual([opened().length, launches().length], beforeMissing)
  // Recusa do Orca leva ao Home; resposta perdida não tenta de novo.
  live.launch = async () => { throw new Error('unavailable') }
  assert.deepEqual(await ask('openLeadChat', { domainId }), { chatId: home })
  live.launch = async () => { throw new Error('timeout') }
  const before = opened().length
  assert.equal((await call('openLeadChat', { domainId })).ok, false)
  assert.equal(opened().length, before)
  assert.equal(wakes().length, 0)
})

test('aba fechada pelo Orca é reaberta sem foco e conversa excluída continua recusada', async t => {
  const { ask, input, bot, bind, live, cli, wakes, address } = await wakeFixture(t)
  const [chat] = live.chats
  const version = bind().version
  live.closed = [{ ...chat, closed: true }]
  live.chats = []
  const paused = await ask('action', { ...input, version, type: 'pause', requestId: randomUUID() })
  assert.equal(paused.notice, 'accepted')
  const opened = cli.filter(args => args[2] === 'open')
  assert.deepEqual(opened, [['bot', 'chats', 'open', address.slice('orca_session_id:'.length), '--bot', bot.id]])
  live.chats = []
  live.closed = []
  const resumed = await ask('action', { ...input, version: paused.version, type: 'resume', requestId: randomUUID() })
  assert.equal(resumed.notice, 'unknown')
  assert.equal(cli.filter(args => args[2] === 'open').length, 1)
  assert.equal(wakes().length, 1)
})

test('falha de envio preserva a ação e a versão, sem nova mensagem no replay', async t => {
  const { ask, input, db, live, wakes } = await wakeFixture(t)
  live.send = async () => { throw new Error('timeout') }
  const action = { ...input, type: 'pause', requestId: randomUUID() }
  const result = await ask('action', action)
  assert.equal(result.notice, 'unknown')
  assert.equal(result.version, input.version + 1)
  assert.deepEqual(await ask('action', action), result)
  assert.equal((await ask('notifyLead', { ...input, version: result.version })).status, 'unknown')
  assert.equal(wakes().length, 1)
  assert.equal(db.job(input.domainId, input.jobId).version, result.version)
})

test('não avisa em ação sem confirmação, conflito ou entrega encerrada', async t => {
  const { ask, call, input, wakes } = await wakeFixture(t)
  const paused = await ask('action', { ...input, type: 'pause', confirmed: false, requestId: randomUUID() })
  assert.equal(paused.notice, undefined)
  assert.equal((await call('action', { ...input, type: 'resume', requestId: randomUUID() })).error, 'conflict')
  const end = await ask('action', { ...input, version: paused.version, type: 'cancel', requestId: randomUUID() })
  assert.equal(end.state, 'cancelled')
  assert.equal(end.notice, undefined)
  assert.equal((await call('notifyLead', { ...input, version: end.version })).error, 'changed')
  assert.equal(wakes().length, 0)
})

test('Home indisponível após a gravação exige reaviso explícito e nunca refaz a ação', async t => {
  const { ask, input, db, live, wakes } = await wakeFixture(t)
  const chats = live.chats
  live.chats = []
  const action = { ...input, type: 'pause', requestId: randomUUID() }
  const saved = await ask('action', action)
  assert.equal(saved.notice, 'unknown')
  live.chats = chats
  assert.deepEqual(await ask('action', action), saved)
  assert.equal(wakes().length, 0)
  assert.equal((await ask('notifyLead', { ...input, version: saved.version })).status, 'timed_out')
  assert.equal(wakes().length, 1)
  assert.equal(db.job(input.domainId, input.jobId).version, saved.version)
})

test('reaviso manual em corrida com aviso automático não dispara outro envio', async t => {
  const { ask, input, db, live, wakes, receipt } = await wakeFixture(t)
  let started, release
  const sending = new Promise(resolve => { started = resolve })
  live.send = async () => {
    await new Promise(resolve => { release = resolve; started() })
    return receipt
  }
  const action = ask('action', { ...input, type: 'pause', requestId: randomUUID() })
  await sending
  const version = db.job(input.domainId, input.jobId).version
  try {
    assert.equal((await ask('notifyLead', { ...input, version })).status, 'unknown')
    assert.equal(wakes().length, 1)
  } finally {
    release()
  }
  assert.equal((await action).notice, 'accepted')
  assert.equal(wakes().length, 1)
})

test('o teste de MCP do orquestrador consulta o bot, não a política dos especialistas', async t => {
  let fail = false
  const { ask, create, bot } = await fixture(t, args => {
    if (args.join(' ') === 'bot tools --bot fixture-lead') {
      if (fail) throw new Error('timeout')
      return { own: [{ name: 'Sentry' }], inherited: [], hostMcpServers: false, problems: {} }
    }
    assert.fail('Unexpected CLI call ' + args.join(' '))
  })
  const domain = await create('Atlas', { botId: bot.id })
  const profiles = domain.profiles.map(p => p.id === 'orchestrator' ? { ...p, mcp: ['jira', 'Sentry'], github_leitura: true, github_toolsets: '' } : p)
  const saved = await ask('saveDomain', { domainId: domain.id, revision: domain.revision, requestId: randomUUID(), patch: { profiles } })
  const scope = { domainId: domain.id, revision: saved.revision }
  const probe = name => ask('probeMcp', { ...scope, profileId: 'orchestrator', name })
  assert.equal((await probe('jira')).status, 'unavailable')
  assert.equal((await probe('Sentry')).status, 'available')
  const profile = saved.profiles.find(p => p.id === 'orchestrator')
  const { warnings } = await ask('profileDiagnosis', { ...scope, profile })
  assert.match(warnings.join(' '), /sem acesso confirmado no bot: jira\./)
  fail = true
  assert.match((await ask('profileDiagnosis', { ...scope, profile })).warnings.join(' '), /não os conecta ao bot/)
})

test('Abrir em aba grava só o endereço da entrega na pasta do bot e não muda a publicação', async t => {
  const { call, ask, input, db, cli, botsFolder, bot } = await wakeFixture(t)
  assert.equal((await call('publication', { ...input, action: 'tab', payload: {} })).error, 'conflict')
  const job = inJob(db, input.domainId, input.jobId, row => {
    row.managedDelivery = true
    row.item = { number: 41, uid: 'item-fixture' }
    row.publication = { phase: 'pr', repos: [{ repo: 'repo', files: [] }], seen: [], comments: [] }
  })
  await ask('publication', { ...input, version: job.version, action: 'tab', payload: {} })
  const path = join(botsFolder, bot.id, 'legion', 'code-review-41.legion')
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { review: { domainId: input.domainId, jobId: input.jobId } })
  assert.deepEqual(cli.filter(args => args[1] === 'open'), [['plugin', 'open', 'local.legion', '--editor', path]])
  assert.equal(db.job(input.domainId, input.jobId).version, job.version)
})

test('Abrir documentos em aba leva o documento pedido, plano ou especificação, e ignora outro valor', async t => {
  const { ask, input, db, cli, botsFolder, bot } = await wakeFixture(t)
  inJob(db, input.domainId, input.jobId, row => {
    row.item = { number: 41, uid: 'item-fixture' }
    row.documents = { revision: 1, documents: [{ kind: 'spec' }, { kind: 'plan' }] }
  })
  const path = join(botsFolder, bot.id, 'legion', 'especificacao-41.legion')
  const saved = async () => JSON.parse(await readFile(path, 'utf8')).documents
  const scope = { domainId: input.domainId, jobId: input.jobId }
  await ask('openDocuments', { ...scope, kind: 'plan' })
  assert.deepEqual([(await saved()).kind, (await saved()).jobId], ['plan', input.jobId])
  await ask('openDocuments', { ...scope, kind: '../segredo', focus: 'R1.1' })
  assert.deepEqual([(await saved()).kind, (await saved()).focus], [undefined, 'R1.1'])
  assert.equal(cli.filter(args => args[1] === 'open').length, 2)
})

test('Editar no Orca abre o arquivo da entrega na linha pedida e recusa o que não está nela', async t => {
  const { call, ask, input, db, cli } = await wakeFixture(t)
  const job = inJob(db, input.domainId, input.jobId, row => {
    row.managedDelivery = true
    row.branchBindings = { repo: { workspace: '/tmp/entrega', branch: 'feature/teste' } }
    row.publication = { phase: 'pr', repos: [{ repo: 'repo', files: [
      { path: 'src/main.ts', diff: 'diff --git a/x b/x\n+novo' }, { path: 'src/velho.ts', diff: 'diff --git a/y b/y\ndeleted file mode 100644\n-velho' }] }], seen: [], comments: [] }
  })
  const edit = payload => call('publication', { ...input, version: job.version, action: 'edit', payload: { repo: 'repo', ...payload } })
  await ask('publication', { ...input, version: job.version, action: 'edit', payload: { repo: 'repo', path: 'src/main.ts', line: 7 } })
  const opened = () => cli.filter(args => args[0] === 'file')
  assert.deepEqual(opened(), [['file', 'open', 'src/main.ts', '--line', '7', '--worktree', 'path:/tmp/entrega', '--focus']])
  for (const payload of [{ path: 'src/velho.ts' }, { path: '../fora.ts' }, { path: 'src/main.ts', line: 0 }]) assert.equal((await edit(payload)).error, 'binding')
  assert.equal(opened().length, 1)
  assert.equal(db.job(input.domainId, input.jobId).version, job.version)
})

test('descoberta não grava, vínculo é explícito e troca de ID não transfere acesso', async t => {
  const { ask, call, create, setServers, cli } = await fixture(t)
  const domain = await create('Equipe MCP', { repos: ['repo', 'outro'] })
  const domainId = domain.id
  const { integrations } = await ask('teamCatalog', { domainId })
  assert.equal(integrations.find(s => s.name === 'Local Fixture').id, 'local-1')
  assert.deepEqual(await ask('domain', { domainId }), domain)
  const profiles = structuredClone(domain.profiles)
  const dev = profiles.find(p => p.id === 'developer')
  const binding = { name: 'Local Fixture', id: 'local-1', transport: 'http', host: 'local', source: 'orca' }
  dev.mcp = [binding.name]
  dev.soul = 'Instruções personalizadas'
  const request = revision => ({ domainId, revision, requestId: randomUUID(), patch: { profiles } })
  assert.equal((await call('saveDomain', request(1))).error, 'profile')
  dev.mcpBindings = [binding]
  const action = request(1)
  const saved = await ask('saveDomain', action)
  const calls = cli.length
  setServers([{ ...binding, id: 'local-2' }])
  assert.deepEqual(await ask('saveDomain', action), saved)
  assert.equal(cli.length, calls)
  await ask('refreshMcp')
  assert.deepEqual(await ask('domain', { domainId }), saved)
  dev.modelo = 'modelo-editado'
  const edited = await ask('saveDomain', request(2))
  assert.deepEqual(edited.profiles, profiles)
  assert.deepEqual(edited.repos, domain.repos)
  dev.mcpBindings = [{ ...binding, id: 'forged' }]
  assert.equal((await call('saveDomain', request(3))).error, 'changed')
  delete dev.mcpBindings
  assert.equal((await call('saveDomain', request(3))).error, 'profile')
  dev.mcp = []
  await ask('saveDomain', request(3))
  assert.deepEqual(await ask('domain', { domainId, revision: 2 }), saved)
})

test('stack usa o checkout registrado e a seleção por projeto mantém histórico, recibo e perfis originais', async t => {
  const { ask, call, create, workspace } = await fixture(t)
  const d = await create('Skills locais', { repos: ['app', 'api'] })
  const domainId = d.id
  for (const repo of d.repos) execFileSync('git', ['init', '-q', join(workspace, repo)])
  await writeFile(join(workspace, 'app', 'package.json'), JSON.stringify({dependencies:{detox:'*'}, privateData:'secret'}))
  await writeFile(join(workspace, 'api', 'go.mod'), 'module private')
  const q = { domainId, revision: d.revision }
  const app = await ask('projectStack', { ...q, repo:'app' })
  assert.deepEqual(app, {tags:['detox','node'], partial:false})
  assert.deepEqual((await ask('projectStack', { ...q, repo:'api' })).tags, ['go'])
  assert.equal((await call('projectStack', { ...q, repo:'../app' })).error, 'binding')
  const {skillTargets} = await ask('teamCatalog', {domainId})
  assert.deepEqual(await ask('domain', {domainId}), d)
  const profiles = structuredClone(d.profiles)
  const qa = profiles.find(p => p.id === 'qa-engineer')
  qa.projectSkills = [{targetKey:'legacy-' + '1'.repeat(64), skills:['detox-skill']}]
  const action = {...q, patch:{profiles}, requestId:randomUUID()}
  assert.equal((await call('saveDomain', action)).error, 'binding')
  qa.projectSkills[0].targetKey = skillTargets.find(row => row.alias === 'app').key
  const saved = await ask('saveDomain', action)
  assert.deepEqual(saved.profiles, profiles)
  assert.deepEqual(await ask('saveDomain', action), saved)
  assert.deepEqual(await ask('domain', q), d)
  assert.equal((await call('projectStack', { ...q, repo:'api' })).error, 'conflict')
  const [old] = await ask('history', {domainId, before:saved.revision})
  const restored = await ask('restoreDomain', {domainId, revision:saved.revision, selected:old.revision,
    hash:old.hash, requestId:randomUUID()})
  assert.deepEqual(restored.profiles, d.profiles)
  assert.deepEqual(restored.repos, d.repos)
})

test('remarcar HTTP pelo setup não recupera acesso por nome nem transfere ferramentas entre projetos', async t => {
  const { ask, create, setServers, call } = await fixture(t)
  const domain = await create('Reconfiguração', { repos: ['app', 'api'] })
  const profile = domain.profiles.find(row => row.id === 'developer')
  const { agente, modelo, esforco, skills } = profile
  const edit = (revision, mcp) => ({ domainId: domain.id, revision, profileId: profile.id,
    requestId: randomUUID(), values: { agente, modelo, esforco, skills, mcp } })
  const request = edit(1, ['Local Fixture'])
  const first = await ask('saveContextualProfile', request)
  const selected = team => team.profiles.find(row => row.id === profile.id)
  assert.equal(selected(first).mcpBindings[0].id, 'local-1')
  await ask('saveContextualProfile', edit(2, []))
  setServers([{ name: 'Local Fixture', transport: 'http', id: 'local-2' }])
  assert.deepEqual(await ask('saveContextualProfile', request), first)
  const again = await ask('saveContextualProfile', edit(3, ['Local Fixture']))
  assert.equal(selected(again).mcpBindings[0].id, 'local-2')
  assert.equal(selected(again).mcpBindings[0].access, undefined)
  setServers([{ name: 'Billing', id: 'billing', transport: 'stdio', pluginKey: 'org.asaas' }])
  assert.equal((await call('saveContextualProfile', edit(4, ['Billing']))).error, 'permission')
  assert.deepEqual(await ask('domain', { domainId: domain.id }), again)
})
