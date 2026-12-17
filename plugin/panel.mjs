import { $, esc, initials, time, errorMessage, request } from './ui.mjs'
import { intro, renderBoard, milestones } from './flow.mjs'
import { team } from './equipe.mjs'

let profiles
let bot = ''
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
  if (active() && live && !pending) timer = setTimeout(() => sync(), Math.min(120000, 30000 * 2 ** retry))
}

function cancel() {
  clearTimeout(timer)
  pending?.abort()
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

async function sync({ more = false, pick, force = false } = {}) {
  if (!active()) return
  cancel()
  const controller = new AbortController()
  const { signal } = controller
  pending = controller
  $('refresh').setAttribute('aria-busy', 'true')
  notice()
  if (!state) $('items').innerHTML = '<p class="hint" role="status">Buscando itens…</p>'
  try {
    let page = state
    if (!pick) {
      page = await request('items', { bot, closed, cursor: more ? state.next : null }, signal)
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
    if (current && (!state.detail || force)) {
      const result = await request('detail', itemRequest(current), signal)
      if (signal.aborted) return
      state.detail = result
      draw()
    }
    retry = 0
  } catch (error) {
    if (signal.aborted) return
    retry = Math.min(retry + 1, 2)
    if (!state) $('items').replaceChildren()
    else {
      $('fresh').textContent = 'Última leitura às ' + time(state.readAt)
      const loading = $('items').querySelector('article [role=status]')
      if (loading) loading.textContent = 'Histórico indisponível.'
      state.rendered = null
    }
    notice((state ? 'Os dados podem estar desatualizados. ' : '') + errorMessage(error))
  } finally {
    if (!signal.aborted) {
      pending = null
      $('refresh').removeAttribute('aria-busy')
      schedule()
    }
  }
}

function choose(id, archived = false) {
  cancel()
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
  schedule()
  if (bot) void sync()
}

let generation = 0
async function start(initial = false) {
  const version = ++generation
  cancel()
  $('refresh').setAttribute('aria-busy', 'true')
  try {
    const data = await request('profiles')
    const stored = initial ? await orca.storage.get(key).catch(() => null) : null
    if (version !== generation) return
    profiles = data
    const { bots } = profiles
    const selected = stored?.bot ?? bot
    if (initial) auto = stored?.auto !== false
    $('version').textContent = 'v' + profiles.version
    $('intro').innerHTML = intro(bots)
    $('bot').innerHTML = '<option value="">Escolher outro bot…</option>' +
      bots.map(b => `<option value="${esc(b.id)}">${esc(b.label || b.name)}</option>`).join('')
    if (!$('team').hidden) team(data, selected)
    choose(bots.some(b => b.id === selected) ? selected : '', closed)
  } catch (error) {
    if (version !== generation) return
    if (!profiles) $('intro').replaceChildren()
    notice(errorMessage(error))
    schedule()
  } finally {
    if (version === generation && !pending) $('refresh').removeAttribute('aria-busy')
  }
}

function view(showTeam) {
  if (!profiles || showTeam === !$('team').hidden) return
  cancel()
  notice()
  $('flow').hidden = showTeam
  $('team').hidden = !showTeam
  pressed('flowTab', !showTeam)
  pressed('teamTab', showTeam)
  if (showTeam) team(profiles, bot)
  else if (bot) void sync()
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
$('refresh').onclick = () => {
  if (!bot || !$('team').hidden || !profiles) void start()
  else void sync({ force: true })
}
$('live').onclick = () => {
  auto = state?.paged || !auto
  remember()
  if (auto) void sync()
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
  else if (active() && (!state || (auto && !closed && !state.paged))) void sync()
})
window.addEventListener('pagehide', cancel)
void start(true)
