import { updateAnswerChoice, readAnswers } from './review-actions-view.mjs'
import { mountPublication } from './publication-ui.mjs'
import { branchPlanView, branchPreparationView, readBranchPreparation, updateBranchMode } from './branches-ui.mjs'
import { evidenceView } from './evidence.mjs'
import { activityView, captureFeed } from './activity.mjs'
import { decisionDetails, roleName, stepRole, stepTitle, monitor, clock, readingsView, tokenDetail, verbs, verdicts, working } from './monitor.mjs'
import { patchView, esc, icon, request, errorMessage, stamp, duration, time } from './ui.mjs'
import { labels, metrics, performanceOf, reportFor } from './observability.mjs'
import { renderGraph } from './route-editor.mjs'
import { downloadFile } from './settings.mjs'
import { initials } from './team-cards.mjs'
import { list, localeTag, mark, t, tn } from './i18n.mjs'
import { agentLabel } from './agents.mjs'
import { criteriaOf, fileCriteria, openQuestions } from './requirements.mjs'
import { followHeadline, followState } from './follow.mjs'
import { fixForm, shieldRow } from './proof-view.mjs'
import { answered, answerText } from './answer.mjs'
import { flowArt } from './flow-art.mjs'
import { arrive } from './answer-view.mjs'
import { prose } from './prose.mjs'
import { criterionView } from './criterion-view.mjs'

const action = (id, label, kind = '', more = '') =>
  `<button type="button" class="${kind}" data-act="${id}" ${more}>${label}</button>`
const option = (key, label) => `<option value="${esc(key)}">${esc(label)}</option>`
const check = (key, label, value = 'yes', { checked = false, required = false } = {}) => `<label class="lg-toggle">
  <input type="checkbox" name="${key}" value="${esc(value)}"${checked ? ' checked' : ''}${required ? ' required' : ''}>${esc(label)}</label>`
function reviewConfirmation(reviews) {
  if (!reviews?.count) return ''
  const resolved = reviews.count - reviews.open
  const summary = tn(resolved, 'Ao aprovar, você confirma a resolução de {n} comentário no chat.',
    'Ao aprovar, você confirma a resolução de {n} comentários no chat.')
  const label = tn(reviews.open, 'Aprovar sem resolver {n} comentário aberto', 'Aprovar sem resolver {n} comentários abertos')
  return (resolved ? `<p class="hint">${esc(summary)}</p>` : '') +
    (reviews.open ? check('waive', label, 'on', { required: true }) : '')
}

const status = state =>
  `<span class="lg-status" data-status="${esc(state)}"><i></i>${esc(stateLabel(state))}</span>`
const stateLabel = state => labels[state] ? t(labels[state]) : state
const back = label => action('back', '← ' + esc(label), 'link')
const fmt = val => (val == null ? t('Indisponível') : duration(val))
// Pareceres da revisão final que a pessoa pode contestar ou dispensar.
const blindTypes = new Set(['qa', 'review', 'design-review'])
const controlNames = {
  approve: mark('Aprovar'),
  adjust: mark('Solicitar ajustes'),
  pause: mark('Pausar novos despachos'),
  resume: mark('Retomar'),
  cancel: mark('Cancelar entrega'),
  stop: mark('Cancelar etapa'),
  retry: mark('Repetir etapa'),
  reassign: mark('Reatribuir'),
  contest: mark('Contestar parecer'),
  waive: mark('Dispensar achado'),
  orient: mark('Orientar especialista'),
  wake: mark('Avisar o Legion'),
}
const tabs = { monitor: mark('Painel'), summary: mark('Resumo'), graph: mark('Radar'), activity: mark('Atividade'), evidence: mark('Evidências') }
const intakeLabels = new Map([['consulta', mark('Consulta')], ['planejamento', mark('Planejamento')], ['entrega', mark('Entrega')]])
const noticeStatus = new Map([
  ['unknown', mark('Não foi possível confirmar o aviso. Confira a conversa e use “Avisar o Legion” para consultar o recibo sem repetir a ação.')],
  ['accepted', mark('O Orca aceitou o aviso. Aguarde a resposta do Legion.')],
  ['question', mark('O aviso está na fila: há uma pergunta aberta na conversa. Responda a ela para o Legion continuar. Se pular ou cancelar, use Retomar na fila do chat.')],
  ['timed_out', mark('O Orca ainda aguarda o resultado do aviso. Confira a conversa para acompanhar.')],
  ['reconciled', mark('O aviso está na conversa. Aguarde a resposta do Legion.')],
  ['answered', mark('O Legion respondeu na conversa.')],
  ['fenced', mark('A sessão do aviso mudou. Confira o Home do responsável.')],
  ['refused', mark('O Orca recusou o aviso. Confira a conversa.')],
  ['failed', mark('O aviso terminou com falha. Confira a conversa.')],
])
const warningNotice = new Set(['fenced', 'refused', 'failed', 'unproven', 'unknown', 'question'])

// Pedidos de exemplo do primeiro uso. A consulta só lê o projeto.
export const examples = {
  consulta: { stage: 'consulta', title: mark('Resuma o README e a estrutura do projeto') },
  plano: { stage: 'plano', title: mark('Proponha testes automatizados para o fluxo mais usado') },
  entrega: { stage: 'entrega', title: mark('Corrija erros de digitação na documentação de instalação') },
}
// O exemplo entra no formulário no idioma de quem vai enviar o pedido.
const example = key => examples[key] ? { ...examples[key], title: t(examples[key].title) } : {}
const stageCopy = [
  ['consulta', mark('Consulta'), mark('Responde em leitura')],
  ['plano', mark('Plano'), mark('Para antes de alterar')],
  ['entrega', mark('Entrega'), mark('Implementa após sua aprovação')],
]
const stageNote = {
  consulta: mark('O Legion responde em leitura. Nada é alterado nos projetos.'),
  plano: mark('O Legion para no plano. Nada é alterado nos projetos.'),
  entrega: mark('O Legion planeja primeiro. A implementação espera a sua aprovação no Fluxo.'),
}
const specialists = d => d.profiles.filter(p => p.enabled && p.id !== 'orchestrator')
// Siglas de duas letras para os papéis padrão; perfis próprios usam as iniciais do nome.
const roleMarks = { orchestrator: 'OR', planner: 'PL', 'product-designer': 'PD', researcher: 'RS', developer: 'DV',
  'qa-engineer': 'QA', reviewer: 'RV', 'technical-writer': 'TW' }
