import { tmpdir } from 'node:os'
import { gh } from './publication-pr.mjs'
import { digest, requireState } from './store.mjs'
import { safeText } from './executions.mjs'
import { samePull, pullIdentity } from './hosts.mjs'
import { readPull, sanitizeReviewText } from './follow-github.mjs'
import { reviewPoints, selectedPoints } from './review-points.mjs'

const mutations = {
  thread: ['addPullRequestReviewThreadReply','AddPullRequestReviewThreadReplyInput','comment{id}'],
  comment: ['addComment','AddCommentInput','commentEdge{node{id}}'],
  resolve: ['resolveReviewThread','ResolveReviewThreadInput','thread{id isResolved resolvedBy{login}}'],
  reopen: ['unresolveReviewThread','UnresolveReviewThreadInput','thread{id isResolved}'],
}
export async function githubEffect(target, kind, input) {
  const identity = pullIdentity(target.url)
  requireState(identity?.provider === 'github', 'provider')
  const [operation, type, fields] = mutations[kind]
  const query = 'mutation($input:' + type + '!){' + operation + '(input:$input){clientMutationId ' + fields + '}}'
  const args = ['api','graphql','--hostname',identity.instance,'-f','query=' + query]
  for (const [key, value] of Object.entries(input)) args.push('-f','input[' + key + ']=' + value)
  const response = JSON.parse(await gh(tmpdir(),args))
  const data = response?.data?.[operation]
  requireState(!response.errors?.length && data?.clientMutationId === input.clientMutationId,'unknown')
  return data.thread || data.comment || data.commentEdge?.node
}

export function prepareAnswers(job, answers) {
  requireState(Array.isArray(answers) && answers.length && answers.length <= 500, 'setup')
  const available = selectedPoints(job)
  const seen = new Set()
  return answers.map(({ id, repo, body, resolve, reopen }) => {
    const point = available.find(p => p.repo === repo && p.pointId === id)
    const key = digest([repo,id])
    requireState(point && !seen.has(key) && !point.withheld && safeText(body, 4000) &&
      typeof resolve === 'boolean' && typeof reopen === 'boolean' &&
      (!resolve || point.kind === 'thread') && (!reopen || resolve), 'setup')
    seen.add(key)
    const target = job.publication.repos.find(row => row.repo === repo)
    const pull = job.pullRequests?.[repo]
    requireState(target && pullIdentity(pull?.url)?.provider === 'github' && point.url === pull.url,'binding')
    return { id, repo, url:pull.url, kind:point.kind, version:point.version, content:digest(point.text), body, resolve, reopen, effects:{} }
  })
}

// A leitura do PR devolve o texto sem comentário HTML nem caractere invisível. A conferência usa a mesma forma.
const posted = point => sanitizeReviewText(point.body)

function locate(live, point) {
  if (point.kind === 'thread') return live.review.threads.find(t => t.id === point.id)
  const rows = point.kind === 'review' ? live.review.reviews : live.review.comments
  const row = rows.find(m => m.id === point.id)
  return row && { messages: [row] }
}
function changes(thread, point) {
  const own = point.effects.reply?.receipt?.id
  if (!thread) return true
  const original = thread.messages.filter(m => m.id !== own)
  return digest(original.map(m => [m.id,m.updatedAt])) !== digest(point.version) ||
    digest(original.map(m => m.body).join('\n\n')) !== point.content
}
export async function preflightAnswers(points, read = readPull) {
  const snapshots = new Map()
  for (const point of points) {
    if (!snapshots.has(point.url)) snapshots.set(point.url, await read(point.url))
    const live = snapshots.get(point.url)
    const found = reviewPoints(live.review).find(row => row.id === point.id && row.kind === point.kind)
    requireState(samePull(point.url, live.identity) && live.reading?.stable && live.reading.complete && live.state === 'open' &&
      found && !found.withheld && digest(found.text) === point.content && digest(found.version) === digest(point.version), 'changed')
    point.base = live.base
    point.head = live.head
    point.nodeId = live.nodeId
    requireState(point.base && point.head && point.nodeId, 'binding')
  }
}

