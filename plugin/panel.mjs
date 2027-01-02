import { $, errorMessage, request, refreshFeedback, showNotice } from './ui.mjs'
import { shell } from './shell.mjs'
import { preferences } from './preferences.mjs'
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
let prefs = preferences()
let pending
let reader
let saved = Promise.resolve()
const key = 'view-v1'
const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value))

function notice(message = '') {
  showNotice($('notice'), message)
}

function showPreferences() {
  $('autoRefresh').checked = prefs.auto
  $('interval').value = String(prefs.interval)
  $('interval').disabled = !prefs.auto
}

async function restore() {
  try {
    prefs = preferences(await orca.storage.get(key))
  } catch {
    $('saveFeedback').textContent = t('Não foi possível ler as preferências.')
  }
  showPreferences()
  $('preferences').disabled = $('defaults').disabled = false
}

function changePreferences(next) {
  prefs = next
  showPreferences()
  const value = { ...prefs }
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
  desk.observe()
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
  pending?.controller.abort()
  refreshFeedback('clear')
  pending = null
  $('refresh').removeAttribute('aria-busy')
}

// Lê os bots deste computador. As entregas têm a própria leitura, em shell.mjs.
async function sync({ manual = false } = {}) {
  if (document.hidden) return
  if (pending) {
    if (manual && !pending.manual) {
      pending.manual = true
      refreshFeedback('loading')
    }
    return
  }
  readiness('loading')
  const operation = { controller: new AbortController(), manual }
  const { signal } = operation.controller
  pending = operation
  $('refresh').setAttribute('aria-busy', 'true')
  if (manual) refreshFeedback('loading')
  notice()
  let failed = false
  try {
    const [data] = await Promise.all([request('profiles', {}, signal), restored])
    if (signal.aborted) return
    const { bots } = data
    profiles = JSON.stringify(profiles?.bots) === JSON.stringify(bots) ? { ...data, bots: profiles.bots } : data
    $('teamTab').disabled = false
    $('inventoryWarning').hidden = !data.partial
    desk.setBots(profiles.bots, profiles.skipped)
    failed = Boolean(data.partial)
  } catch (error) {
    if (signal.aborted) return
    failed = true
    notice(t('Os dados podem estar desatualizados.') + ' ' + errorMessage(error) + ' ' + t('Tente novamente pelo botão Atualizar.'))
  } finally {
    if (!signal.aborted) {
      if (!$('flow').hidden) readiness(failed ? 'error' : 'ready')
      if (failed) refreshFeedback('clear')
      else if (operation.manual) refreshFeedback('success')
      pending = null
      $('refresh').removeAttribute('aria-busy')
    }
  }
}

function view(tab) {
  if (!$(tab).hidden) return
  // Opening the team before the first roster arrives must not cancel that read.
  if (tab !== 'team') cancel()
  notice()
  for (const id of ['flow', 'team', 'graph', 'settings']) {
    $(id).hidden = id !== tab
    pressed(id + 'Tab', id === tab)
  }
  if (tab === 'team') {
    desk.showTeam()
    if (!profiles) void sync()
  }
  if (tab === 'graph') desk.showGraph()
  else desk.hideGraph()
  if (tab === 'settings') void $('domainSettingsRoot').refreshCapacity?.().catch(() => notice(t('Consumo sem atualização.')))
  if (tab === 'flow') {
    desk.followFocus()
    desk.observe()
    if (!profiles) void sync()
  } else desk.pause()
  window.scrollTo(0, 0)
}

$('teamTab').onclick = () => { view('team'); desk.listTeams() }
$('flowTab').onclick = () => view('flow')
$('graphTab').onclick = () => view('graph')
$('settingsTab').onclick = () => view('settings')
$('autoRefresh').onchange = event => changePreferences({ ...prefs, auto: event.target.checked })
$('interval').onchange = event => changePreferences({ ...prefs, interval: Number(event.target.value) })
$('defaults').onclick = () => {
  changePreferences(preferences())
  desk.reset()
}
$('refresh').onclick = () => {
  void desk.refresh().catch(error=>desk.feedback(errorMessage(error),true))
  void sync({ manual: true })
}
const restored = restore()
const desk = shell({ view, preferences: () => reader?.visible ? { ...prefs, auto: false } : prefs })
reader = mountReader({
  onDecision({domainId,jobId,decisionId,act}) {
    void desk.ready.then(() => desk.navigate({at:Date.now(),domainId,view:{jobId,decisionId,...(act ? {act} : {})}}))
      .catch(error => desk.feedback(errorMessage(error),true))
  },
  onOpen() { cancel(); desk.pause() },
  onClose() {
    view('flow')
    desk.observe()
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
    desk.hideGraph()
  }
  else if (!$('graph').hidden) desk.showGraph()
  else if ($('settings').hidden) {
    desk.observe()
    if (!profiles) void sync()
  }
})
window.addEventListener('pagehide', () => {
  cancel()
  desk.pause()
})
window.addEventListener('pageshow', () => desk.observe())
void sync()
