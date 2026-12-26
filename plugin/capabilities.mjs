// O que a sessão de execução comprovou. Autorizar no perfil, cadastrar no Orca e estar disponível são
// três coisas diferentes; sem confirmação, o estado fica desconhecido e nada é desmarcado na equipe.
export function observedCapabilities(profile, integrations, at = Date.now()) {
  if (!Array.isArray(integrations?.authorized)) return null
  const bound = new Set((profile.mcpBindings ?? []).map(row => row.name))
  return { at, agent: profile.agente, host: 'local', mcp: profile.mcp.map(name => ({ name,
    state: !integrations.authorized.includes(name) ? 'missing' : bound.has(name) ? 'available' : 'unknown' })) }
}

/**
 * Liga o método de uma skill às provas que o Legion já sabe registrar: os testes do projeto e os critérios
 * numerados. Nunca cria comando. O que não tem prova disponível fica pendente, e isso não conta como sucesso.
 */
export function verificationNeeds(operations, { commands = [], criteria = 0 }) {
  return [...new Set(operations)].filter(name => ['test', 'contract', 'migration', 'accessibility'].includes(name)).sort().map(need =>
    need === 'test' && commands.length ? { need, state: 'available', by: 'project-checks' }
      : criteria ? { need, state: 'available', by: 'criteria' } : { need, state: 'pending' })
}
