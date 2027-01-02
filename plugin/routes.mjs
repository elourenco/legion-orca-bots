import { routeLimits } from './capacity.mjs'
import { mark, t } from './i18n.mjs'

const routeNames = ['Consulta', 'Simples', 'Média', 'Complexa', 'Crítica']
const routeIds = ['consulta', 'simples', 'media', 'complexa', 'critica']
export const stages = ['consulta', 'plano', 'entrega']
// Rótulos para a tela: quem exibe chama t(nodeTypes[tipo]).
export const nodeTypes = {
  start: mark('Início'), task: mark('Tarefa'), decision: mark('Decisão'), approval: mark('Aprovação humana'),
  'architecture-review': mark('Revisão de arquitetura'), 'freeze-revision': mark('Fixar revisão'),
  qa: mark('Aceite de QA'), review: mark('Revisão independente'), 'design-review': mark('Revisão de design'),
  verify: mark('Verificação final'), consolidation: mark('Consolidação'), finish: mark('Fim'),
}
export const conditionFields = {
  ux: mark('Decisão de experiência'),
  designReview: mark('Revisão de design'),
  docs: mark('Impacto documental'),
  gap: mark('Lacuna de evidência'),
  tests: mark('Automação de testes pelo QA'),
}
const conditions = Object.keys(conditionFields)
export const typeRoles = {
  'architecture-review': 'reviewer',
  'freeze-revision': 'developer',
  qa: 'qa-engineer',
  review: 'reviewer',
  'design-review': 'product-designer',
  verify: 'orchestrator',
}
const roles = typeRoles
const revisionTypes = new Set(['qa', 'review', 'design-review', 'verify'])
const structuralTypes = new Set(['start', 'approval', 'finish'])
const accessModes = new Set(['read', 'write', 'none'])
const identifier = /^[a-z0-9][a-z0-9_-]{0,95}$/
const listFields = ['deps', 'reads', 'writes', 'inputs', 'outputs']
const exclusive = new Set(['start', 'decision', 'approval', 'verify', 'consolidation', 'finish'])
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const array = value => Array.isArray(value) ? value : []
const condition = (facts, key) => facts[key] === true
const withStage = (...allowed) => ({ stages: allowed })
const isDelivery = withStage('entrega')
const profilesById = profiles => new Map(array(profiles).map(profile => [profile?.id, profile]))
const labelOf = node => node.label || node.id

export function classifyRoute(facts = {}) {
  const stage = facts.stage ?? facts.etapa
  if (stage === 'consulta' || facts.gap || facts.lacuna) return 0
  if (facts.critical || facts.critico || facts.level === 4) return 4
  if (facts.integration || facts.integracao || facts.level === 3) return 3
  if ((facts.local || facts.level === 1) && !(facts.behavior || facts.comportamento || facts.ux)) return 1
  return facts.level === 0 ? 0 : 2
}

function node(id, type, label, profileId, deps, fields = {}) {
  return {
    id, type, label, profileId, deps, when: {},
    access: profileId ? 'read' : 'none', reads: [], writes: [], inputs: [], outputs: [],
    ...fields,
  }
}

function consultNodes() {
  return [
    node('inicio', 'start', 'Início', null, []),
    node('esclarecer', 'task', 'Researcher: esclarecer lacuna', 'researcher', ['inicio'], {
      when: { gap: true }, outputs: ['evidência'],
    }),
    node('responder', 'task', 'Orchestrator: responder', 'orchestrator', ['inicio'], { when: { gap: false } }),
    node('fim', 'finish', 'Fim', null, ['esclarecer', 'responder']),
  ]
}

