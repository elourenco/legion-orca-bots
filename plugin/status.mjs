import { activeRepository } from './workspace.mjs'
import { repositoryTargets } from './targets.mjs'
import { focusedBot, readLocal } from './orca.mjs'
import { mark, t, tn } from './i18n.mjs'

function clipped(value, limit) {
  if (value.length <= limit) return value
  return value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

export function statusText(label, details, totals) {
  const suffix = ' · ' + details
  const compact = ' · ▶ ' + totals.running + ' · ? ' + totals.decisions + ' · ! ' + totals.blocked
  const tail = suffix.length <= 48 ? suffix : compact
  return clipped(label, Math.max(1, 64 - tail.length)) + clipped(tail, 63)
}

export function activeDomain(domains, repo) {
  const matches = repo ? domains.filter(d => repositoryTargets(d).some(target => target.root === repo)) : []
  return matches.length === 1 ? matches[0] : null
}

// O chat de bot em foco decide a equipe; sem bot, vale o projeto do workspace ativo.
export async function focusedTeam(host, domains, signal, base) {
  // A single refresh must observe the same workspace in both lookups.
  const reads = new Map()
  const snapshot = {
    call(method, params) {
      const key = JSON.stringify([method, params])
      if (!reads.has(key)) reads.set(key, host.call(method, params))
      return reads.get(key)
    },
  }
  const [bot, repo] = await Promise.all([
    focusedBot(snapshot, signal, base).catch(() => null),
    activeRepository(snapshot, signal).catch(() => null),
  ])
  signal?.throwIfAborted()
  if (bot) {
    const owned = domains.filter(d => d.botId === bot.id)
    return { domain: owned.length === 1 ? owned[0] : null, bot }
  }
  return { domain: activeDomain(domains, repo), bot: null }
}

export function counts(store, domainId = null) {
  const rows = store.db
    .prepare(
      `SELECT state, count(*) AS n FROM jobs
    WHERE (? IS NULL OR domain=?) AND state NOT IN ('done','cancelled') GROUP BY state`
    )
    .all(domainId, domainId)
  const data = Object.fromEntries(rows.map(row => [row.state, row.n]))
  const decisions = store.db
    .prepare(
      `SELECT count(*) AS n FROM jobs, json_each(jobs.body,'$.decisions') AS d
      WHERE (? IS NULL OR domain=?) AND jobs.state NOT IN ('done','cancelled')
      AND json_extract(d.value,'$.state')='open'`
    )
    .get(domainId, domainId).n
  return {
    running: data.running || 0,
    decisions: decisions + store.db.prepare("SELECT count(*) AS n FROM jobs WHERE (? IS NULL OR domain=?) AND state='decision' AND json_extract(body,'$.gate') IS NOT NULL").get(domainId,domainId).n,
    blocked: (data.blocked || 0) + (data.unknown || 0),
    queued: data.queued || 0,
    paused: data.paused || 0,
  }
}

const titles = {
  decision: mark('Há uma decisão pendente'),
  blocked: mark('Especialista bloqueado'),
  failed: mark('Falha na execução'),
  review: mark('Parecer recebido'),
  done: mark('Entrega concluída'),
  budget: mark('Limite de consumo atingido'),
}
const nearLimit = mark('Consumo perto do limite')
export function registerStatus(orca, getStore, read = readLocal, pluginId = 'legion', reading = () => 0) {
  let pending,
    generation = 0,
    navigation = 0,
    last = '',
    focus
  const host = orca.host
  // Avisa os painéis abertos quando o foco passa para outra equipe ou bot.
  function postFocus(team) {
    const frame = { domainId: team.domain?.id ?? null, bot: team.bot }
    const key = JSON.stringify(frame)
    if (key === focus || typeof orca.panels?.post !== 'function') return
    focus = key
    void Promise.resolve(orca.panels.post('focus', { ...frame, at: Date.now() })).catch(() => {})
  }
  async function refresh() {
    const seq = generation
    try {
      const store = getStore()
      const team = await focusedTeam(host, store.list().map(d => store.domain(d.id)))
      if (seq !== generation) return
      postFocus(team)
      const active = team.domain
      const totals = counts(store, active?.id || null)
      const label = active?.name || t('Legion global')
      const tail = [tn(totals.running, '{n} em execução', '{n} em execução'), tn(totals.decisions, '{n} decisão', '{n} decisões')]
      if (totals.blocked) tail.push(tn(totals.blocked, '{n} bloqueio', '{n} bloqueios'))
      // O radar viu um pedido numa conversa do orquestrador e ainda espera o registro.
      if (active && reading(active.id)) tail.unshift(t('lendo pedido'))
      const details = tail.join(' · ')
      const text = statusText(label, details, totals)
      const tone = totals.blocked ? 'danger' : totals.decisions ? 'warning' : 'neutral'
      const tooltip = t('{status} · {queued} na fila · {paused} em pausa. Abrir decisões.',
        { status: clipped(label + ' · ' + details, 160), queued: totals.queued, paused: totals.paused })
      if (tooltip !== last) {
        await host.call('statusBar.update', { id: 'flow', text, tone, tooltip })
        last = tooltip
      }
      return tooltip
    } catch {
      last = ''
      await host
        .call('statusBar.update', {
          id: 'flow',
          text: t('Legion · indisponível'),
          tone: 'warning',
          tooltip: t('Não foi possível atualizar o estado. Abra o Legion para diagnosticar.'),
        })
        .catch(() => {})
    }
  }
  function update() {
    if (!pending)
      pending = refresh().finally(() => {
        pending = null
      })
    return pending
  }
  async function navigate(view) {
    const command = ++navigation
    const store = getStore()
    async function resolve() {
      const seq = generation
      const team = await focusedTeam(host, store.list().map(d => store.domain(d.id)))
      const active = seq === generation && team.domain
      return { seq, request: { view, domainId: active?.id || null, at: Date.now() } }
    }
    let candidates = []
    try {
      const { plugins } = await read(['plugin', 'list'])
      candidates = plugins.filter(
        p =>
          ['local.' + pluginId, 'elourenco.' + pluginId].includes(p.pluginKey) &&
          ['running', 'idle'].includes(p.status)
      )
    } catch {
      // The request remains useful if the user opens the panel manually.
    }
    let resolved = await resolve()
    if (command !== navigation) return 'Legion'
    store.setFlag('navigation', resolved.request)
    try {
      if (candidates.length !== 1) throw new Error('context')
      await read(['plugin', 'open', candidates[0].pluginKey, '--panel', 'legion'])
      if (resolved.seq !== generation) resolved = await resolve()
      if (command !== navigation) return 'Legion'
      store.setFlag('navigation', resolved.request)
      await Promise.resolve(orca.panels.post('navigate', resolved.request)).catch(() => {})
      return 'Legion'
    } catch {
      return t('Abra Legion na lateral do bot individual ou de um workspace de projeto.')
    }
  }
  for (const view of ['flow', 'decisions', 'new']) orca.commands.register(view, () => navigate(view))
  orca.commands.register('status', async () => (await update()) || t('Estado indisponível.'))
  const changed = () => {
    generation++
    if (pending) pending.then(update)
    else void update()
  }
  const sub = orca.events.on('workspace.changed', changed)
  // Native worker updates arrive from separate processes, even with no open panel.
  // Only read SQLite on the heartbeat. No CLI, provider or item calls here.
  let rev = ''
  async function tick() {
    const store = getStore()
    const stamp = store.flag('latestJob', { at: 0, version: 0 })
    const next = JSON.stringify(stamp)
    if (next === rev) return
    const previous = rev
    rev = next
    await update()
    if (!previous) return
    const rows = store.db
      .prepare(
        `SELECT domain,id,updated,json_extract(body,'$.events[#-1]') as event
      FROM jobs WHERE updated>=? ORDER BY updated DESC LIMIT 32`
      )
      .all(JSON.parse(previous).at || 0)
    const sent = new Set()
    for (const row of rows) {
      const e = JSON.parse(row.event)
      if (!e) continue
      const kind =
        e.kind === 'completed' && ['qa-engineer', 'reviewer', 'product-designer'].includes(e.profileId)
          ? 'review'
          : e.kind === 'budgetNear' ? 'budget' : e.kind
      if (!titles[kind] || sent.has(row.domain + kind)) continue
      const domain = store.domain(row.domain)
      if (!domain.settings.notifications.includes(kind)) continue
      const key = 'notice:' + row.id
      if (store.flag(key, 0) >= e.seq) continue
      store.setFlag(key, e.seq)
      sent.add(row.domain + kind)
      await host
        .call('notifications.show', { title: 'Legion · ' + domain.name, body: t(e.kind === 'budgetNear' ? nearLimit : titles[kind]) })
        .catch(() => {})
    }
  }
  const timer = setInterval(() => void tick().catch(() => {}), 1000)
  timer.unref?.()
  void tick().catch(() => {})
  return {
    changed,
    dispose() {
      clearInterval(timer)
      sub?.dispose()
    },
  }
}
