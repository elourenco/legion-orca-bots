import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pullIdentity, linkedReview, reviewLink } from '../plugin/hosts.mjs'
import { readPull } from '../plugin/follow-github.mjs'
import { readGitLabPull } from '../plugin/follow-gitlab.mjs'
import { completionEvidence, followState } from '../plugin/follow.mjs'
import { readReview } from '../plugin/follower.mjs'

const head = 'a'.repeat(40), base = 'b'.repeat(40), merge = 'c'.repeat(40)
const url = 'https://github.com/acme/api/pull/7'
const page = (nodes, start = 0, size = 100) => ({ nodes: structuredClone(nodes.slice(start, start + size)), totalCount: nodes.length,
  pageInfo: { hasNextPage: start + size < nodes.length, endCursor: start + size < nodes.length ? String(start + size) : null } })
const message = id => ({ id, body: 'Mensagem ' + id, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', author: { login: 'reviewer' } })
function githubFixture({ count = 131, messages = 105, checkCount = 131, failPage = false, change = '', state = 'OPEN', baseCi = true, reviews = [message('R')] } = {}) {
  const notes = Array.from({ length: messages }, (_, i) => message('M' + i))
  const threads = Array.from({ length: count }, (_, i) => ({ id: 'T' + i, path: 'src/a.ts', line: 1, isResolved: i === 0, resolvedBy: i === 0 ? { login: 'legion' } : null,
    comments: page(i === 1 ? notes : [message('N' + i)]) }))
  const checks = Array.from({ length: checkCount }, (_, i) => ({ id: 'C' + i, __typename: 'CheckRun', name: 'check-' + i, status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: true, checkSuite: { commit: { oid: head } } }))
  const row = { id: 'PR_node', number: 7, url, state, headRefOid: head, baseRefOid: base, headRefName: 'feature', baseRefName: 'main', repository: { nameWithOwner: 'acme/api', viewerPermission: 'WRITE' },
    headRepository: { nameWithOwner: 'acme/api' }, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, mergeCommit: state === 'MERGED' ? { oid: merge } : null,
    baseRef: { branchProtectionRule: { requiredStatusCheckContexts: checks.map(check => check.name), requiresStatusChecks: true } }, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { id: 'ROLLUP' } } }] } }
  let scans = 0
  const queries = []
  const request = async ({ query, variables }) => {
    queries.push(query)
    const start = Number(variables.cursor ?? 0)
    if (query.includes('object(oid:$oid)')) return { data: { repository: { object: { oid: merge, statusCheckRollup: { id: 'MERGE_ROLLUP' } } } } }
    if (variables.id === 'MERGE_ROLLUP') return { data: { node: { contexts: page(checks.map(check => ({ ...check, conclusion: baseCi ? 'SUCCESS' : 'FAILURE', checkSuite: { commit: { oid: merge } } })), start) } } }
    if (variables.id === 'ROLLUP') return { data: { node: { contexts: page(checks, start) } } }
    if (variables.id === 'T1') return { data: { node: { comments: page(notes, start) } } }
    if (!variables.cursor) scans++
    if (failPage && variables.cursor) throw Error('offline')
    const current = { ...row, reviewThreads: page(threads), reviews: page(reviews), comments: page([message('P')]) }
    if (variables.cursor) {
      if (query.includes('reviewThreads(first:100,after')) current.reviewThreads = page(threads, start)
      else if (query.includes('reviews(first:100,after')) current.reviews = page(reviews, start)
      else current.comments = page([message('P')], start)
      if (change === 'head') current.headRefOid = 'd'.repeat(40)
    }
    if (change === 'message' && scans > 1) current.reviewThreads.nodes[2].comments.nodes[0].body = 'Novo comentário intermediário'
    return { data: { repository: { pullRequest: current } } }
  }
  return { request, queries }
}

