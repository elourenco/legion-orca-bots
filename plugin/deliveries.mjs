import { mountPublication } from './publication-ui.mjs'
import { branchPreparationView, readBranchPreparation, updateBranchMode } from './branches-ui.mjs'
import { evidenceView } from './evidence.mjs'
import { activityView, captureFeed } from './activity.mjs'
import { showEditReview } from './edit-review.mjs'
import { decisionDetails, stepRole, stepTitle, monitor, clock, tokenDetail } from './monitor.mjs'
import { patchView, esc, icon, request, errorMessage, stamp, duration, time } from './ui.mjs'
import { labels, metrics, reportFor } from './observability.mjs'
import { renderGraph } from './route-editor.mjs'
import { downloadFile } from './settings.mjs'
import { initials } from './team-cards.mjs'

const action = (id, label, kind = '', more = '') =>
  `<button type="button" class="${kind}" data-act="${id}" ${more}>${label}</button>`
const option = (key, label) => `<option value="${esc(key)}">${esc(label)}</option>`
const check = (key, label, value = 'yes', { checked = false, required = false } = {}) => `<label class="lg-toggle">
  <input type="checkbox" name="${key}" value="${esc(value)}"${checked ? ' checked' : ''}${required ? ' required' : ''}>${esc(label)}</label>`
function reviewConfirmation(reviews) {
  if (!reviews?.count) return ''
  const resolved = reviews.count - reviews.open
  const summary = resolved === 1 ? 'Ao aprovar, você confirma a resolução de 1 comentário no chat.'
    : `Ao aprovar, você confirma a resolução de ${resolved} comentários no chat.`
  const label = reviews.open === 1 ? 'Aprovar sem resolver 1 comentário aberto'
    : `Aprovar sem resolver ${reviews.open} comentários abertos`
  return (resolved ? `<p class="hint">${esc(summary)}</p>` : '') +
    (reviews.open ? check('waive', label, 'on', { required: true }) : '')
}

const status = state =>
  `<span class="lg-status" data-status="${esc(state)}"><i></i>${esc(labels[state] || state)}</span>`
const back = label => action('back', '← ' + label, 'link')
const fmt = val => (val == null ? 'Indisponível' : duration(val))
// Pareceres da revisão final que a pessoa pode contestar ou dispensar.
const blindTypes = new Set(['qa', 'review', 'design-review'])
const controlNames = {
  approve: 'Aprovar',
  adjust: 'Solicitar ajustes',
  pause: 'Pausar novos despachos',
  resume: 'Retomar',
  cancel: 'Cancelar entrega',
  stop: 'Cancelar etapa',
  retry: 'Repetir etapa',
  reassign: 'Reatribuir',
  contest: 'Contestar parecer',
  waive: 'Dispensar achado',
  orient: 'Orientar especialista',
  wake: 'Avisar o Legion',
}
const tabs = { monitor: 'Painel', summary: 'Resumo', graph: 'Grafo', activity: 'Atividade', evidence: 'Evidências' }
const intakeLabels = new Map([['consulta', 'Consulta'], ['planejamento', 'Planejamento'], ['entrega', 'Entrega']])
const noticeStatus = new Map([
  ['unknown', 'Não foi possível confirmar o aviso. Confira a conversa e use “Avisar o Legion” para consultar o recibo sem repetir a ação.'],
  ['accepted', 'O Orca aceitou o aviso. Aguarde a resposta do Legion.'],
  ['timed_out', 'O Orca ainda aguarda o resultado do aviso. Confira a conversa para acompanhar.'],
  ['reconciled', 'O aviso está na conversa. Aguarde a resposta do Legion.'],
  ['answered', 'O Legion respondeu na conversa.'],
  ['fenced', 'A sessão do aviso mudou. Confira o Home do responsável.'],
  ['refused', 'O Orca recusou o aviso. Confira a conversa.'],
  ['failed', 'O aviso terminou com falha. Confira a conversa.'],
])
const warningNotice = new Set(['fenced', 'refused', 'failed', 'unproven', 'unknown'])

// Without an orchestrator the shell shows the "Falta 1 passo" notice instead.
function chatEntry(linked) {
  if (!linked) return ''
  return `<section class="lg-box" data-key="chat-entry" aria-labelledby="lg-chat-entry-title">
    <h2 id="lg-chat-entry-title">Inicie no chat do Legion</h2>
    <p class="hint">No Orca, abra o Home do responsável e envie sua consulta, pedido de planejamento ou entrega. O Fluxo acompanha a execução registrada pelo Legion.</p>
  </section>`
}

// Pedidos de exemplo do primeiro uso. A consulta só lê o projeto.
export const examples = {
  consulta: { stage: 'consulta', title: 'Resuma o README e a estrutura do projeto' },
  plano: { stage: 'plano', title: 'Proponha testes automatizados para o fluxo mais usado' },
  entrega: { stage: 'entrega', title: 'Corrija erros de digitação na documentação de instalação' },
}
const stageCopy = [
  ['consulta', 'Consulta', 'Responde em leitura'],
  ['plano', 'Plano', 'Para antes de alterar'],
  ['entrega', 'Entrega', 'Implementa após sua aprovação'],
]
const stageNote = {
  consulta: 'O Legion responde em leitura. Nada é alterado nos projetos.',
  plano: 'O Legion para no plano. Nada é alterado nos projetos.',
  entrega: 'O Legion planeja primeiro. A implementação espera a sua aprovação no Fluxo.',
}
const specialists = d => d.profiles.filter(p => p.enabled && p.id !== 'orchestrator')
// Siglas de duas letras para os papéis padrão; perfis próprios usam as iniciais do nome.
const roleMarks = { orchestrator: 'OR', planner: 'PL', 'product-designer': 'PD', researcher: 'RS', developer: 'DV',
  'qa-engineer': 'QA', reviewer: 'RV', 'technical-writer': 'TW' }
