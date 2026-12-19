import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicationReady } from '../plugin/publication-ui.mjs'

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
