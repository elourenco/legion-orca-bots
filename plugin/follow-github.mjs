// Leitura do PR no GitHub pela CLI que a pessoa já usa. Nada é escrito aqui.
import { tmpdir } from 'node:os'
import { requireState } from './store.mjs'
import { containsCredential } from './profiles.mjs'
import { gh } from './publication-pr.mjs'

const query = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
  state isDraft mergeable mergeStateStatus reviewDecision headRefOid
  commits(last:1){nodes{commit{statusCheckRollup{contexts(first:60){nodes{__typename
    ... on CheckRun{name status conclusion title}
    ... on StatusContext{context state description}}}}}}}
  latestReviews(first:20){nodes{id state body submittedAt author{login}}}
  reviewThreads(first:100){nodes{id isResolved path line originalLine comments(last:1){nodes{body createdAt author{login}}}
    first:comments(first:1){nodes{body author{login}}}}}}}}`

// Controles, marcas de direção e caracteres invisíveis poderiam esconder texto de quem lê no painel.
const hidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]/gu
// Um texto que parece trazer uma credencial não sai do GitHub, mas o pedido continua contando.
const withheld = 'Texto retido: parece conter uma credencial. Leia no GitHub.'
const plain = (value, size) => typeof value !== 'string' ? '' : containsCredential(value) ? withheld
  : value.replace(/<!--[\s\S]*?-->/g, '').replace(hidden, '').trim().slice(0, size)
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
    const start = thread.first?.nodes?.[0], last = thread.comments?.nodes?.[0]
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

// Sem pasta de projeto: a worktree da entrega pode já ter sido removida.
export async function readPull(url) {
  const match = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/pull\/(\d+)$/.exec(url)
  requireState(match, 'provider')
  const { data } = JSON.parse(await gh(tmpdir(), ['api', 'graphql', '--hostname', 'github.com', '-f', 'query=' + query,
    '-f', 'owner=' + match[1], '-f', 'name=' + match[2], '-F', 'number=' + match[3]]))
  return parsePull(url, data?.repository?.pullRequest)
}
