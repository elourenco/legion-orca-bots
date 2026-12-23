import { blockedServer } from './mcp-catalog.mjs'
import { contextualValues, profileMcpNotice } from './profiles.mjs'
import { agentLabel } from './agents.mjs'
import { esc, icon, errorMessage } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'
import { avatarMarkup, diagramMarkup, extraProfiles, roleButton } from './team-diagram.mjs'
import { modelPicker } from './model-picker.mjs'
import { botIntegrations, integrationDetail, mergeIntegrations } from './mcp-list.mjs'

const tabs = [['model', mark('Modelo')], ['skills', mark('Skills')], ['mcp', 'MCP']]
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function mountSuggestedTeam(root, { load, loadBot, save, finish, back, projects, primary, reloadProjects }) {
  const scope = new AbortController()
  const { signal } = scope
  let team, catalog, revision, receipt
  let selected = null
  let tab = 'model'
  let busy = false
  const edits = new Map()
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
  const changed = (id, values) => !same(values, contextualValues(base(id)))
  const pending = id => edits.has(id) && changed(id, edits.get(id))
  const customized = id => {
    const original = defaults.get(id)
    return !original || !same(contextualValues(original), contextualValues(base(id)))
  }
  function render() {
    const extra = extraProfiles(team.profiles)
    const draftOnly = team.draftProfiles.filter(profile => !base(profile.id))
    query('[data-st-content]').innerHTML = `<div class="st-scene">
      <div class="st-context"><b>${esc(team.name)}</b>
        <ul class="sv-chips" aria-label="${esc(t('Projetos da equipe'))}">${projects.map(name =>
          `<li${name === primary ? ` data-primary title="${esc(t('Projeto principal'))}"` : ''}>${esc(name)}</li>`).join('')}</ul></div>
      ${diagramMarkup(team.profiles)}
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
      ...permissions.commands.length ? [['on', t('Comandos'), permissions.commands.join(', ')]] : [],
      ...profile.tools.length ? [['on', t('Ferramentas'), profile.tools.join(', ')]] : [],
    ]
    box.innerHTML = `<header class="st-ed-head">
      <span class="st-avatar" aria-hidden="true">${avatarMarkup(profile)}</span>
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
    const values = edits.get(selected)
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
      : item?.status === 'available' ? t('Disponível') : t('Indisponível no catálogo')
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
      <div class="st-checks">${[...entries].sort(([a], [b]) => Number(values[tab].includes(b)) -
        Number(values[tab].includes(a)) || a.localeCompare(b, localeTag())).map(([name, item]) =>
        `<label data-st-option="${esc(name)}"><input type="checkbox" value="${esc(name)}" data-st-check
          ${values[tab].includes(name) ? 'checked' : mcp && blockedServer(item) ? 'disabled' : ''}>
          <span>${esc(name)}<small>${esc(detail(item))}</small></span></label>`).join('')}</div>`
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
        original.mcp = [...base(selected).mcp]
        edits.set(selected, original)
        renderEditor({ focus: true })
        break
      }
      case 'retry-mcp': void perform(async () => {
        catalog = (await load(signal)).catalog
        signal.throwIfAborted()
        fields()
      }); break
      case 'finish': void perform(() => finish({ team, draftRevision: revision }, signal)); break
    }
  }, { signal })
  root.addEventListener('input', ({ target }) => {
    if (target.hasAttribute('data-st-search')) return filter(target.value)
    const name = target.dataset.stField
    if (!name || busy) return
    const values = edits.get(selected)
    values[name] = target.value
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
