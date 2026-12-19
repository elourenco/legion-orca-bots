import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { userAction } from '../plugin/executions.mjs'
import { detail, focusedProject, summary } from '../plugin/orca.mjs'
import { recoverAttempt } from '../plugin/recovery.mjs'
import { Store } from '../plugin/store.mjs'
import { activeRepository, projectCoverage } from '../plugin/workspace.mjs'
import { registerHandlers } from '../plugin/worker.mjs'

const fixtures = new URL('./fixtures/legion-0.1.17/', import.meta.url)
const workspace = '/tmp/legion-compat'
const repo = workspace + '/web'
const project = { id: 'project', hostId: 'local', path: repo }

function bridge(storage, methods = {}) {
  const calls = []
  const replies = {
    'workspace.readContext': { workspaceId: 'focused' },
    'workspace.list': { workspaces: [{ id: 'focused', hostId: 'local', projectId: 'project' }] },
    'project.list': { projects: [project] },
    'storage.get': ({ key }) => ({ value: storage[key] ?? null }),
    ...methods,
  }
  const host = { call: async (method, args) => {
    calls.push(method)
    assert.ok(Object.hasOwn(replies, method), 'Chamada inesperada: ' + method)
    const result = replies[method]
    return structuredClone(typeof result === 'function' ? result(args) : result)
  } }
  return { host, calls }
}

test('contexto e inventário usam as superfícies suportadas e degradam quando faltam dados', async () => {
  const { host, calls } = bridge({})
  assert.equal(await activeRepository(host), repo)
  assert.deepEqual(calls, ['workspace.readContext', 'workspace.list', 'project.list'])
  const noFocus = bridge({}, { 'workspace.readContext': {} })
  assert.equal(await activeRepository(noFocus.host), null)
  assert.deepEqual(noFocus.calls, ['workspace.readContext'])

  const grouped = { ...project, projectGroupId: 'fixture-group' }
  assert.deepEqual(await focusedProject(bridge({}, { 'project.list': { projects: [grouped] } }).host), grouped)
  for (const projects of [[], [project, project], [{ ...project, hostId: 'remote' }]]) {
    assert.equal(await activeRepository(bridge({}, { 'project.list': { projects } }).host), null)
  }
  await assert.rejects(activeRepository(bridge({}, { 'project.list': { projects: [null] } }).host), /unavailable/)

  const callsToCli = []
  const cli = async args => {
    callsToCli.push(args)
    return args[0] === 'repo' ? { repos: [{ id: 'repo', path: repo }] }
      : { projects: [{ ...grouped, sourceRepoIds: ['repo'], displayName: 'Atlas' }] }
  }
  assert.deepEqual(await projectCoverage({ workspace, names: ['web', 'missing'] }, undefined, cli),
    ['Projeto · Atlas', 'Pasta fora do inventário'])
  assert.deepEqual(callsToCli, [['repo', 'list'], ['project', 'list']])
  await assert.rejects(projectCoverage({ workspace, names: ['web'] }, undefined, async () => ({})), /unavailable/)
})

test('histórico legado lê a decisão e exige item atual antes de navegar para a sessão', async () => {
  const bot = { id: 'fixture-lead' }
  const at = 1797472800000
  const item = {
    number: 1, uid: 'fixture-item', owner: { botId: bot.id }, status: 'needs_you', lastEventId: 'e2', updatedAt: at,
    chat: { id: 'chat:orca_session_id:fixture-session', kind: 'chat' }, question: { gist: 'Manter o filtro?' },
  }
  assert.equal(summary(item, bot).question, 'Manter o filtro?')
  for (const id of ['chat:', 'chat:-x', 'bot-group-member-fixture', 'chat:bot-group-member-fixture']) {
    assert.equal(summary({ ...item, chat: { ...item.chat, id } }, bot).canOpen, false)
  }
  const events = [{ id: 'e1', at, kind: 'made', data: { status: 'planned' } },
    { id: 'e2', at, kind: 'status', data: { to: 'needs_you' } }]
  const read = async () => ({ item, events })
  assert.deepEqual((await detail(bot, item, undefined, read)).changes.map(event => event.status), ['needs_you', 'planned'])
  await assert.rejects(detail(bot, item, undefined, async () => ({ item, events: [events[0], null] })), /history/)
  const calls = []
  const open = (request, signal) => detail(bot, { ...item, open: true, ...request }, signal, async args => {
    calls.push(args)
    return { item }
  })
  await assert.rejects(open({ lastEventId: 'e1' }), /changed/)
  assert.deepEqual(calls, [['item', 'show', '1']])
  assert.deepEqual(await open({}), { opened: true })
  assert.deepEqual(calls.at(-1), ['chats', 'open', item.chat.id, '--bot', bot.id, '--focus'])
})

