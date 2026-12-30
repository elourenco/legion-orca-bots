import { checkWrite } from './executions.mjs'
import { tmpdir } from 'node:os'
import { digest, requireState } from './store.mjs'
import { issueTarget } from './ticket-target.mjs'
import { hostOf } from './hosts.mjs'
import { gh } from './publication-pr.mjs'
import { completionEvidence } from './follow.mjs'
import { setting } from './team-options.mjs'

const request = async (target, close = false) => JSON.parse(await gh(tmpdir(), [
  'api', '--hostname', 'github.com', 'repos/' + target.repository + '/issues/' + target.number,
  ...(close ? ['--method','PATCH','-f','state=closed'] : [])
]))
const matches = (row, target) => row?.html_url?.toLowerCase() === target.url.toLowerCase() &&
  row.number === target.number && !row.pull_request && !!row.node_id && !!row.updated_at

export async function ticketPlan(job, domain, approved, api = request) {
  const target = issueTarget(job.request.source)
  if (!target) return null
  const automatic = job.deliveryContract?.policies?.ticketSync === 'automatic' && setting(domain,'ticketSync') === 'automatic'
  if (!automatic && !approved) return null
  const same = job.publication.repos.some(row => {
    const remote = hostOf(row.remote)
    return remote.host === 'github.com' && remote.path.toLowerCase() === target.repository && !row.skipped
  })
  if (!same && automatic && !approved) return null
  requireState(same,'binding')
  const row = await api(target)
  requireState(matches(row,target) && row.state === 'open','changed')
  return { ...target, revision:job.revision, nodeId:row.node_id, updatedAt:row.updated_at, automatic, state:'approved' }
}

export async function syncTicket(store, job, api = request) {
  const plan = job.ticketPlan
  if (!plan || plan.state === 'closed' || job.manualClosure || job.state !== 'done') return
  const eligible = current => current.state === 'done' && !current.manualClosure && current.revision === plan.revision &&
    current.publication?.repos.length && current.publication.repos.every(r =>
      completionEvidence(current.follow?.pulls?.[r.repo],r,current.deliveryContract?.policies?.completionPolicy).complete) &&
    (!current.answerBatch || current.answerBatch.points.every(p => ['resolved','answered'].includes(p.state)))
  if (!eligible(job)) return
  const id = digest([job.id,plan.nodeId,plan.revision,plan.updatedAt])
  function record(state) {
    return store.atomic(() => {
      const live = store.job(job.domainId,job.id), domain = store.domain(job.domainId)
      const prior = live.ticketPlan
      requireState(eligible(live) && prior?.nodeId === plan.nodeId && prior.updatedAt === plan.updatedAt && prior.url === plan.url,'changed')
      if (state === 'sending') {
        requireState(domain.revision === job.domainRevision && domain.botId === job.botId && domain.settings.write &&
          (!plan.automatic || setting(domain,'ticketSync') === 'automatic'),'revoked')
        checkWrite(store,live,{access:'write'})
      }
      if (state === 'sending' && prior.state !== 'approved') return false
      if (state !== 'sending' && state !== 'stale' && prior.operation !== id) return false
      if (prior.state === 'closed') return false
      live.ticketPlan = { ...prior, operation:id, state, at:Date.now() }
      store.put(live)
      return true
    })
  }
  let observed = await api(plan)
  requireState(matches(observed,plan) && observed.node_id === plan.nodeId,'binding')
  if (observed.state === 'closed' && plan.operation === id) return record('closed')
  if (observed.state !== 'open' || observed.updated_at !== plan.updatedAt) return record('stale')
  if (!record('sending')) return
  try { await api(plan,true) } catch { /* reconcile, never resend a lost response */ }
  observed = await api(plan).catch(() => null)
  return record(matches(observed,plan) && observed.node_id === plan.nodeId && observed.state === 'closed' ? 'closed' : 'uncertain')
}
