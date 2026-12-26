// Aplicabilidade de uma skill: o que ela exige e a evidência local que comprova.
// Regras fixas, sem chamada a modelo. Texto livre da origem nunca satisfaz um requisito.

// Tecnologias reconhecidas pelo identificador. As que o detector não comprova (spring-boot, cisco-ios…)
// existem para nunca passarem por uma parecida.
const technologies = [
  ['cisco-ios', 'cisco-ios'], ['react-native', 'react-native'], ['spring-boot', 'spring-boot'], ['springboot', 'spring-boot'],
  ['compose-multiplatform', 'compose-multiplatform'], ['dart-flutter', 'flutter'], ['flutter-dart', 'flutter'],
  ['golang', 'go'], ['go', 'go'], ['swiftui', 'swift'], ['swift', 'swift'], ['ios', 'ios'], ['android', 'android'],
  ['react', 'react'], ['nextjs', 'nextjs'], ['vue', 'vue'], ['nuxt4', 'nuxt'], ['nuxt', 'nuxt'], ['angular', 'angular'],
  ['svelte', 'svelte'], ['vite', 'vite'], ['bun', 'bun'], ['nestjs', 'nestjs'], ['fastapi', 'fastapi'], ['django', 'django'],
  ['laravel', 'laravel'], ['rails', 'rails'], ['quarkus', 'quarkus'], ['kotlin', 'kotlin'], ['java', 'java'], ['jpa', 'java'],
  ['mybatis', 'java'], ['tinystruct', 'java'], ['python', 'python'], ['pytorch', 'pytorch'], ['rust', 'rust'], ['ruby', 'ruby'],
  ['php', 'php'], ['perl', 'perl'], ['cpp', 'cpp'], ['csharp', 'dotnet'], ['fsharp', 'dotnet'], ['dotnet', 'dotnet'],
  ['typescript', 'typescript'], ['nodejs', 'node'], ['docker', 'docker'], ['kubernetes', 'kubernetes'], ['terraform', 'terraform'],
  ['postgres', 'postgres'], ['mysql', 'mysql'], ['redis', 'redis'], ['clickhouse', 'clickhouse'], ['prisma', 'prisma'],
  ['playwright', 'playwright'], ['detox', 'detox'], ['godot', 'godot'], ['blender', 'blender'], ['homelab', 'homelab'],
  ['network', 'network'], ['netmiko', 'network'], ['healthcare', 'healthcare'], ['defi', 'evm'], ['evm', 'evm'],
]
const operations = [
  ['contract', ['contract']], ['migrations', ['migration']], ['migration', ['migration']],
  ['a11y', ['accessibility']], ['accessibility', ['accessibility']],
  ['testing', ['test']], ['tests', ['test']], ['test', ['test']], ['tdd', ['test']], ['e2e', ['test']], ['qa', ['test']],
  ['review', ['review']], ['security', ['review']], ['audit', ['review']],
  ['debugging', ['debug']], ['patterns', ['implement']], ['runtime', ['implement']], ['standards', ['implement', 'review']],
  ['gen', ['implement']], ['concurrency', ['implement']], ['docs', ['document']], ['writing', ['document']],
  ['design', ['design']], ['planning', ['plan']], ['architecture', ['plan']],
]
// O que cada papel faz. Perfis próprios herdam o papel pela skill legion-<papel>.
export const roleOperations = {
  researcher: ['research', 'debug'],
  'product-designer': ['design', 'accessibility'],
  planner: ['plan', 'contract', 'migration'],
  developer: ['implement', 'debug', 'contract', 'migration', 'accessibility'],
  'technical-writer': ['document'],
  'qa-engineer': ['test', 'accessibility'],
  reviewer: ['review', 'contract', 'migration', 'accessibility'],
}
// Operações que só fazem sentido quando a tarefa as pede.
export const taskOperations = ['contract', 'migration', 'accessibility']

