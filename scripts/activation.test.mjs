import test from 'node:test'
import assert from 'node:assert/strict'
import { assertIdle } from '../plugin/bootstrap.mjs'

const bot = { id: 'local', name: 'Lead', agent: 'codex', paused: false, chats: { count: 1 } }
const chat = { id: 'chat:session' }
const agent = { orcaSessionId: 'orca_session_id:session', state: 'done' }
const inventory = ({ bots = [bot], chats = [chat], agents = [agent], truncated = false } = {}) =>
  async args => {
    if (args.join(' ') === 'bot list') return { bots }
    if (args.join(' ') === 'bot chats --bot local') return { chats }
    assert.deepEqual(args, ['agent', 'list'])
    return { agents, truncated }
  }

test('ativação aceita somente sessões locais ociosas e identificadas', async () => {
  await assertIdle(inventory(), bot)
  for (const state of ['working', 'blocked', 'waiting', undefined]) {
    await assert.rejects(assertIdle(inventory({ agents: [{ ...agent, state }] }), bot), /busy/)
  }
  for (const data of [{ agents: [] }, { agents: [agent, agent] }, { truncated: true }, { chats: [] },
    { bots: [bot, bot] }, { bots: [{ ...bot, paused: true }] }, { bots: [{ ...bot, name: 'Other' }] }]) {
    await assert.rejects(assertIdle(inventory(data), bot), /binding|busy/)
  }
  await assert.rejects(assertIdle(async () => { throw new Error('cli') }, bot), /cli/)
  // Uma conversa nova ainda vazia não tem agente no Orca e não prende a ativação; com mensagem, prende.
  const fresh = { id: 'chat:fresh', lastAsked: null, lastSaid: null }
  await assertIdle(inventory({ chats: [chat, fresh] }), bot)
  await assert.rejects(assertIdle(inventory({ chats: [chat, { ...fresh, lastAsked: 'oi' }] }), bot), /busy/)
})
