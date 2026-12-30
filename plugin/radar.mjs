// Radar de conversas: percebe um pedido escrito em qualquer conversa do orquestrador, sem
// passar pelo painel. Só lê o Orca (`bot chats`, `agent read`) e o banco do Legion; quem
// decide o que é entrega continua sendo o orquestrador, pelo intake.
import { chatKey, sideChat } from './runtime.mjs'

const machine = /^(Orca:|Reaviso do painel Legion\.|Continuação solicitada pelo painel Legion\.|Início solicitado pelo painel Legion\.)/
// Conversa de comando ou de cortesia não vira sugestão de entrega.
const command = /^\s*(ajuda legion|status)\b/i
const idle = 3000
const active = 1500
const patience = 90_000 // sem progresso, pede confirmação em vez de esperar para sempre
const answeredFor = 30 * 60_000
const maxText = 64000
const local = chat => chatKey(chat?.id) && (!chat.hostId || chat.hostId === 'local') &&
  (sideChat(chat) || (chat.home === true && (chat.homeOf ?? 'owner') === 'owner'))
const openJob = job => !['done', 'cancelled'].includes(job.state)
const registration = (jobs, known) => jobs?.find(job => job.source !== 'panel' && !known.has(job.id))
const stamp = chat => ({ asked: chat?.lastAsked ?? null, said: chat?.lastSaid ?? null })

