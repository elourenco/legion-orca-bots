import { mountSuggestedTeam } from './team-suggestion.mjs'
import { errorMessage, esc, icon } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'

const projectIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19V5q0-2 2-2h12v18H7a2 2 0 0 1 0-4h12M9 7h6"/></svg>'
const groupIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h7l2 3h9v12H3z"/></svg>'
const points = [[28, 105], [66, 48], [139, 26], [210, 24], [281, 26], [354, 48], [392, 105], [333, 164], [255, 182], [165, 182], [87, 164]]
export const messages = {
  partial: mark('O Orca retornou um inventário parcial. Confira os projetos disponíveis e a composição abaixo.'),
  empty: mark('O Orca não encontrou projetos locais neste contexto.'),
  remote: mark('O projeto em foco está em outro host. Confira os projetos deste host.'),
  ambiguous: mark('O Orca não conseguiu identificar um único projeto em foco. Escolha os projetos abaixo.'),
  unavailable: mark('O inventário de projetos do Orca está indisponível.'),
}
const projectCount = n => tn(n, '{n} projeto', '{n} projetos')
const validName = name => /^[\p{L}\d][\p{L}\d._ -]{0,127}$/u.test(name.trim())
const groupKey = id => 'group:' + id
const projectKey = id => 'project:' + id

// O Orca pode informar só o id do grupo. A pasta que reúne todos os projetos dele dá o nome.
function sharedFolder(projects) {
  const parents = new Set(projects.map(project => (project.root || '').split(/[\\/]/).slice(0, -1).join('/')))
  const [parent] = parents
  const name = projects.length > 1 && parents.size === 1 && parent.split('/').pop()
  return name && validName(name) ? name : ''
}

export function createProjectSelection({ projects = [], focusId, status = 'ok', teams = [] } = {}) {
  const byId = new Map(projects.map(project => [project.id, project]))
  const names = new Map()
  const groups = new Map()
  const standalone = []
  for (const project of byId.values()) {
    names.set(project.name, (names.get(project.name) || 0) + 1)
    if (!project.groupId) {
      standalone.push(project)
      continue
    }
    if (!groups.has(project.groupId)) groups.set(project.groupId, { id: project.groupId, name: '', projects: [] })
    const group = groups.get(project.groupId)
    group.projects.push(project)
    group.name ||= project.groupName || ''
  }
  for (const group of groups.values()) {
    group.hasOfficialName = !!group.name
    group.name ||= sharedFolder(group.projects) || t('Grupo de {name}', { name: group.projects[0].name })
  }
  const options = new Map([
    ...[...groups.values()].map(group => [groupKey(group.id), group]),
    ...standalone.map(project => [projectKey(project.id), { id: null, name: project.name, projects: [project] }]),
  ])
  const sections = [...groups.values()]
  if (standalone.length) sections.push({ id: null, name: t('Avulsos'), projects: standalone })

  const suggested = status === 'ok' || status === 'partial' ? byId.get(focusId) : null
  let mode = 'group'
  let single = suggested ? (suggested.groupId ? groupKey(suggested.groupId) : projectKey(suggested.id)) : null
  let multiple = new Set()

  function selectProject(id) {
    const project = byId.get(id)
    if (!project) return
    if (mode === 'group') {
      single = project.groupId ? groupKey(project.groupId) : projectKey(project.id)
    } else if (multiple.has(id)) multiple.delete(id)
    else multiple.add(id)
  }

  function selection() {
    if (mode === 'multi') return { projects: [...multiple].map(id => byId.get(id)), groupId: null, name: '' }
    const option = options.get(single)
    return option ? { projects: option.projects, groupId: option.id, name: option.name } : { projects: [], groupId: null, name: '' }
  }

  function matchingTeams(selected = selection()) {
    const ids = new Set(selected.projects.map(project => project.id))
    const exact = []
    const changed = []
    if (!ids.size) return { exact, changed }
    for (const team of teams) {
      const saved = new Set(team.projectIds)
      if (ids.size === saved.size && [...saved].every(id => ids.has(id))) exact.push(team)
      else if (selected.groupId && selected.groupId === team.groupId) changed.push(team)
    }
    return { exact, changed }
  }

  return {
    byId, options, sections, names, groups, suggested, teams,
    get mode() { return mode },
    get single() { return single },
    get multiple() { return [...multiple] },
    setMode(value) { mode = value },
    selectGroup(key) { if (options.has(key)) single = key },
    selectProject,
    selection,
    matchingTeams,
    useSaved(team) {
      if (!team.projectIds.length || !team.projectIds.every(id => byId.has(id))) return false
      multiple = new Set(team.projectIds)
      mode = 'multi'
      return true
    },
  }
}

