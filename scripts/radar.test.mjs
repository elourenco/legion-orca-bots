import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { atLeast, createRadar, orcaSupport } from '../plugin/radar.mjs'

const home = { id: 'chat:home', home: true, homeOf: 'owner', closed: false, lastAsked: 'Getting set up', lastSaid: 'Oi!' }
const side = (id, lastAsked = null, lastSaid = null) => ({ id, home: false, closed: false, lastAsked, lastSaid })

function fixture() {
  const live = { chats: [home], jobs: [], history: {}, clock: 1000 }
  const posts = []
  const radar = createRadar({
    store: () => ({
      list: () => [{ id: 'equipe', botId: 'bot' }, { id: 'sem-bot', botId: null }],
      db: { prepare: () => ({ all: () => live.jobs }) },
    }),
    read: async args => {
      if (args[0] === 'bot') return { bot: 'Dona', chats: live.chats }
      assert.deepEqual(args.slice(0, 2), ['agent', 'read'])
      const history = live.history[args[2].slice('orca_session_id:'.length)]
      if (!history) throw new Error('unavailable')
      return history
    },
    post: (name, frame) => posts.push([name, frame]),
    now: () => live.clock,
  })
  const said = (text, state = 'done') => ({ state, entries: [{ kind: 'message', role: 'assistant', text: 'antes' }, { kind: 'message', role: 'user', text }] })
  return { live, posts, radar, said, last: () => posts.at(-1)?.[1].entries }
}

test('radar: o que já estava nas conversas não vira pedido, e um pedido novo é acompanhado até o registro', async () => {
  const { live, posts, radar, said, last } = fixture()
  live.chats = [home, side('a', 'Pergunta antiga', 'Resposta antiga')]
  await radar.tick()
  assert.deepEqual(posts, [])
  // Conversa nova, criada à mão: o pedido aparece enquanto o orquestrador trabalha.
  live.chats = [home, side('a', 'Pergunta antiga', 'Resposta antiga'), side('b', 'Atualizar libs')]
  live.history.b = said('preciso atualizar as libs do loja-admin', 'working')
  await radar.tick()
  assert.deepEqual(last(), [{ chatId: 'b', state: 'reading', text: 'preciso atualizar as libs do loja-admin', at: 1000 }])
  assert.equal(radar.reading('equipe'), 1)
  await radar.tick()
  assert.equal(posts.length, 1)
  // O orquestrador registrou: o painel recebe a entrega uma vez, e o radar solta a conversa.
  live.jobs = [{ id: 'entrega-1', state: 'running', chat: 'orca_session_id:b' }]
  await radar.tick()
  assert.deepEqual(last(), [{ chatId: 'b', state: 'registered', text: 'preciso atualizar as libs do loja-admin', at: 1000, jobId: 'entrega-1' }])
  assert.deepEqual(radar.snapshot('equipe'), [])
  // Com a entrega aberta, outra mensagem na mesma conversa faz parte dela.
  live.chats = [home, side('b', 'Mais um detalhe', 'ok')]
  await radar.tick()
  assert.equal(posts.length, 2)
})

test('radar: resposta sem registro vira sugestão; comando, cortesia e avisos do painel não', async () => {
  const { live, radar, said, last } = fixture()
  live.chats = [home, side('a'), side('b'), side('c'), side('d')]
  await radar.tick()
  live.chats = [home, side('a', 'Libs', 'Feito, quer que eu abra?'), side('b', 'Ajuda', 'Formatos…'), side('c', 'Valeu', 'Disponha'),
    side('d', 'Início', 'Iniciando')]
  live.history = { a: said('atualiza as libs do loja-admin pra mim'), b: said('Ajuda Legion'), c: said('valeu, obrigado'),
    d: said('Início solicitado pelo painel Legion. Abra a entrega 1.') }
  await radar.tick()
  assert.deepEqual(last(), [{ chatId: 'a', state: 'answered', text: 'atualiza as libs do loja-admin pra mim', at: 1000 }])
  // A sugestão sai ao dispensar, ou sozinha depois de meia hora.
  radar.dismiss('equipe', 'a')
  assert.deepEqual(last(), [])
  live.chats = [home, side('a', 'Outro pedido', 'Certo.'), side('b', 'Ajuda', 'Formatos…'), side('c', 'Valeu', 'Disponha'), side('d', 'Início', 'Iniciando')]
  live.history.a = said('agora corrige o build do loja-app')
  await radar.tick()
  assert.equal(last()[0].state, 'answered')
  live.clock += 31 * 60_000
  await radar.tick()
  assert.deepEqual(last(), [])
  // Uma falha do Orca não derruba o radar; o fechamento preserva a observação até expirar.
  live.chats = [home, side('e', 'Pedido')]
  await radar.tick()
  assert.equal(last()[0].state, 'reading')
  live.chats = [home]
  await radar.tick()
  assert.equal(radar.reading('equipe'), 1)
  live.clock += 90_000
  await radar.tick()
  assert.deepEqual(last(), [])
})

