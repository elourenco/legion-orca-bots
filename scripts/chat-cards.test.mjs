import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardsCommand, chatCards } from '../plugin/chat-cards.mjs'
import { launcherPath } from '../plugin/launcher.mjs'

const bot = 'b07a11e0-0000-4000-8000-00000000a71a'
// O Orca guarda o comando sem as aspas do cadastro e testa o servidor antes de listar.
function orca(own = [], problems = {}) {
  const calls = []
  const read = async args => {
    calls.push(args)
    if (args[2] === 'add') own.push({ name: args[args.indexOf('--name') + 1], detail: args[3].replaceAll('"', ''), remote: false })
    else if (args[2] === 'rm') { const at = own.findIndex(row => row.name === args[3]); if (at >= 0) own.splice(at, 1) }
    return { own, inherited: [], hostMcpServers: false, problems }
  }
  return { calls, own, read }
}
const current = { name: 'legion', detail: 'node ' + launcherPath() + ' --stdio --bot ' + bot }

test('o cadastro dos cartões usa o lançador fixo e o bot da equipe, uma vez só', async () => {
  const host = orca()
  const cards = chatCards(host.read)
  assert.equal(await cards.state(bot), 'off')
  assert.equal(await cards.connect(bot), 'on')
  assert.deepEqual(host.calls.find(args => args[2] === 'add'),
    ['bot', 'tools', 'add', cardsCommand(bot), '--name', 'legion', '--bot', bot])
  assert.equal(cardsCommand(bot), 'node ' + JSON.stringify(launcherPath()) + ' --stdio --bot ' + bot)
  // Repetir o clique não duplica nem recadastra.
  const before = host.calls.length
  assert.equal(await cards.connect(bot), 'on')
  assert.equal(host.calls.slice(before).some(args => ['add', 'rm'].includes(args[2])), false)
  assert.equal(host.own.length, 1)
})

test('cadastro de outra instalação ou de outro bot é trocado, e servidor que não sobe aparece como falha', async () => {
  for (const detail of ['node /versao-antiga/plugin/coordinator.mjs --stdio --bot ' + bot,
    'node ' + launcherPath() + ' --stdio --bot 00000000-0000-4000-8000-000000000000']) {
    const host = orca([{ name: 'Legion', detail }, { name: 'codegraph', detail: 'codegraph serve' }])
    const cards = chatCards(host.read)
    assert.equal(await cards.state(bot), 'stale')
    assert.equal(await cards.connect(bot), 'on')
    // A remoção usa o nome como o Orca o guarda.
    assert.deepEqual(host.calls.filter(args => ['add', 'rm'].includes(args[2])).map(args => args.slice(2, 4)), [['rm', 'Legion'], ['add', cardsCommand(bot)]])
    // As outras ferramentas do bot ficam como estavam.
    assert.deepEqual(host.own.map(row => row.name).sort(), ['codegraph', 'legion'])
  }
  const broken = orca([{ ...current }], { legion: { kind: 'failed' } })
  assert.equal(await chatCards(broken.read).state(bot), 'failed')
})

test('sem resposta válida do Orca ou sem um bot identificado, nada é cadastrado', async () => {
  const calls = []
  const cards = chatCards(async args => { calls.push(args); return {} })
  await assert.rejects(cards.connect(bot), /unavailable/)
  await assert.rejects(cards.state('Legion Atlas'), /binding/)
  assert.equal(calls.some(args => args[2] === 'add'), false)
})
