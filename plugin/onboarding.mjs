import { createProjectSelection, messages, planTeam, suggestProjects } from './project-picker.mjs'
import { agentLabel, botChoices, ignoredReason, problem, recommendBot } from './domain-editor.mjs'
import { mountSuggestedTeam } from './team-suggestion.mjs'
import { creationRequest } from './review.mjs'
import { esc, icon, initials, request as send } from './ui.mjs'
import { list, t, tn } from './i18n.mjs'
import { takeoverNotice } from './domain-editor.mjs'
import { createdForLegion } from './bot-identity.mjs'
import { avatarMarkup } from './team-list.mjs'
import { endMarkup, mountRun } from './setup-run.mjs'

// O progresso do setup sobrevive ao painel ser recriado (por exemplo, ao sair
// para criar o bot no Orca). Fica no armazenamento do plugin e expira.
const progressKey = 'setup-progress-v1'
const progressAge = 12 * 3600 * 1000
const progressStore = () => globalThis.orca?.storage
const stepNames = [['bot', 'Orquestrador'], ['projects', 'Projetos'], ['team', 'Equipe'], ['summary', 'Resumo']]
const choiceSteps = stepNames.map(([key]) => key)
const phases = ['team', 'bind', 'activate', 'check']
// Cada etapa fica na tela o bastante para ser lida, mesmo quando termina antes disso.
const pace = { step: 1300, crew: 110, failed: 1900, still: 250, stillFailed: 1200 }
const projectPoll = 4000
const botPoll = 5000
const projectCount = n => tn(n, '{n} projeto', '{n} projetos')
const check = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>'
const people = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1M12.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4a5 5 0 0 1 3 4.6v1"/></svg>'
const graphIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9.5 10 7 7.5M14.5 10 17 7.5M12 15v2.5M15 12.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM7.5 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm13 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM14 19.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z"/></svg>'
const maxFaces = 4 // ícones por modelo no Resumo; os demais viram +n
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
  // Bot com identidade própria não é escolhido sozinho: a sugestão é criar um para o Legion.
  const free = available.filter(bot => !bot.inUse)
  return { available, ignored, bound: null, missing: false, free, recommended, pending: available.length !== 1 || !free.length }
}

// O setup começa pelo orquestrador. Só uma equipe já salva, com o bot definido, abre no Resumo.
export function firstStep({ resume = null, bots }) {
  return resume && !bots.pending ? 'summary' : 'bot'
}

// Depois do bot vêm os projetos, a menos que só exista um. Com a equipe já montada
// (`ready`), trocar o bot no Resumo volta direto para lá.
export function stepAfterBot({ resume = null, plan, settled = false, ready = false }) {
  if (resume) return 'summary'
  if (settled) return ready ? 'summary' : 'team'
  return plan?.kind === 'single' ? 'team' : 'projects'
}

// Situação da equipe no Resumo. `size` falta quando a equipe salva ainda não foi lida.
export function teamLabel(team, size = 0) {
  const specialists = size - 1
  return [
    ['resume', 'reuse'].includes(team.kind) && t('Equipe já salva'),
    team.kind === 'update' && t('Composição atualizada'),
    specialists > 0 && tn(specialists, 'Orquestrador e {n} especialista', 'Orquestrador e {n} especialistas'),
  ].filter(Boolean).join(' · ')
}

