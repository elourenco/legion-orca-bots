import { changedRange, codeHtml, markChanges, tokens } from '../plugin/review-code.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDiff, publicationReady } from '../plugin/publication-ui.mjs'

test('requires both repositories when the changed path is identical', () => {
  const publication = {
    phase: 'review',
    repos: ['app', 'bff'].map(repo => ({ repo, files: [{ path: 'src/main.ts' }] })),
    seen: [{ repo: 'app', path: 'src/main.ts' }],
  }
  assert.equal(publicationReady(publication), false)
  publication.seen.push({ repo: 'bff', path: 'src/main.ts' })
  assert.equal(publicationReady(publication), true)
  publication.seen.pop()
  assert.equal(publicationReady(publication), false)
})

test('clearing previous-round marks blocks approval and publication phases reject review approval', () => {
  const publication = {
    phase: 'review',
    repos: [{ repo: 'app', files: [{ path: 'src/main.ts' }] }],
    seen: [],
  }
  assert.equal(publicationReady(publication), false)
  publication.seen = [{ repo: 'app', path: 'src/main.ts' }]
  publication.phase = 'commit'
  assert.equal(publicationReady(publication), false)
})

test('reads the diff by hunk, without Git headers and without losing lines that look like one', () => {
  const diff = ['diff --git a/q.sql b/q.sql', 'index 1..2 100644', '--- a/q.sql', '+++ b/q.sql', '@@ -1,3 +1,3 @@',
    ' select 1', '--- comentário antigo', '+++ contador', ' fim', '\\ No newline at end of file'].join('\n')
  const { kind, added, removed, rows } = parseDiff(diff)
  assert.deepEqual({ kind, added, removed }, { kind: 'M', added: 1, removed: 1 })
  assert.deepEqual(rows.map(({ tone, text, line }) => [tone, text, line]), [
    ['hunk', '@@ -1,3 +1,3 @@', 0], ['', 'select 1', 1], ['del', '-- comentário antigo', 0], ['add', '++ contador', 2], ['', 'fim', 3]])
  assert.equal(parseDiff('new file mode 100644\n@@ -0,0 +1 @@\n+a').kind, 'A')
  assert.equal(parseDiff('deleted file mode 100644\n@@ -1 +0,0 @@\n-a').kind, 'D')
})

test('só um arquivo .legion com entrega abre a aba de revisão, e o painel lateral não fica à espera', async () => {
  const { reviewTarget } = await import('../plugin/review-tab.mjs')
  const target = { domainId: 'dominio-1', jobId: 'entrega-1' }
  const source = text => ({ get: async () => ({ content: { kind: 'text', text } }) })
  assert.deepEqual(await reviewTarget(source(JSON.stringify({ review: target }))), target)
  for (const text of ['', '{}', 'texto', JSON.stringify({ review: { domainId: '../x', jobId: 'entrega-1' } })])
    assert.equal(await reviewTarget(source(text)), null)
  assert.equal(await reviewTarget(undefined), null)
  assert.equal(await reviewTarget({ get: () => new Promise(() => {}) }), null)
})

test('a leitura do código destaca só o trecho trocado e nunca solta HTML do arquivo', () => {
  assert.deepEqual(changedRange("answer === 'yes'", "answer === 'sim'"), [[12, 15], [12, 15]])
  assert.equal(changedRange('const total = 1', 'return lista.map(soma)'), null)
  const rows = ['-const a = 1', '-const b = 2', '+const a = 10'].map(text => ({ tone: text[0] === '-' ? 'del' : 'add', text: text.slice(1) }))
  assert.deepEqual([...markChanges(rows).keys()], [0, 2])
  for (const [text, path] of [['const x = "<img src=x>" // <b>', 'a.ts'], ['SELECT 1 -- <i>', 'a.sql'], ['texto <script>', 'a.txt'], ['"aberta <b', 'a.json']]) {
    assert.equal(tokens(text, path).map(([value]) => value).join(''), text)
    assert.doesNotMatch(codeHtml(text, path, [2, 9]), /<(?!\/?(?:span|mark)\b)/)
  }
  assert.equal(tokens('# título', 'a.py')[0][1], 'comment')
  assert.equal(tokens('# título', 'a.ts').some(([, kind]) => kind === 'comment'), false)
})
