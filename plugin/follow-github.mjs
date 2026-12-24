// Leitura do PR no GitHub pela CLI que a pessoa já usa. Nada é escrito aqui.
import { tmpdir } from 'node:os'
import { digest, requireState } from './store.mjs'
import { containsCredential } from './profiles.mjs'
import { gh } from './publication-pr.mjs'
import { advance, event, publicationBusy } from './executions.mjs'
import { followHeadline, followState, openThreads } from './follow.mjs'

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

export function startFollow(job) {
  const now = Date.now()
  job.publication.phase = 'follow'
  job.gate = 'merge'
  job.follow = { at: now, changedAt: now, handled: job.follow?.handled ?? {}, pulls: {} }
  ;(job.followSpans ??= []).push([now, null])
}

// Fora do acompanhamento, o tempo da entrega volta a contar.
export function endFollow(job) {
  const span = job.followSpans?.at(-1)
  if (span && span[1] == null) span[1] = Date.now()
}

// Só grava quando algo mudou: a versão da entrega não anda à toa.
export function recordPulls(store, domainId, jobId, pulls, error = '') {
  return store.atomic(() => {
    const job = store.job(domainId, jobId)
    if (job.gate !== 'merge' || publicationBusy(job.publicationLock) || ['done', 'cancelled', 'cancelling'].includes(job.state)) return null
    const before = followState(job)
    // O limite vale para o que ainda pede resposta: o que já foi enviado não ocupa o lugar dos outros.
    const next = { ...job.follow.pulls, ...Object.fromEntries(Object.entries(pulls).map(([repo, pull]) => [repo, { ...pull, threads: openThreads(job.follow, pull).slice(0, 30), sent: pull.threads.length - openThreads(job.follow, pull).length }])) }
    if (digest([next, error]) === digest([job.follow.pulls, job.follow.error ?? ''])) return null
    Object.assign(job.follow, { pulls: next, changedAt: Date.now() })
    if (error) job.follow.error = error
    else delete job.follow.error
    const after = followState(job)
    if (after.stage === 'merged') finishFollow(job)
    else {
      if (after.attention && after.stage !== before.stage) event(job, 'decision', null, followHeadline[after.stage])
      advance(job)
    }
    store.put(job)
    return job
  })
}

export function finishFollow(job) {
  endFollow(job)
  job.publication.phase = 'done'
  delete job.gate
  advance(job)
}

const quiet = 2 * 60 * 60 * 1000

// Consulta os PRs em espera. Um PR sem novidade há duas horas é lido a cada dez minutos.
export function createFollower(getStore, { read = readPull, onChange = () => {}, onDone = () => {}, interval = 60000 } = {}) {
  const last = new Map()
  let running = null, disposed = false
  async function check(job) {
    last.set(job.id, Date.now())
    const pulls = {}
    let error = ''
    for (const { repo, receipt } of job.publication.repos.filter(row => row.receipt)) {
      try { pulls[repo] = await read(receipt.url) }
      catch { error = 'github' }
    }
    if (disposed) return
    const next = recordPulls(getStore(), job.domainId, job.id, pulls, error)
    if (!next) return
    onChange(next)
    if (next.state === 'done') await onDone(next)
  }
  async function sweep() {
    const store = getStore()
    const rows = store.db.prepare("SELECT domain,id,json_extract(body,'$.follow.changedAt') AS changed,json_extract(body,'$.follow.error') AS error FROM jobs WHERE state IN ('running','decision') AND json_extract(body,'$.gate')='merge'").all()
    const now = Date.now()
    for (const row of rows) {
      const wait = row.error || now - row.changed > quiet ? interval * 10 : interval
      if (now - (last.get(row.id) ?? 0) >= wait - 1000) await check(store.job(row.domain, row.id)).catch(() => {})
      if (disposed) return
    }
  }
  const tick = () => { running ??= sweep().catch(() => {}).finally(() => { running = null }); return running }
  const timer = setInterval(tick, interval)
  timer.unref?.()
  return {
    tick,
    // A pessoa abriu a entrega ou pediu para atualizar: lê agora, no máximo a cada dez segundos.
    async refresh(domainId, jobId) {
      const job = getStore().job(domainId, jobId)
      if (job.gate !== 'merge' || Date.now() - (last.get(jobId) ?? 0) < 10000) return false
      await check(job)
      return true
    },
    dispose() { disposed = true; clearInterval(timer) },
  }
}
