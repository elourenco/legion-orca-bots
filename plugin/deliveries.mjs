import { esc, icon, request, errorMessage, stamp, duration, time } from './ui.mjs'
import { labels, metrics, performanceOf, reportFor } from './observability.mjs'
import { renderGraph } from './route-editor.mjs'
import { downloadFile } from './settings.mjs'

const action = (id, label, kind = '', more = '') =>
  `<button type="button" class="${kind}" data-act="${id}" ${more}>${label}</button>`
const option = (key, label) => `<option value="${esc(key)}">${esc(label)}</option>`
const check = (key, label, value = 'yes', checked = false) => `<label class="lg-toggle">
  <input type="checkbox" name="${key}" value="${esc(value)}" ${checked ? 'checked' : ''}>${esc(label)}</label>`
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
const tabs = { summary: 'Resumo', graph: 'Grafo', activity: 'Atividade', evidence: 'Evidências' }

function createView(d) {
  return `${back('Entregas')}<h1>Nova entrega</h1>
  <p class="hint">${esc(d.name)} · A simulação não inicia agentes.</p>
  <form class="lg-form" id="lg-create">
    <label>Título<input name="title" required maxlength="160" placeholder="O que precisa ser entregue?"></label>
    <label>Descrição<textarea name="description" rows="3" maxlength="4000"></textarea></label>
    <label>Origem<input name="source" placeholder="Issue, PR ou referência" maxlength="4000"></label>
    <fieldset><legend>Repositórios</legend>${d.repos.map((r, i) => check('repo', r, r, !i)).join('')}</fieldset>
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
  const agents = new Set(plan.nodes.map(n => n.profileId).filter(p => p && p !== 'orchestrator'))
  return `<section class="lg-box">
    <div class="lg-heading"><h2>${esc(plan.route)}</h2><small>Risco ${plan.level} · v${plan.routeVersion}</small></div>
    <p class="hint">${agents.size} especialistas · até ${plan.limit} simultâneos</p>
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

export function queueView(data, filter, query = '') {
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
      const done = row.steps.filter(s => s.state === 'done').length
      return `<button class="lg-delivery" data-act="open" data-value="${esc(row.id)}">
        <span class="lg-heading">${status(row.state)}<time>${stamp(row.updatedAt)}</time></span>
        <b>${esc(row.title)}</b><small>${esc(row.decisions[0] || focus?.label || row.route)}</small>
        <span class="lg-progress"><progress value="${done}" max="${row.steps.length || 1}"></progress>
        ${done} de ${row.steps.length} etapas</span></button>`
    })
    .join('')
  const { totals } = data
  return `<div class="lg-heading"><h1>Entregas</h1>${action('create', '+ Nova entrega', 'lg-accent')}</div>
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
      <span>${icon('check')}</span><h3>${query ? 'Nenhum resultado' : filter === 'decisions' ? 'Nenhuma decisão nesta página' : 'Nenhuma entrega nesta página'}</h3>
      <p class="hint">${filter === 'all' && !query ? 'Inicie uma demanda ou consulte os itens anteriores abaixo.' : 'Confira os outros filtros ou a próxima página.'}</p></div>`
    }</div>
    ${data.next ? action('more', 'Mostrar mais', 'link') : ''}
    <footer>${data.done} concluídas nas últimas 24 h <small>${time(Date.now())}</small></footer>`
}

function detailHeader(job, view) {
  const active = !['cancelled', 'done', 'cancelling'].includes(job.state)
  return `<div class="lg-heading">${back('Entregas')}${action('chat', 'Conversa ' + icon('chat'), 'link')}</div>
    <div class="lg-title">${status(job.state)}<h1>${esc(job.request.title)}</h1>
      <p class="hint">${esc(job.route)} · ${esc(job.request.repos.join(' · '))} · v${job.version}</p></div>
    <div class="lg-actions">
      ${active ? action(job.state === 'paused' ? 'resume' : 'pause', job.state === 'paused' ? 'Retomar' : 'Pausar', 'lg-secondary') : ''}
      ${active ? action('cancel', 'Cancelar', 'link danger') : ''}
      ${!['cancelled', 'done'].includes(job.state) ? action('wake', 'Avisar o Legion', 'link') : ''}
    </div>
    <div class="switcher lg-filters">${Object.entries(tabs)
      .map(([key, text]) => action('view', text, '', `data-value="${key}" aria-pressed="${view === key}"`))
      .join('')}</div>`
}

function decisions(job) {
  return job.decisions
    .filter(d => d.state === 'open')
    .map(d => {
      const at = `data-decision="${esc(d.id)}" data-step="${esc(d.stepId)}"`
      return `<section class="lg-box lg-decision"><strong>${esc(d.question)}</strong>
      <small>Escopo ${esc(d.scope.slice(0, 12))} · ${stamp(d.at)}</small>
      ${d.plan.map(p => `<p class="lg-pre">${esc(p.id)} · ${esc(p.summary)}</p>`).join('')}
      <div class="lg-actions">${action('approve', d.type === 'edits' ? 'Revisar arquivos' : 'Revisar e aprovar', 'lg-accent', at)}
      ${action('adjust', 'Pedir ajustes', 'link', at)}</div></section>`
    })
    .join('')
}

function stepDetail(step, job) {
  if (!step) return ''
  const attempt = step.attempts.at(-1)
  const key = `data-step="${esc(step.id)}"`
  return `<section class="lg-box">
    <div class="lg-heading">${status(step.state)}<small>${esc(step.access === 'write' ? 'Escrita autorizável' : 'Leitura')}</small></div>
    <h3>${esc(step.label)}</h3>
    ${step.deps.length ? `<p class="hint">Depende de ${step.deps.map(id => esc(job.nodes.find(n => n.id === id)?.label)).join(' · ')}</p>` : ''}
    ${step.inputs?.length ? `<p>Entradas · ${esc(step.inputs.join(', '))}</p>` : ''}
    ${step.outputs?.length ? `<p>Resultados esperados · ${esc(step.outputs.join(', '))}</p>` : ''}
    ${step.result ? `<p class="lg-pre">${esc(step.result.summary)}</p>` : ''}
    ${attempt ? `<small>${esc(attempt.provider || 'Legion')} · ${esc(attempt.model)} · ${fmt((attempt.end || Date.now()) - attempt.start)}</small>` : ''}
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
    `<details class="lg-info"><summary>Escopo e aceite</summary>${Object.entries({
      Objetivo: job.request.description,
      Origem: job.request.source,
      Base: job.request.base,
      Aceite: job.request.criteria,
      Restrições: job.request.constraints,
      Referências: job.request.evidence,
    })
      .filter(([, v]) => v)
      .map(([k, v]) => `<p class="lg-pre"><b>${k}</b> · ${esc(v)}</p>`)
      .join('')}
    <p class="hint">Configuração v${job.domainRevision} · Rota v${job.routeVersion}</p>
    <p class="hint">Se o aviso automático não estiver disponível, envie o comando abaixo ao Legion no chat individual.</p>
    <code>${esc(job.command)}</code></details>
    <div class="lg-steps">${job.nodes
      .filter(n => !['start', 'finish'].includes(n.type))
      .map(
        n =>
          action(
            'step',
            `${status(n.state)}<span>${esc(n.label)}</span>${icon('next')}`,
            'lg-step',
            `data-value="${esc(n.id)}" aria-pressed="${n.id === selected}"`
          ) + (n.id === selected ? stepDetail(n, job) : '')
      )
      .join('')}</div>`
  )
}

