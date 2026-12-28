// Causa de uma tentativa que não passou, tirada do que o Legion já sabe quando ela termina. É o que decide o passo
// seguinte: trocar de modelo, parar de insistir, ou devolver para a pessoa. Módulo sem dependências.
//
//   unavailable  o Orca recusou iniciar o agente com este modelo ou esforço
//   throttled    o agente parou por cota, limite de uso ou sobrecarga do provedor (lido do texto da falha)
//   setup        a preparação da sessão falhou antes de qualquer modelo rodar
//   budget       o Legion parou a sessão no limite de consumo da etapa
//   timeout      o Legion parou a sessão no prazo da etapa
//   scope        a sessão escreveu fora do combinado
//   spec         o planejamento terminou sem a especificação
//   crashed      o Orca deu a sessão por encerrada com falha, sem resultado do agente
//   reported     o próprio agente declarou que não conseguiu
export const causes = ['unavailable', 'throttled', 'setup', 'budget', 'timeout', 'scope', 'spec', 'crashed', 'reported']

// Só frases que os agentes usam para cota e sobrecarga. É leitura de texto livre: um palpite, não uma prova.
const throttle = /\b(?:rate[ -]?limit(?:ed|s)?|usage limit|quota (?:exceeded|exhausted)|out of (?:credits|quota)|too many requests|overloaded|capacity (?:exceeded|constraints)|insufficient[_ ]quota|limite de uso|cota (?:esgotada|excedida)|sobrecarregad[oa])\b|\b(?:429|529)\b/i
export const throttled = text => typeof text === 'string' && throttle.test(text)

export function classify({ refused, prepared = true, budget, timedOut, cancelled, strayed, missingSpec, passed = true, reported, rejected, summary }) {
  if (cancelled && !timedOut) return null
  if (refused) return 'unavailable'
  if (!prepared) return 'setup'
  if (timedOut) return budget ? 'budget' : 'timeout'
  if (throttled(summary)) return 'throttled'
  if (strayed) return 'scope'
  if (missingSpec) return 'spec'
  if (!passed) return 'crashed'
  if (reported) return 'reported'
  // Um veto de quem verifica é resultado, não falha da tentativa.
  if (rejected) return null
  return null
}

// Falhas em que insistir com o mesmo agente e modelo não muda nada, mas outro modelo pode resolver.
export const modelCauses = new Set(['unavailable', 'throttled'])

const failedNow = (step, revision) => (step.attempts ?? []).filter(row => row.state === 'failed' && (row.revision ?? '') === (revision ?? ''))

// A próxima alternativa autorizada do perfil que ainda não foi tentada nesta revisão. null quando acabaram.
export function nextAlternative(step, revision, profile) {
  const last = failedNow(step, revision).at(-1)
  if (!last || !modelCauses.has(last.cause)) return null
  const tried = new Set(failedNow(step, revision).map(row => row.provider + '\0' + (row.model ?? '')))
  const index = (profile?.alternativas ?? []).findIndex(item => !tried.has(item.agente + '\0' + (item.modelo ?? '')))
  return index < 0 ? null : index
}

// Mesma etapa, mesma revisão, mesma causa e mesmo agente e modelo duas vezes seguidas: repetir de novo tende a
// gastar o mesmo e terminar igual. Quem insiste precisa ser uma pessoa, ou algo precisa mudar antes.
export function looping(step, revision) {
  const [previous, last] = failedNow(step, revision).slice(-2)
  if (!previous || !last?.cause || previous.cause !== last.cause) return null
  if (previous.provider !== last.provider || (previous.model ?? '') !== (last.model ?? '')) return null
  return { cause: last.cause, times: failedNow(step, revision).filter(row => row.cause === last.cause).length }
}

// Falhas por cota nos últimos minutos, em qualquer entrega: é o sinal para reduzir quantas sessões sobem juntas.
export function recentThrottles(jobs, now = Date.now(), window = 10 * 60 * 1000) {
  let count = 0
  for (const job of jobs) for (const node of job.nodes ?? []) for (const row of node.attempts ?? []) {
    if (row.cause === 'throttled' && (row.end ?? 0) >= now - window) count++
  }
  return count
}
