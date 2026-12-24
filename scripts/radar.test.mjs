import assert from 'node:assert/strict'
import test from 'node:test'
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
  // Uma falha do Orca não derruba o radar, e a conversa fechada sai da observação.
  live.chats = [home, side('e', 'Pedido')]
  await radar.tick()
  assert.equal(last()[0].state, 'reading')
  live.chats = [home]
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