const mark = (id, name) => {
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
    ? `<p class="hint lg-compose-repo">Projeto <b>${esc(d.repos[0])}</b></p><input type="hidden" name="repo" value="${esc(d.repos[0])}">`
    : `<fieldset class="lg-chips"><legend>Projetos</legend>${d.repos.map((r, i) => chip('repo', r, r, !i)).join('')}</fieldset>`
  const experts = specialists(d)
  return `${back('Entregas')}<h1>Nova entrega</h1>
  <p class="hint">${esc(d.name)} · Nada começa até você enviar.</p>
  <form class="lg-form lg-compose" id="lg-create">
    <label>O que precisa?<textarea name="title" required maxlength="160" rows="2"
      placeholder="Ex.: Exportar os pedidos em CSV no portal">${esc(draft.title || '')}</textarea></label>
    <fieldset class="lg-stages"><legend>Até onde o Legion vai?</legend>
      ${stageCopy.map(([value, label, help]) => `<label class="lg-stage">
        <input type="radio" name="stage" value="${value}"${value === stage ? ' checked' : ''}>
        <b>${label}</b><small>${help}</small></label>`).join('')}
    </fieldset>
    ${repos}
    ${experts.length ? `<fieldset class="lg-chips"><legend>Pedir parecer também de</legend>
      ${experts.map(p => chip('expert', p.id, p.nome, false)).join('')}</fieldset>` : ''}
    <details><summary>Mais opções</summary>
      ${
        check('local', 'Ajuste local e reversível') +
        check('integration', 'Integração ou migração') +
        check('critical', 'Risco crítico') +
        check('gap', 'Investigar antes de classificar') +
        check('ux', 'Incluir proposta de UX') +
        check('designReview', 'Exigir parecer visual') +
        check('docs', 'Incluir documentação') +
        check('tests', 'QA automatiza os testes que faltam')
      }
      <label>Rota<select name="routeId">${option('', 'Automática por risco')}${d.routes
        .filter(r => r.version > 0)
        .map(r => option(r.id, r.name + ' · v' + r.version))
        .join('')}</select></label>
      <label>Descrição<textarea name="description" rows="3" maxlength="4000"></textarea></label>
      <label>Critérios de aceite<textarea name="criteria" rows="2" maxlength="4000"></textarea></label>
      <label>Origem<input name="source" placeholder="Issue, PR ou referência" maxlength="4000"></label>
      <label>Branch ou revisão de referência<input name="base" maxlength="250"></label>
      <label>Limites da demanda<textarea name="constraints" maxlength="4000"></textarea></label>
      <label>Referências para a equipe<textarea name="evidence" maxlength="4000"></textarea></label>
      <label>Rótulo de benchmark<input name="experiment" maxlength="80" pattern="[\w .:\-]*" placeholder="Opcional. Agrupa entregas para comparar braços"></label>
    </details>
  </form><div id="lg-preview" aria-live="polite">${previewHint('Descreva o pedido para ver a rota e quem vai trabalhar nele.')}</div>`
}

export const previewHint = text => `<p class="hint lg-preview-hint">${esc(text)}</p>`

export function readDemand(data) {
  const { repo, expert, ...values } = Object.fromEntries(data)
  return { ...values, repos: data.getAll('repo'), specialists: data.getAll('expert') }
}

// Uma coluna por onda da rota: etapas da mesma coluna podem rodar em paralelo.
function miniWaves(plan, d) {
  const visible = n => n && !['start', 'finish'].includes(n.type)
  const waves = plan.waves.map(group => group.map(id => plan.nodes.find(n => n.id === id)).filter(visible)).filter(g => g.length)
  const name = id => d.profiles.find(p => p.id === id)?.nome || id
  return `<div class="lg-mini-waves" role="img" aria-label="${esc(waves.map(g => g.map(n => n.label).join(' e ')).join(', depois '))}">
    ${waves.map((group, i) => (i ? '<i></i>' : '') + `<span>${group.map(n => n.profileId
      ? `<b title="${esc(n.label)}">${esc(mark(n.profileId, name(n.profileId)))}</b>`
      : `<b title="${esc(n.label)}" data-person>${icon('user')}</b>`).join('')}</span>`).join('')}
  </div>`
}

export function previewView(plan, d) {
  const labels = { host: 'computador', team: 'equipe', level: 'nível', route: 'rota' }
  const factors = (plan.limitFactors ?? []).map(key => labels[key]).filter(Boolean).join(', ')
  const agents = [...new Set(plan.nodes.map(n => n.profileId).filter(p => p && p !== 'orchestrator'))]
  const names = agents.map(id => d.profiles.find(p => p.id === id)?.nome || id)
  const stage = plan.request.stage
  return `<section class="lg-box lg-compose-preview">
    <div class="lg-heading"><h2>${esc(plan.route)}</h2><small>Risco ${plan.level} · v${plan.routeVersion}</small></div>
    ${miniWaves(plan, d)}
    <p class="hint">${names.length ? esc(names.join(', ')) : 'Só o orquestrador'} · até ${plan.limit} ao mesmo tempo${factors ? ' · limite por ' + factors : ''}</p>
    ${plan.reclassify ? '<p class="warning">Resolva a lacuna antes de planejar a entrega.</p>' : ''}
    ${(plan.warnings ?? []).map(text => `<p class="warning">${esc(text)}</p>`).join('')}
    ${plan.conflicts.length ? '<p class="hint">Recursos compartilhados exigem execução sequencial.</p>' : ''}
    ${
      d.botId
        ? `<p class="hint">${stageNote[stage] || ''}</p>
      <div class="lg-actions">${action('start', 'Enviar ao chat do bot', 'lg-accent')}
      ${action('enqueue', 'Só salvar na fila', 'link')}</div>`
        : '<p class="warning">Escolha o orquestrador da equipe para iniciar uma entrega. Use o aviso “Falta 1 passo”.</p>'
    }</section>`
}