function deliveryNodes(level) {
  const plan = level === 1 ? ['Orchestrator: plano curto', 'orchestrator'] : ['Planner: plano', 'planner']
  const beforeApproval = level === 4 ? 'decisao-arquitetura' : 'plano'
  const afterImplementation = ['implementar']
  const nodes = [
    node('inicio', 'start', 'Início', null, []),
    node('viabilidade', 'task', 'Planner: viabilidade', 'planner', ['inicio'], { when: { ux: true } }),
    node('proposta-ux', 'task', 'Product Designer: proposta', 'product-designer', ['inicio'], { when: { ux: true } }),
    node('plano', 'task', ...plan, ['viabilidade', 'proposta-ux'], { outputs: ['plano'] }),
  ]
  if (level === 4) {
    nodes.push(
      node('arquitetura', 'architecture-review', 'Reviewer: arquitetura', 'reviewer', ['plano'], {
        inputs: ['plano'], outputs: ['parecer de arquitetura'],
      }),
      node('decisao-arquitetura', 'decision', 'Orchestrator: resolver bloqueios antes da aprovação', 'orchestrator', ['arquitetura'], {
        inputs: ['parecer de arquitetura'],
      }),
    )
  }
  nodes.push(
    node('aprovacao', 'approval', 'Aprovação humana do plano', null, [beforeApproval], { when: isDelivery, inputs: ['plano'] }),
    node('implementar', 'task', 'Developer: implementar e testar', 'developer', ['aprovacao'], {
      when: isDelivery, access: 'write', writes: ['workspace'], inputs: ['plano'], outputs: ['mudança', 'testes'],
    }),
  )
  if (level >= 3) {
    nodes.push(
      node('planejar-qa', 'task', 'QA Engineer: preparar cenários', 'qa-engineer', ['aprovacao'], {
        when: { ...isDelivery, minCapacity: 2 }, outputs: ['matriz de aceite'],
      }),
      node('ler-docs', 'task', 'Technical Writer: preparar em leitura', 'technical-writer', ['aprovacao'], {
        when: { ...isDelivery, docs: true, minCapacity: 3 },
      }),
    )
    afterImplementation.push('planejar-qa', 'ler-docs')
  }
  // O QA escreve a automação que falta antes do congelamento, em vez de gastar uma rodada de correção.
  // A escrita fica limitada aos caminhos autorizados no perfil e o Reviewer confere esses testes no diff.
  nodes.push(
    node('automatizar-testes', 'task', 'QA Engineer: automatizar testes', 'qa-engineer',
      level >= 3 ? ['implementar', 'planejar-qa'] : ['implementar'], {
        when: { ...isDelivery, tests: true }, access: 'write', writes: ['workspace'],
        inputs: ['mudança', 'critérios de aceite'], outputs: ['testes automatizados'],
      }),
  )
  afterImplementation.push('automatizar-testes')
  nodes.push(
    node('impacto-docs', 'task', 'Developer: conferir impacto documental', 'developer', afterImplementation, {
      when: isDelivery, inputs: ['mudança'], outputs: ['impacto documental'],
    }),
    node('documentar', 'task', 'Technical Writer: documentar após liberação', 'technical-writer', ['impacto-docs'], {
      when: { ...isDelivery, docs: true }, access: 'write', writes: ['workspace'], outputs: ['documentação'],
    }),
    node('fixar-revisao', 'freeze-revision', 'Developer: integrar e fixar revisão', 'developer', ['documentar'], {
      when: isDelivery, access: 'write', writes: ['workspace'], outputs: ['revisão imutável'],
      labelWithoutDocs: 'Developer: justificar dispensa e fixar revisão',
    }),
    node('aceite', 'qa', 'QA Engineer: aceite', 'qa-engineer', ['fixar-revisao'], {
      when: isDelivery, revisionFrom: 'fixar-revisao', inputs: ['revisão imutável'], outputs: ['parecer de QA'],
    }),
    node('revisao', 'review', 'Reviewer: diff e documentação', 'reviewer', ['fixar-revisao'], {
      when: isDelivery, revisionFrom: 'fixar-revisao', inputs: ['revisão imutável'], outputs: ['parecer de revisão'],
    }),
    node('revisar-design', 'design-review', 'Product Designer: Design Review', 'product-designer', ['fixar-revisao'], {
      when: { ...isDelivery, designReview: true }, revisionFrom: 'fixar-revisao', inputs: ['revisão imutável'], outputs: ['parecer de design'],
    }),
    node('verificar', 'verify', 'Orchestrator: conferir pareceres e CI na revisão final', 'orchestrator',
      ['aceite', 'revisao', 'revisar-design'], { when: isDelivery, revisionFrom: 'fixar-revisao' }),
    node('fim', 'finish', 'Fim', null, ['verificar']),
  )
  return nodes
}

