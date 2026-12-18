import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preferences, refreshDelay, initialActivity } from '../plugin/preferences.mjs'
import { selectedItem } from '../plugin/flow.mjs'

test('legacy view-v1 and invalid preferences keep safe refresh defaults', () => {
  assert.deepEqual(preferences({ bot: 'one', auto: false }), { auto: false, interval: 30, activity: 'auto' })
  for (const interval of [null, -1, 0, '30', 31, Infinity]) {
    assert.deepEqual(preferences({ interval, activity: 'other' }), preferences())
  }
  const custom = { auto: true, interval: 60, activity: 'closed' }
  assert.deepEqual(preferences(custom), custom)
})

test('only the first open page refreshes and the delay backs off to two minutes', () => {
  const delays = interval => [0, 1, 2].map(retry => refreshDelay(preferences({ interval }), { retry }))
  assert.deepEqual(delays(30), [30000, 60000, 120000])
  assert.deepEqual(delays(60), [60000, 120000, 120000])
  assert.deepEqual(delays(120), [120000, 120000, 120000])
  assert.equal(refreshDelay(preferences({ auto: false }), { retry: 0 }), null)
  assert.equal(refreshDelay(preferences(), { closed: true, retry: 0 }), null)
  assert.equal(refreshDelay(preferences(), { paged: true, retry: 0 }), null)
})

test('the activity preference overrides automatic expansion with and without milestones', () => {
  const item = { number: 1, status: 'planned', updatedAt: 1000 }
  const history = { total: 1, marcos: [{ id: 'one', at: 1000, titulo: 'Plano', estado: {}, frentes: [], pareceres: {} }] }
  function expanded(activity, history) {
    const html = selectedItem(item, { changes: [], history }, { expanded: initialActivity(activity), readAt: 2000 })
    return html.includes('<details id="timeline" open>')
  }
  assert.equal(expanded('auto', history), false)
  assert.equal(expanded('auto', null), true)
  for (const data of [null, history]) {
    assert.equal(expanded('open', data), true)
    assert.equal(expanded('closed', data), false)
  }
})
