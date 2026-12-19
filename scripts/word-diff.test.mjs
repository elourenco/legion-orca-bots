import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wordDiff } from '../plugin/word-diff.mjs'

function compare(before, after) {
  const spans = wordDiff(before, after)
  const reconstruct = skip => spans.filter(span => span.type !== skip).map(span => span.text).join('')
  assert.equal(reconstruct('add'), before)
  assert.equal(reconstruct('remove'), after)
  for (const [index, span] of spans.entries()) {
    assert.ok(['equal', 'add', 'remove'].includes(span.type))
    assert.ok(span.text.length > 0)
    assert.notEqual(span.type, spans[index - 1]?.type)
  }
  return spans
}

const equal = text => ({ type: 'equal', text })
const add = text => ({ type: 'add', text })
const remove = text => ({ type: 'remove', text })

test('mantém títulos, outras seções, palavras repetidas, pontuação e whitespace de Markdown', () => {
  const prefix = '\uFEFF# Execução\r\n\r\n- Medir latência, latência '
  const middle = '.\r\n\r\n## Resiliência\n\n- Fila de '
  const suffix = ' d’água 🧪.\r  \n'
  const before = prefix + 'média' + middle + 'sessão' + suffix
  const after = prefix + 'p95' + middle + 'conexão' + suffix
  assert.deepEqual(compare(before, after), [
    equal(prefix), remove('média'), add('p95'), equal(middle), remove('sessão'), add('conexão'), equal(suffix),
  ])
})

test('distingue pontuação, tabs e espaços sem normalizar caracteres', () => {
  const nbsp = '\u00A0'
  const before = 'cafe\u0301,\túnico.' + nbsp
  const after = 'café;  único.' + nbsp
  assert.deepEqual(compare(before, after), [
    remove('cafe\u0301,\t'), add('café;  '), equal('único.' + nbsp),
  ])
})

test('preserva inserções e remoções de blocos entre linhas e seções iguais', () => {
  const header = '# Plano\n\n- Manter fila.\n'
  const next = '\n## Monitoramento\n\nManter fila.\n'
  assert.deepEqual(compare(header + next, header + '- Medir vazão.\n' + next), [
    equal(header), add('- Medir vazão.\n'), equal(next),
  ])
  assert.deepEqual(compare(header + '- Medir vazão.\n' + next, header + next), [
    equal(header), remove('- Medir vazão.\n'), equal(next),
  ])
})

test('trata adição, remoção, identidade e documentos vazios', () => {
  assert.deepEqual(compare('', ''), [])
  assert.deepEqual(compare('uma\n', 'uma\n'), [equal('uma\n')])
  assert.deepEqual(compare('', 'a\r\n'), [add('a\r\n')])
  assert.deepEqual(compare('a\r\n', ''), [remove('a\r\n')])
})

test('mantém alterações esparsas precisas em documentos grandes com linhas repetidas', () => {
  const common = 'Fila estável.\r\n'.repeat(4096)
  const before = common + 'Fila local.\r\n' + common + 'Fila síncrona.\r\n' + common
  const after = common + 'Fila remota.\r\n' + common + 'Fila assíncrona.\r\n' + common
  const changed = compare(before, after).filter(span => span.type !== 'equal')
  assert.deepEqual(changed, [remove('local'), add('remota'), remove('síncrona'), add('assíncrona')])
})

test('limita a busca em substituições adversas próximas ao tamanho máximo', () => {
  const prefix = '# Plano\n\n## Estratégia\n'
  const suffix = '\n## Entrega\n\nManter telemetria.\n'
  const before = prefix + 'a '.repeat(130_000) + suffix
  const after = prefix + 'b '.repeat(130_000) + suffix
  const spans = compare(before, after)
  assert.equal(spans.length, 4)
  assert.deepEqual(spans[0], equal(prefix))
  assert.deepEqual(spans.at(-1), equal(' ' + suffix))
})

test('aplica o teto em UTF-8 incluindo acentos', () => {
  const limit = 256 * 1024
  const text = 'é'.repeat(limit / 2)
  assert.deepEqual(compare(text, text), [equal(text)])
  assert.throws(() => wordDiff('a'.repeat(limit + 1), ''), RangeError)
  assert.throws(() => wordDiff('', text + 'é'), RangeError)
  assert.throws(() => wordDiff(null, ''), TypeError)
})

test('reconstrói sequências com empates, mudanças sobrepostas e quebras mistas', () => {
  let seed = 981699
  const choose = count => ((seed = (1664525 * seed + 1013904223) >>> 0) >>> 8) % count
  const tokens = ['ó', ' ', ' ', 'fila', 'b', 'b', '\r\n', '\n', '.', '😀', '♪', 'tem', '\t', '# Seção\r\n']
  for (let attempt = 0; attempt < 512; attempt++) {
    const before = Array.from({ length: choose(28) }, () => tokens[choose(tokens.length)]).join('')
    const after = Array.from({ length: choose(28) }, () => tokens[choose(tokens.length)]).join('')
    compare(before, after)
  }
})

test('mantém palavra inalterada quando a conjunção muda de posição', () => {
  const changes = compare('confirmada ou pendente.', 'confirmada, pendente ou em lista de espera.')
  assert.ok(changes.some(part => part.type === 'equal' && part.text.includes('pendente')))
  assert.ok(changes.filter(part => part.type !== 'equal').every(part => !part.text.includes('pendente')))
})
