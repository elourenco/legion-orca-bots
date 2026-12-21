import { EFFORTS, contextualValues } from './profiles.mjs'
import { agentLabel, agentOptions } from './agents.mjs'
import { esc, icon, initials, errorMessage } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'

// Posições simétricas em volta do orquestrador (x, y em % do diagrama). Os rótulos
// de cima ficam acima do ícone e os de baixo abaixo, longe das linhas.
const center = [50, 50]
const points = {
  orchestrator: [...center, ''],
  researcher: [14, 36, 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6'],
  'product-designer': [32, 17, 'M4 4l13 4 3 8-4 4-8-3zm0 0 8 8m4 8-1 2 7-7-2 1'],
  planner: [68, 17, 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M4 20h17'],
  developer: [86, 36, 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18'],
  'technical-writer': [18, 72, 'M5 2h9l5 5v15H5zm9 0v6h5M9 13h6m-6 4h5'],
  'qa-engineer': [50, 83, 'M9 3h6m-5 0v7L4 20q0 1 2 1h12q2 0 2-1l-6-10V3m-6 11h8'],
  reviewer: [82, 72, 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zm-4 10 3 3 5-6'],
}
const wire = ([x, y]) => `M${center[0]} ${center[1]} C${center[0]} ${center[1]} ${x} ${center[1] + (y - center[1]) * .25} ${x} ${y}`
const efforts = [mark('Mínimo'), mark('Baixo'), mark('Médio'), mark('Alto'), mark('Muito alto'), mark('Máximo'), mark('Ultra')]
const tabs = [['model', mark('Modelo')], ['skills', mark('Skills')], ['mcp', 'MCP']]
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const options = (values, value) => values.map(([id, label]) =>
  `<option value="${esc(id)}" ${value === id ? 'selected' : ''}>${esc(label)}</option>`).join('')

export function mountSuggestedTeam(root, { load, save, finish, back, projects, primary, reloadProjects }) {
  const scope = new AbortController()
  const { signal } = scope
  let team, catalog, revision, receipt
  let selected = null
  let tab = 'model'
  let busy = false
  const edits = new Map()
  const defaults = new Map()
  const query = selector => root.querySelector(selector)
  const feedback = (message = '', failure = false) => {
    const status = query(failure ? '[data-st-error]' : '[data-st-status]')
    status.textContent = message
    status.hidden = !message
  }
  const base = id => team.profiles.find(profile => profile.id === id)
  const changed = (id, values) => !same(values, contextualValues(base(id)))
  const pending = id => edits.has(id) && changed(id, edits.get(id))
  const customized = id => {
    const original = defaults.get(id)
    return !original || !same(contextualValues(original), contextualValues(base(id)))
  }
  const roleButton = (profile, point, index = 0) => {
    const { id, nome, enabled } = profile
    const side = point && id !== 'orchestrator' && point[1] < center[1] ? ' st-up' : ''
    return `<button type="button" class="st-role${side}" data-st-role="${esc(id)}" aria-pressed="false"
      ${point ? `style="--x:${point[0]}%;--y:${point[1]}%;--i:${index}"` : ''}>
      <span class="st-avatar" aria-hidden="true">${id === 'orchestrator'
        ? '<img src="./icone.png" alt="">'
        : point ? `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${point[2]}"/></svg>` : esc(initials(nome || id))}</span>
      <span class="st-label"><b>${esc(nome || id)}</b><small data-st-mark></small>${enabled ? '' : '<small>' + esc(t('Desativado')) + '</small>'}</span></button>`
  }

  function render() {
    const reference = team.profiles.filter(profile => Object.hasOwn(points, profile.id))
    const extra = team.profiles.filter(profile => !Object.hasOwn(points, profile.id))
    const draftOnly = team.draftProfiles.filter(profile => !base(profile.id))
    const specialists = reference.filter(({ id }) => id !== 'orchestrator')
    query('[data-st-content]').innerHTML = `<div class="st-scene">
      <div class="st-context"><b>${esc(team.name)}</b>
        <ul class="sv-chips" aria-label="${esc(t('Projetos da equipe'))}">${projects.map(name =>
          `<li${name === primary ? ` data-primary title="${esc(t('Projeto principal'))}"` : ''}>${esc(name)}</li>`).join('')}</ul></div>
      <div class="st-diagram" role="group" aria-label="${esc(t('Perfis de referência'))}">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">${specialists.map(({ id }, i) =>
          `<g data-st-wire="${esc(id)}" style="--i:${i}"><path class="st-wire" d="${wire(points[id])}" pathLength="1"/>
            <path class="st-spark" d="${wire(points[id])}" pathLength="1"/></g>`).join('')}</svg>
        ${reference.map(profile => roleButton(profile, points[profile.id],
          Math.max(0, specialists.findIndex(({ id }) => id === profile.id)))).join('')}
      </div>
      ${extra.length || draftOnly.length ? `<section class="st-extra"><h2>${esc(t('Perfis adicionais'))}</h2>
        ${extra.map(profile => roleButton(profile)).join('')}
        ${draftOnly.map(profile => `<p>${esc(t('{name} · Rascunho no editor avançado', { name: profile.nome || profile.id }))}</p>`).join('')}</section>` : ''}
      <p class="st-legend" data-st-legend aria-live="polite"></p></div>
      <section class="st-editor" data-st-editor hidden></section>
      <p class="st-pending" data-st-pending hidden>${esc(t('Salve ou cancele as edições pendentes para continuar.'))}</p>
      <div class="sv-actions">
        <button type="button" class="sv-primary" data-st="finish">${esc(t('Continuar com esta equipe'))} ${icon('arrow')}</button>
      </div>`
    marks()
  }

  function marks() {
    let customCount = 0
    let pendingCount = 0
    for (const row of root.querySelectorAll('[data-st-role]')) {
      const id = row.dataset.stRole
      const dirty = pending(id)
      const saved = customized(id)
      if (dirty) pendingCount++
      if (saved) customCount++
      row.classList.toggle('st-dirty', dirty)
      row.classList.toggle('st-saved', !dirty && saved)
      row.setAttribute('aria-pressed', String(selected === id))
      query(`[data-st-wire="${CSS.escape(id)}"]`)?.classList.toggle('st-lit', selected === id)
      row.querySelector('[data-st-mark]').textContent = dirty ? t('Pendente') : saved ? t('✓ Personalizado') : ''
    }
    const legend = query('[data-st-legend]')
    const summary = pendingCount ? tn(pendingCount, '{n} com alterações pendentes', '{n} com alterações pendentes')
      : customCount ? tn(customCount, '✓ {n} perfil personalizado', '✓ {n} perfis personalizados')
        : ''
    if (legend.textContent !== summary) legend.textContent = summary
    legend.hidden = !summary
    legend.classList.toggle('st-saved', !pendingCount && !!customCount)
    legend.classList.toggle('st-dirty', !!pendingCount)
    query('[data-st-pending]').hidden = !pendingCount
    query('[data-st="finish"]').disabled = !!pendingCount
  }

  function renderEditor({ focus = false } = {}) {
    const box = query('[data-st-editor]')
    query('.st-scene').classList.toggle('st-compact', !!selected)
    box.hidden = !selected
    if (!selected) {
      box.replaceChildren()
      marks()
      return
    }
    const profile = base(selected)
    const value = edits.get(selected)
    const permissions = profile.permissions
    const writes = team.settings.write && permissions.write
    const network = team.settings.network && permissions.network
    const access = !profile.enabled ? [['off', t('Desativado'), '']] : [
      [writes ? 'on' : 'off', writes ? t('Escrita com aprovação') : t('Somente leitura'), writes ? permissions.paths.map(path => path === '.' ? t('todo o projeto') : path).join(', ') : ''],
      [network ? 'on' : 'off', network ? t('Rede permitida') : t('Rede bloqueada'), t('pela política da equipe')],
      [profile.mcp.length ? 'on' : 'off', profile.mcp.length ? t('MCP autorizado') : t('Sem MCP autorizado'), profile.mcp.join(', ')],
      ...permissions.commands.length ? [['on', t('Comandos'), permissions.commands.join(', ')]] : [],
      ...profile.tools.length ? [['on', t('Ferramentas'), profile.tools.join(', ')]] : [],
    ]
    const point = points[profile.id]
    box.innerHTML = `<header class="st-ed-head">
      <span class="st-avatar" aria-hidden="true">${profile.id === 'orchestrator' ? '<img src="./icone.png" alt="">'
        : point ? `<svg viewBox="0 0 24 24"><path d="${point[2]}"/></svg>` : esc(initials(profile.nome || profile.id))}</span>
      <div><h2 tabindex="-1">${esc(profile.nome || profile.id)}</h2>
        <p class="st-ed-meta"><span>${esc(profile.id)}</span><span>${esc(agentLabel(profile.agente))}</span></p></div>
      <button type="button" class="st-ed-restore" data-st="restore" ${defaults.has(profile.id) ? '' : 'disabled'}
        title="${esc(t('Voltar ao padrão sugerido'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5"/></svg>${esc(t('Restaurar'))}</button></header>
      <p class="st-ed-role">${esc(profile.funcao)}</p>
      <details class="st-ed-perms"><summary><span>${esc(t('Permissões efetivas'))}</span><small>${esc(access.slice(0, 2).map(([, title]) => title).join(' · '))}</small></summary>
        <ul>${access.map(([state, title, detail]) => `<li class="st-${state}"><b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</li>`).join('')}</ul></details>
      ${team.draftProfiles.some(item => item.id === profile.id) ? '<p class="st-ed-note">' + esc(t('Este perfil tem um rascunho no editor avançado.')) + '</p>' : ''}
      <div class="st-tabs" role="group" aria-label="${esc(t('Campos do perfil'))}">${tabs.map(([key, label]) =>
        `<button type="button" data-st-tab="${key}" aria-pressed="${tab === key}">${esc(t(label))}${key === 'model' ? ''
          : `<span class="st-count" data-st-count="${key}">${value[key].length}</span>`}</button>`).join('')}</div>
      <div class="st-fields" data-st-fields></div>
      <div class="st-actions"><button type="button" class="st-cancel" data-st="cancel">${esc(t('Cancelar'))}</button>
        <button type="button" class="st-save" data-st="save">${esc(t('Salvar'))}</button></div>`
    fields()
    marks()
    if (focus) box.querySelector('h2').focus()
  }

  function fields() {
    const values = edits.get(selected)
    const fields = query('[data-st-fields]')
    if (tab === 'model') {
      fields.innerHTML = `<div class="st-model">
        <label><span>${esc(t('Agente'))}</span><select data-st-field="agente">${options(agentOptions(catalog.agents, values.agente), values.agente)}</select></label>
        <label><span>${esc(t('Esforço'))}</span><select data-st-field="esforco">${options(EFFORTS.map((id, i) => [id, t(efforts[i])]), values.esforco)}</select></label>
        <label><span>${esc(t('Modelo'))}</span><input maxlength="100" list="st-models" data-st-field="modelo" value="${esc(values.modelo)}"
          placeholder="${esc(t('Padrão do agente'))}" spellcheck="false" autocomplete="off">
          <datalist id="st-models">${options((catalog.models[values.agente] || []).map(id => [id, id]))}</datalist></label>
      </div>`
      return
    }
    const label = t(tabs.find(([key]) => key === tab)[1])
    const stored = base(selected)[tab]
    const authorized = team.id ? stored : defaults.get(selected)?.[tab] || stored
    const entries = new Map((tab === 'skills' ? catalog.skills : catalog.integrations)
      .map(item => [item.name, item.status]))
    if (tab === 'skills') for (const name of team.skills) entries.set(name, 'available')
    for (const name of [...stored, ...values[tab], ...authorized]) if (!entries.has(name)) entries.set(name, 'missing')
    fields.innerHTML = `<label class="st-search"><span class="sv-visually-hidden">${esc(t('Buscar {name}', { name: label }))}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6"/></svg>
        <input type="search" data-st-search placeholder="${esc(t('Buscar {name}', { name: label }))}" autocomplete="off"></label>
      <p class="st-results" data-st-results role="status"></p>
      <div class="st-checks">${[...entries].sort(([a], [b]) => Number(values[tab].includes(b)) -
        Number(values[tab].includes(a)) || a.localeCompare(b, localeTag())).map(([name, status]) =>
        `<label data-st-option="${esc(name)}"><input type="checkbox" value="${esc(name)}" data-st-check
          ${values[tab].includes(name) ? 'checked' : ''}
          ${tab === 'mcp' && !authorized.includes(name) ? 'disabled' : ''}>
          <span>${esc(name)}<small>${esc(tab === 'mcp' && !authorized.includes(name) ? t('Sem autorização neste perfil')
            : status === 'available' ? (tab === 'mcp' ? t('Catalogado') : t('Disponível')) : t('Indisponível no catálogo'))}</small></span></label>`).join('')}</div>`
    filter('')
  }

  function filter(value) {
    const normalized = text => text.toLocaleLowerCase(localeTag()).normalize('NFD').replace(/\p{M}/gu, '')
    const term = normalized(value.trim())
    let count = 0
    for (const row of root.querySelectorAll('[data-st-option]')) {
      row.hidden = !normalized(row.dataset.stOption).includes(term)
      if (!row.hidden) count++
    }
    query('[data-st-results]').textContent = tn(count, '{n} resultado', '{n} resultados')
  }

  function close(id) {
    edits.delete(id)
    selected = null
    renderEditor()
    const button = [...root.querySelectorAll('[data-st-role]')].find(item => item.dataset.stRole === id)
    button?.focus()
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
        const failure = error instanceof Error ? error : new Error(String(error))
        feedback(errorMessage(failure), true)
        if (['changed', 'conflict', 'partial', 'binding'].includes(failure.message)) {
          const button = root.ownerDocument.createElement('button')
          button.type = 'button'
          button.className = 'lp-secondary'
          button.dataset.st = 'inventory'
          button.textContent = t('Atualizar projetos e revisar')
          query('[data-st-error]').append(' ', button)
        }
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
      query('h1').focus()
    })
  }

  async function persist() {
    const id = selected
    const values = edits.get(id)
    if (!pending(id)) return close(id)
    await perform(async () => {
      const key = JSON.stringify([id, revision, team.revision, values])
      if (receipt?.key !== key) receipt = { key, id: crypto.randomUUID() }
      const result = await save({ team, draftRevision: revision, profileId: id, values, requestId: receipt.id }, signal)
      signal.throwIfAborted()
      if (result.team) team = result.team
      else {
        team.profiles = team.profiles.map(profile => profile.id === id ? result.profile : profile)
        revision = result.draftRevision
      }
      root.inert = false
      close(id)
      feedback(team.id ? t('Perfil salvo.') : t('Perfil salvo no rascunho da equipe.'))
    })
  }

  root.innerHTML = `<button type="button" class="sv-back" data-st="back">${icon('arrow')}${esc(t('Voltar'))}</button>
    <h1 tabindex="-1">${esc(t('Equipe sugerida'))}</h1><p class="sv-lead">${esc(t('Toque em um perfil para ajustar modelo, skills e MCP.'))}</p>
    <p role="alert" class="lp-warning" data-st-error hidden></p><p role="status" data-st-status hidden></p>
    <div data-st-content><button type="button" class="lp-secondary" data-st="reload">${esc(t('Carregar equipe'))}</button></div>`

  // Passar o mouse num perfil acende a linha que o liga ao orquestrador.
  const peek = (event, on) => {
    const id = event.target.closest?.('[data-st-role]')?.dataset.stRole
    if (id) query(`[data-st-wire="${CSS.escape(id)}"]`)?.classList.toggle('st-peek', on)
  }
  root.addEventListener('pointerover', event => peek(event, true))
  root.addEventListener('pointerout', event => peek(event, false))

  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button || busy) return
    const id = button.dataset.stRole
    if (id) {
      selected = id
      tab = 'model'
      if (!edits.has(id)) edits.set(id, structuredClone(contextualValues(base(id))))
      renderEditor({ focus: true })
      return
    }
    if (button.dataset.stTab) {
      tab = button.dataset.stTab
      for (const item of root.querySelectorAll('[data-st-tab]')) item.setAttribute('aria-pressed', String(item === button))
      fields()
      return
    }
    switch (button.dataset.st) {
      case 'back': back(); break
      case 'reload': void refresh(); break
      case 'inventory': reloadProjects(); break
      case 'cancel': close(selected); break
      case 'save': void persist(); break
      case 'restore': {
        const original = structuredClone(contextualValues(defaults.get(selected)))
        if (team.id) original.mcp = original.mcp.filter(name => base(selected).mcp.includes(name))
        edits.set(selected, original)
        renderEditor({ focus: true })
        break
      }
      case 'finish': void perform(() => finish({ team, draftRevision: revision }, signal)); break
    }
  }, { signal })
  root.addEventListener('input', ({ target }) => {
    if (target.hasAttribute('data-st-search')) return filter(target.value)
    const name = target.dataset.stField
    if (!name || busy) return
    const values = edits.get(selected)
    values[name] = target.value
    if (name === 'agente') {
      query('#st-models').innerHTML = options((catalog.models[values.agente] || []).map(id => [id, id]))
    }
    marks()
  }, { signal })
  root.addEventListener('change', ({ target }) => {
    if (!target.hasAttribute('data-st-check') || busy) return
    const values = edits.get(selected)
    values[tab] = target.checked ? [...values[tab], target.value] : values[tab].filter(name => name !== target.value)
    query(`[data-st-count="${tab}"]`).textContent = values[tab].length
    marks()
  }, { signal })

  void refresh()
  return () => scope.abort()
}