test('versão do Orca: o recurso só vale a partir da versão que o trouxe', async () => {
  assert.equal(atLeast('1.4.321', '1.4.321'), true)
  assert.equal(atLeast('1.5.0', '1.4.321'), true)
  assert.equal(atLeast('1.4.1000', '1.4.321'), true)
  assert.equal(atLeast('1.4.320', '1.4.321'), false)
  assert.equal(atLeast('desconhecida', '1.4.321'), false)
  let calls = 0
  const supports = orcaSupport(async () => { calls++; return { runtime: { appVersion: '1.4.320' } } })
  assert.deepEqual(await supports('closeChats'), { version: '1.4.320', supported: false, needed: '1.4.321' })
  await supports('closeChats')
  assert.equal(calls, 1)
  // Sem a versão em mãos, o recurso fica desligado, sem alerta.
  assert.deepEqual(await orcaSupport(async () => { throw new Error('unavailable') })('closeChats'), { version: null, supported: false, needed: '1.4.321' })
})

function lab() {
  const a = { id: 'a', botId: 'bot-a' }
  const b = { id: 'b', botId: 'bot-b' }
  const live = { domains: [a], chats: { 'bot-a': [] }, history: {}, jobs: [], clock: 1000, calls: [], queries: 0 }
  const posts = []
  const radar = createRadar({
    store: () => ({ list: () => live.domains, db: { prepare: () => ({ all: (domain, ...addresses) => {
      live.queries++
      return live.jobs.filter(row => row.domain === domain && addresses.filter(address => typeof address === 'string').some(address => address.toLowerCase() === row.chat.toLowerCase()))
    } }) } }),
    read: async args => {
      live.calls.push(args)
      if (live.beforeRead) await live.beforeRead(args)
      const result = args[0] === 'bot' ? (args.includes('--all') && live.all || live.chats[args[3]]) : live.history[args[2]]
      if (result instanceof Error || result == null) throw result ?? new Error('unavailable')
      return Array.isArray(result) ? { chats: result } : result
    },
    post: (name, frame) => posts.push({ name, ...frame }), now: () => live.clock,
  })
  const history = (text = 'implemente a sincronização offline', state = 'working', extra = []) => ({ state, entries: [
    { kind: 'message', role: 'user', text }, ...extra,
  ] })
  return { a, b, live, radar, posts, history }
}

test('track: abrir/fechar vazio não inicia espera; baseline sobrevive à ausência e track expira em 90s', async () => {
  const { a, live, radar, posts } = lab()
  radar.track(a, 'chat:x', null)
  assert.equal(radar.health(a.id), null)
  assert.equal(radar.tracked(a.id, 'x'), true)
  assert.equal(live.calls.length, 0)
  assert.deepEqual(radar.snapshot(a.id), [])
  live.chats[a.botId] = [side('x')]
  await radar.tick()
  live.chats[a.botId] = []
  live.clock += 90_000
  await radar.tick()
  assert.equal(radar.tracked(a.id, 'x'), false)
  assert.deepEqual(posts, [])
  assert.deepEqual(radar.health(a.id), { ok: true, at: live.clock })
  assert.equal(live.calls.filter(args => args[0] === 'agent').length, 0)
  const queries = live.queries
  await radar.tick()
  assert.equal(live.queries, queries) // não consulta o histórico de jobs enquanto ocioso
})

test('track: detecta primeiro pedido antes do primeiro tick, inclusive resposta já entregue', async () => {
  const { a, live, radar, history, posts } = lab()
  radar.track(a, 'x', side('x'))
  live.chats[a.botId] = [side('x', 'pedido', 'resposta')]
  live.history['orca_session_id:x'] = history(undefined, 'done')
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'answered')
  assert.equal(posts.length, 1)
})

test('um único --all distingue a aba fechada vazia da que recebeu o pedido entre leituras', async () => {
  const { a, live, radar, history } = lab()
  radar.track(a, 'x', null)
  radar.track(a, 'y', null)
  radar.track(a, 'z', null)
  live.all = [{ ...side('x'), closed: true }, { ...side('y', 'enviado'), closed: true }]
  live.history['orca_session_id:y'] = history()
  await radar.tick()
  assert.equal(radar.tracked(a.id, 'x'), false)
  assert.equal(radar.snapshot(a.id)[0].chatId, 'y')
  assert.equal(radar.reading(a.id), 1)
  await radar.tick()
  assert.equal(live.calls.filter(args => args.includes('--all')).length, 1)
  assert.ok(live.calls.filter(args => args[0] === 'agent').every(args => args[2] === 'orca_session_id:y'))
})