export function defaultRoutes() {
  return routeNames.map((name, level) => ({
    id: routeIds[level], name, level, maxParallel: routeLimits[level],
    version: 1, history: [], draft: null,
    nodes: level === 0 ? consultNodes() : deliveryNodes(level),
    corrections: level === 0 ? [] : [
      ...['aceite', 'revisao', 'revisar-design'].map(from => ({
        id: 'corrigir-' + from, label: 'Corrigir e renovar pareceres afetados',
        from, to: 'implementar', maxAttempts: 2,
      })),
      ...(level === 4 ? [{
        id: 'corrigir-arquitetura', label: 'Reavaliar o plano de arquitetura',
        from: 'arquitetura', to: 'plano', maxAttempts: 2,
      }] : []),
    ],
  }))
}

// Evidências determinísticas que a verificação final de uma rota exige além dos pareceres e da CI.
export const evidenceKinds = { scanner: 'Scanner executado de novo na revisão final, sem os achados alvo' }

// Manutenção com escopo fechado: plano curto do orquestrador, um Developer, QA de regressão e Reviewer.
// O aceite é o scanner ou o build rodado de novo, não a opinião de um agente.
const maintenanceTemplates = [
  {
    id: 'dependencias', name: 'Manutenção · dependências',
    plan: ['Orchestrator: plano curto de atualização', ['lista de dependências', 'relatório do scanner']],
    work: ['Developer: atualizar dependências e rodar build, testes e scanner', ['mudança', 'testes', 'relatório do scanner']],
    qa: 'QA Engineer: regressão dos fluxos afetados',
    review: 'Reviewer: changelog, compatibilidade e supressões',
  },
  {
    id: 'seguranca', name: 'Manutenção · achados de segurança',
    plan: ['Orchestrator: plano curto de correção', ['achados do scanner', 'relatório do scanner']],
    work: ['Developer: corrigir achados e rodar o scanner', ['mudança', 'testes', 'relatório do scanner']],
    qa: 'QA Engineer: regressão e reprodução dos achados',
    review: 'Reviewer: correção, falsos positivos e supressões',
  },
]

export function maintenanceRoutes() {
  return maintenanceTemplates.map(template => {
    const nodes = deliveryNodes(1).map(entry => {
      if (entry.id === 'plano') return { ...entry, label: template.plan[0], inputs: template.plan[1] }
      if (entry.id === 'implementar') return { ...entry, label: template.work[0], outputs: template.work[1] }
      if (entry.id === 'aceite') return { ...entry, label: template.qa }
      if (entry.id === 'revisao') return { ...entry, label: template.review }
      if (entry.id === 'verificar') return { ...entry, label: 'Orchestrator: conferir scanner, pareceres e CI na revisão final' }
      return entry
    })
    return {
      id: template.id, name: template.name, level: 2, maxParallel: routeLimits[2],
      version: 1, history: [], draft: null, evidence: ['scanner'], nodes,
      corrections: ['aceite', 'revisao', 'revisar-design'].map(from => ({
        id: 'corrigir-' + from, label: 'Corrigir e renovar pareceres afetados', from, to: 'implementar', maxAttempts: 2,
      })),
    }
  })
}

