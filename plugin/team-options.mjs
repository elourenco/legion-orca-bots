// Opções da equipe que nasceram depois do formato original. Enquanto valem o padrão ficam fora do documento
// salvo: a equipe que não as usa segue idêntica ao que era e continua legível por uma versão anterior do plugin.
// Módulo usado pelo painel e pelo coordenador: só depende de outros módulos puros.
import { validDependencies } from './projects.mjs'

const oneOf = (...values) => value => values.includes(value)
const tokens = value => Number.isSafeInteger(value) && value >= 0

export const optionalSettings = {
  dependenciesComplete: { default:false, valid:value => typeof value === 'boolean' },
  ciPolicy: { default: {known:false,requiredChecks:[]}, valid: policy => !!policy &&
    typeof policy.known === 'boolean' && Array.isArray(policy.requiredChecks) && policy.requiredChecks.length <= 100 &&
    policy.requiredChecks.every(name => typeof name === 'string' && name.trim() === name && name.length > 0 && name.length <= 180) },
  gitHistory: { default:'preserve', valid:oneOf('preserve','linear') },
  gitSignature: { default:false, valid:value => typeof value === 'boolean' },
  // Quem dá nome à branch nova: o prefixo da equipe ou o que estiver configurado no Orca.
  branchNaming: { default: 'legion', valid: oneOf('legion', 'orca') },
  // Setup do projeto na worktree nova: pular, seguir a política do repositório no Orca ou rodar sempre.
  setup: { default: 'skip', valid: oneOf('skip', 'inherit', 'run') },
  // Com true, a etapa não inicia enquanto um MCP vinculado ao perfil estiver indisponível. O padrão segue sem ele.
  strictIntegrations: { default: false, valid: value => typeof value === 'boolean' },
  // Limites de consumo além do da entrega. 0 é sem limite. O da etapa também para a sessão que o ultrapassa.
  tokenLimitStep: { default: 0, valid: tokens },
  // Por perfil, dentro de cada entrega: { idDoPerfil: tokens }.
  tokenLimitProfiles: { default: {}, valid: value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length <= 64 && Object.entries(value).every(([id, limit]) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && tokens(limit) && limit > 0) },
  // Soma de todas as entregas da equipe na janela móvel escolhida.
  tokenLimitPeriod: { default: 0, valid: tokens },
  tokenPeriod: { default: 'week', valid: oneOf('day', 'week', 'month') },
  // Percentual de qualquer limite a partir do qual a entrega avisa. 0 desliga o aviso.
  tokenAlert: { default: 80, valid: value => Number.isSafeInteger(value) && value >= 0 && value <= 99 },
  // Texto fixo do briefing: 'full' embute skills e arquivos autorizados, 'lean' entrega o resumo e o caminho.
  context: { default: 'full', valid: oneOf('full', 'lean') },
  // Ambiente dos testes do projeto: o do Orca inteiro ou sem as variáveis com nome de segredo, exceto as mantidas.
  checksEnv: { default: 'inherit', valid: oneOf('inherit', 'scrubbed') },
  checksScope: { default: 'impact', valid: oneOf('impact', 'full') },
  checksCriticality: { default: 'standard', valid: oneOf('standard', 'high') },
  completionPolicy: { default: 'merge', valid: oneOf('merge', 'base-ci', 'deploy', 'acceptance') },
  ticketSync: { default: 'controlled', valid: oneOf('controlled', 'automatic') },
  gitPreparation: { default: 'automatic', valid: oneOf('automatic', 'developer') },
  checksEnvKeep: { default: [], valid: value => Array.isArray(value) && value.length <= 64 && new Set(value).size === value.length &&
    value.every(name => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) },
  // Commit, push e PR num pedido só, ou cada um com o próprio pedido da pessoa.
  publicationSteps: { default: 'together', valid: oneOf('together', 'separate') },
  // Rotas até este nível (0 consulta, 1 simples…) partem da alternativa escolhida em lightModels. -1 desliga.
  lightLevel: { default: -1, valid: value => Number.isInteger(value) && value >= -1 && value <= 4 },
  // { perfil: { agente, modelo, esforco } }. Só vale se ainda for uma alternativa autorizada do perfil.
  lightModels: { default: {}, valid: value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length <= 32 &&
    Object.entries(value).every(([id, item]) => id.length <= 100 && item && typeof item === 'object' && !Array.isArray(item) &&
      ['agente', 'modelo', 'esforco'].every(key => typeof item[key] === 'string' && item[key].length <= 100) && Object.keys(item).length === 3) },
  // Falha por modelo indisponível ou cota: 'ask' espera a pessoa escolher a alternativa, 'auto' segue com a próxima autorizada.
  modelRetry: { default: 'ask', valid: value => ['ask', 'auto'].includes(value) },
  // Cota batendo no provedor reduz por alguns minutos quantas sessões da equipe sobem juntas.
  throttleBackoff: { default: true, valid: value => typeof value === 'boolean' },
  // Quem precisa estar pronto antes de quem, entre os projetos da equipe: { projeto: [dependências] }, sem ciclos.
  projectDependencies: { default: {}, valid: validDependencies },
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
