// Leitura do PR no GitHub pela CLI que a pessoa já usa. Nada é escrito aqui.
import { tmpdir } from 'node:os'
import { requireState, digest } from './store.mjs'
import { pullIdentity, samePull } from './hosts.mjs'
import { containsCredential } from './profiles.mjs'
import { gh } from './publication-pr.mjs'

// Controles, marcas de direção e caracteres invisíveis poderiam esconder texto de quem lê no painel.
const hidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]/gu
// Um texto que parece trazer uma credencial não sai do GitHub, mas o pedido continua contando.
const withheld = 'Texto retido: parece conter uma credencial. Leia no GitHub.'
const plain = (value, size) => typeof value !== 'string' ? '' : containsCredential(value) ? withheld
  : value.replace(/<!--[\s\S]*?-->/g, '').replace(hidden, '').trim().slice(0, size)
export const sanitizeReviewText = value => plain(value, Infinity)
const good = ['SUCCESS', 'NEUTRAL', 'SKIPPED']

export function parsePull(url, row) {
  requireState(row && ['OPEN', 'MERGED', 'CLOSED'].includes(row.state), 'unknown')
  const contexts = row.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? []
  const checks = { total: contexts.length, passed: 0, pending: 0, failed: [] }
  for (const item of contexts) {
    const done = item.__typename === 'CheckRun' ? item.status === 'COMPLETED' && item.conclusion : !['PENDING', 'EXPECTED'].includes(item.state) && item.state
    if (!done) checks.pending++
    else if (good.includes(done)) checks.passed++
    else checks.failed.push({ name: plain(item.name ?? item.context, 120), detail: plain(item.title || item.description, 600) })
  }
  const threads = (row.reviewThreads?.nodes ?? []).filter(thread => !thread.isResolved).map(thread => {
    const start = thread.first?.nodes?.[0], last = thread.comments?.nodes?.at(-1)
    const text = [plain(start?.body, 1500), last && last.body !== start?.body ? plain(last.body, 1500) : ''].filter(Boolean).join('\n\n')
    return { id: thread.id, path: plain(thread.path, 300), line: thread.line ?? thread.originalLine ?? 0,
      author: plain(start?.author?.login, 60), text, ...(text.includes(withheld) ? { withheld: true } : {}), at: Date.parse(last?.createdAt) || 0 }
  })
  const reviews = (row.latestReviews?.nodes ?? []).filter(review => review.state === 'CHANGES_REQUESTED' && plain(review.body, 1500))
    .map(review => ({ id: review.id, path: '', line: 0, author: plain(review.author?.login, 60), text: plain(review.body, 1500), ...(plain(review.body, 1500) === withheld ? { withheld: true } : {}), at: Date.parse(review.submittedAt) || 0 }))
  return { url, state: row.state.toLowerCase(), head: row.headRefOid, draft: row.isDraft === true, checks,
    conflict: row.mergeable === 'CONFLICTING', unknown: row.state === 'OPEN' && row.mergeable === 'UNKNOWN',
    // BLOCKED sem check pendente é a política do repositório: quase sempre falta uma aprovação.
    waiting: ['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(row.reviewDecision) || row.mergeStateStatus === 'BLOCKED',
    threads: [...reviews, ...threads].filter(item => item.text) }
}

// The complete, versioned reading is separate from the compact UI projection above.
const messageFields = 'id body createdAt updatedAt author{login}'
const page = 'totalCount pageInfo{hasNextPage endCursor}'
const threadFields = `id isResolved resolvedBy{login} path line originalLine comments(first:100){${page} nodes{${messageFields}}}`
const checkFields = '__typename ... on CheckRun{id name status conclusion title isRequired(pullRequestId:$pullRequestId) checkSuite{commit{oid}}} ... on StatusContext{id context state description isRequired(pullRequestId:$pullRequestId) commit{oid}}'
const metadata = `id number url state updatedAt isDraft mergeable mergeStateStatus reviewDecision headRefOid baseRefOid headRefName baseRefName maintainerCanModify
  repository{nameWithOwner viewerPermission} mergeQueueEntry{headCommit{oid}} headRepository{nameWithOwner} mergeCommit{oid} potentialMergeCommit{oid}
  baseRef{branchProtectionRule{requiredStatusCheckContexts requiresStatusChecks}}
  commits(last:1){nodes{commit{oid statusCheckRollup{id}}}}`
const connectionFields = {
  reviewThreads: threadFields,
  reviews: `${messageFields} state submittedAt commit{oid}`,
  comments: messageFields,
}
const connection = (name, cursor = '') => `${name}(first:100${cursor ? ',after:$cursor' : ''}){${page} nodes{${connectionFields[name]}}}`
const wrap = (fields, cursor = false) => `query($owner:String!,$name:String!,$number:Int!${cursor ? ',$cursor:String!' : ''}){repository(owner:$owner,name:$name){pullRequest(number:$number){${metadata} ${fields}}}}`
const initialQuery = wrap(Object.keys(connectionFields).map(name => connection(name)).join(' '))
const cleanMessage = row => ({ id: row.id, body: plain(row.body, Infinity), createdAt: row.createdAt ?? '', updatedAt: row.updatedAt ?? row.submittedAt ?? row.createdAt ?? '',
  author: plain(row.author?.login, 120), ...(row.state ? { state: row.state, submittedAt: row.submittedAt ?? '', head: row.commit?.oid ?? '' } : {}) })
const checkpoint = row => digest([row.id, row.url, row.headRefOid, row.baseRefOid, row.headRefName, row.baseRefName, row.updatedAt, row.state, row.mergeCommit?.oid, row.reviewDecision])

async function defaultRequest({ query, variables }) {
  return JSON.parse(await gh(tmpdir(), ['api', 'graphql', '--hostname', variables.hostname ?? 'github.com', '-f', 'query=' + query,
    ...Object.entries(variables).filter(([key, value]) => key !== 'hostname' && value != null).flatMap(([key, value]) => [typeof value === 'number' ? '-F' : '-f', `${key}=${value}`])]))
}

// request is injectable; no test needs a provider credential or a real repository.
export async function readPull(url, { request = defaultRequest, expected, policy, maxPages = 1000, maxBytes = 32 * 1024 * 1024 } = {}) {
  const identity = pullIdentity(url)
  requireState(identity && ['github', 'github-enterprise'].includes(identity.provider), 'provider')
  if (expected?.identity) requireState(samePull(identity, expected.identity), 'changed')
  const [owner, name] = identity.repository.split('/')
  const variables = { owner, name, number: identity.number, hostname: identity.instance }
  const call = async (query, extra = {}) => {
    const response = await request({ query, variables: { ...variables, ...extra } })
    requireState(!response?.errors?.length, 'review-incomplete')
    return response?.data ?? response
  }
  const scan = async () => {
    const gaps = []
    let bytes = 0
    const row = (await call(initialQuery))?.repository?.pullRequest
    requireState(row && samePull(identity, pullIdentity(row.url)) && row.repository?.nameWithOwner?.toLowerCase() === identity.repository && row.number === identity.number, 'changed')
    const version = checkpoint(row)
    const drain = async (first, load, label) => {
      let current = first, count = 0
      const nodes = [], cursors = new Set(), ids = new Set()
      while (current) {
        if (++count > maxPages || !Array.isArray(current.nodes) || !current.pageInfo || !Number.isInteger(current.totalCount)) { gaps.push(label + ':pagination'); break }
        for (const node of current.nodes) {
          if (!node?.id || ids.has(node.id)) { gaps.push(label + ':duplicate'); continue }
          bytes += Buffer.byteLength(JSON.stringify(node))
          if (bytes > maxBytes) { gaps.push(label + ':capacity'); return nodes }
          ids.add(node.id); nodes.push(node)
        }
        if (!current.pageInfo.hasNextPage) {
          if (nodes.length !== current.totalCount) gaps.push(label + ':count')
          break
        }
        const cursor = current.pageInfo.endCursor
        if (!cursor || cursors.has(cursor)) { gaps.push(label + ':cursor'); break }
        cursors.add(cursor)
        try { current = await load(cursor) } catch { gaps.push(label + ':unavailable'); break }
      }
      if (!current) gaps.push(label + ':missing')
      return nodes
    }
    const rows = {}
    for (const field of Object.keys(connectionFields)) rows[field] = await drain(row[field], async cursor => {
      const next = (await call(wrap(connection(field, true), true), { cursor }))?.repository?.pullRequest
      if (!next || checkpoint(next) !== version) gaps.push(field + ':changed')
      return next?.[field]
    }, field)
    for (const thread of rows.reviewThreads) thread.messages = await drain(thread.comments, async cursor =>
      (await call(`query($id:ID!,$cursor:String!){node(id:$id){... on PullRequestReviewThread{comments(first:100,after:$cursor){${page} nodes{${messageFields}}}}}}`, { id: thread.id, cursor }))?.node?.comments,
    'thread:' + thread.id)
    const commit = row.commits?.nodes?.[0]?.commit, rollup = commit?.statusCheckRollup
    const contexts = rollup ? await drain((await call(`query($id:ID!,$pullRequestId:ID!){node(id:$id){... on StatusCheckRollup{contexts(first:100){${page} nodes{${checkFields}}}}}}`, { id: rollup.id, pullRequestId: row.id }))?.node?.contexts,
      async cursor => (await call(`query($id:ID!,$pullRequestId:ID!,$cursor:String!){node(id:$id){... on StatusCheckRollup{contexts(first:100,after:$cursor){${page} nodes{${checkFields}}}}}}`, { id: rollup.id, pullRequestId: row.id, cursor }))?.node?.contexts, 'checks') : []
    row.reviewThreads = { nodes: rows.reviewThreads.map(thread => ({ ...thread, comments: { nodes: thread.messages }, first: { nodes: thread.messages.slice(0, 1) } })) }
    const latest = new Map()
    // Um comentário posterior não desfaz o pedido de mudança da mesma pessoa. Só aprovação, novo pedido ou dispensa o substituem.
    for (const review of rows.reviews) if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) latest.set(review.author?.login ?? review.id, review)
    row.latestReviews = { nodes: [...latest.values()] }
    row.commits = { nodes: [{ commit: { oid: commit?.oid, statusCheckRollup: { contexts: { nodes: contexts } } } }] }
    const review = {
      threads: rows.reviewThreads.map(thread => ({ id: thread.id, isResolved: thread.isResolved === true, resolvedBy: plain(thread.resolvedBy?.login, 120),
        path: plain(thread.path, 1000), line: thread.line ?? thread.originalLine ?? 0, messages: thread.messages.map(cleanMessage) })),
      reviews: rows.reviews.map(cleanMessage), comments: rows.comments.map(cleanMessage),
    }
    if ([...review.comments, ...review.reviews, ...review.threads.flatMap(thread => thread.messages)].some(message => message.body === withheld)) gaps.push('review:withheld')
    const result = parsePull(identity.url, row)
    const required = contexts.filter(item => item.isRequired === true).map(item => item.name ?? item.context)
    const knownPolicy = policy?.known === true && Array.isArray(policy.requiredChecks)
    const rule = row.baseRef?.branchProtectionRule
    const names = [...new Set([...required, ...(rule?.requiredStatusCheckContexts ?? []), ...(knownPolicy ? policy.requiredChecks : [])])]
    const checkRows = contexts.map(item => ({ id: item.id, name: plain(item.name ?? item.context, 300), status: item.status ?? item.state,
      conclusion: item.conclusion ?? item.state, head: item.checkSuite?.commit?.oid ?? item.commit?.oid ?? '', required: item.isRequired === true }))
    const requiredSatisfied = names.every(name => checkRows.some(item => item.name === name && good.includes(item.conclusion) && item.head === row.headRefOid))
    const checks = { ...result.checks, rows: checkRows, complete: !gaps.some(gap => gap.startsWith('checks:')), required: names,
      policyKnown: knownPolicy || Boolean(rule), policySource: knownPolicy ? 'team' : rule ? 'branch-protection' : 'unknown',
      satisfied: requiredSatisfied && result.checks.pending === 0 && result.checks.failed.length === 0, testedHead: commit?.oid ?? '' }
    const milestones = {}
    if (row.state === 'MERGED' && row.mergeCommit?.oid && policy?.completionPolicy === 'base-ci') {
      try {
        const mergedCommit = (await call('query($owner:String!,$name:String!,$oid:GitObjectID!){repository(owner:$owner,name:$name){object(oid:$oid){... on Commit{oid statusCheckRollup{id}}}}}', { oid: row.mergeCommit.oid }))?.repository?.object
        const rollupId = mergedCommit?.statusCheckRollup?.id
        const mergedChecks = rollupId ? await drain((await call(`query($id:ID!,$pullRequestId:ID!){node(id:$id){... on StatusCheckRollup{contexts(first:100){${page} nodes{${checkFields}}}}}}`, { id: rollupId, pullRequestId: row.id }))?.node?.contexts,
          async cursor => (await call(`query($id:ID!,$pullRequestId:ID!,$cursor:String!){node(id:$id){... on StatusCheckRollup{contexts(first:100,after:$cursor){${page} nodes{${checkFields}}}}}}`, { id: rollupId, pullRequestId: row.id, cursor }))?.node?.contexts, 'base-ci-checks') : []
        const passed = item => (item.checkSuite?.commit?.oid ?? item.commit?.oid) === row.mergeCommit.oid && good.includes(item.conclusion ?? item.state)
        milestones['base-ci'] = { sha: row.mergeCommit.oid, confirmed: checks.policyKnown && mergedCommit?.oid === row.mergeCommit.oid && mergedChecks.length > 0 &&
          !gaps.some(gap => gap.startsWith('base-ci-checks:')) && mergedChecks.every(passed) && names.every(name => mergedChecks.some(item => (item.name ?? item.context) === name && passed(item))) }
      } catch { gaps.push('base-ci:unavailable'); milestones['base-ci'] = { sha: row.mergeCommit.oid, confirmed: false } }
    }
    return { ...result, milestones, identity, nodeId: row.id, base: row.baseRefOid, baseRef: row.baseRefName, headRef: row.headRefName,
      sourceRepository: row.headRepository?.nameWithOwner ?? '', permission: row.repository.viewerPermission ?? 'UNKNOWN', maintainerCanModify: row.maintainerCanModify === true,
      mergeCommit: row.mergeCommit?.oid ?? '', testedHead: commit?.oid ?? '', mergeQueueHead: row.mergeQueueEntry?.headCommit?.oid ?? '', syntheticMergeHead: row.potentialMergeCommit?.oid ?? '',
      reviewDecision: row.reviewDecision, checks, review: { ...review, version: digest(review), complete: gaps.length === 0 },
      reading: { complete: gaps.length === 0, stable: false, version: '', gaps }, observedAt: Date.now() }
  }
  const first = await scan()
  let second
  try { second = await scan() } catch { first.reading.gaps.push('verification:unavailable') }
  const readingVersion = value => digest({ ...value, observedAt: undefined, reading: undefined })
  const stable = Boolean(second && readingVersion(first) === readingVersion(second))
  const result = second ?? first
  if (!stable) result.reading.gaps.push('verification:changed')
  result.reading = { ...result.reading, stable, complete: stable && result.reading.gaps.length === 0, version: readingVersion(result) }
  result.review.complete = result.reading.complete
  if (expected?.head && result.head !== expected.head) { result.reading.complete = false; result.review.complete = false; result.reading.gaps.push('head:changed') }
  return result
}