function activityView(job) {
  const perf = performanceOf(job)
  const observed = Object.entries(metrics)
    .map(([key, label]) => {
      const value = perf.totals[key]
      return `<div><dt>${label}</dt><dd>${value.value == null ? 'Indisponível' : value.value + ' · ' + value.count + '/' + perf.steps.length + ' tentativas'}</dd></div>`
    })
    .join('')
  return `<details class="lg-info" open><summary>Desempenho</summary>
    <dl><div><dt>Duração</dt><dd>${fmt(perf.elapsed)}</dd></div>
    <div><dt>1º resultado</dt><dd>${fmt(perf.first)}</dd></div>
    <div><dt>Decisões</dt><dd>${fmt(perf.waiting)} de espera</dd></div>
    <div><dt>Agora</dt><dd>${perf.simultaneous} sessões ativas</dd></div>
    <div><dt>Retrabalho</dt><dd>${perf.retries} repetições · ${perf.reopens} ajustes</dd></div>${observed}</dl>
    ${perf.steps
      .map(
        t => `<p>${esc(t.step)} · ${esc(t.provider || 'Legion')} · ${esc(labels[t.status])}
      <small>${fmt(t.duration)} · fila ${fmt(t.queue)}</small></p>`
      )
      .join('')}</details>
    ${Object.entries(perf.failures)
      .map(([p, count]) => '<p class="warning">' + esc(p) + ' · ' + count + ' falhas</p>')
      .join('')}
    ${job.messages.length ? '<h2>Comunicações</h2>' : ''}
    ${job.messages.map(m => '<div class="lg-entry"><b>' + esc(m.stepId) + '</b> · ' + esc(labels[m.state] || m.state) + '<p>' + esc(m.note) + '</p></div>').join('')}
    <h2>Eventos da execução</h2>${job.events
      .slice()
      .reverse()
      .map(
        e =>
          `<div class="lg-entry"><time>${stamp(e.at)}</time> <b>${esc(labels[e.kind] || e.kind)}</b>
      <p>${esc(e.profileId)} ${esc(e.message)}</p></div>`
      )
      .join('')}`
}

