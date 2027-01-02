import { esc, stamp } from './ui.mjs'
import { causeLabels, executionProjection, kilobytes, labels, metrics } from './observability.mjs'
import { list, localeTag, mark, t, tn } from './i18n.mjs'
import { agentLabel } from './agents.mjs'
import { avatarMarkup } from './team-list.mjs'
import { sceneView } from './delivery-scene.mjs'
import { coverageOf } from './requirements.mjs'
import { followHeadline, followState } from './follow.mjs'
import { checksView, followView, pactView } from './proof-view.mjs'
import { answered } from './answer.mjs'
import { answerTitle, answerView } from './answer-view.mjs'
import { prose, rich } from './prose.mjs'
import { taskProgress, taskReports } from './plan-tasks.mjs'
import { planView } from './plan-view.mjs'

const adjustableNames = { docs: mark('Documentação'), designReview: mark('Revisão de design'), tests: mark('Automação de testes pelo QA') }

// O ajuste proposto com o plano faz parte do que a pessoa aprova.
export function routeChangeDetails(change) {
  if (!change?.changes?.length) return ''
  return `<div class="lg-route-change"><b>${esc(t('Ajuste de rota proposto'))}</b><ul>${change.changes
    .map(c => {
      if (c.key === 'sequence') return `<li>${esc(c.to.length ? t('Um projeto depois do outro: {order}', { order: c.to.join(' → ') }) : t('Projetos em paralelo'))}</li>`
      const name = adjustableNames[c.key] ? t(adjustableNames[c.key]) : c.key
      return `<li>${esc(c.to ? t('Incluir {name}', { name }) : t('Remover {name}', { name }))}</li>`
    })
    .join('')}</ul><p class="lg-pre">${esc(change.reason)}</p></div>`
}

// The original step summary predates document reviews. Keep the stored decision intact.
export function decisionDetails(decision) {
  const route = routeChangeDetails(decision.routeChange)
  if (decision.documentRevision > 1) {
    return route + `<p>${esc(t('Consulte a especificação e o plano revisados em Documentos · v{revision}.', { revision: decision.documentRevision }))}</p>`
  }
  return route + (decision.plan || []).map(p => `<p class="lg-pre">${esc(p.id)} · ${esc(p.summary)}</p>`).join('')
}

const names = new Map([
  ['orchestrator', mark('Orquestrador')], ['researcher', mark('Pesquisador')], ['product-designer', mark('Designer')],
  ['planner', mark('Planejador')], ['developer', mark('Desenvolvedor')], ['technical-writer', mark('Redator técnico')],
  ['qa-engineer', mark('Analista de QA')], ['reviewer', mark('Revisor')], ['person', mark('Você')],
])
export const verbs = { planner: mark('planejando'), 'product-designer': mark('desenhando a proposta'), researcher: mark('pesquisando'),
  developer: mark('implementando'), 'qa-engineer': mark('testando'), reviewer: mark('revisando'), 'technical-writer': mark('documentando'),
  orchestrator: mark('coordenando') }
// Aprovações e decisões são da pessoa, não de um perfil.
const roleOf = step => step.profileId || (['approval', 'decision'].includes(step.type) ? 'person' : 'orchestrator')
export const roleName = (id, fallback = id) => names.has(id) ? t(names.get(id)) : fallback
export const stepRole = step => roleName(roleOf(step))
const active = s => ['running', 'starting'].includes(s.state)
const warning = s => ['decision', 'failed', 'unknown', 'blocked'].includes(s.state)
const number = n => n == null ? '—' : n.toLocaleString(localeTag())
export function clock(ms) {
  if (ms == null) return '—'
  const seconds = Math.floor(ms / 1000)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map(value => String(value).padStart(2, '0')).join(':')
}

const decisionStates = { open: mark('Pendente'), approved: mark('Aprovada'), changes: mark('Ajustes') }

const metricPaths = {
  time: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  tokens: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  sessions: 'M4 5h16v11H4zM8 20h8M12 16v4M8 9l2 2-2 2M12 13h4',
  decisions: 'M9 3h6v4H9zM9 5H5v16h14V5h-4M9 14l2 2 4-5',
}

export const stepTitle = label => label.replace(/^(?:Legion|Orchestrator|Developer|QA Engineer|Reviewer|Planner|Researcher|Technical Writer|Product Designer):\s*/i, '')

