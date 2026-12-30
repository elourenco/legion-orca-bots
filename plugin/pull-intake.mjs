import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { gitReadEnvironment } from './immutable.mjs'
import { repositoryTargets } from './targets.mjs'
import { requireState } from './store.mjs'
import { hostOf, pullIdentity, reviewLink, samePull } from './hosts.mjs'
import { reviewPoints } from './review-points.mjs'
import { readPull } from './follow-github.mjs'

const run = promisify(execFile)
const git = async (cwd, args) => (await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
  { cwd, timeout: 8000, env: gitReadEnvironment(), maxBuffer: 1024 * 1024 })).stdout.trim()
const sha = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
export function writablePull(pull) {
  return pull.state === 'open' && pull.reading?.complete && pull.reading.stable &&
    pull.sourceRepository?.toLowerCase() === pull.identity?.repository &&
    ['ADMIN','MAINTAIN','WRITE'].includes(pull.permission) && !!pull.headRef && !!pull.baseRef
}

export async function diagnosePull(domain, { repo, source }, { read = readPull, command = git } = {}) {
  const target = repositoryTargets(domain).find(row => row.alias === repo)
  requireState(target && typeof source === 'string', 'binding')
  const remote = await command(target.root, ['remote', 'get-url', '--all', 'origin'])
  requireState(remote && !remote.includes('\n'), 'binding')
  const { host, path, kind } = hostOf(remote)
  const number = /^#?([1-9]\d*)$/.exec(source.trim())
  const link = reviewLink(number && kind === 'github' ? 'https://' + host + '/' + path + '/pull/' + number[1] : source, remote)
  requireState(link, 'review-link')
  const live = await read(link.url)
  requireState(samePull(live.identity, pullIdentity(link.url)) && sha(live.head) && sha(live.base), 'binding')
  const ancestor = await command(target.root, ['merge-base', live.head, live.base]).catch(() => '')
  const push = await command(target.root, ['remote','get-url','--push','--all','origin']).catch(() => '')
  return { ...link, repo, head: live.head, base: live.base, headRef: live.headRef, baseRef: live.baseRef,
    ancestor: sha(ancestor) ? ancestor : null, conflict: live.conflict, state: live.state,
    reviewVersion: live.review?.version, complete: Boolean(live.review?.complete && live.reading?.stable),
    writable: Boolean(writablePull(live) && sha(ancestor) && !push.includes('\n') && reviewLink(link.url, push)) }
}

// Only the coordinator can mint the binding. An untrusted URL in a description is not a request.
export async function pullDemand(domain, demand, options) {
  const mode = demand.pullMode
  requireState(['review','conflict','address'].includes(mode) && demand.repos?.length === 1, 'setup')
  const repo = demand.repos[0]
  const pull = await diagnosePull(domain, { repo, source: demand.source }, options)
  requireState(pull.state === 'open', 'pull-closed')
  if (mode !== 'review') {
    requireState(pull.writable && pull.complete, 'permission')
    requireState(mode !== 'conflict' || pull.conflict, 'changed')
  }
  const request = { ...demand, source: pull.url, base: pull.baseRef, stage: mode === 'review' ? 'consulta' : 'entrega' }
  if (mode === 'review') {
    requireState(domain.profiles.some(p => p.id === 'reviewer' && p.enabled), 'profile')
    Object.assign(request, { specialists: ['reviewer'], gap: false, tests: false, routeId: undefined })
  }
  let points
  if (mode === 'address') {
    const live = await verifyPullTarget(pull,options?.read,{review:true})
    points = reviewPoints(live.review).map(row => ({ ...row, pointId:row.id, url:pull.url, repo }))
    requireState(points.length && !points.some(p => p.withheld), 'review-incomplete')
    requireState(Buffer.byteLength(JSON.stringify(points)) <= 2 * 1024 * 1024, 'capacity')
  }
  return { request, pull: { ...pull, mode }, points }
}

export async function verifyPullTarget(target, read = readPull, { published, review = false } = {}) {
  const live = await read(target.url)
  requireState(writablePull(live) && samePull(target.url, live.identity) && live.head === (published ?? target.head) &&
    live.base === target.base && live.headRef === target.headRef && live.baseRef === target.baseRef, 'changed')
  if (review) requireState(live.review?.complete && live.review.version === target.reviewVersion, 'changed')
  return live
}