function topological(nodes) {
  const remaining = new Map(nodes.map(entry => [entry.id, entry]))
  const completed = new Set()
  const order = []
  while (remaining.size) {
    const size = remaining.size
    for (const [id, entry] of remaining) {
      if (!entry.deps.every(dep => completed.has(dep))) continue
      order.push(id)
      completed.add(id)
      remaining.delete(id)
    }
    if (remaining.size === size) break
  }
  return order
}

function ancestors(nodes, order = topological(nodes)) {
  const edges = new Map(nodes.map(entry => [entry.id, entry.deps]))
  const results = new Map()
  for (const id of order) {
    const deps = edges.get(id)
    results.set(id, new Set(deps.flatMap(dep => [dep, ...(results.get(dep) ?? [])])))
  }
  return results
}

function checkShape(route) {
  const issues = new Set()
  if (!object(route) || !Array.isArray(route.nodes)) return { issues: new Set([t('Rota sem etapas.')]), order: [] }
  if (!identifier.test(route.id ?? '') || typeof route.name !== 'string' || !route.name.trim()) issues.add(t('Informe o identificador e o nome da rota.'))
  if (![0, 1, 2, 3, 4].includes(route.level)) issues.add(t('Escolha um nível de 0 a 4.'))
  const cap = routeLimits[route.level]
  if (!Number.isInteger(route.maxParallel) || route.maxParallel < 1 || route.maxParallel > cap) issues.add(t('Limite de paralelismo inválido para o nível da rota.'))
  if (!route.nodes.length || route.nodes.length > 100) issues.add(t('A rota deve ter entre 1 e 100 etapas.'))
  if (route.evidence !== undefined && (!Array.isArray(route.evidence) || new Set(route.evidence).size !== route.evidence.length ||
    route.evidence.some(kind => !Object.hasOwn(evidenceKinds, kind)) || (route.evidence.length && route.level === 0))) {
    issues.add(t('Evidência exigida inválida.'))
  }
  const entries = new Map()
  for (const entry of route.nodes.slice(0, 100)) {
    if (!object(entry) || typeof entry.id !== 'string' || !identifier.test(entry.id)) {
      issues.add(t('Há uma etapa sem identificador válido.'))
      continue
    }
    if (entries.has(entry.id)) issues.add(t('Etapa duplicada: {id}', { id: entry.id }))
    entries.set(entry.id, entry)
    const name = labelOf(entry)
    if (!Object.hasOwn(nodeTypes, entry.type)) issues.add(t('Tipo inválido em {name}.', { name }))
    if (typeof entry.label !== 'string' || !entry.label.trim()) issues.add(t('Informe o nome da etapa {id}.', { id: entry.id }))
    if (!accessModes.has(entry.access)) issues.add(t('Acesso inválido em {name}.', { name }))
    if (structuralTypes.has(entry.type)) {
      if (entry.profileId || entry.access !== 'none') issues.add(t('{name} não aceita perfil nem acesso a recursos.', { name }))
    } else if (typeof entry.profileId !== 'string' || !identifier.test(entry.profileId) || entry.access === 'none') {
      issues.add(t('Selecione o perfil e o acesso para {name}.', { name }))
    }
    if (Object.hasOwn(roles, entry.type) && entry.type !== 'freeze-revision' && entry.access !== 'read') {
      issues.add(t('{name} exige acesso de leitura.', { name }))
    }
    for (const field of listFields) {
      const required = field === 'deps'
      const values = entry[field]
      if ((required || values !== undefined) && (!Array.isArray(values) ||
        values.some(value => typeof value !== 'string' || !value.trim()) || new Set(values).size !== values.length)) {
        issues.add(t('Lista inválida em {name} ({field}).', { name, field }))
      }
    }
    if (entry.access !== 'write' && array(entry.writes).length) issues.add(t('{name} declara escrita sem acesso de escrita.', { name }))
    if (entry.exclusive !== undefined && typeof entry.exclusive !== 'boolean') issues.add(t('Paralelismo inválido em {name}.', { name }))
    if (entry.when !== undefined && !object(entry.when)) issues.add(t('Condição inválida em {name}.', { name }))
    for (const [key, value] of Object.entries(object(entry.when) ? entry.when : {})) {
      const valid = key === 'stages'
        ? Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(stage => stages.includes(stage))
        : key === 'minCapacity' ? [1, 2, 3].includes(value) : conditions.includes(key) && typeof value === 'boolean'
      if (!valid) issues.add(t('Condição inválida em {name} ({key}).', { name, key }))
    }
  }
  for (const entry of entries.values()) {
    for (const dep of array(entry.deps)) {
      if (!entries.has(dep)) issues.add(t('Dependência inexistente em {name}: {dep}', { name: labelOf(entry), dep }))
    }
  }
  if (issues.size) return { issues, order: [] }
  const order = topological(route.nodes)
  if (order.length !== route.nodes.length) {
    issues.add(t('Há um ciclo nas dependências. Registre retornos nas correções.'))
    return { issues, order }
  }
  const parents = ancestors(route.nodes, order)
  const correctionIds = new Set()
  if (route.corrections !== undefined && !Array.isArray(route.corrections)) issues.add(t('Lista de correções inválida.'))
  for (const correction of array(route.corrections)) {
    if (!object(correction) || !identifier.test(correction.id ?? '') || correctionIds.has(correction.id) ||
      typeof correction.label !== 'string' || !correction.label.trim()) {
      issues.add(t('Há uma correção sem identificador ou nome válido.'))
      continue
    }
    correctionIds.add(correction.id)
    if (![1, 2].includes(correction.maxAttempts)) issues.add(t('{name} deve permitir uma ou duas tentativas.', { name: correction.label }))
    if (!parents.get(correction.from)?.has(correction.to) || structuralTypes.has(entries.get(correction.to)?.type)) {
      issues.add(t('{name} deve retornar a uma etapa anterior de trabalho.', { name: correction.label }))
    }
  }
  return { issues, order }
}