const roleHeading = id => `<h3 class="lg-role-title">${avatarMarkup({ id, nome: roleName(id) })}${esc(roleName(id))}</h3>`

// Quem trabalha numa etapa, em etiquetas: agente, com a cor dele, e modelo.
function workerTags(step) {
  const { provider, model } = step.attempts?.at(-1) ?? {}
  return `${provider ? `<span class="tl-tag" data-agent="${esc(provider)}">${esc(agentLabel(provider))}</span>` : ''}${model ? `<span class="tl-tag">${esc(model)}</span>` : ''}`
}
const text = step => labels[step.state] ? t(labels[step.state]) : step.state
export const working = mark('em execução') // perfis próprios não têm verbo
const doing = step => stepRole(step) + ' ' + t(verbs[roleOf(step)] ?? working)
const finished = job => ['done', 'cancelled'].includes(job.state)

// Uma consulta é respondida no próprio chat: a etapa do orquestrador fica pronta, sem despacho.
const visible = (job, step) => job.state === 'running' && step.state === 'ready' && roleOf(step) === 'orchestrator' ? { ...step, state: 'running' } : step

function peopleOf(tasks) {
  const roles = new Map()
  for (const step of tasks) if (step.profileId && step.profileId !== 'orchestrator') roles.set(step.profileId, [...roles.get(step.profileId) ?? [], step])
  return [...roles].map(([id, steps]) => {
    const issue = steps.find(warning), live = steps.find(active)
    const done = steps.every(step => step.state === 'done')
    return { id, name: roleName(id), state: issue ? 'attention' : live ? 'running' : done ? 'done' : 'pending',
      text: text(issue ?? live ?? steps.find(step => step.state !== 'done') ?? steps[0]) }
  })
}

function projectsOf(tasks) {
  const repos = new Map()
  for (const step of tasks) if (step.repo) repos.set(step.repo, [...repos.get(step.repo) ?? [], step])
  return [...repos].map(([name, steps]) => {
    const issue = steps.find(warning), live = steps.filter(active)
    const done = steps.filter(step => step.state === 'done').length
    return { name, steps, progress: done / steps.length,
      state: issue ? 'attention' : done === steps.length ? 'done' : live.length ? 'running' : 'pending',
      tokens: live.filter(step => step.profileId).map(step => ({ id: step.profileId, name: stepRole(step) })),
      text: issue ? `${stepRole(issue)}: ${text(issue)}` : done === steps.length ? t('Pronto')
        : live.length ? list(live.map(doing)) : done ? t('Esperando a vez') : t('Na fila') }
  })
}

const projectRows = (projects, pressed) => `<div class="ds-repos">${projects.map((item, i) => `<button type="button" class="ds-line" data-key="line-${esc(item.name)}"
    data-act="card" data-value="repo:${esc(item.name)}" data-state="${item.state}" aria-pressed="${pressed === 'repo:' + item.name}" style="--i:${i}">
    <b>${esc(item.name)}</b><small>${esc(item.text)}</small>
    <span class="tl-tags">${item.state === 'attention' ? `<span class="tl-tag ds-tag-you">${esc(t('Precisa de você'))}</span>`
      : item.state === 'done' ? `<span class="tl-tag ds-tag-ok">${esc(t('Pronto'))}</span>` : item.steps.filter(active).slice(0, 1).map(workerTags).join('')}</span>
    <i class="ds-meter" style="--share:${item.progress}" aria-hidden="true"></i></button>`).join('')}</div>`

// Pareceres que terminaram aprovados. Só aparecem quando todos os daquele tipo passaram.
export function verdicts(job) {
  const passed = type => {
    const steps = job.nodes.filter(node => node.type === type)
    return steps.length > 0 && steps.every(node => node.state === 'done' && node.result?.outcome === 'passed')
  }
  return [passed('qa') && t('Testes aprovados'), passed('review') && t('Revisão aprovada')].filter(Boolean)
}