// Primeiro uso: a equipe acabou de ser ativada e ainda não recebeu pedidos.
export function readyView(d) {
  const team = specialists(d)
  const shown = team.slice(0, 6)
  const bot = d.botName ? ' ' + esc(d.botName) : ''
  return `<section class="lg-box lg-ready" data-key="team-ready" aria-labelledby="lg-ready-title">
    <h2 id="lg-ready-title">Equipe pronta para o primeiro pedido</h2>
    ${team.length ? `<div class="lg-ready-team">${shown.map((p, i) =>
      `<span data-hue="${i % 3}" title="${esc(p.nome)}" style="--i:${i}">${esc(mark(p.id, p.nome))}</span>`).join('')}
      ${team.length > shown.length ? `<span data-more>+${team.length - shown.length}</span>` : ''}</div>
    <p class="hint">${team.length === 1 ? '1 especialista' : team.length + ' especialistas'} · até ${d.settings.parallel} trabalhando ao mesmo tempo</p>` : ''}
    <ol class="lg-ready-steps">
      <li data-done><span>${icon('check')}</span><b>Orquestrador${bot} ativo</b></li>
      <li><span>2</span><div><b>Faça um pedido</b><small>Aqui ou no chat do bot${bot}.</small></div></li>
      <li><span>3</span><div><b>Acompanhe aqui</b><small>Cada etapa, especialista e decisão aparece no Fluxo.</small></div></li>
    </ol>
    <div class="lg-actions">${action('example', 'Testar com uma consulta', 'lg-accent', 'data-value="consulta"')}</div>
    <small class="hint">A consulta só lê o projeto. Você revisa o pedido antes de enviar.</small>
    <h3>Ou comece por um exemplo</h3>
    <div class="lg-examples">${['plano', 'entrega'].map(key => `<button type="button" data-act="example" data-value="${key}">
      <small>${stageCopy.find(([value]) => value === key)[1]}</small><span>${esc(examples[key].title)}</span>${icon('next')}</button>`).join('')}</div>
  </section>`
}

