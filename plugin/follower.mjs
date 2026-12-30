// Do PR criado até o merge: quem lê cada revisão, quando ler e o que muda na entrega.
import { digest } from './store.mjs'
import { advance, event, publicationBusy } from './executions.mjs'
import { followHeadline, followState, openThreads } from './follow.mjs'
import { hostOf, linkedReview, pullIdentity, samePull, reviewLink } from './hosts.mjs'
import { readPull } from './follow-github.mjs'
import { readBranch } from './follow-git.mjs'
import { readGitLabPull } from './follow-gitlab.mjs'
import { diagnosePull } from './pull-intake.mjs'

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
    // Keep the full source reading; visual projections may summarize it separately.
    for (const [repo, pull] of Object.entries(pulls)) if (pull.link) attachReview(job, repo, pull.link, pull)
    for (const [repo, pull] of Object.entries(pulls)) {
      const stamp = job.follow.attestations?.[repo]
      if (stamp?.sha && stamp.sha === pull.mergeCommit && stamp.kind === job.deliveryContract?.policies?.completionPolicy) {
        ;(pull.milestones ??= {})[stamp.kind] = stamp
      }
      const previous = job.follow.pulls?.[repo]
      if (pull.reading?.version && pull.reading.version === previous?.reading?.version && !pull.providerError) pull.observedAt = previous.observedAt
      if (pull.providerError && previous?.identity) pulls[repo] = { ...previous, providerError: pull.providerError, stale: true, reading: { ...previous.reading, complete: false, gaps: [pull.providerError] }, lastConfirmedAt: previous.observedAt }
      if (pull.conflict) {
        const key = digest([pull.identity ?? repo, pull.head, pull.base])
        if (job.follow.diagnostics?.[repo]?.key !== key) {
          ;(job.follow.diagnostics ??= {})[repo] = { key, at: Date.now(), identity: pull.identity ?? null, head: pull.head, base: pull.base ?? '', state: 'read-only', ...(pull.diagnosis ?? { limitation: 'Provider reports a conflict; local merge diagnosis has not run.' }) }
          event(job, 'decision', null, followHeadline.conflict)
        }
      }
    }
    const next = { ...job.follow.pulls, ...Object.fromEntries(Object.entries(pulls).map(([repo, pull]) => [repo, { ...pull, link: undefined, threads: openThreads(job.follow, pull), sent: pull.threads.length - openThreads(job.follow, pull).length }])) }
    if (!before.complete && digest([next, error]) === digest([job.follow.pulls, job.follow.error ?? ''])) return null
    Object.assign(job.follow, { pulls: next, changedAt: Date.now() })
    if (error) job.follow.error = error
    else delete job.follow.error
    const after = followState(job)
    if (after.complete) finishFollow(job)
    else {
      if (after.attention && after.stage !== before.stage) event(job, 'decision', null, followHeadline[after.stage])
      advance(job)
    }
    store.put(job)
    return job
  })
}

// A revisão criada fora do Legion passa a valer como a da entrega.
export function attachReview(job, repo, link, pull) {
  const target = job.publication.repos.find(row => row.repo === repo)
  if (!target?.receipt || !target.receipt.manual || !pullIdentity(link.url) || !linkedReview([link.url], target.remote ?? '')) return
  const binding = job.branchBindings?.[repo]
  if (!pull?.reading?.complete || !samePull(link.url, pull.identity) || pull.head !== (target.receipt.head ?? target.head) ||
    pull.headRef !== binding?.branch || pull.baseRef !== binding?.base) return
  if (target.receipt.url === link.url) return
  target.receipt = { url: link.url, number: link.number, head: target.receipt.head }
  ;(job.pullRequests ??= {})[repo] = link
  job.artifacts.push({ label: 'PR · ' + repo, reference: link.url, revision: job.revision, at: Date.now() })
}