function headline(job, running, pending, coverage, follow) {
  if (job.state === 'done') return job.request.stage === 'consulta' ? t('Consulta respondida') : job.request.stage === 'plano' ? t('Plano pronto') : t('Entrega concluída')
  if (follow) return t(followHeadline[follow.stage])
  if (job.nodes.some(step => step.auto && step.state === 'running')) return t('Rodando os testes do projeto')
  if (job.nodes.some(step => step.auto && step.state === 'blocked')) return t('Os testes do projeto não passaram')
  if (pending && !job.gate && coverage?.questions.length) return tn(coverage.questions.length, 'Falta uma resposta sua', 'Faltam {n} respostas suas')
  if (pending) return job.gate === 'clarify' ? t('Esperando sua resposta no chat') : job.publication?.phase === 'review' ? t('Sua vez de revisar') : t('Sua vez de decidir')
  if (job.state !== 'running' && !running.length) return text(job)
  if (!running.length) return text(job)
  if (running.length > 1) return list([...new Set(running.map(stepRole))]) + ' ' + t('em paralelo')
  return roleOf(running[0]) === 'orchestrator' && job.request.stage === 'consulta' ? t('Lendo o projeto para responder') : doing(running[0])
}

function conclusion(job, perf, projects, coverage) {
  const files = job.publication?.repos?.reduce((sum, repo) => sum + (repo.files?.length ?? 0), 0)
  const repos = projects.length || job.request.repos?.length || 0
  const steps = job.nodes.filter(node => !['start', 'finish'].includes(node.type)).length
  const numbers = [coverage && [`${coverage.proven}/${coverage.total}`, tn(coverage.total, 'critério', 'critérios')], [clock(perf.elapsed), t('Tempo total')], [repos, tn(repos, 'projeto', 'projetos')],
    coverage ? null : files ? [files, tn(files, 'arquivo', 'arquivos')] : steps > 1 && [steps, tn(steps, 'etapa', 'etapas')]].filter(Boolean)
  const result = answered(job)
  const chat = job.hasChat ? [t('Ver conversa'), 'job-chat'] : null
  const main = job.publication ? [t('Ver publicação'), 'view', 'publication'] : job.documents?.revision ? [t('Ver documentos'), 'documents'] : null
  const button = ([label, act, value], kind) => `<button type="button" class="${kind}" data-act="${act}"${value ? ` data-value="${value}"` : ''}>${esc(label)}</button>`
  const actions = [main, chat].filter(Boolean)
  return `<div class="ds-numbers" data-key="numbers">${numbers.map(([value, label]) => `<div><b${typeof value === 'number' ? ' data-ds-count' : ''}>${esc(value)}</b>${esc(label)}</div>`).join('')}</div>
    ${result ? `<div class="ds-result" data-key="result">${prose(result.summary)}</div>` : ''}
    ${actions.length ? `<div class="ds-end" data-key="end">${actions.map((item, i) => button(item, i ? 'ds-quiet' : 'lg-accent')).join('')}</div>` : ''}`
}

export function tokenDetail(values = {}) {
  return t('Entrada {input} · Saída {output} · Cache {cache} · Total {total}', {
    input: number(values.inputTokens), output: number(values.outputTokens),
    cache: number(values.cacheTokens), total: number(values.totalTokens),
  })
}

// De onde veio o número de cada sessão. Estimativa nunca aparece como medição.
const usageSources = {
  log: mark('medido nos registros do agente'), orca: mark('somado pelo Orca'),
  agent: mark('informado pelo agente'), estimate: mark('estimado pelo briefing'),
}
function consumption(perf) {
  const c = perf.consumption
  return `<h3>${esc(t('Consumo observado'))}</h3>${Object.entries(metrics).map(([key, label]) => {
    const { value, count, expected } = perf.totals[key]
    return `<p>${esc(t(label))} · ${number(value)} · ${esc(t('{count}/{expected} tentativas', { count, expected }))}</p>`
  }).join('')}${c ? `${c.cacheWriteTokens ? `<p>${esc(t('Gravação de cache'))} · ${number(c.cacheWriteTokens)}</p>` : ''}
    <p data-key="usage-spent">${esc(t('Conta para os limites'))} · ${number(c.spent)}</p>
    <p data-key="usage-coverage">${esc(t('Sessões medidas: {measured} · estimadas pelo briefing: {estimated} · sem medição: {unmeasured}', {
      measured: c.measured, estimated: c.estimated, unmeasured: c.unmeasured }))}</p>
    ${c.shared ? `<p>${esc(tn(c.shared, '{n} sessão medida sem etapa certa: conta só no total', '{n} sessões medidas sem etapa certa: contam só no total'))}</p>` : ''}` : ''}
    <small>${esc(t('Chat do orquestrador excluído. — indica medição indisponível.'))}</small>`
}

