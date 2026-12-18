import { $, esc, errorMessage, request, icon } from './ui.mjs'
import { mountTeam } from './domain-editor.mjs'
import { mountSettings } from './settings.mjs'
import { mountDeliveries } from './deliveries.mjs'

const key = 'navigation-v1'
const modes = ['last', 'decisions', 'list']

export function shell({ view, preferences, legacy }) {
  let overview = { domains: [], hostLimit: 3 },
    options = { landing: 'last' },
    domain = null
  let team,
    flow,
    seq = 0,
    seen = 0,
    bots = [],
    saved = Promise.resolve()
  const state = $('platformFeedback')
  const error = e => feedback(errorMessage(e), true)
  function feedback(message = '', warning = false) {
    state.textContent = message
    state.classList.toggle('warning', warning)
    state.hidden = !message
  }
  const auto = () => preferences().auto && !document.hidden && !$('flow').hidden
  function settings(values) {
    options = { ...options, ...values }
    const snapshot = { ...options }
    saved = saved
      .then(() => orca.storage.set(key, snapshot))
      .catch(() => feedback('Preferências válidas até fechar o painel.', true))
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
      options,
      onPreferences: settings,
      onChange: changed,
      onProfiles: () => teamPane('profiles'),
      onImport: () => teamPane('migration'),
    })
  }
  function list(intent) {
    flow?.destroy()
    flow = null
    const host = $('deliveries')
    const selector = $('domainPicker')
    const domains = overview.domains
    selector.hidden = !domains.length
    selector.innerHTML =
      '<option value="">Todos os domínios</option>' +
      domains.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')
    selector.value = domain?.id || ''
    if (domain) {
      flow = mountDeliveries(host, {
        domain,
        landing: options.landing,
        feedback,
        automatic: auto,
        initialView: intent,
      })
      return
    }
    if (!domains.length) {
      host.innerHTML = `<section class="lg-welcome">
        <svg viewBox="0 0 64 64" aria-hidden="true" class="lg-logo"><use href="#legion-mark"/></svg>
        <h1>Organize sua primeira entrega</h1>
        <p>Escolha os repositórios, configure o Legion e simule como os especialistas vão trabalhar.</p>
        <button class="lg-accent" data-setup>Criar domínio ${icon('arrow')}</button></section>`
      host.querySelector('[data-setup]').onclick = () => {
        teamPane()
        $('team').querySelector('[data-de-action=create]')?.click()
      }
      return
    }
    const filtered = intent === 'decisions' ? domains.filter(d => d.counts?.decisions) : domains
    host.innerHTML = `<h1>${intent === 'decisions' ? 'Decisões pendentes' : 'Domínios'}</h1>
      <p class="hint">${filtered.length ? 'Escolha um domínio para acompanhar as entregas.' : 'Nenhuma decisão pendente.'}</p>
      ${filtered
        .map(
          d => `<button class="lg-delivery" data-domain="${esc(d.id)}">
        <span class="lg-heading"><b>${esc(d.name)}</b>${icon('next')}</span>
        <small>${d.botId ? `${d.counts?.running || 0} em execução · ${d.counts?.decisions || 0} decisões` : 'Vínculo pendente'}</small></button>`
        )
        .join('')}
      <button data-open-team class="link">Gerenciar equipe ${icon('arrow')}</button>`
    host.querySelector('[data-open-team]').onclick = () => teamPane()
    for (const button of host.querySelectorAll('[data-domain]')) {
      button.onclick = () => select(button.dataset.domain, intent).catch(error)
    }
  }
  function changed(next, fromSettings = false, intent) {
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
      settings({ last: domain.id })
    }
    if (fromSettings) team?.update({ domain, bots, domains: overview.domains })
    list(intent)
    configure()
    if (fromSettings) feedback('Domínio atualizado.')
  }

  async function select(id, intent, fromTeam = false) {
    const token = ++seq
    const next = id ? await request('domain', { domainId: id }) : null
    if (token !== seq) return
    changed(next, false, intent)
    if (!fromTeam) team?.update({ domain, bots, domains: overview.domains })
    return next
  }
  $('domainPicker').onchange = event => select(event.target.value).catch(error)
  function showTeam() {
    if (!team)
      team = mountTeam($('team'), {
        domain,
        bots,
        domains: overview.domains,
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
    overview = await request('overview')
    if (!$('team').hidden) {
      if (domain) await select(domain.id)
      else team?.update({ bots, domains: overview.domains })
    } else if (flow) await flow.refresh()
    else list()
  }
  async function navigate(target) {
    if (!target || seen >= target.at) return
    seen = target.at
    overview = await request('overview')
    if (target.at !== seen) return
    const id = overview.domains.some(d => d.id === target.domainId) ? target.domainId : null
    view('flow')
    if (!id && target.view === 'new' && !overview.domains.length) {
      teamPane()
      return
    }
    if (id && domain?.id === id && flow) await flow.navigate(target.view)
    else await select(id, target.view)
  }
  async function init() {
    const token = ++seq
    const [data, persisted] = await Promise.all([request('overview'), orca.storage.get(key).catch(() => null)])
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
      await select(id)
    }
  }
  let refreshing = false
  const update = () => {
    if (!auto() || refreshing) return
    refreshing = true
    const task = flow
      ? flow.refresh(true)
      : request('overview').then(data => {
          if (!domain && JSON.stringify(overview.domains) !== JSON.stringify(data.domains)) {
            overview = data
            list()
          }
        })
    void task.catch(error).finally(() => {
      refreshing = false
    })
  }
  if (orca.plugin.on) {
    orca.plugin.on('navigate', target => void navigate(target).catch(error))
    orca.plugin.on('changed', update)
  }
  const ready = init().catch(e => {
    error(e)
    $('deliveries').innerHTML =
      '<p class="hint">O banco de entregas está indisponível. Confira o acesso ao armazenamento local.</p>'
    configure()
  })
  $('expanded').onclick = () => {
    const expanded = document.body.classList.toggle('expanded')
    $('expanded').setAttribute('aria-pressed', String(expanded))
    $('wideHelp').hidden = !expanded
  }
  $('legacy').ontoggle = () => legacy($('legacy').open)
  return {
    ready,
    showTeam,
    setBots,
    refresh,
    update,
    feedback,
    configure,
    reset() {
      settings({ landing: 'last', defaultDomain: '' })
      configure()
    },
  }
}
