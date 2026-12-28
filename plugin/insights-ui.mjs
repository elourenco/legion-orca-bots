// Tela dos indicadores entre entregas. Só monta HTML a partir do que o coordenador calculou.
import { esc } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'
import { causeLabels } from './observability.mjs'

const number = value => value == null ? '—' : value.toLocaleString(localeTag())
const percent = value => value == null ? '—' : Math.round(value * 100) + '%'
function span(ms) {
  if (ms == null) return '—'
  const minutes = Math.round(ms / 60000)
  if (minutes < 60) return t('{n} min', { n: minutes })
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? t('{h} h {m} min', { h: hours, m: minutes % 60 }) : t('{d} d {h} h', { d: Math.floor(hours / 24), h: hours % 24 })
}
const tile = (label, value, note = '') => `<div class="lg-insight"><small>${esc(label)}</small><b>${esc(value)}</b>${note ? `<span>${esc(note)}</span>` : ''}</div>`
const table = (head, rows) => rows.length ? `<table class="lg-insight-table"><thead><tr>${head.map(cell => `<th>${esc(cell)}</th>`).join('')}</tr></thead><tbody>${
  rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''
const unknownCause = mark('sem causa registrada')

export function insightsView(data) {
  if (!data) return ''
  const { deliveries, tokens, sessions, approvals } = data
  if (!deliveries.total) return `<p class="hint">${esc(t('Nenhuma entrega criada nos últimos {n} dias.', { n: data.days }))}</p>`
  const causes = sessions.causes.map(row => t(causeLabels[row.key] ?? unknownCause) + ' ' + number(row.count)).join(' · ')
  return `<div class="lg-insights">
      ${tile(t('Entregas'), number(deliveries.total), [tn(deliveries.done, '{n} concluída', '{n} concluídas'), tn(deliveries.cancelled, '{n} cancelada', '{n} canceladas'),
        tn(deliveries.open, '{n} em andamento', '{n} em andamento')].join(' · '))}
      ${tile(t('Chegaram ao fim'), percent(deliveries.successRate), t('das que terminaram'))}
      ${tile(t('Tempo até concluir'), span(deliveries.leadTime), t('mediana'))}
      ${tile(t('Tokens que contam'), number(tokens.total), t('mediana por entrega {n}', { n: number(tokens.perDelivery) }))}
      ${tile(t('Entrada vinda do cache'), percent(tokens.cacheShare), t('medido em {p} das sessões', { p: percent(tokens.measuredShare) }))}
      ${tile(t('Sessões'), number(sessions.total), [tn(sessions.failed, '{n} falha', '{n} falhas'), tn(sessions.retries, '{n} repetição', '{n} repetições')].join(' · '))}
      ${tile(t('Voltas de correção'), number(sessions.rework), [sessions.fallbacks && tn(sessions.fallbacks, '{n} troca de modelo', '{n} trocas de modelo'),
        sessions.loops && tn(sessions.loops, '{n} falha repetida', '{n} falhas repetidas')].filter(Boolean).join(' · '))}
      ${tile(t('Sessões ao mesmo tempo'), number(sessions.peak), sessions.average == null ? '' : t('média {n}', { n: number(sessions.average) }))}
      ${tile(t('Espera por aprovação'), span(approvals.medianWait), [t('mediana'), approvals.pending && tn(approvals.pending, '{n} pendente', '{n} pendentes')].filter(Boolean).join(' · '))}
    </div>
    ${causes ? `<p class="hint">${esc(t('Falhas por causa: {causas}', { causas: causes }))}</p>` : ''}
    ${data.bottlenecks.length ? `<h4>${esc(t('Onde o tempo vai'))}</h4>${table([t('Etapa'), t('Sessões'), t('Trabalho'), t('Fila'), t('Falhas')],
      data.bottlenecks.map(row => [row.label, number(row.sessions), span(row.work), span(row.queue), number(row.failed)]))}` : ''}
    ${data.models.length ? `<h4>${esc(t('Modelos'))}</h4>${table([t('Agente e modelo'), t('Sessões'), t('Passaram'), t('Tokens por sessão'), t('Duração média')],
      data.models.map(row => [row.key, number(row.sessions), percent(row.passRate), number(row.averageTokens), span(row.averageDuration)]))}` : ''}
    ${data.routes.length ? `<h4>${esc(t('Rotas'))}</h4>${table([t('Rota'), t('Entregas'), t('Chegaram ao fim'), t('Tokens por entrega'), t('Tempo até concluir')],
      data.routes.map(row => [row.key, number(row.deliveries), percent(row.successRate), number(row.averageTokens), span(row.leadTime)]))}` : ''}
    ${data.profiles.length ? `<h4>${esc(t('Perfis'))}</h4>${table([t('Perfil'), t('Sessões'), t('Tokens'), t('Passaram')],
      data.profiles.map(row => [row.key, number(row.sessions), number(row.tokens), percent(row.passRate)]))}` : ''}
    ${data.mcp.length ? `<h4>${esc(t('MCPs entregues às sessões'))}</h4>${table([t('MCP'), t('Sessões'), t('Ausente na hora')],
      data.mcp.map(row => [row.key, number(row.sessions), number(row.missing)]))}
      <p class="hint">${esc(t('O Legion registra o que entregou a cada sessão. As chamadas feitas dentro do agente não aparecem aqui.'))}</p>` : ''}`
}
