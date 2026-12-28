import { schedule } from './routes.mjs'
import { requireState } from './store.mjs'

const controls = new Set(['start', 'finish', 'approval', 'decision', 'verify', 'architecture-review'])
const reviews = new Set(['qa', 'review', 'design-review'])

// Ordem opcional entre projetos, como a API antes do site. Vazia, todos andam em paralelo.
export const validSequence = (value, repos) => Array.isArray(value) && value.length !== 1 &&
  new Set(value).size === value.length && value.every(repo => repos.includes(repo))

// Cada projeto tem o próprio checkout: a escrita em um não disputa com a escrita no outro.
const scoped = (names, repo) => names?.map(name => name === 'workspace' ? 'workspace:' + repo : name)

// `graph` diz de quais projetos cada um depende. Sem ele vale a ordem linear de `sequence`.
export function expandCoverage(plan, repos, corrections, primary = repos.at(-1), sequence = [], graph = null) {
  if (repos.length === 1) return { ...plan, corrections }
  const shared = n => controls.has(n.type) || n.outputs?.includes('plano') || n.profileId === 'orchestrator'
  const copies = new Map(
    plan.nodes.map(n => [n.id, shared(n) ? [n.id] : repos.map((_, i) => n.id.slice(0, 70) + '--r' + (i + 1))])
  )
  const freezes = new Set(plan.nodes.filter(n => n.type === 'freeze-revision').map(n => n.id))
  const deps = (node, index) =>
    node.deps.flatMap(id => {
      if (freezes.has(id)) return [id]
      const ids = copies.get(id)
      requireState(ids, 'route')
      return index === null || ids.length === 1 ? ids : [ids[index]]
    })
  // A espera fica na primeira escrita de cada projeto; o resto da linha dele já depende dela.
  const origins = new Map(plan.nodes.map(n => [n.id, n]))
  const writesBefore = node => node.deps.some(id => origins.get(id)?.access === 'write' || writesBefore(origins.get(id)))
  const before = repo => graph ? graph[repo] ?? [] : sequence.indexOf(repo) < 1 ? [] : [sequence[sequence.indexOf(repo) - 1]]
  const previous = (node, repo) => {
    if (node.access !== 'write' || writesBefore(node)) return []
    return before(repo).filter(other => repos.includes(other)).map(other => copies.get(node.id)[repos.indexOf(other)])
  }
  const nodes = plan.nodes.flatMap(node => {
    if (shared(node)) return [{ ...node, deps: deps(node, null) }]
    // A medição automática alcança todos os projetos de uma vez, sem uma integração por checkout.
    if (node.auto) return [{ ...node, repo: primary, globalFreeze: true, deps: deps(node, null) }]
    const local = repos.map((repo, i) => ({
      ...node,
      id: copies.get(node.id)[i],
      originId: node.id,
      repo,
      label: node.label + ' · ' + repo,
      deps: [...deps(node, i), ...previous(node, repo)],
      ...(node.access === 'write' ? { writes: scoped(node.writes?.length ? node.writes : ['workspace'], repo) } : {}),
      ...(node.reads?.length ? { reads: scoped(node.reads, repo) } : {}),
      ...(node.type === 'freeze-revision'
        ? { type: 'task', outputs: ['integração local'], localFreeze: true }
        : {}),
    }))
    if (!freezes.has(node.id)) return local
    return [...local, { ...node, repo: primary, globalFreeze: true, deps: local.map(n => n.id) }]
  })
  requireState(nodes.length <= 120 && new Set(nodes.map(n => n.id)).size === nodes.length, 'capacity')
  const active = new Set(plan.nodes.map(n => n.id))
  const expanded = corrections
    .filter(c => active.has(c.from) && active.has(c.to))
    .flatMap(c => {
      const from = copies.get(c.from),
        to = copies.get(c.to)
      requireState(from.length === to.length || to.length === 1, 'route')
      return from.map((id, i) => ({
        ...c,
        id: c.id.slice(0, 70) + '--r' + (i + 1),
        from: id,
        to: to.length === 1 ? to[0] : to[i],
      }))
    })
  const { waves, conflicts } = schedule(nodes, plan.limit)
  requireState(waves.flat().length === nodes.length, 'route')
  return { ...plan, nodes, waves, conflicts, corrections: expanded }
}

// Persist the repository with the result, not just in model-authored prose.
export function assertCoverage(job, step, attempt) {
  if (job.request.repos.length < 2) return
  if (step.repo) requireState(attempt.repo === step.repo, 'binding')
  if (step.auto) requireState(step.deps.every(id => job.nodes.find(n => n.id === id)?.state === 'done'), 'changed')
  if (step.type === 'freeze-revision' && !step.auto) {
    for (const repo of job.request.repos) {
      const locals = job.nodes.filter(n => n.localFreeze && n.repo === repo)
      requireState(
        locals.length > 0 &&
          locals.every(n => n.state === 'done' && n.result?.outcome === 'passed' && n.result.repo === repo),
        'changed'
      )
    }
  }
  if (step.type === 'verify') {
    for (const repo of job.request.repos) {
      for (const type of ['qa', 'review']) {
        const nodes = job.nodes.filter(n => n.type === type && n.repo === repo)
        requireState(
          nodes.length > 0 &&
            nodes.every(
              n =>
                n.state === 'done' &&
                n.result?.repo === repo &&
                ['passed', 'waived'].includes(n.result.outcome) &&
                n.result.revision === job.revision
            ),
          'changed'
        )
      }
      requireState(
        job.nodes
          .filter(n => reviews.has(n.type) && n.repo === repo)
          .every(n => n.state === 'done' && n.result?.repo === repo && n.result.revision === job.revision),
        'changed'
      )
    }
  }
}
