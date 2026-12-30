import { mark } from './i18n.mjs'
import { eligible, sameBinding } from './mcp-catalog.mjs'
import { httpTransport } from './profiles.mjs'

// Names are weak evidence. After discovery, only the checkout's read tools count.
const capabilities = {
  docs: [mark('Documentação'), /\b(docs?|documentation|documentacao|guides?|guias?|library id|bibliotecas?|api reference|knowledge base)\b/, /\b(context7|openai docs|openai developer docs)\b/, mark('Consulte contratos e versões locais.')],
  code: [mark('Busca de código'), /\b(code|codigo|symbols?|simbolos?|call graph|references|codebase|source files?|repositorios?)\b/, /\b(codegraph|sourcegraph)\b/, mark('Use a busca local autorizada.')],
  review: [mark('PRs e integração contínua'), /\b(pull requests?|merge requests?|pipeline[s]?|ci|checks?|commits?|workflow runs?|diffs?|builds?)\b/, /\b(github|gitlab|bitbucket|azure devops)\b/, mark('Revise o diff e os resultados fornecidos.')],
  issues: [mark('Demandas'), /\b(issues?|tickets?|backlog|work items?|tarefas?|demandas?)\b/, /\b(jira|linear|github|gitlab|azure boards)\b/, mark('Use a descrição recebida.')],
  errors: [mark('Observabilidade'), /\b(logs?|incidents?|incidentes?|traces?|exceptions?|erros?|errors?|stacktrace|observabilidade|observability|event details)\b/, /\b(sentry|grafana|datadog|new relic)\b/, mark('Use logs sanitizados e evidências fornecidas.')],
  metrics: [mark('Métricas de produto'), /\b(analytics|funnels?|conversion|conversao|cohorts?|pageviews?|metricas?|metrics?|run report)\b/, /\b(ga4|mixpanel|metabase|posthog)\b/, mark('Use relatórios agregados disponíveis.')],
  design: [mark('Design e componentes'), /\b(design|frames?|components?|componentes?|prototypes?|prototipos?|figma|penpot)\b/, /\b(figma|penpot)\b/, mark('Use exports e capturas aprovadas.')],
  tests: [mark('Testes e interface'), /\b(browser|tests?|testes?|screenshots?|accessibility|acessibilidade|simulators?|emulators?|snapshot|navegador)\b/, /\b(playwright|detox|xcodebuildmcp)\b/, mark('Consulte o runner e as evidências do projeto.')],
}

const roles = {
  researcher: ['issues', 'code', 'docs', 'errors', 'metrics'],
  'product-designer': ['design', 'tests', 'metrics'],
  planner: ['docs', 'code', 'issues', 'design'],
  developer: ['code', 'docs', 'review', 'issues', 'errors', 'tests'],
  'technical-writer': ['docs', 'code', 'review'],
  'qa-engineer': ['tests', 'errors', 'review', 'issues'],
  reviewer: ['review', 'code', 'errors', 'docs'],
}
const skills = {
  research: 'docs', 'doc-coauthoring': 'docs', 'systematic-debugging': 'errors',
  'developer-debugging': 'errors', 'code-review': 'review', 'legion-pull-request': 'review', 'legion-git-specialist': 'review',
  'figma-design-context': 'design', 'design-handoff': 'design', 'user-research': 'metrics',
  'webapp-testing': 'tests', 'detox-skill': 'tests', 'accessibility-review': 'tests',
}

function normalize(value) {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function candidates(profile, rows) {
  if (profile.id === 'orchestrator') return []
  return rows.filter(row => {
    if (row.status !== 'available' || row.host !== 'local' || (!httpTransport(row) && row.source !== 'policy') ||
        /asaas/i.test([row.name, row.id, row.pluginKey].join(' ')) || !eligible(row, profile)) return false
    if (httpTransport(row) && /^github$/i.test(row.name) && profile.github_toolsets) return false
    return !profile.mcp.includes(row.name) || profile.mcpBindings?.some(binding => sameBinding(binding, row))
  })
}

export function suggestions(profile, rows, listing) {
  if (profile.id === 'orchestrator') return []
  const wanted = new Set(Object.hasOwn(roles, profile.id) ? roles[profile.id] : [])
  for (const skill of profile.skills) {
    if (Object.hasOwn(skills, skill)) wanted.add(skills[skill])
    const role = skill.startsWith('legion-') && skill.slice(7)
    if (role && Object.hasOwn(roles, role)) for (const key of roles[role]) wanted.add(key)
  }
  if (!wanted.size) for (const key of Object.keys(capabilities)) wanted.add(key)
  const inventory = candidates(profile, rows).map(row => {
    const result = listing(row)
    const tools = result?.tools?.map(tool => ({ name: tool.name, text: normalize(tool.name + ' ' + (tool.description ?? '')) }))
    return { row, tools, pending: Boolean(result && !tools), label: normalize(row.name),
      alias: row.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ') }
  })
  return [...wanted].map(key => {
    const [title, pattern, aliases, fallback] = capabilities[key]
    const matches = []
    for (const { row, tools, pending, label, alias } of inventory) {
      if (pending) continue
      if (!tools) {
        if (pattern.test(label) || aliases.test(label) || aliases.test(alias)) matches.push({ row, names: [] })
        continue
      }
      const names = tools.filter(tool => pattern.test(tool.text)).map(tool => tool.name)
      if (names.length) matches.push({ row, names })
    }
    matches.sort((a, b) => Number(!a.names.length) - Number(!b.names.length))
    return { title, fallback, matches }
  })
}