// Agora agrupa o que está aberto pelo que pede de você; o Histórico filtra o que já terminou.
export const periods = { day: ['Hoje', 0], week: ['7 dias', 7], month: ['30 dias', 30], all: ['Tudo', null] }
export const results = { all: 'Todas', done: 'Concluídas', cancelled: 'Canceladas' }
export function periodStart(period, now = Date.now()) {
  const days = periods[period]?.[1]
  if (days == null) return null
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start.getTime() - days * 86400000
}
const groups = [
  ['attention', 'Precisa de você', row => row.decisions.length || ['decision', 'blocked', 'unknown'].includes(row.state)],
  ['running', 'Em andamento', row => ['running', 'paused', 'cancelling', 'starting'].includes(row.state)],
  ['queued', 'Na fila', () => true],
]
const matches = (row, query) => {
  const text = query.trim().toLocaleLowerCase().replace(/^#/, '')
  return !text || row.title.toLocaleLowerCase().includes(text) || (row.item != null && String(row.item) === text)
}

// Estado visual de cada etapa no cartão. `ready` vira "aguarda sessão" quando as vagas acabaram.
function chipState(state, full) {
  if (state === 'done') return 'done'
  if (state === 'running' || state === 'starting' || state === 'stopping') return 'running'
  if (state === 'decision') return 'decision'
  if (['blocked', 'failed', 'unknown'].includes(state)) return 'blocked'
  if (state === 'ready') return full ? 'waiting' : 'ready'
  if (state === 'cancelled') return 'cancelled'
  return 'pending'
}
const chipNames = { done: 'concluída', running: 'rodando', decision: 'sua decisão', blocked: 'bloqueada',
  waiting: 'aguarda sessão', ready: 'pronta', cancelled: 'cancelada', pending: 'aguardando' }
const verbs = { planner: 'planejando', 'product-designer': 'desenhando a proposta', researcher: 'pesquisando',
  developer: 'implementando', 'qa-engineer': 'testando', reviewer: 'revisando', 'technical-writer': 'documentando',
  orchestrator: 'coordenando' }

// Colunas na ordem das ondas da rota; etapas fora das ondas entram no fim, uma por coluna.
function waveColumns(row) {
  const byId = new Map(row.steps.map(step => [step.id, step]))
  const placed = new Set()
  const columns = (row.waves ?? []).map(group => group.map(id => byId.get(id)).filter(Boolean))
    .filter(group => group.length)
  columns.flat().forEach(step => placed.add(step.id))
  for (const step of row.steps) if (!placed.has(step.id)) columns.push([step])
  return columns
}

function deliveryCard(row, { profiles = [], full = false } = {}) {
  const name = id => profiles.find(p => p.id === id)?.nome || id
  const who = step => step.profileId ? name(step.profileId) : stepTitle(step.label)
  const columns = waveColumns(row)
  const states = new Map(row.steps.map(step => [step.id, chipState(step.state, full)]))
  const chips = columns.map((group, index) => {
    const link = index ? `<i class="lg-wlink" data-flow="${group.some(s => states.get(s.id) === 'running') ? 'live'
      : columns[index - 1].every(s => states.get(s.id) === 'done') ? 'done' : 'idle'}"></i>` : ''
    return link + `<span class="lg-wave">${group.map(step => {
      const state = states.get(step.id)
      return `<span class="lg-wchip" data-key="chip-${esc(step.id)}" data-state="${state}"
        title="${esc(who(step) + ' · ' + stepTitle(step.label) + ' · ' + chipNames[state])}">${step.profileId
        ? esc(mark(step.profileId, name(step.profileId))) : icon('user')}</span>`
    }).join('')}</span>`
  }).join('')
  const pick = state => row.steps.filter(step => states.get(step.id) === state)
  const running = pick('running'), waiting = pick('waiting'), blocked = pick('blocked')
  const roles = list => [...new Set(list.map(who))].join(' + ')
  let now = '', cta = ''
  if (row.decisions.length) {
    now = `<b>${esc(row.decisions[0])}</b> · sua decisão`
    cta = action('open', 'Revisar', 'lg-accent', `data-value="${esc(row.id)}"`)
  } else if (['blocked', 'unknown'].includes(row.state) || blocked.length) {
    now = `<b>Bloqueio</b> · ${esc(blocked[0] ? who(blocked[0]) + ': ' + stepTitle(blocked[0].label) : labels[row.state])}`
    cta = action('open', 'Ver bloqueio →', 'link lg-card-link', `data-value="${esc(row.id)}"`)
  } else if (row.state === 'paused') now = '<b>Pausada</b> · nenhum despacho novo'
  else if (running.length) {
    const single = running.length === 1 && running[0].profileId
    now = `<b>${esc(roles(running))}</b> ${running.length > 1 ? 'em paralelo' : single ? verbs[running[0].profileId] || 'em execução' : 'em execução'}`
    if (waiting.length) now += ` · ${esc(roles(waiting))} aguarda sessão`
  } else if (waiting.length || (row.state === 'queued' && full)) now = 'Aguarda sessão livre'
  else if (row.state === 'queued') now = 'Aguarda o início pelo Legion'
  else now = esc(row.route)
  const done = row.progress?.completed ?? row.steps.filter(s => s.state === 'done').length
  const count = row.progress?.applicable ?? row.steps.length
  return `<article class="lg-card" data-key="row-${esc(row.id)}" data-state="${esc(row.state)}">
    <button type="button" class="lg-card-head" data-act="open" data-value="${esc(row.id)}">
      <span class="lg-heading">${status(row.state)}<time>${row.item != null ? '#' + row.item + ' · ' : ''}${stamp(row.updatedAt)}</time></span>
      <b>${esc(row.title)}</b><small>${esc(row.route)}</small>
    </button>
    ${columns.length ? `<div class="lg-waves" role="img" aria-label="${esc(columns.map(group =>
      group.map(step => who(step) + ' ' + chipNames[states.get(step.id)]).join(' e ')).join(', depois '))}">${chips}</div>` : ''}
    <p class="lg-card-now">${now}</p>
    ${cta ? `<div class="lg-card-cta">${cta}</div>` : ''}
    <div class="lg-card-bar" role="progressbar" aria-label="${done} de ${count} etapas" aria-valuemin="0" aria-valuemax="${count || 1}" aria-valuenow="${done}">
      <i style="width:${count ? Math.round(done / count * 100) : 0}%"></i></div>
  </article>`
}

// Anima a troca da lista: cartões deslizam do lugar antigo (FLIP), novos entram, os que saem
// somem no lugar onde estavam e etapas que mudaram de estado pulsam. Sem movimento, só troca.
export function animateList(root, apply) {
  const still = typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches
  const cards = () => [...root.querySelectorAll('.lg-card[data-key]')]
  if (still || !root.querySelector('.lg-card')) return apply()
  const before = new Map(cards().map(el => [el.dataset.key, { el, rect: el.getBoundingClientRect() }]))
  const chips = new Map([...root.querySelectorAll('.lg-card .lg-wchip')].map(chip =>
    [chip.closest('.lg-card').dataset.key + chip.dataset.key, chip.dataset.state]))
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
  for (const chip of root.querySelectorAll('.lg-card .lg-wchip')) {
    const previous = chips.get(chip.closest('.lg-card').dataset.key + chip.dataset.key)
    if (previous && previous !== chip.dataset.state)
      chip.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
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
    .map(step => ({ key: row.id + '-' + step.id, mark: step.profileId ? mark(step.profileId, profiles.find(p => p.id === step.profileId)?.nome || step.profileId) : 'OR',
      text: (row.item != null ? '#' + row.item + ' ' : '') + row.title })))
  const others = Math.max(0, sessions.used - sessions.team)
  const slots = []
  for (const s of ours.slice(0, sessions.limit)) slots.push(`<div class="lg-slot" data-key="slot-${esc(s.key)}" data-busy="true">
    <b>${esc(s.mark)}</b><span>${esc(s.text)}</span></div>`)
  // Sessões desta equipe ainda sem etapa rodando na lista (iniciando ou encerrando).
  for (let i = 0; i < sessions.team - ours.length && slots.length < sessions.limit; i++)
    slots.push(`<div class="lg-slot" data-key="slot-team-${i}" data-busy="true"><span>Esta equipe</span></div>`)
  for (let i = 0; i < others && slots.length < sessions.limit; i++) slots.push(`<div class="lg-slot" data-key="slot-other-${i}" data-busy="other"><span>Outra equipe</span></div>`)
  for (let i = 0; slots.length < sessions.limit; i++) slots.push(`<div class="lg-slot" data-key="slot-free-${i}"><span>Livre</span></div>`)
  const used = Math.min(sessions.limit, Math.max(sessions.used, ours.length))
  const note = full ? (sessions.team >= sessions.teamLimit && sessions.used < sessions.limit ? ' · limite da equipe' : ' · no limite') : ''
  return `<section class="lg-sessions" data-key="sessions" aria-label="Sessões do computador">
    <header><b>Sessões do computador</b><small>${used} de ${sessions.limit} em uso${note}</small></header>
    <div class="lg-slots">${slots.join('')}</div></section>`
}

function historyRow(row) {
  const took = row.createdAt && row.updatedAt >= row.createdAt ? duration(row.updatedAt - row.createdAt) : ''
  return `<button class="lg-delivery lg-history-row" data-act="open" data-value="${esc(row.id)}" data-key="row-${esc(row.id)}">
    <span class="lg-heading">${status(row.state)}<time>${row.item != null ? '#' + row.item + ' · ' : ''}${time(row.updatedAt)}</time></span>
    <b>${esc(row.title)}</b><small>${esc([row.route, took && 'durou ' + took].filter(Boolean).join(' · '))}</small></button>`
}

function dayLabel(at, now = Date.now()) {
  const day = new Date(at).setHours(0, 0, 0, 0)
  const today = new Date(now).setHours(0, 0, 0, 0)
  if (day === today) return 'Hoje'
  if (day === today - 86400000) return 'Ontem'
  return new Date(at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })
}

const chips = (act, entries, current, label) => `<div class="lg-chipbar" role="group" aria-label="${label}">${entries
  .map(([key, text]) => action(act, esc(text), '', `data-value="${key}" aria-pressed="${current === key}"`)).join('')}</div>`

export function queueView(data, filter, query = '', linked = false, ready = '', { period = 'week', result = 'all', profiles = [] } = {}) {
  const history = filter === 'closed'
  const visible = data.items.filter(row => matches(row, query))
  const heading = `<div class="lg-heading"><h1>Entregas</h1>${action('create', '+ Nova entrega', 'lg-secondary')}</div>`
  if (ready && linked && !history && !query && !data.items.length) return heading + ready +
    '<p class="hint lg-ready-wait" role="status">Conferindo o orquestrador…</p>' +
    '<p class="hint lg-ready-later">Depois de ativar o orquestrador, o primeiro pedido começa por aqui.</p>'
  const modes = `<div class="switcher lg-filters lg-modes">${[['all', 'Agora'], ['closed', 'Histórico']]
    .map(([key, text]) => action('filter', text, '', `data-value="${key}" aria-pressed="${filter === key}"`)).join('')}</div>`
  const search = history || query || data.items.length > 6
    ? `<input id="lg-query" type="search" placeholder="${history ? 'Buscar por título ou #item' : 'Buscar nas abertas'}"
      aria-label="Buscar entrega" value="${esc(query)}">` : ''
  const { totals, sessions } = data
  const full = Boolean(sessions && (sessions.used >= sessions.limit || sessions.team >= sessions.teamLimit))
  let body
  if (history) {
    const days = new Map()
    for (const row of visible) {
      const label = dayLabel(row.updatedAt)
      if (!days.has(label)) days.set(label, [])
      days.get(label).push(row)
    }
    body = [...days].map(([label, rows]) => `<section class="lg-group" data-key="day-${esc(label)}">
      <h2>${esc(label)} <output>${rows.length}</output></h2>${rows.map(historyRow).join('')}</section>`).join('')
  } else {
    const placed = new Set()
    body = groups.map(([key, label, test]) => {
      const rows = visible.filter(row => !placed.has(row.id) && test(row))
      rows.forEach(row => placed.add(row.id))
      return rows.length ? `<section class="lg-group" id="lg-group-${key}" data-group="${key}" data-key="group-${key}">
        <h2>${label} <output>${rows.length}</output></h2><div class="lg-cards">${rows.map(row => deliveryCard(row, { profiles, full })).join('')}</div></section>` : ''
    }).join('')
  }
  const waiting = linked && !history && !query && !visible.length
  const emptyTitle = query ? 'Nenhum resultado'
    : waiting ? 'Aguardando uma nova demanda'
    : history ? 'Nenhuma entrega encerrada neste período' : 'Nenhuma entrega aberta'
  const emptyHint = query ? 'Confira a busca ou os outros filtros.'
    : history ? 'Escolha outro período ou resultado.' : 'Consulte o Histórico para ver as execuções encerradas.'
  return `${heading}
    ${history ? '' : chatEntry(linked && !data.items.length)}
    ${modes}
    ${history ? chips('period', Object.entries(periods).map(([key, [text]]) => [key, text]), period, 'Período') +
      chips('result', Object.entries(results), result, 'Resultado') : `<div class="lg-totals">${[
      ['decisions', 'Decisões', 'attention'],
      ['running', 'Em execução', 'running'],
      ['blocked', 'Bloqueios', 'attention'],
    ].map(([key, label, group]) => action('jump', `<strong>${totals[key]}</strong><span>${label}</span>`, '',
      `data-value="${group}" data-total="${key}" data-hot="${totals[key] > 0}"${totals[key] ? '' : ' disabled'}`)).join('')}</div>
`}
    ${search}
    <div class="lg-queue">${
      body ||
      `<div class="lg-empty">
      <span>${icon(waiting ? 'clock' : 'check')}</span><h3>${emptyTitle}</h3>
      <p class="hint">${emptyHint}</p></div>`
    }</div>
    ${data.next ? action('more', 'Mostrar mais', 'link') : ''}
    ${!history && data.items.length ? sessionsView(data, profiles, full) : ''}
    <footer>${data.done} concluídas nas últimas 24 h <small>${time(Date.now())}</small></footer>`
}

function detailHeader(job, view) {
  const active = !['cancelled', 'done', 'cancelling'].includes(job.state)
  const intake = intakeLabels.get(job.intake?.kind)
  const gaps = job.intake?.gaps ?? []
  return `<div class="lg-heading">${back('Entregas')}<div class="lg-actions">
      ${job.documents?.revision ? action('documents', 'Documentos', 'link') : ''}${action('chat', 'Conversa ' + icon('chat'), 'link')}
    </div></div>
    <div class="lg-title">${status(job.state)}<h1>${esc(job.request.title)}</h1>
      ${intake ? `<p class="hint" data-intake-kind>${intake} pelo chat</p>` : ''}
      <p class="hint">${esc(job.route)} · ${esc(job.request.repos.join(' · '))} · v${job.version}</p></div>
    ${job.branchReady ? '<details class="lg-box"><summary>Branches da entrega</summary>' +
      Object.entries(job.branchBindings).map(([repo,b])=>`<p><strong>${esc(repo)}</strong> · <code>${esc(b.branch)} → ${esc(b.base)}</code></p>`).join('')+'</details>' : ''}
    ${intake && gaps.length ? `<section class="lg-box" data-key="intake-gaps">
      <h2>Informações solicitadas no chat</h2>
      <ul class="lg-waves">${gaps.map(gap => `<li class="lg-pre">${esc(gap)}</li>`).join('')}</ul>
    </section>` : ''}
    <div class="lg-actions">
      ${active ? action(job.state === 'paused' ? 'resume' : 'pause', job.state === 'paused' ? 'Retomar' : 'Pausar', 'lg-secondary') : ''}
      ${active ? action('cancel', 'Cancelar', 'link danger') : ''}
      ${!['cancelled', 'done'].includes(job.state) ? action('wake', 'Avisar o Legion', 'link') : ''}
    </div>
    <div class="switcher lg-filters">${Object.entries(job.publication ? {...tabs,publication:job.publication.phase === "review" ? "Code review" : "Publicação"} : tabs)
      .map(([key, text]) => action('view', text, '', `data-value="${key}" aria-pressed="${view === key}"`))
      .join('')}</div>`
}

function decisions(job) {
  return job.decisions
    .filter(d => d.state === 'open')
    .map(d => {
      const at = `data-decision="${esc(d.id)}" data-step="${esc(d.stepId)}"`
      return `<section class="lg-box lg-decision" data-key="decision-${esc(d.id)}"><strong>${esc(d.question)}</strong>
      <small>${d.documentRevision ? 'Especificação e plano v' + esc(d.documentRevision) : 'Decisão'} · ${stamp(d.at)}</small>
      ${decisionDetails(d)}
      <div class="lg-actions">${action('approve', d.type === 'edits' ? 'Revisar arquivos' : 'Revisar e aprovar', 'lg-accent', at)}
      ${action('adjust', 'Pedir ajustes', 'link', at)}</div></section>`
    })
    .join('')
}

function attemptSummary(attempts) {
  if (!attempts.length) return ''
  const rows = attempts.map((a, index) => {
    const usage = Object.entries(metrics).filter(([key]) => Number.isSafeInteger(a.metrics?.[key]))
      .map(([key, name]) => `${name} ${a.metrics[key].toLocaleString('pt-BR')}`)
    const info = [a.provider || 'Legion', a.model, a.end != null && a.start != null ? fmt(a.end - a.start) : null]
    return `<div data-key="attempt-${esc(a.id || index)}">
      <div class="lg-heading"><b>Tentativa ${index + 1}</b>${status(a.state)}</div>
      <small>${esc(info.filter(Boolean).join(' · '))}</small>
      ${usage.length ? `<small>${esc(usage.join(' · '))}</small>` : ''}
    </div>`
  })
  return `<details class="lg-attempts"><summary>${attempts.length === 1 ? '1 tentativa' : attempts.length + ' tentativas'}</summary>${rows.join('')}</details>`
}

function stepDetail(step, job, observed, inline = false) {
  if (!step) return ''
  const attempt = step.attempts.at(-1)
  const key = `data-step="${esc(step.id)}"`
  const facts = [
    ['Depende de', step.deps.map(id => job.nodes.find(n => n.id === id)?.label).filter(Boolean).map(stepTitle)],
    ['Entradas', step.inputs],
    ['Resultados esperados', step.outputs],
  ].filter(([, values]) => values?.length)
  return `<section class="lg-detail-step ${observed || inline ? '' : 'lg-box'}" data-key="step-${esc(step.id)}">
    ${inline ? '' : `<div class="lg-heading"><h3>${esc(observed ? stepTitle(step.label) : step.label)}</h3>${status(step.state)}</div>`}
    <small class="${inline ? 'lg-mode' : 'lg-access'}">${esc(step.access === 'write' ? 'Escrita autorizável' : 'Leitura')}${step.repo ? ' · ' + esc(step.repo) : ''}</small>
    ${facts.length ? `<dl class="lg-facts">${facts.map(([label, values]) =>
      `<div><dt>${label}</dt><dd>${values.map(esc).join(' · ')}</dd></div>`).join('')}</dl>` : ''}
    ${step.result ? `${inline ? '<b class="lg-result-title">Resultado da etapa</b>' : ''}<p class="lg-pre">${esc(step.result.summary)}</p>` : ''}
    ${inline ? attemptSummary(step.attempts) : `
    ${attempt ? `<small>${esc([attempt.provider || 'Legion', attempt.model].filter(Boolean).join(' · '))} · ${fmt(observed ? observed.at(-1)?.duration : attempt.end ? attempt.end - attempt.start : null)}</small>` : ''}
    ${(observed || step.attempts).map((a, i) => `<p data-key="attempt-${esc(a.id || i)}"><small>Tentativa ${i + 1} · ${esc(labels[a.status || a.state] || a.status || a.state)} · ${tokenDetail(a.metrics)}</small></p>`).join('')}`}
    ${attempt?.attention ? '<p class="warning">O Orca aguarda sua resposta na sessão.</p>' : ''}
    <div class="lg-actions">
    ${attempt?.dispatchId ? action('session', 'Abrir sessão', 'link', key) : ''}
    ${step.state === 'running' ? action('orient', 'Orientar', 'link', key) : ''}
    ${['unknown', 'running', 'starting', 'ready'].includes(step.state) && step.profileId ? action('stop', 'Cancelar etapa', 'link danger', key) : ''}
    ${
      ['failed', 'blocked', 'cancelled'].includes(step.state) && !['done', 'cancelled'].includes(job.state)
        ? action('retry', step.result?.outcome === 'rejected' ? 'Corrigir' : 'Repetir', 'lg-secondary', key) +
          (step.type === 'task' && step.access !== 'write' ? action('reassign', 'Reatribuir', 'link', key) : '')
        : ''
    }
    ${
      step.state === 'blocked' && step.result?.outcome === 'rejected' && blindTypes.has(step.type) &&
      job.revision && step.result.revision === job.revision && !['done', 'cancelled'].includes(job.state)
        ? (step.contest?.revision === job.revision ? '' : action('contest', 'Contestar', 'link', key)) +
          action('waive', 'Dispensar achado', 'link danger', key)
        : ''
    }
    </div></section>`
}

function summaryView(job, selected) {
  return (
    decisions(job) +
    `<details class="lg-info lg-scope"><summary>Escopo e aceite</summary>${Object.entries({
      Objetivo: job.request.description,
      Origem: job.request.source,
      Base: job.request.base,
      Aceite: job.request.criteria,
      Restrições: job.request.constraints,
      Referências: job.request.evidence,
    })
      .filter(([, v]) => v)
      .map(([k, v]) => `<p class="lg-pre"><b>${k}</b>${esc(v)}</p>`)
      .join('')}
    <p class="hint">Configuração v${job.domainRevision} · Rota v${job.routeVersion}</p>
    <p class="hint">Se o aviso automático não estiver disponível, envie o comando abaixo ao Legion no chat individual.</p>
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

