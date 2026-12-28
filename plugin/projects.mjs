// Dependências entre os projetos da equipe: quem precisa estar pronto antes de quem.
// { projeto: [projetos de que ele depende] }. Módulo sem dependências, usado pelo painel e pelo coordenador.
const alias = value => typeof value === 'string' && value.length > 0 && value.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value)

// Devolve um ciclo como lista de projetos, ou null. A ordem da lista é o caminho que volta ao começo.
export function cycleOf(graph) {
  const state = new Map()
  const visit = (node, path) => {
    if (state.get(node) === 'done') return null
    if (state.get(node) === 'open') return [...path.slice(path.indexOf(node)), node]
    state.set(node, 'open')
    for (const next of graph[node] ?? []) {
      const found = visit(next, [...path, node])
      if (found) return found
    }
    state.set(node, 'done')
    return null
  }
  for (const node of Object.keys(graph)) {
    const found = visit(node, [])
    if (found) return found
  }
  return null
}

export const validDependencies = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length <= 64 && Object.entries(value).every(([project, needs]) => alias(project) && Array.isArray(needs) &&
    needs.length > 0 && needs.length <= 16 && needs.every(alias) && new Set(needs).size === needs.length && !needs.includes(project)) &&
  !cycleOf(value)

// O grafo só com os projetos desta entrega. Quem depende de um projeto que ficou de fora herda as dependências dele:
// se o site precisa da API, que precisa do banco, e a entrega tem site e banco, o site espera o banco.
export function restrict(graph, repos) {
  const inside = new Set(repos)
  const reach = (project, seen = new Set()) => (graph?.[project] ?? []).flatMap(next => {
    if (seen.has(next)) return []
    seen.add(next)
    return inside.has(next) ? [next] : reach(next, seen)
  })
  return Object.fromEntries(repos.map(repo => [repo, [...new Set(reach(repo))].filter(next => next !== repo)]).filter(([, needs]) => needs.length))
}

// Uma ordem linear vira o mesmo formato: cada projeto depende do anterior.
export const fromSequence = sequence => Object.fromEntries((sequence ?? []).slice(1).map((repo, index) => [repo, [sequence[index]]]))
export const graphOf = request => request?.sequence?.length ? fromSequence(request.sequence) : request?.dependencies ?? {}

// Camadas: quem está na mesma pode andar ao mesmo tempo, e cada camada espera as anteriores.
export function waves(graph, repos) {
  const left = new Set(repos), done = new Set(), layers = []
  while (left.size) {
    const ready = [...left].filter(repo => (graph?.[repo] ?? []).every(next => done.has(next) || !repos.includes(next)))
    // Um ciclo não chega aqui por um grafo salvo. Se chegar, o resto sai junto em vez de travar.
    const layer = ready.length ? ready : [...left]
    for (const repo of layer) { left.delete(repo); done.add(repo) }
    layers.push(layer)
  }
  return layers
}
export const orderOf = (graph, repos) => waves(graph, repos).flat()

// Quem depende, direta ou indiretamente, de um projeto: é para quem uma mudança nele se propaga.
export function dependentsOf(graph, repo, repos) {
  const found = new Set()
  const walk = target => { for (const other of repos) if (!found.has(other) && (graph?.[other] ?? []).includes(target)) { found.add(other); walk(other) } }
  walk(repo)
  return [...found]
}

// Frase que acompanha o resumo de cada PR numa entrega com mais de um projeto. A pessoa lê e edita antes de publicar.
export function deliveryNote(repos, graph, repo) {
  if (!Array.isArray(repos) || repos.length < 2) return ''
  const needs = graph?.[repo] ?? []
  const linked = repos.some(other => graph?.[other]?.length)
  return [`Entrega em ${repos.length} projetos (${repos.join(', ')}).`,
    needs.length ? `Este PR depende de: ${needs.join(', ')}.` : '',
    linked ? `Ordem de merge: ${waves(graph, repos).map(layer => layer.join(' e ')).join(' → ')}.` : ''].filter(Boolean).join(' ')
}
