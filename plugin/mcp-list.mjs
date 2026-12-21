import { mark, t } from './i18n.mjs'

// Origem e estado de cada MCP, iguais na montagem e no editor da equipe.
const sources = { orca: mark('Cadastrado no Orca'), agent: mark('Configurado no agente do bot'), bot: mark('Próprio do bot') }
const accesses = {
  delivered: mark('chega ao bot'), 'sign-in': mark('falta entrar na conta'), failed: mark('não iniciou'),
  unconfirmed: mark('conexão não confirmada'), host: mark('depende da permissão do bot'), missing: mark('não chega ao bot'),
}

// O que existe no computador e, depois que o Orca responde, o que chega pelo bot.
export function mergeIntegrations(servers, bot = []) {
  const entries = new Map(servers.map(item => [item.name, item]))
  for (const item of bot) entries.set(item.name, { ...item, ...entries.get(item.name), access: item.access })
  return [...entries.values()]
}

export function integrationDetail(item, { lead = false, failed = false } = {}) {
  if (!item) return failed ? t('Não conferido') : t('Não encontrado no Orca')
  const access = lead && Object.hasOwn(accesses, item.access ?? '') ? t(accesses[item.access]) : ''
  return [t(sources[item.source] ?? sources.orca), access].filter(Boolean).join(' · ')
}

// Uma leitura por tela: a consulta demora porque o Orca testa os servidores.
export function botIntegrations(load, changed) {
  const state = { status: load ? 'idle' : 'none', items: [] }
  return {
    state,
    // Sem a resposta do bot, um MCP fora do catálogo do Orca ainda pode existir.
    pending: () => ['loading', 'failed'].includes(state.status),
    start() {
      if (state.status !== 'idle') return
      state.status = 'loading'
      Promise.resolve().then(load).then(items => {
        state.items = Array.isArray(items) ? items : []
        state.status = 'done'
      }, () => { state.status = 'failed' }).then(changed)
    },
    note() {
      return state.status === 'loading' ? t('Conferindo também os MCPs do bot. Pode levar 30 segundos.')
        : state.status === 'failed' ? t('Não foi possível conferir os MCPs do bot. A lista mostra só os do Orca.') : ''
    },
  }
}