export function mountDeliveries(host, { domain: d, landing, onTeam, feedback, automatic, initialView, restored, onSync, onInvalidated }) {
  const domainId = d.id
  const memoryKey = 'delivery-' + domainId
  // Some quando a equipe recebe o primeiro pedido; vale para as próximas aberturas.
  const usedKey = 'team-used-' + domainId
  let fresh = false,
    draft = {},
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
    busy = false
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
        if (!disposed) feedback('Não foi possível salvar a visualização.')
      })
  }
  const refreshScope = () => ({ domainId, jobId: job.id, version: job.version })
  async function notifyLead(input, prefix = '') {
    const { status } = await request('notifyLead', input)
    noticeFeedback(status, prefix)
  }
  function noticeFeedback(status, prefix) {
    feedback(prefix + (noticeStatus.get(status) || 'Confira a conversa. A resposta ao aviso ainda não foi comprovada.'),
      warningNotice.has(status))
  }
  let ticker, publication, pubElement
  function gateView() {
    if (!job || job.state !== 'decision') return ''
    if (job.gate === 'branches') return '<section class="lg-box" data-branches data-owned data-key="branches-'+job.version+'">'+
      action('branches','Escolher branches e worktrees','lg-accent')+'</section>'
    if (job.gate === 'publication' && !job.publication)
      return '<section class="lg-box">'+action('inspect','Revisar diff final','lg-accent')+'</section>'
    return ''
  }

  async function publish(action,payload={}) {
    if (action === 'link') {
      if (!job.publication.repos.some(r=>r.receipt?.url === payload.url)) throw new Error('binding')
      return orca.shell.openExternal(payload.url)
    }
    const scope = refreshScope()
    try {
      const result = await request('publication',{...scope,action,payload,confirmed:true})
      if (result?.status) noticeFeedback(result.status,action === 'pr' ? 'PRs criados. ' : '')
    } finally {
      if (!disposed && job?.id === scope.jobId && action !== 'diff') await load(scope.jobId)
    }
    return job
  }
  async function command(action,payload) {
    if (busy || disposed) throw new Error('Aguarde a operação atual.')
    busy = true
    try { return await publish(action,payload) }
    catch (e) { throw new Error(errorMessage(e)) }
    finally { busy = false; flushDeferred() }
  }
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
    if (!job) {
      if (creating) {
        content.innerHTML = createView(d, draft)
        if (draft.title) runPreview()
      } else if (latestList) {
        const html = queueView(latestList, filter, query, Boolean(d.botId), fresh ? readyView(d) : '', { period, result, profiles: d.profiles })
        animateList(content, () => patchView(content, html))
        const search = $('#lg-query')
        if (search && search.value !== query) search.value = query
      }
      return
    }
    const focus = job.nodes.find(n => n.id === selected)
    const body = {
      publication: () => '<div data-publication data-owned></div>',
      monitor: () => monitor(job, selected, card, stepDetail, decisions),
      summary: () => summaryView(job, selected),
      activity: () => activityView(job),
      graph: () => `<div data-execution-graph data-owned></div><div data-inspection>${stepDetail(focus, job)}</div>`,
      evidence: () => evidenceView(job),
    }
    const html = detailHeader(job, view) + gateView() + `<div data-key="${esc(job.id)}-${view}">${body[view]()}</div>`
    const restoreFeed = (view === 'activity' || view === 'evidence') && captureFeed(content)
    patchView(content, html)
    if (view === 'publication') {
      const element = $('[data-publication]')
      if (element !== pubElement) {
        publication?.destroy()
        pubElement = element
        publication = mountPublication(element,{getJob:()=>job,command,nativeDiff:true})
      } else publication.update(job)
    }
    if (restoreFeed) restoreFeed()
    // Preserve the outgoing body only until its collapse finishes.
    const closing = $('.lg-extra[inert]')
    if (closing?.firstElementChild) {
      const clear = () => { if (closing.inert) closing.replaceChildren() }
      const motion = closing.getAnimations().find(a => a.transitionProperty === 'grid-template-rows')
      if (motion) motion.onfinish = clear
      else clear()
    }
    if (view === 'monitor' && !['done', 'cancelled'].includes(job.state)) {
      const elapsed = $('[data-act=card][data-value=time] b')
      ticker = setInterval(() => {
        if (automatic()) elapsed.textContent = clock(Math.max(0, Date.now() - job.createdAt))
      }, 1000)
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
  const canRead = quiet => !disposed && (!quiet || (
    !busy && !dialog.open && !creating && automatic() && (job || (!latestList?.paged && filter !== 'closed'))
  ))

  function flushDeferred() {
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
    const params = id ? { domainId, jobId: id } : {
      domainId, closed: filter === 'closed', before: more ? latestList?.next : null,
      ...(filter === 'closed' ? { since: periodStart(period), result } : {}),
    }
    const task = (async () => {
      if (previous) await previous.task.catch(() => {})
      if (obsolete()) return
      const data = await request(id ? 'delivery' : 'deliveries', params, signal)
      if (obsolete()) return
      onSync?.()
      if (id) {
        if (job?.id === id && job.version >= data.version) return
        if (job?.id === id && job.state === 'queued' && data.state !== 'queued') feedback('')
        if (job?.id !== id && job) selected = ''
        if (data.publication && (!job?.publication || job.id !== id)) view = 'publication'
        job = data
        markUsed()
        if (!job.nodes.some(n => n.id === selected)) selected = ''
      } else {
        if (more) {
          data.items = [...new Map([...latestList.items, ...data.items].map(i => [i.id, i])).values()]
          data.paged = true
        }
        if (quiet && !job && JSON.stringify(latestList) === JSON.stringify(data)) return
        latestList = data
        if (data.items.length || data.done) markUsed()
        job = null
      }
      creating = false
      draw()
      if (!quiet) remember()
    })().catch(error => {
      if (!obsolete()) throw error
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
  function showCreate(prefill = {}) {
    generation++
    reading?.controller.abort()
    clearTimeout(previewTimer)
    previewSeq++
    job = null
    proposal = null
    draft = prefill
    creating = true
    draw()
    if (prefill.title) $('#lg-create [name=title]')?.focus({ preventScroll: true })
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
    if (!demand.title?.trim()) return settle(previewHint('Descreva o pedido para ver a rota e quem vai trabalhar nele.'))
    if (!demand.repos.length) return settle(previewHint('Escolha ao menos um projeto.'))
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
        if (button) button.focus()
        else feedback('Esta decisão já não está aberta.', true)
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
    section.querySelector('.lg-delivery')?.focus({ preventScroll: true })
  }
  async function init() {
    content.innerHTML = '<p class="hint" role="status">Lendo entregas…</p>'
    fresh = Boolean(d.botId) && !(await Promise.resolve(orca.storage.get(usedKey)).catch(() => true))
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
      pause: 'Os especialistas ativos podem terminar. Nenhum novo despacho será liberado.',
      resume: 'O Legion confere dependências e a revisão antes de continuar.',
      stop: 'O encerramento exige confirmação do Orca. A worktree será preservada.',
      cancel: 'O Legion vai solicitar a parada das sessões ativas e bloquear novos despachos.',
      approve:
        'Esta decisão vale somente para o escopo exibido. Publicação e operações externas exigem autorizações próprias.',
      wake: 'Enviar ao chat individual um aviso com o identificador desta entrega e a versão atual. O aviso não aprova nenhuma ação.',
      retry: 'Uma nova tentativa só será liberada se a anterior estiver encerrada. Em um parecer reprovado, a correção volta ao responsável com os achados da rodada.',
      contest:
        'O mesmo especialista reavalia o achado na mesma revisão, com o seu argumento. Vale uma contestação por parecer e revisão.',
      waive:
        'Você aceita o risco deste achado. A justificativa fica registrada nas evidências e libera a verificação final sem retrabalho.',
    }
    const reviews = type === 'approve' && step?.type === 'approval'
      ? await request('approvalReviews',pending) : null
    if (reviews) pending.reviewSnapshot = reviews.snapshot
    const edits =
      decision?.type === 'edits' && type === 'approve' ? await request('proposedEdits', pending) : []
    if (disposed || seq !== generation || job?.id !== pending.jobId || job.version !== pending.version) return
    currentAction = pending
    if (decision?.type === 'edits' && type === 'approve') {
      if (!edits.length) throw new Error('changed')
      return showEditReview(dialog, job, step, edits)
    }
    dialog.innerHTML = `<form class="lg-form" id="lg-confirm">
      <h2>${controlNames[type]}</h2>
      <p>${esc(d.name)} · ${esc(job.request.title)} · v${job.version}</p>
      ${step ? `<b>${esc(step.label)}</b>` : ''}
      ${
        decision
          ? `<p class="hint">${esc(job.route)} · ${esc(job.request.repos.join(', '))} · ${decision.documentRevision ? 'Documentos v' + esc(decision.documentRevision) : 'Proposta'}</p>
        ${decisionDetails(decision)}`
          : ''
      }
      ${reviewConfirmation(reviews)}
      ${extra[type] ? `<p class="hint">${extra[type]}</p>` : ''}
      ${type === 'reassign' ? selectExpert(d, step) : ''}
      ${
        type === 'retry' &&
        step?.state === 'failed' &&
        d.settings.modelFallback === 'ask' &&
        d.revision === job.domainRevision &&
        d.profiles.find(p => p.id === step.profileId)?.alternativas?.length
          ? '<label>Modelo desta tentativa<select name="alternative">' +
            option('', 'Manter o modelo') +
            d.profiles
              .find(p => p.id === step.profileId)
              .alternativas.map((alt, i) => option(i, alt.agente + ' · ' + alt.modelo + ' · ' + alt.esforco))
              .join('') +
            '</select></label>'
          : ''
      }
      ${['adjust', 'orient', 'retry', 'reassign', 'contest', 'waive'].includes(type) ? `<label>${type === 'contest' ? 'Argumento' : type === 'waive' ? 'Justificativa' : 'Orientação'}<textarea maxlength="2000" name="note" rows="4" ${['adjust', 'orient', 'contest', 'waive'].includes(type) ? 'required' : ''}></textarea></label>` : ''}
      <div class="lg-actions">${action('dismiss', 'Voltar', 'lg-secondary')}
      <button class="lg-accent" type="submit">${type === 'wake' ? 'Enviar aviso' : 'Confirmar'}</button></div></form>`
    dialog.showModal()
  }
  function selectExpert(d, step) {
    return `<label>Novo responsável<select required name="profileId"><option value="">Escolha o perfil</option>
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
    if (event.target.closest('[data-branch-preparation]')) updateBranchMode(event.target)
  }
  host.onsubmit = event => {
    if (event.target.matches('[data-branch-preparation]')) {
      event.preventDefault()
      const choices = readBranchPreparation(event.target)
      void lock(()=>publish('prepare',{choices}))
      return
    }
    event.preventDefault()
    const data = new FormData(event.target)
    if (creating) void runPreview()
    else if (event.target.id === 'lg-confirm') {
      dialog.close()
      void lock(async () => {
        const action = { ...currentAction, ...Object.fromEntries(data) }
        if (action.alternative) action.alternative = Number(action.alternative)
        else delete action.alternative
        if (action.type === 'wake') {
          await notifyLead(action)
        } else {
          const result = await request('action', action)
          const refreshed = await load(action.jobId)?.then(() => true, () => false)
          if (disposed) return
          const prefix = refreshed ? 'Ação registrada. ' : 'Ação registrada. Atualize a tela para conferir o resultado. '
          if (result.notice) noticeFeedback(result.notice, prefix)
          else feedback(prefix + 'Consulte a atividade para acompanhar o resultado.', !refreshed)
          return
        }
        await load(action.jobId)
      })
    }
  }
  host.onclick = event => {
    const button = event.target.closest('[data-act]')
    if (!button) return
    const { act, value, step, decision } = button.dataset
    if (act === 'dismiss') return dialog.close()
    if (act === 'documents' && job) {
      host.dispatchEvent(new CustomEvent('legion:documents', { detail: { domainId, jobId: job.id } }))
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
      else if (act === 'back') {
        selected = ''
        view = 'monitor'
        await load()
      } else if (act === 'create') showCreate()
      else if (act === 'example') showCreate(examples[value] ?? {})
      else if (['start', 'enqueue'].includes(act) && proposal) {
        const result = await request('start', { domainId, revision: d.revision, demand: proposal, requestId })
        view = 'monitor'
        await load(result.id)
        if (act === 'start') {
          try {
            await notifyLead({ domainId, jobId: result.id, version: result.version, confirmed: true }, 'Solicitação salva. ')
          } catch {
            feedback(
              'A entrega está salva. Não foi possível confirmar o aviso. Confira a conversa antes de tentar novamente.',
              true
            )
          }
        } else feedback('Solicitação na fila. Use “Avisar o Legion” para chamar o orquestrador.')
      } else if (act === 'filter') {
        filter = value
        query = ''
        await load()
      } else if (act === 'period' || act === 'result') {
        if (act === 'period') period = value
        else result = value
        await load()
      } else if (act === 'jump') {
        jump(value)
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
      } else if (act === 'chat' || act === 'session')
        await request('openSession', { ...refreshScope(), stepId: step })
      else if (act === 'json' || act === 'markdown') {
        const data = reportFor(job, act)
        await downloadFile('legion-' + job.id + (act === 'json' ? '.json' : '.md'), data)
      } else if (Object.hasOwn(controlNames, act)) await confirmAction(act, step, decision)
      if (['open', 'back', 'create', 'example', 'start', 'enqueue'].includes(act)) window.scrollTo(0, 0)
    })
  }
  const ready = init().catch(reportError)
  return {
    navigate,
    async refresh(quiet = false, signal) {
      await ready
      while (reading && !signal?.aborted) await reading.task.catch(() => {})
      if (signal?.aborted || creating || disposed) return
      if (quiet && (busy || dialog.open)) deferred = true
      else return load(job?.id, false, quiet, signal)
    },
    destroy() {
      clearInterval(ticker)
      disposed = true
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