export const optionKey = project => project.groupId ? groupKey(project.groupId) : projectKey(project.id)

// Setup v2: decides what the first step can resolve alone.
// none · nothing to select; single · the only project; group · the focused
// project's group (or the only option); choice · the person must choose.
export function suggestProjects(model) {
  const all = [...model.byId.values()]
  if (!all.length) return { kind: 'none', key: null, primaryId: '' }
  if (all.length === 1) return { kind: 'single', key: optionKey(all[0]), primaryId: all[0].id }
  if (model.suggested) return { kind: 'group', key: optionKey(model.suggested), primaryId: model.suggested.id }
  if (model.options.size === 1) {
    const [[key, option]] = model.options
    return { kind: 'group', key, primaryId: option.projects[0].id }
  }
  return { kind: 'choice', key: null, primaryId: '' }
}

export function teamName(selection, teams = []) {
  const raw = selection.name || (selection.projects.length === 1 ? selection.projects[0].name : '') || t('Equipe Legion')
  let base = raw.replace(/[^\p{L}\d._ -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!validName(base)) base = t('Equipe Legion')
  const taken = new Set(teams.map(team => team.name.toLocaleLowerCase(localeTag())))
  let name = base
  for (let n = 2; taken.has(name.toLocaleLowerCase(localeTag())); n++) name = base + ' ' + n
  return name
}

// An exact match is reused without asking. A saved team of the same group
// whose composition changed is updated by default, keeping its profiles.
export function planTeam(model, selection = model.selection()) {
  const { exact, changed } = model.matchingTeams(selection)
  const name = teamName(selection, model.teams)
  if (exact.length === 1) return { kind: 'reuse', team: exact[0], exact, changed, name }
  if (exact.length > 1) return { kind: 'choose', team: null, exact, changed, name }
  if (changed.length === 1) return { kind: 'update', team: changed[0], exact, changed, name }
  if (changed.length > 1) return { kind: 'choose', team: null, exact, changed, name }
  return { kind: 'new', team: null, exact, changed, name }
}

function diagram(projects, page) {
  const links = []
  const nodes = []
  projects.forEach((project, index) => {
    const [x, y] = points[index]
    const curve = `M210 104 Q${210 + (x - 210) * .72} ${104 + (y - 104) * .24} ${x} ${y}`
    links.push(`<g data-node="${esc(project.id)}" style="--lp-index:${index}"><path class="lp-wire" d="${curve}" pathLength="1"/><path class="lp-spark" d="${curve}" pathLength="1"/></g>`)
    nodes.push(`<button type="button" class="lp-satellite" data-node="${esc(project.id)}" data-action="node"
      style="left:${x / 4.2}%;top:${y / 2.08}%;--lp-index:${index}">${projectIcon}</button>`)
  })
  return `<div class="lp-sky"><svg aria-hidden="true" class="lp-wires" viewBox="0 0 420 208">${links.join('')}</svg>
    ${nodes.join('')}<div class="lp-core"><img src="./icone.png" alt=""></div></div>
    ${page ? `<div class="lp-diagram-navigation"><button type="button" data-action="prev" aria-label="${esc(t('Projetos anteriores'))}">‹</button>
      <p data-legend aria-live="polite"></p><button type="button" data-action="next" aria-label="${esc(t('Próximos projetos'))}">›</button></div>`
      : '<p data-legend aria-live="polite"></p>'}`
}

export function mountPicker(host, { load, onContinue, onAdvanced, suggestedTeam, initialMode, onBack }) {
  const document = host.ownerDocument
  const root = document.createElement('section')
  root.className = 'lp-picker'
  host.replaceChildren(root)
  let model
  let inventory
  let revision
  let diagramPage = 0
  let suggestion = false
  let disposeTeam
  let disposed = false
  let busy = false
  const opened = new Set()
  const query = selector => root.querySelector(selector)
  const all = selector => root.querySelectorAll(selector)
  const advanced = '<button type="button" class="lp-secondary" data-action="advanced" data-setup>' + esc(t('Configuração avançada')) + '</button>'
  const submitError = '<p class="lp-warning" role="alert" data-error hidden></p>'
  const back = onBack ? '<button type="button" class="lp-secondary" data-action="leave">← ' + esc(t('Voltar à sugestão')) + '</button>' : ''

  const projectLabel = project => {
    if (model.names.get(project.name) > 1) return project.name + ' · ' + project.root
    return project.name
  }
  const projectTitle = project => `<span><b>${esc(project.name)}</b>${model.names.get(project.name) > 1 ? '<small>' + esc(project.root) + '</small>' : ''}</span>`
  const groupOf = project => model.groups.get(project.groupId)?.name || t('Avulsos')
  const groupMembers = group => {
    if (group.hasOfficialName) return ''
    const labels = group.projects.slice(0, 2).map(projectLabel)
    if (group.projects.length > 2) labels.push('+' + (group.projects.length - 2))
    return '<small>' + esc(labels.join(' · ')) + '</small>'
  }

  function rememberSections() {
    for (const details of all('[data-section]')) {
      const index = Number(details.dataset.section)
      if (details.open) opened.add(index)
      else opened.delete(index)
    }
  }

  function updateDiagram(previewId) {
    const diagramRoot = query('.lp-diagram')
    const legend = query('[data-legend]')
    if (!diagramRoot || !legend) return
    const selected = revision || model.selection()
    const ids = new Set(selected.projects.map(project => project.id))
    const preview = model.byId.get(previewId)
    const highlighted = new Set(preview ? [preview.id] : [])
    if (preview?.groupId && model.mode === 'group' && !revision) {
      for (const member of model.groups.get(preview.groupId).projects) highlighted.add(member.id)
    }
    for (const node of all('[data-node]')) {
      const id = node.dataset.node
      node.classList.toggle('lp-lit', ids.has(id))
      node.classList.toggle('lp-peek', highlighted.has(id))
      if (node.tagName !== 'BUTTON') continue
      const project = model.byId.get(id)
      node.disabled = !!revision
      node.setAttribute('aria-pressed', String(ids.has(id)))
      node.setAttribute('aria-label', groupOf(project) + ' · ' + projectLabel(project))
    }
    diagramRoot.classList.toggle('lp-idle', !ids.size)
    const totals = [model.groups.size ? tn(model.groups.size, '{n} grupo', '{n} grupos') : '', projectCount(model.byId.size)].filter(Boolean).join(' · ')
    const text = preview ? groupOf(preview) + ' · ' + projectLabel(preview)
      : ids.size ? [selected.groupId && selected.name, projectCount(ids.size)].filter(Boolean).join(' · ') : totals
    const pages = Math.ceil(model.byId.size / points.length)
    const suffix = pages > 1 ? ` · ${diagramPage + 1}/${pages}` : ''
    if (legend.textContent !== text + suffix) {
      legend.textContent = text + suffix
      legend.title = text + suffix
    }
  }

  function renderDiagram() {
    const target = query('.lp-diagram')
    const allProjects = [...model.byId.values()]
    const pages = Math.ceil(allProjects.length / points.length)
    const start = diagramPage * points.length
    target.innerHTML = diagram(allProjects.slice(start, start + points.length), pages > 1)
    target.querySelector('[data-action="prev"]')?.setAttribute('aria-disabled', String(!diagramPage))
    target.querySelector('[data-action="next"]')?.setAttribute('aria-disabled', String(diagramPage + 1 >= pages))
    updateDiagram()
  }

  function updateSelection() {
    const { projects } = model.selection()
    const selected = new Set(projects.map(project => project.id))
    const cta = query('[data-action="review"]')
    cta.disabled = !selected.size
    cta.firstElementChild.textContent = selected.size ? tn(selected.size, 'Continuar com {n} projeto', 'Continuar com {n} projetos') : t('Continuar')
    for (const input of all('[data-project]')) input.checked = selected.has(input.dataset.project)
    for (const input of all('[data-choice]')) input.checked = input.dataset.choice === model.single
    for (const section of all('[data-section]')) {
      const projectsInSection = model.sections[Number(section.dataset.section)].projects
      const total = projectsInSection.filter(project => selected.has(project.id)).length
      const tag = section.querySelector('.lp-count')
      tag.textContent = t('{selected} de {total}', { selected: total, total: projectsInSection.length })
      tag.classList.toggle('lp-has-selection', !!total)
    }
    const focusNote = query('[data-suggestion]')
    focusNote.hidden = !suggestion || model.mode !== 'group'
    updateDiagram()
  }

  function renderMode() {
    const multi = model.mode === 'multi'
    query('.lp-modes').classList.toggle('lp-multi', multi)
    for (const button of all('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === model.mode))
    query('[data-help]').textContent = multi ? t('Combine projetos de um ou mais grupos.') : t('Escolha um grupo ou um projeto avulso.')
    const list = query('[data-list]')
    if (multi) {
      list.innerHTML = model.sections.map((section, index) => `<details data-section="${index}" ${opened.has(index) ? 'open' : ''}>
        <summary>${section.id ? groupIcon : projectIcon}<b>${esc(section.name)}</b><span class="lp-count"></span>${icon('next')}</summary>
        <div class="lp-rows">${section.projects.map(project => `<label class="lp-row" data-hint="${esc(project.id)}">
          ${projectIcon}${projectTitle(project)}<input type="checkbox" data-project="${esc(project.id)}"></label>`).join('')}</div></details>`).join('')
    } else {
      list.innerHTML = [...model.options].map(([key, option]) => `<label class="lp-row" data-hint="${esc(option.projects[0].id)}">
        ${option.id ? groupIcon : projectIcon}
        ${option.id ? `<span><b>${esc(option.name)}</b><small>${projectCount(option.projects.length)}</small>${groupMembers(option)}</span>`
          : `<span>${projectTitle(option.projects[0])}<small>${esc(t('Avulso'))}</small></span>`}
        <input type="radio" name="lp-choice" data-choice="${esc(key)}"></label>`).join('')
    }
    updateSelection()
  }

  function heading(title) {
    return `<h1 tabindex="-1">${title}</h1>`
  }

  function renderSelection({ focus = false } = {}) {
    revision = null
    root.innerHTML = `${model.byId.size ? '<div class="lp-diagram"></div>' : ''}${heading(esc(t('Onde vamos trabalhar?')))}
      <p class="lp-help" data-help></p>
      <p class="lp-suggestion" data-suggestion hidden>${esc(t('Sugestão pelo projeto em foco'))}${model.suggested ? ' · ' + esc(projectLabel(model.suggested)) : ''}</p>
      ${messages[inventory.status] ? `<p class="lp-warning" role="status">${esc(t(messages[inventory.status]))}</p>` : ''}
      ${inventory.unavailableFolders?.length ? `<p class="lp-warning" role="status">${esc(t('Sem raiz Git elegível: {folders}', { folders: inventory.unavailableFolders.join(', ') }))}</p>` : ''}
      ${model.byId.size ? `<div class="lp-modes" role="group" aria-label="${esc(t('Tipo de seleção'))}">
        <button type="button" data-action="mode" data-mode="group">${esc(t('Um grupo'))}</button>
        <button type="button" data-action="mode" data-mode="multi">${esc(t('Vários projetos'))}</button>
      </div>
      <div class="lp-list" data-list></div>
      <div class="lp-bar"><button class="lp-primary" data-action="review" type="button"><span>${esc(t('Continuar'))}</span>${icon('arrow')}</button>${back}${advanced}</div>`
        : `<div class="lp-bar"><button type="button" class="lp-secondary" data-action="retry">${esc(t('Atualizar projetos'))}</button>${back}${advanced}</div>`}`
    if (model.byId.size) {
      renderDiagram()
      renderMode()
    }
    if (focus) query('h1').focus()
  }

  function startReview(teamId) {
    const selected = model.selection()
    if (!selected.projects.length) return
    rememberSections()
    const { exact, changed } = model.matchingTeams(selected)
    const team = exact.find(item => item.id === teamId) || (exact.length === 1 ? exact[0] : null)
    revision = {
      ...selected, exact, changed, team, update: false,
      newName: selected.name || (selected.projects.length === 1 ? selected.projects[0].name : ''),
      primaryId: team?.primaryId || (selected.projects.length === 1 ? selected.projects[0].id : ''),
    }
    renderReview()
  }

  function renderReview() {
    const { projects, exact, changed } = revision
    const bySection = new Map()
    for (const project of projects) {
      const key = project.groupId || null
      if (!bySection.has(key)) bySection.set(key, [])
      bySection.get(key).push(project)
    }
    const choices = exact.length > 1 || changed.length
    root.innerHTML = `<div class="lp-diagram"></div>
      ${heading(esc(t('Confira sua seleção')))}<p class="lp-help">${projectCount(projects.length)}</p>
      <div class="lp-list lp-composition">${[...bySection.values()].map(members => `<section class="lp-review-group">
        <h2>${esc(groupOf(members[0]))}</h2>
        <ul>${members.map(project => `<li>${esc(projectLabel(project))}</li>`).join('')}</ul></section>`).join('')}</div>
      ${changed.length ? `<div class="lp-warning"><p>${esc(t('A composição atual do grupo mudou desde a revisão salva.'))}</p>
        ${changed.map(team => team.projectIds.length && team.projectIds.every(id => model.byId.has(id))
          ? `<button type="button" class="lp-secondary" data-action="saved" data-team-id="${esc(team.id)}">${esc(t('Usar projetos salvos de {name}', { name: team.name }))}</button>`
          : `<p>${esc(t('{name} tem projetos salvos indisponíveis neste host.', { name: team.name }))}</p>`).join('')}</div>` : ''}
      ${choices ? `<label class="lp-field">${esc(t('Equipe'))}<select data-team>
        ${exact.length > 1 ? `<option value="">${esc(t('Escolha uma equipe'))}</option>` : ''}
        ${!exact.length ? `<option value="">${esc(t('Criar equipe'))}</option>` : ''}
        ${exact.map((team, index) => `<option value="exact:${index}">${esc(t('Reutilizar {name}', { name: team.name }))}</option>`).join('')}
        ${changed.map((team, index) => `<option value="update:${index}">${esc(t('Atualizar composição de {name}', { name: team.name }))}</option>`).join('')}
      </select></label>` : ''}
      <p class="lp-suggestion" data-reuse hidden></p>
      <label class="lp-field" data-name-field>${esc(t('Nome da equipe'))}<input type="text" data-name placeholder="${esc(t('Nome da equipe'))}" value="${esc(revision.newName)}" maxlength="128">
        <small data-name-error hidden>${esc(t('Comece com uma letra ou número. Use letras, números, espaços, ponto, hífen ou sublinhado.'))}</small></label>
      <label class="lp-field">${esc(t('Projeto principal'))}<select data-primary aria-required="true">
        <option value="">${esc(t('Escolha o projeto principal'))}</option>
        ${projects.map(project => `<option value="${esc(project.id)}">${esc(projectLabel(project))}</option>`).join('')}
      </select></label>
      ${submitError}
      <div class="lp-bar">
        <button type="button" class="lp-primary" data-action="confirm"><span>${esc(t('Confirmar seleção'))}</span>${icon('arrow')}</button>
        <button type="button" class="lp-secondary" data-action="back">${esc(t('Voltar à seleção'))}</button>
      </div>`
    if (choices && revision.team) query('[data-team]').value = 'exact:' + exact.indexOf(revision.team)
    renderDiagram()
    updateReview()
    query('h1').focus()
  }

  function updateReview() {
    const { projects, exact, team, update, newName } = revision
    const lockedPrimary = !update && projects.some(project => project.id === team?.primaryId)
    const primary = query('[data-primary]')
    primary.value = revision.primaryId
    primary.disabled = lockedPrimary || busy
    query('[data-name-field]').hidden = !!team || exact.length > 1
    const nameInvalid = !!newName.trim() && !validName(newName)
    query('[data-name-error]').hidden = !nameInvalid
    query('[data-name]').setAttribute('aria-invalid', String(nameInvalid))
    const reuse = query('[data-reuse]')
    reuse.hidden = !team
    reuse.textContent = team ? (update
      ? t('Uma nova revisão será criada, preservando os perfis e as configurações de {name}.', { name: team.name })
      : t('Equipe existente · {name}', { name: team.name })) : ''
    const button = query('[data-action="confirm"]')
    button.disabled = busy || !primary.value || (!team && (exact.length > 1 || !validName(newName)))
    button.firstElementChild.textContent = busy ? t('Confirmando…') : update ? t('Atualizar composição')
      : team ? t('Usar equipe') : t('Confirmar seleção')
  }

  function selectTeam(value) {
    const [kind, index] = value.split(':')
    revision.update = kind === 'update'
    revision.team = (revision.update ? revision.changed : revision.exact)[index] || null
    const savedPrimary = revision.team?.primaryId
    revision.primaryId = revision.projects.some(project => project.id === savedPrimary) ? savedPrimary
      : revision.projects.length === 1 ? revision.projects[0].id : ''
    updateReview()
  }

  async function confirm() {
    if (busy || query('[data-action="confirm"]').disabled) return
    const { projects, primaryId, groupId, team, update, newName } = revision
    const payload = { projectIds: projects.map(project => project.id), primaryId, groupId,
      name: team?.name || newName.trim(), teamId: team?.id || null, ...(update && { update: true }) }
    if (suggestedTeam) {
      const projects = revision.projects.map(projectLabel)
      const target = document.createElement('div')
      target.className = 'st-team'
      root.replaceChildren(target)
      disposeTeam = mountSuggestedTeam(target, {
        projects,
        primary: projectLabel(model.byId.get(primaryId)),
        reloadProjects: () => {
          disposeTeam?.()
          disposeTeam = null
          void read()
        },
        load: signal => suggestedTeam.load(payload, signal),
        save: (draft, signal) => suggestedTeam.save(payload, draft, signal),
        finish: draft => onContinue(payload, draft),
        back: () => {
          disposeTeam?.()
          disposeTeam = null
          renderReview()
        },
        advanced: team => onAdvanced(team?.id),
      })
      return
    }
    busy = true
    query('[data-error]').hidden = true
    for (const element of all('button, select, input')) {
      if (!element.disabled) {
        element.disabled = true
        element.dataset.pending = ''
      }
    }
    updateReview()
    try {
      await onContinue(payload)
    } catch (error) {
      if (disposed) return
      const target = query('[data-error]')
      target.hidden = false
      const failure = error instanceof Error ? error : new Error(String(error))
      target.textContent = failure.message === 'binding'
        ? t('Não foi possível confirmar a raiz Git ou o vínculo de um projeto. Confira os projetos selecionados.')
        : errorMessage(failure)
      if (['changed', 'conflict', 'partial', 'binding'].includes(failure.message)) {
        const reload = document.createElement('button')
        reload.type = 'button'
        reload.className = 'lp-secondary'
        reload.dataset.action = 'retry'
        reload.textContent = t('Atualizar projetos e revisar')
        target.append(reload)
      }
    } finally {
      busy = false
      if (!disposed) {
        for (const element of all('[data-pending]')) {
          delete element.dataset.pending
          element.disabled = false
        }
        updateReview()
      }
    }
  }

  async function read() {
    root.innerHTML = `${heading(esc(t('Onde vamos trabalhar?')))}<p class="lp-help" role="status">${esc(t('Carregando projetos do Orca…'))}</p><div class="lp-bar">${advanced}</div>`
    try {
      inventory = await load()
    } catch {
      inventory = { status: 'unavailable' }
    }
    if (disposed) return
    const previous = model
    model = createProjectSelection(previous?.byId.size ? { ...inventory, focusId: null } : inventory)
    if (!previous && initialMode === 'multi') model.setMode('multi')
    if (previous?.byId.size) {
      model.selectGroup(previous.single)
      model.setMode('multi')
      for (const id of previous.multiple) model.selectProject(id)
      model.setMode(previous.mode)
      diagramPage = 0
    }
    suggestion = !!model.suggested
    renderSelection()
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]')
    if (!button || busy || button.getAttribute('aria-disabled') === 'true') return
    switch (button.dataset.action) {
      case 'advanced': onAdvanced(); break
      case 'leave': onBack?.(); break
      case 'retry': void read(); break
      case 'mode':
        if (model.mode !== button.dataset.mode) {
          rememberSections()
          model.setMode(button.dataset.mode)
          renderMode()
        }
        break
      case 'node':
        suggestion = false
        model.selectProject(button.dataset.node)
        updateSelection()
        updateDiagram(button.dataset.node)
        break
      case 'prev':
      case 'next':
        diagramPage += button.dataset.action === 'next' ? 1 : -1
        renderDiagram()
        query(`[data-action="${button.dataset.action}"]`).focus()
        break
      case 'review': startReview(); break
      case 'back': renderSelection({ focus: true }); break
      case 'saved': {
        const team = revision.changed.find(item => item.id === button.dataset.teamId)
        if (team && model.useSaved(team)) startReview(team.id)
        break
      }
      case 'confirm': void confirm(); break
    }
  })

  root.addEventListener('change', event => {
    const element = event.target
    if (Object.hasOwn(element.dataset, 'project') || Object.hasOwn(element.dataset, 'choice')) {
      suggestion = false
      if (element.dataset.project) model.selectProject(element.dataset.project)
      else model.selectGroup(element.dataset.choice)
      updateSelection()
    } else if (Object.hasOwn(element.dataset, 'primary')) {
      revision.primaryId = element.value
      updateReview()
    } else if (Object.hasOwn(element.dataset, 'team')) selectTeam(element.value)
  })

  root.addEventListener('input', event => {
    if (!Object.hasOwn(event.target.dataset, 'name')) return
    revision.newName = event.target.value
    updateReview()
  })

  const control = target => target?.closest?.('[data-hint], button[data-node]')
  const highlight = event => {
    if (busy || revision) return
    const target = control(event.target)
    if (!target || target === control(event.relatedTarget)) return
    const entering = event.type === 'pointerover' || event.type === 'focusin'
    const next = entering ? target : control(event.relatedTarget)
    updateDiagram(next?.dataset.hint || next?.dataset.node)
  }
  for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) root.addEventListener(type, highlight)

  void read()
  return {
    destroy() {
      disposed = true
      disposeTeam?.()
      root.remove()
    },
  }
}