const find = (tokens, table) => {
  const text = '-' + tokens + '-'
  return table.filter(([name]) => text.includes('-' + name + '-'))
}

/** Requisitos deduzidos só do identificador. Campo ausente significa desconhecido. */
export function inferApplicability(id) {
  let rest = id
  const required = []
  // Um nome composto consome o pedaço: cisco-ios não deixa um "ios" para trás.
  for (const [name, technology] of technologies) {
    if (!find(rest, [[name]]).length) continue
    if (!required.includes(technology)) required.push(technology)
    rest = ('-' + rest + '-').replace('-' + name + '-', '-').replace(/^-|-$/g, '')
  }
  const version = required.length ? /(?:^|-)(\d+(?:-\d+){0,2})(?:-|$)/.exec(rest)?.[1].replaceAll('-', '.') : undefined
  return {
    operations: [...new Set(find(rest, operations).flatMap(([, list]) => list))],
    technologies: required,
    ...(version ? { version } : {}),
    inferred: true,
  }
}

// Negação vale até o fim da oração. "No" sozinho é preposição em português, então só nega antes de um verbo.
// "Não mude a interface. Migrar o banco" ainda pede a migração.
const negation = /(?<![\p{L}])(?:sem|nao|não|nunca|exceto|without|do not|don't|dont|not|never|except|sin|no(?=\s+(?:cambi|modific|alter|toc|toque|migr|chang)\w*)|ne|pas|sans|ohne|nicht|kein\w*|senza|non)(?![\p{L}])/iu
const topics = {
  contract: /\b(?:contratos?|contracts?|contrats?|vertrag)\b.*\b(?:api|apis|servicos?|services?|servicios?|compartilhad\w*|shared|endpoints?|schemas?|clientes?|clients?)\b|\b(?:api|shared|endpoints?|schemas?)\b.*\b(?:contratos?|contracts?|contrats?|vertrag)\b/,
  migration: /\b(?:migra(?:r|cao|coes|tion|tions|te|cion|ciones)|migrieren)\b.*\b(?:bancos?|dados|databases?|db|schemas?|colunas?|columns?|tabelas?|tables?|datos|datenbank)\b/,
  accessibility: /\b(?:acessibilidade|accessibility|accesibilidad|accessibilite|barrierefrei\w*|a11y|wcag|leitor de tela|screen reader)\b/,
}
const plain = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** Operações pedidas pelo texto aprovado da tarefa. Trechos negados não contam. */
export function requestedOperations(texts) {
  const found = new Set()
  for (const text of texts) {
    if (typeof text !== 'string') continue
    for (const sentence of plain(text).split(/[.;!?\n]+/)) {
      const cut = sentence.search(negation)
      const clause = cut < 0 ? sentence : sentence.slice(0, cut)
      for (const [name, pattern] of Object.entries(topics)) if (pattern.test(clause)) found.add(name)
    }
  }
  return [...found].sort()
}

const major = value => String(value).split('.')[0]

/** Compara requisitos com um único módulo. Dois módulos nunca somam evidências. */
export function applicable(applies, { module, operations: wanted }) {
  const tags = new Set(module?.tags ?? [])
  const missing = (applies.technologies ?? []).filter(name => !tags.has(name))
  const excluded = (applies.excludes ?? []).filter(name => tags.has(name))
  const matched = (applies.operations ?? []).filter(name => wanted.includes(name))
  const surface = !applies.anyOf?.length || applies.anyOf.some(name => tags.has(name))
  const pending = []
  if (applies.version) {
    const known = Object.entries(module?.versions ?? {}).filter(([name]) => applies.technologies.includes(name))
    if (!known.length) pending.push('version')
    else if (!known.some(([, version]) => major(version) === major(applies.version))) excluded.push('version')
  }
  return { eligible: !missing.length && !excluded.length && surface && matched.length > 0, missing, excluded, matched, pending }
}
