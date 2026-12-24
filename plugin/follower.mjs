// Do PR criado até o merge: quem lê cada revisão, quando ler e o que muda na entrega.
import { digest } from './store.mjs'
import { advance, event, publicationBusy } from './executions.mjs'
import { followHeadline, followState, openThreads } from './follow.mjs'
import { hostOf, linkedReview } from './hosts.mjs'
import { readPull } from './follow-github.mjs'
import { readBranch } from './follow-git.mjs'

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
    for (const [repo, { link }] of Object.entries(pulls)) if (link) attachReview(job, repo, link)
    const next = { ...job.follow.pulls, ...Object.fromEntries(Object.entries(pulls).map(([repo, pull]) => [repo, { ...pull, link: undefined, threads: openThreads(job.follow, pull).slice(0, 30), sent: pull.threads.length - openThreads(job.follow, pull).length }])) }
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

// A revisão criada fora do Legion passa a valer como a da entrega.
export function attachReview(job, repo, link) {
  const target = job.publication.repos.find(row => row.repo === repo)
  if (!target?.receipt || target.receipt.url === link.url) return
  target.receipt = { url: link.url, number: link.number, head: target.receipt.head }
  ;(job.pullRequests ??= {})[repo] = link
  job.artifacts.push({ label: 'PR · ' + repo, reference: link.url, revision: job.revision, at: Date.now() })
}

// Primeiro o vínculo que o Orca guarda na worktree. Depois o adaptador do provedor e, sem ele, o Git.
export async function readReview(job, target, { call, github = readPull, branch = readBranch } = {}) {
  const binding = job.branchBindings[target.repo], remote = target.remote ?? ''
  let { receipt } = target, link
  if (receipt.manual && call && binding.worktreeId) {
    const listed = await call(['reference', 'list', '--worktree', 'id:' + binding.worktreeId]).catch(() => null)
    link = linkedReview(listed?.references, remote)
    if (link) receipt = link
  }
  const { kind } = hostOf(remote || receipt.url)
  let pull
  if (kind === 'github' && !receipt.manual) pull = await github(receipt.url).catch(() => null)
  pull ??= await branch({ workspace: binding.workspace, branch: binding.branch, base: binding.base, head: target.head, files: target.files.map(file => file.path) })
  return { ...pull, url: receipt.url ?? '', ...(receipt.manual ? { create: true } : {}), ...(link ? { link } : {}) }
}

export function finishFollow(job) {
  endFollow(job)
  job.publication.phase = 'done'
  delete job.gate
  advance(job)
}

const quiet = 2 * 60 * 60 * 1000

// Consulta os PRs em espera. Um PR sem novidade há duas horas é lido a cada dez minutos.
export function createFollower(getStore, { call, read = (job, target) => readReview(job, target, { call }), onChange = () => {}, onDone = () => {}, interval = 60000 } = {}) {
  const last = new Map()
  let running = null, disposed = false
  async function check(job) {
    last.set(job.id, Date.now())
    const pulls = {}
    let error = ''
    for (const target of job.publication.repos.filter(row => row.receipt)) {
      try { pulls[target.repo] = await read(job, target) }
      catch { error = 'review' }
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
