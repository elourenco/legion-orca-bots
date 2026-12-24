import { $, esc, initials, time, errorMessage, request, refreshFeedback } from './ui.mjs'
import { intro, renderBoard, milestones } from './flow.mjs'
import { shell } from './shell.mjs'
import { preferences, refreshDelay, initialActivity } from './preferences.mjs'
import { mountReader } from './reader.mjs'
import { documentsTarget, mountReviewTab, reviewTarget } from './review-tab.mjs'
import { locale, setLocale, t, translateDocument } from './i18n.mjs'

// O idioma do Orca vale antes da primeira renderização: catálogo e textos fixos do HTML.
await setLocale(globalThis.orca?.locale)
translateDocument()
// O worker escreve mensagens e cartões do chat no mesmo idioma.
void request('locale', { tag: locale() }).catch(() => {})

// A aba central pode trazer uma entrega: ela mostra só a revisão, e o painel abaixo não começa.
const [review, documentsTab] = await Promise.all([reviewTarget(globalThis.orca?.document), documentsTarget(globalThis.orca?.document)])
if (review) {
  await mountReviewTab(review)
  await new Promise(() => {})
}

if (documentsTab) {
  document.body.classList.add('sp-tab')
  const tab = mountReader({ tab: true })
  tab.manual(documentsTab)
  // Outro critério pedido no painel reaproveita a aba aberta.
  let last = documentsTab.at
  const again = async () => {
    if (document.hidden) return
    const next = await documentsTarget(globalThis.orca?.document)
    if (next && next.at !== last) { last = next.at; tab.manual(next) }
  }
  window.addEventListener('focus', () => void again())
  document.addEventListener('visibilitychange', () => void again())
  await new Promise(() => {})
}

let profiles
let bot = ''
let unverifiedBot = ''
let prefs = preferences()
let closed = false
let timer
let pending
let retry = 0
let state
let saved = Promise.resolve()
const key = 'view-v1'
const active = () => !reader?.visible && !$('flow').hidden && !document.hidden && $('legacy').open && Boolean(profiles && bot)
let reader
const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value))

function notice(message = '') {
  $('notice').hidden = !message
  $('notice').textContent = message
}

function showPreferences() {
  $('autoRefresh').checked = prefs.auto
  $('interval').value = String(prefs.interval)
  $('interval').disabled = !prefs.auto
  $('activity').value = prefs.activity
}

async function restore() {
  try {
    const stored = await orca.storage.get(key)
    if (typeof stored?.bot === 'string') unverifiedBot = stored.bot
    prefs = preferences(stored)
  } catch {
    $('saveFeedback').textContent = t('Não foi possível ler as preferências.')
  }
  showPreferences()
  $('preferences').disabled = $('activity').disabled = $('defaults').disabled = false
}

function remember() {
  const value = { bot: bot || unverifiedBot, ...prefs }
  const feedback = $('saveFeedback')
  feedback.textContent = t('Salvando…')
  const current = saved.then(async () => {
    try {
      await orca.storage.set(key, value)
      if (saved === current) feedback.textContent = t('Salvo neste dispositivo')
    } catch {
      if (saved !== current) return
      feedback.textContent = t('Não foi possível salvar. As alterações valem até fechar o painel.')
      if ($('settings').hidden) notice(feedback.textContent)
    }
  })
  saved = current
}

function changePreferences(next) {
  if (state && next.activity !== prefs.activity) {
    state.expanded = initialActivity(next.activity)
    state.rendered = null
    draw()
  }
  prefs = next
  showPreferences()
  remember()
  desk.observe()
  schedule()
}

function schedule() {
  clearTimeout(timer)
  const delay = refreshDelay(prefs, { closed, paged: state?.paged, retry })
  const live = delay !== null
  pressed('live', live)
  $('live').classList.toggle('delayed', retry > 0)
  $('live').querySelector('span').textContent = !live ? t('Manual') : retry ? t('Sem sinal') : t('Auto')
  $('live').title = closed ? t('Histórico com atualização manual') : state?.paged ?
    t('Voltar à primeira página para retomar a atualização') : live ?
    t('Pausar consultas automáticas a cada {n} segundos', { n: prefs.interval }) : t('Ativar consultas a cada {n} segundos', { n: prefs.interval })
  $('live').disabled = closed
  if (reader?.visible || document.hidden || $('flow').hidden || !$('legacy').open || pending) return
  if (live) timer = setTimeout(() => void sync({ catalog: true }), delay)
}

function readiness(state) {
  const panel = $('flow')
  panel.dataset.state = state
  panel.setAttribute('aria-busy', String(state === 'loading'))
  panel.setAttribute('aria-label', {
    loading: t('Carregando o fluxo'), ready: t('Fluxo do Legion carregado'), error: t('Falha ao carregar o fluxo'),
  }[state])
}

function cancel() {
  clearTimeout(timer)
  pending?.controller.abort()
  refreshFeedback('clear')
  pending = null
  $('refresh').removeAttribute('aria-busy')
}