// Duas etapas originais não precisam de uma sessão própria. Quem implementa já sabe o que a mudança pede de
// documentação e deixa isso apontado: sem documentação a escrever, o Reviewer confere a dispensa no diff; com
// ela, o Technical Writer parte do apontamento. Fixar a revisão é uma medição que o Legion faz sozinho.
// Uma etapa que a equipe mudou no editor de rotas continua como ela definiu.
const originalImpact = entry => entry.id === 'impacto-docs' && entry.type === 'task' && entry.profileId === 'developer' &&
  entry.label === 'Developer: conferir impacto documental'
const originalFreeze = entry => entry.type === 'freeze-revision' && entry.profileId === 'developer' &&
  entry.label === 'Developer: integrar e fixar revisão'

function activeNodes(route, facts, limit, order) {
  const all = new Map(route.nodes.map(entry => [entry.id, entry]))
  const bypass = new Map()
  const active = new Map()
  for (const id of order) {
    const entry = all.get(id)
    const when = entry.when ?? {}
    const deps = [...new Set(entry.deps.flatMap(dep => bypass.get(dep) ?? [dep]))]
    const enabled = !(facts.lean && originalImpact(entry)) && (!when.stages || when.stages.includes(facts.stage)) &&
      (!when.minCapacity || limit >= when.minCapacity) &&
      conditions.every(key => when[key] === undefined || when[key] === condition(facts, key))
    if (enabled) {
      active.set(id, {
        ...entry,
        label: !facts.docs && entry.labelWithoutDocs ? entry.labelWithoutDocs : entry.label,
        deps,
        ...(facts.lean && originalFreeze(entry) ? { auto: true } : {}),
      })
    } else {
      bypass.set(id, deps)
    }
  }
  return route.nodes.flatMap(entry => active.has(entry.id) ? [active.get(entry.id)] : [])
}

