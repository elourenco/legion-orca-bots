import { t } from './i18n.mjs'
import { isCatalogName } from './profiles.mjs'

// O Orca testa os servidores antes de responder e espera até 30 s por eles.
const patience = { timeout: 45000 }
const same = name => item => typeof item?.name === 'string' && item.name.toLowerCase() === name.toLowerCase()

// Quem entrega MCPs ao bot é o Orca: os próprios do bot, os herdados do agente e,
// com a permissão ligada no bot, os do computador. O perfil só registra a escolha.
export async function botTools(bot, read, signal) {
  const tools = await read(['bot', 'tools', '--bot', bot.id], signal, patience)
  if (!Array.isArray(tools?.own) || !Array.isArray(tools.inherited)) throw new Error('unavailable')
  const host = tools.hostMcpServers === true ? (await read(['mcp', 'list'], signal))?.servers ?? [] : []
  return { ...tools, host }
}

export function mcpAccess(name, tools) {
  const entry = [...tools.own, ...tools.inherited].find(same(name))
  if (entry) {
    const problem = tools.problems?.[entry.name]?.kind
    if (!problem) return { code: 'delivered', status: 'available', message: t('O Orca entrega {name} ao bot. Confirme com uma leitura no chat.', { name }) }
    if (problem === 'sign-in') return { code: 'sign-in', status: 'unavailable', message: t('{name} chega ao bot, mas falta entrar na conta. Conecte pela página do bot no Orca.', { name }) }
    if (problem === 'failed') return { code: 'failed', status: 'error', message: t('O Orca não conseguiu iniciar {name} para o bot. Confira o cadastro do servidor.', { name }) }
    return { code: 'unconfirmed', status: 'unknown', message: t('O Orca não confirmou a conexão de {name}. Peça uma leitura no chat.', { name }) }
  }
  if (tools.host.some(same(name))) {
    return { code: 'host', status: 'unknown', message: t('O bot pode usar os MCPs deste computador. Confira se {name} está ligado para o agente e o espaço do bot e peça uma leitura no chat.', { name }) }
  }
  return { code: 'missing', status: 'unavailable', message: t('O Orca não entrega {name} a este bot. Na página do bot no Orca, permita os MCPs deste computador ou cadastre o servidor no bot.', { name }) }
}

// Tudo o que existe para escolher: MCPs do bot, do agente dele e do Orca. O servidor
// do próprio Legion fica de fora por não ser uma escolha do perfil.
export function mcpInventory(tools, servers = []) {
  const entries = new Map()
  const add = (name, source) => {
    if (isCatalogName(name) && name !== 'legion' && !entries.has(name)) entries.set(name, { name, source, access: mcpAccess(name, tools).code })
  }
  for (const name of servers) add(name, 'orca')
  for (const row of tools.inherited) add(row?.name, 'agent')
  for (const row of tools.own) add(row?.name, 'bot')
  return [...entries.values()]
}
