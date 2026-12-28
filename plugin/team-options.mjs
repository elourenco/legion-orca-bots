// Opções da equipe que nasceram depois do formato original. Enquanto valem o padrão ficam fora do documento
// salvo: a equipe que não as usa segue idêntica ao que era e continua legível por uma versão anterior do plugin.
// Módulo sem dependências, usado pelo painel e pelo coordenador.
const oneOf = (...values) => value => values.includes(value)

export const optionalSettings = {
  // Quem dá nome à branch nova: o prefixo da equipe ou o que estiver configurado no Orca.
  branchNaming: { default: 'legion', valid: oneOf('legion', 'orca') },
  // Setup do projeto na worktree nova: pular, seguir a política do repositório no Orca ou rodar sempre.
  setup: { default: 'skip', valid: oneOf('skip', 'inherit', 'run') },
  // Com true, a etapa não inicia enquanto um MCP vinculado ao perfil estiver indisponível. O padrão segue sem ele.
  strictIntegrations: { default: false, valid: value => typeof value === 'boolean' },
  // Achados do diagnóstico que a pessoa leu e decidiu manter como estão.
  accepted: { default: [], valid: value => Array.isArray(value) && value.length <= 64 &&
    value.every(id => typeof id === 'string' && /^[\w.:-]{1,200}$/.test(id)) && new Set(value).size === value.length },
}

export const setting = (domain, key) => domain?.settings?.[key] ?? structuredClone(optionalSettings[key].default)

export function compactSettings(settings) {
  const next = { ...settings }
  for (const [key, rule] of Object.entries(optionalSettings)) {
    if (next[key] === undefined || JSON.stringify(next[key]) === JSON.stringify(rule.default)) delete next[key]
  }
  return next
}