function checkPath(route, nodes, facts, issues) {
  const single = type => {
    const matches = nodes.filter(entry => entry.type === type)
    if (matches.length !== 1) {
      // Em português o tipo entra no meio da frase em minúsculas; nas traduções, como está no catálogo.
      const name = t(nodeTypes[type])
      issues.add(t('A rota exige exatamente uma etapa de {type}.', { type: name === nodeTypes[type] ? name.toLowerCase() : name }))
    }
    return matches[0]?.id
  }
  const parents = ancestors(nodes)
  const follows = (later, earlier) => earlier !== undefined && parents.get(later)?.has(earlier)
  const start = single('start')
  const end = single('finish')
  if (nodes.some(entry => entry.id !== start && !follows(entry.id, start))) issues.add(t('Todas as etapas precisam depender do início.'))
  if (nodes.some(entry => entry.id !== end && !follows(end, entry.id))) issues.add(t('O fim precisa aguardar todas as etapas.'))

  const plans = nodes.filter(entry => entry.type === 'task' && entry.access === 'read' && array(entry.outputs).includes('plano'))
  if (route.level > 0 && plans.length === 0) issues.add(t('A rota precisa de uma etapa de leitura que produza o plano.'))
  let architecture
  if (route.level === 4) {
    architecture = single('architecture-review')
    if (!plans.some(entry => follows(architecture, entry.id))) issues.add(t('A revisão de arquitetura deve aguardar o plano.'))
    if (!nodes.some(entry => entry.type === 'decision' && follows(entry.id, architecture))) {
      issues.add(t('A rota crítica precisa resolver bloqueios após a revisão de arquitetura.'))
    }
  }
  const writes = nodes.filter(entry => entry.access === 'write')
  if (facts.stage !== 'entrega') {
    if (writes.length) issues.add(t('Consulta e planejamento só permitem leitura.'))
    if (nodes.some(entry => ['approval', 'freeze-revision', ...revisionTypes].includes(entry.type))) {
      issues.add(t('Aprovação e pareceres de entrega devem estar condicionados à etapa de entrega.'))
    }
    return
  }
  const approval = single('approval')
  const revision = single('freeze-revision')
  const qa = single('qa')
  const review = single('review')
  const verify = single('verify')
  const design = facts.designReview ? single('design-review') : undefined
  if (!plans.some(entry => follows(approval, entry.id))) issues.add(t('A aprovação humana deve aguardar o plano.'))
  if (route.level === 4 && !nodes.some(entry => entry.type === 'decision' && follows(approval, entry.id) && follows(entry.id, architecture))) {
    issues.add(t('A aprovação crítica deve aguardar a revisão de arquitetura e a resolução dos bloqueios.'))
  }
  if (!follows(revision, approval) || writes.some(entry => !follows(entry.id, approval))) {
    issues.add(t('A revisão final e toda escrita exigem aprovação humana anterior.'))
  }
  if (writes.some(entry => entry.id !== revision && !follows(revision, entry.id))) {
    issues.add(t('Fixe a revisão depois de todas as etapas de escrita.'))
  }
  const reviews = nodes.filter(entry => revisionTypes.has(entry.type))
  if (reviews.some(entry => entry.revisionFrom !== revision || !follows(entry.id, revision))) {
    issues.add(t('QA, Reviewer, Design Review e verificação devem usar a mesma revisão imutável.'))
  }
  const qaProfile = nodes.find(entry => entry.id === qa)?.profileId
  const reviewProfile = nodes.find(entry => entry.id === review)?.profileId
  if (!qaProfile || qaProfile === reviewProfile || follows(qa, review) || follows(review, qa)) {
    issues.add(t('QA e Reviewer precisam de perfis e pareceres independentes.'))
  }
  const required = [qa, review, ...nodes.filter(entry => entry.type === 'design-review').map(entry => entry.id)]
  if (required.some(id => !follows(verify, id)) || (facts.designReview && !design)) {
    issues.add(t('A verificação final precisa aguardar todos os pareceres obrigatórios.'))
  }
}

