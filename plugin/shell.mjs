import { mountPicker } from './project-picker.mjs'
import { $, esc, errorMessage, request, icon, patchView } from './ui.mjs'
import { mountTeam } from './domain-editor.mjs'
import { mountSettings } from './settings.mjs'
import { mountDeliveries } from './deliveries.mjs'
import { panelSync } from './panel-sync.mjs'

const key = 'navigation-v1'
const modes = ['last', 'decisions', 'list']
const syncTime = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' })

export function shell({ view, preferences, legacy }) {
  let overview = { domains: [], hostLimit: 3 },
    options = { landing: 'last' },
    domain = null
  let picker,
    team,
    flow,
    seq = 0,
    seen = 0,
    sequence = 0,
    bots = [],
    saved = Promise.resolve()
  let readingOverview,
    selection,
    intent,
    initialized = false
  const state = $('platformFeedback')
  const fresh = document.createElement('p')
  fresh.className = 'hint'
  fresh.dataset.flowSynced = ''
  fresh.hidden = true
  $('deliveries').after(fresh)
  const error = e => feedback(errorMessage(e), true)
  function feedback(message = '', warning = false) {
    state.textContent = message
    state.classList.toggle('warning', warning)
    state.hidden = !message
  }
  const auto = () => initialized && preferences().auto && !document.hidden && !$('flow').hidden
  function synced() {
    const label = 'Última sincronização às ' + syncTime.format(Date.now())
    fresh.hidden = false
    if (fresh.textContent !== label) fresh.textContent = label
  }
  async function readOverview(signal) {
    if (readingOverview?.signal?.aborted) await readingOverview.task.catch(() => {})
    signal?.throwIfAborted()
    if (readingOverview) return readingOverview.task
    const task = request('overview', {}, signal)
    readingOverview = { task, signal }
    try {
      return await task
    } finally {
      if (readingOverview?.task === task) readingOverview = null
    }
  }
  const verified = new Map()
  function settings(values) {
    options = { ...options, ...values }
    const snapshot = { ...options }
    const write = saved
      .then(() => orca.storage.set(key, snapshot))
    saved = write.catch(() => feedback('Preferências válidas até fechar o painel.', true))
    return write
  }
  function teamPane(pane) {
    view('team')
    if (pane) team?.selectPane(pane)
  }
  function configure() {
    mountSettings($('domainSettingsRoot'), {
      domain,
      domains: overview.domains,
      hostLimit: overview.hostLimit,
      usage: overview,
      refreshUsage: readOverview,
      onHost: value => { overview.hostLimit = value },
      onNext: pane => pane ? teamPane(pane) : view('flow'),
      verified: domain && verified.get(domain.id) === domain.revision,
      options,
      onPreferences: settings,
      onChange: changed,
      onProfiles: () => teamPane('profiles'),
      onImport: () => teamPane('migration'),
    })
  }
  const domainLabel = d => d.botId ? `${d.counts?.running || 0} em execução · ${d.counts?.decisions || 0} decisões` : 'Vínculo pendente'
  const visibleDomains = () => intent === 'decisions' ? overview.domains.filter(d => d.counts?.decisions) : overview.domains
  function projects() {
    view('flow')
    if (picker) return
    ++seq
    selection?.abort()
    flow?.destroy()
    flow = null
    fresh.hidden = true
    const host = $('deliveries')
    host.replaceChildren()
    $('domainPicker').value = ''
    let inventory, receipt
    const selectionPayload = choice => ({
      ...choice,
      revision: inventory.teams.find(t => t.id === choice.teamId)?.revision,
      tokens: choice.projectIds.map(id => inventory.projects.find(p => p.id === id)?.token),
    })
    const instance = mountPicker(host, {
      load: async () => (inventory = await request('projectSelection')),
      onAdvanced: id => {
        if (id) {
          void select(id).then(() => teamPane('profiles')).catch(error)
          return
        }
        teamPane()
        team.showCreate()
      },
      suggestedTeam: {
        async load(choice, signal) {
          const [data, catalog] = await Promise.all([
            request('previewSelectedTeam', selectionPayload(choice), signal),
            request('teamCatalog', choice.teamId ? { domainId: choice.teamId } : {}, signal),
          ])
          return { ...data, catalog }
        },
        async save(choice, draft, signal) {
          const { team, draftRevision, profileId, values, requestId } = draft
          if (!team.id) return request('saveSelectedProfile', {
            choice: selectionPayload(choice), draftRevision, profileId, values,
          }, signal)
          const updated = await request('saveContextualProfile', {
            domainId: team.id, revision: team.revision, profileId, values, requestId,
          }, signal)
          const entry = inventory.teams.find(t => t.id === updated.id)
          if (entry) entry.revision = updated.revision
          return { team: { ...team, profiles: updated.profiles, revision: updated.revision } }
        },
      },
      onContinue: async (choice, draft) => {
        const payload = {
          ...selectionPayload(choice),
          ...(draft?.team.id && { revision: draft.team.revision }),
          ...(draft?.draftRevision !== undefined && { draftRevision: draft.draftRevision }),
        }
        const key = JSON.stringify(payload)
        if (receipt?.key !== key) receipt = { key, requestId: crypto.randomUUID() }
        const next = await request('confirmProjects', { ...payload, requestId: receipt.requestId })
        if (picker !== instance) return
        changed(next, true)
        teamPane('profiles')
      },
    })
    picker = instance
  }
  function list(nextIntent = intent) {
    picker?.destroy()
    picker = null
    intent = nextIntent
    flow?.destroy()
    flow = null
    const host = $('deliveries')
    const selector = $('domainPicker')
    const domains = overview.domains
    selector.hidden = !domains.length
    patchView(selector,
      '<option value="">Todos os domínios</option>' +
      domains.map(d => `<option data-key="${esc(d.id)}" value="${esc(d.id)}">${esc(d.name)}</option>`).join(''))
    selector.value = domain?.id || ''
    if (domain) {
      flow = mountDeliveries(host, {
        domain,
        landing: options.landing,
        feedback,
        automatic: auto,
        initialView: intent,
        onSync: synced,
        onInvalidated: () => sync.update(),
      })
      return
    }
    if (!domains.length) {
      projects()
      return
    }
    const filtered = visibleDomains()
    patchView(host, `<h1>${intent === 'decisions' ? 'Decisões pendentes' : 'Domínios'}</h1>
      <p class="hint">${filtered.length ? 'Escolha um domínio para acompanhar as entregas.' : 'Nenhuma decisão pendente.'}</p>
      ${filtered
        .map(
          d => `<button class="lg-delivery" data-key="${esc(d.id)}" data-domain="${esc(d.id)}">
        <span class="lg-heading"><b>${esc(d.name)}</b>${icon('next')}</span>
        <small>${domainLabel(d)}</small></button>`
        )
        .join('')}
      <button data-projects class="lg-accent">Selecionar projetos</button>
      <button data-open-team class="link">Gerenciar equipe ${icon('arrow')}</button>`)
    host.querySelector('[data-projects]').onclick = projects
    host.querySelector('[data-open-team]').onclick = () => teamPane()
    for (const button of host.querySelectorAll('[data-domain]')) {
      button.onclick = () => select(button.dataset.domain, intent).catch(error)
    }
  }
  function changed(next, fromSettings = false, intent) {
    if (domain?.id !== next?.id) fresh.hidden = true
    const switched = domain?.id !== next?.id
    domain = next
    if (next) {
      const row = {
        id: next.id,
        name: next.name,
        revision: next.revision,
        botId: next.botId,
        workspace: next.workspace,
      }
      const previous = overview.domains.find(d => d.id === next.id)
      if (previous) Object.assign(previous, row)
      else overview.domains.push(row)
      if (switched) settings({ last: domain.id })
    }
    if (fromSettings) team?.update({ domain, bots, domains: overview.domains })
    list(intent ?? null)
    configure()
    if (fromSettings) feedback()
  }

  async function select(id, intent, fromTeam = false, snapshot = null) {
    const token = ++seq
    selection?.abort()
    const controller = new AbortController()
    selection = controller
    try {
      const next = id ? await request('domain', { domainId: id }, controller.signal) : null
      const data = !id && (snapshot ?? await readOverview(controller.signal))
      if (token !== seq || controller.signal.aborted) return
      if (data) overview = data
      changed(next, false, intent)
      if (!next && !picker) synced()
      if (!fromTeam) team?.update({ domain, bots, domains: overview.domains })
      return next
    } catch (error) {
      if (!controller.signal.aborted) throw error
    } finally {
      if (selection === controller) selection = null
    }
  }
  $('domainPicker').onchange = event => select(event.target.value).catch(error)
  function showTeam() {
    if (!team)
      team = mountTeam($('team'), {
        domain,
        bots,
        domains: overview.domains,
        getHostLimit: () => overview.hostLimit,
        onVerified: (id, revision) => { verified.set(id, revision); configure() },
        onProjects: projects,
        onChange: changed,
        onSelect: id => select(id, null, true),
      })
  }
  function setBots(next) {
    const changed = JSON.stringify(bots) !== JSON.stringify(next)
    bots = next
    if (changed) team?.update({ bots })
  }
  async function refresh() {
    const token = seq
    const data = await readOverview()
    if (token !== seq) return
    if (!$('team').hidden) {
      overview = data
      if (domain) await select(domain.id)
      else team?.update({ bots, domains: overview.domains })
    } else if (flow) {
      overview = data
      await flow.refresh()
    } else updateOverview(data)
  }
  async function navigate(target) {
    if (!target || seen >= target.at) return
    seen = target.at
    const token = seq
    const data = await readOverview()
    if (target.at !== seen || token !== seq) return
    overview = data
    const id = overview.domains.some(d => d.id === target.domainId) ? target.domainId : null
    view('flow')
    if (!id && target.view === 'new' && !overview.domains.length) {
      teamPane()
      return
    }
    if (id && domain?.id === id && flow) await flow.navigate(target.view)
    else await select(id, target.view, false, data)
  }
  async function init() {
    const token = ++seq
    const [data, persisted] = await Promise.all([readOverview(), orca.storage.get(key).catch(() => null)])
    if (token !== seq) return
    overview = data
    if (persisted && modes.includes(persisted.landing)) options = persisted
    if (data.navigation) await navigate(data.navigation)
    else {
      const id =
        options.landing === 'list'
          ? null
          : [
              data.active,
              options.defaultDomain,
              options.last,
              data.domains.length === 1 ? data.domains[0].id : null,
            ].find(key => data.domains.some(d => d.id === key))
      await select(id, undefined, false, data)
    }
  }
  function updateOverview(data) {
    const old = JSON.stringify(overview.domains)
    overview = data
    if (picker) return
    if (old !== JSON.stringify(data.domains)) list()
    synced()
  }
  const sync = panelSync({
    enabled: auto,
    interval: () => preferences().interval * 1000,
    read: async signal => {
      if (flow) return flow.refresh(true, signal)
      const token = seq
      const data = await readOverview(signal)
      if (!signal.aborted && token === seq && !domain) updateOverview(data)
    },
    failed: error,
  })
  function invalidate(frame) {
    if (!Number.isSafeInteger(frame?.sequence)) return sync.update()
    const gap = frame.from > sequence
    if (frame.sequence < sequence || (frame.sequence === sequence && Array.isArray(frame.domains))) return
    sequence = frame.sequence
    if (gap || !domain || !Array.isArray(frame.domains) || frame.domains.includes(domain.id)) sync.update()
  }
  if (orca.plugin.on) {
    orca.plugin.on('navigate', target => void navigate(target).catch(error))
    orca.plugin.on('changed', invalidate)
  }
  const ready = init().catch(e => {
    error(e)
    $('deliveries').innerHTML =
      '<p class="hint">O banco de entregas está indisponível. Confira o acesso ao armazenamento local.</p>'
    configure()
  }).finally(() => { initialized = true })
  // The .legion document opens the desk. Its bytes never authorize a delivery.
  if (orca.document?.onDidChange) {
    const subscription = orca.document.onDidChange(() => {
      document.body.classList.add('expanded')
      $('expanded').setAttribute('aria-pressed','true')
      $('wideHelp').hidden = true
    })
    window.addEventListener('pagehide',()=>subscription?.dispose(),{once:true})
  }
  $('expanded').onclick = () => {
    const expanded = document.body.classList.toggle('expanded')
    $('expanded').setAttribute('aria-pressed', String(expanded))
    $('wideHelp').hidden = !expanded
  }
  $('legacy').ontoggle = () => legacy($('legacy').open)
  return {
    ready,
    navigate,
    showTeam,
    setBots,
    refresh,
    observe: () => (auto() ? sync.resume() : sync.pause()),
    pause: sync.pause,
    feedback,
    configure,
    reset() {
      settings({ landing: 'last', defaultDomain: '' })
      configure()
    },
  }
}
