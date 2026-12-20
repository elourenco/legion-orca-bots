import { createProjectSelection, messages, planTeam, suggestProjects } from './project-picker.mjs'
import { agentLabel, botChoices, ignoredReason, problem, recommendBot } from './domain-editor.mjs'
import { mountSuggestedTeam } from './team-suggestion.mjs'
import { creationRequest } from './review.mjs'
import { esc, icon, initials, request as send } from './ui.mjs'

// O progresso do setup sobrevive ao painel ser recriado (por exemplo, ao sair
// para criar o bot no Orca). Fica no armazenamento do plugin e expira.
const progressKey = 'setup-progress-v1'
const progressAge = 12 * 3600 * 1000
const progressStore = () => globalThis.orca?.storage
const stepNames = [['projects', 'Projetos'], ['bot', 'Orquestrador'], ['summary', 'Resumo']]
const phases = ['team', 'bind', 'activate', 'check']
const projectPoll = 4000
const botPoll = 5000
const count = (n, singular, plural = singular + 's') => n + ' ' + (n === 1 ? singular : plural)
const projectCount = n => count(n, 'projeto')
const list = items => items.length > 1 ? items.slice(0, -1).join(', ') + ' e ' + items.at(-1) : items[0] ?? ''
const check = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>'
const warn = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 7v6m0 3v.3"/></svg>'

// ---------------------------------------------------------------------------
// Situações. Funções puras: decidem o que o setup resolve sozinho.

export function projectStep(inventory) {
  const model = createProjectSelection(inventory)
  const plan = inventory.status === 'unavailable' && !model.byId.size
    ? { kind: 'unavailable', key: null, primaryId: '' } : suggestProjects(model)
  return { model, plan }
}

// The chosen option, with the focused project, a saved primary or the first
// project as the primary. The primary can be changed before confirming.
export function projectChoice(model, key, primaryId = '') {
  const option = model.options.get(key)
  if (!option) return null
  const projects = option.projects
  const { exact } = model.matchingTeams({ projects, groupId: option.id })
  const saved = exact.length === 1 ? exact[0].primaryId : ''
  const primary = [primaryId, saved, model.suggested?.id].find(id => id && projects.some(p => p.id === id))
  return { key, projects, groupId: option.id, name: option.name, primaryId: primary || projects[0].id }
}

// Projects ticked one by one, across groups. Keeps the inventory order and
// picks the primary like projectChoice: explicit, saved, focused or first.
export function pickedChoice(model, ids, primaryId = '') {
  const projects = model.sections.flatMap(section => section.projects).filter(p => ids.has(p.id))
  if (!projects.length) return null
  const { exact } = model.matchingTeams({ projects, groupId: null })
  const saved = exact.length === 1 ? exact[0].primaryId : ''
  const primary = [primaryId, saved, model.suggested?.id].find(id => id && projects.some(p => p.id === id))
  return { key: null, projects, groupId: null, name: projects.length === 1 ? projects[0].name : '', primaryId: primary || projects[0].id }
}

// The Projects step opens on Grupos, unless the choice is a loose project or
// there is no group to choose.
export function projectTab(model, choice) {
  if (choice && !choice.groupId) return 'projects'
  return model.groups.size ? 'groups' : 'projects'
}

export function botStep({ roster, domains = [], teamName = '', ownId = null, boundId = null }) {
  const { available, ignored } = botChoices({ bots: roster?.bots, skipped: roster?.skipped, domains, ownId })
  if (boundId) {
    const bound = (roster?.bots ?? []).find(bot => bot.id === boundId) || null
    return { available, ignored, bound, missing: !bound, recommended: { bot: bound, why: '' }, pending: !bound }
  }
  const recommended = recommendBot(available, teamName)
  return { available, ignored, bound: null, missing: false, recommended, pending: available.length !== 1 }
}

// Abre na primeira etapa com escolha pendente. Sem escolha, abre no Resumo.
export function firstStep({ plan, team, bots }) {
  if (plan && !['single', 'group'].includes(plan.kind)) return 'projects'
  if (bots.pending) return 'bot'
  return 'summary'
}

export function teamLabel(team, roles = 8) {
  const specialists = Math.max(0, roles - 1)
  if (team.kind === 'resume' || team.kind === 'reuse') return 'Existente · ' + team.team.name
  if (team.kind === 'update') return 'Atualizar a composição de ' + team.team.name
  if (team.kind === 'choose') return 'Escolha a equipe'
  return team.name + ' · padrão com orquestrador e ' + count(specialists, 'especialista')
}

export function firstRequest(projects) {
  const names = projects.slice(0, 2).map(name => name)
  const where = names.length > 1 ? names.join(' e ') : names[0] || 'no projeto principal'
  return '“Planeje [sua funcionalidade] em ' + where + '. Inclua testes e aguarde minha aprovação.”'
}

// ---------------------------------------------------------------------------
// Interface