// Uma linha por sessão: quem trabalhou, por quanto tempo e quanto texto recebeu. A barra compara os tempos.
function sessionsDetail(perf) {
  const sessions = perf.steps.filter(step => step.agent !== 'orchestrator')
  const longest = Math.max(1, ...sessions.map(step => step.duration ?? 0))
  return `<h3>${esc(t('Sessões abertas'))}</h3>${sessions.length ? `<ul class="lg-sessions">${sessions.map(step =>
    `<li data-key="session-${esc(step.id)}"><b>${esc(roleName(step.agent))}</b><span>${esc(clock(step.duration))}</span>
      <small>${esc([stepTitle(step.step), step.model || step.provider, step.instructions && kilobytes(step.instructions),
        causeLabels[step.cause] && t('falhou: {causa}', { causa: t(causeLabels[step.cause]) })].filter(Boolean).join(' · '))}</small>
      <i style="--share:${Math.round((step.duration ?? 0) / longest * 100)}%" aria-hidden="true"></i></li>`).join('')}</ul>` : `<p>${esc(t('Nenhuma sessão aberta ainda.'))}</p>`}
    ${perf.instructions == null ? '' : `<p>${esc(t('Instruções enviadas'))} · ${kilobytes(perf.instructions)}</p>`}
    <small>${esc(t('Os tokens aparecem quando a sessão grava o próprio registro. O Legion lê os do Claude Code e do Codex.'))}</small>`
}

// Medidas da execução: ficam no Resumo, com o detalhe de cada uma a um toque.
export function readingsView(job, card) {
  const { progress, performance: perf } = executionProjection(job)
  const pending = pendingOf(job)
  const tokens = perf.totals.totalTokens
  const partial = tokens.status === 'partial' || (tokens.value == null &&
    ['inputTokens', 'outputTokens', 'cacheTokens'].some(k => perf.totals[k].count))
  const split = tokens.value == null && (perf.totals.inputTokens.count || perf.totals.outputTokens.count)
  // Sem tokens informados pelo agente, o cartão mostra o que o Legion sabe medir.
  const measured = Object.values(perf.totals).some(total => total.count)
  const reading = split
    ? `<span>${esc(t('Entrada'))} <strong>${number(perf.totals.inputTokens.value)}</strong></span>
       <span>${esc(t('Saída'))} <strong>${number(perf.totals.outputTokens.value)}</strong></span>`
    : number(tokens.value)
  const metric = (key, label, value, identity = value) =>
    `<button type="button" data-act="card" data-value="${key}" aria-pressed="${card === key}">
      <small><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${metricPaths[key]}"/></svg>${label}</small>
      <b data-key="reading-${esc(identity)}">${value}</b></button>`
  let extra = ''
  if (card === 'time') extra = `<h3>${esc(t('Duração'))}</h3>${esc(t('Trabalho {work} · Espera {waiting} · Sem classificação {unclassified}', {
    work: clock(perf.work), waiting: clock(perf.waiting), unclassified: clock(perf.unclassified) }))}
    <p>${esc([tn(progress.attempts, '{n} tentativa', '{n} tentativas'), tn(progress.retries, '{n} repetição', '{n} repetições'),
      tn(progress.reopens, '{n} reabertura', '{n} reaberturas')].join(' · '))}</p>`
  if (card === 'sessions') extra = sessionsDetail(perf)
  if (card === 'tokens' && measured) extra = consumption(perf) + perf.steps.filter(row => row.agent !== 'orchestrator').map(row =>
    `<p data-key="usage-${esc(row.id)}">${esc(row.step)} · ${esc(row.provider)} · ${tokenDetail(row.metrics)}${usageSources[row.source] ? ' · ' + esc(t(usageSources[row.source])) : ''}</p>`).join('')
  if (card === 'decisions') extra = job.decisions.map(d =>
    `<p>${stamp(d.at)} · ${esc(d.question)} · ${esc(Object.hasOwn(decisionStates, d.state) ? t(decisionStates[d.state]) : d.state)}</p>
    ${d.state === 'approved' ? decisionDetails(d) : ''}`).join('') || esc(t('Nenhuma decisão registrada.'))
  return `<div class="lg-monitor" data-key="readings"><div class="lg-readings" data-pending="${pending > 0}">
      ${metric('time',esc(t('Tempo total')),clock(perf.elapsed),'clock')}
      ${!measured ? metric('sessions', esc(t('Sessões')), number(perf.sessions)) : metric('tokens', esc(partial ? t('Tokens · parcial') : t('Tokens · total')),reading, split
        ? `${perf.totals.inputTokens.value}-${perf.totals.outputTokens.value}` : tokens.value)}
      ${metric('decisions',esc(t('Decisões abertas')),pending)}</div>${extraPanel(extra, card)}</div>`
}
// Pergunta de escopo, branches e publicação também esperam a pessoa, como na lista de entregas.
const pendingOf = job => job.state === 'decision' && (job.gate || followState(job)) ? 1 : job.decisions.filter(d => d.state === 'open').length
const extraPanel = (extra, key) => `<div class="lg-extra" data-key="extra" ${extra ? '' : 'inert data-owned'}>
      ${extra ? `<div><section class="lg-box" data-key="detail-${esc(key)}">${extra}</section></div>` : ''}
    </div>`