// Primeiro o vínculo que o Orca guarda na worktree. Depois o adaptador do provedor e, sem ele, o Git.
export async function readReview(job, target, { call, github = readPull, gitlab = null, branch = readBranch, domain, diagnose = diagnosePull } = {}) {
  const binding = job.branchBindings[target.repo], remote = target.remote ?? ''
  let { receipt } = target, link
  if (receipt.manual && call && binding.worktreeId) {
    const listed = await call(['reference', 'list', '--worktree', 'id:' + binding.worktreeId]).catch(() => null)
    link = linkedReview(listed?.references, remote, receipt.number ? receipt : {})
    if (link) receipt = link
  }
  if (!receipt.manual && remote && !reviewLink(receipt.url, remote)) throw new Error('binding')
  const { kind } = hostOf(remote || receipt.url)
  let pull
  let providerError = ''
  if (['github', 'github-enterprise'].includes(kind) && !receipt.manual) {
    try { pull = await github(receipt.url, { expected: { head: receipt.head ?? target.head, identity: pullIdentity(receipt.url) }, policy: { ...(job.deliveryContract?.policies?.ciPolicy ?? {}), completionPolicy: job.deliveryContract?.policies?.completionPolicy ?? 'merge' } }) }
    catch { providerError = 'provider:unavailable' }
  }
  if (kind === 'gitlab' && !receipt.manual && gitlab) {
    try { pull = await gitlab(receipt.url, { expected: { head: receipt.head ?? target.head, identity: pullIdentity(receipt.url) }, policy: job.deliveryContract?.policies?.ciPolicy }) }
    catch { providerError = 'provider:unavailable' }
  }
  pull ??= await branch({ workspace: binding.workspace, branch: binding.branch, base: binding.base, head: target.head, files: target.files.map(file => file.path) })
  if (pull.conflict && domain) {
    const key = digest([pull.identity ?? target.repo, pull.head, pull.base])
    if (job.follow?.diagnostics?.[target.repo]?.key !== key) {
      try { pull.diagnosis = await diagnose(domain, { repo: target.repo, source: receipt.url }, { read: async () => pull }) }
      catch { pull.diagnosis = { limitation: 'Local diagnosis unavailable; provider conflict observation is preserved.' } }
    }
  }
  return { ...pull, ...(providerError ? { providerError, unknown: true, reading: { complete: false, stable: false, gaps: [providerError] } } : {}), url: receipt.url ?? '', ...(receipt.manual ? { create: true } : {}), ...(link ? { link } : {}) }
}

export function finishFollow(job) {
  endFollow(job)
  job.publication.phase = 'done'
  delete job.gate
  advance(job)
}

const quiet = 2 * 60 * 60 * 1000

// Consulta os PRs em espera. Um PR sem novidade há duas horas é lido a cada dez minutos.
export function createFollower(getStore, { call, read = (job, target) => readReview(job, target, { call, gitlab: readGitLabPull, domain: getStore().domain(job.domainId) }), onChange = () => {}, onDone = () => {}, recoverTicket, interval = 60000 } = {}) {
  const last = new Map()
  let running = null, disposed = false
  async function check(job) {
    last.set(job.id, Date.now())
    const pulls = {}
    let error = ''
    for (const target of job.publication.repos.filter(row => row.receipt)) {
      try { pulls[target.repo] = await read(job, target) }
      catch {
        if (target.required !== false) error = 'review'
        const previous = job.follow?.pulls?.[target.repo]
        if (previous) pulls[target.repo] = { ...previous, providerError: 'provider:unavailable', stale: true, reading: { ...previous.reading, complete: false, stable: false, gaps: ['provider:unavailable'] }, lastConfirmedAt: previous.observedAt }
      }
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
    if (recoverTicket) {
      const pending = store.db.prepare("SELECT domain,id FROM jobs WHERE state='done' AND json_extract(body,'$.ticketPlan.state') IN ('approved','sending','uncertain') AND json_extract(body,'$.manualClosure') IS NULL").all()
      for (const row of pending) {
        if (disposed) return
        if (now - (last.get(row.id) ?? 0) < interval) continue
        last.set(row.id,now)
        await recoverTicket(store.job(row.domain,row.id)).catch(() => {})
      }
    }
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
