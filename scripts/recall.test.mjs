import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { coordinate } from '../plugin/coordinator.mjs'
import { changeGraph, graphList, saveGraphState } from '../plugin/code-index.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { codeTerms, topics } from '../plugin/recall.mjs'
import { Store } from '../plugin/store.mjs'

async function fixture(t) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = store.saveDomain(await newDomain({ name: 'Equipe', workspace: '/tmp/legion-recall', repos: ['app', 'bff'] }, { id: 'lead', name: 'Lead', agent: 'claude' }), randomUUID())
  const remember = (content, { approved = true, profile = null } = {}) => {
    store.memory({ domainId: domain.id, operation: 'propose', content, origin: 'reunião', profile })
    const { id } = store.memories(domain.id).find(row => row.content === content)
    if (approved) store.memory({ domainId: domain.id, operation: 'approve', id })
  }
  const ready = () => {
    const { projects } = graphList(store, domain)
    for (const row of projects) changeGraph(store, domain, { action: 'on', key: row.key })
    saveGraphState(store, domain.id, { at: Date.now(), projects: Object.fromEntries(projects.map(row => [row.key, { at: 1, folder: row.folder, root: row.root, branch: 'main', commit: 'a'.repeat(40) }])) })
  }
  const ask = (input, find) => coordinate(store, domain.id, '-', 'recall', input, { recall: { find } })
  return { store, domain, remember, ready, ask }
}
const node = (name, filePath, more = {}) => ({ node: { id: name + filePath, name, kind: 'function', filePath, startLine: 7, ...more } })

test('memória aprovada e código respondem juntos sobre o mesmo assunto', async t => {
  const { remember, ready, ask } = await fixture(t)
  remember('Notificações por e-mail só saem depois do opt-in, por decisão do jurídico.')
  remember('O tema escuro usa a paleta nova.')
  remember('Notificação push está suspensa.', { approved: false })
  remember('Notificações: segredo do QA.', { profile: 'qa-engineer' })
  ready()
  const asked = []
  const reply = await ask({ query: 'como funciona a notificação e o isOptedOut?' }, async (index, term) => {
    asked.push(term)
    return term === 'isOptedOut' ? [node('isOptedOut', 'bff/src/n.ts'), node('x', 'bff/src/i.ts', { kind: 'import' })] : [node('Notificacao', 'app/src/t.tsx')]
  })
  assert.deepEqual(reply.memories.map(row => row.content), ['Notificações por e-mail só saem depois do opt-in, por decisão do jurídico.'])
  assert.equal(asked[0], 'isOptedOut')
  assert.deepEqual(reply.code.symbols.map(row => [row.repo, row.file, row.line]), [['bff', 'src/n.ts', 7], ['app', 'src/t.tsx', 7]])
  assert.deepEqual(reply.missing, [])
  const only = await ask({ query: 'notificação isOptedOut', repos: ['app'] }, async () => [node('isOptedOut', 'bff/src/n.ts'), node('N', 'app/src/t.tsx')])
  assert.deepEqual(only.code.symbols.map(row => row.repo), ['app'])
})

test('uma fonte que falta é dita, sem derrubar a outra', async t => {
  const { remember, ready, ask, store, domain } = await fixture(t)
  remember('O pagamento usa idempotência por pedido.')
  const without = await ask({ query: 'pagamento' }, async () => assert.fail('sem índice, nada é consultado'))
  assert.equal(without.memories.length, 1)
  assert.equal(without.code, null)
  assert.match(without.missing[0], /aba Graph/)
  assert.equal((await coordinate(store, domain.id, '-', 'code')).ready, false)
  ready()
  const failed = await ask({ query: 'pagamento' }, async () => { throw new Error('x') })
  assert.equal(failed.memories.length, 1)
  assert.match(failed.missing[0], /não respondeu/)
  const map = await coordinate(store, domain.id, '-', 'code')
  assert.deepEqual(map.projects.map(row => [row.repo, row.branch, row.commit]), [['app', 'main', 'aaaaaaaaa'], ['bff', 'main', 'aaaaaaaaa']])
})

test('pedido malformado é recusado', async t => {
  const { ask } = await fixture(t)
  for (const input of [{}, { query: '' }, { query: 'x', outro: 1 }, { query: 'x', repos: 'app' }]) await assert.rejects(ask(input), /setup/)
})

test('o assunto ignora acento, plural e palavra comum', () => {
  assert.deepEqual(topics('Como são as Notificações do app?'), ['notificac', 'app'])
  // Um pedido longo em português: o nome vem antes do verbo e da palavra com acento.
  assert.equal(codeTerms('Queremos guardar o motivo no opt-out de notificações e mostrar no admin')[0], 'opt-out')
  assert.ok(!codeTerms('Queremos guardar o motivo no opt-out de notificações').includes('Queremos'))
  assert.deepEqual(codeTerms('onde o PartnerGrant.create chama a rota /api/gifts com cuidado'), ['PartnerGrant.create', '/api/gifts', 'cuidado'])
})
