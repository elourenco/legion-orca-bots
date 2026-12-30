import { digest } from './store.mjs'
import { validDependencies } from './projects.mjs'

// A dependency graph is a hint. Narrowing requires explicit, revision-bound impact evidence.
export function validationPolicy(job, domain) {
  const policy = job.deliveryContract?.policies ?? domain?.settings ?? {}
  return { scope: policy.checksScope ?? 'impact', criticality: policy.checksCriticality ?? 'standard' }
}

// Only the host's complete, measured snapshots can produce an automatic impact decision.
export function deriveValidationImpact(job, current) {
  const policies = job.deliveryContract?.policies
  const previous = job.checkHistory?.at(-1)
  const targets = job.request?.repos
  const graph = policies?.projectDependencies
  const snapshot = row => row && /^[0-9a-f]{64}$/.test(row.fingerprint ?? '') &&
    /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(row.head ?? '') &&
    ['workspace', 'common', 'gitDir'].every(key => typeof row[key] === 'string' && row[key].length > 0)
  if (policies?.dependenciesComplete !== true || !graph || !validDependencies(graph) ||
      !Array.isArray(targets) || !targets.length || new Set(targets).size !== targets.length ||
      !previous || previous.outcome !== 'passed' || previous.observation || !previous.revision || !previous.attemptId ||
      !current || Object.keys(current).length !== targets.length ||
      targets.some(repo => !snapshot(current[repo]) || !snapshot(previous.repositoryRevisions?.[repo])) ||
      Object.entries(graph).some(([repo, needs]) => !targets.includes(repo) || needs.some(need => !targets.includes(need)))) return null
  const changed = targets.filter(repo => {
    const before = previous.repositoryRevisions[repo], after = current[repo]
    return before.fingerprint !== after.fingerprint || ['workspace', 'common', 'gitDir', 'head'].some(key => before[key] !== after[key])
  }).map(repo => ({ repo, evidence: 'host-repository-snapshot-comparison',
    snapshot: { before: previous.repositoryRevisions[repo].fingerprint, after: current[repo].fingerprint } }))
  if (!changed.length) return null
  const revision = job.repositoryBindings ? digest([job.repositoryBindings, current]) :
    digest(targets.map(repo => [repo, current[repo].head, current[repo].fingerprint]))
  return { revision, previousRevision: previous.revision, verified: true, targets: [...targets], changed,
    dependenciesComplete: true, dependencies: Object.entries(graph).flatMap(([repo, needs]) =>
      needs.map(dependsOn => ({ repo, dependsOn, evidence: 'pinned-complete-project-dependencies' }))) }
}

export function planRevalidation(job, configured, domain) {
  const policy = validationPolicy(job, domain), repos = Object.keys(configured)
  const full = reason => ({ policy, mode: 'full', reason, repos, reused: [] })
  if (policy.scope === 'full' || policy.criticality === 'high') return full('team-policy')
  const impact = job.validationImpact
  const targets = impact?.targets ?? repos
  if (!Array.isArray(targets) || new Set(targets).size !== targets.length || repos.some(repo => !targets.includes(repo)) ||
      impact?.targets && (JSON.stringify([...targets].sort()) !== JSON.stringify([...(job.request?.repos ?? [])].sort()))) return full('impact-uncertain')
  if (!impact || !job.revision || impact.revision !== job.revision || impact.verified !== true ||
    !Array.isArray(impact.changed) || !impact.changed.length || !Array.isArray(impact.dependencies) || impact.dependenciesComplete !== true ||
    impact.changed.some(row => !targets.includes(row.repo) || !row.evidence ||
      !(Array.isArray(row.files) && row.files.length || row.snapshot && /^[0-9a-f]{64}$/.test(row.snapshot.before ?? '') && /^[0-9a-f]{64}$/.test(row.snapshot.after ?? ''))) ||
    impact.dependencies.some(row => !targets.includes(row.repo) || !targets.includes(row.dependsOn) || !row.evidence)) return full('impact-uncertain')
  const selected = new Set(impact.changed.map(row => row.repo))
  let grew
  do {
    grew = false
    for (const edge of impact.dependencies) if (selected.has(edge.dependsOn) && !selected.has(edge.repo)) {
      selected.add(edge.repo); grew = true
    }
  } while (grew)
  const previous = job.checkHistory?.at(-1)
  const reused = repos.filter(repo => !selected.has(repo))
  // Reuse only complete checks of the exact unchanged repository and command list.
  if (reused.some(repo => {
    const row = previous?.repos?.[repo]
    return !row || row.complete !== true || !Array.isArray(row.altered) || row.altered.length || !Array.isArray(row.results) || !row.results.length || row.results.some(result => !result.passed || result.stopped) || row.results.length !== configured[repo].length ||
      row.results.some((result, index) => result.command !== configured[repo][index]) ||
      JSON.stringify(row.expected) !== JSON.stringify(configured[repo]) || !job.repositoryRevisions?.[repo]?.fingerprint ||
      previous.repositoryRevisions?.[repo]?.fingerprint !== job.repositoryRevisions[repo].fingerprint
  })) return full('unproven-unaffected-target')
  return { policy, mode: 'impact', reason: 'verified-changes-and-dependencies', repos: repos.filter(repo => selected.has(repo)),
    reused, impact: structuredClone(impact), previousAttemptId: previous?.attemptId }
}
