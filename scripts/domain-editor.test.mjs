import test from 'node:test'
import assert from 'node:assert/strict'
import { mapLegacySelection, parseDomainFields, receiveBootstrap } from '../plugin/domain-editor.mjs'

test('create form preserves repository order, trims entries and accepts an unbound domain', () => {
  assert.deepEqual(parseDomainFields({ name: ' Atlas ', workspace: ' ~/Workspace/Atlas ',
    repos: 'atlas-mobile, atlas-api\natlas-mobile\n docs ' }), {
    parsed: { name: 'Atlas', workspace: '~/Workspace/Atlas', repos: ['atlas-mobile', 'atlas-api', 'docs'] },
    issues: [],
  })
  assert.deepEqual(parseDomainFields({ name: 'Átlas', workspace: '/tmp/atlas', repos: 'atlas-app', botId: 'lead' }), {
    parsed: { name: 'Átlas', workspace: '/tmp/atlas', repos: ['atlas-app'], botId: 'lead' },
    issues: [],
  })
})

test('create form rejects paths and identity values outside the domain contract', () => {
  for (const fields of [
    { name: '<img src=x>', workspace: '/a', repos: 'repo' },
    { name: 'Atlas', workspace: '../root', repos: 'repo' },
    { name: 'Atlas', workspace: '/a\n/b', repos: 'repo' },
    { name: 'Atlas', workspace: '/a', repos: '../repo' },
    { name: 'Atlas', workspace: '/a', repos: '/' },
  ]) assert.equal(parseDomainFields(fields).issues.length, 1)
})

test('legacy selection keeps exact inventory IDs and rejects missing, mismatched and reused bots', () => {
  const roles = [{ chave: 'orchestrator' }, { chave: 'developer' }, { chave: 'reviewer' }, { chave: 'researcher' }]
  const roster = [{ id: 'lead', name: 'Mesmo nome', role: 'orchestrator', agent: 'claude' },
    { id: 'other', name: 'Mesmo nome', role: null, agent: 'codex' }]
  const result = mapLegacySelection({
    orchestrator: 'lead',
    developer: 'other',
    reviewer: 'other',
    researcher: 'missing',
  }, roster, roles)
  assert.deepEqual(result.selection, { orchestrator: 'lead', developer: 'other' })
  assert.match(result.issues[0], /reviewer.*Cada cadastro/)
  assert.match(result.issues[1], /researcher.*fora do inventário/)
  assert.match(mapLegacySelection({ developer: 'lead' }, roster, roles).issues[0], /developer.*fora do inventário/)
})

test('bootstrap assembles exactly the declared number of bytes in worker order', async () => {
  const size = 384 * 1024 + 3
  const archive = Buffer.alloc(size, 42)
  archive[size - 1] = 99
  const indices = []
  const data = await receiveBootstrap({ token: 'test', size, count: 2 }, async ({ token, index }) => {
    assert.equal(token, 'test')
    indices.push(index)
    const start = index * 384 * 1024
    return archive.subarray(start, start + 384 * 1024).toString('base64')
  })
  assert.deepEqual(indices, [0, 1])
  assert.deepEqual(Buffer.from(data), archive)
})

test('bootstrap rejects malformed headers and incomplete data and respects cancellation', async () => {
  const failRead = () => { throw new Error('should not read') }
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 2 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: '', size: 4, count: 1 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 8 * 1024 * 1024 + 1, count: 30 }, failRead), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 1 }, () => '!!!!===='), /expired/)
  await assert.rejects(receiveBootstrap({ token: 'test', size: 3, count: 1 }, () => 'YQ=='), /expired/)
  const signal = AbortSignal.abort(new Error('cancelled'))
  await assert.rejects(receiveBootstrap({ token: 'test', size: 4, count: 1 }, failRead, signal), /cancelled/)
})