test('ler só a lista de chats não avança a hora do último ciclo completo', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.clock = 2000
  await radar.tick()
  assert.deepEqual(radar.health(a.id), { ok: false, at: 1000 })
  live.clock = 3000
  live.beforeRead = async args => {
    if (args[0] === 'agent') assert.deepEqual(radar.health(a.id), { ok: false, at: 1000 })
  }
  await radar.tick()
  assert.deepEqual(radar.health(a.id), { ok: false, at: 1000 })
  live.clock = 4000
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  assert.deepEqual(radar.health(a.id), { ok: true, at: 4000 })
})

test('track: registro entre clique e primeiro tick é emitido mesmo com chat fechado/ausente', async () => {
  for (const present of [true, false]) {
    const { a, live, radar, posts } = lab()
    live.jobs = [{ domain: 'a', id: 'antigo', state: 'done', chat: 'x' }]
    radar.track(a, 'x', null)
    live.jobs.push({ domain: 'a', id: 'novo', state: 'running', chat: 'orca_session_id:x' })
    live.chats[a.botId] = present ? [side('x', 'pedido')] : []
    await radar.tick()
    assert.equal(posts[0].entries[0].jobId, 'novo')
    assert.equal(posts[0].entries[0].state, 'registered')
    assert.deepEqual(radar.snapshot(a.id), [])
    assert.equal(radar.tracked(a.id, 'x'), false)
    await radar.tick()
    assert.equal(posts.length, 1)
  }
})

test('fechar chat durante pedido preserva registro por domínio+chat e não usa job de outro chat', async () => {
  const { a, live, radar, history, posts } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  live.chats[a.botId] = []
  live.jobs = [{ domain: 'a', id: 'errado', state: 'running', chat: 'y' }, { domain: 'b', id: 'outra-equipe', state: 'running', chat: 'x' }]
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'reading')
  live.jobs.push({ domain: 'a', id: 'certo', state: 'running', chat: 'chat:x' })
  await radar.tick()
  assert.equal(posts.at(-1).entries[0].jobId, 'certo')
})

test('vincular uma entrega do formulário ao Home não transforma a aba vazia em pedido', async () => {
  const { a, radar, live, posts } = lab()
  radar.track(a, 'home', home)
  live.chats[a.botId] = [home]
  live.jobs.push({ domain: a.id, chat: 'home', id: 'painel', source: 'panel', state: 'queued' })
  await radar.tick()
  assert.deepEqual(posts, [])
  assert.deepEqual(radar.snapshot(a.id), [])
})

test('pedido parado vira unconfirmed após 90s mesmo working, é dispensável e tem TTL finito', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  live.chats[a.botId] = []
  live.clock += 90_000
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'unconfirmed')
  assert.equal(radar.reading(a.id), 0)
  live.clock += 30 * 60_000
  await radar.tick()
  assert.deepEqual(radar.snapshot(a.id), [])
  live.chats[a.botId] = [side('x', 'pedido')]
  await radar.tick()
  assert.deepEqual(radar.snapshot(a.id), []) // reabrir não ressuscita pedido antigo
  live.chats[a.botId] = [side('x', 'outro pedido')]
  live.history['orca_session_id:x'] = history('outro pedido de implementação')
  await radar.tick()
  live.clock += 90_000
  await radar.tick()
  radar.dismiss(a.id, 'orca_session_id:x')
  assert.deepEqual(radar.snapshot(a.id), [])
})

test('progresso real estende prazo; polling idêntico não o estende', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  live.clock += 80_000
  live.history['orca_session_id:x'] = history(undefined, 'working', [{ kind: 'message', role: 'assistant', text: 'analisando' }])
  await radar.tick()
  live.clock += 80_000
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'reading')
  live.clock += 10_000
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'unconfirmed')
})

test('domínios com mesmo bot/chat ficam isolados em leitura, dispensa, jobs e saúde', async () => {
  const { a, b, live, radar, history } = lab()
  b.botId = a.botId
  live.domains.push(b)
  radar.track(a, 'x', null)
  radar.track(b, 'x', null)
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  assert.equal(radar.reading(a.id), 1)
  assert.equal(radar.reading(b.id), 1)
  radar.dismiss(a.id, 'x')
  assert.equal(radar.reading(b.id), 1)
  live.jobs = [{ domain: 'a', id: 'outro domínio', state: 'running', chat: 'x' }]
  await radar.tick()
  assert.equal(radar.reading(b.id), 1)
})

