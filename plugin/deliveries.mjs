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
const controlNames = {
  approve: 'Aprovar',
  adjust: 'Solicitar ajustes',
  pause: 'Pausar novos despachos',
  resume: 'Retomar',
  cancel: 'Cancelar entrega',
  stop: 'Cancelar etapa',
  retry: 'Repetir etapa',
  reassign: 'Reatribuir',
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

function chatEntry(linked) {
  return `<section class="lg-box" data-key="chat-entry" aria-labelledby="lg-chat-entry-title">
    <h2 id="lg-chat-entry-title">${linked ? 'Inicie no chat do Legion' : 'Vínculo do Legion pendente'}</h2>
    <p class="hint">${linked
      ? 'No Orca, abra o Home do responsável e envie sua consulta, pedido de planejamento ou entrega. O Fluxo acompanha a execução registrada pelo Legion.'
      : 'Vincule um orquestrador em Equipe para iniciar demandas pelo chat.'}</p>
  </section>`
}

function createView(d) {
  return `${back('Entregas')}<h1>Nova entrega</h1>
  <p class="hint">${esc(d.name)} · A simulação não inicia agentes.</p>
  <form class="lg-form" id="lg-create">
    <label>Título<input name="title" required maxlength="160" placeholder="O que precisa ser entregue?"></label>
    <label>Descrição<textarea name="description" rows="3" maxlength="4000"></textarea></label>
    <label>Origem<input name="source" placeholder="Issue, PR ou referência" maxlength="4000"></label>
    <fieldset><legend>Repositórios</legend>${d.repos.map((r, i) => check('repo', r, r, { checked: !i })).join('')}</fieldset>
    <label>Branch ou revisão de referência<input name="base" maxlength="250"></label>
    <label>Até onde avançar?<select name="stage">
      ${option('consulta', 'Responder uma consulta')}<option value="plano" selected>Planejar</option>
      ${option('entrega', 'Entregar com aprovação do plano')}</select></label>
    <label>Critérios de aceite<textarea name="criteria" rows="2" maxlength="4000"></textarea></label>
    <details><summary>Rota e especialistas</summary>
      <label>Rota<select name="routeId">${option('', 'Automática por risco')}${d.routes
        .filter(r => r.version > 0)
        .map(r => option(r.id, r.name + ' · v' + r.version))
        .join('')}</select></label>
      ${
        check('local', 'Ajuste local e reversível') +
        check('integration', 'Integração ou migração') +
        check('critical', 'Risco crítico') +
        check('gap', 'Investigar antes de classificar') +
        check('ux', 'Incluir proposta de UX') +
        check('designReview', 'Exigir parecer visual') +
        check('docs', 'Incluir documentação')
      }
      <h3>Pareceres adicionais</h3>
      ${d.profiles
        .filter(p => p.enabled && p.id !== 'orchestrator')
        .map(p => check('expert', p.nome, p.id))
        .join('')}
    </details>
    <details><summary>Restrições e evidências</summary>
      <label>Limites da demanda<textarea name="constraints" maxlength="4000"></textarea></label>
      <label>Referências para a equipe<textarea name="evidence" maxlength="4000"></textarea></label>
    </details>
    <button class="lg-secondary">Simular estratégia</button>
  </form><div id="lg-preview"></div>`
}

export function readDemand(data) {
  const { repo, expert, ...values } = Object.fromEntries(data)
  return { ...values, repos: data.getAll('repo'), specialists: data.getAll('expert') }
}

export function previewView(plan, d) {
  const labels = { host: 'computador', team: 'equipe', level: 'nível', route: 'rota' }
  const factors = (plan.limitFactors ?? []).map(key => labels[key]).filter(Boolean).join(', ')
  const agents = new Set(plan.nodes.map(n => n.profileId).filter(p => p && p !== 'orchestrator'))
  return `<section class="lg-box">
    <div class="lg-heading"><h2>${esc(plan.route)}</h2><small>Risco ${plan.level} · v${plan.routeVersion}</small></div>
    <p class="hint">${agents.size} especialistas · até ${plan.limit} simultâneos${factors ? ' · Limite por ' + factors : ''}</p>
    ${plan.reclassify ? '<p class="warning">Resolva a lacuna antes de planejar a entrega.</p>' : ''}
    <ol class="lg-waves">${plan.waves.map(group => '<li>' + group.map(id => esc(plan.nodes.find(n => n.id === id).label)).join(' + ') + '</li>').join('')}</ol>
    ${plan.conflicts.length ? '<p class="hint">Recursos compartilhados exigem execução sequencial.</p>' : ''}
    ${
      d.botId
        ? `<p class="hint">O aviso envia o identificador ao chat individual. A implementação exige sua aprovação.</p>
      ${action('start', plan.request.stage === 'consulta' ? 'Solicitar consulta e avisar' : 'Planejar e avisar o Legion', 'primary')}
      ${action('enqueue', 'Apenas salvar na fila', 'lg-secondary')}`
        : '<p class="warning">Vincule o Legion em Equipe para iniciar uma entrega.</p>'
    }</section>`
}

export function queueView(data, filter, query = '', linked = false) {
  const rows = data.items.filter(row =>
    filter === 'decisions'
      ? row.decisions.length
      : filter === 'running'
        ? row.state === 'running'
        : filter === 'blocked'
          ? ['blocked', 'unknown'].includes(row.state)
          : true
  )
  const visible = rows.filter(row => row.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const bar = Object.entries({ all: 'Em aberto', decisions: 'Decisões', closed: 'Histórico' })
    .map(([key, text]) => action('filter', text, '', `data-value="${key}" aria-pressed="${filter === key}"`))
    .join('')
  const queue = visible
    .sort((a, b) => Number(!!b.decisions.length) - Number(!!a.decisions.length))
    .map(row => {
      const focus = row.steps.find(s =>
        ['decision', 'failed', 'blocked', 'unknown', 'running', 'ready'].includes(s.state)
      )
      const done = row.progress?.completed ?? row.steps.filter(s => s.state === 'done').length
      const count = row.progress?.applicable ?? row.steps.length
      return `<button class="lg-delivery" data-act="open" data-value="${esc(row.id)}">
        <span class="lg-heading">${status(row.state)}<time>${stamp(row.updatedAt)}</time></span>
        <b>${esc(row.title)}</b><small>${esc(row.decisions[0] || focus?.label || row.route)}</small>
        <span class="lg-progress"><progress value="${done}" max="${count || 1}"></progress>
        ${done} de ${count} etapas</span></button>`
    })
    .join('')
  const { totals } = data
  const waiting = linked && filter === 'all' && !query && !visible.length
  const emptyTitle = query ? 'Nenhum resultado'
    : waiting ? 'Aguardando uma nova demanda'
    : filter === 'decisions' ? 'Nenhuma decisão nesta página' : 'Nenhuma entrega nesta página'
  return `<div class="lg-heading"><h1>Entregas</h1>${action('create', '+ Nova entrega', 'lg-secondary')}</div>
    ${chatEntry(linked)}
    <div class="lg-totals">${[
      ['decisions', 'Decisões'],
      ['running', 'Em execução'],
      ['blocked', 'Bloqueios'],
    ]
      .map(([key, label]) =>
        action(
          'filter',
          `<strong>${totals[key]}</strong><span>${label}</span>`,
          '',
          `data-value="${key}" aria-pressed="${filter === key}"`
        )
      )
      .join('')}</div>
    <div class="switcher lg-filters">${bar}</div>
    <input id="lg-query" type="search" placeholder="Buscar nesta lista" aria-label="Buscar entrega" value="${esc(query)}">
    <div class="lg-queue">${
      queue ||
      `<div class="lg-empty">
      <span>${icon(waiting ? 'clock' : 'check')}</span><h3>${emptyTitle}</h3>
      <p class="hint">${filter === 'all' && !query ? 'Consulte o Histórico para ver as execuções encerradas.' : 'Confira os outros filtros ou a próxima página.'}</p></div>`
    }</div>
    ${data.next ? action('more', 'Mostrar mais', 'link') : ''}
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
        ? action('retry', 'Repetir', 'lg-secondary', key) +
          (step.type === 'task' && step.access !== 'write' ? action('reassign', 'Reatribuir', 'link', key) : '')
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
    const value = { jobId: job?.id || '', view, card, filter, query, selected, revision: job?.revision || '' }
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
      if (creating) content.innerHTML = createView(d)
      else if (latestList) {
        patchView(content, queueView(latestList, filter, query, Boolean(d.botId)))
        const search = $('#lg-query')
        if (search.value !== query) search.value = query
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
        if (!job.nodes.some(n => n.id === selected)) selected = ''
      } else {
        if (more) {
          data.items = [...new Map([...latestList.items, ...data.items].map(i => [i.id, i])).values()]
          data.paged = true
        }
        if (quiet && !job && JSON.stringify(latestList) === JSON.stringify(data)) return
        latestList = data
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
  function showCreate() {
    generation++
    reading?.controller.abort()
    job = null
    proposal = null
    creating = true
    draw()
  }
  async function navigate(intent) {
    dialog.close()
    card = ''
    if (intent === 'new') return showCreate()
    filter = intent === 'decisions' ? 'decisions' : 'all'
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
    return load()
  }
  async function init() {
    content.innerHTML = '<p class="hint" role="status">Lendo entregas…</p>'
    if (initialView) return navigate(initialView)
    const saved = await orca.storage.get(memoryKey).catch(() => null)
    if (disposed || generation) return
    if (landing === 'decisions') filter = 'decisions'
    if (landing === 'last' && saved) {
      if (Object.hasOwn(tabs, saved.view)) view = saved.view
      if (['decisions', 'running', 'blocked', 'all', 'closed'].includes(saved.filter)) filter = saved.filter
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
    return load()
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
      retry: 'Uma nova tentativa só será liberada se a anterior estiver encerrada.',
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
      ${['adjust', 'orient', 'retry', 'reassign'].includes(type) ? `<label>Orientação<textarea maxlength="2000" name="note" rows="4" ${['adjust', 'orient'].includes(type) ? 'required' : ''}></textarea></label>` : ''}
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
      copy.innerHTML = queueView(latestList, filter, query, Boolean(d.botId))
      $('.lg-queue').replaceChildren(...copy.querySelector('.lg-queue').children)
      remember()
    } else if (creating) {
      proposal = null
      generation++
      $('#lg-preview').replaceChildren()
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
    if (creating) {
      const seq = ++generation
      const demand = readDemand(data)
      void lock(async () => {
        const result = await request('plan', { domainId, demand, revision: d.revision })
        if (seq !== generation || disposed) return
        proposal = demand
        requestId = crypto.randomUUID()
        $('#lg-preview').innerHTML = previewView(result, d)
        $('#lg-preview').scrollIntoView({ block: 'nearest' })
      })
    } else if (event.target.id === 'lg-confirm') {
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
      if (['open', 'back', 'create', 'start', 'enqueue'].includes(act)) window.scrollTo(0, 0)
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
      host.onchange = host.oninput = host.onclick = host.onsubmit = null
      host.replaceChildren()
    },
  }
}
