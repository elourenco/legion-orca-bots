// Read-only GitLab adapter. Every request is injectable and pagination is explicit.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { gitReadEnvironment } from './immutable.mjs'
import { digest, requireState } from './store.mjs'
import { pullIdentity, samePull } from './hosts.mjs'
import { sanitizeReviewText } from './follow-github.mjs'

const run = promisify(execFile)
async function defaultRequest({ hostname, path, page }) {
  const endpoint = path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page
  const { stdout } = await run('glab', ['api', '--hostname', hostname, '--method', 'GET', '--include', endpoint],
    { cwd: tmpdir(), env: gitReadEnvironment(), timeout: 40000, maxBuffer: 8 * 1024 * 1024 })
  const boundary = /\r?\n\r?\n/.exec(stdout)
  requireState(boundary, 'review-incomplete')
  const headers = stdout.slice(0, boundary.index), data = JSON.parse(stdout.slice(boundary.index + boundary[0].length))
  const next = /^x-next-page:\s*(\d*)\s*$/im.exec(headers)
  const link = /^link:\s*(.+)$/im.exec(headers)?.[1]
  const linkedNext = link?.split(',').find(part => /rel="next"/.test(part))?.match(/[?&]page=(\d+)/)?.[1]
  return { data, nextPage: next ? Number(next[1]) || null : linkedNext ? Number(linkedNext) : Array.isArray(data) && data.length === 100 ? undefined : null }
}
const message = note => ({ id: String(note.id), body: sanitizeReviewText(note.body), author: sanitizeReviewText(note.author?.username),
  createdAt: note.created_at ?? '', updatedAt: note.updated_at ?? note.created_at ?? '' })

export async function readGitLabPull(url, { request = defaultRequest, expected, policy, maxPages = 1000 } = {}) {
  const identity = pullIdentity(url)
  requireState(identity?.provider === 'gitlab' && (!expected?.identity || samePull(identity, expected.identity)), 'provider')
  const project = 'projects/' + encodeURIComponent(identity.repository)
  const resource = project + '/merge_requests/' + identity.number
  const call = (path, page = 1) => request({ hostname: identity.instance, path, page })
  const scan = async () => {
    const gaps = []
    const row = (await call(resource)).data
    requireState(row && samePull(row.web_url, identity) && row.iid === identity.number, 'changed')
    const list = async path => {
      const rows = [], seen = new Set()
      let page = 1
      for (let count = 0; count < maxPages; count++) {
        let response
        try { response = await call(path, page) } catch { gaps.push(path + ':unavailable'); return rows }
        if (!Array.isArray(response.data)) { gaps.push(path + ':shape'); return rows }
        for (const item of response.data) {
          if (seen.has(item.id)) gaps.push(path + ':duplicate')
          else { seen.add(item.id); rows.push(item) }
        }
        if (response.nextPage === null) return rows
        if (!Number.isInteger(response.nextPage) || response.nextPage <= page) { gaps.push(path + ':pagination'); return rows }
        page = response.nextPage
      }
      gaps.push(path + ':capacity')
      return rows
    }
    const discussions = await list(resource + '/discussions'), notes = await list(resource + '/notes')
    const pipeline = row.head_pipeline
    const jobs = pipeline ? await list('projects/' + pipeline.project_id + '/pipelines/' + pipeline.id + '/jobs') : []
    let approvals
    try { approvals = (await call(resource + '/approvals')).data } catch { gaps.push('approvals:unavailable') }
    const threads = discussions.map(thread => {
      if (!Array.isArray(thread.notes)) gaps.push('discussion:' + thread.id + ':missing')
      const messages = (thread.notes ?? []).map(message)
      return { id: thread.id, isResolved: (thread.notes ?? []).filter(note => note.resolvable).every(note => note.resolved === true),
        resolvedBy: thread.notes?.find(note => note.resolved_by)?.resolved_by?.username ?? '',
        path: sanitizeReviewText(thread.notes?.[0]?.position?.new_path), line: thread.notes?.[0]?.position?.new_line ?? 0, messages }
    })
    const reviews = (approvals?.approved_by ?? []).map(({ user }) => ({ id: 'approval:' + user.id, author: sanitizeReviewText(user.username), body: '', updatedAt: '', state: 'APPROVED' }))
    const review = { threads, comments: notes.map(message), reviews }
    // Um job manual opcional nunca roda sozinho: o pipeline termina sem ele, e não há o que esperar.
    const optional = job => job.status === 'manual' && job.allow_failure === true
    const pending = jobs.filter(job => !['success','failed','canceled','skipped'].includes(job.status) && !optional(job)).length
    const failed = jobs.filter(job => ['failed','canceled'].includes(job.status) && !job.allow_failure).map(job => ({ name: sanitizeReviewText(job.name), detail: job.status }))
    const knownPolicy = policy?.known === true && Array.isArray(policy.requiredChecks)
    const required = knownPolicy ? policy.requiredChecks : []
    const checks = { total: jobs.length, passed: jobs.filter(job => job.status === 'success').length, pending, failed, complete: !gaps.some(gap => gap.includes('/jobs:')),
      policyKnown: knownPolicy, required, satisfied: Boolean(knownPolicy && required.every(name => jobs.some(job => job.name === name && job.status === 'success')) && !failed.length && !pending && (pipeline ? pipeline.status === 'success' && pipeline.sha === (row.diff_refs?.head_sha ?? row.sha) : required.length === 0)),
      rows: jobs.map(job => ({ id: String(job.id), name: sanitizeReviewText(job.name), conclusion: job.status, head: pipeline.sha })), testedHead: pipeline?.sha ?? '' }
    const head = row.diff_refs?.head_sha ?? row.sha
    return { url: identity.url, identity, nodeId: String(row.id), state: row.state === 'opened' ? 'open' : row.state, head, base: row.diff_refs?.start_sha ?? '',
      ancestor: row.diff_refs?.base_sha ?? '', headRef: row.source_branch, baseRef: row.target_branch,
      sourceRepository: row.source_project_id === row.target_project_id ? identity.repository : '', permission: 'UNKNOWN', maintainerCanModify: row.allow_collaboration === true,
      mergeCommit: row.merge_commit_sha ?? row.squash_commit_sha ?? '', testedHead: pipeline?.sha ?? '', mergeQueueHead: '',
      draft: row.draft === true, conflict: row.has_conflicts === true, unknown: false, waiting: approvals?.approvals_left > 0,
      reviewDecision: approvals?.approvals_left > 0 ? 'REVIEW_REQUIRED' : null, checks,
      threads: threads.filter(thread => !thread.isResolved).map(thread => ({ id: thread.id, path: thread.path, line: thread.line, author: thread.messages[0]?.author ?? '',
        text: thread.messages.map(note => note.body).join('\n\n'), at: Date.parse(thread.messages.at(-1)?.updatedAt) || 0 })),
      review: { ...review, complete: gaps.length === 0, version: digest(review) }, reading: { complete: gaps.length === 0, stable: false, gaps }, observedAt: Date.now() }
  }
  const first = await scan()
  let second
  try { second = await scan() } catch { first.reading.gaps.push('verification:unavailable') }
  const version = value => digest({ ...value, observedAt: undefined, reading: undefined })
  const stable = Boolean(second && version(first) === version(second)), result = second ?? first
  if (!stable) result.reading.gaps.push('verification:changed')
  if (expected?.head && expected.head !== result.head) result.reading.gaps.push('head:changed')
  result.reading = { ...result.reading, stable, complete: stable && !result.reading.gaps.length, version: version(result) }
  result.review.complete = result.reading.complete
  return result
}