// Escrita condicional, como a automação de testes pelo QA, só exige a permissão quando a demanda a ativa.
const conditional = entry => conditions.some(key => entry.when?.[key] === true)

// Perfis presentes em alguma etapa sem condição: tirá-los da equipe travaria a rota.
export function fixedProfiles(routes) {
  return new Set(['orchestrator', ...array(routes).flatMap(route => array(route?.nodes)
    .filter(entry => entry.profileId && !conditional(entry)).map(entry => entry.profileId))])
}

// Perfil fora da equipe de que uma condição da rota depende, se houver.
export function absentProfile(route, key, profiles) {
  const ids = new Set(array(route?.nodes).filter(entry => entry.when?.[key] === true).map(entry => entry.profileId))
  return array(profiles).find(profile => ids.has(profile.id) && !profile.enabled)
}

function checkProfiles(nodes, profiles, issues, requireAvailable, { deferConditionalWrites = false } = {}) {
  const known = profilesById(profiles)
  for (const entry of nodes) {
    if (!entry.profileId) continue
    const profile = known.get(entry.profileId)
    if (requireAvailable && profiles !== undefined && (!profile || profile.enabled !== true)) {
      issues.add(t('Perfil indisponível em {name}: {profile}', { name: labelOf(entry), profile: entry.profileId }))
    }
    const role = profile?.role ?? profile?.chave ?? entry.profileId
    if (Object.hasOwn(roles, entry.type) && role !== roles[entry.type]) {
      issues.add(t('{name} exige o papel {role}.', { name: labelOf(entry), role: roles[entry.type] }))
    }
    if (requireAvailable && entry.access === 'write' && profile && profile.permissions?.write !== true &&
      !(deferConditionalWrites && conditional(entry))) {
      issues.add(t('O perfil de {name} não permite escrita.', { name: labelOf(entry) }) + ' ' +
        t('Autorize os caminhos em Equipe → Perfis e acessos.'))
    }
  }
}

const summary = (issues, order) => ({ valid: issues.size === 0, issues: [...issues], order })

export function validateRoute(route, { profiles, allowInactive = false } = {}) {
  const { issues, order } = checkShape(route)
  if (issues.size) return summary(issues, order)
  checkProfiles(route.nodes, profiles, issues, !allowInactive, { deferConditionalWrites: true })
  // Walk all declarative branches so no combination of input can remove a required gate.
  const phases = route.level === 0 ? ['consulta'] : ['plano', 'entrega']
  for (const stage of phases) {
    for (let limit = 1; limit <= route.maxParallel; limit++) {
      const masks = route.level === 0 ? 2 : 16
      for (let mask = 0; mask < masks; mask++) {
        const facts = {
          stage, gap: route.level === 0 && Boolean(mask & 1),
          ux: Boolean(mask & 1), docs: Boolean(mask & 2), designReview: Boolean(mask & 4), tests: Boolean(mask & 8),
        }
        checkPath(route, activeNodes(route, facts, limit, order), facts, issues)
      }
    }
  }
  return summary(issues, order)
}

export function overlaps(a, b) {
  // "workspace" also covers explicitly scoped repositories beneath it.
  return a === b || a.startsWith(b + ':') || b.startsWith(a + ':')
}

// Projeto exclusivo da etapa. A integração global alcança todos, mesmo registrada no principal.
export const repositoryOf = step => step.globalFreeze ? undefined : step.repo