const roleMark = (id, name) => {
  if (roleMarks[id]) return roleMarks[id]
  const letters = initials(name)
  return letters.length > 1 ? letters : String(name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || '?'
}
const chip = (name, value, label, checked) => `<label class="lg-chip">
  <input type="checkbox" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`

// Um passo só: o pedido, até onde ir e para quais projetos. O restante fica em "Mais opções".
export function createView(d, draft = {}) {
  const stage = draft.stage || 'plano'
  const repos = d.repos.length === 1
    ? `<p class="hint lg-compose-repo">${t('Projeto <b>{name}</b>', { name: esc(d.repos[0]) })}</p><input type="hidden" name="repo" value="${esc(d.repos[0])}">`
    : `<fieldset class="lg-chips"><legend>${esc(t('Projetos'))}</legend>${d.repos.map((r, i) => chip('repo', r, r, draft.repos?.some(name => d.repos.includes(name)) ? draft.repos.includes(r) : !i)).join('')}</fieldset>`
  const experts = specialists(d)
  return `${back(t('Entregas'))}<h1>${esc(t('Nova entrega'))}</h1>
  <p class="hint">${esc(d.name)} · ${esc(t('Nada começa até você enviar.'))}</p>
  <form class="lg-form lg-compose" id="lg-create">
    <label>${esc(t('O que precisa?'))}<textarea name="title" required maxlength="64000" rows="2"
      placeholder="${esc(t('Descreva a demanda como falaria com a equipe'))}">${esc(draft.body ?? draft.title ?? '')}</textarea></label>
    ${draft.source ? `<p class="hint">${esc(draft.source)}${draft.description ? ' · ' + esc(draft.description.replaceAll('`', '')) : ''}</p>` : ''}
    <fieldset class="lg-stages"><legend>${esc(t('Até onde o Legion vai?'))}</legend>
      ${stageCopy.map(([value, label, help]) => `<label class="lg-stage">
        <input type="radio" name="stage" value="${value}"${value === stage ? ' checked' : ''}>
        <b>${esc(t(label))}</b><small>${esc(t(help))}</small></label>`).join('')}
    </fieldset>
    ${repos}
    ${experts.length ? `<fieldset class="lg-chips"><legend>${esc(t('Pedir parecer também de'))}</legend>
      ${experts.map(p => chip('expert', p.id, p.nome, false)).join('')}</fieldset>` : ''}
    <details><summary>${esc(t('Mais opções'))}</summary>
      ${
        check('local', t('Ajuste local e reversível')) +
        check('integration', t('Integração ou migração')) +
        check('critical', t('Risco crítico')) +
        check('gap', t('Investigar antes de classificar')) +
        check('ux', t('Incluir proposta de UX')) +
        check('designReview', t('Exigir parecer visual')) +
        check('docs', t('Incluir documentação')) +
        check('tests', t('QA automatiza os testes que faltam'))
      }
      <label>${esc(t('Rota'))}<select name="routeId">${option('', t('Automática por risco'))}${d.routes
        .filter(r => r.version > 0)
        .map(r => option(r.id, r.name + ' · v' + r.version))
        .join('')}</select></label>
      <label>${esc(t('Descrição'))}<textarea name="description" rows="3" maxlength="4000">${esc(draft.description || '')}</textarea></label>
      <label>${esc(t('Critérios de aceite'))}<textarea name="criteria" rows="2" maxlength="4000"></textarea></label>
      <label>${esc(t('Origem'))}<input name="source" placeholder="${esc(t('Issue, PR ou referência'))}" maxlength="4000" value="${esc(draft.source || '')}"></label>
      <label>${esc(t('Branch ou revisão de referência'))}<input name="base" maxlength="250"></label>
      <label>${esc(t('Limites da demanda'))}<textarea name="constraints" maxlength="4000"></textarea></label>
      <label>${esc(t('Referências para a equipe'))}<textarea name="evidence" maxlength="4000"></textarea></label>
      <label>${esc(t('Rótulo de benchmark'))}<input name="experiment" maxlength="80" pattern="[\w .:\-]*" placeholder="${esc(t('Opcional. Agrupa entregas para comparar braços'))}"></label>
    </details>
  </form><div id="lg-preview" aria-live="polite">${previewHint(t('Descreva o pedido para ver a rota e quem vai trabalhar nele.'))}</div>`
}

export const previewHint = text => `<p class="hint lg-preview-hint">${esc(text)}</p>`

export function readDemand(data) {
  const { repo, expert, ...values } = Object.fromEntries(data)
  const body = values.title ?? ''
  return { ...values, title: body.trim().slice(0, 160), body, repos: data.getAll('repo'), specialists: data.getAll('expert') }
}

// Uma coluna por onda da rota: etapas da mesma coluna podem rodar em paralelo.
function miniWaves(plan, d) {
  const visible = n => n && !['start', 'finish'].includes(n.type)
  const waves = plan.waves.map(group => group.map(id => plan.nodes.find(n => n.id === id)).filter(visible)).filter(g => g.length)
  const name = id => d.profiles.find(p => p.id === id)?.nome || id
  return `<div class="lg-mini-waves" role="img" aria-label="${esc(sequence(waves.map(g => list(g.map(n => n.label)))))}">
    ${waves.map((group, i) => (i ? '<i></i>' : '') + `<span>${group.map(n => n.profileId
      ? `<b title="${esc(n.label)}">${esc(roleMark(n.profileId, name(n.profileId)))}</b>`
      : `<b title="${esc(n.label)}" data-person>${icon('user')}</b>`).join('')}</span>`).join('')}
  </div>`
}

export function previewView(plan, d) {
  const labels = { host: t('computador'), team: t('equipe'), level: t('nível'), route: t('rota') }
  const factors = (plan.limitFactors ?? []).map(key => labels[key]).filter(Boolean).join(', ')
  const agents = [...new Set(plan.nodes.map(n => n.profileId).filter(p => p && p !== 'orchestrator'))]
  const names = agents.map(id => d.profiles.find(p => p.id === id)?.nome || id)
  const stage = plan.request.stage
  return `<section class="lg-box lg-compose-preview">
    <div class="lg-heading"><h2>${esc(plan.route)}</h2><small>${esc(t('Risco {level}', { level: plan.level }))} · v${plan.routeVersion}</small></div>
    ${miniWaves(plan, d)}
    <p class="hint">${names.length ? esc(names.join(', ')) : esc(t('Só o orquestrador'))} · ${esc(t('até {n} ao mesmo tempo', { n: plan.limit }))}${factors ? ' · ' + esc(t('limite por {factors}', { factors })) : ''}</p>
    ${plan.reclassify ? `<p class="warning">${esc(t('Resolva a lacuna antes de planejar a entrega.'))}</p>` : ''}
    ${(plan.warnings ?? []).map(text => `<p class="warning">${esc(text)}</p>`).join('')}
    ${plan.conflicts.length ? `<p class="hint">${esc(t('Recursos compartilhados exigem execução sequencial.'))}</p>` : ''}
    ${
      d.botId
        ? `<p class="hint">${stageNote[stage] ? esc(t(stageNote[stage])) : ''}</p>
      <div class="lg-actions">${action('start', esc(t('Enviar ao chat do bot')), 'lg-accent')}
      ${action('enqueue', esc(t('Só salvar na fila')), 'link')}</div>`
        : `<p class="warning">${esc(t('Escolha o orquestrador da equipe para iniciar uma entrega. Use o aviso “Falta 1 passo”.'))}</p>`
    }</section>`
}

// A abertura da aba é transitória. Só uma mensagem observada inicia o acompanhamento.
export function readyView(d, { opening = false, update, seen, failure, compact = false } = {}) {
  const name = d.botName || t('orquestrador')
  let kind = opening ? 'opening' : 'idle'
  let title = t('O que vamos fazer?')
  let body = esc(t('Converse com {name} para iniciar uma entrega.', { name }))
  let controls = opening
    ? `<button type="button" class="lg-accent" disabled aria-busy="true">${icon('refresh')}${esc(t('Abrindo…'))}</button>`
    : action('ask', icon('message') + esc(t('Abrir chat')), 'lg-accent')
  if (seen) {
    const quote = seen.text?.length > 160 ? seen.text.slice(0, 159).trimEnd() + '…' : seen.text
    const data = `data-value="${esc(seen.chatId)}"`
    const visit = action('radar-chat', icon('message') + esc(t('Ver conversa')), 'lg-accent', data)
    kind = seen.state === 'unconfirmed' ? 'unknown' : seen.state
    if (kind === 'reading') title = t('{name} está lendo seu pedido', { name })
    else if (kind === 'answered') title = t('{name} respondeu sem abrir uma entrega', { name })
    else title = t('Registro da entrega a confirmar')
    body = quote ? `<q>${esc(quote)}</q>` : esc(t('Pedido enviado'))
    controls = kind === 'answered' && seen.originHome && !seen.shortened
      ? action('radar-create', icon('plus') + esc(t('Criar entrega')), 'lg-accent', data)
        + action('radar-chat', esc(t('Ver conversa')), 'link', data)
      : visit
    if (kind !== 'reading') controls += action('radar-dismiss', esc(t('Dispensar')), 'link', data)
  } else if (failure) {
    kind = failure === 'uncertain' ? 'unknown' : 'blocked'
    title = failure === 'uncertain' ? t('Abertura do chat a confirmar') : t('Não foi possível abrir o chat')
    body = esc(t('Confira a conversa no Orca antes de tentar novamente.'))
    controls = action('ask', icon('refresh') + esc(t('Tentar novamente')), 'lg-accent')
      + action('ask-cancel', esc(t('Dispensar')), 'link')
  }
  const small = compact && !seen && !failure
  return `<section class="lg-ready flow-feature${small ? ' lg-ready-compact' : ''}" data-kind="${esc(kind)}" data-key="team-ready" aria-labelledby="lg-ready-title">
    <div class="lg-ready-ask">
      <div aria-live="polite"><h2 id="lg-ready-title">${esc(title)}</h2>${small ? '' : `<p class="hint">${body}</p>`}</div>
      <div class="flow-controls">${controls}</div>
    </div>
    ${small ? '' : `<div class="flow-art">${flowArt(kind)}</div>`}
    ${update ? `<p class="lg-guide-note">${icon('alert')}<span>${esc(t('Há conversas vazias abertas. Para o Legion fechá-las, atualize o Orca para a versão {needed} ou mais nova. Você usa a {current}.', update))}</span></p>` : ''}
  </section>`
}

// Agora agrupa o que está aberto pelo que pede de você; o Histórico filtra o que já terminou.
export const periods = { day: [mark('Hoje'), 0], week: [mark('7 dias'), 7], month: [mark('30 dias'), 30], all: [mark('Tudo'), null] }
export const results = { all: mark('Todas'), done: mark('Concluídas'), cancelled: mark('Canceladas') }
export function periodStart(period, now = Date.now()) {
  const days = periods[period]?.[1]
  if (days == null) return null
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start.getTime() - days * 86400000
}
const groups = [
  ['attention', mark('Precisa de você'), row => row.decisions.length || row.blocked || ['decision', 'blocked', 'unknown'].includes(row.state)],
  ['running', mark('Em andamento'), row => ['running', 'paused', 'cancelling', 'starting'].includes(row.state)],
  ['queued', mark('Na fila'), () => true],
]
const matches = (row, query) => {
  const text = query.trim().toLocaleLowerCase().replace(/^#/, '')
  return !text || row.title.toLocaleLowerCase().includes(text) || (row.item != null && String(row.item) === text)
}

// "a, depois b, depois c": ondas da rota em sequência.
const sequence = parts => parts.reduce((text, part, index) => index ? t('{before}, depois {after}', { before: text, after: part }) : part, '')
const isRunning = step => ['running', 'starting', 'stopping'].includes(step.state)
const isBlocked = step => ['blocked', 'failed', 'unknown'].includes(step.state)

// Anel com a fração concluída. O ponto gira só enquanto a entrega anda.
const ringView = (share, live) => `<svg class="dl-ring" data-share="${Math.round(share * 100)}" data-live="${live}" viewBox="0 0 36 36" aria-hidden="true">
  <circle class="dl-track" cx="18" cy="18" r="15"/><circle class="dl-share" cx="18" cy="18" r="15" pathLength="1" style="stroke-dasharray:${Math.round(share * 1000) / 1000} 1${share ? '' : ';stroke:none'}"/>
  <circle class="dl-dot" cx="18" cy="3" r="2.7"/></svg>`

// A frase do cartão: o que a entrega faz agora ou o que ela espera.
function phraseOf(row, { profiles, full }) {
  const who = step => step.profileId ? roleName(step.profileId, profiles.find(p => p.id === step.profileId)?.nome || step.profileId) : stepTitle(step.label)
  const roles = steps => list([...new Set(steps.map(who))])
  const running = row.steps.filter(isRunning), blocked = row.steps.filter(isBlocked)
  const waiting = full ? row.steps.filter(step => step.state === 'ready') : []
  if (row.questions) return tn(row.questions, 'Falta uma resposta sua', 'Faltam {n} respostas suas')
  if (row.decisions.length) return row.decisions[0]
  if (row.follow && row.state === 'running') return t(followHeadline[row.follow])
  if (row.state === 'cancelling') return t('Parada solicitada')
  if (row.state === 'unknown' && !blocked.length) return t('O Orca ainda não confirmou a operação. Confira a conversa antes de repetir.')
  if (blocked[0]?.type === 'freeze-revision' && !blocked[0].profileId) return t('Os testes do projeto não passaram')
  if (['blocked', 'unknown'].includes(row.state) || blocked.length) return blocked[0] ? who(blocked[0]) + ': ' + stateLabel(blocked[0].state) : stateLabel(row.state)
  if (row.state === 'paused') return t('Pausada') + ' · ' + t('nenhum despacho novo')
  if (running.length) {
    const verb = t(verbs[running[0].profileId] ?? working)
    // O mesmo especialista em vários projetos: "Desenvolvedor implementando em 2 projetos".
    const same = running.every(step => step.profileId === running[0].profileId)
    const doing = running.length === 1 ? verb
      : same ? t('{doing} em {count}', { doing: verb, count: tn(running.length, '{n} projeto', '{n} projetos') }) : t('em paralelo')
    return roles(running) + ' ' + doing + (waiting.length ? ' · ' + roles(waiting) + ' ' + t('aguarda sessão') : '')
  }
  if (waiting.length || (row.state === 'queued' && full)) return t('Aguarda sessão livre')
  if (row.state === 'queued') return t('Aguarda o início pelo Legion')
  // A consulta é respondida no próprio chat, sem despacho de especialista.
  if (row.state === 'running' && row.stage === 'consulta') return t('Lendo o projeto para responder')
  return stateLabel(row.state)
}

const donePhrase = row => row.stage === 'consulta' ? t('Respondida no chat') : row.stage === 'plano' ? t('Plano pronto') : t('Entrega concluída')

const proofLabel = states => t('{done} de {total} critérios comprovados', { done: states.filter(state => state === 'ok').length, total: states.length })

// No máximo três etiquetas: o tipo, o projeto e o que mais importa naquele grupo.
function tagsOf(row, group) {
  const repos = row.repos ?? []
  const last = group === 'done' ? row.prs ? `<span class="tl-tag ds-tag-ok">${esc(row.merged >= row.prs ? tn(row.prs, 'PR integrado', '{n} PRs integrados') : tn(row.prs, 'PR aberto', '{n} PRs abertos'))}</span>` : ''
    : group === 'attention' ? row.state === 'blocked' || (row.state !== 'unknown' && row.blocked) ? `<span class="tl-tag ds-tag-you">${esc(t('Bloqueio'))}</span>` : ''
    : row.worker ? `<span class="tl-tag" data-agent="${esc(row.worker.provider || '')}" title="${esc(agentLabel(row.worker.provider || ''))}">${esc(row.worker.model)}</span>` : ''
  return `<span class="tl-tags">${row.stage ? `<span class="tl-tag" data-stage="${esc(row.stage)}">${esc(stageName(row.stage))}</span>` : ''}
    ${repos.length ? `<span class="tl-tag" title="${esc(repos.join(', '))}">${esc(repos.length > 1 ? tn(repos.length, '{n} projeto', '{n} projetos') : repos[0])}</span>` : ''}${last}
    ${row.proof?.length ? `<span class="sp-mini" title="${esc(proofLabel(row.proof))}"><span class="sv-visually-hidden">${esc(proofLabel(row.proof))}</span>${shieldRow(row.proof)}</span>` : ''}</span>`
}

// O primeiro cartão usa a ilustração completa. O restante da fila mantém os anéis compactos.
function featuredCard(row, group, { profiles, full }, done, count) {
  const failed = row.steps.some(s => s.state === 'failed')
  const state = group === 'attention' && row.state === 'running'
    ? row.blocked || failed ? 'blocked' : 'decision' : row.state
  const kind = row.follow && ['running', 'decision'].includes(state) ? 'pr' : state
  const label = state === 'queued' ? t('Na fila') : failed && state === 'blocked' ? t('Falhou') : stateLabel(state)
  const marks = [...new Set(row.steps.filter(isRunning).map(s => s.profileId).filter(Boolean))]
    .map(id => roleMark(id, profiles.find(p => p.id === id)?.nome || id))
  const headline = group === 'done' ? donePhrase(row) : state === 'paused'
    ? t('Os especialistas ativos podem terminar. Nenhum novo despacho será liberado.') : phraseOf(row, { profiles, full })
  const more = group === 'done' ? t('Ver resumo') : row.follow ? t('Ver PR')
    : group === 'attention' || ['paused', 'cancelling'].includes(state) ? t('Ver detalhes') : t('Ver entrega')
  const elapsed = row.since ? `<time data-dl-since="${row.since}">${clock(Date.now() - row.since)}</time>`
    : row.elapsed != null && group !== 'queued' ? `<time>${clock(row.elapsed)}</time>` : ''
  const progress = count ? `<span class="flow-progress">
    <span class="flow-track" aria-hidden="true" style="--steps:${count <= 16 ? count : 1};--complete:${Math.min(100, 100 * done / count)}%"></span>
    ${esc(count === 1 ? done + ' / ' + tn(count, '{n} etapa', '{n} etapas') : t('{done} de {total} etapas', { done, total: count }))}</span>` : ''
  const open = `<button type="button" class="lg-card flow-feature flow-delivery" data-key="row-${esc(row.id)}" data-act="open" data-value="${esc(row.id)}" data-group="${group}" data-kind="${esc(kind)}" data-status="${esc(state)}">
    <span class="flow-copy">
      <span class="flow-meta"><span class="flow-badge">${icon(deliveryIcons[state] ?? 'clock')}<span class="flow-last">${esc(t('Último estado'))} · </span>${esc(label)}</span>
        ${row.item != null ? `<span>#${esc(row.item)}</span>` : ''}${elapsed}</span>
      <b>${esc(row.title)}</b><span class="dl-now">${esc(headline)}</span>
      ${tagsOf(row, group)}
      <span class="lg-accent flow-cta">${icon('arrow')}${esc(more)}</span>
    </span>
    <span class="flow-art">${flowArt(kind, marks)}</span>${progress}
  </button>`
  const chat = row.hasChat ? action('row-chat', icon('message') + esc(t('Ver conversa')), 'link', `data-value="${esc(row.id)}"`) : ''
  return `<div class="flow-focus" data-key="focus-${esc(row.id)}">${open}${chat}</div>`
}

// Um cartão, um toque: abre a entrega. O tipo do grupo decide o ícone e o que fica à direita.
function deliveryCard(row, group, { profiles = [], full = false, featured = false } = {}) {
  const done = row.progress?.completed ?? row.steps.filter(s => s.state === 'done').length
  const count = row.progress?.applicable ?? row.steps.length
  if (featured) return featuredCard(row, group, { profiles, full }, done, count)
  const running = row.steps.filter(isRunning).length
  const live = group === 'running' && row.state === 'running'
  const share = count ? Math.min(1, (done + running * .4) / count) : 0
  const mark = group === 'attention' ? `<span class="dl-icon">${icon(row.decisions.length ? 'user' : 'alert')}</span>`
    : group === 'done' ? `<span class="dl-icon">${icon('check')}</span>` : ringView(share, live)
  const side = group === 'attention' ? icon('next')
    : row.since ? `<time data-dl-since="${row.since}">${clock(Date.now() - row.since)}</time>` : row.elapsed != null && group !== 'queued' ? `<time>${clock(row.elapsed)}</time>` : ''
  return `<button type="button" class="lg-card dl-card" data-key="row-${esc(row.id)}" data-act="open" data-value="${esc(row.id)}" data-group="${group}" data-live="${live}">
    ${mark}<span class="dl-text"><b>${esc(row.title)}</b><span class="dl-now">${esc(group === 'done' ? donePhrase(row) : phraseOf(row, { profiles, full }))}</span></span>
    <span class="dl-side">${side}</span>${tagsOf(row, group)}
    ${count && group !== 'done' ? `<span class="sv-visually-hidden">${esc(t('{done} de {total} etapas', { done, total: count }))}</span>` : ''}</button>`
}

// Anima a troca da lista: cartões deslizam do lugar antigo (FLIP), novos entram, os que saem
// somem no lugar onde estavam e o anel que avançou pulsa. Sem movimento, só troca.
export function animateList(root, apply) {
  const still = typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches
  const cards = () => [...root.querySelectorAll('.lg-card[data-key]')]
  if (still || !root.querySelector('.lg-card')) return apply()
  const before = new Map(cards().map(el => [el.dataset.key, { el, rect: el.getBoundingClientRect() }]))
  const shares = new Map([...root.querySelectorAll('.lg-card .dl-ring')].map(ring => [ring.closest('.lg-card').dataset.key, ring.dataset.share]))
  apply()
  const ease = 'cubic-bezier(.2,.8,.2,1)'
  const after = new Set()
  for (const el of cards()) {
    after.add(el.dataset.key)
    const old = before.get(el.dataset.key)
    if (!old) {
      el.animate([{ opacity: 0, transform: 'translateY(-8px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: ease })
      el.classList.add('lg-card-new')
      setTimeout(() => el.classList.remove('lg-card-new'), 1600)
      continue
    }
    const now = el.getBoundingClientRect()
    const dx = old.rect.left - now.left, dy = old.rect.top - now.top
    if (Math.abs(dy) > 1 || Math.abs(dx) > 1)
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 480, easing: ease })
  }
  for (const ring of root.querySelectorAll('.lg-card .dl-ring')) {
    const previous = shares.get(ring.closest('.lg-card').dataset.key)
    if (previous && previous !== ring.dataset.share)
      ring.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
  }
  for (const [key, { el, rect }] of before) {
    if (after.has(key) || el.isConnected) continue
    const ghost = el.cloneNode(true)
    ghost.classList.add('lg-card-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    Object.assign(ghost.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px', margin: 0, zIndex: 3, pointerEvents: 'none' })
    document.body.append(ghost)
    ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(24px)' }], { duration: 380, easing: 'ease-in' })
      .finished.then(() => ghost.remove(), () => ghost.remove())
  }
}

// Uma vaga por sessão do computador: etapas desta equipe, de outras equipes e vagas livres.
function sessionsView(data, profiles, full) {
  const { sessions } = data
  if (!sessions?.limit) return ''
  const ours = data.items.flatMap(row => row.steps.filter(step => ['running', 'starting'].includes(step.state))
    .map(step => ({ key: row.id + '-' + step.id, mark: step.profileId ? roleMark(step.profileId, profiles.find(p => p.id === step.profileId)?.nome || step.profileId) : 'OR',
      text: (row.item != null ? '#' + row.item + ' ' : '') + row.title })))
  const others = Math.max(0, sessions.used - sessions.team)
  const slots = []
  for (const s of ours.slice(0, sessions.limit)) slots.push(`<div class="lg-slot" data-key="slot-${esc(s.key)}" data-busy="true">
    <b>${esc(s.mark)}</b><span>${esc(s.text)}</span></div>`)
  // Sessões desta equipe ainda sem etapa rodando na lista (iniciando ou encerrando).
  for (let i = 0; i < sessions.team - ours.length && slots.length < sessions.limit; i++)
    slots.push(`<div class="lg-slot" data-key="slot-team-${i}" data-busy="true"><span>${esc(t('Esta equipe'))}</span></div>`)
  for (let i = 0; i < others && slots.length < sessions.limit; i++) slots.push(`<div class="lg-slot" data-key="slot-other-${i}" data-busy="other"><span>${esc(t('Outra equipe'))}</span></div>`)
  for (let i = 0; slots.length < sessions.limit; i++) slots.push(`<div class="lg-slot" data-key="slot-free-${i}"><span>${esc(t('Livre'))}</span></div>`)
  const used = Math.min(sessions.limit, Math.max(sessions.used, ours.length))
  const note = full ? ' · ' + (sessions.team >= sessions.teamLimit && sessions.used < sessions.limit ? t('limite da equipe') : t('no limite')) : ''
  return `<section class="lg-sessions" data-key="sessions" aria-label="${esc(t('Sessões do computador'))}">
    <header><b>${esc(t('Sessões do computador'))}</b><small>${esc(t('{used} de {limit} em uso', { used, limit: sessions.limit }) + note)}</small></header>
    <div class="lg-slots">${slots.join('')}</div></section>`
}

const deliveryIcons = {
  done: 'check', cancelled: 'cross', running: 'pulse', starting: 'pulse',
  blocked: 'alert', unknown: 'alert', decision: 'message', paused: 'pause',
}

function deliveryHeader(row, closed = false) {
  const took = closed && row.elapsed != null ? duration(row.elapsed) : ''
  const repos = row.repos ?? []
  const origin = row.source === 'chat' ? ['message', t('Conversa')] : row.source === 'panel' ? ['panel', t('Painel')] : null
  return `<span class="lg-delivery-meta">
      <span class="lg-status" data-status="${esc(row.state)}">${icon(deliveryIcons[row.state] ?? 'clock')}${esc(stateLabel(row.state))}</span>
      ${row.item != null ? `<span class="lg-delivery-id">#${esc(row.item)}</span>` : ''}
      ${took ? `<span class="lg-history-duration" title="${esc(t('durou {time}', { time: took }))}">${icon('clock')}${esc(took)}</span>` : ''}
      <time>${closed ? time(row.updatedAt) : stamp(row.updatedAt)}</time>${icon('next')}
    </span>
    <b>${esc(row.title)}</b>
    <span class="lg-delivery-meta">
      ${row.route ? `<span class="lg-delivery-route">${esc(row.route)}</span>` : ''}
      ${repos.length ? `<span class="lg-delivery-repo" title="${esc(repos.join(', '))}">${icon('folder')}<span>${esc(repos[0])}</span>${repos.length > 1 ? ' +' + (repos.length - 1) : ''}</span>` : ''}
      ${origin ? `<span class="lg-delivery-origin">${icon(origin[0])}${esc(origin[1])}</span>` : ''}
    </span>`
}

function historyRow(row, featured) {
  return `<button type="button" class="lg-delivery lg-history-row" data-act="open" data-value="${esc(row.id)}" data-key="row-${esc(row.id)}">
    ${deliveryHeader(row, true)}
    ${featured && row.state === 'cancelled' ? `<span class="flow-art">${flowArt('cancelled')}</span>` : ''}
  </button>`
}

function dayLabel(at, now = Date.now()) {
  const day = new Date(at).setHours(0, 0, 0, 0)
  const today = new Date(now).setHours(0, 0, 0, 0)
  if (day === today) return t('Hoje')
  if (day === today - 86400000) return t('Ontem')
  return new Date(at).toLocaleDateString(localeTag(), { day: 'numeric', month: 'short' })
}

const chips = (act, entries, current, label) => `<div class="lg-chipbar" role="group" aria-label="${esc(label)}">
  <span title="${esc(label)}">${icon(act === 'period' ? 'calendar' : 'sliders')}</span>${entries
  .map(([key, text]) => action(act, esc(t(text)), '', `data-value="${key}" aria-pressed="${current === key}"`)).join('')}</div>`

export function queueView(data, filter, query = '', linked = false, ready = '', { period = 'week', result = 'all', profiles = [], feature = true } = {}) {
  const history = filter === 'closed'
  const visible = data.items.filter(row => matches(row, query))
  const create = action('create', '+ ' + esc(t('Nova entrega')), 'lg-secondary')
  const heading = history ? `<div class="lg-heading">${action('filter', '← ' + esc(t('Entregas')), 'link', 'data-value="all"')}</div><h1 class="dl-title">${esc(t('Histórico'))}</h1>`
    : `<div class="lg-heading"><h1>${esc(t('Entregas'))}</h1>${create}</div>`
  const recent = history || query ? [] : data.recent ?? []
  if (ready && linked && !history && !query && !data.items.length && !recent.length && !data.past) return heading + ready +
    `<p class="hint lg-ready-wait" role="status">${esc(t('Conferindo o orquestrador…'))}</p>` +
    `<p class="hint lg-ready-later">${esc(t('Depois de ativar o orquestrador, o primeiro pedido começa por aqui.'))}</p>`
  const search = history || query || data.items.length > 6
    ? `<input id="lg-query" type="search" placeholder="${esc(history ? t('Buscar por título ou #item') : t('Buscar nas abertas'))}"
      aria-label="${esc(t('Buscar entrega'))}" value="${esc(query)}">` : ''
  const { sessions } = data
  const full = Boolean(sessions && (sessions.used >= sessions.limit || sessions.team >= sessions.teamLimit))
  let body
  if (history) {
    const days = new Map()
    for (const row of visible) {
      const label = dayLabel(row.updatedAt)
      if (!days.has(label)) days.set(label, [])
      days.get(label).push(row)
    }
    body = [...days].map(([label, rows]) => `<section class="lg-group lg-history-day" data-key="day-${esc(label)}">
      <h2>${esc(label)} <output>${rows.length}</output></h2>${rows.map(row => historyRow(row, row === visible[0])).join('')}</section>`).join('')
  } else {
    const placed = new Set()
    let spotlight = feature && !query
    function renderRow(row, group) {
      const featured = spotlight
      spotlight = false
      return deliveryCard(row, group, { profiles, full, featured })
    }
    body = groups.map(([key, label, test]) => {
      const rows = visible.filter(row => !placed.has(row.id) && test(row))
      rows.forEach(row => placed.add(row.id))
      return rows.length ? `<section class="lg-group" id="lg-group-${key}" data-group="${key}" data-key="group-${key}">
        <h2>${esc(t(label))} <output>${rows.length}</output></h2><div class="lg-cards">${rows.map(row => renderRow(row, key)).join('')}</div></section>` : ''
    }).join('')
    // O Histórico fica a um toque, no fim da lista.
    const past = action('filter', esc(t('Histórico')), 'link', 'data-value="closed"')
    if (!query) body += recent.length ? `<section class="lg-group" id="lg-group-done" data-group="done" data-key="group-done">
        <h2>${esc(t('Concluídas hoje'))} <output>${recent.length}</output>${past}</h2><div class="lg-cards">${recent.map(row => renderRow(row, 'done')).join('')}</div></section>`
      : body || ready ? `<p class="dl-past" data-key="past">${past}</p>` : ''
  }
  const emptyTitle = query ? t('Nenhum resultado')
    : history ? t('Nenhuma entrega encerrada neste período') : t('Nenhuma entrega aberta')
  const emptyHint = query ? t('Confira a busca ou os outros filtros.')
    : history ? t('Escolha outro período ou resultado.') : t('Consulte o Histórico para ver as execuções encerradas.')
  return `${heading}
    ${history || query ? '' : ready}
    ${history ? `<div class="lg-history-filters">
      <div class="lg-delivery-search">${icon('search')}${search}</div>
      ${chips('period', Object.entries(periods).map(([key, [text]]) => [key, text]), period, t('Período'))}
      ${chips('result', Object.entries(results), result, t('Resultado'))}
    </div>` : ''}
    ${!history && search ? `<div class="lg-delivery-search">${icon('search')}${search}</div>` : ''}
    <div class="lg-queue">${
      body ||
      `<div class="lg-empty">
      <span>${icon('check')}</span><h3>${esc(emptyTitle)}</h3>
      <p class="hint">${esc(emptyHint)}</p>${history || query ? '' : action('filter', esc(t('Histórico')), 'link', 'data-value="closed"')}</div>`
    }</div>
    ${data.next ? action('more', esc(t('Mostrar mais')), 'link') : ''}
    ${!history && full && data.items.length ? sessionsView(data, profiles, full) : ''}`
}

// Só a entrega do painel ainda sem item nem Run aceita um novo pedido de início.
const canBegin = (job, d) => job.source === 'panel' && job.state === 'queued' && job.domainRevision === d.revision &&
  !job.item && !job.start && !job.runId

const menuIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg>'
// Atalhos para ler o que foi combinado: cada botão abre direto no seu documento.
const documentKinds = { spec: [mark('Especificação'), 'M14 2H5v20h14V7zM14 2v6h5M9 12h6m-6 4h4'],
  plan: [mark('Plano'), 'M4 6.5 5.5 8 8 5.5M4 12.5 5.5 14 8 11.5M4 18.5 5.5 20 8 17.5M12 7h8M12 13h8M12 19h8'] }
const hasDocument = (job, kind) => Boolean(job.documents?.revision && job.documents.documents?.some(doc => doc.kind === kind))
function documentLinks(job) {
  if (!job.documents?.revision) return ''
  const kinds = Object.keys(documentKinds).filter(kind => hasDocument(job, kind))
  return `<div class="lg-docs" role="group" aria-label="${esc(t('Documentos'))}" data-key="docs">
      ${kinds.map(kind => `<button type="button" data-act="documents" data-value="${kind}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${documentKinds[kind][1]}"/></svg>${esc(t(documentKinds[kind][0]))}</button>`).join('') ||
        action('documents', esc(t('Documentos')))}
      <span class="tl-tag" title="${esc(t('Versão {n}', { n: job.documents.revision }))}">v${job.documents.revision}</span></div>`
}
const documentsLink = revision => action('documents', esc(t('Especificação e plano v{revision}', { revision })) + ' →', 'link lg-doc-link')
const stageName = key => t(stageCopy.find(([stage]) => stage === key)?.[1] ?? 'Entrega')
const publicationTab = job => job.publication.phase === 'review' ? mark('Code review') : mark('Publicação')
function detailHeader(job, view, d, criterion = '') {
  const active = !['cancelled', 'done', 'cancelling'].includes(job.state)
  const intake = intakeLabels.get(job.intake?.kind)
  // Encerrada a entrega, a pergunta não espera mais resposta.
  const gaps = !active ? [] : [...(job.intake?.gaps ?? []), ...(job.clarification ? [job.clarification] : [])]
  return `<div class="lg-heading">${back(t('Entregas'))}<div class="lg-actions">
      ${active || !['cancelled', 'done'].includes(job.state) ? `<details class="ds-menu" data-key="menu"><summary aria-label="${esc(t('Mais ações'))}" title="${esc(t('Mais ações'))}">${menuIcon}</summary><div>
        ${active && job.state !== 'paused' ? action('pause', icon('pause') + esc(t('Pausar'))) : ''}
        ${action('wake', icon('message') + esc(t('Avisar o Legion')))}
        ${active ? action('cancel', icon('cross') + esc(t('Cancelar')), 'danger') : ''}</div></details>` : ''}
    </div></div>
    ${view === 'monitor' && job.request.stage === 'consulta' && job.state === 'done' ? '' : `<div class="lg-title" data-version="${job.version}" data-key="title-${esc(job.id)}">
      <h1>${esc(job.request.title)}</h1>
      <div class="lg-title-top"><div class="ds-tags">${status(job.state)}
        <span class="tl-tag"${intake ? ' data-intake-kind' : ''}>${esc(intake ? t('{kind} pelo chat', { kind: t(intake) }) : stageName(job.request.stage))}</span>
        ${job.request.repos.length > 1 ? `<span class="tl-tag">${esc(tn(job.request.repos.length, '{n} projeto', '{n} projetos'))}</span>` : job.request.repos.map(repo => `<span class="tl-tag">${esc(repo)}</span>`).join('')}
        ${job.route && job.route.toLowerCase() !== job.request.stage ? `<span class="tl-tag">${esc(t('Rota {name}', { name: job.route.toLocaleLowerCase(localeTag()) }))}</span>` : ''}
        ${job.state === 'done' ? verdicts(job).map(text => `<span class="tl-tag ds-tag-ok">${esc(text)}</span>`).join('') : ''}</div></div>
      ${documentLinks(job)}
      ${job.branchReady ? `<div class="lg-branches" role="group" aria-label="${esc(t('Branches da entrega'))}">${Object.entries(job.branchBindings).map(([repo, b]) =>
        `<button type="button" data-act="copy-branch" data-value="${esc(b.branch)}" title="${esc(b.branch + ' → ' + b.base)}" aria-label="${esc(t('Copiar branch {branch}', { branch: b.branch }))}">${icon('branch')}<b>${esc(repo)}</b>
          <span><code>${esc(b.branch)}</code>${icon('arrow')}<code>${esc(b.base)}</code></span><span class="lg-branch-copy">${icon('copy')}${icon('check')}</span></button>`).join('')}</div>` : ''}
    </div>`}
    ${gaps.length ? `<section class="lg-box" data-key="intake-gaps">
      <h2>${esc(t('Informações solicitadas no chat'))}</h2>
      <ul class="lg-waves">${gaps.map(gap => `<li class="lg-pre">${esc(gap)}</li>`).join('')}</ul>
    </section>` : ''}
    ${canBegin(job, d) || job.state === 'paused' ? `<div class="lg-actions lg-title-actions">
      ${canBegin(job, d) ? action('begin', esc(t('Enviar ao chat do bot')), 'lg-accent') : ''}
      ${job.state === 'paused' ? action('resume', icon('play') + esc(t('Retomar')), 'lg-accent') : ''}
    </div>` : ''}
    <div class="switcher lg-filters lg-detail-tabs" data-key="tabs">${Object.entries(job.publication ? {...tabs,publication:publicationTab(job)} : tabs)
      .map(([key, text]) => action('view', esc(t(text)), '', `data-value="${key}" aria-pressed="${view === key}"`))
      .join('')}${view === 'criterion' ? action('view', esc(criterion), 'lg-tab-criterion', 'data-value="criterion" aria-pressed="true"') : ''}</div>`
}

// Com a publicação aberta, o próximo passo é dela.
// Na revisão, o cartão já diz quantos arquivos há e quantos ficaram sem requisito.
function reviewCount(job) {
  if (job.publication.phase !== 'review') return ''
  const files = job.publication.repos.flatMap(target => target.files.map(file => [target.repo, file.path])), links = fileCriteria(job)
  const apart = links ? files.filter(([repo, path]) => !links.has(JSON.stringify([repo, path])) && !(job.specPath?.repo === repo && job.specPath.path === path)).length : 0
  return `<strong>${esc(tn(files.length, '{n} arquivo para revisar', '{n} arquivos para revisar'))}</strong>${apart ? `<small>${esc(tn(apart, '{n} ficou sem requisito', '{n} ficaram sem requisito'))}</small>` : ''}`
}
const publicationGate = job => job.publication && job.gate !== 'merge' && !['done', 'cancelled'].includes(job.state)
  ? `<section class="lg-box">${reviewCount(job)}${action('view', esc(t(publicationTab(job))), 'lg-accent', 'data-value="publication"')}</section>` : ''

function decisions(job) {
  const questions = openQuestions(job.contract)
  return job.decisions
    .filter(d => d.state === 'open')
    .map(d => {
      // A dúvida vem antes da aprovação: a resposta vira parte da especificação.
      if (questions.length && d.documentRevision) return `<section class="lg-box lg-decision" data-key="ask-${esc(questions[0].id)}"><strong>${esc(questions[0].text)}</strong>
        ${documentsLink(d.documentRevision)}
        <div class="lg-actions">${action('documents', esc(t('Responder')), 'lg-accent', `data-value="${esc(questions[0].id)}"`)}
        ${action('adjust', esc(t('Pedir ajustes')), 'link', `data-decision="${esc(d.id)}" data-step="${esc(d.stepId)}"`)}</div></section>`
      const at = `data-decision="${esc(d.id)}" data-step="${esc(d.stepId)}"`
      return `<section class="lg-box lg-decision" data-key="decision-${esc(d.id)}"><strong>${esc(d.question)}</strong>
      ${d.documentRevision ? documentsLink(d.documentRevision) : ''}<small>${d.documentRevision ? '' : esc(t('Decisão')) + ' · '}${stamp(d.at)}</small>
      ${decisionDetails(d)}
      <div class="lg-actions">${action(d.documentRevision ? 'review' : 'approve', esc(t('Revisar e aprovar')), 'lg-accent', at)}
      ${action('adjust', esc(t('Pedir ajustes')), 'link', at)}</div></section>`
    })
    .join('')
}

function attemptSummary(attempts) {
  if (!attempts.length) return ''
  const rows = attempts.map((a, index) => {
    const usage = Object.entries(metrics).filter(([key]) => Number.isSafeInteger(a.metrics?.[key]))
      .map(([key, name]) => `${t(name)} ${a.metrics[key].toLocaleString(localeTag())}`)
    const info = [a.provider || 'Legion', a.model, a.end != null && a.start != null ? fmt(a.end - a.start) : null]
    return `<div data-key="attempt-${esc(a.id || index)}">
      <div class="lg-heading"><b>${esc(t('Tentativa {n}', { n: index + 1 }))}</b>${status(a.state)}</div>
      <small>${esc(info.filter(Boolean).join(' · '))}</small>
      ${usage.length ? `<small>${esc(usage.join(' · '))}</small>` : ''}
    </div>`
  })
  return `<details class="lg-attempts"><summary>${esc(tn(attempts.length, '{n} tentativa', '{n} tentativas'))}</summary>${rows.join('')}</details>`
}

// O que a pessoa pode fazer com uma etapa. Na tela do critério, `bar` desenha botões para a barra do topo.
function stepActions(step, job, bar = false) {
  const attempt = step.attempts.at(-1)
  const key = `data-step="${esc(step.id)}"`
  const plain = bar ? 'lg-secondary' : 'link', risky = plain + ' danger'
  return [
    step.outputs?.includes('plano') && hasDocument(job, 'plan') ? action('documents', esc(t('Ver plano ›')), plain, 'data-value="plan"') : '',
    attempt?.dispatchId ? action('session', esc(t('Abrir sessão')), plain, key) : '',
    step.state === 'running' ? action('orient', esc(t('Orientar')), plain, key) : '',
    ['unknown', 'running', 'starting', 'ready'].includes(step.state) && step.profileId ? action('stop', esc(t('Cancelar etapa')), risky, key) : '',
    ['failed', 'blocked', 'cancelled'].includes(step.state) && !['done', 'cancelled'].includes(job.state)
      ? action('retry', esc(step.result?.outcome === 'rejected' ? t('Corrigir') : t('Repetir')), 'lg-secondary', key) +
        (step.type === 'task' && step.access !== 'write' ? action('reassign', esc(t('Reatribuir')), plain, key) : '')
      : '',
    step.state === 'blocked' && step.result?.outcome === 'rejected' && blindTypes.has(step.type) &&
    job.revision && step.result.revision === job.revision && !['done', 'cancelled'].includes(job.state)
      ? (step.contest?.revision === job.revision ? '' : action('contest', esc(t('Contestar')), plain, key)) +
        action('waive', esc(t('Dispensar achado')), risky, key)
      : step.auto && step.state === 'blocked' && step.result?.outcome === 'rejected' && job.state !== 'cancelled' ? action('waive', esc(t('Seguir mesmo assim')), risky, key) : '',
  ].join('')
}

function stepDetail(step, job, observed, inline = false) {
  if (!step) return ''
  const attempt = step.attempts.at(-1)
  const facts = [
    [t('Depende de'), step.deps.map(id => job.nodes.find(n => n.id === id)?.label).filter(Boolean).map(stepTitle)],
    [t('Entradas'), step.inputs],
    [t('Resultados esperados'), step.outputs],
  ].filter(([, values]) => values?.length)
  return `<section class="lg-detail-step ${observed || inline ? '' : 'lg-box'}" data-key="step-${esc(step.id)}">
    ${inline ? '' : `<div class="lg-heading"><h3>${esc(observed ? stepTitle(step.label) : step.label)}</h3>${status(step.state)}</div>`}
    <small class="${inline ? 'lg-mode' : 'lg-access'}">${esc(step.access === 'write' ? t('Escrita autorizável') : t('Leitura'))}${step.repo ? ' · ' + esc(step.repo) : ''}</small>
    ${facts.length ? `<dl class="lg-facts">${facts.map(([label, values]) =>
      `<div><dt>${esc(label)}</dt><dd>${values.map(esc).join(' · ')}</dd></div>`).join('')}</dl>` : ''}
    ${step.result ? `${inline ? `<b class="lg-result-title">${esc(t('Resultado da etapa'))}</b>` : ''}${prose(step.result.summary)}${step.result.signed === false ? `<small>${esc(t('Resultado informado pelo orquestrador: o especialista não gravou o próprio parecer.'))}</small>` : ''}` : ''}
    ${inline ? attemptSummary(step.attempts) : `
    ${attempt ? `<small>${esc([attempt.provider || 'Legion', attempt.model].filter(Boolean).join(' · '))} · ${fmt(observed ? observed.at(-1)?.duration : attempt.end ? attempt.end - attempt.start : null)}</small>` : ''}
    ${(observed || step.attempts).map((a, i) => `<p data-key="attempt-${esc(a.id || i)}"><small>${esc(t('Tentativa {n}', { n: i + 1 }))} · ${esc(stateLabel(a.status || a.state))} · ${esc(tokenDetail(a.metrics))}</small></p>`).join('')}`}
    ${attempt?.attention ? `<p class="warning">${esc(t('O Orca aguarda sua resposta na sessão.'))}</p>` : ''}
    <div class="lg-actions">${stepActions(step, job)}</div></section>`
}

function summaryView(job, selected, card) {
  return (
    readingsView(job, card) + decisions(job) +
    `<details class="lg-info lg-scope"><summary>${esc(t('Escopo e aceite'))}</summary>${[
      [t('Objetivo'), job.request.description],
      [t('Informações solicitadas no chat'), [...(job.request.clarifications ?? []), ...(job.clarifications ?? [])].map(c => c.question + '\n' + c.answer).join('\n\n')],
      [t('Origem'), job.request.source],
      [t('Base'), job.request.base],
      [t('Aceite'), job.request.criteria],
      [t('Restrições'), job.request.constraints],
      [t('Referências'), job.request.evidence],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `<p class="lg-pre"><b>${esc(k)}</b>${esc(v)}</p>`)
      .join('')}
    <p class="hint">${esc(t('Configuração v{domain} · Rota v{route}', { domain: job.domainRevision, route: job.routeVersion }))}</p>
    <p class="hint">${esc(t('Se o aviso automático não estiver disponível, envie o comando abaixo ao Legion no chat individual.'))}</p>
    <code>${esc(job.command)}</code></details>
    <div class="lg-steps">${job.nodes
      .filter(n => !['start', 'finish'].includes(n.type))
      .map((n, index) => {
        const open = n.id === selected
        return `<div class="lg-summary-row" data-key="summary-${esc(n.id)}">
          <button type="button" class="lg-step" data-act="step" data-value="${esc(n.id)}" aria-expanded="${open}">
            <span class="lg-index">${String(index + 1).padStart(2, '0')}</span>
            <span class="lg-summary-name"><small>${esc(stepRole(n))}</small><b>${esc(stepTitle(n.label))}</b></span>
            ${status(n.state)}${icon('next')}
          </button>
          ${open ? stepDetail(n, job, null, true) : ''}
        </div>`
      })
      .join('')}</div>`
  )
}

// Na conclusão, os números sobem até o valor final. Com menos movimento, já aparecem prontos.
function countUp(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  for (const el of root.querySelectorAll('[data-ds-count]')) {
    const total = Number(el.textContent)
    if (!(total > 1)) continue
    const start = performance.now()
    const tick = now => {
      const share = Math.min(1, (now - start) / 700)
      if (el.isConnected) el.textContent = Math.round(total * (1 - (1 - share) ** 3))
      if (share < 1 && el.isConnected) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
}

export function mountDeliveries(host, { domain: d, landing, onTeam, feedback, automatic, initialView, restored, onSync, onChatHealth, onSyncFailure, onInvalidated }) {
  const domainId = d.id
  const memoryKey = 'delivery-' + domainId
  let followAfter = Date.now()
  // Some quando a equipe recebe o primeiro pedido; vale para as próximas aberturas.
  const usedKey = 'team-used-' + domainId
  const stepsKey = 'delivery-steps-open'
  let fresh = false,
    opening = false,
    followChat = null,
    chatUpdate = null,
    chatFailure = null,
    registrations = [],
    radarEpoch = 0,
    counted = '', // entrega concluída cujos números já subiram nesta abertura
    // O que o radar vê nas conversas do orquestrador desta equipe.
    seen = [],
    draft = {},
    radarOrigin = null,
    previewTimer,
    previewSeq = 0
  let job,
    latestList,
    proposal,
    graph,
    requestId,
    generation = 0,
    disposed = false,
    currentAction,
    reading,
    deferred = false
  let card = '',
    filter = 'all',
    query = '',
    period = 'week',
    result = 'all',
    view = 'monitor',
    selected = '',
    creating = false,
    busy = false,
    stepsOpen = false,
    // Critérios abertos na faixa, PR com todos os comentários à vista e o andamento parcial dos especialistas.
    pactOpen = false,
    pullOpen = '',
    // As tarefas do plano abertas e o andamento parcial delas, por etapa.
    planOpen = true,
    liveTasks = {},
    // O critério aberto na própria tela e, na volta, a linha dele na lista.
    criterion = '',
    returning = '',
    live = {},
    follower
  let saved = Promise.resolve()
  const $ = selector => host.querySelector(selector)
  const content = document.createElement('div')
  content.className = 'lg-flow'
  const dialog = document.createElement('dialog')
  dialog.className = 'lg-dialog'
  host.replaceChildren(content, dialog)
  const remember = () => {
    const value = { jobId: job?.id || '', view, card, filter, query, period, result, selected, revision: job?.revision || '' }
    saved = saved
      .then(() => orca.storage.set(memoryKey, value))
      .catch(() => {
        if (!disposed) feedback(t('Não foi possível salvar a visualização.'))
      })
  }
  const refreshScope = () => ({ domainId, jobId: job.id, version: job.version })
  async function notifyLead(input, prefix = '') {
    const { status } = await request('notifyLead', input)
    noticeFeedback(status, prefix)
  }
  function noticeFeedback(status, prefix) {
    feedback(prefix + (noticeStatus.has(status) ? t(noticeStatus.get(status)) : t('Confira a conversa. A resposta ao aviso ainda não foi comprovada.')),
      warningNotice.has(status))
  }
  function startFeedback(status, prefix = '') {
    if (status && status !== 'unknown') noticeFeedback(status, prefix)
    else feedback(t('A entrega está salva. Não foi possível confirmar o aviso. Confira a conversa antes de tentar novamente.'), true)
  }
  let ticker, publication, pubElement
  function gateView() {
    if (!job || job.state !== 'decision') return ''
    if (job.gate === 'branches') return '<section class="lg-box" data-branches data-owned data-key="branches-'+job.version+'">'+
      action('branches',esc(t('Escolher branches e worktrees')),'lg-accent')+'</section>'
    if (job.gate === 'publication' && !job.publication)
      return '<section class="lg-box">'+action('inspect',esc(t('Revisar diff final')),'lg-accent')+'</section>'
    return ''
  }

  async function publish(action,payload={}) {
    if (action === 'link') {
      if (!job.publication.repos.some(r=>r.receipt?.url === payload.url)) throw new Error('binding')
      return orca.shell.openExternal(payload.url)
    }
    const scope = refreshScope()
    if (action === 'check') return request('publication',{...scope,action,payload})
    try {
      const result = await request('publication',{...scope,action,payload,confirmed:true})
      if (result?.status) noticeFeedback(result.status,['pr','publish'].includes(action) && job.publication.repos.some(r=>!r.skipped) ? t('PRs criados.') + ' ' : '')
    } finally {
      if (!disposed && job?.id === scope.jobId && !['diff', 'edit', 'tab'].includes(action)) await load(scope.jobId)
    }
    return job
  }
  async function command(action,payload) {
    if (busy || disposed) throw new Error(t('Aguarde a operação atual.'))
    busy = true
    try { return await publish(action,payload) }
    catch (e) { throw new Error(errorMessage(e)) }
    finally { busy = false; flushDeferred() }
  }
  function currentAsk() {
    return seen.find(entry => entry.chatId === followChat)
      ?? seen.find(entry => entry.state === 'reading')
      ?? seen.find(entry => entry.state === 'unconfirmed')
      ?? seen.find(entry => entry.state === 'answered')
  }
  function preferredChat() {
    return followChat || seen.find(entry => entry.state === 'reading')?.chatId
  }
  // Uma consulta pode encerrar entre dois ciclos. Nunca tire a pessoa de uma
  // edição, busca, página de histórico ou entrega em andamento para segui-la.
  const canFollow = () => !disposed && !creating && !dialog.open && !query && filter === 'all' &&
    (!job ? !latestList?.paged : view === 'monitor' && ['done', 'cancelled'].includes(job.state))
  function draw() {
    clearInterval(ticker)
    if (disposed) return
    if (!job?.publication || view !== 'publication') {
      publication?.destroy()
      publication = pubElement = null
      if (view === 'publication') view = 'monitor'
    }
    if (!job || view !== 'graph') {
      graph?.destroy()
      graph = null
    }
    // A especificação pode ter mudado: sem o critério, a tela volta ao painel.
    if (view === 'criterion' && !criteriaOf(job?.contract).some(row => row.id === criterion)) view = 'monitor'
    if (!job) {
      if (creating) {
        content.innerHTML = createView(d, draft)
        if (draft.title) runPreview()
      } else if (latestList) {
        const asked = currentAsk()
        const compact = Boolean(latestList.items.length || latestList.recent?.length)
        const guide = d.botId ? readyView(d, { opening, update: chatUpdate, seen: asked, failure: chatFailure, compact }) : ''
        const html = queueView({ ...latestList, past: !fresh }, filter, query, Boolean(d.botId), guide,
          { period, result, profiles: d.profiles, feature: !asked && !chatFailure })
        animateList(content, () => patchView(content, html))
        const search = $('#lg-query')
        if (search && search.value !== query) search.value = query
        const clocks = [...content.querySelectorAll('[data-dl-since]')]
        if (clocks.length) ticker = setInterval(() => {
          if (automatic() && !host.hasAttribute('data-flow-stale')) for (const el of clocks) el.textContent = clock(Date.now() - Number(el.dataset.dlSince))
        }, 1000)
      }
      return
    }
    const focus = job.nodes.find(n => n.id === selected)
    const body = {
      publication: () => '<div data-publication data-owned></div>',
      monitor: () => monitor(job, selected, card, stepDetail, decisions, stepsOpen, gateView() + publicationGate(job),
        { live, liveTasks, pactOpen, planOpen, pullOpen }),
      criterion: () => criterionView(job, criterion, { live, actions: step => stepActions(step, job, true) }),
      summary: () => summaryView(job, selected, card),
      activity: () => activityView(job),
      graph: () => `<div data-execution-graph data-owned></div><div data-inspection>${stepDetail(focus, job)}</div>`,
      evidence: () => evidenceView(job),
    }
    const html = detailHeader(job, view, d, criterion) + (view === 'monitor' ? '' : gateView()) + `<div data-key="${esc(job.id)}-${view}">${body[view]()}</div>`
    const restoreFeed = (view === 'activity' || view === 'evidence') && captureFeed(content)
    // A consulta terminou à vista: a cena grande recolhe até o lugar dela no cabeçalho.
    const before = view === 'monitor' && job.request.stage === 'consulta' && job.state === 'done' &&
      $(`[data-key="monitor-${CSS.escape(job.id)}"]:not([data-tone=done]) .ds-stage`)?.getBoundingClientRect()
    patchView(content, html)
    if (before) arrive(content, before)
    if (view === 'publication') {
      const element = $('[data-publication]')
      if (element !== pubElement) {
        publication?.destroy()
        pubElement = element
        publication = mountPublication(element,{getJob:()=>job,command,nativeDiff:true,
          loadDiffs:hashes=>request('diffs',{domainId,jobId:job.id,hashes})})
      } else publication.update(job)
    }
    if (restoreFeed) restoreFeed()
    if (returning && view === 'monitor') {
      // De volta à lista, a linha do critério lido fica à vista e com o foco.
      const row = $(`[data-key="row-${CSS.escape(returning)}"]`)
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
    }
    returning = ''
    // Preserve the outgoing body only until its collapse finishes.
    const closing = $('.lg-extra[inert]')
    if (closing?.firstElementChild) {
      const clear = () => { if (closing.inert) closing.replaceChildren() }
      const motion = closing.getAnimations().find(a => a.transitionProperty === 'grid-template-rows')
      if (motion) motion.onfinish = clear
      else clear()
    }
    if (view === 'monitor' && !['done', 'cancelled'].includes(job.state)) {
      const elapsed = $('[data-ds-clock]')
      ticker = setInterval(() => {
        if (automatic() && !host.hasAttribute('data-flow-stale') && elapsed?.isConnected) elapsed.textContent = clock(performanceOf(job).elapsed)
      }, 1000)
    }
    if (view === 'monitor' && job.state === 'done' && counted !== job.id) {
      counted = job.id
      countUp(content)
    }
    if (view === 'graph') {
      if (graph) {
        graph.updateStates(job.nodes)
        graph.select(selected)
        return
      }
      graph = renderGraph($('[data-execution-graph]'), {
        nodes: job.nodes,
        waves: job.waves,
        selectedId: selected,
        onSelect: (id, node) => {
          selected = selected === id ? '' : id
          graph.select(selected)
          patchView($('[data-inspection]'), stepDetail(selected ? node : null, job))
          remember()
        },
      })
    }
  }
  // Os escudos avançam enquanto o especialista trabalha, sem esperar a etapa terminar.
  async function trackProof() {
    const target = job
    if (disposed || busy || !(target?.contract || target?.planTasks) || !['monitor', 'criterion'].includes(view) || document.hidden || !automatic() ||
        !target.nodes.some(node => ['starting', 'running'].includes(node.state))) return
    const next = await request('coverage', { domainId, jobId: target.id }).catch(() => null)
    const tasks = next?.tasks ?? {}
    if (disposed || busy || job !== target || !next?.live || next.version !== target.version ||
        (JSON.stringify(next.live) === JSON.stringify(live) && JSON.stringify(tasks) === JSON.stringify(liveTasks))) return
    live = next.live
    liveTasks = tasks
    draw()
  }
  follower = setInterval(() => void trackProof(), 4000)
  const canRead = quiet => !disposed && (!quiet || (
    !busy && !dialog.open && !creating && automatic() && (job || !latestList?.paged)
  ))

  function flushDeferred() {
    followRegistration()
    if (!disposed && deferred && !busy && !dialog.open) {
      deferred = false
      onInvalidated?.()
    }
  }
  dialog.addEventListener('close', flushDeferred)

  function load(id = '', more = false, quiet = false, parentSignal) {
    if (!canRead(quiet) || parentSignal?.aborted) return
    const seq = ++generation
    const previous = reading
    previous?.controller.abort()
    const controller = new AbortController()
    const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal
    const obsolete = () => signal.aborted || seq !== generation || !canRead(quiet)
    const epoch = radarEpoch
    const chat = preferredChat()
    const params = id ? { domainId, jobId: id, watch: true } : {
      watch: true, ...(chat && { follow: { chatId: chat, after: followAfter } }),
      domainId, closed: filter === 'closed', before: more ? latestList?.next : null,
      ...(filter === 'closed' ? { since: periodStart(period), result } : {}),
    }
    const task = (async () => {
      if (previous) await previous.task.catch(() => {})
      if (obsolete()) return
      let data = await request(id ? 'delivery' : 'deliveries', params, signal)
      if (obsolete()) return
      const snapshot = data.radar
      delete data.radar
      let redraw = false
      if (snapshot && epoch === radarEpoch && Array.isArray(snapshot.entries)) {
        if (followChat && chat === followChat && snapshot.tracked === false) {
          followChat = chatUpdate = null
          redraw = true
        }
        redraw ||= JSON.stringify(seen) !== JSON.stringify(snapshot.entries)
        seen = snapshot.entries
        if (seen.length) chatFailure = null
      }
      const next = data.latestIntake
      if (quiet && next?.at > followAfter && next.id !== id && epoch === radarEpoch && canFollow()) {
        const incoming = await request('delivery', { domainId, jobId: next.id }, signal)
        if (obsolete()) return
        id = next.id
        data = incoming
        selected = card = ''
        view = 'monitor'
      }
      if (epoch === radarEpoch) followAfter = Math.max(followAfter, snapshot?.through ?? 0, next?.at ?? 0)
      onSync?.(epoch === radarEpoch ? snapshot?.health : undefined)
      if (id) {
        if (job?.id === id && job.version >= data.version) return
        if (job?.id === id && job.state === 'queued' && data.state !== 'queued') feedback('')
        if (job?.id !== id && job) selected = ''
        const phase = data.publication?.phase
        // Depois do PR a entrega volta para a cena: o que falta aparece nela.
        if (['follow', 'done'].includes(phase)) { if (view === 'publication' && job?.publication?.phase !== phase) view = 'monitor' }
        else if (phase && (!job?.publication || job.id !== id)) view = 'publication'
        if (job?.id !== id) { live = {}; liveTasks = {}; pactOpen = false; planOpen = true; pullOpen = ''; criterion = '' }
        if (data.gate === 'merge' && job?.id !== id) void request('followRefresh', { domainId, jobId: id }).catch(() => {})
        job = data
        followChat = chatUpdate = chatFailure = null
        markUsed()
        if (!job.nodes.some(n => n.id === selected)) selected = ''
      } else {
        if (more) {
          data.items = [...new Map([...latestList.items, ...data.items].map(i => [i.id, i])).values()]
          data.paged = true
        }
        if (quiet && !redraw && !job && JSON.stringify(latestList) === JSON.stringify(data)) return
        latestList = data
        if (data.items.length || data.done) markUsed()
        job = null
      }
      creating = false
      draw()
      if (!quiet) remember()
    })().catch(error => {
      if (!obsolete()) {
        if (!['context', 'permission', 'changed'].includes(error.message)) onSyncFailure?.()
        throw error
      }
    }).finally(() => {
      if (reading?.task === task) reading = null
    })
    reading = { task, controller, quiet }
    return task
  }
  function markUsed() {
    if (!fresh) return
    fresh = false
    void Promise.resolve(orca.storage.set(usedKey, true)).catch(() => {})
  }
  // Só há uma operação de abertura por vez. O identificador orienta a navegação,
  // mas nunca coloca um chat vazio no estado de leitura nem força a reabertura de uma aba fechada.
  async function openChat() {
    if (job || filter === 'closed' || query || latestList?.paged) {
      filter = 'all'
      query = ''
      await load()
    }
    if (disposed) return
    const seq = generation
    followAfter = Date.now()
    opening = true
    chatUpdate = chatFailure = null
    draw()
    try {
      const result = await request('openLeadChat', { domainId })
      if (disposed || generation !== seq) return
      followChat = result.chatId
      chatUpdate = result.update
    } catch (error) {
      if (disposed || generation !== seq) return
      chatFailure = ['timeout', 'unknown'].includes(error.message) || error.name === 'TimeoutError' ? 'uncertain' : 'failed'
    } finally {
      opening = false
      if (!disposed && !job && !creating) draw()
    }
  }
  // O painel roda num frame isolado: sem a API da área de transferência, copia pela seleção.
  async function copyText(button, text) {
    let copied = await navigator.clipboard?.writeText(text).then(() => true, () => false)
    if (!copied) {
      const area = Object.assign(document.createElement('textarea'), { value: text, readOnly: true })
      area.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
      document.body.append(area)
      area.select()
      copied = document.execCommand('copy')
      area.remove()
      button.focus({ preventScroll: true })
    }
    if (!copied) return feedback(t('Não foi possível copiar. Selecione o texto e copie.'), true)
    button.dataset.copied = ''
    setTimeout(() => delete button.dataset.copied, 1600)
  }
  function showCreate(prefill = {}) {
    radarOrigin = null
    followChat = chatFailure = chatUpdate = null
    generation++
    reading?.controller.abort()
    clearTimeout(previewTimer)
    previewSeq++
    job = null
    proposal = null
    draft = prefill
    creating = true
    draw()
    $('#lg-create [name=title]')?.focus({ preventScroll: true })
  }
  // A prévia acompanha o formulário. Enviar só usa uma prévia do formulário atual.
  function stalePreview() {
    proposal = null
    previewSeq++
    const box = $('#lg-preview')
    if (!box) return
    box.dataset.stale = 'true'
    for (const button of box.querySelectorAll('[data-act=start],[data-act=enqueue]')) button.disabled = true
    clearTimeout(previewTimer)
    previewTimer = setTimeout(runPreview, 450)
  }
  async function runPreview() {
    clearTimeout(previewTimer)
    const form = $('#lg-create')
    const box = $('#lg-preview')
    if (!form || !box || !creating || disposed) return
    const seq = ++previewSeq
    const demand = readDemand(new FormData(form))
    const settle = html => {
      if (seq !== previewSeq || disposed) return false
      delete box.dataset.stale
      box.removeAttribute('aria-busy')
      if (html != null) patchView(box, html)
      return true
    }
    if (!demand.title?.trim()) return settle(previewHint(t('Descreva o pedido para ver a rota e quem vai trabalhar nele.')))
    if (!demand.repos.length) return settle(previewHint(t('Escolha ao menos um projeto.')))
    box.setAttribute('aria-busy', 'true')
    try {
      const result = await request('plan', { domainId, demand, revision: d.revision })
      if (!creating || !settle(previewView(result, d))) return
      proposal = demand
      requestId = crypto.randomUUID()
    } catch (e) {
      settle(`<p class="warning">${esc(errorMessage(e))}</p>`)
    }
  }
  async function navigate(intent) {
    // Um pedido para mostrar a entrega que já está aberta não fecha a confirmação que a pessoa está lendo.
    if (dialog.open && intent?.jobId && intent.jobId === job?.id && !intent.act) return
    dialog.close()
    card = ''
    if (intent === 'new') return showCreate()
    filter = 'all'
    selected = ''
    view = 'monitor'
    query = ''
    if (intent?.jobId) {
      await load(intent.jobId)
      if (job?.id === intent.jobId) {
        const button = [...host.querySelectorAll('[data-decision]')].find(el => el.dataset.decision === intent.decisionId)
        const decision = job.decisions.find(d => d.id === intent.decisionId && d.state === 'open')
        // Quem leu o documento e escolheu aprovar ou pedir ajustes chega direto à confirmação.
        if (decision && ['approve', 'adjust'].includes(intent.act)) await confirmAction(intent.act, decision.stepId, decision.id)
        else if (button) button.focus()
        else feedback(t('Esta decisão já não está aberta.'), true)
      }
      return
    }
    await load()
    if (intent === 'decisions') jump('attention')
  }
  // Leva ao grupo pedido no modo Agora, sem trocar o que a lista mostra.
  function jump(group) {
    const section = $('#lg-group-' + group)
    if (!section) return
    section.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    section.querySelector('.lg-card')?.focus({ preventScroll: true })
  }
  async function init() {
    content.innerHTML = `<p class="hint" role="status">${esc(t('Lendo entregas…'))}</p>`
    fresh = Boolean(d.botId) && !(await Promise.resolve(orca.storage.get(usedKey)).catch(() => true))
    stepsOpen = await Promise.resolve(orca.storage.get(stepsKey)).catch(() => false) === true
    if (disposed) return
    if (initialView) return navigate(initialView)
    const saved = await orca.storage.get(memoryKey).catch(() => null)
    if (disposed || generation) return
    const decisionsFirst = landing === 'decisions'
    if (landing === 'last' && saved) {
      if (Object.hasOwn(tabs, saved.view)) view = saved.view
      filter = saved.filter === 'closed' ? 'closed' : 'all'
      if (Object.hasOwn(periods, saved.period)) period = saved.period
      if (Object.hasOwn(results, saved.result)) result = saved.result
      query = typeof saved.query === 'string' ? saved.query.slice(0, 160) : ''
      if (saved.jobId) {
        try {
          if (typeof saved.card === 'string') card = saved.card
          await load(saved.jobId)
          if (job && job.nodes.some(n => n.id === saved.selected)) {
            selected = saved.selected
            draw()
            remember()
          }
          return
        } catch (e) {
          if (e.message !== 'context') throw e
        }
      }
    }
    await load()
    if (decisionsFirst) jump('attention')
  }
  const reportError = e => {
    if (!disposed) feedback(errorMessage(e), true)
  }
  async function lock(fn) {
    if (busy || disposed) return
    busy = true
    if (reading?.quiet) {
      deferred = true
      reading.controller.abort()
    }
    content.setAttribute('aria-busy', 'true')
    try {
      await fn()
    } catch (e) {
      reportError(e)
    } finally {
      busy = false
      content.removeAttribute('aria-busy')
      flushDeferred()
    }
  }
  async function confirmAction(type, stepId, decisionId) {
    const decision = job.decisions.find(dec => dec.id === decisionId)
    const step = job.nodes.find(n => n.id === stepId)
    const seq = generation
    const pending = {
      ...refreshScope(),
      type,
      stepId,
      decisionId,
      scope: decision?.scope,
      confirmed: true,
      requestId: crypto.randomUUID(),
    }
    const extra = {
      pause: t('Os especialistas ativos podem terminar. Nenhum novo despacho será liberado.'),
      resume: t('O Legion confere dependências e a revisão antes de continuar.'),
      stop: t('O encerramento exige confirmação do Orca. A worktree será preservada.'),
      cancel: t('O Legion vai solicitar a parada das sessões ativas e bloquear novos despachos.'),
      approve:
        t('Esta decisão vale somente para o escopo exibido. Publicação e operações externas exigem autorizações próprias.'),
      wake: t('Enviar ao chat individual um aviso com o identificador desta entrega e a versão atual. O aviso não aprova nenhuma ação.'),
      retry: t('Uma nova tentativa só será liberada se a anterior estiver encerrada.') + ' ' +
        t('Em um parecer reprovado, a correção volta ao responsável com os achados da rodada.'),
      contest: t('O mesmo especialista reavalia o achado na mesma revisão, com o seu argumento. Vale uma contestação por parecer e revisão.'),
      waive: t('Você aceita o risco deste achado. A justificativa fica registrada nas evidências e libera a verificação final sem retrabalho.'),
    }
    const reviews = type === 'approve' && step?.type === 'approval'
      ? await request('approvalReviews',pending) : null
    if (reviews) pending.reviewSnapshot = reviews.snapshot
    // Sem as opções à mão, a escolha da branch continua disponível depois da aprovação.
    const branches = reviews && job.managedDelivery ? await request('branchOptions', pending).catch(() => []) : []
    if (disposed || job?.id !== pending.jobId) return
    // A entrega pode ter sido relida ou mudado de versão enquanto as opções chegavam (o orquestrador também
    // mexe nela). Antes a confirmação sumia sem aviso. Agora ela abre para a versão que está na tela, e uma
    // decisão que já não está aberta diz isso.
    if (seq !== generation || job.version !== pending.version) {
      if (decisionId && !job.decisions.some(dec => dec.id === decisionId && dec.state === 'open')) return feedback(t('Esta decisão já não está aberta.'), true)
      if (stepId && !job.nodes.some(n => n.id === stepId)) return
      pending.version = job.version
    }
    currentAction = pending
    dialog.innerHTML = `<form class="lg-form" id="lg-confirm">
      <h2>${esc(t(controlNames[type]))}</h2>
      <p>${esc(d.name)} · ${esc(job.request.title)} · v${job.version}</p>
      ${step ? `<b>${esc(step.label)}</b>` : ''}
      ${
        decision
          ? `<p class="hint">${esc(job.route)} · ${esc(job.request.repos.join(', '))} · ${esc(decision.documentRevision ? t('Documentos v{revision}', { revision: decision.documentRevision }) : t('Proposta'))}</p>
        ${decisionDetails(decision)}`
          : ''
      }
      ${branchPlanView(job, branches)}
      ${reviewConfirmation(reviews)}
      ${extra[type] ? `<p class="hint">${esc(extra[type])}</p>` : ''}
      ${type === 'reassign' ? selectExpert(d, step) : ''}
      ${
        type === 'retry' &&
        step?.state === 'failed' &&
        d.settings.modelFallback === 'ask' &&
        d.revision === job.domainRevision &&
        d.profiles.find(p => p.id === step.profileId)?.alternativas?.length
          ? '<label>' + esc(t('Modelo desta tentativa')) + '<select name="alternative">' +
            option('', t('Manter o modelo')) +
            d.profiles
              .find(p => p.id === step.profileId)
              .alternativas.map((alt, i) => option(i, alt.agente + ' · ' + alt.modelo + ' · ' + alt.esforco))
              .join('') +
            '</select></label>'
          : ''
      }
      ${['adjust', 'orient', 'retry', 'reassign', 'contest', 'waive'].includes(type) ? `<label>${esc(type === 'contest' ? t('Argumento') : type === 'waive' ? t('Justificativa') : t('Orientação'))}<textarea maxlength="2000" name="note" rows="4" ${['adjust', 'orient', 'contest', 'waive'].includes(type) ? 'required' : ''}></textarea></label>` : ''}
      <div class="lg-actions">${action('dismiss', esc(t('Voltar')), 'lg-secondary')}
      <button class="lg-accent" type="submit">${esc(type === 'wake' ? t('Enviar aviso') : t('Confirmar'))}</button></div></form>`
    dialog.showModal()
  }
  function selectExpert(d, step) {
    return `<label>${esc(t('Novo responsável'))}<select required name="profileId"><option value="">${esc(t('Escolha o perfil'))}</option>
      ${d.profiles
        .filter(p => p.enabled && ![step.profileId, 'orchestrator', 'developer'].includes(p.id))
        .map(p => option(p.id, p.nome))
        .join('')}</select></label>`
  }
  host.oninput = event => {
    if (event.target.id === 'lg-query') {
      query = event.target.value
      const copy = document.createElement('div')
      copy.innerHTML = queueView(latestList, filter, query, Boolean(d.botId), '', { period, result, profiles: d.profiles })
      $('.lg-queue').replaceChildren(...copy.querySelector('.lg-queue').children)
      remember()
    } else if (creating && event.target.closest('#lg-create')) stalePreview()
  }
  host.onkeydown = event => {
    // Enter no pedido atualiza a prévia em vez de quebrar a linha.
    if (event.key === 'Enter' && !event.shiftKey && event.target.matches('#lg-create [name=title]')) {
      event.preventDefault()
      void runPreview()
    }
  }
  host.onchange = event => {
    updateAnswerChoice(event.target)
    if (event.target.closest('[data-branch-preparation], .lg-branch-plan')) updateBranchMode(event.target)
    const fix = event.target.closest('#lg-fix')
    if (fix) fix.querySelector('[type=submit]').disabled = !fix.querySelector('.sp-pick :checked') && !fix.elements.note.value.trim()
  }
  host.onsubmit = event => {
    if (event.target.matches('[data-attach]')) {
      event.preventDefault()
      const repo = event.target.dataset.attach, url = event.target.elements.url.value.trim()
      void lock(() => publish('attach', { repo, url }))
      return
    }
    if (event.target.matches('[data-branch-preparation]')) {
      event.preventDefault()
      const choices = readBranchPreparation(event.target)
      void lock(()=>publish('prepare',{choices}))
      return
    }
    event.preventDefault()
    const data = new FormData(event.target)
    if (event.target.matches('[data-milestone]')) {
      const {milestone:repo,sha} = event.target.dataset
      void lock(() => publish('milestone', {repo,sha,evidence:data.get('evidence')}))
      return
    }
    if (event.target.id === 'lg-answers') {
      event.preventDefault()
      const form = event.target
      void lock(() => publish('answers', {answers:readAnswers(form,job)}))
      return
    }
    if (event.target.id === 'lg-fix') {
      dialog.close()
      void lock(() => publish('fix', { repo:event.target.dataset.repo,
        conflictRepo:event.target.dataset.conflict === 'true' ? event.target.dataset.repo : '',
        versions:JSON.parse(event.target.dataset.versions), threads: data.getAll('thread'), checks: data.getAll('check'), note: data.get('note') }))
    } else if (creating) void runPreview()
    else if (event.target.id === 'lg-confirm') {
      dialog.close()
      void lock(async () => {
        const plan = event.target.querySelector('.lg-branch-plan') ? readBranchPreparation(event.target) : null
        for (const name of ['base', 'mode', 'newBranch', 'existingBranch']) data.delete(name)
        const action = { ...currentAction, ...Object.fromEntries(data), ...(plan ? { hold: true } : {}) }
        if (action.alternative) action.alternative = Number(action.alternative)
        else delete action.alternative
        if (action.type === 'wake') {
          await notifyLead(action)
        } else {
          const result = await request('action', action)
          const refreshed = await load(action.jobId)?.then(() => true, () => false)
          if (disposed) return
          if (plan && refreshed && job?.id === action.jobId && job.gate === 'branches') return void await publish('prepare', { choices: plan })
          const prefix = (refreshed ? t('Ação registrada.') : t('Ação registrada. Atualize a tela para conferir o resultado.')) + ' '
          // Uma entrega cancelada não tem mais o botão “Avisar o Legion”.
          if (result.notice === 'unknown' && result.state === 'cancelled') feedback(prefix + t('Não foi possível confirmar o aviso ao chat. Abra a conversa e peça ao bot para fechar o item.'), true)
          else if (result.notice) noticeFeedback(result.notice, prefix)
          else feedback(prefix + t('Consulte a atividade para acompanhar o resultado.'), !refreshed)
          return
        }
        await load(action.jobId)
      })
    }
  }
  // O menu fecha ao escolher, ao clicar fora e com Esc.
  const menuListeners = new AbortController()
  const closeMenu = event => {
    const menu = $('.ds-menu[open]')
    if (!menu || (event.type === 'keydown' ? event.key !== 'Escape' : event.target.closest?.('.ds-menu > summary'))) return
    menu.open = false
    if (event.type === 'keydown') menu.querySelector('summary').focus()
  }
  for (const type of ['click', 'keydown']) document.addEventListener(type, closeMenu, { signal: menuListeners.signal })
  host.onclick = event => {
    const button = event.target.closest('[data-act]')
    if (!button) return
    const { act, value, step, decision } = button.dataset
    if (act === 'outcome' && job) {
      // O critério abre na própria tela, como uma aba da entrega; as setas trocam de critério sem sair dela.
      const arriving = view !== 'criterion'
      criterion = value
      view = 'criterion'
      selected = card = ''
      draw()
      if (arriving) {
        // A linha tocada some com a lista: a tela começa nas abas, com o foco na volta.
        $('.lg-detail-tabs')?.scrollIntoView({ block: 'start' })
        $('.cr-nav [data-act=criteria]')?.focus({ preventScroll: true })
      }
      return
    }
    if (act === 'criteria' && job) {
      view = 'monitor'
      pactOpen = true
      returning = criterion
      return draw()
    }
    if (act === 'dismiss') return dialog.close()
    if (['documents', 'review'].includes(act) && job) {
      // "Revisar e aprovar" abre o documento que espera a aprovação; as ações ficam junto da leitura.
      const detail = { domainId, jobId: job.id, ...(act === 'review' ? { kind: hasDocument(job, 'spec') ? 'spec' : 'plan' }
        : ['spec', 'plan'].includes(value) ? { kind: value } : value ? { focus: value } : {}) }
      // A especificação abre em uma aba central. Se o Orca não abrir, ela aparece aqui mesmo.
      void request('openDocuments', detail).then(opened => { if (opened !== true) throw new Error('context') })
        .catch(() => { if (!disposed) host.dispatchEvent(new CustomEvent('legion:documents', { detail })) })
      return
    }
    if (act === 'pact' || act === 'plan' || act === 'follow-open') {
      if (act === 'pact') pactOpen = !pactOpen
      else if (act === 'plan') planOpen = !planOpen
      else pullOpen = pullOpen === value ? '' : value
      return draw()
    }
    if (act === 'steps' && job) {
      stepsOpen = !stepsOpen
      draw()
      void Promise.resolve(orca.storage.set(stepsKey, stepsOpen)).catch(() => {})
      return
    }
    void lock(async () => {
      feedback('')
      if (['back', 'open', 'view', 'create'].includes(act)) card = ''
      if (act === 'branches') {
        const panel = $('[data-branches]')
        const inventory = await request('branchOptions',refreshScope())
        if (panel.isConnected) panel.innerHTML = branchPreparationView(job,inventory)
      } else if (act === 'inspect') await publish('inspect')
      else if (act === 'follow-answers') await publish('answers',{resume:value})
      else if (act === 'follow-fix' || act === 'follow-conflict') {
        dialog.innerHTML = fixForm(job, followState(job), value, act === 'follow-conflict')
        dialog.showModal()
      }
      else if (act === 'follow-finish') {
        const follow = followState(job)
        if (['ready', 'merged'].includes(follow?.stage) || button.dataset.sure !== undefined) await publish('finish')
        else {
          // O segundo toque confirma: a entrega termina sem o PR integrado.
          button.dataset.sure = ''
          button.textContent = t('Confirmar: concluir sem merge')
        }
      } else if (act === 'follow-link') await publish('link', { url: value })
      else if (act === 'follow-read') await request('followRefresh', { domainId, jobId: job.id })
      else if (act === 'back') {
        selected = ''
        view = 'monitor'
        await load()
      } else if (act === 'create') {
        showCreate()
      } else if (act === 'ask') await openChat()
      else if (act === 'ask-cancel') {
        chatFailure = null
        draw()
      } else if (act === 'radar-chat') await request('openLeadChat', { domainId, chatId: value })
      else if (act.startsWith('radar-')) {
        const entry = seen.find(row => row.chatId === value)
        if (act === 'radar-create' && entry && !entry.shortened) {
          if (entry.originHome) {
            showCreate({ title: entry.text.slice(0, 160), body: entry.text, ...(entry.stage ? { stage: entry.stage } : {}) })
            radarOrigin = { chatId: value, text: entry.text, at: entry.at }
          } else {
            await request('openLeadChat', { domainId, chatId: value })
            feedback(t('Continue o pedido na conversa original para confirmar o registro.'))
          }
        } else if (act === 'radar-dismiss') {
          if (followChat === value) followChat = null
          radarEpoch++
          seen = seen.filter(row => row !== entry)
          await request('radarDismiss', { domainId, chatId: value })
          draw()
        }
      }
      else if (act === 'copy-branch') await copyText(button, value)
      else if (act === 'answer-copy') await copyText(button, answerText(job, t('Vale atenção')))
      else if (act === 'answer-delivery') {
        const found = answered(job)?.answer?.attention?.[Number(value)]
        if (found) showCreate({ stage: 'entrega', title: (found.request || found.text).replaceAll('`', '').slice(0, 160), repos: job.request.repos,
          description: found.text, source: t('Consulta “{title}”', { title: job.request.title }) })
      }
      else if (act === 'example') showCreate(example(value))
      else if (['start', 'enqueue'].includes(act) && proposal) {
        const result = await request('start', {
          domainId, revision: d.revision, demand: proposal, requestId,
          ...(act === 'start' ? { intent: 'begin' } : {}),
        })
        if (result?.id && radarOrigin) {
          const origin = radarOrigin
          // Saving succeeded. A late response cannot dismiss a newer message.
          radarEpoch++
          await request('radarDismiss', { domainId, chatId: origin.chatId, expectedAt: origin.at }).catch(() => {})
          seen = seen.filter(row => row.chatId !== origin.chatId || row.text !== origin.text || row.at !== origin.at)
          radarOrigin = null
        }
        view = 'monitor'
        await load(result.id)
        if (act === 'start') startFeedback(result.notice, t('Solicitação salva.') + ' ')
        else feedback(t('Solicitação na fila. Use “Avisar o Legion” para chamar o orquestrador.'))
      } else if (act === 'begin') {
        const scope = refreshScope()
        const { status } = await request('beginDelivery', { ...scope, confirmed: true })
        await load(scope.jobId)
        startFeedback(status)
      } else if (act === 'filter') {
        filter = value
        query = ''
        await load()
      } else if (act === 'period' || act === 'result') {
        if (act === 'period') period = value
        else result = value
        await load()
      } else if (act === 'open') {
        view = 'monitor'
        selected = ''
        await load(value)
      } else if (act === 'more') await load('', true)
      else if (['view', 'step', 'role', 'card'].includes(act)) {
        if (act === 'view') view = value
        else if (act === 'step') {
          const node = job.nodes.find(n => n.id === value)
          selected = selected === value || (view === 'monitor' && card === (node?.profileId || 'orchestrator')) ? '' : value
          card = ''
        } else {
          const node = job.nodes.find(n => n.id === selected)
          card = card === value || (node && (node.profileId || 'orchestrator') === value) ? '' : value
          selected = ''
        }
        draw()
        remember()
      } else if (act === 'job-chat' || act === 'row-chat') await request('openLeadChat', { domainId, jobId: act === 'row-chat' ? value : job.id })
      else if (act === 'session')
        await request('openSession', { ...refreshScope(), stepId: step })
      else if (act === 'json' || act === 'markdown') {
        const data = reportFor(job, act)
        await downloadFile('legion-' + job.id + (act === 'json' ? '.json' : '.md'), data)
      } else if (Object.hasOwn(controlNames, act)) await confirmAction(act, step, decision)
      if (['open', 'back', 'create', 'example', 'start', 'enqueue', 'ask', 'answer-delivery'].includes(act)) window.scrollTo(0, 0)
    })
  }
  function followRegistration() {
    if (busy || !registrations.length) return
    // O frame já foi filtrado com o pedido que estava à vista. Apenas a
    // abertura concorrente pode ter identificado a conversa depois do frame.
    const born = registrations.find(entry => !followChat || entry.chatId === followChat)
    registrations = []
    if (!born || job || !canFollow()) return
    view = 'monitor'
    selected = card = ''
    void Promise.resolve(load(born.jobId)).catch(reportError)
  }
  // Mensagens aceleram a leitura. O snapshot da lista recupera um evento perdido.
  function radar(entries, health) {
    if (disposed || !Array.isArray(entries)) return
    radarEpoch++
    if (health) onChatHealth?.(health)
    const chat = preferredChat()
    if (!job && canFollow()) {
      for (const entry of entries) {
        if (entry.state === 'registered' && entry.jobId && (!chat || opening || entry.chatId === chat)) registrations.push(entry)
      }
    }
    seen = entries.filter(entry => entry.state !== 'registered')
    if (seen.length) chatFailure = null
    if (registrations.length && !busy) followRegistration()
    else if (!job && !creating) draw()
  }
  const ready = init().catch(reportError)
  return {
    navigate,
    radar,
    async reconnect() {
      const frame = await request('radarRefresh', { domainId })
      if (!disposed) radar(frame.entries, frame.health)
    },
    async refresh(quiet = false, signal) {
      await ready
      while (reading && !signal?.aborted) await reading.task.catch(() => {})
      if (signal?.aborted || creating || disposed) return
      if (busy || dialog.open) deferred = true
      else return load(job?.id, false, quiet, signal)
    },
    destroy() {
      clearInterval(ticker)
      clearInterval(follower)
      disposed = true
      menuListeners.abort()
      generation++
      reading?.controller.abort()
      graph?.destroy()
      dialog.close()
      publication?.destroy()
      clearTimeout(previewTimer)
      host.onchange = host.oninput = host.onclick = host.onsubmit = host.onkeydown = null
      host.replaceChildren()
    },
  }
}