async function worker(t, legacy) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-compat-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const storage = legacy ? JSON.parse(await readFile(new URL('storage.json', fixtures), 'utf8')) : {}
  if (legacy) {
    // O dump pode inserir as reservas antes de criar a tabela jobs.
    const database = new DatabaseSync(join(folder, 'state.sqlite'), { enableForeignKeyConstraints: false })
    try {
      database.exec(await readFile(new URL('state.sql', fixtures), 'utf8'))
      assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), [])
    } finally {
      database.close()
    }
  }
  const handlers = new Map()
  const { host, calls } = bridge(storage)
  const instance = registerHandlers({ host, panels: { handle: (name, fn) => handlers.set(name, fn) } }, {
    folder,
    local: async () => assert.fail('Leitura de estado não pode chamar a CLI'),
  })
  const call = async (name, input = {}) => {
    const reply = await handlers.get(name)(input, { signal: new AbortController().signal })
    assert.equal(reply.ok, true, name + ' retornou ' + reply.error)
    return reply.data
  }
  return { call, calls, folder, dispose: () => instance.dispose() }
}

test('instalação limpa inicia sem domínio, seleção nem rascunhos', async t => {
  const app = await worker(t, false)
  try {
    const view = await app.call('overview')
    assert.deepEqual(view.domains, [])
    assert.equal(view.active, null)
    assert.deepEqual(await app.call('drafts'), [])
  } finally {
    app.dispose()
  }
})

test('estado persistido pela 0.1.17 conserva revisão, seleção legada e entregas ao reabrir', async t => {
  const app = await worker(t, true)
  let domainId, list
  try {
    const { active, domains } = await app.call('overview')
    domainId = domains[0].id
    assert.equal(active, domainId)
    assert.deepEqual(domains[0].counts, { running: 0, decisions: 1, blocked: 1, queued: 0, paused: 0 })
    assert.deepEqual((await app.call('history', { domainId })).map(row => row.revision), [2, 1])
    const { profiles } = await app.call('domain', { domainId })
    assert.match(profiles.find(profile => profile.id === 'reviewer').soul, /compatibilidade do contrato/)
    const drafts = await app.call('drafts')
    assert.deepEqual(drafts.map(draft => draft.fields.grupo), ['Atlas legado', 'Norte'])
    assert.equal(drafts[0].selection.reviewer, 'fixture-reviewer')
    assert.equal(await app.call('resume'), drafts[0].id)
    list = await app.call('deliveries', { domainId })
    assert.deepEqual(list.items.map(job => job.state).sort(), ['decision', 'unknown'])
    assert.deepEqual(await app.call('deliveries', { domainId }), list)
    assert.equal(app.calls.includes('storage.set'), false)
  } finally {
    app.dispose()
  }

  const store = new Store(app.folder)
  try {
    const decisionJob = store.job(domainId, list.items.find(job => job.state === 'decision').id)
    const [decision] = decisionJob.decisions
    assert.equal(decision.state, 'open')
    assert.throws(() => userAction(store, {
      domainId, jobId: decisionJob.id, version: decisionJob.version, stepId: decision.stepId, decisionId: decision.id,
      scope: decision.scope, confirmed: true, source: 'chat', type: 'approve', requestId: 'fixture-native-text',
    }), /permission/)
    assert.deepEqual(store.job(domainId, decisionJob.id), decisionJob)

    const uncertain = store.job(domainId, list.items.find(job => job.state === 'unknown').id)
    const step = uncertain.nodes.find(node => node.state === 'unknown')
    assert.equal(step.attempts[0].receipt, 'fixture-dispatch-request')
    const calls = []
    await assert.rejects(recoverAttempt(store, uncertain, { stepId: step.id, version: uncertain.version }, async args => {
      calls.push(args[1])
      return { runId: uncertain.runId, tasks: [] }
    }, {}), /unknown/)
    assert.deepEqual(calls, ['task-list'])
    assert.deepEqual(store.job(domainId, uncertain.id), uncertain)
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM claims WHERE job=?').get(uncertain.id).n, 1)
    assert.equal(store.integrity(), true)
  } finally {
    store.close()
  }
})