export function createRadar({ store, read, post = () => {}, now = Date.now }) {
  const domains = new Map() // domínio → baseline, observações e saúde; chatId não é global
  const stateFor = domain => {
    let state = domains.get(domain.id)
    if (!state || state.botId !== domain.botId) {
      state = { botId: domain.botId, seen: new Map(), entries: new Map(), tracks: new Map(), initialized: false,
        health: null, sent: '[]|null' }
      domains.set(domain.id, state)
    }
    return state
  }
  const jobsFor = (domainId, ids, since = null) => {
    const jobs = new Map()
    if (!ids.size) return jobs
    const addresses = [...ids].flatMap(id => [id, 'chat:' + id, 'orca_session_id:' + id])
    const query = "SELECT id, state, json_extract(body,'$.chatId') AS chat, json_extract(body,'$.source') AS source FROM jobs WHERE domain=?" +
      (since === null ? '' : ' AND updated>=?') + " AND json_extract(body,'$.chatId') COLLATE NOCASE IN (" + addresses.map(() => '?').join(',') + ')'
    for (const row of store().db.prepare(query).all(domainId, ...(since === null ? [] : [since]), ...addresses)) {
      const id = chatKey(row.chat)
      if (id) { if (!jobs.has(id)) jobs.set(id, []); jobs.get(id).push(row) }
    }
    return jobs
  }
  const snapshot = domainId => [...(domains.get(domainId)?.entries.values() ?? [])]
    .map(({ chatId, state, text, at, jobId, shortened, originHome }) => ({ chatId, state, text, at, ...(jobId && { jobId }), ...(shortened && { shortened: true }), ...(originHome && { originHome: true }) }))
  const health = domainId => {
    const value = domains.get(domainId)?.health
    return value ? { ...value } : null
  }
  function publish(domainId, state) {
    const frame = snapshot(domainId)
    // at is diagnostic data, not a reason to redraw the panel on every successful poll.
    const key = JSON.stringify(frame) + '|' + (state.health?.ok ?? null)
    if (key === state.sent) return
    // The initial healthy empty baseline does not represent a user-visible change.
    const initialEmpty = state.sent === '[]|null' && frame.length === 0 && state.health?.ok === true
    state.sent = key
    if (!initialEmpty) post('radar', { domainId, entries: frame, health: health(domainId) })
    // O job passa a aparecer na lista do Fluxo. O aviso registered é emitido uma vez.
    for (const [id, entry] of state.entries) if (entry.state === 'registered') state.entries.delete(id)
    if (frame.some(entry => entry.state === 'registered')) state.sent = JSON.stringify(snapshot(domainId)) + '|' + (state.health?.ok ?? null)
  }
  const current = (domain, state) => !disposed && domains.get(domain.id) === state
  function expire(state) {
    for (const [id, entry] of state.entries) {
      if (entry.state === 'reading' && now() - entry.progress >= patience) {
        if (entry.text) Object.assign(entry, { state: 'unconfirmed', at: now() })
        else state.entries.delete(id)
      } else if (['answered', 'unconfirmed'].includes(entry.state) && now() - entry.at >= answeredFor) state.entries.delete(id)
    }
    for (const [id, track] of state.tracks) if (now() - track.at >= patience) state.tracks.delete(id)
  }
  function observe(state, id, previous, jobs, started) {
    state.tracks.delete(id)
    if (jobs.some(openJob)) return
    state.entries.set(id, { chatId: id, state: 'reading', text: '', at: started, started, progress: started,
      said: previous?.said ?? null, jobs: new Set(jobs.map(job => job.id)), history: null })
  }
  async function watch(domain, state, signal) {
    let good = true
    const result = await read(['bot', 'chats', '--bot', domain.botId], signal)
    signal?.throwIfAborted()
    if (!current(domain, state)) return
    if (!Array.isArray(result?.chats) || result.truncated) throw new Error('partial chats')
    const chats = new Map(result.chats.filter(local).map(chat => [chatKey(chat.id), chat]))
    // Um envio e o fechamento podem caber entre duas leituras. Nesse caso,
    // confira uma vez a conversa recém-aberta, sem reabrir a aba no Orca.
    const missing = [...state.tracks].filter(([id, track]) => {
      if (chats.has(id)) track.checked = false
      return !track.checked && !chats.has(id) && now() - track.at < patience
    })
    if (missing.length) {
      for (const [, track] of missing) track.checked = true
      const all = await read(['bot', 'chats', '--bot', domain.botId, '--all'], signal).catch(() => null)
      signal?.throwIfAborted()
      if (!current(domain, state)) return
      if (Array.isArray(all?.chats) && !all.truncated) {
        const closed = new Map(all.chats.filter(local).map(chat => [chatKey(chat.id), chat]))
        for (const [id, track] of missing) {
          const chat = closed.get(id)
          if (!chat || state.tracks.get(id) !== track) continue
          chats.set(id, chat)
        }
      }
    }
    const candidates = new Set([...state.entries.keys(), ...state.tracks.keys()])
    let fresh = false
    for (const [id, chat] of chats) {
      const previous = state.seen.get(id)
      if ((!chat.closed || previous) && chat.lastAsked != null && previous?.asked !== chat.lastAsked && (state.initialized || previous)) { candidates.add(id); fresh = true }
    }
    // Uma consulta local só quando há algo a acompanhar, restrita às conversas relevantes.
    const since = fresh ? null : Math.min(...[...state.entries.values()].map(entry => entry.started ?? entry.at), ...[...state.tracks.values()].map(track => track.at))
    const observedAt = now() // watermark antes do SELECT: não perde escrita concorrente entre consulta e criação da observação
    const jobs = jobsFor(domain.id, candidates, Number.isFinite(since) ? since : null)
    // track captura os IDs antes do primeiro tick, inclusive se o intake já terminou entre leituras.
    for (const [id, track] of state.tracks) {
      const born = registration(jobs.get(id), track.jobs)
      const chat = chats.get(id)
      if (born) {
        state.entries.set(id, { chatId: id, state: 'registered', text: '', at: track.at, jobId: born.id })
        state.tracks.delete(id)
      } else if (chat?.closed && chat.lastAsked === null && chat.lastSaid === null) state.tracks.delete(id)
    }
    for (const [id, chat] of chats) {
      const previous = state.seen.get(id)
      const next = stamp(chat)
      state.seen.set(id, next)
      if ((chat.closed && !previous) || next.asked === null || previous?.asked === next.asked || (!state.initialized && !previous) ||
        state.entries.get(id)?.state === 'registered') continue
      observe(state, id, previous, jobs.get(id) ?? [], observedAt)
      const entry = state.entries.get(id)
      if (entry) entry.originHome = chat.home === true && (chat.homeOf ?? 'owner') === 'owner'
    }
    state.initialized = true
    for (const [id, entry] of [...state.entries]) {
      if (entry.state === 'registered') continue
      const born = registration(jobs.get(id), entry.jobs)
      if (born) { Object.assign(entry, { state: 'registered', jobId: born.id }); continue }
      const chat = chats.get(id)
      if (entry.state === 'answered' || (entry.state === 'unconfirmed' && (!chat || stamp(chat).said === entry.said))) continue
      let history
      let invalid = false
      try {
        history = await read(['agent', 'read', 'orca_session_id:' + id, '--limit', '8'], signal)
        signal?.throwIfAborted()
        if (!Array.isArray(history?.entries) || history.truncated ||
          (history.orcaSessionId && chatKey(history.orcaSessionId) !== id)) {
          invalid = true
          throw new Error('partial history')
        }
      } catch (error) {
        signal?.throwIfAborted()
        if (invalid || (chat && !chat.closed)) good = false
        continue
      }
      if (!current(domain, state)) return
      if (state.entries.get(id) !== entry) continue // dispensado/trocado enquanto a leitura estava em voo
      const rows = history.entries
      const index = rows.findLastIndex(row => row?.kind === 'message' && row.role === 'user' && typeof row.text === 'string')
      if (index < 0) continue
      entry.text = rows[index].text.slice(0, maxText)
      entry.shortened = rows[index].shortened === true || rows[index].text.length > maxText
      if (machine.test(entry.text)) {
        state.entries.delete(id)
        continue
      }
      const fingerprint = JSON.stringify([history.state, rows.slice(index).map(row => [row.kind, row.role, typeof row.text === 'string' ? row.text.slice(-maxText) : null])])
      if (entry.history !== null && entry.history !== fingerprint) entry.progress = now()
      entry.history = fingerprint
      const replied = rows.slice(index + 1).some(row => row?.kind === 'message' && row.role === 'assistant' && typeof row.text === 'string' && row.text.trim())
      const changed = chat && stamp(chat).said !== entry.said
      if (history.state === 'done' && (changed || replied)) {
        if (command.test(entry.text) || entry.text.split(/\s+/).filter(Boolean).length < 3) state.entries.delete(id)
        else Object.assign(entry, { state: 'answered', at: now() })
      }
    }
    state.health = { ok: good, at: good ? now() : state.health?.at ?? null }
  }

  let timer = null
  let disposed = false
  let running = null
  // O botão Reconectar verifica só a equipe visível e compartilha uma
  // leitura já iniciada pelo ciclo automático, sem atrasar as outras equipes.
  function refresh(domain, signal) {
    if (disposed || !domain.botId) return Promise.resolve()
    const state = stateFor(domain)
    if (state.inFlight) return state.inFlight
    state.inFlight = watch(domain, state, signal).catch(() => {
      state.health = { ok: false, at: state.health?.at ?? null }
    }).then(() => {
      if (!current(domain, state)) return
      expire(state)
      publish(domain.id, state)
    }).finally(() => { state.inFlight = null })
    return state.inFlight
  }
  function tick(signal) {
    if (disposed) return Promise.resolve()
    if (running) return running
    running = (async () => {
      const configured = store().list().filter(domain => domain.botId)
      for (const id of domains.keys()) if (!configured.some(domain => domain.id === id)) domains.delete(id)
      for (const domain of configured) await refresh(domain, signal)
    })().finally(() => { running = null })
    return running
  }
  function schedule() {
    if (disposed || timer !== null) return
    const reading = [...domains.values()].some(state => [...state.entries.values()].some(entry => entry.state === 'reading'))
    timer = setTimeout(() => {
      timer = null
      tick().catch(() => {}).finally(schedule)
    }, reading ? active : idle)
    timer.unref?.()
  }
  return {
    tick, refresh, snapshot, health,
    track(domain, chatId, chat) {
      const id = chatKey(chatId)
      if (disposed || !id || !domain?.id || !domain.botId || (chat && (chatKey(chat.id) !== id || !local(chat)))) return
      const state = stateFor(domain)
      // Nenhuma CLI e nenhuma espera visível ao abrir uma conversa vazia.
      if (state.entries.has(id) || state.tracks.has(id)) return
      const at = now()
      const jobs = jobsFor(domain.id, new Set([id])).get(id) ?? []
      state.seen.set(id, stamp(chat))
      state.tracks.set(id, { at, jobs: new Set(jobs.map(job => job.id)) })
    },
    tracked: (domainId, chatId) => {
      const state = domains.get(domainId)
      const id = chatKey(chatId)
      return Boolean(state && (state.entries.has(id) || state.tracks.has(id)))
    },
    reading: domainId => snapshot(domainId).filter(entry => entry.state === 'reading').length,
    dismiss(domainId, chatId, expectedAt) {
      const state = domains.get(domainId)
      if (!state) return
      if (expectedAt !== undefined && state.entries.get(chatKey(chatId))?.at !== expectedAt) return
      state.entries.delete(chatKey(chatId))
      state.tracks.delete(chatKey(chatId))
      publish(domainId, state)
    },
    start() { schedule() },
    dispose() { disposed = true; clearTimeout(timer); timer = null },
  }
}

// Recursos que dependem da versão do Orca. Sem a versão em mãos, nada é prometido nem cobrado.
export const needs = { closeChats: '1.4.321' }
export function atLeast(current, wanted) {
  const parts = value => String(value).split('.').map(part => Number.parseInt(part, 10))
  const [a, b] = [parts(current), parts(wanted)]
  if (a.some(Number.isNaN)) return false
  for (let i = 0; i < b.length; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]
  return true
}
export function orcaSupport(read) {
  let version = null
  return async (feature, signal) => {
    version ??= await read(['status'], signal).then(status => typeof status?.runtime?.appVersion === 'string' ? status.runtime.appVersion : null, () => null)
    return { version, supported: Boolean(version) && atLeast(version, needs[feature]), needed: needs[feature] }
  }
}