export function mountSetup(host, {
  domain: resume = null, ready = null, domains = () => [], request = send, focusedBot = '',
  onSaved, onVerified, onReady, onFinish, onAdvanced, onActivation, onBack,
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
  root.setAttribute('aria-label', t('Configuração do Legion'))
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
  let settled = false // projetos já confirmados: trocar o bot no Resumo não passa por eles de novo
  let lost = false // a equipe dos projetos escolhidos aponta para um bot que sumiu
  let draft = null
  let graphOn = true // a equipe nova já sai com o Graph; a pessoa pode desligar no Resumo
  let step = 'loading'
  let tab = 'groups'
  let picked = new Set()
  let auto = false
  let creating = false
  let suggested = null // agente e modelo do bot novo: null enquanto o Orca não respondeu
  let mounted = null
  let receipts = new Map()
  let run = null
  let scene = null // a tela de Configurar tudo, montada uma vez por execução
  let phaseAt = 0
  let message = ''
  let readiness = null
  let readinessKey = ''
  let entering = false // a entrada em cascata só vale ao abrir o Resumo
  const query = selector => root.querySelector(selector)

  const roles = () => roster?.roles?.length || 8
  const orchestrator = () => roster?.roles?.find(role => role.chave === 'orchestrator')
  const nameOfTeam = () => resume?.name || team?.team?.name || team?.name || ''
  const currentBot = () => bots?.missing ? null : bots?.bound || bots?.available.find(bot => bot.id === botId) || null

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
    // O bot é escolhido antes dos projetos: até lá, a equipe sugerida não decide qual bot usar.
    const saved = resume || (step === 'bot' && !lost ? null : team?.team) || null
    const boundId = resume || ['reuse', 'update'].includes(team?.kind) ? saved?.botId || null : null
    bots = botStep({ roster, domains: domains(), teamName: nameOfTeam(), ownId: saved?.id ?? null, boundId })
    if (!bots.available.some(bot => bot.id === botId)) botId = ''
    // Quem abre o setup pelo chat de um bot já disse qual bot quer usar, mesmo que ele esteja em uso.
    if (!botId && !bots.bound) botId = asked()?.id || bots.recommended.bot?.id || ''
  }

  const asked = () => bots?.available.find(bot => bot.id === focusedBot)

  // Volta à conclusão de uma equipe já configurada que ainda não teve Começar.
  async function reopen() {
    try {
      run = { phase: 'check', existing: ready.existing, domain: await request('domain', { domainId: resume.id }, scope.signal) }
    } catch {
      if (!disposed) onBack?.()
      return
    }
    if (disposed) return
    go('done', { focus: false })
    await verify(scope.signal)
    if (!disposed) render()
  }
  // Projetos e agentes da equipe pronta, para os avisos da conclusão.
  async function verify(signal) {
    const { id, revision, targets } = run.domain
    const [coverage, found] = await Promise.all([
      targets ? request('targetCoverage', { domainId: id, revision }, signal).catch(() => null) : null,
      request('teamReadiness', { domainId: id }, signal).catch(() => null),
    ])
    Object.assign(run, { coverage, readiness: found })
  }

  async function start() {
    if (ready) return reopen()
    step = 'loading'
    render()
    const [projects, inventoryOfBots, progress] = await Promise.all([resume ? null : readProjects(), readBots(),
      resume ? null : Promise.resolve(progressStore()?.get(progressKey)).catch(() => null)])
    if (disposed) return
    if (resume) team = { kind: 'resume', team: resume }
    else applyProjects(projects)
    settled = false
    applyBots(inventoryOfBots)
    const entry = (!resume && restore(progress)) || firstStep({ resume, bots })
    auto = Boolean(resume) && entry === 'summary'
    go(entry)
  }

  // --- progresso salvo -----------------------------------------------------

  let remembered = ''
  function remember() {
    if (resume || !choiceSteps.includes(step) || plan?.kind === 'none' || plan?.kind === 'unavailable') return
    const value = { step, tab, picked: [...picked], key: choice?.key ?? null,
      projectIds: choice?.projects.map(p => p.id) ?? [], primaryId: choice?.primaryId ?? '', botId, settled, graph: graphOn }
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
    if (!saved || !model || !(Date.now() - saved.at < progressAge) || !choiceSteps.includes(saved.step)) return null
    const pickBot = () => {
      applyBots()
      if (bots.available.some(bot => bot.id === saved.botId)) botId = saved.botId
    }
    // Sem projetos confirmados, a sugestão atual vale mais que a guardada.
    if (saved.step === 'bot' && !saved.settled) {
      pickBot()
      return 'bot'
    }
    const ids = Array.isArray(saved.projectIds) ? saved.projectIds : []
    const next = saved.key ? projectChoice(model, saved.key, saved.primaryId)
      : ids.length ? pickedChoice(model, new Set(ids), saved.primaryId) : null
    if (next && (next.projects.length !== ids.length || ids.some(id => !next.projects.some(p => p.id === id)))) return null
    if (!next && saved.step !== 'projects') return null
    choice = next
    team = choice ? planTeam(model, choice) : null
    draft = null
    graphOn = saved.graph !== false
    tab = ['groups', 'projects'].includes(saved.tab) && (saved.tab === 'projects' || model.groups.size) ? saved.tab : projectTab(model, choice)
    picked = new Set((saved.picked ?? []).filter(id => model.byId.has(id)))
    settled = Boolean(choice) && saved.step !== 'projects'
    pickBot()
    lost = settled && bots.missing
    // As personalizações ficam no rascunho da equipe: a etapa Equipe o carrega de novo.
    return !currentBot() ? 'bot' : saved.step === 'summary' ? 'team' : saved.step
  }

  // --- navegação -----------------------------------------------------------

  function go(next, { focus = true } = {}) {
    stop()
    mounted?.()
    mounted = null
    step = next
    if (step !== 'bot') lost = false
    // O erro mostrado no Resumo vale até a pessoa seguir para outra etapa.
    if (run && !['summary', 'running'].includes(step)) run.error = null
    if (choiceSteps.includes(step)) applyBots()
    entering = true
    render()
    entering = false
    if (focus) query('h1')?.focus()
    if (step === 'projects' && ['none', 'unavailable'].includes(plan?.kind)) poll(recheckProjects, projectPoll)
    if (step === 'bot' && !bots.bound && (creating || !bots.free?.length)) {
      void suggestLead()
      poll(recheckBots, botPoll)
    }
    if (step === 'summary') void checkReadiness()
  }

  // Voltar segue a ordem das etapas: Resumo → Equipe → Projetos → Orquestrador → fora do setup.
  function back() {
    if (step === 'running') {
      if (run?.review) toSummary()
      return
    }
    const previous = step === 'summary' ? (!resume ? 'team' : bots.bound ? null : 'bot')
      : step === 'team' ? 'projects' : step === 'projects' ? 'bot' : lost ? 'projects' : null
    auto = false
    // A equipe já salva por Configurar tudo segue para o Fluxo, que mostra o passo que falta.
    if (!previous) return onBack?.(run?.domain || null)
    settled = false
    go(previous)
  }

  // Da configuração de volta ao Resumo. Se a equipe já foi salva, daqui em diante só falta o bot dela.
  function toSummary(options) {
    if (!resume && run.domain) {
      forget()
      resume = run.domain
      team = { kind: 'resume', team: resume }
      draft = null
    }
    auto = false
    go('summary', options)
  }

  const afterBot = () => go(stepAfterBot({ resume, plan, settled, ready: Boolean(draft) }))
  function afterProjects() {
    settled = true
    applyBots()
    lost = bots.missing
    go(currentBot() ? 'team' : 'bot')
  }

  async function recheckProjects(manual = false) {
    const next = await readProjects()
    if (disposed || step !== 'projects') return
    const before = inventory?.projects.length ?? 0
    applyProjects(next)
    applyBots()
    if (plan.kind === 'none' || plan.kind === 'unavailable') {
      if (manual) status(plan.kind === 'none' ? t('Nenhum projeto ainda. Esta tela confere de novo sozinha.') : t(messages.unavailable))
      if (manual || before) render()
      return
    }
    status(tn(inventory.projects.length, '{n} projeto no Orca.', '{n} projetos no Orca.'))
    go(plan.kind === 'single' && currentBot() ? 'team' : 'projects')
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
    message = t('Projetos atualizados. Confira e continue.')
    go('team')
  }

  async function recheckBots(manual = false) {
    const next = await readBots()
    if (disposed || step !== 'bot') return
    if (!next) {
      if (manual) render()
      return
    }
    const known = new Set(bots.free?.map(bot => bot.id))
    const seen = new Set(bots.available.map(bot => bot.id))
    const before = JSON.stringify(bots.available)
    applyBots(next)
    if (bots.bound) return go(resume ? 'summary' : 'team')
    const found = bots.free?.filter(bot => !known.has(bot.id)) ?? []
    if (!bots.available.length) {
      if (manual) status(t('Nenhum bot livre ainda. Esta tela confere de novo sozinha.'))
      render()
      return
    }
    // Um bot criado agora com a própria identidade também é o que a pessoa acabou de fazer:
    // ele vem selecionado, com o aviso sobre as instruções.
    const own = bots.available.filter(bot => bot.inUse && !seen.has(bot.id))
    if (!found.length && own.length === 1) {
      creating = false
      botId = own[0].id
      status(t('Encontramos o bot {name}.', { name: own[0].name }))
      return go('bot')
    }
    // Sem novidade, a tela fica como está: o pedido aberto e a seleção não se perdem.
    if (!found.length) return manual || JSON.stringify(bots.available) !== before ? render() : undefined
    creating = false
    if (found.length === 1) botId = found[0].id
    status(found.length === 1 ? t('Encontramos o bot {name}.', { name: found[0].name })
      : tn(found.length, 'Encontramos {n} bot livre.', 'Encontramos {n} bots livres.'))
    if (found.length === 1) afterBot()
    else go('bot')
  }

  function status(text) {
    message = text
    const target = query('[data-sv-status]')
    if (target) target.textContent = text
  }

  // --- fragmentos ----------------------------------------------------------

  function stepper() {
    // Uma equipe salva já tem projetos e perfis: só falta o orquestrador.
    const steps = stepNames.filter(([key]) => !resume || !['projects', 'team'].includes(key))
    const at = steps.findIndex(([key]) => key === step)
    const index = at < 0 ? steps.length - 1 : at
    const nav = step === 'running' || choiceSteps.includes(step)
      ? `<button type="button" class="sv-back" data-sv="back">${icon('arrow')}${t('Voltar')}</button>` : ''
    return `${nav}<ol class="sv-steps" aria-label="${esc(t('Etapas da configuração'))}">${steps.map(([, label], i) => {
      const state = i < index ? 'done' : i === index ? 'current' : 'todo'
      return `<li data-state="${state}"${state === 'current' ? ' aria-current="step"' : ''}><span aria-hidden="true"></span>
        ${state === 'done' ? `<i class="sv-visually-hidden">${t('Concluída:')} </i>✓ ` : ''}${t(label)}</li>`
    }).join('')}</ol>`
  }
  const lead = text => `<p class="sv-lead">${text}</p>`
  const statusLine = () => `<p class="sv-status" role="status" data-sv-status>${esc(message)}</p>`
  const warnings = () => [
    messages[inventory?.status] && inventory.status !== 'empty' ? `<p class="sv-warning" role="status">${t(messages[inventory.status])}</p>` : '',
    inventory?.unavailableFolders?.length ? `<p class="sv-warning" role="status">${esc(t('Pastas sem Git ficam de fora: {folders}', { folders: inventory.unavailableFolders.join(', ') }))}</p>` : '',
  ].join('')
  const ignoredList = rows => `<ul class="sv-ignored">${rows.map(row =>
    `<li><b>${esc(row.name)}</b><span>${esc(ignoredReason(row))}</span></li>`).join('')}</ul>`
  const botMeta = bot => [agentLabel(bot.agent), bot.model].filter(Boolean).join(' · ')

  function optionLabel(key, option) {
    if (!option.id) return `<b>${esc(option.name)}</b><small>${t('Projeto avulso')}</small>`
    const focus = model.suggested && option.projects.some(p => p.id === model.suggested.id)
    const names = option.projects.slice(0, 3).map(p => p.name).join(', ') + (option.projects.length > 3 ? '…' : '')
    return `<b>${esc(option.name)} · ${projectCount(option.projects.length)}</b>
      <small>${focus ? esc(t('Inclui o projeto em foco, {name}', { name: model.suggested.name })) : esc(names)}</small>`
  }

  function selectedDetail() {
    if (!choice) return ''
    if (choice.projects.length === 1) return `<div class="sv-detail">
      <ul class="sv-chips" aria-label="${esc(t('Projeto selecionado'))}"><li data-primary>${esc(choice.projects[0].name)}</li></ul></div>`
    // Vários projetos: o principal já vem marcado (em foco, salvo ou o primeiro); um clique no chip troca.
    return `<div class="sv-detail"><fieldset class="sv-pick-primary" aria-describedby="sv-primary-hint">
      <legend>${t('Projeto principal')}</legend>
      <div class="sv-chips">${choice.projects.map(p => {
        const on = p.id === choice.primaryId
        return `<label class="sv-chip"><input type="radio" name="sv-primary" value="${esc(p.id)}"${on ? ' checked' : ''}>
          ${on ? icon('check') : ''}<span>${esc(p.name)}</span></label>`
      }).join('')}</div>
      <p class="sv-chip-hint" id="sv-primary-hint">${t('É onde o orquestrador trabalha e onde o resultado final é integrado. Clique em outro para trocar.')}</p>
    </fieldset></div>`
  }

  // --- telas ---------------------------------------------------------------

  function viewLoading() {
    return `<h1 tabindex="-1">${t('Configurar o Legion')}</h1>
      <p class="sv-watch" role="status"><span class="sv-pulse" aria-hidden="true"></span>${t('Verificando projetos, equipes e bots…')}</p>`
  }

  function viewNoProjects() {
    const failed = plan.kind === 'unavailable'
    return `${stepper()}<h1 tabindex="-1">${failed ? t('Não foi possível ler os projetos') : t('Nenhum projeto no Orca ainda')}</h1>
      ${lead(failed ? esc(t(messages.unavailable)) + ' ' + t('Confira o Orca e verifique de novo.')
        : t('O Legion trabalha nos repositórios Git que o Orca já conhece. Adicione um e esta tela continua sozinha.'))}
      ${failed ? '' : warnings()}
      ${failed ? '' : `<section class="sv-card"><h2>${t('Como adicionar no Orca')}</h2><ol class="sv-howto">
        <li>${t('Abra <b>Projetos → Adicionar projeto</b>')}</li>
        <li>${t('Escolha a pasta de um repositório Git')}</li>
        <li>${t('Volte aqui: o Legion encontra sozinho')}</li></ol>
        <p class="sv-tip">${t('Vários repositórios do mesmo produto? Crie um <b>grupo</b> no Orca: o Legion sugere o grupo inteiro de uma vez.')}</p></section>
      <p class="sv-watch"><span class="sv-pulse" aria-hidden="true"></span>${t('Procurando projetos no Orca. Não precisa clicar em atualizar.')}</p>`}
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-projects">${t('Verificar agora')}</button>
        <button type="button" class="sv-link" data-sv="advanced">${t('Configuração avançada')}</button></div>
      ${statusLine()}`
  }

  function groupRow(key, suggestedKey) {
    const option = model.options.get(key)
    const selected = choice?.key === key
    return `<label class="sv-option" data-sv-option>
      <input type="radio" name="sv-project" value="${esc(key)}"${selected ? ' checked' : ''}>
      <span class="sv-text">${optionLabel(key, option)}</span>
      ${key === suggestedKey ? `<span class="sv-badge">${t('Sugerido')}</span>` : ''}</label>
      ${selected ? selectedDetail() : ''}`
  }

  function groupsPanel(suggestedKey) {
    const keys = [...model.options.keys()].filter(key => model.options.get(key).id)
    if (!keys.length) return `<p class="sv-empty">${t('Nenhum grupo no Orca. Marque os projetos na aba Projetos.')}</p>`
    const first = keys.includes(suggestedKey) ? suggestedKey : null
    const others = keys.filter(key => key !== first)
    return `${first ? `<fieldset class="sv-options"><legend class="sv-visually-hidden">${t('Sugestão')}</legend>${groupRow(first, first)}</fieldset>` : ''}
      ${others.length ? `<fieldset class="sv-options">${first ? `<legend>${t('Outros grupos')}</legend>` : `<legend class="sv-visually-hidden">${t('Grupos')}</legend>`}
        ${others.map(key => groupRow(key, first)).join('')}</fieldset>` : ''}`
  }

  function projectsPanel() {
    const label = project => model.names.get(project.name) > 1 ? `<small>${esc(project.root)}</small>` : ''
    return `${model.sections.map(section => `<fieldset class="sv-options"><legend>${esc(section.name)}</legend>
      ${section.projects.map(project => `<label class="sv-option">
        <input type="checkbox" name="sv-pick" value="${esc(project.id)}"${picked.has(project.id) ? ' checked' : ''}>
        <span class="sv-text"><b>${esc(project.name)}</b>${label(project)}</span>
        ${project.id === model.suggested?.id ? `<span class="sv-badge">${t('Em foco')}</span>` : ''}</label>`).join('')}</fieldset>`).join('')}`
  }

  function viewProjects() {
    if (plan.kind === 'none' || plan.kind === 'unavailable') return viewNoProjects()
    const suggestedKey = plan.key
    const tabs = [['groups', t('Grupos')], ['projects', t('Projetos')]]
    return `${stepper()}<h1 tabindex="-1">${t('Onde a equipe vai trabalhar?')}</h1>
      ${lead(suggestedKey && model.suggested ? t('Sugerimos o grupo do projeto que está aberto no Orca. Confira e continue.')
        : suggestedKey ? t('Sugerimos a única opção encontrada. Confira e continue.')
          : t('Escolha um grupo inteiro ou marque os projetos um a um.'))}
      ${warnings()}
      <div class="sv-tabs" role="tablist" aria-label="${esc(t('Escolher por'))}">${tabs.map(([key, label]) =>
        `<button type="button" role="tab" id="sv-tab-${key}" aria-controls="sv-panel" aria-selected="${key === tab}"
          tabindex="${key === tab ? 0 : -1}" data-sv="tab" data-tab="${key}">${label}</button>`).join('')}</div>
      <div class="sv-panel" id="sv-panel" role="tabpanel" aria-labelledby="sv-tab-${tab}">
        ${tab === 'groups' ? groupsPanel(suggestedKey) : projectsPanel()}</div>
      ${choice ? `<div class="sv-actions"><button type="button" class="sv-primary" data-sv="projects-continue">
        ${tn(choice.projects.length, 'Continuar com {n} projeto', 'Continuar com {n} projetos')} ${icon('arrow')}</button></div>` : ''}
      ${statusLine()}`
  }

  async function suggestLead() {
    if (suggested) return
    const values = await request('leadSuggestion', {}, scope.signal).catch(() => ({}))
    if (disposed || suggested) return
    suggested = values ?? {}
    if (step === 'bot' && query('[data-sv-create]')) render()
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
    const role = orchestrator() && { ...orchestrator(), ...suggested }
    // Antes dos projetos pode não haver equipe sugerida: o bot recebe o nome do Legion.
    const name = nameOfTeam() || 'Legion'
    const projects = resume ? resume.repos ?? [] : choice?.projects.map(p => p.name) ?? []
    const primary = resume ? projects[0] : choice?.projects.find(p => p.id === choice.primaryId)?.name
    const text = role ? creationRequest(role, { grupo: name, scope: 'group', ui: primary,
      repos: projects.filter(p => p !== primary).join(',') }, { name }) : ''
    // `orca bot create` só funciona no chat de um bot: sem nenhum, a criação é manual.
    const canPaste = Boolean(text && roster?.bots?.length)
    const offered = suggested?.agente ? [agentLabel(suggested.agente), suggested.modelo, suggested.esforco].filter(Boolean).join(' · ') : ''
    const manual = `<ol class="sv-howto">
        <li>${t('Abra <b>Espaços de Trabalho → Bots → +</b>')}</li>
        <li>${t('Em <b>Novo bot em</b>, escolha <b>Este computador</b>')}</li>
        <li>${name ? esc(t('Use qualquer agente do Orca e o nome {name}', { name })) : t('Use qualquer agente do Orca')}
          ${offered ? `<small>${esc(t('Sugerido'))} · ${esc(offered)}</small>` : ''}</li></ol>`
    return `<section class="sv-card" data-sv-create><h2>${esc(t('Criar o bot {name}', { name }))}</h2>
      ${canPaste ? `<p>${t('Copie o pedido, cole no chat de outro bot e confirme no cartão que aparecer.')}</p>
        <button type="button" class="sv-primary" data-sv="copy-request"${suggested ? '' : ' disabled aria-busy="true"'}>${t('Copiar pedido de criação')}</button>
        <label class="sv-field" data-sv-request-field hidden>${t('Pedido de criação')}<textarea readonly rows="6" data-sv-request>${esc(text)}</textarea></label>
        <details class="sv-details"><summary>${t('Prefiro criar manualmente')}</summary>${manual}</details>` : manual}
    </section>`
  }

  function viewBots() {
    if (rosterError && !roster) {
      return `${stepper()}<h1 tabindex="-1">${t('Não foi possível ler os bots')}</h1>
        ${lead(esc(problem(rosterError)))}
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-bots">${t('Verificar agora')}</button></div>${statusLine()}`
    }
    if (bots.missing) {
      return `${stepper()}<h1 tabindex="-1">${t('O bot vinculado não foi encontrado')}</h1>
        ${lead(esc(t('A equipe {team} já tem um bot vinculado, mas ele não aparece entre os bots locais do Orca. Confira o cadastro em Espaços de Trabalho → Bots.', { team: nameOfTeam() })))}
        ${bots.ignored.length ? ignoredList(bots.ignored) : ''}
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="recheck-bots">${t('Verificar agora')}</button>
          <button type="button" class="sv-secondary" data-sv="activation">${t('Abrir a Ativação')}</button></div>${statusLine()}`
    }
    if (!bots.available.length) {
      return `${stepper()}<h1 tabindex="-1">${bots.ignored.length ? t('Nenhum bot livre') : t('Crie o bot orquestrador')}</h1>
        ${lead(esc(t('O orquestrador precisa de um bot local só dele.') + ' ' + (bots.ignored.length
          ? tn(bots.ignored.length, 'Encontramos {n} bot, mas ele não serve:', 'Encontramos {n} bots, mas nenhum serve:')
          : t('Ainda não há bots neste computador.'))))}
        ${bots.ignored.length ? ignoredList(bots.ignored) : ''}
        ${createCard()}
        <p class="sv-watch"><span class="sv-pulse" aria-hidden="true"></span>${t('Procurando bots. Esta tela detecta sozinha quando um aparecer.')}</p>
        <div class="sv-actions"><button type="button" class="sv-secondary" data-sv="recheck-bots">${t('Verificar agora')}</button></div>
        ${statusLine()}`
    }
    const { why } = bots.recommended
    const busy = !bots.free?.length && !asked()
    const recommendedId = bots.recommended.bot?.id
    const chosen = bots.available.find(bot => bot.id === botId)
    return `${stepper()}<h1 tabindex="-1">${t('Qual bot vai coordenar a equipe?')}</h1>
      ${lead(esc(asked() ? t('{name} está aberto no Orca e já vem selecionado. Você pode escolher outro.', { name: asked().name }) : busy ? t('Recomendamos criar um bot só para o Legion. Os bots abaixo já têm instruções próprias.')
        : tn(bots.available.length, 'Encontramos {n} bot livre neste computador.', 'Encontramos {n} bots livres neste computador.') +
        (why === 'Mesmo nome' ? ' ' + t('Recomendamos o que tem o mesmo nome da equipe.')
          : why ? ' ' + t('Recomendamos o que já tem a skill Legion.') : bots.available.length > 1 ? ' ' + t('Escolha um.') : '')))}
      ${busy ? createCard() : ''}
      <fieldset class="sv-bots"><legend class="sv-visually-hidden">${busy ? t('Bots em uso') : t('Bots livres')}</legend>${[...bots.available].sort((a, b) =>
        Number(b.id === recommendedId) - Number(a.id === recommendedId)).map(bot => `<label class="sv-bot">
        <input type="radio" name="sv-bot" value="${esc(bot.id)}"${bot.id === botId ? ' checked' : ''}>
        <span class="sv-avatar" aria-hidden="true">${esc(initials(bot.name))}</span>
        <span class="sv-text"><b>${esc(bot.label || bot.name)}</b><small>${esc(botMeta(bot) || t('Bot local'))}</small></span>
        ${bot.id === recommendedId && why ? `<span class="sv-badge">${esc(t(why))}</span>` : ''}
        ${bot.inUse ? `<span class="sv-badge" data-tone="warn">${t('Em uso')}</span>` : ''}
        <span class="sv-tick" aria-hidden="true">${icon('check')}</span></label>`).join('')}</fieldset>
      ${bots.ignored.length ? `<details class="sv-details"><summary>${tn(bots.ignored.length, '{n} bot não aparece nesta lista',
        '{n} bots não aparecem nesta lista')}</summary>${ignoredList(bots.ignored)}</details>` : ''}
      ${chosen?.inUse ? `<p class="sv-warning" role="status">${esc(t('{name} já tem instruções próprias. Ao configurar, o Legion mostra o que será substituído, pede sua confirmação e guarda um backup.', { name: chosen.name }))}</p>` : ''}
      ${busy ? '' : creating ? createCard() : `<button type="button" class="sv-add" data-sv="create-bot"><span class="sv-add-icon" aria-hidden="true">+</span>
        <span class="sv-text"><b>${t('Criar um bot novo')}</b><small>${t('Um bot só para coordenar esta equipe')}</small></span></button>`}
      ${busy || creating ? `<p class="sv-watch"><span class="sv-pulse" aria-hidden="true"></span>${t('Procurando bots. Esta tela detecta sozinha quando um aparecer.')}</p>` : ''}
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="bot-continue"${chosen ? '' : ' disabled'}>
        ${chosen ? esc(t('Continuar com {name}', { name: chosen.name })) : t('Escolha um bot')} ${icon('arrow')}</button></div>
      ${statusLine()}`
  }

  function teamControl() {
    if (!team.exact || (team.exact.length < 2 && !team.changed.length)) return ''
    const options = [
      ...team.exact.map(item => [item.id + ':reuse', t('Reutilizar {name}', { name: item.name })]),
      ...team.changed.map(item => [item.id + ':update', t('Atualizar a composição de {name}', { name: item.name })]),
      ...(!team.exact.length ? [['new', t('Criar a equipe {name}', { name: team.name })]] : []),
    ]
    const value = team.kind === 'new' ? 'new' : team.kind === 'choose' ? '' : team.team.id + ':' + team.kind
    return `<label class="sv-field">${t('Equipe')}<select data-sv-team>${value ? '' : `<option value="">${t('Escolha a equipe')}</option>`}
      ${options.map(([key, label]) => `<option value="${esc(key)}"${key === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`
  }

  // O que a equipe precisa e este computador não tem, em frases por agente.
  function gapTexts(rows) {
    const groups = new Map()
    for (const row of rows) {
      const key = JSON.stringify([row.reason, row.agent])
      groups.set(key, [...groups.get(key) ?? [], row])
    }
    return [...groups.values()].map(group => {
      const values = { names: list(group.map(row => row.name)), agent: agentLabel(group[0].agent) }
      return group[0].reason === 'agent'
        ? tn(group.length, '{names} depende do {agent}, que não está instalado aqui.', '{names} dependem do {agent}, que não está instalado aqui.', values)
        : tn(group.length, '{names} usa um modelo que o {agent} não oferece aqui.', '{names} usam um modelo que o {agent} não oferece aqui.', values)
    })
  }
  // Só a troca de agente pede explicação: o modelo que cada perfil vai usar já está na lista.
  function swapTexts(rows) {
    const groups = new Map()
    for (const row of rows.filter(({ reason }) => reason === 'agent')) {
      const key = JSON.stringify([row.from, row.to])
      groups.set(key, [...groups.get(key) ?? [], row])
    }
    return [...groups.values()].map(group => tn(group.length,
      '{names} vai usar o {to}, porque o {from} não está instalado aqui.', '{names} vão usar o {to}, porque o {from} não está instalado aqui.',
      { names: list(group.map(row => row.name)), from: agentLabel(group[0].from), to: agentLabel(group[0].to) }))
  }
  function readinessNotes() {
    if (!readiness) return `<div class="sv-cast sv-cast-wait" aria-hidden="true">${'<i></i>'.repeat(3)}</div>
      <p class="sv-visually-hidden" data-sv-readiness="loading" role="status">${t('Conferindo agentes e MCPs deste computador…')}</p>`
    const notes = []
    const warnings = []
    if (readiness.failed || !readiness.agents) warnings.push(t('Não foi possível conferir os agentes deste computador.'))
    else if (!readiness.agents.length) warnings.push(t('O Orca não encontrou nenhum agente neste computador. Instale um, como Claude ou Codex, antes de iniciar entregas.'))
    else {
      notes.push(...swapTexts(readiness.adjusted))
      const gaps = gapTexts(readiness.gaps)
      if (gaps.length) warnings.push(...gaps, t('Ajuste em Personalizar antes de iniciar entregas.'))
      if (readiness.unread?.length) warnings.push(t('O Orca não listou os modelos de {agents}. Os sugeridos ainda não foram conferidos.',
        { agents: list(readiness.unread.map(agentLabel)) }))
    }
    if (!readiness.failed) {
      const { mcp } = readiness
      const present = mcp?.selected.filter(name => mcp.servers.includes(name)) ?? []
      if (!mcp) warnings.push(t('Não foi possível ler os MCPs do Orca.'))
      else if (present.length) notes.push(t('MCPs marcados: {names}.', { names: list(present) }))
      else if (mcp.servers.length) notes.push(tn(mcp.servers.length, '{n} MCP no Orca, nenhum marcado. Escolha em Personalizar.', '{n} MCPs no Orca, nenhum marcado. Escolha em Personalizar.'))
      else notes.push(t('Nenhum MCP cadastrado no Orca.'))
    }
    const models = readiness.models ?? []
    return `${models.length ? `<ul class="sv-cast" aria-label="${esc(t('Modelos sugeridos'))}">${models.map(castRow).join('')}</ul>` : ''}
      <div class="sv-notes" data-sv-readiness="${warnings.length ? 'warn' : 'ok'}">${notes.map(text => `<p>${icon('sliders')}<span>${esc(text)}</span></p>`).join('')}
      ${warnings.map(text => `<p class="sv-attention">${icon('alert')}<span>${esc(text)}</span></p>`).join('')}
      ${warnings.length ? `<button type="button" class="sv-link" data-sv="recheck-readiness">${t('Verificar agora')}</button>` : ''}</div>`
  }
  // Um modelo por linha, com os nomes e os ícones de quem o usa.
  function castRow({ agent, model, names, ids }, index) {
    const shown = ids.length > maxFaces ? maxFaces - 1 : ids.length
    return `<li style="--i:${index}"><div class="sv-text"><b>${esc(model || agentLabel(agent))}${model ? ` <span>${esc(agentLabel(agent))}</span>` : ''}</b>
      <small>${esc(names.join(', '))}</small></div>
      <span class="sv-faces" aria-hidden="true">${ids.slice(0, shown).map((id, i) => `<i data-face="${esc(id)}">${avatarMarkup({ id, nome: names[i] })}</i>`).join('')}
      ${ids.length > shown ? `<i>+${ids.length - shown}</i>` : ''}</span></li>`
  }
  async function checkReadiness(force = false) {
    const input = resume ? { domainId: resume.id } : { choice: selectionPayload(basePayload()) }
    const key = JSON.stringify([input, draft?.draftRevision, draft?.team.revision])
    if (!force && key === readinessKey && readiness && !readiness.failed) return
    readinessKey = key
    readiness = null
    showReadiness()
    const result = await request('teamReadiness', input, scope.signal).catch(() => ({ failed: true }))
    if (disposed || key !== readinessKey) return
    readiness = result
    showReadiness()
  }
  // Só a parte da equipe muda quando a conferência chega: o resto da tela fica como está.
  function showReadiness() {
    const region = step === 'summary' && query('[data-sv-cast]')
    if (region) region.innerHTML = readinessNotes()
  }

  function viewSummary() {
    const bot = currentBot()
    const projects = resume ? (resume.repos ?? []) : choice.projects.map(p => p.name)
    const primary = resume ? null : choice.projects.find(p => p.id === choice.primaryId)
    const where = (choice?.groupId && !resume ? choice.name + ' · ' : '') + projectCount(projects.length)
    const others = projects.filter(name => name !== primary?.name)
    // Os projetos escolhidos podem ser de uma equipe que já tem outro bot.
    const kept = !resume && bots.bound && botId && botId !== bots.bound.id
    const existing = resume || team.kind === 'reuse'
    const size = draft?.team.profiles.filter(profile => profile.enabled).length ?? (existing ? 0 : roles())
    const teamText = [teamLabel(team, size), draft?.customized && !draft.team.id && t('personalizada')].filter(Boolean).join(' · ')
    const row = ({ key, face, label, title, details, action = '' }) => `<li data-sv-row="${key}"><span class="sv-face" aria-hidden="true">${face}</span>
      <div class="sv-text"><small>${label}</small><b>${esc(title)}</b>${details.filter(Boolean).map(text => `<small>${esc(text)}</small>`).join('')}</div>${action}</li>`
    const change = (action, label) => `<button type="button" class="sv-link" data-sv="${action}">${label}</button>`
    return `${stepper()}<h1 tabindex="-1">${auto ? t('Encontramos tudo') : t('Tudo pronto para configurar')}</h1>
      ${run?.error ? '' : lead(auto ? t('Nada precisa de escolha, então o setup começou por aqui. Confira e configure com um clique.')
        : t('Confira e configure com um clique.'))}
      ${failureNotice()}${resume ? '' : warnings()}
      <ul class="sv-review${entering ? ' sv-enter' : ''}">
        ${row({ key: 'bot', face: bot ? esc(initials(bot.name)) : warn, label: t('Orquestrador'),
          title: bot ? t('Bot {name}', { name: bot.name }) : t('Escolha um bot'),
          details: [bot && [agentLabel(bot.agent), bots.bound && t('já vinculado')].filter(Boolean).join(' · '),
            kept && t('Esta equipe já usa o bot {name}. Ele continua como orquestrador.', { name: bot.name })],
          action: bots.bound ? '' : change('to-bot', t('Trocar')) })}
        ${row({ key: 'projects', face: icon('folder'), label: t('Projetos'), title: where,
          details: [primary && (others.length ? t('Principal · {name}', { name: primary.name }) : primary.name), others.length && list(others)],
          action: resume ? '' : change('to-projects', t('Trocar')) })}
        ${row({ key: 'team', face: people, label: t('Equipe'), title: nameOfTeam(), details: [teamText],
          action: change('customize', t('Personalizar')) + `<div class="sv-team" data-sv-cast>${readinessNotes()}</div>` })}
        ${offersGraph() ? row({ key: 'graph', face: graphIcon, label: t('Graph'), title: tn(projects.length, 'Mapa do código do projeto', 'Mapa do código dos {n} projetos'),
          details: [t('Os agentes acham mais rápido onde mexer. Instala o CodeGraph, cerca de 300 MB na pasta do Legion, e indexa em segundo plano.')],
          action: `<label class="sv-switch"><input type="checkbox" role="switch" name="sv-graph" aria-label="${esc(t('Usar o Graph nesta equipe'))}"${graphOn ? ' checked' : ''}></label>` }) : ''}
      </ul>
      <div class="sv-actions"><button type="button" class="sv-primary" data-sv="run"${bot ? '' : ' disabled'}>${t('Configurar tudo')}</button>
        <p class="sv-hint">${t('Deixe o bot sem conversas em andamento durante a configuração.')}</p></div>
      ${statusLine()}`
  }

  // Só a equipe nova decide aqui. A que já existia escolhe na aba Graph, e nada muda sozinho.
  const offersGraph = () => run?.domain ? run.graph !== undefined : (!resume && team?.kind === 'new')

  // Uma linha por etapa: [concluída, em andamento, falhou, detalhe].
  function phaseLabels() {
    const { existing } = run
    const name = currentBot()?.name ?? run.domain?.botName ?? ''
    const size = tn(run.domain?.profiles?.filter(profile => profile.enabled).length || roles(), '{n} perfil', '{n} perfis') + ' · ' +
      projectCount(run.domain?.repos?.length ?? choice?.projects.length ?? 0)
    return {
      team: [existing ? t('Equipe conferida') : t('Equipe criada'), existing ? t('Conferindo a equipe…') : t('Criando a equipe…'),
        existing ? t('Equipe não conferida') : t('Equipe não criada'), size],
      bind: [t('Bot {name} vinculado', { name }), t('Vinculando o bot {name}…', { name }), t('Bot não vinculado'), ''],
      activate: [t('Identidade e skill instaladas'), t('Instalando identidade e skill…'), t('Identidade e skill não instaladas'),
        run.cards ? t('backup salvo antes de alterar · cartões no chat ligados') : t('backup salvo antes de alterar')],
      check: [t('Projetos e provedores conferidos'), t('Conferindo projetos e provedores…'), t('Conferência incompleta'), ''],
    }
  }
  // Quem aparece em volta do elmo: os especialistas ativos, sem o orquestrador, que é o próprio elmo.
  function crew() {
    const profiles = run.domain?.profiles ?? draft?.team.profiles
    const members = profiles ? profiles.filter(profile => profile.enabled)
      : (readiness?.models ?? []).flatMap(({ ids, names }) => ids.map((id, i) => ({ id, nome: names[i] })))
    return members.filter(({ id }) => id !== 'orchestrator')
  }

  function showRun() {
    if (!scene) scene = mountRun(root, { steps: phases })
    const index = phases.indexOf(run.phase)
    const state = step === 'done' ? 'done' : run.error ? 'failed' : 'running'
    const labels = phaseLabels()
    const rows = phases.map((phase, i) => {
      const [title, busy, failed, detail] = labels[phase]
      if (state === 'done' || i < index) return { state: 'done', title, detail }
      if (i > index) return { state: 'todo', title: busy.replace(/(…|\.{3})$/, ''), detail: '' }
      return state === 'failed' ? { state, title: failed, detail: '' } : { state: 'current', title: busy, detail: '' }
    })
    const common = { state, index, rows, members: crew() }
    if (state === 'done') return scene.update({ ...common, ...conclusion() })
    scene.update({ ...common,
      title: state === 'failed' ? t('A configuração parou') : t('Configurando a equipe {name}', { name: nameOfTeam() }),
      count: t('Etapa {n} de {total}', { n: index + 1, total: phases.length }),
      lead: state === 'failed' ? t('Voltando ao Resumo…') : t('Mantenha o painel aberto até terminar.'),
      live: rows[index].title })
  }

  function conclusion() {
    const { domain, readiness: found } = run
    const specialists = crew().length
    const issues = run.coverage?.filter(row => row === t('Confira o cadastro e a raiz Git') || row === 'Confira o cadastro e a raiz Git').length ?? 0
    const gaps = found?.gaps ?? []
    const notes = [
      issues && tn(issues, '{n} projeto pede conferência', '{n} projetos pedem conferência') + '. ' + t('Confira o cadastro e a raiz Git em Equipe → Diagnóstico.'),
      found === undefined ? null : !found?.agents ? t('Não foi possível conferir os agentes deste computador.')
        : !found.agents.length ? t('O Orca não encontrou nenhum agente neste computador. Instale um, como Claude ou Codex, antes de iniciar entregas.')
          : gaps.length && gapTexts(gaps).join(' ') + ' ' + t('Ajuste em Equipe → Perfis e acessos antes de iniciar entregas.'),
    ].filter(Boolean)
    const title = t('A equipe {name} está pronta', { name: domain.name })
    return { title, live: title, count: t('Configuração concluída'),
      lead: [specialists ? tn(specialists, 'Orquestrador e {n} especialista', 'Orquestrador e {n} especialistas') : t('Orquestrador'),
        projectCount(domain.repos?.length ?? 0), run.graph && t('Graph em preparo')].filter(Boolean).join(' · '),
      end: endMarkup(notes, `<button type="button" class="sv-primary" data-sv="start">${t('Começar')} ${icon('arrow')}</button>`) }
  }

  // Bot em uso: a configuração espera a confirmação do que será substituído.
  function viewReview() {
    return `${stepper()}<h1 tabindex="-1">${t('Falta sua confirmação')}</h1>
      ${lead(t('O que já foi feito está salvo. Confira o que será substituído e confirme para terminar.'))}
      <div class="sv-warning sv-takeover" role="alert"><b>${esc(t('O bot {name} já está em uso', { name: currentBot()?.name ?? '' }))}</b>
        ${takeoverNotice(run.preview)}
        <label class="sv-check"><input type="checkbox" name="sv-takeover">${esc(t('Entendi: os arquivos atuais vão para o backup e o bot passa a coordenar esta equipe.'))}</label>
        <div class="sv-actions"><button type="button" class="sv-primary" data-sv="takeover" disabled>${t('Substituir e ativar')}</button>
          <button type="button" class="sv-secondary" data-sv="activation">${t('Revisar na Ativação')}</button></div></div>
      ${statusLine()}`
  }

  // O motivo da parada, no topo do Resumo. Configurar tudo continua de onde parou.
  function failureNotice() {
    if (!run?.error) return ''
    const outdated = !run.domain && ['changed', 'conflict', 'partial', 'binding'].includes(run.error.message)
    return `<div class="sv-failure" role="alert" tabindex="-1">${icon('alert')}<div><b>${esc(phaseLabels()[run.phase][2])}</b>
      <p>${esc(problem(run.error))}</p>
      ${outdated ? '' : `<p>${run.domain ? t('O que já foi feito está salvo. Resolva e escolha Configurar tudo para continuar de onde parou.')
        : t('Resolva e escolha Configurar tudo para tentar de novo.')}</p>`}
      ${outdated ? `<button type="button" class="sv-link" data-sv="refresh-projects">${t('Atualizar projetos e revisar')}</button>`
        : run.domain?.botId ? `<button type="button" class="sv-link" data-sv="activation">${t('Abrir a Ativação')}</button>` : ''}</div></div>`
  }

  function render() {
    const views = { loading: viewLoading, projects: viewProjects, bot: viewBots, summary: viewSummary, running: viewReview }
    if (!['team', 'done'].includes(step) && !views[step]) return
    root.dataset.step = step
    remember()
    if (step === 'done' || (step === 'running' && !run.review)) return showRun()
    scene = null
    if (step === 'team') return showTeam()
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

  function showTeam() {
    mounted?.()
    mounted = null
    // Mais de uma equipe salva serve para estes projetos: primeiro a pessoa escolhe qual.
    if (team.kind === 'choose') {
      root.innerHTML = `${stepper()}<h1 tabindex="-1">${t('Monte a equipe')}</h1>${teamControl()}${statusLine()}`
      return
    }
    const target = document.createElement('div')
    target.className = 'st-team'
    root.replaceChildren(target)
    const payload = basePayload()
    const bot = currentBot()
    mounted = mountSuggestedTeam(target, {
      header: stepper(),
      intro: teamControl() + statusLine(),
      reloadProjects: () => { mounted?.(); mounted = null; void refreshProjects() },
      async load(signal) {
        const [data, catalog] = await Promise.all([
          request('previewSelectedTeam', selectionPayload(payload), signal),
          request('teamCatalog', payload.teamId ? { domainId: payload.teamId } : {}, signal),
        ])
        return { ...data, catalog }
      },
      ...(bot && { loadBot: signal => request('botIntegrations', { botId: bot.id }, signal) }),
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
        settled = true
        message = ''
        go('summary')
      },
    })
  }

  // --- configurar tudo -----------------------------------------------------

  async function configure(takeover = false) {
    const bot = currentBot()
    if (!bot) return
    run ??= { phase: 'team', domain: null }
    if (!run.domain) run.existing = Boolean(resume) || team.kind === 'reuse'
    run.graph = offersGraph() ? graphOn : undefined
    // Só vale a confirmação dada sobre a prévia mostrada: o hash precisa ser o mesmo.
    const confirmed = takeover && run.review ? run.preview?.hash : null
    run.error = null
    run.review = false
    phaseAt = Date.now()
    go('running')
    const signal = scope.signal
    const still = document.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches
    const wait = (ms, reduced = pace.still) => new Promise(resolve => setTimeout(resolve, still ? Math.min(ms, reduced) : ms))
    const settle = () => wait(Math.max(0, phaseAt + pace.step + (run.phase === 'team' ? crew().length * pace.crew : 0) - Date.now()))
    // Ao continuar depois de uma parada, as etapas já concluídas não se repetem na tela.
    const phase = async name => {
      if (phases.indexOf(name) <= phases.indexOf(run.phase)) return
      await settle()
      signal.throwIfAborted()
      run.phase = name
      phaseAt = Date.now()
      render()
    }
    try {
      if (!run.domain) {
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
      await phase('bind')
      if (!run.domain.botId) {
        const key = JSON.stringify(['bind', run.domain.id, run.domain.revision, bot.id])
        run.domain = await request('saveDomain', { domainId: run.domain.id, revision: run.domain.revision, patch: {},
          botId: bot.id, requestId: receipt(key) }, signal)
        onSaved?.(run.domain)
      } else if (run.domain.botId !== bot.id) throw new Error('binding')
      await phase('activate')
      const snapshot = { domainId: run.domain.id, revision: run.domain.revision }
      let preview = await request('bootstrapPreview', snapshot, signal)
      if (!preview.verified) {
        // Bot em uso (SOUL.md própria ou outra equipe): mostra o que muda e
        // espera a confirmação explícita, presa ao hash desta prévia.
        const files = preview.requiresReplacements ?? []
        // O bot criado pelo pedido do Legion só tem a apresentação inicial: não há função anterior a confirmar.
        const own = createdForLegion(preview.changes?.find(row => row.path === 'SOUL.md')?.beforeText) &&
          files.length === 1 && files[0] === 'SOUL.md' && !preview.requiresRebind
        const inUse = preview.requiresRebind || files.length
        if (inUse && !own && (!confirmed || confirmed !== preview.hash)) {
          await settle()
          signal.throwIfAborted()
          run.review = true
          run.preview = preview
          render()
          query('h1')?.focus()
          if (confirmed) status(t('A prévia mudou. Confira e confirme de novo.'))
          return
        }
        // A ativação liga também os cartões do Legion no chat do bot e devolve como ficou.
        run.cards = (await request('activateDomain', { ...snapshot, hash: preview.hash,
          ...(inUse && { replacements: files, rebind: Boolean(preview.requiresRebind) }) }, signal))?.chatCards === 'on'
        preview = await request('bootstrapPreview', snapshot, signal)
        if (!preview.verified) throw new Error('bootstrap')
      }
      run.files = preview.changes?.length
      onVerified?.(run.domain.id, run.domain.revision)
      // Daqui em diante a equipe está pronta: sair antes de Começar volta à conclusão.
      const state = { existing: run.existing }
      await request('setupReady', { domainId: run.domain.id, ...state }, signal).then(() => onReady?.(run.domain.id, state), () => {})
      // O índice é montado em segundo plano. Uma falha nele aparece na aba Graph e não para o setup.
      if (run.graph !== undefined) await request('graphSet', { domainId: run.domain.id, action: 'setup', on: run.graph }, signal)
        .then(() => run.graph && request('graphInstall', { domainId: run.domain.id }, signal)).catch(() => {})
      await phase('check')
      await verify(signal)
      signal.throwIfAborted()
      forget()
      await settle()
      signal.throwIfAborted()
      go('done')
    } catch (error) {
      if (signal.aborted || disposed) return
      // A etapa que falhou aparece na cena, e o Resumo volta sozinho com o motivo.
      await settle()
      if (disposed) return
      run.error = error instanceof Error ? error : new Error(String(error))
      render()
      await wait(pace.failed, pace.stillFailed)
      if (disposed) return
      toSummary({ focus: false })
      query('.sv-failure')?.focus()
    }
  }

  async function copyRequest(button) {
    const field = query('[data-sv-request]')
    if (!field) return
    try {
      await navigator.clipboard.writeText(field.value)
      status(t('Pedido copiado. Cole no chat de outro bot e confirme no cartão.'))
    } catch {
      query('[data-sv-request-field]').hidden = false
      field.focus()
      field.select()
      status(t('Copie o pedido selecionado com ⌘C ou Ctrl+C.'))
    }
    button.blur?.()
  }

  // --- eventos -------------------------------------------------------------

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-sv]')
    // Na etapa Equipe, os outros botões são da própria tela da equipe.
    if (!button || button.disabled || (step === 'team' && button.dataset.sv !== 'back')) return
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
      case 'to-bot': settled = true; go('bot'); break
      case 'create-bot': creating = true; render(); void suggestLead(); poll(recheckBots, botPoll); query('[data-sv-create] h2')?.scrollIntoView?.({ block: 'nearest' }); break
      case 'copy-request': void copyRequest(button); break
      case 'bot-continue': if (currentBot()) afterBot(); break
      case 'customize': if (resume) onAdvanced?.(resume.id); else go('team'); break
      case 'recheck-readiness': void checkReadiness(true); break
      case 'run': void configure(); break
      case 'takeover': if (query('[name=sv-takeover]')?.checked) void configure(true); break
      case 'activation': onActivation?.(run?.domain || resume || null); break
      case 'start': onFinish?.(run.domain); break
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
    } else if (target.name === 'sv-graph') {
      graphOn = target.checked
      remember()
    } else if (target.name === 'sv-takeover') {
      const button = query('[data-sv=takeover]')
      if (button) button.disabled = !target.checked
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
      if (bots.missing) {
        lost = true
        return go('bot')
      }
      go('team', { focus: false })
      query('[data-sv-team]')?.focus()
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
    // Já há escolhas ou uma configuração em curso nesta tela?
    busy: () => Boolean(run),
    // Equipe da tela de conclusão, enquanto ela espera por Começar.
    concluded: () => step === 'done' ? run.domain.id : null,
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