export function monitor(job, selected, card, stepDetail, decisions, open, gate = '', { live, liveTasks, pactOpen = false, planOpen = true, pullOpen = '' } = {}) {
  const { steps, progress, performance: perf } = executionProjection(job)
  const tasks = steps.filter(s => s.applicable).map(step => visible(job, step))
  const pending = finished(job) ? 0 : pendingOf(job)
  const running = tasks.filter(active)
  const done = job.state === 'done'
  const tone = done ? 'done' : pending ? 'you' : ['running', 'queued'].includes(job.state) && !tasks.some(warning) ? 'live' : 'halt'
  const coverage = coverageOf(job, live), follow = finished(job) ? null : followState(job)
  const asking = pending > 0 && !job.gate
  // As tarefas do plano, com o que o especialista registrou até agora.
  const plan = job.planTasks?.length ? taskProgress(job.planTasks, coverage, taskReports(job, liveTasks)) : null
  const projects = projectsOf(tasks)
  const multiple = projects.length > 1
  const nodes = new Map(job.nodes.map(n => [n.id, n]))
  const detail = s => stepDetail(nodes.get(s.id), job, s.attempts)
  const picked = tasks.find(s => s.id === selected)
  const pressed = picked && !card ? roleOf(picked) : card
  let extra = ''
  if (tasks.some(step => roleOf(step) === card)) extra = roleHeading(card) + tasks.filter(s => roleOf(s) === card).map(detail).join('')
  const project = projects.find(item => 'repo:' + item.name === card)
  if (project) extra = `<h3>${esc(project.name)}</h3>${project.steps.map((step, i) => stageRow(step, i, '', true)).join('')}`
  if (picked && !card) extra = roleHeading(roleOf(picked)) + detail(picked)
  const share = done ? 1 : progress.applicable ? Math.min(1, (progress.completed + running.length * .4) / progress.applicable) : 0
  const title = headline(job, running, pending, coverage, follow)
  const ask = job.request.stage === 'consulta', replied = ask && done
  const scene = sceneView({ tone, fill: share, tasks, people: peopleOf(tasks), projects, pressed,
      orchestrator: tasks.some(step => roleOf(step) === 'orchestrator'), label: roleName('orchestrator') })
  return `<section class="lg-monitor ds-monitor" data-key="monitor-${esc(job.id)}" data-tone="${tone}">
    ${ask ? `<div class="cq-hero" data-key="hero"${replied ? ' data-replied' : ''}>${scene}${replied ? answerTitle(job, perf.elapsed) : ''}</div>` : scene}
    ${replied ? '' : `<div class="ds-now" data-key="now" role="status">
      <b data-key="headline-${esc(title)}">${esc(title)}</b>
      <span data-key="count">${[done ? '' : `<time data-ds-clock>${clock(perf.elapsed)}</time>`,
        follow ? esc(t('PR aberto')) : progress.applicable > 1 && !done ? esc(t('{done} de {total} etapas', { done: progress.completed, total: progress.applicable })) : ''].filter(Boolean).join(' · ')}</span>
      ${plan?.current && !done ? `<span class="ds-task" data-key="task-now-${esc(plan.current.id)}"><i aria-hidden="true"></i>${esc(t('Tarefa {n} de {total}', { n: plan.current.id, total: plan.total }))} · ${rich(plan.current.title)}</span>` : ''}
    </div>`}
    <div class="ds-gate" data-key="gate">${gate}</div>
    <div data-key="pending">${decisions(job)}</div>
    ${followView(job, follow, pullOpen)}
    ${replied ? answerView(job) : done ? conclusion(job, perf, projects, coverage) : ''}
    ${multiple ? projectRows(projects, pressed) : ''}
    ${extraPanel(extra, card || selected)}
    ${stageList(tasks, picked && !card ? picked.id : '', running.length, open, done || multiple || Boolean(follow))}
    ${planView(plan, { open: planOpen, act: 'plan' })}
    ${pactView(coverage, { open: pactOpen, asking })}
    ${checksView(job)}
  </section>`
}

