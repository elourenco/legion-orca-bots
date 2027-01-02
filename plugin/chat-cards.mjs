// Cartões do Legion no chat: o servidor MCP do próprio Legion, cadastrado como ferramenta do bot da equipe.
// O Orca entrega a ferramenta às conversas novas do bot. Sem ela, o orquestrador responde só em texto.
import { launcherPath } from './launcher.mjs'
import { requireState } from './store.mjs'

const toolName = 'legion'
// O Orca testa os servidores antes de responder e espera até 30 s por eles.
const patience = { timeout: 45000 }
const botId = /^[a-f0-9-]{36}$/i

// O mesmo comando que a aba Ativação mostra para quem prefere cadastrar pelo terminal.
export const cardsCommand = id => 'node ' + JSON.stringify(launcherPath()) + ' --stdio --bot ' + id

export function chatCards(read) {
  // off: sem cadastro · on: cadastrado neste lançador e neste bot · stale: o nome existe, mas aponta para
  // outra instalação ou outro bot · failed: cadastrado, e o Orca não conseguiu iniciar o servidor.
  const find = async (id, signal) => {
    requireState(botId.test(id ?? ''), 'binding')
    const tools = await read(['bot', 'tools', '--bot', id], signal, patience)
    requireState(Array.isArray(tools?.own), 'unavailable')
    const row = tools.own.find(item => typeof item?.name === 'string' && item.name.toLowerCase() === toolName)
    if (!row) return { state: 'off' }
    const detail = typeof row.detail === 'string' ? row.detail : ''
    if (!detail.includes(launcherPath()) || !detail.includes(id)) return { state: 'stale', name: row.name }
    return { state: tools.problems?.[row.name] ? 'failed' : 'on', name: row.name }
  }
  const state = async (id, signal) => (await find(id, signal)).state
  return {
    state,
    // O nome legion é do Legion: um cadastro antigo ou quebrado é trocado pelo atual, nunca duplicado.
    // A remoção usa o nome como o Orca o guarda, que pode ter outra caixa.
    async connect(id, signal) {
      const before = await find(id, signal)
      if (before.state === 'on') return before.state
      if (before.name) await read(['bot', 'tools', 'rm', before.name, '--bot', id], signal, patience)
      await read(['bot', 'tools', 'add', cardsCommand(id), '--name', toolName, '--bot', id], signal, patience)
      return state(id, signal)
    },
  }
}
