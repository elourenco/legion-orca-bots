// Radar de conversas: percebe um pedido escrito em qualquer conversa do orquestrador, sem
// passar pelo painel. Só lê o Orca (`bot chats`, `agent read`) e o banco do Legion; quem
// decide o que é entrega continua sendo o orquestrador, pelo intake.
import { chatKey, sideChat } from './runtime.mjs'

const machine = /^(Orca:|Reaviso do painel Legion\.|Continuação solicitada pelo painel Legion\.|Início solicitado pelo painel Legion\.)/
// Conversa de comando ou de cortesia não vira sugestão de entrega.
const command = /^\s*(ajuda legion|status)\b/i
const idle = 3000
const active = 1500
const patience = 90_000 // sem resposta nem registro nesse prazo, o radar solta a conversa
const answeredFor = 30 * 60_000
const maxText = 2000
const local = chat => chatKey(chat?.id) && !chat.closed && (!chat.hostId || chat.hostId === 'local') &&
  (sideChat(chat) || (chat.home === true && (chat.homeOf ?? 'owner') === 'owner'))

export function createRadar({ store, read, post = () => {}, now = Date.now }) {
  const seen = new Map() // bot → conversa → última pergunta e resposta vistas
  const entries = new Map() // conversa → pedido em observação
  const sent = new Map()
  const boundJobs = (domainId, chatId) => store().db
    .prepare("SELECT id, state, json_extract(body,'$.chatId') AS chat FROM jobs WHERE domain=?").all(domainId)
    .filter(row => chatKey(row.chat) === chatId)
  const snapshot = domainId => [...entries.values()].filter(entry => entry.domainId === domainId)
    .map(({ chatId, state, text, at, jobId }) => ({ chatId, state, text, at, ...(jobId && { jobId }) }))

  function publish(domainId) {
    const frame = snapshot(domainId)
    const key = JSON.stringify(frame)
    if ((sent.get(domainId) ?? '[]') === key) return
    sent.set(domainId, key)
    post('radar', { domainId, entries: frame })
    // O registro já foi entregue: a entrega passa a aparecer na lista do Fluxo.
    for (const entry of [...entries.values()]) if (entry.domainId === domainId && entry.state === 'registered') entries.delete(entry.chatId)
    if (frame.some(entry => entry.state === 'registered')) sent.set(domainId, JSON.stringify(snapshot(domainId)))
  }

  async function watch(domain, signal) {
    const result = await read(['bot', 'chats', '--bot', domain.botId], signal)
    if (!Array.isArray(result?.chats) || result.truncated) return
    const chats = new Map(result.chats.filter(local).map(chat => [chatKey(chat.id), chat]))
    const known = seen.get(domain.botId)
    const next = new Map()
    for (const [id, chat] of chats) {
      const asked = chat.lastAsked ?? null
      next.set(id, { asked, said: chat.lastSaid ?? null })
      // A primeira leitura só marca o ponto de partida: nada do que já estava lá vira pedido.
      if (!known || asked === null || known.get(id)?.asked === asked) continue
      const jobs = boundJobs(domain.id, id)
      // Com uma entrega aberta nesta conversa, a mensagem faz parte dela.
      if (jobs.some(job => !['done', 'cancelled'].includes(job.state))) continue
      entries.set(id, { domainId: domain.id, chatId: id, state: 'reading', text: '', at: now(),
        // A resposta pode chegar na mesma leitura do pedido: vale a que existia antes dele.
        said: known.get(id)?.said ?? null, jobs: new Set(jobs.map(job => job.id)) })
    }
    seen.set(domain.botId, next)

    for (const entry of snapshotEntries(domain.id)) {
      const chat = chats.get(entry.chatId)
      if (!chat) { entries.delete(entry.chatId); continue }
      const born = boundJobs(domain.id, entry.chatId).find(job => !entry.jobs.has(job.id))
      if (born) { Object.assign(entry, { state: 'registered', jobId: born.id }); continue }
      if (entry.state === 'answered') {
        if (now() - entry.at > answeredFor) entries.delete(entry.chatId)
        continue
      }
      const history = await read(['agent', 'read', 'orca_session_id:' + entry.chatId, '--limit', '8'], signal).catch(() => null)
      signal?.throwIfAborted()
      const last = history?.entries?.findLast?.(row => row?.kind === 'message' && row.role === 'user' && typeof row.text === 'string')
      if (last) entry.text = last.text.trim().slice(0, maxText)
      if (machine.test(entry.text)) { entries.delete(entry.chatId); continue }
      const working = history && history.state !== 'done'
      if (!working && (chat.lastSaid ?? null) !== entry.said) {
        // Respondeu sem registrar. Só um pedido com corpo vira sugestão.
        if (command.test(entry.text) || entry.text.split(/\s+/).filter(Boolean).length < 3) entries.delete(entry.chatId)
        else Object.assign(entry, { state: 'answered', at: now() })
      } else if (!working && now() - entry.at > patience) entries.delete(entry.chatId)
    }
    publish(domain.id)
  }
  const snapshotEntries = domainId => [...entries.values()].filter(entry => entry.domainId === domainId)

  let timer = null
  let disposed = false
  let running = null
  async function tick(signal) {
    const domains = store().list().filter(domain => domain.botId)
    for (const botId of seen.keys()) if (!domains.some(domain => domain.botId === botId)) seen.delete(botId)
    // Uma falha do Orca numa equipe não interrompe a leitura das outras.
    for (const domain of domains) await watch(domain, signal).catch(() => {})
  }
  function schedule() {
    if (disposed) return
    const reading = [...entries.values()].some(entry => entry.state === 'reading')
    timer = setTimeout(() => {
      running = tick().catch(() => {}).finally(() => { running = null; schedule() })
    }, reading ? active : idle)
    timer.unref?.()
  }
  return {
    tick,
    snapshot,
    reading: domainId => snapshot(domainId).filter(entry => entry.state === 'reading').length,
    dismiss(domainId, chatId) {
      const entry = entries.get(chatId)
      if (entry?.domainId === domainId) entries.delete(chatId)
      publish(domainId)
    },
    start() { schedule() },
    dispose() {
      disposed = true
      clearTimeout(timer)
    },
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