const markers = {
  done: 'M5 12l4 4L19 6', failed: 'M6 6l12 12M18 6L6 18', cancelled: 'M5 12h14',
  decision: 'M12 5v9m0 4v1', blocked: 'M6 6l12 12', unknown: 'M8 8a4 4 0 1 1 6 4q-2 1-2 3m0 4v.2',
  ready: 'M9 6l8 6-8 6z', paused: 'M9 6v12m6-12v12', stopping: 'M7 7h10v10H7z',
}

// The compact list keeps what is moving or needs attention. With neither, it shows where the
// delivery stopped, what comes next or, at the end, the last step.
export function currentSteps(tasks) {
  const live = tasks.filter(s => active(s) || warning(s) || s.state === 'stopping')
  if (live.length) return live
  const next = ['cancelled', 'ready', 'pending'].map(state => tasks.find(s => s.state === state)).find(Boolean)
  return [next ?? tasks.at(-1)].filter(Boolean)
}

function stageRow(step, i, selected, shown, distance = 0) {
  const state = esc(step.state)
  const path = markers[step.state]
  const marker = path ? `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>` : i + 1
  const attempt = step.attempts.at(-1)
  const worker = active(step) ? workerTags(step) : ''
  const spent = step.state === 'done' && attempt?.duration ? clock(attempt.duration) : ''
  // Every row stays in the page, so the current one keeps its place while the others fold around it.
  return `<div class="lg-row" data-key="row-${esc(step.id)}" data-state="${state}" style="--i:${Math.min(distance, 8)}"
      ${shown ? '' : 'inert'}><div>
      <button type="button" class="lg-task" data-act="step" data-value="${esc(step.id)}"
      data-state="${state}" aria-pressed="${selected === step.id}">
      <span class="lg-node" aria-hidden="true" data-key="node-${state}">${marker}</span>
      <span class="lg-task-copy"><b>${esc(stepRole(step))}</b>
        <small>${esc(stepTitle(step.label))}${step.reopened ? ' · ' + esc(t('Reaberta')) : ''}</small></span>
      ${worker ? `<span class="tl-tags">${worker}</span>` : `<span class="lg-phase" data-key="phase-${state}">${spent || (['pending', 'done'].includes(step.state)
        ? `<span class="sv-visually-hidden">${esc(text(step))}</span>` : esc(text(step)))}</span>`}
    </button></div></div>`
}

// Poucas etapas aparecem sempre. `quiet` recolhe todas quando outra parte da tela já conta a história.
export function stageList(tasks, selected, running, open, quiet = false) {
  // Com uma etapa só, a frase do momento e o resultado já dizem tudo.
  if (tasks.length < 2) return ''
  const few = tasks.length <= 5 && !quiet
  const current = new Set(quiet ? [] : currentSteps(tasks))
  const first = Math.max(0, tasks.findIndex(s => current.has(s)))
  const rows = tasks.map((step, i) => stageRow(step, i, selected, few || open || current.has(step), Math.abs(i - first)))
  if (few) return `<section class="lg-stages" data-key="tasks" data-open="true"><div id="lg-stage-rows">${rows.join('')}</div></section>`
  const position = running > 1 ? esc(tn(running, '{n} em paralelo', '{n} em paralelo'))
    : !open && !quiet && tasks.length > 1 ? `${first + 1}/${tasks.length}` : ''
  return `<section class="lg-box lg-stages" data-key="tasks" data-open="${Boolean(open)}">
    <h3><button type="button" class="lg-stages-toggle" data-act="steps" aria-expanded="${Boolean(open)}" aria-controls="lg-stage-rows">
      <span>${esc(t('Etapas da entrega'))}</span>${position ? `<small data-key="position-${position}">${position}</small>` : ''}
      <svg data-key="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></h3>
    <div id="lg-stage-rows">${rows.join('')}</div>
  </section>`
}