test('PR identity filters exact destination and rejects ambiguous references regardless of order', () => {
  const remote = 'git@github.com:acme/api.git'
  const values = [url, 'https://github.com/acme/other/pull/7']
  for (const refs of [values, values.toReversed()]) assert.equal(linkedReview(refs, remote).url, url)
  assert.equal(reviewLink(values[1], remote), null)
  assert.equal(linkedReview([url, url.replace('/7', '/8')], remote), null)
  assert.equal(linkedReview([url, url.replace('/7', '/8')], remote, { number: 7 }).url, url)
  assert.equal(pullIdentity('https://github.com/acme/api/pull/7').repository, 'acme/api')
})

test('GitHub reads all 131 threads, intermediate messages and 131 checks with stable versions', async () => {
  const fixture = githubFixture()
  const pull = await readPull(url, fixture)
  assert.equal(pull.reading.complete, true)
  assert.equal(pull.review.complete, true)
  assert.equal(pull.review.threads.length, 131)
  assert.equal(pull.review.threads[1].messages.length, 105)
  assert.equal(pull.review.threads[1].messages[50].body, 'Mensagem M50')
  assert.equal(pull.review.threads[0].resolvedBy, 'legion')
  assert.equal(pull.nodeId, 'PR_node')
  assert.equal(pull.checks.total, 131)
  assert.equal(pull.checks.complete, true)
  assert.equal(pull.checks.satisfied, true)
  assert.ok(fixture.queries.some(query => query.includes('isRequired(pullRequestId:$pullRequestId)')))
  assert.equal((await readPull(url, githubFixture())).reading.version, pull.reading.version)
})

test('a later comment by the same reviewer keeps the change request, and only an opinion replaces it', async () => {
  const review = (id, state, body) => ({ ...message(id), state, body, submittedAt: '2026-01-01T00:00:00Z' })
  const asked = review('R1', 'CHANGES_REQUESTED', 'Trocar o nome do campo')
  const read = async later => (await readPull(url, githubFixture({ count: 1, messages: 1, checkCount: 1, reviews: [asked, ...later] }))).threads.map(row => row.id)
  // Responder a uma thread cria no GitHub uma revisão COMMENTED da mesma pessoa.
  assert.deepEqual(await read([review('R2', 'COMMENTED', 'Respondi na thread')]), ['R1'])
  assert.deepEqual(await read([review('R2', 'COMMENTED', 'Respondi na thread'), review('R3', 'APPROVED', '')]), [])
  assert.deepEqual(await read([review('R2', 'DISMISSED', 'Dispensado')]), [])
})

test('an optional manual GitLab job does not keep the merge request waiting', async () => {
  const link = 'https://gitlab.com/acme/api/-/merge_requests/7'
  const read = async (allowFailure, status = 'success') => readGitLabPull(link, { policy: { known: true, requiredChecks: ['test'] }, request: async ({ path }) => {
    if (path.endsWith('/merge_requests/7')) return { data: { id: 17, iid: 7, web_url: link, state: 'opened', source_project_id: 1, target_project_id: 1,
      diff_refs: { head_sha: head, start_sha: base, base_sha: base }, source_branch: 'feature', target_branch: 'main',
      head_pipeline: { id: 9, project_id: 1, sha: head, status } } }
    if (path.endsWith('/approvals')) return { data: { approved_by: [], approvals_left: 0 } }
    return { data: path.endsWith('/jobs') ? [{ id: 1, name: 'test', status: 'success' }, { id: 2, name: 'deploy', status: 'manual', allow_failure: allowFailure }] : [], nextPage: null }
  } })
  const optional = await read(true)
  assert.deepEqual([optional.checks.pending, optional.checks.satisfied, optional.checks.total], [0, true, 2])
  // Um job manual obrigatório bloqueia o pipeline: continua pendente.
  const blocking = await read(false, 'manual')
  assert.deepEqual([blocking.checks.pending, blocking.checks.satisfied], [1, false])
})

test('partial pagination, changed heads and edited intermediate messages block complete reading', async () => {
  for (const options of [{ failPage: true }, { change: 'head' }, { change: 'message' }]) {
    const pull = await readPull(url, githubFixture(options))
    assert.equal(pull.reading.complete, false, JSON.stringify(options))
    assert.equal(pull.review.complete, false)
    assert.ok(pull.reading.gaps.length)
  }
})