function contention(a, b) {
  const aw = array(a.writes).length ? a.writes : a.access === 'write' ? ['workspace'] : []
  const bw = array(b.writes).length ? b.writes : b.access === 'write' ? ['workspace'] : []
  return [...new Set([
    ...aw.filter(key => [...bw, ...array(b.reads)].some(other => overlaps(key, other))),
    ...bw.filter(key => array(a.reads).some(other => overlaps(key, other))),
  ])]
}

export function schedule(nodes, limit) {
  const remaining = new Map(nodes.map(entry => [entry.id, entry]))
  const done = new Set()
  const waves = []
  const conflicts = []
  while (remaining.size) {
    const wave = []
    for (const entry of remaining.values()) {
      if (!entry.deps.every(dep => done.has(dep))) continue
      const blockers = wave.flatMap(other => {
        const resources = contention(entry, other)
        return resources.length ? [{ nodes: [other.id, entry.id], resources }] : []
      })
      conflicts.push(...blockers)
      // O mesmo perfil só anda em paralelo consigo mesmo em projetos diferentes.
      const sameProfile = entry.profileId && wave.some(other => other.profileId === entry.profileId &&
        !(repositoryOf(entry) && repositoryOf(other) && repositoryOf(entry) !== repositoryOf(other)))
      const runsAlone = item => item.exclusive === true || exclusive.has(item.type)
      if (wave.length < limit && !blockers.length && !sameProfile && !wave.some(runsAlone) && (!runsAlone(entry) || !wave.length)) {
        wave.push(entry)
      }
    }
    if (!wave.length) break
    waves.push(wave.map(entry => entry.id))
    for (const entry of wave) {
      done.add(entry.id)
      remaining.delete(entry.id)
    }
  }
  return { waves, conflicts }
}

function failurePaths(route, nodes) {
  const graph = ancestors(nodes)
  return nodes.filter(entry => !structuralTypes.has(entry.type)).map(entry => {
    const recovery = array(route.corrections).filter(item => item.from === entry.id && graph.get(entry.id)?.has(item.to))
    return {
      nodeId: entry.id,
      blocked: nodes.filter(other => graph.get(other.id)?.has(entry.id)).map(other => other.id),
      recoveries: recovery.map(item => ({ ...item })),
    }
  })
}

export function simulate(route, options = {}) {
  const stage = options.stage ?? (route?.level === 0 ? 'consulta' : 'entrega')
  const gap = options.gap === true
  const reclassify = gap && stage !== 'consulta'
  const consultation = stage === 'consulta' || gap || route?.level === 0
  const effective = consultation && route?.level > 0 ? defaultRoutes()[0] : route
  const result = validateRoute(effective, { profiles: options.profiles, allowInactive: true })
  const issues = new Set(result.issues)
  const capacity = options.capacity ?? 3
  if (!stages.includes(stage)) issues.add(t('Etapa de simulação inválida.'))
  if (![1, 2, 3].includes(capacity)) issues.add(t('Capacidade de simulação inválida.'))
  if (stage !== 'consulta' && !gap && Number.isInteger(options.level) && options.level !== effective?.level) {
    issues.add(t('O nível da rota não corresponde ao nível classificado.'))
  }
  const limit = consultation ? 1 : Math.min(capacity, effective?.maxParallel ?? 1)
  if (issues.size) return {
    valid: false, issues: [...issues], nodes: [], waves: [], conflicts: [], failures: [], limit, reclassify,
    level: effective?.level,
  }
  const facts = { ...options, stage: consultation ? 'consulta' : stage, gap }
  let nodes = activeNodes(effective, facts, limit, result.order)
  checkProfiles(nodes, options.profiles, issues, true)
  if (facts.lean) nodes = nodes.map(entry => entry.auto ? { ...entry, profileId: null, label: 'Legion: fixar a revisão' } : entry)
  const { waves, conflicts } = schedule(nodes, limit)
  const failures = failurePaths(effective, nodes)
  return { valid: !issues.size, issues: [...issues], nodes, waves, conflicts, failures, limit, reclassify, level: effective.level }
}