function draw() {
  const focused = document.activeElement?.id
  const html = renderBoard(state)
  if (html !== state.rendered) {
    state.rendered = html
    $('items').innerHTML = html
    if (focused && $(focused)) $(focused).focus({ preventScroll: true })
  }
  $('count').textContent = closed ? '' : state.items.length + (state.next ? '+' : '')
  $('fresh').textContent = state.paged ? t('Página lida às {time}', { time: time(state.readAt) })
    : t('Atualizado às {time}', { time: time(state.readAt) })
}

function itemRequest(item) {
  return { bot, uid: item.uid, number: item.number, lastEventId: item.lastEventId }
}

function reconcile(data) {
  const { bots } = data
  const changed = JSON.stringify(profiles?.bots) !== JSON.stringify(bots)
  profiles = changed ? data : { ...data, bots: profiles.bots }
  $('teamTab').disabled = false
  $('version').textContent = 'v' + data.version
  if (changed) {
    const expanded = $('intro').querySelector('.others')?.open
    $('intro').innerHTML = intro(bots)
    const others = $('intro').querySelector('.others')
    if (expanded !== undefined && others) others.open = expanded
    $('bot').innerHTML = `<option value="">${esc(t('Escolher outro bot…'))}</option>` +
      bots.map(b => `<option value="${esc(b.id)}">${esc(b.label || b.name)}</option>`).join('')
  }
  $('inventoryWarning').hidden = !data.partial
  const selected = bot || unverifiedBot
  unverifiedBot = ''
  const current = bots.find(row => row.id === selected)
  if (selected && !current) {
    resetBoard('', false)
    if (data.unverifiedBotIds?.includes(selected)) unverifiedBot = selected
    else remember()
  } else if (current) {
    if (bot !== selected) resetBoard(selected, false)
    else if (changed) {
      $('bot').value = selected
      $('initials').textContent = initials(current.name)
    }
  }
  desk.setBots(profiles.bots, profiles.skipped)
}

async function sync({ more = false, pick, catalog = false, manual = false } = {}) {
  if (document.hidden || (!catalog && !active())) return
  if (manual && pending?.manual) return
  if (catalog && pending?.catalog) {
    if (manual) {
      pending.manual = true
      refreshFeedback('loading')
    }
    return
  }
  cancel()
  readiness('loading')
  const operation = { controller: new AbortController(), catalog, manual }
  const { signal } = operation.controller
  pending = operation
  $('refresh').setAttribute('aria-busy', 'true')
  if (manual) refreshFeedback('loading')
  if (active() && !state) $('items').innerHTML = `<p class="hint" role="status">${esc(t('Buscando itens…'))}</p>`
  notice()
  let failed = false
  let snapshotId
  try {
    if (catalog) {
      const [data] = await Promise.all([
        request('profiles', {}, signal),
        restored,
      ])
      if (signal.aborted) return
      const teamUpdated = await reconcile(data)
      if (signal.aborted) return
      if (teamUpdated === false || data.partial) failed = true
      snapshotId = data.snapshotId
      if (!active()) {
        if (!bot) retry = 0
        return
      }
      if (!operation.manual && state && (!prefs.auto || closed || state.paged)) {
        // The list may be paused while visibilitychange interrupted its history request.
        if (!state.current || state.detail) return
        pick = state.current.uid
      }
      operation.catalog = false
    }
    let page = state
    if (!pick) {
      page = await request('items', { bot, closed, snapshotId, cursor: more ? state.next : null }, signal)
      if (signal.aborted) return
    }
    const items = more ? [...new Map([...state.items, ...page.items].map(item => [item.uid, item])).values()] : page.items
    const current = items.find(i => i.uid === (pick || state?.current?.uid)) ||
      items.find(i => i.status === 'needs_you') || items[0]
    const sameItem = current && current.uid === state?.current?.uid
    const same = sameItem && current.lastEventId === state.current.lastEventId
    state = {
      items, current, next: page.next, closed, paged: more || Boolean(pick && state.paged),
      readAt: pick ? state.readAt : Date.now(),
      detail: same ? state.detail : null, rendered: state?.rendered,
      expanded: sameItem ? $('timeline')?.open ?? state.expanded : initialActivity(prefs.activity),
      selected: same ? state.selected : undefined,
    }
    draw()
    if (current && (!state.detail || operation.manual)) {
      const result = await request('detail', { ...itemRequest(current), snapshotId }, signal)
      if (signal.aborted) return
      state.detail = result
      draw()
    }
    retry = 0
  } catch (error) {
    if (signal.aborted) return
    failed = true
    retry = Math.min(retry + 1, 2)
    if (!profiles) $('intro').replaceChildren()
    if (!state) $('items').replaceChildren()
    else {
      $('fresh').textContent = t('Última leitura às {time}', { time: time(state.readAt) })
      const loading = $('items').querySelector('article [role=status]')
      if (loading) loading.textContent = t('Histórico indisponível.')
      state.rendered = null
    }
    notice(t('Os dados podem estar desatualizados.') + ' ' + errorMessage(error) + ' ' + t('Tente novamente pelo botão Atualizar.'))
  } finally {
    if (!signal.aborted) {
      if (!$('flow').hidden) readiness(failed ? 'error' : 'ready')
      if (failed) refreshFeedback('clear')
      else if (operation.manual) refreshFeedback('success')
      pending = null
      $('refresh').removeAttribute('aria-busy')
      schedule()
    }
  }
}