// A reserved effect is never automatically re-issued after a timeout. A
// matching body or account alone cannot identify a previous mutation.
export async function runAnswers(job, { save, authorize, read = readPull, send = githubEffect, signal }) {
  const batch = job.answerBatch
  requireState(batch?.revision === job.revision && batch.jobId === job.id, 'changed')
  const fresh = new WeakSet()
  for (const point of batch.points) {
    if (['resolved','reopened','answered','stale'].includes(point.state)) continue
    const target = job.publication.repos.find(row => row.repo === point.repo)
    const current = async () => {
      const live = await read(point.url)
      requireState(['open','merged'].includes(live.state) && live.reading?.complete && live.reading.stable && live.review?.complete &&
        samePull(live.identity, point.url) && live.nodeId === point.nodeId && live.head === point.published &&
        live.base === point.base, 'changed')
      return live
    }
    const effect = async (key, kind, args) => {
      const old = point.effects[key]
      if (old) {
        requireState(old.receipt, 'unknown')
        return old.receipt
      }
      signal?.throwIfAborted()
      authorize()
      const token = digest([job.id,batch.id,job.revision,point.url,point.published,point.id,point.version,key,args])
      point.effects[key] = { token, at: Date.now() }
      save()
      const result = await send(point, kind, { ...args, clientMutationId:token })
      requireState(typeof result?.id === 'string' && result.id, 'unknown')
      const receipt = { id: result.id }
      if (key !== 'reply') {
        requireState(result.id === point.id && result.isResolved === (key === 'resolve'), 'unknown')
        receipt.actor = result.resolvedBy?.login || ''
      }
      fresh.add(receipt)
      point.effects[key].receipt = receipt
      save()
      return receipt
    }
    try {
      requireState(target?.pushed?.head && target.pushed.head === target.head &&
        target.receipt?.url === point.url && target.receipt.head === target.head, 'binding')
      point.published ??= target.head
      requireState(point.published === target.head, 'changed')
      let live = await current()
      let thread = locate(live, point)
      if (live.state === 'merged' || point.effects.reopen) {
        // After integration or a lost re-open reply only observe. Never start
        // a new external effect based on a previous open PR.
        const reply = point.effects.reply?.receipt
        const messages = point.kind === 'thread' ? thread?.messages : live.review.comments
        const replied = reply && messages?.some(m => m.id === reply.id && m.body === posted(point))
        const resolved = point.effects.resolve?.receipt
        if (replied && point.effects.reopen?.receipt && thread?.isResolved === false) point.state = 'reopened'
        else if (replied && !point.resolve && !changes(thread,point)) point.state = 'answered'
        else if (replied && !point.effects.reopen && !changes(thread,point) && resolved?.actor &&
          thread.isResolved && resolved.actor === thread.resolvedBy) point.state = 'resolved'
        else point.state = 'uncertain'
        save()
        continue
      }
      if (!point.effects.resolve) {
        requireState(!changes(thread,point) && !thread.isResolved, 'changed')
        const reply = point.kind === 'thread'
          ? await effect('reply','thread',{pullRequestReviewThreadId:point.id,body:point.body})
          : await effect('reply','comment',{subjectId:point.nodeId,body:point.body})
        live = await current()
        thread = locate(live,point)
        const messages = point.kind === 'thread' ? thread?.messages : live.review.comments
        requireState(messages?.some(m => m.id === reply.id && m.body === posted(point)), 'unknown')
        requireState(!changes(thread,point) && !thread.isResolved, 'changed')
        if (!point.resolve) { point.state = 'answered'; save(); continue }
        requireState(live.state === 'open','changed')
      }
      const resolved = await effect('resolve','resolve',{threadId:point.id})
      live = await current()
      thread = locate(live,point)
      requireState(thread && thread.isResolved && resolved.actor && thread.resolvedBy === resolved.actor,'unknown')
      if (changes(thread,point)) {
        requireState(live.state === 'open' && point.reopen && !point.effects.reopen,'unknown')
        // Only compensate our own just-confirmed close. A later observation
        // after a crash cannot establish that no intervening actor took over.
        requireState(fresh.has(resolved), 'unknown')
        await effect('reopen','reopen',{threadId:point.id})
        requireState(locate(await current(),point)?.isResolved === false,'unknown')
        point.state = 'reopened'
      } else point.state = 'resolved'
    } catch (error) {
      point.state = error.message === 'changed' && !point.effects.resolve ? 'stale' : 'uncertain'
      save()
      if (signal?.aborted || ['permission','conflict','revoked'].includes(error.message)) throw error
      continue
    }
    save()
  }
  return batch.points.map(({repo,id,state}) => ({repo,id,state}))
}
