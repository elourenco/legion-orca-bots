import { mountSetup } from './onboarding.mjs'
import { mountWelcome } from './welcome.mjs'
import { $, esc, errorMessage, request, icon, patchView, showNotice } from './ui.mjs'
import { mountTeam } from './domain-editor.mjs'
import { mountSettings } from './settings.mjs'
import { mountDeliveries } from './deliveries.mjs'
import { panelSync } from './panel-sync.mjs'
import { teamCard } from './team-cards.mjs'
import { idleView } from './idle.mjs'
import { mountGraph } from './graph.mjs'
import { localeTag, t } from './i18n.mjs'

const key = 'navigation-v1'
const modes = ['last', 'decisions', 'list']

export function shell({ view, preferences }) {
  let overview = { domains: [], hostLimit: 3 },
    options = { landing: 'last' },
    domain = null
  let picker,
    team,
    flow,
    recheck,
    seq = 0,
    seen = 0,
    sequence = 0,
    bots = [],
    skipped = [],
    welcoming = false,
    saved = Promise.resolve()
  let readingOverview,
    selection,
    intent,
    initialized = false
  let graph
  const state = $('platformFeedback')
  const fresh = document.createElement('p')
  fresh.className = 'hint'
  fresh.dataset.flowSynced = ''
  fresh.hidden = true
  $('deliveries').after(fresh)
  // Falta 1 passo: equipe sem orquestrador ou com a ativação pendente.
  const pending = document.createElement('section')
  pending.className = 'lg-box sv-notice'
  pending.dataset.setupNotice = ''
  pending.hidden = true
  $('deliveries').before(pending)
  const activation = new Map()
  // Aviso de instruções novas fechado pela pessoa: fica fora até a equipe mudar ou o painel reabrir.
  const dismissed = new Map()
  // Primeiro uso: sem equipe, o cabeçalho mostra só a marca (abas e ações voltam após o setup).
  const firstRun = on => document.body.classList.toggle('lg-first-run', on)
  const error = e => feedback(errorMessage(e), true)
  function feedback(message = '', warning = false) {
    state.classList.toggle('warning', warning)
    showNotice(state, message)
  }
  const auto = () => initialized && preferences().auto && !document.hidden && !$('flow').hidden
  // A lista local e o radar do Orca podem falhar separadamente. Um sucesso
  // no SQLite não apaga uma falha de leitura das conversas (ou vice-versa).
  let lastList = null, listFailed = false, chatHealth = null, retrying = null
  function paintSync() {
    if (welcoming || picker) return
    const lost = listFailed || chatHealth?.ok === false
    const confirmed = chatHealth?.ok && !listFailed
    const stamp = chatHealth?.ok === false ? chatHealth.at : listFailed ? lastList : chatHealth?.at ?? lastList
    const time = stamp && new Intl.DateTimeFormat(localeTag(), { timeStyle: 'medium' }).format(stamp)
    const last = time ? t('Última sincronização às {time}', { time }) : ''
    const label = retrying ? t('Sincronizando…') : lost ? [t('Sincronização interrompida'), last].filter(Boolean).join(' · ')
      : !preferences().auto ? [t('Atualização manual'), time].filter(Boolean).join(' · ')
      : confirmed ? t('Orca sincronizado') + ' · ' + time : last
    const mark = retrying ? 'refresh' : lost ? 'offline' : confirmed && preferences().auto ? 'synced' : 'clock'
    const button = lost && !retrying ? `<button class="link" type="button">${icon('refresh')}${esc(t('Reconectar'))}</button>` : ''
    fresh.hidden = !label
    fresh.dataset.flowSynced = mark
    $('deliveries').toggleAttribute('data-flow-stale', lost)
    if (fresh.dataset.label !== label) {
      fresh.dataset.label = label
      patchView(fresh, `<span>${icon(mark)}${esc(label)}</span>${button}`)
    }
  }
  function synced(health) {
    lastList = Date.now()
    listFailed = false
    if (health !== undefined) chatHealth = health
    paintSync()
  }
  function disconnected() {
    listFailed = true
    paintSync()
  }
  async function reconnect() {
    if (retrying) return
    const target = flow
    const token = retrying = {}
    paintSync()
    try {
      if (target) {
        if (domain.botId) await target.reconnect()
        if (flow === target) await target.refresh()
      } else await refresh()
    } catch {
      if (retrying === token) disconnected()
    } finally {
      if (retrying === token) {
        retrying = null
        paintSync()
      }
    }
  }
  fresh.onclick = event => { if (event.target.closest('button')) void reconnect() }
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
    saved = write.catch(() => feedback(t('Preferências válidas até fechar o painel.'), true))
    return write
  }
  function teamPane(pane) {
    view('team')
    team?.edit(pane)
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
  const visibleDomains = () => intent === 'decisions' ? overview.domains.filter(d => d.counts?.decisions) : overview.domains
  // Setup v2: Orquestrador → Projetos → Equipe → Resumo. Opens a saved team that
  // still needs its orchestrator when one is given.
  function projects(resume = null, ready = null) {
    if (!ready) view('flow')
    if (picker) return
    ++seq
    selection?.abort()
    flow?.destroy()
    flow = null
    fresh.hidden = true
    pending.hidden = true
    const host = $('deliveries')
    host.replaceChildren()
    const leave = () => {
      if (picker !== instance) return false
      picker.destroy()
      picker = null
      if (overview.domains.length) firstRun(false)
      return true
    }
    const instance = mountSetup(host, {
      domain: resume && resume.id ? resume : null,
      ready,
      domains: () => overview.domains,
      focusedBot: overview.bot?.id ?? '',
      onSaved: record,
      onVerified: (id, revision) => {
        verified.set(id, revision)
        activation.set(id, { revision, state: 'ok' })
      },
      onReady: (id, state) => {
        const row = overview.domains.find(d => d.id === id)
        if (row) row.start = state
      },
      onAdvanced: id => {
        if (!leave()) return
        if (id) {
          void select(id).then(() => teamPane('profiles')).catch(error)
          return
        }
        list()
        teamPane()
        team.showCreate()
      },
      onActivation: next => {
        if (!leave()) return
        if (next) void select(next.id).then(() => teamPane('activation')).catch(error)
        else list()
      },
      onBack: saved => {
        if (!leave()) return
        if (ready) started(resume.id)
        if (saved) return void changed(saved, true)
        if (resume?.id) return void select(resume.id).catch(error)
        // Sem equipe, voltar leva às boas-vindas; com equipes, à lista.
        if (!overview.domains.length) welcoming = true
        list()
      },
      onFinish: next => {
        if (!leave()) return
        started(next.id)
        void request('setupStarted', { domainId: next.id }).catch(() => {})
        changed(next, true)
      },
    })
    picker = instance
  }
  // Depois de Começar, a equipe abre no Fluxo.
  function started(id) {
    const row = overview.domains.find(d => d.id === id)
    if (row) row.start = null
  }
  // Equipe pronta que ainda espera por Começar: a do bot em foco ou, sem bot em foco, a primeira.
  const awaiting = () => domain ? overview.domains.find(d => d.id === domain.id && d.start)
    : overview.bot ? null : overview.domains.find(d => d.start)
  // Boas-vindas: marcada como vista ao aparecer, fica na tela até o clique.
  function welcome(host) {
    if (!welcoming) {
      welcoming = true
      overview.welcome = false
      void request('welcomeSeen', {}).catch(() => {})
    }
    fresh.hidden = true
    mountWelcome(host, {
      onStart: () => {
        welcoming = false
        projects()
      },
    })
  }
  // Keeps the overview and the team tab current while the setup stays open.
  function record(next) {
    const row = { id: next.id, name: next.name, revision: next.revision, botId: next.botId, workspace: next.workspace }
    const previous = overview.domains.find(d => d.id === next.id)
    if (previous) Object.assign(previous, row)
    else overview.domains.push(row)
    team?.update({ domains: overview.domains })
  }
  function setupNotice() {
    const d = domain
    const state = d?.botId ? activation.get(d.id) : null
    const outdated = state?.state === 'outdated'
    const show = Boolean(flow && d && (!d.botId || (state?.revision === d.revision && ['pending', 'outdated'].includes(state.state)))) &&
      !(outdated && dismissed.get(d.id) === d.revision)
    // O Fluxo usa o estado para não mostrar o primeiro uso antes da conferência terminar.
    $('flow').dataset.activation = !d ? '' : !d.botId ? 'missing' : state?.revision === d.revision ? state.state : 'checking'
    pending.hidden = !show
    if (!show) return
    // Só o aviso de instruções novas pode ser fechado: sem orquestrador ativo, a equipe não trabalha.
    patchView(pending, `${outdated ? `<button type="button" class="lg-close" data-close aria-label="${esc(t('Fechar aviso'))}" title="${esc(t('Fechar aviso'))}">${icon('cross')}</button>` : ''}
      <h2>${outdated ? t('Há instruções novas para o orquestrador') : t('Falta 1 passo para usar a equipe')}</h2>
      <p class="hint">${outdated ? esc(t('{name} continua ativo com as instruções anteriores. Atualize quando nenhuma entrega estiver em andamento.', { name: d.botName || '' })) : d.botId ? esc(t('Ative o orquestrador {name} para ele coordenar os pedidos desta equipe. Leva menos de um minuto.', { name: d.botName || '' }))
        : t('Escolha o bot do Orca que vai coordenar os pedidos. Leva menos de um minuto.')}</p>
      <button type="button" class="lg-accent" data-setup-resume>${outdated ? t('Atualizar o orquestrador') : d.botId ? t('Ativar o orquestrador') : t('Escolher o orquestrador')}</button>`)
    pending.querySelector('[data-setup-resume]').onclick = () => projects(domain)
    const close = pending.querySelector('[data-close]')
    if (close) close.onclick = () => { dismissed.set(d.id, d.revision); setupNotice() }
  }
  // One read-only preview per team revision. Errors keep the notice hidden.
  function checkActivation(d) {
    if (!d?.botId) return setupNotice()
    if (verified.get(d.id) === d.revision) activation.set(d.id, { revision: d.revision, state: 'ok' })
    if (activation.get(d.id)?.revision === d.revision) return setupNotice()
    const check = { revision: d.revision, state: 'checking' }
    activation.set(d.id, check)
    setupNotice()
    verifyActivation(d, check)
  }
  // Enquanto o aviso está na tela, confere de novo sozinho: a ativação pode terminar fora deste painel.
  function recheckActivation(d, check) {
    clearTimeout(recheck)
    recheck = setTimeout(() => {
      if (activation.get(d.id) !== check || domain?.id !== d.id) return
      if (document.hidden || !flow) return recheckActivation(d, check)
      verifyActivation(d, check)
    }, 15000)
  }
  // Atualizar o plugin ou o perfil troca só textos que o Legion já tinha instalado: o bot segue ativo com os anteriores.
  // Uma versão nova também pode trazer um arquivo a mais. Sem os metadados da equipe, a ativação nunca aconteceu.
  const outdatedOnly = preview => !preview?.pending && !preview?.requiresRebind && !preview?.coordinatorChanged &&
    ['same', 'update'].includes(preview?.changes?.find(row => row.path === 'legion-domain.json')?.status) &&
    preview.changes.every(row => ['same', 'update', 'create'].includes(row.status))
  function verifyActivation(d, check) {
    void request('bootstrapPreview', { domainId: d.id, revision: d.revision }).then(preview => {
      if (activation.get(d.id) !== check) return
      check.state = preview?.verified ? 'ok' : outdatedOnly(preview) ? 'outdated' : 'pending'
      if (preview?.verified) verified.set(d.id, d.revision)
    }, () => { if (check.state === 'checking') check.state = 'unknown' }).finally(() => {
      if (activation.get(d.id) === check && ['pending', 'outdated'].includes(check.state)) recheckActivation(d, check)
      if (domain?.id === d.id) setupNotice()
    })
  }
  function list(nextIntent = intent) {
    intent = nextIntent
    const ready = intent ? null : awaiting()
    if (ready && picker?.concluded() === ready.id) return
    picker?.destroy()
    picker = null
    flow?.destroy()
    flow = null
    const host = $('deliveries')
    lastList = chatHealth = retrying = null
    listFailed = false
    fresh.hidden = true
    host.removeAttribute('data-flow-stale')
    const domains = overview.domains
    firstRun(!domains.length)
    // Sem voltar: o Fluxo troca de equipe quando outro bot é selecionado na lateral do Orca.
    host.dataset.domain = domain?.id || ''
    pending.hidden = true
    if (ready) {
      // A primeira equipe ainda não começou: o cabeçalho continua só com a marca.
      firstRun(domains.length === 1)
      projects(ready, ready.start)
      return
    }
    if (domain) {
      // O fluxo entra deslizando a partir da lista.
      host.classList.remove('lg-slide-in')
      void host.offsetWidth
      host.classList.add('lg-slide-in')
      flow = mountDeliveries(host, {
        domain,
        landing: options.landing,
        feedback,
        automatic: auto,
        initialView: intent,
        onSync: synced,
        onChatHealth(health) { chatHealth = health; paintSync() },
        onSyncFailure: disconnected,
        onInvalidated: () => sync.update(),
      })
      checkActivation(domain)
      return
    }
    if (!domains.length) {
      if (welcoming || overview.welcome) {
        welcome(host)
        return
      }
      projects()
      return
    }
    host.classList.remove('lg-slide-in')
    // Sem equipe em foco, o Fluxo espera um bot: a tela animada leva às equipes.
    if (intent !== 'decisions') {
      patchView(host, idleView({ bot: overview.bot ?? null, domains }))
      bindList(host)
      return
    }
    const filtered = visibleDomains()
    patchView(host, `<header class="lg-teams-head"><h1>${intent === 'decisions' ? t('Decisões pendentes') : t('Equipes')}</h1>
      <p class="hint">${filtered.length ? t('Toque em uma equipe para ver o fluxo das entregas.') : t('Nenhuma decisão esperando você.')}</p></header>
      <div class="lg-teams">${filtered.map((d, i) => teamCard(d, i)).join('')}
      <button data-projects class="lg-team-new" style="--i:${filtered.length}">${icon('plus')}${t('Configurar outra equipe')}</button></div>`)
    bindList(host)
  }
  function bindList(host) {
    for (const button of host.querySelectorAll('[data-projects]')) button.onclick = () => projects()
    for (const button of host.querySelectorAll('[data-domain]')) {
      button.onclick = () => select(button.dataset.domain, intent).catch(error)
    }
    for (const button of host.querySelectorAll('[data-manage]')) {
      button.onclick = () => select(button.dataset.manage, intent).then(() => teamPane()).catch(error)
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
  // O Fluxo acompanha o chat de bot em foco no Orca. Fora da aba Fluxo, ou com
  // o setup aberto, a troca espera a próxima vez que o Fluxo aparecer.
  let focusPending = null
  function follow(frame) {
    if (!frame || typeof frame !== 'object') return
    const bot = frame.bot && typeof frame.bot.id === 'string' ? { id: frame.bot.id, name: String(frame.bot.name || t('Este bot')) } : null
    const id = typeof frame.domainId === 'string' ? frame.domainId : ''
    overview.bot = bot
    overview.active = id || null
    if ((picker && !picker.concluded()) || $('flow').hidden || !initialized) {
      focusPending = frame
      return
    }
    focusPending = null
    if ((domain?.id ?? '') === id) {
      if (!domain) list()
      return
    }
    // O evento é mais novo que a releitura do overview: o bot dele vale para a tela de espera.
    void select(id).then(() => {
      if (domain || (picker && !picker.concluded())) return
      overview.bot = bot
      list()
    }).catch(error)
  }
  const followPending = () => focusPending && follow(focusPending)
  function showTeam() {
    if (!team)
      team = mountTeam($('team'), {
        domain,
        bots,
        skipped,
        domains: overview.domains,
        getHostLimit: () => overview.hostLimit,
        // Só uma prévia concluída muda o aviso do Fluxo. Falhas e conferências em curso o mantêm.
        onVerified: (id, revision, checked = false) => {
          verified.set(id, revision)
          if (checked && domain?.id === id) {
            activation.set(id, { revision: domain.revision, state: revision === domain.revision ? 'ok' : 'pending' })
            setupNotice()
          }
          configure()
        },
        onProjects: () => projects(),
        onChange: changed,
        onDeleted: removed,
        onSelect: id => select(id, null, true),
      })
  }
  // Aba Graph: o índice do código da equipe em foco. Um ponto na aba avisa da novidade até a primeira visita.
  const graphDot = () => $('graphTab').toggleAttribute('data-new', overview.graphNew === true)
  function showGraph() {
    graph ??= mountGraph($('graph'), {
      domains: () => overview.domains, focused: () => domain?.id ?? overview.active ?? '',
      onSeen: () => { overview.graphNew = false; graphDot() },
    })
    void ready.then(() => { if (!$('graph').hidden) graph.show() })
  }
  // Equipe excluída no editor: sai do overview, das preferências e do foco.
  function removed(team_) {
    overview = { ...overview, domains: overview.domains.filter(d => d.id !== team_.id) }
    verified.delete(team_.id)
    activation.delete(team_.id)
    if (domain?.id === team_.id) domain = null
    if (options.defaultDomain === team_.id) void settings({ defaultDomain: null }).catch(() => {})
    team?.update({ domains: overview.domains })
    if (!overview.domains.length) {
      view('flow')
      list()
      return
    }
    void refresh().catch(error)
  }
  function setBots(next, ignored = []) {
    const changed = JSON.stringify([bots, skipped]) !== JSON.stringify([next, ignored])
    bots = next
    skipped = ignored
    if (changed) team?.update({ bots, skipped })
  }
  async function refresh() {
    const token = seq
    const data = await readOverview()
    if (token !== seq) return
    if (!$('graph').hidden) {
      overview = data
      graph?.update()
    } else if (!$('team').hidden) {
      overview = data
      if (domain) await select(domain.id)
      else team?.update({ bots, domains: overview.domains })
    } else if (flow) {
      overview = data
      // A ativação offline atualiza os arquivos do bot sem mudar a revisão da equipe.
      // Confira de novo no clique manual, sem executar o instalador a cada sincronização.
      if (domain?.botId && activation.get(domain.id)?.state !== 'checking') {
        verified.delete(domain.id)
        activation.delete(domain.id)
        checkActivation(domain)
      }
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
    graphDot()
    if (persisted && modes.includes(persisted.landing)) options = persisted
    if (data.navigation) await navigate(data.navigation)
    else {
      // A equipe do bot em foco vem primeiro; sem foco, só o domínio padrão escolhido.
      const id = [data.active, options.landing === 'list' ? null : options.defaultDomain]
        .find(key => data.domains.some(d => d.id === key))
      await select(id, undefined, false, data)
    }
  }
  function updateOverview(data) {
    const old = JSON.stringify(overview.domains)
    const ready = picker?.concluded()
    const waited = ready && overview.domains.find(d => d.id === ready)?.start
    overview = data
    if (ready) {
      // Começar em outro painel, ou uma entrega aberta pelo chat, também encerra esta conclusão.
      if (!waited || data.domains.find(d => d.id === ready)?.start) return
      picker.destroy()
      picker = null
      void select(data.active, undefined, false, data).catch(error)
      return
    }
    if (picker) {
      // O primeiro setup terminou em outro painel: este, aberto sozinho, não tem mais o que pedir.
      if (old !== '[]' || !data.domains.length || picker.busy()) return
      picker.destroy()
      picker = null
      void select(data.active, undefined, false, data).catch(error)
      return
    }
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
      if (!signal.aborted && token === seq && (!domain || picker)) updateOverview(data)
    },
    failed(e) {
      if (flow) disconnected()
      else error(e)
    },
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
    orca.plugin.on('focus', follow)
    orca.plugin.on('graph', () => graph?.update())
    // Radar: um pedido escrito em qualquer conversa do orquestrador.
    orca.plugin.on('radar', frame => { if (frame?.domainId === domain?.id) flow?.radar(frame.entries, frame.health) })
  }
  const ready = init().catch(e => {
    error(e)
    $('deliveries').innerHTML =
      '<p class="hint">' + esc(t('O banco de entregas está indisponível. Confira o acesso ao armazenamento local.')) + '</p>'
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
  return {
    ready,
    navigate,
    showTeam,
    showGraph,
    hideGraph: () => graph?.hide(),
    // A aba Equipe abre pela lista de equipes; um cartão leva à configuração.
    listTeams: () => team?.showList(),
    followFocus: followPending,
    setBots,
    refresh,
    observe() {
      if (lastList) paintSync()
      if (auto()) sync.resume()
      else sync.pause()
    },
    pause: sync.pause,
    feedback,
    configure,
    reset() {
      settings({ landing: 'last', defaultDomain: '' })
      configure()
    },
  }
}