function resetBoard(id, archived) {
  state = null
  bot = id
  closed = archived
  retry = 0
  notice()
  $('board').hidden = !bot
  $('intro').hidden = Boolean(bot)
  $('bot').value = id
  $('count').textContent = $('fresh').textContent = ''
  $('items').replaceChildren()
  if (bot) $('initials').textContent = initials(profiles.bots.find(row => row.id === id).name)
  pressed('active', !closed)
  pressed('closed', closed)
}

function choose(id, archived = false) {
  unverifiedBot = ''
  cancel()
  resetBoard(id, archived)
  void sync({ catalog: true })
}

function view(tab) {
  if (!$(tab).hidden) return
  // Opening the team before the first roster arrives must not cancel that read.
  if (tab !== 'team' || !pending?.catalog) cancel()
  notice()
  for (const id of ['flow', 'team', 'settings']) {
    $(id).hidden = id !== tab
    pressed(id + 'Tab', id === tab)
  }
  if (tab === 'team') {
    desk.showTeam()
    if (!profiles) void sync({ catalog: true })
  }
  if (tab === 'settings') void $('domainSettingsRoot').refreshCapacity?.().catch(() => notice(t('Consumo sem atualização.')))
  if (tab === 'flow') {
    desk.followFocus()
    desk.observe()
    if (!profiles || (prefs.auto && $('legacy').open)) void sync({ catalog:true })
    else schedule()
  } else desk.pause()
  window.scrollTo(0, 0)
}

$('teamTab').onclick = () => { view('team'); desk.listTeams() }
$('flowTab').onclick = () => view('flow')
$('settingsTab').onclick = () => view('settings')
$('autoRefresh').onchange = event => changePreferences({ ...prefs, auto: event.target.checked })
$('interval').onchange = event => changePreferences({ ...prefs, interval: Number(event.target.value) })
$('activity').onchange = event => changePreferences({ ...prefs, activity: event.target.value })
$('defaults').onclick = () => {
  changePreferences(preferences())
  desk.reset()
}
$('intro').onclick = event => {
  const button = event.target.closest('button')
  if (button?.id === 'setupLink') view('team')
  else if (button?.dataset.bot) {
    choose(button.dataset.bot)
    remember()
  }
}
$('bot').onchange = event => {
  choose(event.target.value)
  remember()
}
$('refresh').onclick = () => {
  void desk.refresh().catch(error=>desk.feedback(errorMessage(error),true))
  void sync({ catalog: true, manual: true })
}
$('live').onclick = () => {
  changePreferences({ ...prefs, auto: state?.paged || !prefs.auto })
  if (prefs.auto) void sync({ catalog: true, manual: Boolean(state?.paged) })
}
$('active').onclick = () => { if (closed) choose(bot) }
$('closed').onclick = () => { if (!closed) choose(bot, true) }
$('items').onchange = event => {
  if (event.target.id !== 'milestone') return
  state.selected = event.target.value
  $('history').innerHTML = milestones(state.detail.history, state.selected)
  $('milestone').focus({ preventScroll: true })
}
$('items').onclick = async event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.item) {
    void sync({ pick: button.dataset.item })
    window.scrollTo(0, 0)
  } else if (button.id === 'seeClosed') choose(bot, true)
  else if (button.id === 'more') void sync({ more: true })
  else if (button.id === 'chat') {
    button.disabled = true
    try {
      await request('openChat', itemRequest(state.current))
    } catch (error) {
      if (button.isConnected) notice(errorMessage(error) + ' ' + t('Confira a conversa antes de repetir.'))
    } finally {
      button.disabled = false
    }
  }
}
const restored = restore()
const desk = shell({view,preferences:()=>reader?.visible ? { ...prefs, auto: false } : prefs,legacy(open) {
  if (open) void sync({catalog:true})
  else { cancel(); schedule() }
}})
reader = mountReader({
  onDecision({domainId,jobId,decisionId}) {
    void desk.ready.then(() => desk.navigate({at:Date.now(),domainId,view:{jobId,decisionId}}))
      .catch(error => desk.feedback(errorMessage(error),true))
  },
  onOpen() { cancel(); desk.pause() },
  onClose() {
    view('flow')
    desk.observe()
    if (!$('legacy').hidden && $('legacy').open) void sync({ catalog: true })
  },
})
$('deliveries').addEventListener('legion:documents', event => reader.manual(event.detail))
void Promise.all([desk.ready, restored]).then(() => {
  $('teamTab').disabled = false
  desk.observe()
})

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancel()
    desk.pause()
  }
  else if ($('settings').hidden) {
    desk.observe()
    if (!profiles || (prefs.auto && !$('flow').hidden && $('legacy').open)) void sync({ catalog: true })
  }
})
window.addEventListener('pagehide', () => {
  cancel()
  desk.pause()
})
window.addEventListener('pageshow', () => desk.observe())
void sync({ catalog: true })
