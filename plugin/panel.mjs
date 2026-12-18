import { $, esc, initials, time, errorMessage, request, refreshFeedback } from './ui.mjs'
import { intro, renderBoard, milestones } from './flow.mjs'
import { createTeam } from './equipe.mjs'

let profiles
let updateTeam
let bot = ''
let unverifiedBot = ''
let auto = true
let closed = false
let timer
let pending
let retry = 0
let state
let saved = Promise.resolve()
const key = 'view-v1'
const active = () => !$('flow').hidden && !document.hidden && Boolean(bot)
const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value))

function notice(message = '') {
  $('notice').hidden = !message
  $('notice').textContent = message
}

function remember() {
  const value = { bot, auto }
  saved = saved.then(() => orca.storage.set(key, value)).catch(() => {
    notice('Não foi possível guardar a preferência. Ela vale até fechar o painel.')
  })
}

function schedule() {
  clearTimeout(timer)
  const live = auto && !closed && !state?.paged
  const paused = !live || retry > 0
  pressed('live', live)
  $('live').classList.toggle('delayed', retry > 0)
  $('live').querySelector('span').textContent = !live ? 'Manual' : paused ? 'Sem sinal' : 'Auto'
  $('live').title = closed ? 'Histórico com atualização manual' : state?.paged ?
    'Voltar à primeira página para retomar a atualização' : live ?
    'Pausar consultas automáticas a cada 30 segundos' : 'Ativar consultas a cada 30 segundos'
  $('live').disabled = closed
  if (document.hidden || $('flow').hidden || pending) return
  if (!bot || live) timer = setTimeout(() => sync({ catalog: true }), Math.min(120000, 30000 * 2 ** retry))
}

function readiness(state) {
  const panel = $('flow')
  panel.dataset.state = state
  panel.setAttribute('aria-busy', String(state === 'loading'))
  panel.setAttribute('aria-label', {
    loading: 'Carregando o fluxo', ready: 'Fluxo do Legion carregado', error: 'Falha ao carregar o fluxo',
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
  $('fresh').textContent = (state.paged ? 'Página lida às ' : 'Atualizado às ') + time(state.readAt)
}

function itemRequest(item) {
  return { bot, uid: item.uid, number: item.number, lastEventId: item.lastEventId }
}

function reconcile(data, stored) {
  const { bots } = data
  const changed = JSON.stringify(profiles?.bots) !== JSON.stringify(bots)
  profiles = changed ? data : { ...data, bots: profiles.bots }
  $('teamTab').disabled = false
  if (stored) auto = stored.auto !== false
  $('version').textContent = 'v' + data.version
  if (changed) {
    const expanded = $('intro').querySelector('.others')?.open
    $('intro').innerHTML = intro(bots)
    const others = $('intro').querySelector('.others')
    if (expanded !== undefined && others) others.open = expanded
    $('bot').innerHTML = '<option value="">Escolher outro bot…</option>' +
      bots.map(b => `<option value="${esc(b.id)}">${esc(b.label || b.name)}</option>`).join('')
  }
  $('inventoryWarning').hidden = !data.partial
  const selected = stored?.bot || bot || unverifiedBot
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
  if (!$('team').hidden) return updateTeam(profiles.bots, bot)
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
  if (active() && !state) $('items').innerHTML = '<p class="hint" role="status">Buscando itens…</p>'
  notice()
  let failed = false
  let snapshotId
  try {
    if (catalog) {
      const [data, stored] = await Promise.all([
        request('profiles', {}, signal),
        profiles ? null : orca.storage.get(key).catch(() => null),
      ])
      if (signal.aborted) return
      const teamUpdated = await reconcile(data, stored)
      if (signal.aborted) return
      if (teamUpdated === false || data.partial) failed = true
      snapshotId = data.snapshotId
      if (!active()) {
        if (!bot) retry = 0
        return
      }
      if (!operation.manual && state && (!auto || closed || state.paged)) {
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
    const same = current && current.uid === state?.current?.uid && current.lastEventId === state.current.lastEventId
    state = {
      items, current, next: page.next, closed, paged: more || Boolean(pick && state.paged),
      readAt: pick ? state.readAt : Date.now(),
      detail: same ? state.detail : null, rendered: state?.rendered,
      expanded: same ? $('timeline')?.open : undefined, selected: same ? state.selected : undefined,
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
      $('fresh').textContent = 'Última leitura às ' + time(state.readAt)
      const loading = $('items').querySelector('article [role=status]')
      if (loading) loading.textContent = 'Histórico indisponível.'
      state.rendered = null
    }
    notice('Os dados podem estar desatualizados. ' + errorMessage(error) + ' Tente novamente pelo botão Atualizar.')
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

function view(showTeam) {
  if (!profiles || showTeam === !$('team').hidden) return
  cancel()
  notice()
  $('flow').hidden = showTeam
  $('team').hidden = !showTeam
  pressed('flowTab', !showTeam)
  pressed('teamTab', showTeam)
  if (showTeam) {
    updateTeam ??= createTeam(profiles)
    updateTeam(profiles.bots, bot)
    readiness('loading')
  } else {
    void sync({ catalog: true })
  }
  window.scrollTo(0, 0)
}

$('teamTab').onclick = () => view(true)
$('flowTab').onclick = () => view(false)
$('intro').onclick = event => {
  const button = event.target.closest('button')
  if (button?.id === 'setupLink') view(true)
  else if (button?.dataset.bot) {
    choose(button.dataset.bot)
    remember()
  }
}
$('bot').onchange = event => {
  choose(event.target.value)
  remember()
}
$('refresh').onclick = () => void sync({ catalog: true, manual: true })
$('live').onclick = () => {
  auto = state?.paged || !auto
  remember()
  if (auto) void sync({ catalog: true, manual: Boolean(state?.paged) })
  else schedule()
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
      if (button.isConnected) notice(errorMessage(error) + ' Confira a conversa antes de repetir.')
    } finally {
      button.disabled = false
    }
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancel()
  else void sync({ catalog: true })
})
window.addEventListener('pagehide', cancel)
void sync({ catalog: true })
