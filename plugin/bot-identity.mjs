// O pedido de criação do Legion termina com estas frases, e o Orca as grava na
// SOUL.md do bot. Elas dizem que o bot nasceu para coordenar uma equipe.
export const waitForRequest = 'Aguarde um pedido explícito para iniciar tarefas.'
export const introduceOnly = 'Na primeira conversa, apenas se apresente.'

export const createdForLegion = soul => typeof soul === 'string' && soul.includes(waitForRequest + ' ' + introduceOnly)

// Mesma regra de instalacao.py: o texto inicial do Orca não é conteúdo da pessoa.
const initial = name => `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.\n`

export function hasOwnIdentity(name, soul) {
  return Boolean(soul?.trim()) && soul !== initial(name) && !createdForLegion(soul)
}
