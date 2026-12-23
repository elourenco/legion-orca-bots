// Only rank entries from the domain library. Detection never supplies instructions.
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