function evidenceView(job) {
  const versions = [
    ...new Set(
      job.artifacts
        .map(a => a.revision)
        .concat(job.nodes.flatMap(n => n.attempts.map(t => t.result?.revision)))
        .filter(Boolean)
    ),
  ]
  const entries = job.artifacts
    .map(
      a => `<div class="lg-entry"><strong>${esc(a.label)}</strong><p>${esc(a.reference)}</p>
    <small>${esc(a.stepId)} · ${stamp(a.at)} · ${esc(a.revision.slice(0, 12))}</small></div>`
    )
    .join('')
  return `<section class="lg-box"><h3>Revisão atual</h3>
    ${
      Object.entries(job.targets || {})
        .map(([repo, revision]) => `<p>${esc(repo)} · <code>${esc(revision)}</code></p>`)
        .join('') || '<p class="hint">Sem revisão fixada.</p>'
    }</section>
    <div class="lg-actions">${action('markdown', 'Exportar Markdown', 'link') + action('json', 'Exportar JSON', 'link')}</div>
    <h2>Evidências</h2>${entries || '<p class="hint">Sem evidências registradas.</p>'}
    ${
      versions.length
        ? `<h2>Comparar revisões</h2><div class="lg-grid">
    ${versions
      .map(
        rev => `<div class="lg-entry"><code>${esc(rev.slice(0, 12))}</code>
    ${job.nodes
      .flatMap(n =>
        n.attempts
          .filter(t => t.result?.revision === rev)
          .map(t => `<p>${esc(n.label)} · ${esc(t.result.outcome)}</p><small>${esc(t.result.summary)}</small>`)
      )
      .join('')}</div>`
      )
      .join('')}</div>`
        : ''
    }`
}