test('falha de uma equipe não interrompe outra; saúde só publica mudanças e mantém último sucesso', async () => {
  const { a, b, live, radar, posts } = lab()
  live.domains.push(b)
  live.chats[b.botId] = []
  await radar.tick()
  assert.deepEqual(posts, [])
  live.clock += 1000
  live.chats[a.botId] = new Error('offline')
  await radar.tick()
  assert.deepEqual(radar.health(a.id), { ok: false, at: 1000 })
  assert.deepEqual(radar.health(b.id), { ok: true, at: 2000 })
  assert.equal(posts.length, 1)
  await radar.tick()
  assert.equal(posts.length, 1)
  live.chats[a.botId] = []
  await radar.tick()
  assert.equal(posts.length, 2)
  assert.equal(posts.at(-1).health.ok, true)
  assert.deepEqual(posts.at(-1).entries, [])
})

test('dados truncados não alteram baseline, texto ou associação; histórico de outro chat é recusado', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = { chats: [side('x', 'pedido')], truncated: true }
  await radar.tick()
  assert.deepEqual(radar.snapshot(a.id), [])
  assert.equal(radar.health(a.id).ok, false)
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = { ...history(), truncated: true }
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].text, '')
  live.history['orca_session_id:x'] = { ...history(), orcaSessionId: 'y' }
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].text, '')
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  assert.equal(radar.health(a.id).ok, true)
  assert.equal(radar.snapshot(a.id)[0].text, 'implemente a sincronização offline')
})

test('ticks concorrentes compartilham voo; dispensa durante read não ressuscita entrada', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  let release, entered
  const waiting = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { entered = resolve })
  live.beforeRead = async args => { if (args[0] === 'agent') { entered(); await waiting } }
  const first = radar.tick()
  const second = radar.tick()
  assert.equal(first, second)
  await started
  const reconnect = radar.refresh(a)
  radar.dismiss(a.id, 'x')
  release()
  await Promise.all([first, second, reconnect])
  assert.deepEqual(radar.snapshot(a.id), [])
  assert.equal(live.calls.filter(args => args[0] === 'agent').length, 1)
})

test('a reconexão manual não consulta as outras equipes', async () => {
  const { a, b, live, radar } = lab()
  live.domains.push(b)
  await radar.refresh(a)
  assert.deepEqual(live.calls, [['bot', 'chats', '--bot', a.botId]])
  assert.equal(radar.health(b.id), null)
})

test('fechado responde pelo histórico e vence somente após TTL, sem lastSaid da listagem', async () => {
  const { a, live, radar, history } = lab()
  await radar.tick()
  live.chats[a.botId] = [side('x', 'pedido')]
  live.history['orca_session_id:x'] = history()
  await radar.tick()
  live.chats[a.botId] = []
  live.history['orca_session_id:x'] = history(undefined, 'done', [{ kind: 'message', role: 'assistant', text: 'resposta' }])
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].state, 'answered')
  live.clock += 30 * 60_000
  await radar.tick()
  assert.deepEqual(radar.snapshot(a.id), [])
})

test('pedido curto em curso continua acompanhado ao fechar e registra; cortesia só sai após resposta', async () => {
  const { a, live, radar, history, posts } = lab()
  live.chats[a.botId] = [side('x')]
  await radar.tick()
  live.chats[a.botId] = [{ ...side('x', 'Corrija login'), closed: true }]
  live.history['orca_session_id:x'] = history('Corrija login')
  await radar.tick()
  assert.equal(radar.snapshot(a.id)[0].text, 'Corrija login')
  assert.equal(radar.reading(a.id), 1)
  live.chats[a.botId] = []
  live.history['orca_session_id:x'] = new Error('closed session')
  await radar.tick()
  assert.equal(radar.health(a.id).ok, true)
  assert.equal(radar.reading(a.id), 1)
  live.jobs.push({ domain: a.id, id: 'login', state: 'running', chat: 'x' })
  await radar.tick()
  assert.equal(posts.at(-1).entries[0].jobId, 'login')
})

test('SQL real restringe registros por domínio, chat normalizado e janela da observação', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE jobs (id TEXT PRIMARY KEY, domain TEXT, state TEXT, updated INTEGER, body TEXT); CREATE INDEX job_list ON jobs(domain,updated DESC,id)')
    const save = (id, domain, chat, updated = 1000) => db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?)').run(id, domain, 'running', updated, JSON.stringify({ chatId: chat }))
    save('antigo', 'a', 'x', 500)
    const domain = { id: 'a', botId: 'bot' }
    const frames = []
    const radar = createRadar({ store: () => ({ list: () => [domain], db }), read: async () => ({ chats: [] }), post: (_, frame) => frames.push(frame), now: () => 1000 })
    radar.track(domain, 'x', null)
    save('outra-equipe', 'b', 'x')
    save('outro-chat', 'a', 'y')
    await radar.tick()
    assert.deepEqual(frames, [])
    save('certo', 'a', 'orca_session_id:x')
    await radar.tick()
    assert.equal(frames[0].entries[0].jobId, 'certo')
    radar.dispose()
  } finally { db.close() }
})
