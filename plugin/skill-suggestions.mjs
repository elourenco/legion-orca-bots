// Only rank entries from the domain library. Detection never supplies instructions.
import { applicable, inferApplicability, roleOperations, taskOperations } from './applicability.mjs'

const specific = {
  'webapp-testing': ['web', 'playwright'],
  'detox-skill': ['detox'],
  'frontend-design': ['frontend', 'web', 'react-native', 'ios', 'android'],
  'design-taste-frontend': ['web'],
  'accessibility-review': ['frontend', 'web', 'react-native', 'ios', 'android'],
  impeccable: ['frontend', 'web', 'react-native', 'ios', 'android'],
  'figma-design-context': ['frontend', 'web', 'react-native', 'ios', 'android'],
  'design-handoff': ['frontend', 'web', 'react-native', 'ios', 'android'],
}
const extras = {
  developer: ['webapp-testing', 'detox-skill', 'accessibility-review', 'software-design-principles'],
  planner: ['software-design-principles'],
  reviewer: ['accessibility-review'],
  'qa-engineer': ['detox-skill'],
}
export { specific as surfaces, extras as roleExtras }
const interests = {
  researcher: /\b(research|pesquisa|diagnostico|investigation|investigacao|debugging|observabilidade)\b/,
  'product-designer': /\b(design|ux|ui|accessibility|acessibilidade|usabilidade)\b/,
  planner: /\b(plan|planning|planejamento|arquitetura|architecture|spec|migracao)\b/,
  developer: /\b(developer|development|implementacao|implementar|implementation|debugging|performance|backend|frontend|build)\b/,
  'technical-writer': /\b(writing|documentacao|docs|documentation|diagramas|diagrams)\b/,
  'qa-engineer': /\b(qa|tests?|testes?|testing|e2e|automacao|automation|regressao)\b/,
  reviewer: /\b(review|revisao|auditoria|audit|security|seguranca)\b/,
}
const aliases = { 'react native': 'react-native', 'next js': 'nextjs', 'node js': 'node', 'go lang': 'go',
  golang: 'go', 'dot net': 'dotnet', 'front end': 'frontend', 'back end': 'backend' }
const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()

function mentions(text, tags) {
  const normalized = normalize(text)
  const words = ' ' + (tags.includes('react-native') ? normalized : normalized.replace(/\breact native\b/g, '')) + ' '
  return tags.filter(tag => words.includes(' ' + normalize(tag) + ' ') ||
    Object.entries(aliases).some(([alias, value]) => tag === value && words.includes(' ' + alias + ' ')))
}

export function skillSuggestions(profile, roles, catalog, tags) {
  const role = roles.find(row => row.chave === profile.id) ??
    roles.find(row => profile.skills.includes('legion-' + row.chave))
  const id = role?.chave ?? profile.id
  const baseline = new Set([...(role?.skills ?? []), ...(Object.hasOwn(extras, id) ? extras[id] : [])])
  const matches = []
  for (const entry of catalog) {
    if (entry.status !== 'available') continue
    const { name } = entry
    const stack = Object.hasOwn(specific, name) ? specific[name].filter(tag => tags.includes(tag)) : []
    if (baseline.has(name)) {
      if (Object.hasOwn(specific, name) && !stack.length) continue
      matches.push({ name, stack })
    } else if (entry.override || entry.location === 'Domínio') {
      const text = name + ' ' + (entry.description ?? '')
      const found = mentions(text, tags)
      if (!found.length) continue
      if (Object.hasOwn(interests, id) && !interests[id].test(normalize(text)) &&
          !(id === 'developer' && mentions(name, tags).length)) continue
      matches.push({ name, stack: found })
    }
  }
  return matches.sort((a, b) => Number(!a.stack.length) - Number(!b.stack.length) ||
    Number(profile.skills.includes(a.name)) - Number(profile.skills.includes(b.name)) ||
    a.name.localeCompare(b.name))
}

const roleOf = (profile, roles) => roles.find(row => row.chave === profile.id)?.chave ??
  roles.find(row => profile.skills.includes('legion-' + row.chave))?.chave ?? null

/**
 * Seletor com evidência. Cada módulo é avaliado sozinho e o resultado aponta o sinal que o comprova.
 * Não altera a seleção: quem adiciona é a pessoa. `task` traz as operações pedidas pela etapa.
 */
export function evidenceSuggestions({ profile, roles, entries, modules = [], task = [], declined = [], target = null }) {
  const role = roleOf(profile, roles)
  const own = role ? roleOperations[role] ?? [] : Object.values(roleOperations).flat()
  // Contrato, migração e acessibilidade dependem do pedido. No editor, sem tarefa, ficam na busca manual.
  const operations = [...own.filter(name => !taskOperations.includes(name)), ...task.filter(name => own.includes(name))]
  const refused = new Set(declined.filter(row => row.profileId === profile.id && row.targetKey === target).map(row => row.key + ' ' + row.hash))
  const places = modules.length ? modules : [{ path: '.', tags: [], evidence: [] }]
  const rows = []
  for (const entry of entries) {
    if (entry.status !== 'available' || entry.state === 'blocked' || refused.has(entry.key + ' ' + entry.hash)) continue
    const applies = entry.applies ?? inferApplicability(entry.name)
    if (applies.roles) {
      // Skills do pacote seguem o papel, com a superfície do projeto quando ela é exigida.
      const found = places.filter(module => !applies.anyOf || applies.anyOf.some(tag => module.tags.includes(tag)))
      if (!role || !applies.roles.includes(role) || !found.length) continue
      rows.push({ ...entry, matched: [], technologies: applies.anyOf?.filter(tag => found.some(module => module.tags.includes(tag))) ?? [],
        modules: applies.anyOf ? found.map(module => module.path) : [],
        evidence: applies.anyOf ? [...new Set(found.flatMap(module => module.evidence.filter(row => row.tags.some(tag => applies.anyOf.includes(tag))).map(row => row.path)))].slice(0, 8) : [], pending: [], fit: 0 })
      continue
    }
    const fits = places.map(module => ({ module, ...applicable(applies, { module, operations }) })).filter(row => row.eligible)
    // Sem tecnologia exigida, só uma operação pedida pela tarefa justifica a sugestão.
    const asked = applies.operations.filter(name => task.includes(name))
    if (!fits.length || (!applies.technologies.length && !asked.length)) continue
    rows.push({ ...entry, matched: fits[0].matched, technologies: applies.technologies, pending: [...new Set(fits.flatMap(row => row.pending))],
      modules: applies.technologies.length ? fits.map(row => row.module.path) : [],
      evidence: [...new Set(fits.flatMap(({ module }) => module.evidence.filter(row => row.tags.some(tag => applies.technologies.includes(tag))).map(row => row.path)))].slice(0, 8),
      fit: asked.length * 10 + applies.technologies.length })
  }
  return rows.sort((a, b) => b.fit - a.fit || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(({ applies, fit, ...row }) => row)
}