test('merged PR requires exact head, known CI, complete reading and all destinations', async () => {
  const pull = await readPull(url, githubFixture({ state: 'MERGED' }))
  const target = { repo: 'api', head, base: 'main', receipt: { url, head } }
  assert.equal(completionEvidence(pull, target).complete, true)
  for (const patch of [{ head: base }, { via: 'git' }, { draft: true }, { state: 'closed' }, { reading: { complete: false } }, { mergeCommit: '' }, { testedHead: base }, { checks: { complete: true, satisfied: true, policyKnown: false } }])
    assert.equal(completionEvidence({ ...pull, ...patch }, target).complete, false, JSON.stringify(patch))
  assert.equal(completionEvidence(pull, target, 'deploy').complete, false)
  assert.equal(completionEvidence({ ...pull, milestones: { deploy: { confirmed: true, sha: merge } } }, target, 'deploy').complete, true)
  const job = { publication: { phase: 'follow', repos: [target, { ...target, repo: 'app', receipt: { url: url.replace('/api/', '/app/'), head } }] }, follow: { pulls: { api: pull } } }
  assert.equal(followState(job).complete, false)
  assert.equal(followState({ ...job, publication: { ...job.publication, repos: [target, { repo: 'app' }] } }).complete, false)
})

test('provider outage leaves Git as diagnosis and cannot prove completion from equal files', async () => {
  const target = { repo: 'api', head, remote: 'git@github.com:acme/api.git', files: [], receipt: { url, number: 7, head } }
  const job = { branchBindings: { api: { workspace: '/fixture', branch: 'feature', base: 'main' } } }
  const pull = await readReview(job, target, { github: async () => { throw Error('offline') }, branch: async () => ({ via: 'git', state: 'merged', threads: [], checks: { total: 0, failed: [] } }) })
  assert.equal(pull.providerError, 'provider:unavailable')
  assert.equal(pull.reading.complete, false)
  assert.equal(completionEvidence(pull, target).complete, false)
})

test('second provider paginates discussions, notes and jobs without write requests', async () => {
  const link = 'https://gitlab.com/acme/api/-/merge_requests/7'
  const request = async ({ path, page: number }) => {
    if (path.endsWith('/merge_requests/7')) return { data: { id: 17, iid: 7, web_url: link, state: 'merged', source_project_id: 1, target_project_id: 1,
      diff_refs: { head_sha: head, start_sha: base, base_sha: base }, source_branch: 'feature', target_branch: 'main', merge_commit_sha: merge,
      head_pipeline: { id: 9, project_id: 1, sha: head, status: 'success' } } }
    if (path.endsWith('/approvals')) return { data: { approved_by: [], approvals_left: 0 } }
    const rows = Array.from({ length: 131 }, (_, i) => path.endsWith('/discussions') ? { id: 'T' + i, notes: [{ id: i, body: 'note ' + i, resolvable: true, resolved: true }] }
      : path.endsWith('/jobs') ? { id: i, name: 'ci-' + i, status: 'success' } : { id: i, body: 'note ' + i })
    return { data: rows.slice((number - 1) * 100, number * 100), nextPage: number === 1 ? 2 : null }
  }
  const pull = await readGitLabPull(link, { request, policy: { known: true, requiredChecks: ['ci-130'] } })
  assert.equal(pull.review.threads.length, 131)
  assert.equal(pull.review.comments.length, 131)
  assert.equal(pull.checks.total, 131)
  assert.equal(pull.reading.complete, true)
  assert.equal(completionEvidence(pull, { head, receipt: { url: link, head }, base: 'main' }).complete, true)
})


test('base CI milestone reads all checks of the provider integration SHA', async () => {
  for (const baseCi of [true, false]) {
    const fixture = githubFixture({ state: 'MERGED', baseCi })
    const pull = await readPull(url, { ...fixture, policy: { completionPolicy: 'base-ci' } })
    assert.equal(pull.reading.complete, true)
    assert.equal(pull.milestones['base-ci'].confirmed, baseCi)
    assert.equal(pull.milestones['base-ci'].sha, merge)
    assert.equal(completionEvidence(pull, { head, receipt: { url, head } }, 'base-ci').complete, baseCi)
  }
})
