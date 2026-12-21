import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { coordinate } from '../plugin/coordinator.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'
import { ownChat, verifyChatSession } from '../plugin/runtime.mjs'
import { localDataDir, verifyManualChat } from '../plugin/side-chat.mjs'

const chatId = 'a9aef968-f820-4768-9d91-ce4dabb93e60'
const worktreeId = 'folder:f825e574-1cd5-4408-aac9-5105c4f7288c'
const place = { kind: 'chat', orcaSessionId: chatId, hostId: 'local', worktreeId }
const session = { kind: 'chat', orcaSessionId: chatId, places: [place] }

function activateJournal(t, dataDir) {
  const previous = process.env.ORCA_USER_DATA_PATH
  process.env.ORCA_USER_DATA_PATH = dataDir
  t.after(() => {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH
    else process.env.ORCA_USER_DATA_PATH = previous
  })
}

function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'legion-side-chat-'))
  const journal = new DatabaseSync(join(dataDir, 'agent-session-domain.db'))
  const orchestration = new DatabaseSync(join(dataDir, 'orchestration.db'))
  t.after(() => {
    orchestration.close()
    journal.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  journal.exec(`
    CREATE TABLE journal_chat_state(
      session_id, workspace_id, epoch, retained_sequence, context_boundary, history_origin_json);
    CREATE TABLE journal_delivered_prompts(session_id, epoch, sequence, sequence_index, ordinal, item_id);
    CREATE TABLE journal_items(session_id, epoch, item_id, payload_json);
    CREATE TABLE journal_submission_attempts(
      session_id, epoch, item_id, current, admitted_personal, dispatch_state, payload_json, admission_body_json);
  `)
  journal.prepare('INSERT INTO journal_chat_state VALUES (?, ?, ?, 0, 0, NULL)').run(chatId, worktreeId, 'epoch')
  orchestration.exec(`
    CREATE TABLE bot_conversation_acts_for(session_id, acts_for, triggered_by, list_holder);
    CREATE TABLE messages(id, to_handle);
    CREATE TABLE bot_requests(message_id);
  `)
  orchestration.prepare('INSERT INTO bot_conversation_acts_for VALUES (?, ?, NULL, NULL)')
    .run(chatId, JSON.stringify([{ kind: 'owner' }]))

  return {
    dataDir,
    addPrompt(position, { body = { typedBy: { by: 'host' } }, origin = 'client' } = {}) {
      const itemId = 'item-' + position
      journal.prepare('INSERT INTO journal_delivered_prompts VALUES (?, ?, ?, 0, ?, ?)')
        .run(chatId, 'epoch', position, position, itemId)
      journal.prepare('INSERT INTO journal_items VALUES (?, ?, ?, ?)')
        .run(chatId, 'epoch', itemId, JSON.stringify({ body }))
      journal.prepare('INSERT INTO journal_submission_attempts VALUES (?, ?, ?, 1, 1, ?, ?, ?)')
        .run(chatId, 'epoch', itemId, 'accepted', JSON.stringify({ origin, source: { kind: 'user' } }), JSON.stringify(body))
    },
    delegate() {
      orchestration.prepare('INSERT INTO messages VALUES (?, ?)').run('mail-1', 'orca_session_id:' + chatId)
      orchestration.prepare('INSERT INTO bot_requests VALUES (?)').run('mail-1')
    },
    clearHistory() {
      journal.exec('UPDATE journal_chat_state SET context_boundary = 2')
    },
    changeOwner() {
      orchestration.exec("UPDATE bot_conversation_acts_for SET acts_for = '[{\"kind\":\"member\"}]'")
    },
    verify: () => verifyManualChat(session, chatId, { dataDir }),
  }
}

test('lateral aceita entrada manual e recusa turno nativo ou conversa limpa', t => {
  const f = fixture(t)
  f.addPrompt(1)
  assert.doesNotThrow(() => f.verify())
  f.addPrompt(2, { body: { from: { orchestration: { message: 'mail-notice' } } }, origin: 'host' })
  assert.throws(() => f.verify(), /binding/)
  f.addPrompt(3)
  assert.doesNotThrow(() => f.verify())
  f.clearHistory()
  assert.throws(() => f.verify(), /binding/)
})

test('pasta de dados do Orca usa o nome em minúsculas de cada sistema', () => {
  const home = '/home/pessoa'
  assert.equal(localDataDir({ env: {}, platform: 'linux', home }), join(home, '.config', 'orca'))
  assert.equal(localDataDir({ env: { XDG_CONFIG_HOME: '/dados' }, platform: 'linux', home }), join('/dados', 'orca'))
  assert.equal(localDataDir({ env: {}, platform: 'darwin', home }), join(home, 'Library', 'Application Support', 'orca'))
  assert.equal(localDataDir({ env: { ORCA_USER_DATA_PATH: '/perfil' }, platform: 'linux', home }), '/perfil')
  assert.equal(localDataDir({ env: {}, platform: 'win32', home }), '')
})

test('lateral recusa entrada via agent send, dispositivo pareado ou automação', async t => {
  const causes = {
    cli: { body: {}, origin: 'host' },
    device: { body: { typedBy: { by: 'device', deviceId: 'peer' } } },
    automation: { body: { typedBy: { by: 'host' }, origin: 'automation-run' } },
  }
  for (const [cause, prompt] of Object.entries(causes)) {
    await t.test(cause, t => {
      const f = fixture(t)
      f.addPrompt(1, prompt)
      f.addPrompt(2)
      assert.throws(() => f.verify(), /binding/)
    })
  }
})

test('lateral recusa delegação registrada e identidade de membro', async t => {
  for (const mutate of ['delegate', 'changeOwner']) {
    await t.test(mutate, t => {
      const f = fixture(t)
      f.addPrompt(1)
      f[mutate]()
      assert.throws(() => f.verify(), /binding/)
    })
  }
})

test('sessão do Orca confirma apenas uma instância local com o mesmo id', async () => {
  const call = result => async args => {
    assert.deepEqual(args, ['agent', 'show', 'orca_session_id:' + chatId])
    return result
  }
  assert.equal(await verifyChatSession(call(session), chatId), session)
  for (const places of [[], [place, place], [{ ...place, hostId: 'peer' }], [{ ...place, orcaSessionId: 'elsewhere' }]]) {
    await assert.rejects(verifyChatSession(call({ ...session, places }), chatId), /binding/)
  }
})

test('bot remoto, Home alheio e origem ambígua falham antes de inspecionar o journal', async () => {
  const owner = { id: chatId, self: true, home: true }
  const side = { ...owner, home: false }
  const job = { botId: 'lead', domainId: 'dona', allowSideChat: true }
  const call = (chats, items = { botId: 'lead' }) => async args => {
    if (args[1] === 'chats') return { chats }
    if (args[1] === 'item') return items
    assert.fail('sessão lateral inválida não deve chegar a agent show')
  }
  assert.equal(await ownChat(call([owner]), job), chatId)
  for (const [chats, items] of [
    [[owner], { botId: 'elsewhere' }],
    [[side], { botId: 'lead', hostId: 'remote' }],
    [[{ ...owner, homeOf: 'someone-else' }]],
    [[side, { ...side, self: false }]],
  ]) await assert.rejects(ownChat(call(chats, items), job), /binding/)
})

test('runtime entrega o id de admissão ao intake e exige o item imutável para continuar', async t => {
  const f = fixture(t)
  activateJournal(t, f.dataDir)
  f.addPrompt(1)
  const call = async args => {
    if (args[1] === 'chats') return { chats: [{ id: chatId, self: true, home: false }] }
    if (args[1] === 'item') return { botId: 'lead' }
    assert.deepEqual(args, ['agent', 'show', 'orca_session_id:' + chatId])
    return session
  }
  const domain = { botId: 'lead', domainId: 'dona' }
  let promptId
  assert.equal(await ownChat(call, { ...domain, allowSideChat: true }, {
    onManualPrompt: id => { promptId = id },
  }), chatId)
  assert.equal(promptId, 'item-1')
  const item = { uid: 'item-123', number: 123 }
  const execution = { ...domain, chatId, source: 'chat', versionedPlanning: true, intake: { item }, item }
  f.addPrompt(2, { body: { from: { orchestration: { message: 'mail-notice' } } }, origin: 'host' })
  assert.equal(await ownChat(call, execution), chatId)
  await assert.rejects(ownChat(call, { ...execution, item: { ...item, number: 124 } }), /binding/)
  await assert.rejects(ownChat(call, { ...domain, allowSideChat: true }), /binding/)
  // Limpar a conversa ou receber um pedido de outro bot não solta a entrega já vinculada.
  f.clearHistory()
  f.delegate()
  assert.equal(await ownChat(call, execution), chatId)
  await assert.rejects(ownChat(call, { ...execution, chatId: 'other' }), /binding/)
  await assert.rejects(ownChat(call, { ...domain, allowSideChat: true }), /binding/)
})

test('intake lateral deduplica concorrência e replay após fechar o item', async t => {
  const f = fixture(t)
  activateJournal(t, f.dataDir)
  f.addPrompt(1)
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = store.saveDomain(await newDomain({
    name: 'Dona Teste', workspace: '/tmp/legion-side-fixtures', repos: ['api'],
  }, { id: 'lead-fixture', name: 'Orchestrator de Teste', agent: 'claude' }), randomUUID())
  const items = new Map()
  const runs = new Map()
  const call = async args => {
    switch (args.slice(0, 3).join(' ')) {
      case 'bot item list': return { botId: domain.botId }
      case 'bot item add': {
        const number = items.size + 1
        const item = { number, uid: 'item-' + number, owner: { botId: domain.botId },
          status: 'in_progress', chat: { id: chatId } }
        items.set(number, item)
        return { item }
      }
      case 'bot item show': return { item: items.get(Number(args[3])) }
      case 'orchestration run-create --objective': {
        const id = 'run-' + (runs.size + 1)
        const run = { id, objective: args[3], coordinator_handle: 'orca_session_id:' + chatId }
        runs.set(id, run)
        return { run }
      }
      case 'orchestration run-show --id': return { run: runs.get(args[3]) }
      case 'agent show orca_session_id:' + chatId: return session
      case 'bot chats': return { chats: [{ id: chatId, self: true, home: false }] }
    }
    assert.fail('Chamada Orca inesperada: ' + args.join(' '))
  }
  const intake = () => coordinate(store, domain.id, '-', 'intake', {
    newItem: true,
    demand: { stage: 'consulta', title: 'Conferir versão' },
  }, { call })
  const concurrent = await Promise.allSettled([intake(), intake()])
  assert.ok(concurrent.some(result => result.status === 'fulfilled'))
  for (const result of concurrent) {
    if (result.status === 'rejected') assert.match(result.reason.message, /^(conflict|unknown)$/)
  }
  const started = await intake()
  assert.equal(started.item.number, 1)
  assert.equal(started.runId, 'run-1')
  assert.equal(store.job(domain.id, started.id).chatId, chatId)
  await coordinate(store, domain.id, started.id, 'report', {
    stepId: 'responder', version: started.version, requestId: randomUUID(),
    outcome: 'passed', summary: 'Conferido',
  }, { call })
  items.get(1).status = 'done'
  const replay = await intake()
  assert.equal(replay.id, started.id)
  assert.equal(replay.runId, started.runId)
  assert.equal(replay.state, 'done')
  assert.equal(items.size, 1)
  assert.equal(runs.size, 1)
  f.addPrompt(2)
  const next = await intake()
  assert.notEqual(next.id, started.id)
  assert.equal(next.item.number, 2)
  assert.equal(runs.size, 2)
})
