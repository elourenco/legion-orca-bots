import { blockedServer } from './mcp-catalog.mjs'
import { contextualValues, profileMcpNotice } from './profiles.mjs'
import { agentLabel } from './agents.mjs'
import { esc, icon, errorMessage } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'
import { avatarMarkup } from './team-diagram.mjs'
import { EFFORTS } from './profiles.mjs'
import { effortNames, modelPicker, providerModels } from './model-picker.mjs'
import { botIntegrations, integrationDetail, mergeIntegrations } from './mcp-list.mjs'

const tabs = [['model', mark('Modelo')], ['skills', mark('Skills')], ['mcp', 'MCP']]
// Quem assume quando um perfil opcional sai da equipe. O mesmo que a rota faz em executions.mjs.
const absences = {
  researcher: mark('Quem planeja investiga o que faltar.'),
  'product-designer': mark('Sem proposta de experiência nem parecer visual.'),
  'technical-writer': mark('Quem implementa cuida da documentação.'),
}
const lock = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 11h12v9H6zm2.5 0V8a3.5 3.5 0 0 1 7 0v3"/></svg>'
const chevron = '<svg class="tl-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>'
const firstOptions = 8 // o restante aparece em Mostrar todos ou na busca
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function mountSuggestedTeam(root, { load, loadBot, save, finish, header = '', intro = '', reloadProjects }) {
  const scope = new AbortController()
  const { signal } = scope
  const view = root.ownerDocument.defaultView
  let team, catalog, revision, receipt
  let selected = null // perfil aberto na tela própria
  let edit = null // valores em edição desse perfil
  let tab = 'model'
  let busy = false
  let scroll = 0
  let everything = false // lista completa de skills ou MCPs aberta
  let toggles = Promise.resolve() // tirar e incluir salvam em fila, sem travar a lista
  const defaults = new Map()
  const query = selector => root.querySelector(selector)
  const fromBot = botIntegrations(loadBot && (() => loadBot(signal)), () => {
    if (!signal.aborted && selected && tab === 'mcp' && !busy) refreshFields()
  })
  const feedback = (message = '', failure = false) => {
    const status = query(failure ? '[data-st-error]' : '[data-st-status]')
    status.textContent = message
    status.hidden = !message
  }
  const base = id => team.profiles.find(profile => profile.id === id)
  const dirty = () => Boolean(edit) && !same(edit, contextualValues(base(selected)))
  const customized = id => {
    const original = defaults.get(id)
    return !original || !same(contextualValues(original), contextualValues(base(id)))
  }
  // Só uma equipe nova muda de composição aqui. A salva usa Perfis e acessos.
  const removable = id => !team.id && !team.fixed?.includes(id)
  const still = () => view.matchMedia('(prefers-reduced-motion: reduce)').matches
  const ease = 'cubic-bezier(.2, .8, .2, 1)'
  const item = id => query(`[data-tl-item="${CSS.escape(id)}"]`)
  const nameOf = profile => profile.nome || profile.id
  const modelOf = ({ agente, modelo }) => catalog.labels?.[agente + ' ' + modelo] || modelo
  // Um agente escolhido agora pode não estar no catálogo: o nome do modelo vem do seletor.
  const learn = agent => providerModels(agent).then(rows => {
    for (const row of rows) (catalog.labels ??= {})[agent + ' ' + row.id] ??= row.label
  }, () => {})

  // --- lista -----------------------------------------------------------------

  function row(profile, index) {
    const { id, enabled } = profile
    const name = nameOf(profile)
    const text = !enabled && absences[id] ? t(absences[id]) : profile.funcao
    const saved = enabled && customized(id)
    const fixed = !team.id && !removable(id)
    const label = `<span class="st-avatar" aria-hidden="true">${avatarMarkup(profile)}</span>
      <span class="tl-text"><span class="tl-name"><b>${esc(name)}</b>${enabled ? chevron : ''}
          ${fixed ? `<span class="tl-lock" title="${esc(t('Participa de toda entrega que altera código'))}">${lock}<i class="sv-visually-hidden">${esc(t('Fixo na equipe'))}</i></span>` : ''}</span>
        <small>${esc(text)}</small>${enabled ? tags(profile, saved) : ''}</span>`
    return `<li class="tl-item" data-tl-item="${esc(id)}" style="--i:${index}">
      ${enabled ? `<button type="button" class="tl-main${saved ? ' st-saved' : ''}" data-st-role="${esc(id)}">${label}</button>` : `<div class="tl-main">${label}</div>`}
      ${removable(id) ? `<button type="button" class="tl-switch" role="switch" data-st="toggle" data-st-toggle="${esc(id)}"
          aria-checked="${enabled}" aria-label="${esc(t('{name} na equipe', { name }))}"><span aria-hidden="true"></span></button>` : ''}</li>`
  }

  // Agente, modelo e esforço em etiquetas: a cor marca o agente, e as barras o esforço.
  function tags(profile, saved) {
    const model = modelOf(profile)
    const level = EFFORTS.indexOf(profile.esforco)
    const effort = effortNames[profile.esforco]
    return `<span class="tl-tags"><span class="tl-tag" data-agent="${esc(profile.agente)}">${esc(agentLabel(profile.agente))}</span>
      ${model ? `<span class="tl-tag" title="${esc(profile.modelo)}">${esc(model)}</span>` : ''}
      ${effort ? `<span class="tl-tag" title="${esc(t('Esforço'))}"><i class="tl-effort" style="--level:${Math.min(4, Math.max(1, level))}" aria-hidden="true"></i><span class="sv-visually-hidden">${esc(t('Esforço'))} </span>${esc(t(effort))}</span>` : ''}
      ${saved ? `<span class="tl-tag tl-custom">${esc(t('✓ Personalizado'))}</span>` : ''}</span>`
  }

  function render() {
    const inside = team.profiles.filter(profile => profile.enabled)
    const outside = team.profiles.filter(profile => !profile.enabled)
    const count = inside.filter(({ id }) => id !== 'orchestrator').length
    const draftOnly = team.draftProfiles.filter(profile => !base(profile.id))
    const counter = query('[data-tl-count]')
    counter.textContent = tn(count, '{n} especialista', '{n} especialistas')
    counter.hidden = false
    query('[data-st-content]').innerHTML = `<div class="tl-stage" style="--n:${inside.length}">
        <span class="tl-rail" data-tl-rail aria-hidden="true"><i></i></span>
        <ul class="tl-list" data-tl-in aria-label="${esc(t('Na equipe'))}">${inside.map(row).join('')}</ul></div>
      ${outside.length ? `<section class="tl-out"><h2>${esc(t('Fora da equipe'))}</h2>
        <ul class="tl-list" aria-label="${esc(t('Fora da equipe'))}">${outside.map((profile, i) => row(profile, inside.length + i)).join('')}</ul></section>` : ''}
      ${draftOnly.map(profile => `<p class="tl-note">${esc(t('{name} · Rascunho no editor avançado', { name: nameOf(profile) }))}</p>`).join('')}
      ${team.id ? '' : `<p class="tl-note">${lock}${esc(t('Os perfis com cadeado participam de toda entrega que altera código.'))}</p>`}
      <div class="sv-actions">
        <button type="button" class="sv-primary" data-st="finish">${esc(t('Continuar com esta equipe'))} ${icon('arrow')}</button>
      </div>`
    resized.disconnect()
    resized.observe(query('[data-tl-in]'))
    placeRail()
  }

  // Um trilho só, do centro do primeiro ícone ao centro do último.
  function placeRail() {
    const list = query('[data-tl-in]')
    const icons = list?.querySelectorAll('.st-avatar') ?? []
    if (!list?.offsetHeight || icons.length < 2) return
    const center = el => el.closest('.tl-item').offsetTop + el.offsetTop + el.offsetHeight / 2
    const first = center(icons[0])
    const rail = query('[data-tl-rail]')
    rail.style.top = first + 'px'
    rail.style.height = center(icons[icons.length - 1]) - first + 'px'
  }
  const resized = new view.ResizeObserver(placeRail)

  // A entrada em cascata só vale na abertura: voltar à lista ou mudar a equipe não a repete.
  const settle = () => query('[data-st-content]').classList.add('tl-settled')

  // Redesenha a lista e desliza cada linha do lugar antigo para o novo.
  function rearrange(moved) {
    const before = new Map([...root.querySelectorAll('[data-tl-item]')].map(el => [el.dataset.tlItem, el.getBoundingClientRect().top]))
    const height = query('[data-tl-rail]').offsetHeight
    settle()
    render()
    if (still()) return
    for (const el of root.querySelectorAll('[data-tl-item]')) {
      const id = el.dataset.tlItem
      const distance = before.get(id) - el.getBoundingClientRect().top
      if (id === moved) {
        el.classList.add('tl-moving')
        el.animate([{ transform: `translateY(${distance}px) scale(1)` }, { transform: `translateY(${distance * .45}px) scale(1.03)`, offset: .45 },
          { transform: 'none' }], { duration: 520, easing: ease }).finished.then(() => el.classList.remove('tl-moving'), () => {})
      } else if (Math.abs(distance) > 1) {
        el.animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }], { duration: 420, easing: ease })
      }
    }
    const rail = query('[data-tl-rail]')
    rail.animate([{ height: height + 'px' }, { height: rail.offsetHeight + 'px' }], { duration: 420, easing: ease })
    query('.tl-out h2')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 })
    query('[data-tl-count]').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' })
  }

  // A tela muda na hora; se o rascunho não salvar, o perfil volta para onde estava.
  function toggle(id) {
    const enabled = !base(id).enabled
    const place = value => {
      team.profiles = team.profiles.map(profile => profile.id === id ? { ...profile, enabled: value } : profile)
      rearrange(id)
      if (!selected) query(`[data-st-toggle="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
    }
    feedback('', true)
    place(enabled)
    const name = nameOf(base(id))
    feedback(enabled ? t('{name} entrou na equipe.', { name }) : t('{name} saiu da equipe.', { name }))
    toggles = toggles.then(async () => {
      try {
        const result = await save({ team, draftRevision: revision, profileId: id, values: { ...contextualValues(base(id)), enabled } })
        revision = result.draftRevision
      } catch (error) {
        if (signal.aborted) return
        if (selected === id) show(null)
        place(!enabled)
        feedback()
        fail(error)
      }
    })
  }

  // --- tela do perfil ----------------------------------------------------------

  // Troca entre a lista e a tela do perfil, com o ícone indo de uma para a outra.
  function show(id) {
    const list = query('[data-st-view=list]')
    const screen = query('[data-st-view=profile]')
    const previous = selected
    const from = (id ? item(id) : screen)?.querySelector('.st-avatar')?.getBoundingClientRect()
    if (id) {
      scroll = view.scrollY
      settle()
    }
    selected = id
    edit = id ? structuredClone(contextualValues(base(id))) : null
    tab = 'model'
    everything = false
    feedback()
    feedback('', true)
    list.hidden = Boolean(id)
    screen.hidden = !id
    if (id) renderProfile()
    else {
      query('[data-st-content]').before(query('[data-st-error]'))
      screen.replaceChildren()
      placeRail()
    }
    view.scrollTo(0, id ? 0 : scroll)
    if (id) query('h2').focus({ preventScroll: true })
    else query(`[data-st-role="${CSS.escape(previous)}"]`)?.focus({ preventScroll: true })
    if (still()) return
    const target = id ? screen : list
    target.animate([{ opacity: 0, transform: `translateX(${id ? 36 : -36}px)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: ease })
    const avatar = (id ? screen : item(previous))?.querySelector('.st-avatar')
    if (!from || !avatar) return
    const to = avatar.getBoundingClientRect()
    avatar.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`, transformOrigin: '0 0' },
      { transform: 'none', transformOrigin: '0 0' }], { duration: 380, easing: ease })
  }

  function renderProfile() {
    const profile = base(selected)
    const error = query('[data-st-error]')
    query('[data-st-view=profile]').innerHTML = `<div class="tl-top"><button type="button" class="sv-back" data-st="list">${icon('arrow')}${esc(t('Equipe'))}</button>
        <button type="button" class="tl-restore" data-st="restore" ${defaults.has(profile.id) ? '' : 'disabled'}
          title="${esc(t('Voltar ao padrão sugerido'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5"/></svg>${esc(t('Restaurar'))}</button></div>
      <header class="tl-profile"><span class="st-avatar" aria-hidden="true">${avatarMarkup(profile)}</span>
        <div><h2 tabindex="-1">${esc(nameOf(profile))}</h2><p>${esc(profile.funcao)}</p></div></header>
      ${team.draftProfiles.some(item => item.id === profile.id) ? '<p class="st-ed-note">' + esc(t('Este perfil tem um rascunho no editor avançado.')) + '</p>' : ''}
      <div class="st-tabs" role="group" aria-label="${esc(t('Campos do perfil'))}">${tabs.map(([key, label]) =>
        `<button type="button" data-st-tab="${key}" aria-pressed="${tab === key}">${esc(t(label))}${key === 'model' ? ''
          : `<span class="st-count" data-st-count="${key}">${edit[key].length}</span>`}</button>`).join('')}</div>
      <div class="st-fields" data-st-fields></div>
      <footer class="tl-bar" data-tl-bar hidden>
        <p data-tl-unsaved role="status" hidden>${esc(t('Há alterações não salvas.'))}</p>
        <button type="button" class="st-cancel" data-st="cancel">${esc(t('Descartar'))}</button>
        <button type="button" class="st-save" data-st="save">${esc(t('Salvar'))}</button></footer>`
    query('[data-tl-bar]').before(error)
    fields()
    marks()
  }

  function marks() {
    const changed = dirty()
    // A barra só existe quando há o que salvar.
    query('[data-tl-bar]').hidden = !changed
    if (!changed) query('[data-tl-unsaved]').hidden = true
  }

  // Voltar com edição pendente não descarta nada: a barra pede uma escolha.
  function leave() {
    if (!dirty()) return show(null)
    query('[data-tl-unsaved]').hidden = false
    query('[data-st="save"]').focus({ preventScroll: true })
    if (!still()) query('[data-tl-bar]').animate([0, -6, 5, -3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 320, easing: 'ease-out' })
  }

  // A resposta do bot chega com a pessoa já usando a lista: mantém a busca e o foco.
  function refreshFields() {
    const term = query('[data-st-search]')?.value ?? ''
    const active = root.ownerDocument.activeElement
    const value = active?.hasAttribute('data-st-check') ? active.value : null
    const searching = active?.hasAttribute('data-st-search')
    fields()
    const search = query('[data-st-search]')
    if (search) search.value = term
    filter(term)
    if (searching) search?.focus()
    else if (value !== null) [...root.querySelectorAll('[data-st-check]')].find(item => item.value === value)?.focus()
  }

  function fields() {
    const values = edit
    const fields = query('[data-st-fields]')
    if (tab === 'model') {
      fields.replaceChildren(modelPicker({ agents: catalog.agents, known: catalog.models, value: values, onChange: next => {
        Object.assign(values, next)
        marks()
      } }))
      return
    }
    const label = t(tabs.find(([key]) => key === tab)[1])
    const stored = base(selected)[tab]
    const mcp = tab === 'mcp'
    if (mcp) fromBot.start()
    const failed = mcp && catalog.integrationsFailed
    const entries = new Map((mcp ? mergeIntegrations(catalog.integrations.filter(row => row.source !== 'policy'), fromBot.state.items) : catalog.skills)
      .map(item => [item.name, item]))
    if (!mcp) for (const name of team.skills) entries.set(name, { name, status: 'available' })
    for (const name of [...stored, ...values[tab]]) if (!entries.has(name)) entries.set(name, null)
    const detail = item => mcp ? integrationDetail(item, { lead: selected === 'orchestrator', failed: failed || fromBot.pending() })
      : item?.status === 'available' ? item.description ?? '' : t('Indisponível no catálogo')
    const note = mcp ? fromBot.note() : ''
    fields.innerHTML = `${mcp ? `<p class="st-ed-note">${esc(profileMcpNotice(base(selected)))}</p>` : ''}
      ${failed ? `<p class="st-ed-note" role="alert">${esc(t('Não foi possível ler os MCPs do Orca.'))}
        <button type="button" class="sv-link" data-st="retry-mcp">${esc(t('Tentar de novo'))}</button></p>` : ''}
      ${note ? `<p class="st-results" role="status" data-st-bot>${esc(note)}</p>` : ''}
      ${mcp && !failed && !entries.size ? `<p class="st-results" data-st-empty>${esc(t('Nenhum MCP neste computador. Cadastre no Orca e volte aqui.'))}</p>` : ''}
      <label class="st-search"><span class="sv-visually-hidden">${esc(t('Buscar {name}', { name: label }))}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6"/></svg>
        <input type="search" data-st-search placeholder="${esc(t('Buscar {name}', { name: label }))}" autocomplete="off"></label>
      <p class="st-results" data-st-results role="status"></p>
      ${[[t('Em uso'), true], [t('Disponíveis'), false]].map(([title, used]) => {
        const rows = [...entries].filter(([name]) => values[tab].includes(name) === used).sort(([a], [b]) => a.localeCompare(b, localeTag()))
        return rows.length ? `<section class="tl-picks" data-tl-picks="${used ? 'used' : 'other'}"><h3>${esc(title)}<small>${rows.length}</small></h3>
          <div>${rows.map(([name, item], i) => {
            const text = detail(item)
            return `<label class="tl-pick" data-st-option="${esc(name)}" style="--i:${i}"><input type="checkbox" value="${esc(name)}" data-st-check
              ${used ? 'checked' : mcp && blockedServer(item) ? 'disabled' : ''}>
              <span><b>${esc(name)}</b>${text ? `<small title="${esc(text)}">${esc(text)}</small>` : ''}</span><i aria-hidden="true"></i></label>`
          }).join('')}</div>
          ${!used && rows.length > firstOptions ? `<button type="button" class="tl-more" data-st="everything">${esc(t('Mostrar todos'))}<small>${rows.length}</small></button>` : ''}</section>` : ''
      }).join('')}`
    filter('')
  }

  function filter(value) {
    const normalized = text => text.toLocaleLowerCase(localeTag()).normalize('NFD').replace(/\p{M}/gu, '')
    const term = normalized(value.trim())
    let count = 0
    for (const group of root.querySelectorAll('[data-tl-picks]')) {
      const rows = [...group.querySelectorAll('[data-st-option]')]
      const limited = !term && !everything && group.dataset.tlPicks === 'other' && rows.length > firstOptions
      rows.forEach((row, index) => { row.hidden = term ? !normalized(row.textContent).includes(term) : limited && index >= firstOptions })
      const visible = rows.filter(row => !row.hidden).length
      count += visible
      group.hidden = !visible
      const more = group.querySelector('.tl-more')
      if (more) more.hidden = !limited
    }
    query('[data-st-results]').textContent = term ? tn(count, '{n} resultado', '{n} resultados') : ''
  }

  function fail(error) {
    const failure = error instanceof Error ? error : new Error(String(error))
    feedback(errorMessage(failure), true)
    if (!['changed', 'conflict', 'partial', 'binding'].includes(failure.message)) return
    const button = root.ownerDocument.createElement('button')
    button.type = 'button'
    button.className = 'lp-secondary'
    button.dataset.st = 'inventory'
    button.textContent = t('Atualizar projetos e revisar')
    query('[data-st-error]').append(' ', button)
  }

  async function perform(operation) {
    if (busy) return
    busy = true
    root.inert = true
    root.setAttribute('aria-busy', 'true')
    feedback('', true)
    const focus = root.ownerDocument.activeElement
    try {
      await operation()
    } catch (error) {
      if (!signal.aborted) {
        fail(error)
        root.inert = false
        focus?.focus()
      }
    } finally {
      busy = false
      root.inert = false
      root.removeAttribute('aria-busy')
    }
  }

  async function refresh() {
    query('[data-st-content]').innerHTML = `<div class="tl-skeleton" role="status"><span class="sv-visually-hidden">${esc(t('Carregando a equipe…'))}</span>${'<i></i>'.repeat(7)}</div>`
    await perform(async () => {
      const data = await load(signal)
      signal.throwIfAborted()
      team = data.team
      catalog = data.catalog
      revision = data.draftRevision
      defaults.clear()
      for (const profile of catalog.defaults) defaults.set(profile.id, profile)
      render()
      root.inert = false
      query('h1').focus({ preventScroll: true })
    })
    if (!team && !signal.aborted) {
      query('[data-st-content]').innerHTML = `<button type="button" class="lp-secondary" data-st="reload">${esc(t('Carregar equipe'))}</button>`
    }
  }

  async function persist() {
    const id = selected
    const values = edit
    if (!dirty()) return show(null)
    await perform(async () => {
      await toggles
      const key = JSON.stringify([id, revision, team.revision, values])
      if (receipt?.key !== key) receipt = { key, id: crypto.randomUUID() }
      const result = await save({ team, draftRevision: revision, profileId: id, values, requestId: receipt.id }, signal)
      signal.throwIfAborted()
      if (result.team) team = result.team
      else {
        team.profiles = team.profiles.map(profile => profile.id === id ? result.profile : profile)
        revision = result.draftRevision
      }
      await learn(values.agente)
      signal.throwIfAborted()
      root.inert = false
      render()
      show(null)
      item(id).classList.add('tl-flash')
      feedback(team.id ? t('Perfil salvo.') : t('Perfil salvo no rascunho da equipe.'))
    })
  }

  root.innerHTML = `<div class="tl-screen" data-st-view="list">${header}
      <div class="tl-title"><h1 tabindex="-1">${esc(t('Monte a equipe'))}</h1><span class="tl-count" data-tl-count hidden></span></div>
      <p class="sv-lead">${esc(t('Escolha quem participa e toque em um perfil para ajustar modelo, skills e MCP.'))}</p>
      ${intro}
      <p role="alert" class="lp-warning" data-st-error hidden></p>
      <div data-st-content></div></div>
    <div class="tl-screen st-editor" data-st-view="profile" hidden></div>
    <p role="status" class="sv-visually-hidden" data-st-status hidden></p>`

  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button || busy) return
    if (button.dataset.stRole) return show(button.dataset.stRole)
    if (button.dataset.stTab) {
      tab = button.dataset.stTab
      everything = false
      for (const item of root.querySelectorAll('[data-st-tab]')) item.setAttribute('aria-pressed', String(item === button))
      fields()
      return
    }
    switch (button.dataset.st) {
      case 'toggle': toggle(button.dataset.stToggle); break
      case 'reload': void refresh(); break
      case 'inventory': reloadProjects(); break
      case 'everything': {
        everything = true
        const next = root.querySelectorAll('[data-tl-picks=other] [data-st-option]')[firstOptions]
        filter('')
        next.querySelector('input').focus({ preventScroll: true })
        break
      }
      case 'list': leave(); break
      case 'cancel': show(null); break
      case 'save': void persist(); break
      case 'restore':
        edit = structuredClone(contextualValues(defaults.get(selected)))
        edit.mcp = [...base(selected).mcp]
        renderProfile()
        query('[data-st="restore"]').focus({ preventScroll: true })
        break
      case 'retry-mcp': void perform(async () => {
        catalog = (await load(signal)).catalog
        signal.throwIfAborted()
        fields()
      }); break
      case 'finish': void perform(async () => {
        // Um perfil que não salvou volta para a lista: a pessoa confere antes de seguir.
        const before = team.profiles.map(profile => profile.enabled)
        await toggles
        if (signal.aborted || !same(before, team.profiles.map(profile => profile.enabled))) return
        return finish({ team, draftRevision: revision,
          customized: team.profiles.some(profile => !profile.enabled || customized(profile.id)) }, signal)
      }); break
    }
  }, { signal })
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !selected || busy || event.defaultPrevented) return
    event.preventDefault()
    leave()
  }, { signal })
  root.addEventListener('input', ({ target }) => {
    if (target.hasAttribute('data-st-search')) filter(target.value)
  }, { signal })
  root.addEventListener('change', ({ target }) => {
    if (!target.hasAttribute('data-st-check') || busy) return
    edit[tab] = target.checked ? [...edit[tab], target.value] : edit[tab].filter(name => name !== target.value)
    query(`[data-st-count="${tab}"]`).textContent = edit[tab].length
    marks()
  }, { signal })

  void refresh()
  return () => {
    scope.abort()
    resized.disconnect()
  }
}
