import { requireState } from './store.mjs'
import { containsCredential } from './profiles.mjs'
import { fileCriteria } from './requirements.mjs'

// A Developer proposes paths and messages only. The publisher recomputes the
// trees, parents and evidence from the frozen checkout, never from model output.
export function suggestedGroups(job,repo) {
  const step = job.nodes.find(node => node.id === 'preparar-publicacao')
  if (!step || step.state !== 'done') return
  let proposal
  try { proposal = JSON.parse(step.result?.summary) } catch { return }
  if (proposal?.revision !== job.revision || !Array.isArray(proposal.repos)) return
  const rows = proposal.repos.filter(row => row?.repo === repo)
  if (rows.length !== 1 || !Array.isArray(rows[0].groups) || !rows[0].groups.length) return
  const groups = rows[0].groups.map(row => {
    requireState(typeof row?.message === 'string' && !containsCredential(row.message) &&
      Array.isArray(row.paths) && row.paths.every(path => typeof path === 'string'), 'context')
    return {message:row.message,paths:row.paths}
  })
  // A shared file requires manually reviewed intermediate trees. Never
  // construct them from worker output or silently apply its final blob twice.
  const paths = groups.flatMap(group => group.paths)
  if (new Set(paths).size !== paths.length) return
  return groups
}
export function linkCommitEvidence(job,repo,groups) {
  const links = fileCriteria(job)
  const checks = job.checks?.repos?.[repo]?.results ?? []
  return groups.map(group => ({...group,
    criteria:[...new Set(group.paths.flatMap(path=>links?.get(JSON.stringify([repo,path])) ?? []))],
    tests:checks.filter(row=>row.passed && typeof row.command === 'string' && !containsCredential(row.command)).map(row=>row.command),
    proposal:job.revision}))
}