export function mountSetup(host, {
  domain: resume = null, domains = () => [], request = send,
  onSaved, onVerified, onFinish, onAdvanced, onActivation, onBack,
} = {}) {
  // Saídas do setup descartam o progresso salvo.
  const exit = fn => (...args) => { forget(); return fn?.(...args) }
  onBack = exit(onBack)
  onFinish = exit(onFinish)
  onActivation = exit(onActivation)
  onAdvanced = exit(onAdvanced)
  const document = host.ownerDocument
  const root = document.createElement('section')
  root.className = 'sv-setup'
  root.setAttribute('aria-label', 'Configuração do Legion')
  host.replaceChildren(root)
  const scope = new AbortController()
  let disposed = false
  let timer = null
  let inventory = null
  let model = null
  let plan = null
  let choice = null
  let team = null
  let roster = null
  let rosterError = null
  let bots = null
  let botId = ''
  let draft = null
  let step = 'loading'
  let tab = 'groups'
  let picked = new Set()
  let auto = false
  let creating = false
  let mounted = null
  let receipts = new Map()
  let run = null
  let message = ''
  const query = selector => root.querySelector(selector)

  const roles = () => roster?.roles?.length || 8
  const orchestrator = () => roster?.roles?.find(role => role.chave === 'orchestrator')
  const nameOfTeam = () => resume?.name || team?.team?.name || team?.name || ''
  const currentBot = () => bots?.bound || bots?.available.find(bot => bot.id === botId) || null

  function receipt(key) {
    if (!receipts.has(key)) receipts.set(key, crypto.randomUUID())
    return receipts.get(key)
  }

  function stop() {
    clearTimeout(timer)
    timer = null
  }
  function poll(task, delay) {
    stop()
    const tick = async () => {
      timer = null
      if (disposed) return
      if (!document.hidden && root.isConnected) await task().catch(() => {})
      if (!disposed && timer === null && step === pollingStep) timer = setTimeout(tick, delay)
    }
    const pollingStep = step
    timer = setTimeout(tick, delay)
  }

  // --- leitura -------------------------------------------------------------

  async function readProjects() {
    try {
      return await request('projectSelection', {}, scope.signal)
    } catch (error) {
      scope.signal.throwIfAborted()
      return { projects: [], teams: [], status: 'unavailable' }
    }
  }
  async function readBots() {
    try {
      const data = await request('profiles', {}, scope.signal)
      rosterError = null
      return data
    } catch (error) {
      scope.signal.throwIfAborted()
      rosterError = error
      return null
    }
  }

  function applyProjects(next) {
    inventory = next
    ;({ model, plan } = projectStep(inventory))
    choice = plan.key ? projectChoice(model, plan.key, plan.primaryId) : null
    team = choice ? planTeam(model, choice) : null
    draft = null
    tab = projectTab(model, choice)
    picked = new Set(choice?.projects.map(p => p.id) ?? [])
  }
  function applyBots(next) {
    if (next) roster = next
    const boundId = resume?.botId || (team?.kind === 'reuse' ? team.team.botId : null) || null
    bots = botStep({ roster, domains: domains(), teamName: nameOfTeam(), ownId: resume?.id ?? team?.team?.id ?? null, boundId })
    if (!bots.available.some(bot => bot.id === botId)) botId = ''
    if (!botId && !bots.bound) botId = bots.recommended.bot?.id || ''
  }

  async function start() {
    step = 'loading'
    render()
    const [projects, inventoryOfBots, progress] = await Promise.all([resume ? null : readProjects(), readBots(),
      resume ? null : Promise.resolve(progressStore()?.get(progressKey)).catch(() => null)])
    if (disposed) return
    if (resume) team = { kind: 'resume', team: resume }
    else applyProjects(projects)
    applyBots(inventoryOfBots)
    const restored = !resume && restore(progress)
    const entry = restored || (resume ? (bots.pending ? 'bot' : 'summary') : firstStep({ plan, team, bots }))
    auto = !restored && entry === 'summary'
    go(entry)
  }

  // --- progresso salvo -----------------------------------------------------

  let remembered = ''
  function remember() {
    if (resume || !['projects', 'bot', 'summary'].includes(step) || plan?.kind === 'none' || plan?.kind === 'unavailable') return
    const value = { step, tab, picked: [...picked], key: choice?.key ?? null,
      projectIds: choice?.projects.map(p => p.id) ?? [], primaryId: choice?.primaryId ?? '', botId }
    const text = JSON.stringify(value)
    if (text === remembered) return
    remembered = text
    void Promise.resolve(progressStore()?.set(progressKey, { ...value, at: Date.now() })).catch(() => {})
  }
  function forget() {
    remembered = ''
    void Promise.resolve(progressStore()?.set(progressKey, null)).catch(() => {})
  }
  // Volta à etapa salva quando os mesmos projetos ainda existem.
  function restore(saved) {
    if (!saved || !model || !(Date.now() - saved.at < progressAge) || !['projects', 'bot', 'summary'].includes(saved.step)) return null
    const ids = Array.isArray(saved.projectIds) ? saved.projectIds : []
    const next = saved.key ? projectChoice(model, saved.key, saved.primaryId)
      : ids.length ? pickedChoice(model, new Set(ids), saved.primaryId) : null
    if (next && (next.projects.length !== ids.length || ids.some(id => !next.projects.some(p => p.id === id)))) return null
    if (!next && saved.step !== 'projects') return null
    choice = next
    team = choice ? planTeam(model, choice) : null
    draft = null
    tab = ['groups', 'projects'].includes(saved.tab) && (saved.tab === 'projects' || model.groups.size) ? saved.tab : projectTab(model, choice)
    picked = new Set((saved.picked ?? []).filter(id => model.byId.has(id)))
    applyBots()
    if (bots.available.some(bot => bot.id === saved.botId)) botId = saved.botId
    return saved.step === 'summary' && bots.pending ? 'bot' : saved.step
  }

  // --- navegação -----------------------------------------------------------

  function go(next, { focus = true } = {}) {
    stop()
    mounted?.()
    mounted = null
    step = next
    render()
    if (focus) query('h1')?.focus()
    if (step === 'projects' && ['none', 'unavailable'].includes(plan?.kind)) poll(recheckProjects, projectPoll)
    if (step === 'bot' && !bots.available.length && !bots.bound) poll(recheckBots, botPoll)
  }

  // Voltar segue a ordem das etapas: Resumo → Orquestrador → Projetos → fora do setup.
  function back() {
    if (step === 'running') {
      if (run?.error || run?.review) go('summary')
      return
    }
    const previous = step === 'summary' ? (!bots.bound ? 'bot' : resume ? null : 'projects')
      : step === 'bot' && !resume ? 'projects' : null
    auto = false
    // A equipe já salva por Configurar tudo segue para o Fluxo, que mostra o passo que falta.
    if (!previous) return onBack?.(run?.domain || null)
    if (previous === 'bot') applyBots()
    go(previous)
  }

  function afterProjects() {
    applyBots()
    go(bots.pending ? 'bot' : 'summary')
  }

  async function recheckProjects(manual = false) {
    const next = await readProjects()
    if (disposed || step !== 'projects') return
    const before = inventory?.projects.length ?? 0
    applyProjects(next)
    applyBots()
    if (plan.kind === 'none' || plan.kind === 'unavailable') {
      if (manual) status(plan.kind === 'none' ? 'Nenhum projeto ainda. Esta tela confere de novo sozinha.' : messages.unavailable)
      if (manual || before) render()
      return
    }
    status(projectCount(inventory.projects.length) + ' no Orca.')
    const entry = firstStep({ plan, team, bots })
    auto = entry === 'summary'
    go(entry === 'projects' ? 'projects' : entry)
  }

  // Projects changed between the choice and the confirmation: read them
  // again and keep the choice when every project is still there.
  async function refreshProjects() {
    const previous = choice
    const next = await readProjects()
    if (disposed) return
    const kept = previous && createProjectSelection(next)
    const projects = kept && previous.projects.map(p => kept.byId.get(p.id))
    if (!projects || projects.some(p => !p)) return start()
    inventory = next
    model = kept
    plan = suggestProjects(model)
    choice = { ...previous, projects }
    const saved = team?.team && inventory.teams.find(t => t.id === team.team.id)
    const planned = planTeam(model, choice)
    team = team?.kind === 'reuse' || team?.kind === 'update' ? { ...planned, kind: team.kind, team: saved ?? team.team }
      : { ...planned, ...(team?.kind === 'new' && planned.kind === 'new' && { name: team.name }) }
    draft = null
    run = null
    applyBots()
    message = 'Projetos atualizados. Confira e continue.'
    go('summary')
  }

  async function recheckBots(manual = false) {
    const next = await readBots()
    if (disposed || step !== 'bot') return
    if (!next) {
      if (manual) render()
      return
    }
    const before = bots.available.length
    applyBots(next)
    if (!bots.available.length) {
      if (manual) status('Nenhum bot livre ainda. Esta tela confere de novo sozinha.')
      render()
      return
    }
    if (before) return render()
    status(bots.available.length === 1 ? 'Encontramos o bot ' + bots.available[0].name + '.' : 'Encontramos ' + count(bots.available.length, 'bot livre', 'bots livres') + '.')
    go(bots.available.length === 1 ? 'summary' : 'bot')
  }

  function status(text) {
    message = text
    const target = query('[data-sv-status]')
    if (target) target.textContent = text
  }

  // --- fragmentos ----------------------------------------------------------

  function stepper() {
    const index = { projects: 0, bot: 1, summary: 2 }[step] ?? 2
    const stopped = step === 'running' && (run?.error || run?.review)
    const nav = stopped || ['projects', 'bot', 'summary'].includes(step)
      ? `<button type="button" class="sv-back" data-sv="back">${icon('arrow')}Voltar</button>` : ''
    return `${nav}<ol class="sv-steps" aria-label="Etapas da configuração">${stepNames.map(([key, label], i) => {
      const state = i < index ? 'done' : i === index ? 'current' : 'todo'
      return `<li data-state="${state}"${state === 'current' ? ' aria-current="step"' : ''}><span aria-hidden="true"></span>
        ${state === 'done' ? '<i class="sv-visually-hidden">Concluída: </i>✓ ' : ''}${label}</li>`
    }).join('')}</ol>`
  }
  const lead = text => `<p class="sv-lead">${text}</p>`
  const statusLine = () => `<p class="sv-status" role="status" data-sv-status>${esc(message)}</p>`
  const warnings = () => [
    messages[inventory?.status] && inventory.status !== 'empty' ? `<p class="sv-warning" role="status">${messages[inventory.status]}</p>` : '',
    inventory?.unavailableFolders?.length ? `<p class="sv-warning" role="status">Pastas sem Git ficam de fora: ${esc(inventory.unavailableFolders.join(', '))}</p>` : '',
  ].join('')
  const ignoredList = rows => `<ul class="sv-ignored">${rows.map(row =>
    `<li><b>${esc(row.name)}</b><span>${esc(ignoredReason(row))}</span></li>`).join('')}</ul>`
  const botMeta = bot => [agentLabel(bot.agent), bot.model].filter(Boolean).join(' · ')

  function optionLabel(key, option) {
    if (!option.id) return `<b>${esc(option.name)}</b><small>Projeto avulso</small>`
    const focus = model.suggested && option.projects.some(p => p.id === model.suggested.id)
    const names = option.projects.slice(0, 3).map(p => p.name).join(', ') + (option.projects.length > 3 ? '…' : '')
    return `<b>${esc(option.name)} · ${projectCount(option.projects.length)}</b>
      <small>${focus ? 'Inclui o projeto em foco, ' + esc(model.suggested.name) : esc(names)}</small>`
  }

  function selectedDetail() {
    if (!choice) return ''
    if (choice.projects.length === 1) return `<div class="sv-detail">
      <ul class="sv-chips" aria-label="Projeto selecionado"><li data-primary>${esc(choice.projects[0].name)}</li></ul></div>`
    // Vários projetos: o principal já vem marcado (em foco, salvo ou o primeiro); um clique no chip troca.
    return `<div class="sv-detail"><fieldset class="sv-pick-primary" aria-describedby="sv-primary-hint">
      <legend>Projeto principal</legend>
      <div class="sv-chips">${choice.projects.map(p => {
        const on = p.id === choice.primaryId
        return `<label class="sv-chip"><input type="radio" name="sv-primary" value="${esc(p.id)}"${on ? ' checked' : ''}>
          ${on ? icon('check') : ''}<span>${esc(p.name)}</span></label>`
      }).join('')}</div>
      <p class="sv-chip-hint" id="sv-primary-hint">É onde o orquestrador trabalha e onde o resultado final é integrado. Clique em outro para trocar.</p>
    </fieldset></div>`
  }

  // --- telas ---------------------------------------------------------------

  function viewLoading() {
    return `<h1 tabindex="-1">Configurar o Legion</h1>
      <p class="sv-watch" role="status"><span class="sv-pulse" aria-hidden="true"></span>Verificando projetos, equipes e bots…</p>`
  }

  function viewNoProjects() {
    const failed = plan.kind === 'unavailable'
    return `${stepper()}<h1 tabindex="-1">${failed ? 'Não foi possível ler os projetos' : 'Nenhum projeto no Orca ainda'}</h1>
      ${lead(failed ? esc(messages.unavailable) + ' Confira o Orca e verifique de novo.'
        : 'O Legion trabalha nos repositórios Git que o Orca já conhece. Adicione um e esta tela continua sozinha.')}
      ${failed ? '' : warnings()}
      ${failed ? '' : `<section class="sv-card"><h2>Como adicionar no Orca</h2><ol class="sv-howto">
        <li>Abra <b>Projetos → Adicionar projeto</b></li>
        <li>Escolha a pasta de um repositório Git</li>
        <li>Volte aqui: o Legion encontra sozinho</li></ol>
        <p class="sv-tip">Vários repositórios do mesmo produto? Crie um <b>grupo</b> no Orca: o Legion sugere o grupo inteiro de uma vez.</p></section>
      <p class="sv-watch"><span class="sv-pulse" aria-hidden="true"></span>Procurando projetos no Orca. Não precisa clicar em atualizar.</p>`}
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-projects">Verificar agora</button>
        <button type="button" class="sv-link" data-sv="advanced">Configuração avançada</button></div>
      ${statusLine()}`
  }

  function groupRow(key, suggestedKey) {
    const option = model.options.get(key)
    const selected = choice?.key === key
    return `<label class="sv-option" data-sv-option>
      <input type="radio" name="sv-project" value="${esc(key)}"${selected ? ' checked' : ''}>
      <span class="sv-text">${optionLabel(key, option)}</span>
      ${key === suggestedKey ? '<span class="sv-badge">Sugerido</span>' : ''}</label>
      ${selected ? selectedDetail() : ''}`
  }

  function groupsPanel(suggestedKey) {
    const keys = [...model.options.keys()].filter(key => model.options.get(key).id)
    if (!keys.length) return '<p class="sv-empty">Nenhum grupo no Orca. Marque os projetos na aba Projetos.</p>'
    const first = keys.includes(suggestedKey) ? suggestedKey : null
    const others = keys.filter(key => key !== first)
    return `${first ? `<fieldset class="sv-options"><legend class="sv-visually-hidden">Sugestão</legend>${groupRow(first, first)}</fieldset>` : ''}
      ${others.length ? `<fieldset class="sv-options">${first ? '<legend>Outros grupos</legend>' : '<legend class="sv-visually-hidden">Grupos</legend>'}
        ${others.map(key => groupRow(key, first)).join('')}</fieldset>` : ''}`
  }

  function projectsPanel() {
    const label = project => model.names.get(project.name) > 1 ? `<small>${esc(project.root)}</small>` : ''
    return `${model.sections.map(section => `<fieldset class="sv-options"><legend>${esc(section.name)}</legend>
      ${section.projects.map(project => `<label class="sv-option">
        <input type="checkbox" name="sv-pick" value="${esc(project.id)}"${picked.has(project.id) ? ' checked' : ''}>
        <span class="sv-text"><b>${esc(project.name)}</b>${label(project)}</span>
        ${project.id === model.suggested?.id ? '<span class="sv-badge">Em foco</span>' : ''}</label>`).join('')}</fieldset>`).join('')}`
  }

  function viewProjects() {
    if (plan.kind === 'none' || plan.kind === 'unavailable') return viewNoProjects()
    const suggestedKey = plan.key
    const tabs = [['groups', 'Grupos'], ['projects', 'Projetos']]
    return `${stepper()}<h1 tabindex="-1">Onde a equipe vai trabalhar?</h1>
      ${lead(suggestedKey && model.suggested ? 'Sugerimos o grupo do projeto que está aberto no Orca. Confira e continue.'
        : suggestedKey ? 'Sugerimos a única opção encontrada. Confira e continue.'
          : 'Escolha um grupo inteiro ou marque os projetos um a um.')}
      ${warnings()}
      <div class="sv-tabs" role="tablist" aria-label="Escolher por">${tabs.map(([key, label]) =>
        `<button type="button" role="tab" id="sv-tab-${key}" aria-controls="sv-panel" aria-selected="${key === tab}"
          tabindex="${key === tab ? 0 : -1}" data-sv="tab" data-tab="${key}">${label}</button>`).join('')}</div>
      <div class="sv-panel" id="sv-panel" role="tabpanel" aria-labelledby="sv-tab-${tab}">
        ${tab === 'groups' ? groupsPanel(suggestedKey) : projectsPanel()}</div>
      ${choice ? `<div class="sv-actions"><button type="button" class="sv-primary" data-sv="projects-continue">
        Continuar com ${projectCount(choice.projects.length)} ${icon('arrow')}</button></div>` : ''}
      ${statusLine()}`
  }

  function setTab(next) {
    if (next === tab || !['groups', 'projects'].includes(next)) return
    tab = next
    if (tab === 'projects') picked = new Set(choice?.projects.map(p => p.id) ?? [])
    else if (choice && !choice.groupId) {
      choice = null
      team = null
      draft = null
    }
    render()
    query('#sv-tab-' + tab)?.focus()
  }

  function createCard() {
    const role = orchestrator()
    const name = nameOfTeam()
    const projects = resume ? resume.repos ?? [] : choice?.projects.map(p => p.name) ?? []
    const primary = resume ? projects[0] : choice?.projects.find(p => p.id === choice.primaryId)?.name
    const text = role ? creationRequest(role, { grupo: name, scope: 'group', ui: primary,
      repos: projects.filter(p => p !== primary).join(',') }, { name }) : ''
    return `<section class="sv-card" data-sv-create><h2>Criar o bot ${esc(name)}</h2>
      ${text ? `<p>Copie o pedido, cole em qualquer chat do Orca e confirme no cartão que aparecer.</p>
        <button type="button" class="sv-primary" data-sv="copy-request">Copiar pedido de criação</button>
        <label class="sv-field" data-sv-request-field hidden>Pedido de criação<textarea readonly rows="6" data-sv-request>${esc(text)}</textarea></label>` : ''}
      <details class="sv-details"><summary>Prefiro criar manualmente</summary><ol class="sv-howto">
        <li>Abra <b>Espaços de Trabalho → Bots → +</b></li>
        <li>Em <b>Novo bot em</b>, escolha <b>Este computador</b></li>
        <li>Use o agente Claude, Codex ou Antigravity${name ? ' e o nome ' + esc(name) : ''}</li></ol></details>
    </section>`
  }

  function viewBots() {
    if (rosterError && !roster) {
      return `${stepper()}<h1 tabindex="-1">Não foi possível ler os bots</h1>
        ${lead(esc(problem(rosterError)))}
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-bots">Verificar agora</button></div>${statusLine()}`
    }
    if (bots.missing) {
      return `${stepper()}<h1 tabindex="-1">O bot vinculado não foi encontrado</h1>
        ${lead('A equipe ' + esc(nameOfTeam()) + ' já tem um bot vinculado, mas ele não aparece entre os bots locais do Orca. Confira o cadastro em Espaços de Trabalho → Bots.')}
        ${bots.ignored.length ? ignoredList(bots.ignored) : ''}
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-bots">Verificar agora</button>
          <button type="button" class="sv-secondary" data-sv="activation">Abrir a Ativação</button></div>${statusLine()}`
    }
    if (!bots.available.length) {
      return `${stepper()}<h1 tabindex="-1">Nenhum bot livre</h1>
        ${lead('O orquestrador precisa de um bot local só dele. ' + (bots.ignored.length
          ? 'Encontramos ' + count(bots.ignored.length, 'bot') + ', mas ' + (bots.ignored.length === 1 ? 'ele não serve:' : 'nenhum serve:')
          : 'Ainda não há bots neste computador.'))}
        ${bots.ignored.length ? ignoredList(bots.ignored) : ''}
        ${createCard()}
        <p class="sv-watch"><span class="sv-pulse" aria-hidden="true"></span>Procurando bots. Esta tela detecta sozinha quando um aparecer.</p>
        <div class="sv-actions"><button type="button" class="sv-secondary" data-sv="recheck-bots">Verificar agora</button></div>
        ${statusLine()}`
    }
    const { why } = bots.recommended
    const recommendedId = bots.recommended.bot?.id
    const chosen = bots.available.find(bot => bot.id === botId)
    return `${stepper()}<h1 tabindex="-1">Qual bot vai coordenar a equipe?</h1>
      ${lead((bots.available.length === 1 ? 'Encontramos 1 bot livre neste computador.'
        : 'Encontramos ' + bots.available.length + ' bots livres neste computador.') +
        (why === 'Mesmo nome' ? ' Recomendamos o que tem o mesmo nome da equipe.'
          : why ? ' Recomendamos o que já tem a skill Legion.' : bots.available.length > 1 ? ' Escolha um.' : ''))}
      <fieldset class="sv-bots"><legend class="sv-visually-hidden">Bots livres</legend>${[...bots.available].sort((a, b) =>
        Number(b.id === recommendedId) - Number(a.id === recommendedId)).map(bot => `<label class="sv-bot">
        <input type="radio" name="sv-bot" value="${esc(bot.id)}"${bot.id === botId ? ' checked' : ''}>
        <span class="sv-avatar" aria-hidden="true">${esc(initials(bot.name))}</span>
        <span class="sv-text"><b>${esc(bot.label || bot.name)}</b><small>${esc(botMeta(bot) || 'Bot local')}</small></span>
        ${bot.id === recommendedId && why ? `<span class="sv-badge">${esc(why)}</span>` : ''}
        <span class="sv-tick" aria-hidden="true">${icon('check')}</span></label>`).join('')}</fieldset>
      ${bots.ignored.length ? `<details class="sv-details"><summary>${bots.ignored.length === 1 ? '1 bot não aparece nesta lista'
        : bots.ignored.length + ' bots não aparecem nesta lista'}</summary>${ignoredList(bots.ignored)}</details>` : ''}
      ${creating ? createCard() : `<button type="button" class="sv-add" data-sv="create-bot"><span class="sv-add-icon" aria-hidden="true">+</span>
        <span class="sv-text"><b>Criar um bot novo</b><small>Um bot só para coordenar esta equipe</small></span></button>`}
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="bot-continue"${chosen ? '' : ' disabled'}>
        ${chosen ? 'Continuar com ' + esc(chosen.name) : 'Escolha um bot'} ${icon('arrow')}</button></div>
      ${statusLine()}`
  }

  function teamControl() {
    if (!team.exact || (team.exact.length < 2 && !team.changed.length)) return ''
    const options = [
      ...team.exact.map(item => [item.id + ':reuse', 'Reutilizar ' + item.name]),
      ...team.changed.map(item => [item.id + ':update', 'Atualizar a composição de ' + item.name]),
      ...(!team.exact.length ? [['new', 'Criar a equipe ' + team.name]] : []),
    ]
    const value = team.kind === 'new' ? 'new' : team.kind === 'choose' ? '' : team.team.id + ':' + team.kind
    return `<label class="sv-field">Equipe<select data-sv-team>${value ? '' : '<option value="">Escolha a equipe</option>'}
      ${options.map(([key, label]) => `<option value="${esc(key)}"${key === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`
  }

  function viewSummary() {
    const bot = currentBot()
    const projects = resume ? (resume.repos ?? []) : choice.projects.map(p => p.name)
    const primary = resume ? null : choice.projects.find(p => p.id === choice.primaryId)
    const where = resume ? projectCount(projects.length) + (projects.length ? ' · ' + projects.join(', ') : '')
      : (choice.groupId ? choice.name + ' · ' : '') + projectCount(choice.projects.length)
    const ready = bot && team.kind !== 'choose'
    const pendingTeam = team.kind === 'choose'
    const teamText = teamLabel(team, roles()) + (draft ? ' · personalizada' : '')
    return `${stepper()}<h1 tabindex="-1">${auto ? 'Encontramos tudo' : 'Tudo pronto para configurar'}</h1>
      ${lead(auto ? 'Nada precisa de escolha, então o setup começou por aqui. Confira e configure com um clique.'
        : 'Confira e configure com um clique.')}
      ${resume ? '' : warnings()}
      <ul class="sv-summary">
        <li><span class="sv-mark" data-state="done">${check}</span><div class="sv-text"><b>Projetos</b>
          <small>${esc(where)}</small>${primary && projects.length > 1 ? `<small>Principal · ${esc(primary.name)}</small>` : ''}</div>
          ${resume ? '' : '<button type="button" class="sv-secondary" data-sv="to-projects">Trocar</button>'}</li>
        <li><span class="sv-mark" data-state="${pendingTeam ? 'todo' : 'done'}">${pendingTeam ? warn : check}</span>
          <div class="sv-text"><b>Equipe</b><small>${esc(teamText)}</small>${teamControl()}</div>
          <button type="button" class="sv-secondary" data-sv="customize"${pendingTeam ? ' disabled' : ''}>Personalizar</button></li>
        <li><span class="sv-mark" data-state="${bot ? 'done' : 'todo'}">${bot ? check : warn}</span><div class="sv-text"><b>Orquestrador</b>
          <small>${bot ? 'Bot ' + esc(bot.name) + ' · ' + esc(agentLabel(bot.agent)) + (bots.bound ? ' · já vinculado' : '') : 'Escolha um bot'}</small></div>
          ${bots.bound ? '' : '<button type="button" class="sv-secondary" data-sv="to-bot">Trocar</button>'}</li>
      </ul>
      <p class="sv-note">Ao configurar, o Legion ${resume || team.kind === 'reuse' ? 'confere a equipe' : 'cria a equipe'}, vincula o bot, faz backup, instala a identidade e a skill e confere projetos e provedores.</p>
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="run"${ready ? '' : ' disabled'}>Configurar tudo</button>
        <p class="sv-hint">Deixe o bot sem conversas em andamento durante a configuração.</p></div>
      ${statusLine()}`
  }

  function viewRunning() {
    const bot = currentBot()
    const name = nameOfTeam()
    const existing = resume || team.kind === 'reuse'
    const size = count(run.domain?.profiles?.length || roles(), 'perfil', 'perfis') + ' · ' +
      projectCount(run.domain?.repos?.length ?? choice?.projects.length ?? 0)
    const labels = {
      team: [existing ? 'Equipe conferida' : 'Equipe criada', existing ? 'Conferindo a equipe…' : 'Criando a equipe…',
        existing ? 'Equipe não conferida' : 'Equipe não criada', size],
      bind: ['Bot ' + (bot?.name ?? '') + ' vinculado', 'Vinculando o bot ' + (bot?.name ?? '') + '…', 'Bot não vinculado', ''],
      activate: ['Identidade e skill instaladas', 'Instalando identidade e skill…', 'Identidade e skill não instaladas',
        'backup salvo antes de alterar'],
      check: ['Projetos e provedores conferidos', 'Conferindo projetos e provedores…', 'Conferência incompleta', ''],
    }
    const index = phases.indexOf(run.phase)
    return `${stepper()}<h1 tabindex="-1">${run.error || run.review ? 'A configuração parou' : 'Configurando a equipe ' + esc(name)}</h1>
      ${lead(run.error || run.review ? 'O que já foi feito está salvo. Resolva o item abaixo e continue de onde parou.'
        : 'Leva cerca de meio minuto. Mantenha o painel aberto até terminar.')}
      <progress class="sv-progress" max="${phases.length}" value="${run.done ? phases.length : index}" aria-label="Progresso da configuração"></progress>
      <ol class="sv-checklist" aria-live="polite">${phases.map((phase, i) => {
        const state = run.done || i < index ? 'done' : i === index ? (run.error || run.review ? 'failed' : 'current') : 'todo'
        const [title, busy, failed, detail] = labels[phase]
        return `<li data-state="${state}"><span class="sv-mark" data-state="${state}">${state === 'done' ? check : state === 'failed' ? warn
          : state === 'current' ? '<i class="sv-spinner"></i>' : ''}</span><div class="sv-text"><b>${esc(state === 'current' ? busy : state === 'failed' ? failed : title)}</b>
          ${detail && state === 'done' ? `<small>${esc(detail)}</small>` : ''}</div></li>`
      }).join('')}</ol>
      ${run.review ? `<div class="sv-warning" role="alert"><b>Revisão necessária</b><p>O bot tem edições locais ou outro vínculo. Confira a prévia na Ativação: o instalador offline pede sua confirmação antes de substituir arquivos.</p>
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="activation">Abrir a Ativação</button></div></div>` : ''}
      ${run.error ? `<div class="sv-warning" role="alert"><p>${esc(problem(run.error))}</p>
        <div class="sv-actions">${!run.domain && ['changed', 'conflict', 'partial', 'binding'].includes(run.error.message)
          ? '<button type="button" class="sv-primary" data-sv="refresh-projects">Atualizar projetos e revisar</button>'
          : '<button type="button" class="sv-primary" data-sv="retry">Tentar de novo</button>'}
        ${run.domain?.botId ? '<button type="button" class="sv-secondary" data-sv="activation">Abrir a Ativação</button>' : ''}</div></div>` : ''}`
  }

  function viewDone() {
    const bot = currentBot()
    const domain = run.domain
    const profiles = domain.profiles?.filter(profile => profile.enabled) ?? []
    const issues = run.coverage?.filter(row => !row.startsWith('Projeto · ')).length ?? 0
    const repos = domain.repos ?? []
    const primary = domain.targets?.find(target => target.primary)?.alias ?? repos[0]
    const attention = issues ? 1 : 0
    const item = (ok, title, detail, extra = '') => `<li><span class="sv-mark" data-state="${ok ? 'done' : 'warn'}">${ok ? check : warn}</span>
      <div class="sv-text"><b>${title}</b><small>${detail}</small>${extra}</div></li>`
    return `<p class="sv-kicker">Configuração concluída</p><h1 tabindex="-1">A equipe ${esc(domain.name)} está pronta</h1>
      ${lead(attention ? 'O Legion conferiu tudo sozinho. ' + (attention === 1 ? 'Só um item pede sua atenção.' : attention + ' itens pedem sua atenção.')
        : 'O Legion conferiu tudo sozinho.')}
      <ul class="sv-summary">
        ${item(true, 'Bot ' + esc(bot?.name ?? domain.botName) + ' ativo', 'Identidade e skill conferidas · ' + count(run.files || 4, 'arquivo'))}
        ${item(!issues, issues ? count(issues, 'projeto pede', 'projetos pedem') + ' conferência' : projectCount(repos.length) + (repos.length === 1 ? ' encontrado' : ' encontrados'),
          issues ? 'Confira o cadastro e a raiz Git em Equipe → Diagnóstico.' : esc(primary) + (repos.length > 1 ? ' (principal) e mais ' + count(repos.length - 1, 'repositório') : ' (principal)'))}
        ${item(true, count(profiles.length, 'perfil pronto', 'perfis prontos'), (profiles.length > 1 ? 'Orquestrador e ' + count(profiles.length - 1, 'especialista') : 'Orquestrador') +
          ' · usam as contas do Orca')}
      </ul>
      <section class="sv-card"><h2>Sugestão para o primeiro pedido</h2><p class="sv-quote">${esc(firstRequest(primary ? [primary, ...repos.filter(r => r !== primary)] : repos))}</p></section>
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="open-chat">${icon('chat')}Abrir conversa com ${esc(bot?.name ?? domain.botName)}</button>
        <button type="button" class="sv-secondary" data-sv="finish-profiles">Personalizar equipe</button>
        <button type="button" class="sv-secondary" data-sv="finish-flow">Ir para o Fluxo</button></div>
      ${statusLine()}`
  }

  function render() {
    const views = { loading: viewLoading, projects: viewProjects, bot: viewBots, summary: viewSummary, running: viewRunning, done: viewDone }
    if (!views[step]) return
    root.dataset.step = step
    remember()
    const focused = root.contains(document.activeElement) ? document.activeElement : null
    const name = focused?.name || focused?.dataset?.sv
    root.innerHTML = views[step]()
    if (name) {
      const again = [...root.querySelectorAll('input, select, button')].find(el => (el.name || el.dataset.sv) === name &&
        (!focused.value || el.value === focused.value))
      again?.focus({ preventScroll: true })
    }
  }

  // --- subtelas reaproveitadas ---------------------------------------------

  const selectionPayload = base => ({
    ...base,
    revision: inventory.teams.find(t => t.id === base.teamId)?.revision,
    tokens: base.projectIds.map(id => inventory.projects.find(p => p.id === id)?.token),
  })
  function basePayload() {
    const saved = team.kind === 'reuse' || team.kind === 'update' ? team.team : null
    return {
      projectIds: choice.projects.map(p => p.id), primaryId: choice.primaryId, groupId: choice.groupId,
      name: saved?.name || team.name, teamId: saved?.id || null, ...(team.kind === 'update' && { update: true }),
    }
  }

  function customize() {
    if (resume) {
      onAdvanced?.(resume.id)
      return
    }
    stop()
    step = 'team'
    const target = document.createElement('div')
    target.className = 'st-team'
    root.replaceChildren(target)
    const payload = basePayload()
    mounted = mountSuggestedTeam(target, {
      projects: choice.projects.map(p => p.name),
      primary: choice.projects.find(p => p.id === choice.primaryId)?.name ?? '',
      reloadProjects: () => { mounted?.(); mounted = null; void refreshProjects() },
      async load(signal) {
        const [data, catalog] = await Promise.all([
          request('previewSelectedTeam', selectionPayload(payload), signal),
          request('teamCatalog', payload.teamId ? { domainId: payload.teamId } : {}, signal),
        ])
        return { ...data, catalog }
      },
      async save({ team: current, draftRevision, profileId, values, requestId }, signal) {
        if (!current.id) return request('saveSelectedProfile', {
          choice: selectionPayload(payload), draftRevision, profileId, values,
        }, signal)
        const updated = await request('saveContextualProfile', {
          domainId: current.id, revision: current.revision, profileId, values, requestId,
        }, signal)
        const entry = inventory.teams.find(t => t.id === updated.id)
        if (entry) entry.revision = updated.revision
        return { team: { ...current, profiles: updated.profiles, revision: updated.revision } }
      },
      finish: next => {
        draft = next
        go('summary')
      },
      back: () => go('summary'),
    })
  }

  // --- configurar tudo -----------------------------------------------------

  async function configure() {
    const bot = currentBot()
    if (!bot) return
    run ??= { phase: 'team', domain: null }
    run.error = null
    run.review = false
    go('running')
    const signal = scope.signal
    const phase = name => {
      run.phase = name
      if (!disposed) render()
    }
    try {
      if (!run.domain) {
        phase('team')
        if (resume) run.domain = await request('domain', { domainId: resume.id }, signal)
        else {
          const payload = {
            ...selectionPayload(basePayload()),
            ...(draft?.team.id && { revision: draft.team.revision }),
            ...(draft?.draftRevision !== undefined && { draftRevision: draft.draftRevision }),
          }
          run.domain = await request('confirmProjects', { ...payload, requestId: receipt(JSON.stringify(payload)) }, signal)
        }
        onSaved?.(run.domain)
      }
      phase('bind')
      if (!run.domain.botId) {
        const key = JSON.stringify(['bind', run.domain.id, run.domain.revision, bot.id])
        run.domain = await request('saveDomain', { domainId: run.domain.id, revision: run.domain.revision, patch: {},
          botId: bot.id, requestId: receipt(key) }, signal)
        onSaved?.(run.domain)
      } else if (run.domain.botId !== bot.id) throw new Error('binding')
      phase('activate')
      const snapshot = { domainId: run.domain.id, revision: run.domain.revision }
      let preview = await request('bootstrapPreview', snapshot, signal)
      if (!preview.verified) {
        // Rebinds and divergent files stay with the offline installer review.
        if (preview.requiresRebind || preview.requiresReplacements?.length) {
          run.review = true
          render()
          return
        }
        await request('activateDomain', { ...snapshot, hash: preview.hash }, signal)
        preview = await request('bootstrapPreview', snapshot, signal)
        if (!preview.verified) throw new Error('bootstrap')
      }
      run.files = preview.changes?.length
      onVerified?.(run.domain.id, run.domain.revision)
      phase('check')
      run.coverage = run.domain.targets ? await request('targetCoverage', snapshot, signal).catch(() => null) : null
      run.done = true
      forget()
      go('done')
    } catch (error) {
      if (signal.aborted || disposed) return
      run.error = error instanceof Error ? error : new Error(String(error))
      render()
      query('[role=alert]')?.focus?.()
    }
  }

  async function copyRequest(button) {
    const field = query('[data-sv-request]')
    if (!field) return
    try {
      await navigator.clipboard.writeText(field.value)
      status('Pedido copiado. Cole em um chat do Orca e confirme no cartão.')
    } catch {
      query('[data-sv-request-field]').hidden = false
      field.focus()
      field.select()
      status('Copie o pedido selecionado com ⌘C ou Ctrl+C.')
    }
    button.blur?.()
  }

  // --- eventos -------------------------------------------------------------

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-sv]')
    if (!button || button.disabled || step === 'team') return
    message = ''
    switch (button.dataset.sv) {
      case 'recheck-projects': void recheckProjects(true); break
      case 'recheck-bots': void recheckBots(true); break
      case 'refresh-projects': void refreshProjects(); break
      case 'advanced': onAdvanced?.(); break
      case 'back': back(); break
      case 'tab': setTab(button.dataset.tab); break
      case 'projects-continue': if (choice) afterProjects(); break
      case 'to-projects': go('projects'); break
      case 'to-bot': applyBots(); go('bot'); break
      case 'create-bot': creating = true; render(); query('[data-sv-create] h2')?.scrollIntoView?.({ block: 'nearest' }); break
      case 'copy-request': void copyRequest(button); break
      case 'bot-continue': if (currentBot()) go('summary'); break
      case 'customize': customize(); break
      case 'run': case 'retry': void configure(); break
      case 'activation': onActivation?.(run?.domain || resume || null); break
      case 'open-chat': {
        button.disabled = true
        status('Abrindo a conversa…')
        // Com a conversa aberta, o setup termina e o painel segue para o Fluxo.
        void request('openLeadChat', { domainId: run.domain.id }, scope.signal).then(() => onFinish?.(run.domain, 'flow'))
          .catch(() => status('Não encontramos a conversa principal do bot. Abra o bot em Espaços de Trabalho → Bots.'))
          .finally(() => { if (button.isConnected) button.disabled = false })
        break
      }
      case 'finish-profiles': onFinish?.(run.domain, 'profiles'); break
      case 'finish-flow': onFinish?.(run.domain, 'flow'); break
    }
  })

  root.addEventListener('change', event => {
    const target = event.target
    if (target.name === 'sv-project') {
      choice = projectChoice(model, target.value)
      team = planTeam(model, choice)
      draft = null
      run = null
      render()
    } else if (target.name === 'sv-pick') {
      if (target.checked) picked.add(target.value)
      else picked.delete(target.value)
      // Projetos marcados um a um: o principal é escolhido sozinho (equipe salva, em foco ou o primeiro).
      choice = pickedChoice(model, picked)
      team = choice ? planTeam(model, choice) : null
      draft = null
      run = null
      render()
    } else if (target.name === 'sv-bot') {
      botId = target.value
      render()
    } else if (target.name === 'sv-primary') {
      choice.primaryId = target.value
      render()
    } else if (Object.hasOwn(target.dataset, 'svTeam')) {
      const [id, kind] = target.value.split(':')
      const saved = [...team.exact, ...team.changed].find(item => item.id === id) || null
      team = { ...team, kind: saved ? kind : target.value === 'new' ? 'new' : 'choose', team: saved }
      draft = null
      applyBots()
      render()
    }
  })

  root.addEventListener('keydown', event => {
    const current = event.target.closest?.('[role=tab][data-tab]')
    if (!current || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = { Home: 'groups', End: 'projects' }[event.key] || (current.dataset.tab === 'groups' ? 'projects' : 'groups')
    setTab(next)
    query('#sv-tab-' + next)?.focus()
  })

  const visible = () => { if (!document.hidden && timer && step === 'projects') void recheckProjects() }
  document.addEventListener('visibilitychange', visible)
  void start().catch(error => {
    if (disposed || scope.signal.aborted) return
    rosterError = error
    status(problem(error))
  })

  return {
    // Sair da tela de conclusão por outro caminho (as abas do painel) também encerra o setup.
    finish() {
      if (step !== 'done' || !run?.domain) return false
      onFinish?.(run.domain, 'flow')
      return true
    },
    destroy() {
      disposed = true
      stop()
      scope.abort()
      mounted?.()
      document.removeEventListener('visibilitychange', visible)
      root.remove()
    },
  }
}
