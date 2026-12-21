// Agentes do Orca. O Legion aceita qualquer agente que o Orca saiba iniciar:
// o bot e os workers rodam pelo próprio Orca, com a conta configurada nele.
// A lista abaixo só dá nomes e limites conhecidos; um id novo do Orca também
// passa, com o nome derivado do id e sem restrição de esforço.

const names = Object.freeze({
  claude: 'Claude',
  'claude-agent-teams': 'Claude Agent Teams',
  codex: 'Codex',
  antigravity: 'Antigravity',
  copilot: 'Copilot',
  cursor: 'Cursor',
  gemini: 'Gemini',
  grok: 'Grok',
  muse: 'Muse',
  omp: 'OMP',
  opencode: 'OpenCode',
  opencode2: 'OpenCode 2',
  pi: 'Pi',
  dsh: 'DeepSeek Harness',
  zcode: 'ZCode',
  amp: 'Amp',
  aider: 'Aider',
  goose: 'Goose',
  qwen: 'Qwen Code',
  kimi: 'Kimi',
  droid: 'Droid',
})

// Os três primeiros são os sugeridos quando o Orca ainda não respondeu.
export const AGENTS = Object.freeze(['claude', 'codex', 'antigravity'])
export const KNOWN_AGENTS = Object.freeze(Object.keys(names))

// Esforços aceitos pelo adaptador de cada agente. Sem entrada, o Orca decide.
const efforts = Object.freeze({
  codex: Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
  claude: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']),
  antigravity: Object.freeze(['none', 'low', 'medium', 'high', 'xhigh', 'max']),
})

const pattern = /^[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*$/
const unsafe = new Set(['__proto__', 'constructor', 'prototype'])

export function isAgentId(value) {
  return typeof value === 'string' && value.length <= 48 && pattern.test(value) && !unsafe.has(value)
}

export function agentLabel(agent) {
  if (typeof agent !== 'string' || !agent) return ''
  if (Object.hasOwn(names, agent)) return names[agent]
  return agent.split(/[-_.]/).map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(' ')
}

// Lista de esforços do agente, ou null quando o Legion não conhece limites.
export function agentEfforts(agent) {
  return Object.hasOwn(efforts, agent) ? efforts[agent] : null
}

// Os três adaptadores originais sempre recebem um modelo explícito. Os demais
// podem ficar sem modelo: o Orca inicia o agente com o modelo da config dele.
export function requiresModel(agent) {
  return AGENTS.includes(agent)
}

export function acceptsEffort(agent, effort) {
  const known = agentEfforts(agent)
  return !known || known.includes(effort)
}

// Opções de agente para um seletor: os instalados no Orca primeiro, depois os
// sugeridos e, por fim, o valor atual, para nunca sumir da lista.
export function agentOptions(installed = [], current = '') {
  const ids = []
  const add = id => { if (isAgentId(id) && !ids.includes(id)) ids.push(id) }
  for (const row of installed) add(typeof row === 'string' ? row : row?.id)
  if (!ids.length) AGENTS.forEach(add)
  add(current)
  return ids.map(id => [id, agentLabel(id)])
}
