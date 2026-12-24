import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitModels } from '../plugin/model-picker.mjs'

const ids = ({ main, more }) => [main.map(item => item.id), more.map(item => item.id)]
const model = (id, extra) => ({ id, label: id, description: '', isDefault: false, resolved: id, efforts: [], ...extra })

test('modelos: o padrão vem primeiro e os apelidos de um modelo listado ficam em Mais modelos', () => {
  const claude = [model('fable-5'), model('opus-5', { isDefault: true }), model('sonnet-5'), model('haiku-5'),
    model('opus', { resolved: 'opus-5' }), model('sonnet', { resolved: 'sonnet-5' })]
  assert.deepEqual(ids(splitModels(claude)), [['opus-5', 'fable-5', 'sonnet-5', 'haiku-5'], ['opus', 'sonnet']])
  // O escolhido aparece entre os principais, mesmo sendo um apelido.
  assert.deepEqual(ids(splitModels(claude, 'sonnet')), [['opus-5', 'fable-5', 'sonnet-5', 'haiku-5', 'sonnet'], ['opus']])
})

test('modelos: listas curtas não escondem nada e um apelido sem o modelo na lista é um modelo comum', () => {
  assert.deepEqual(ids(splitModels(['a', 'b', 'c', 'd', 'e'].map(id => model(id)))), [['a', 'b', 'c', 'd', 'e'], []])
  assert.deepEqual(ids(splitModels([model('opus', { resolved: 'opus-5' })])), [['opus'], []])
  assert.deepEqual(ids(splitModels([])), [[], []])
})