export function mountDeliveries(host, { domain: d, landing, onTeam, feedback, automatic, initialView, restored }) {
  const domainId = d.id
  const memoryKey = 'delivery-' + domainId
  let job,
    latestList,
    proposal,
    graph,
    requestId,
    generation = 0,
    disposed = false,
    currentAction
  let filter = 'all',
    query = '',
    view = 'summary',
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
    const value = { jobId: job?.id || '', view, filter, query, selected, revision: job?.revision || '' }
    saved = saved
      .then(() => orca.storage.set(memoryKey, value))
      .catch(() => {
        if (!disposed) feedback('Não foi possível salvar a visualização.')
      })
  }
  const refreshScope = () => ({ domainId, jobId: job.id, version: job.version })
  function draw() {
    if (disposed) return
    graph?.destroy()
    graph = null
    if (!job) {
      if (creating) content.innerHTML = createView(d)
      else if (latestList) content.innerHTML = queueView(latestList, filter, query)
      return
    }
    const focus = job.nodes.find(n => n.id === selected)
    const body = {
      summary: () => summaryView(job, selected),
      activity: () => activityView(job),
      graph: () => '<div data-execution-graph></div><div data-inspection></div>',
      evidence: () => evidenceView(job),
    }
    content.innerHTML = detailHeader(job, view) + body[view]()
    if (view === 'graph') {
      $('[data-inspection]').innerHTML = stepDetail(focus, job)
      graph = renderGraph($('[data-execution-graph]'), {
        nodes: job.nodes,
        waves: job.waves,
        selectedId: selected,
        onSelect: (id, node) => {
          selected = id
          $('[data-inspection]').innerHTML = stepDetail(node, job)
          remember()
        },
      })
    }
  }
  async function load(id = '', more = false, quiet = false) {
    if (
      disposed ||
      (quiet && (busy || dialog.open || creating || latestList?.paged || filter === 'closed' || !automatic()))
    )
      return
    const seq = ++generation
    if (id) {
      const result = await request('delivery', { domainId, jobId: id })
      if (seq !== generation || disposed) return
      if (quiet && job?.version === result.version) return
      if (job?.state === 'queued' && result.state !== 'queued') feedback('')
      if (job?.revision && job.revision !== result.revision) selected = ''
      job = result
      if (!job.nodes.some(n => n.id === selected)) selected = ''
    } else {
      const data = await request('deliveries', {
        domainId,
        closed: filter === 'closed',
        before: more ? latestList?.next : null,
      })
      if (seq !== generation || disposed) return
      if (more) {
        data.items = [...new Map([...latestList.items, ...data.items].map(i => [i.id, i])).values()]
        data.paged = true
      }
      if (quiet && JSON.stringify(latestList) === JSON.stringify(data)) return
      latestList = data
      job = null
    }
    creating = false
    draw()
    if (!quiet) remember()
  }
  function showCreate() {
    generation++
    job = null
    proposal = null
    creating = true
    draw()
  }
  async function navigate(intent) {
    dialog.close()
    if (intent === 'new') return showCreate()
    filter = intent === 'decisions' ? 'decisions' : 'all'
    selected = ''
    view = 'summary'
    query = ''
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
          await load(saved.jobId)
          if (job && saved.revision === job.revision && job.nodes.some(n => n.id === saved.selected)) {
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
    content.setAttribute('aria-busy', 'true')
    try {
      await fn()
    } catch (e) {
      reportError(e)
    } finally {
      busy = false
      content.removeAttribute('aria-busy')
    }
  }
  async function confirmAction(type, stepId, decisionId) {
    const decision = job.decisions.find(dec => dec.id === decisionId)
    const step = job.nodes.find(n => n.id === stepId)
    currentAction = {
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
    const edits =
      decision?.type === 'edits' && type === 'approve' ? await request('proposedEdits', currentAction) : []
    if (disposed) return
    dialog.innerHTML = `<form class="lg-form" id="lg-confirm">
      <h2>${controlNames[type]}</h2>
      <p>${esc(d.name)} · ${esc(job.request.title)} · v${job.version}</p>
      ${step ? `<b>${esc(step.label)}</b>` : ''}
      ${
        decision
          ? `<p class="hint">Escopo ${esc(decision.scope.slice(0, 12))}</p>
        ${decision.plan.map(p => `<p class="lg-pre">${esc(p.id)} · ${esc(p.summary)}</p>`).join('')}`
          : ''
      }
      ${edits.map(e => `<h3>${esc(e.path)}</h3><pre>${esc(e.content)}</pre>`).join('')}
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
      ${type !== 'wake' ? check('notify', 'Avisar o Legion após registrar a ação') : ''}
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
      copy.innerHTML = queueView(latestList, filter, query)
      $('.lg-queue').replaceChildren(...copy.querySelector('.lg-queue').children)
      remember()
    } else if (creating) {
      proposal = null
      generation++
      $('#lg-preview').replaceChildren()
    }
  }
  host.onsubmit = event => {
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
          await request('notifyLead', action)
          feedback('Aviso recebido pelo chat. Aguarde a confirmação do Legion.')
        } else {
          const result = await request('action', action)
          await load(action.jobId)
          if (action.notify && !['cancelled', 'done'].includes(result.state)) {
            await request('notifyLead', { domainId, jobId: result.id, version: result.version, confirmed: true })
            feedback('Ação registrada e aviso entregue ao chat.')
          } else feedback('Ação registrada. Consulte a atividade para acompanhar o resultado.')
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
    void lock(async () => {
      feedback('')
      if (act === 'back') {
        selected = ''
        view = 'summary'
        await load()
      } else if (act === 'create') showCreate()
      else if (['start', 'enqueue'].includes(act) && proposal) {
        const result = await request('start', { domainId, revision: d.revision, demand: proposal, requestId })
        view = 'summary'
        await load(result.id)
        if (act === 'start') {
          try {
            await request('notifyLead', { domainId, jobId: result.id, version: result.version, confirmed: true })
            feedback('Solicitação salva. O chat recebeu o aviso.')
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
        view = 'summary'
        selected = ''
        await load(value)
      } else if (act === 'more') await load('', true)
      else if (act === 'view' || act === 'step') {
        if (act === 'view') view = value
        else selected = selected === value ? '' : value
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
  void init().catch(reportError)
  return {
    navigate,
    refresh: (quiet = false) => (creating ? Promise.resolve() : load(job?.id, false, quiet)),
    destroy() {
      disposed = true
      generation++
      graph?.destroy()
      dialog.close()
      host.oninput = host.onclick = host.onsubmit = null
      host.replaceChildren()
    },
  }
}
