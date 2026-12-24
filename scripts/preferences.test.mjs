import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preferences } from '../plugin/preferences.mjs'

test('preferências antigas ou inválidas ficam com os padrões', () => {
  assert.deepEqual(preferences({ bot: 'one', auto: false, activity: 'open' }), { auto: false, interval: 30 })
  for (const interval of [null, -1, 0, '30', 31, Infinity]) assert.deepEqual(preferences({ interval }), preferences())
  const custom = { auto: true, interval: 60 }
  assert.deepEqual(preferences(custom), custom)
})
