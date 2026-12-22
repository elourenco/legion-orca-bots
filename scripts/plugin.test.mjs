import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { registerHandlers, bindingsFor } from '../plugin/worker.mjs'
import { registry, listItems, detail, summary, root } from '../plugin/orca.mjs'
import { elapsed, intro, renderBoard, milestones } from '../plugin/flow.mjs'
import { suggest } from '../plugin/equipe.mjs'

const { bots: roles, config } = JSON.parse(await readFile(root + 'config.json', 'utf8'))
const bot = { id: 'lead-1', name: 'Equipe Lead', agent: 'codex', role: 'orchestrator' }
const epoch = 1797400000000
const item = {
  number: 42, uid: 'local-item', title: 'Fila <script>x</script>', updatedAt: epoch + 8000,
  status: 'needs_you', owner: { botId: bot.id }, assignee: { kind: 'owner' },
  description: 'private', question: { text: 'private', gist: 'Resumo', decisions: [{ question: 'Liberar?' }] },
  chat: { id: 'chat:abc', kind: 'chat' }, lastEventId: 'e70',
}
const groupSession = 'bot-group-member-80a880f5-6991-492e-adfb-a0cf2208801f'
const event = (n, text, actor = {}) => ({
  id: 'e' + n, at: epoch + n * 1000, kind: 'commented', data: { text },
  actor: { kind: 'bot', botId: bot.id, chatId: item.chat.id, ...actor },
})
const made = { id: 'e3', at: epoch, kind: 'made', data: { status: 'planned' } }
const updated = { id: 'e70', at: epoch + 70000, kind: 'status', data: { from: 'planned', to: 'needs_you' } }
const show = (...events) => async () => ({ item, events: [updated, ...events, made] })
const read = (...events) => detail(bot, item, undefined, show(...events))

async function sandbox(t) {
  const base = await mkdtemp(join(tmpdir(), 'legion-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  return base
}

test('local IDs come from metadata, not folder names, symlinks or ambiguous records', async t => {
  const base = await sandbox(t)
  async function register(name, data) {
    await mkdir(join(base, name))
    await writeFile(join(base, name, 'bot.json'), JSON.stringify(data))
  }
  let bots = [bot]
  const lookup = async wanted => (await registry(roles, { base, wanted, read: async () => ({ bots }) })).bots
  await register('different-folder', bot)
  await register('malformed', { ...bot, id: '--help' })
  await register('invalid', null)
  await symlink(join(base, 'different-folder'), join(base, 'alias'), 'dir')
  const skill = join(base, 'different-folder/skills/legion-orchestrator')
  await mkdir(skill, { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), '')
  // The legion-orchestrator skill marks a bot that already carries a Legion skill.
  const listed = { ...bot, legion: true }
  assert.deepEqual(await lookup(), [listed])
  const observed = { ...listed, model: 'model-local', effort: 'medium' }
  bots = [{ ...observed, specialty: 'private' }]
  assert.deepEqual(await lookup(), [observed])
  assert.deepEqual(await lookup('nonexistent'), [])
  for (bots of [[], [bot, bot], [{ ...bot, server: { name: 'paired', on: 'paired' } }],
    [{ ...bot, host: 'remote' }], [{ ...bot, id: 'other' }], [{ ...bot, name: 'renamed' }],
    [{ ...bot, agent: 'other' }]]) assert.deepEqual(await lookup(), [])
  bots = [bot, { ...bot, server: { name: 'paired' } }]
  assert.deepEqual(await lookup(), [listed])
  await register('duplicate', { ...bot, name: 'stale' })
  assert.deepEqual(await lookup(), [])
})

test('the full inventory explains every skipped bot, a lookup by ID stays silent', async t => {
  const base = await sandbox(t)
  const register = async (id, data) => {
    await mkdir(join(base, id), { recursive: true })
    await writeFile(join(base, id, 'bot.json'), JSON.stringify(data))
  }
  const ready = { id: 'ready', name: 'Dona', agent: 'claude' }
  const domainSkill = join(base, 'ready/skills/legion-domain')
  await register('ready', ready)
  await mkdir(domainSkill, { recursive: true })
  await writeFile(join(domainSkill, 'SKILL.md'), '')
  await register('stale', { id: 'stale', name: 'Nome antigo', agent: 'codex' })
  const bots = [
    ready,
    { id: 'stale', name: 'Pesquisa', agent: 'codex' },
    { id: 'missing', name: 'Sem pasta', agent: 'claude' },
    { id: 'paired', name: 'Servidor Dona', agent: 'claude', server: { name: 'mac-mini' } },
    { id: 'twin', name: 'Gêmeo', agent: 'claude' }, { id: 'twin', name: 'Gêmeo', agent: 'claude' },
  ]
  const result = await registry(roles, { base, read: async () => ({ bots }) })
  assert.deepEqual(result.bots, [{ ...ready, role: null, legion: true }])
  assert.equal(result.partial, true)
  assert.deepEqual(result.skipped.map(row => [row.id, row.name, row.reason]), [
    ['paired', 'Servidor Dona', 'remote'],
    ['stale', 'Pesquisa', 'metadata'],
    ['missing', 'Sem pasta', 'metadata'],
    ['twin', 'Gêmeo', 'duplicate'],
  ])
  const single = await registry(roles, { base, wanted: 'stale', read: async () => ({ bots }) })
  assert.deepEqual(single.skipped, [])
  const remoteOnly = await registry(roles, { base, read: async () => ({ bots: [bots[3]] }) })
  assert.deepEqual(remoteOnly.bots, [])
  assert.deepEqual(remoteOnly.skipped.map(row => row.reason), ['remote'])
})

test('list scopes by ID, forwards only the pagination token and projects native decisions', async () => {
  const page = await listItems(bot, { closed: false, cursor: 'opaque/==' }, undefined, async args => {
    assert.deepEqual(args, ['item', 'list', '--bot', bot.id, '--limit', '50', '--cursor', 'opaque/=='])
    return { items: [item], botId: bot.id, nextCursor: 'next' }
  })
  assert.equal(page.next, 'next')
  assert.equal(page.items[0].question, 'Liberar?')
  assert.equal(page.items[0].assignee, 'Você')
  assert.equal(page.items[0].canOpen, true)
  assert.doesNotMatch(JSON.stringify(page), /private|chat:abc/)
  assert.equal(summary({ ...item, status: 'done' }, bot).question, '')
  assert.equal(summary({ ...item, chat: { ...item.chat, gone: true } }, bot).canOpen, false)
  await assert.rejects(listItems(bot, { closed: true, cursor: '--all' }), /context/)
  await assert.rejects(listItems(bot, { closed: true }, undefined, async args => {
    assert.deepEqual(args.slice(-2), ['--status', 'done,canceled'])
    return { botId: 'another', items: [] }
  }), /context/)
})

test('show and chat navigation reconcile the owner, version and item before the only UI action', async () => {
  const calls = []
  const open = overrides => detail(bot, { ...item, open: true, ...overrides }, undefined, async args => {
    calls.push(args)
    return { item }
  })
  await assert.rejects(open({ number: '42;false' }), /context/)
  assert.equal(calls.length, 0)
  await assert.rejects(open({ uid: 'replaced' }), /changed/)
  await assert.rejects(open({ lastEventId: 'e69' }), /changed/)
  await assert.rejects(detail({ ...bot, id: 'other' }, item, undefined, show()), /context/)
  assert.equal(calls.length, 2)
  assert.deepEqual(await open({ chat: { id: 'untrusted' } }), { opened: true })
  assert.deepEqual(calls.slice(-2), [['item', 'show', '42'], ['chats', 'open', 'chat:abc', '--bot', bot.id, '--focus']])
})

test('native group items show the manual room route and never open a member session', async () => {
  for (const id of [groupSession, 'chat:' + groupSession]) {
    const groupItem = { ...item, chat: { kind: 'chat', id, title: 'private room title' } }
    const { items: [current] } = await listItems(bot, { closed: false }, undefined, async () => ({
      botId: bot.id, items: [groupItem],
    }))
    assert.equal(current.groupChat, true)
    assert.equal(current.canOpen, false)
    assert.doesNotMatch(JSON.stringify(current), /bot-group-member-|private room title/)
    const calls = []
    await assert.rejects(detail(bot, { ...current, open: true, groupChat: false, chat: item.chat },
      undefined, async args => {
        calls.push(args)
        return { item: groupItem }
      }), /context/)
    assert.deepEqual(calls, [['item', 'show', '42']])
    const html = renderBoard({ items: [current], current, readAt: epoch + 9000 })
    assert.match(html, /Bots → sala coletiva.*Membros e Respostas/)
    assert.doesNotMatch(html, /id="chat"|bot-group-member-|private room title/)
  }
})

test('individual chat navigation depends on the native ID and availability', () => {
  const current = summary({ ...item, chat: { ...item.chat, title: 'Sala coletiva da equipe' } }, bot)
  assert.equal(current.groupChat, false)
  assert.equal(current.canOpen, true)
  const html = renderBoard({ items: [current], current, readAt: epoch + 9000 })
  assert.match(html, /id="chat"/)
  assert.doesNotMatch(html, /Membros e Respostas/)
  for (const chat of [null, { ...item.chat, id: '--help' }, { ...item.chat, gone: true },
    { ...item.chat, kind: 'home' }, { ...item.chat, kind: 'thread' }]) {
    const unavailable = summary({ ...item, chat }, bot)
    assert.equal(unavailable.groupChat, false)
    assert.equal(unavailable.canOpen, false)
  }
})

test('native activity works without markers, ignores free text and rejects inconsistent history', async () => {
  const result = await read(event(30, 'private'), updated)
  assert.equal(result.history, null)
  assert.deepEqual(result.changes.map(e => e.id), ['e70', 'e3'])
  assert.equal(result.since, updated.at)
  assert.doesNotMatch(JSON.stringify(result), /private/)
  await assert.rejects(read(event(70, 'duplicated')), /history/)
  await assert.rejects(detail(bot, item, undefined, async () => ({ item, events: [made] })), /history/)
  await assert.rejects(detail(bot, item, undefined, async () => ({ item, events: [updated] })), /history/)
  const repeated = await read({ ...updated, at: epoch + 61000, id: 'e61' })
  assert.equal(repeated.since, epoch + 61000)
})

test('the inline projection filters other chats and late reports, and suppresses superseded decisions', async () => {
  const markers = [
    event(9, 'Marco · Inicial\nRevisão · API v1\nAção · Confirmar\nQA · API v1 | Anterior'),
    event(12, 'Marco · Outro\nAção · Outro chat', { chatId: 'elsewhere' }),
    event(13, 'Marco · Outro\nAção · Outro bot', { botId: 'different' }),
    event(31, 'Marco · Atual\nRevisão · API v2\nFrente · API | <img onerror=alert(1)>'),
    event(50, 'Marco · Parecer\nReview · API v2 | Sem bloqueios\nQA · API v1 | Atrasado'),
  ]
  const { history } = await read(...markers)
  assert.equal(history.total, 3)
  assert.equal(history.posteriores, true)
  assert.deepEqual(history.marcos[0].pareceres, { Review: 'Sem bloqueios' })
  assert.equal(history.marcos[0].estado['Ação'], 'Confirmar')
  assert.equal(history.marcos[2].pareceres.QA, 'Anterior')
  assert.match(milestones(history), /Registro histórico/)
  assert.doesNotMatch(milestones(history), /Atrasado|<img/)
  assert.equal((await read(...markers, event(59, 'private', { kind: 'owner' }))).history.error, 'history')
  assert.equal((await read(event(11, 'Marco · Incompleto\nReview · sem revisão'))).history.error, 'history')
  const nonLead = await detail({ ...bot, role: null }, item, undefined, show(...markers))
  assert.equal(nonLead.history, null)
})

test('durations reflect actual intervals, do not count time after closing or inverted timestamps', () => {
  const changes = [{ status: 'done', at: 16 }, { status: 'waiting', at: 12 },
    { status: 'waiting', at: 8 }, { status: 'planned', at: 5 }]
  assert.deepEqual(elapsed(changes, 22), [{ status: 'planned', ms: 3 }, { status: 'waiting', ms: 8 }])
  assert.deepEqual(elapsed(changes, 15), [])
})

test('rendered content stays literal and never turns into markup or handlers', async () => {
  const current = summary(item, bot)
  const text = renderBoard({ items: [current], current, detail: await read(), readAt: epoch + 75000 })
  assert.doesNotMatch(text, /<script>|private/)
  assert.match(text, /&lt;script&gt;/)
  assert.doesNotMatch(intro([{ ...bot, name: '<iframe>' }]), /<iframe>/)
})

test('setup binds by unique ID, not by submitted names, and validates role keys', () => {
  assert.deepEqual(bindingsFor(roles, [bot], { planner: bot.id }).planner, { id: bot.id, name: bot.name, agent: bot.agent })
  for (const bad of [{}, { planner: 'other' }, { unknown: bot.id }, { planner: bot.id, reviewer: bot.id }]) {
    assert.throws(() => bindingsFor(roles, [bot], bad))
  }
})

test('bulk suggestions keep exact prefix boundaries and skip ambiguous or conflicting profiles', () => {
  const qa = { id: 'qa', role: 'qa-engineer', name: 'Equipe QA' }
  const bots = [bot, qa, { id: 'other', name: 'Equipe2 Lead', role: 'orchestrator' },
    { id: 'reference', name: 'Developer', role: null }, { id: 'bad', name: 'Planner', role: 'developer' }]
  assert.deepEqual(suggest(roles, bots, ''), { developer: 'reference' })
  assert.deepEqual(suggest(roles, bots, 'Equipe'), { orchestrator: bot.id, 'qa-engineer': 'qa' })
  assert.deepEqual(suggest(roles, [...bots, { ...qa, id: 'clone' }], 'Equipe'), { orchestrator: bot.id })
})

function worker(base, read) {
  const handlers = new Map()
  registerHandlers({ panels: { handle: (name, fn) => handlers.set(name, fn) } }, { base, read })
  return (name, input, signal = new AbortController().signal) => handlers.get(name)(input, { signal })
}

test('sugestão do bot novo usa agente e modelo que o Orca oferece neste computador', async () => {
  const handlers = new Map()
  registerHandlers({ panels: { handle: (name, fn) => handlers.set(name, fn) } }, {
    read: () => assert.fail('A sugestão não lê os bots.'),
    local: async args => {
      if (args[0] === 'mcp') return { servers: [] }
      if (args[1] === 'installed') return { agents: [{ id: 'codex', default: true }] }
      return { models: [{ id: 'gpt-novo', isDefault: true, efforts: [{ value: 'medium' }] }] }
    },
  })
  const reply = await handlers.get('leadSuggestion')({}, { signal: new AbortController().signal })
  assert.deepEqual(reply, { ok: true, data: { agente: 'codex', modelo: 'gpt-novo', esforco: 'medium' } })
})

test('worker rechecks local membership before every operation and fails closed on runtime errors', async t => {
  const base = await sandbox(t)
  await mkdir(join(base, 'folder'))
  const meta = join(base, 'folder/bot.json')
  await writeFile(meta, JSON.stringify(bot))
  let roster = { bots: [bot], unreachable: [{ name: 'paired' }] }
  const calls = []
  const invoke = worker(base, async args => {
    calls.push(args)
    if (roster instanceof Error) throw roster
    return roster
  })
  const { data } = await invoke('profiles')
  assert.deepEqual(data.bots, [{ ...bot, role: null }])
  assert.equal(data.version, JSON.parse(await readFile(root + 'orca-plugin.json')).version)
  roster = { bots: [], clients: [{ bots: [bot] }] }
  for (const name of ['items', 'detail', 'openChat', 'prepare']) {
    assert.deepEqual(await invoke(name, { bot: bot.id, ...item, selection: { planner: bot.id }, config }),
      { ok: false, error: 'context' })
  }
  assert.deepEqual(calls, Array(5).fill(['list']))
  for (roster of [null, {}, { bots: {} }, { bots: [null] }, new Error('private')]) {
    assert.deepEqual(await invoke('profiles'), { ok: false, error: 'unavailable' })
  }
  assert.equal(await readFile(meta, 'utf8'), JSON.stringify(bot))
})

test('a refresh shares one roster across item reads but never authorizes actions', async t => {
  const base = await sandbox(t)
  await mkdir(join(base, 'folder'))
  await writeFile(join(base, 'folder/bot.json'), JSON.stringify(bot))
  let listed = 0
  let bots = [bot]
  const invoke = worker(base, async args => {
    if (args[0] === 'list') {
      listed++
      return { bots }
    }
    if (args[1] === 'list') return { botId: bot.id, items: [item] }
    assert.equal(args[1], 'show')
    return show()()
  })
  const { data: { snapshotId } } = await invoke('profiles')
  const input = { bot: bot.id, snapshotId, closed: false, ...item }
  assert.equal((await invoke('items', input)).ok, true)
  assert.equal((await invoke('detail', input)).ok, true)
  assert.equal(listed, 1)
  bots = []
  assert.equal((await invoke('openChat', input)).error, 'context')
  assert.equal((await invoke('prepare', { ...input, selection: { planner: bot.id } })).error, 'context')
  await invoke('profiles')
  assert.equal((await invoke('items', input)).error, 'context')
  assert.equal(listed, 5)
})

test('missing local registration storage is not an empty roster', async t => {
  const base = await sandbox(t)
  const fake = join(base, 'missing')
  const invoke = worker(fake, async () => ({ bots: [bot] }))
  assert.deepEqual(await invoke('profiles'), { ok: false, error: 'unavailable' })
  const empty = worker(fake, async () => ({ bots: [] }))
  assert.deepEqual((await empty('profiles')).data.bots, [])
})

test('worker keeps verified bots operable when other registrations cannot be read', async t => {
  const base = await sandbox(t)
  const denied = { ...bot, id: 'denied', name: 'Denied' }
  const vanished = { ...bot, id: 'vanished', name: 'Vanished' }
  const orphan = { ...bot, id: 'orphan', name: 'Orphan' }
  const duplicate = { ...bot, id: 'duplicate', name: 'Duplicate' }
  const skillsFailed = { ...bot, id: 'skills-failed', name: 'Skills failed' }
  for (const [folder, row] of [
    ['ready', bot], ['denied', denied], ['vanished', vanished], ['orphan', orphan],
    ['duplicate', duplicate], ['duplicate-stale', { ...duplicate, name: 'Old' }], ['skills-failed', skillsFailed],
  ]) {
    await mkdir(join(base, folder))
    await writeFile(join(base, folder, 'bot.json'), JSON.stringify(row))
  }
  const skills = join(base, 'skills-failed/skills')
  await mkdir(skills)
  const deniedMeta = join(base, 'denied/bot.json')
  const vanishedMeta = join(base, 'vanished/bot.json')
  const abort = new AbortController()
  t.mock.method(fs, 'readFile', async (path, options) => {
    if (path === deniedMeta) {
      if (options.signal === abort.signal) abort.abort()
      throw Object.assign(new Error('private'), { code: 'EACCES', syscall: 'open' })
    }
    if (path === vanishedMeta) await rm(vanishedMeta)
    return readFile(path, options)
  })
  const readdir = fs.readdir
  t.mock.method(fs, 'readdir', (path, options) => {
    if (path === skills) throw Object.assign(new Error('private'), { code: 'EACCES', syscall: 'scandir' })
    return readdir(path, options)
  })

  let roster = [bot, denied, vanished, duplicate, skillsFailed]
  let itemReads = 0
  const invoke = worker(base, async args => {
    if (args[0] === 'list') return { bots: roster }
    itemReads++
    assert.deepEqual(args, ['item', 'list', '--bot', bot.id, '--limit', '50'])
    return { botId: bot.id, items: [item] }
  })
  const profiles = await invoke('profiles')
  assert.equal(profiles.ok, true)
  const { bots, partial, unverifiedBotIds, snapshotId } = profiles.data
  assert.deepEqual(bots, [{ ...bot, role: null }])
  assert.equal(partial, true)
  assert.deepEqual(unverifiedBotIds, [denied.id, vanished.id, skillsFailed.id])
  for (const snapshot of [{ snapshotId }, {}]) {
    assert.equal((await invoke('items', { bot: bot.id, closed: false, ...snapshot })).ok, true)
    for (const row of [denied, vanished, skillsFailed]) {
      assert.deepEqual(await invoke('items', { bot: row.id, closed: false, ...snapshot }),
        { ok: false, error: 'unavailable' })
    }
    for (const row of [orphan, duplicate]) {
      assert.deepEqual(await invoke('items', { bot: row.id, closed: false, ...snapshot }),
        { ok: false, error: 'context' })
    }
  }
  assert.equal(itemReads, 2)
  if (process.platform !== 'win32') {
    const { comunicacao, ...custom } = config
    const installer = await invoke('prepare', { config: custom, selection: { planner: bot.id } })
    assert.equal(installer.ok, true, installer.error)
    assert.deepEqual(await invoke('prepare', { config: custom, selection: { planner: denied.id } }),
      { ok: false, error: 'unavailable' })
  }
  assert.deepEqual(await invoke('profiles', {}, abort.signal), { ok: false, error: 'unavailable' })
  assert.equal(abort.signal.aborted, true)
  assert.equal(await readFile(deniedMeta, 'utf8'), JSON.stringify(denied))
  assert.equal(await readFile(join(base, 'orphan/bot.json'), 'utf8'), JSON.stringify(orphan))

  roster = [bot]
  const recovered = await invoke('profiles')
  assert.deepEqual(recovered.data.unverifiedBotIds, [])
  assert.equal(recovered.data.partial, true)
  await rm(deniedMeta)
  assert.equal((await invoke('profiles')).data.partial, false)
})

test('canceling a roster read stops the request before any item command', async t => {
  const controller = new AbortController()
  const calls = []
  const invoke = worker(await sandbox(t), async (args, signal) => {
    calls.push(args)
    assert.equal(signal, controller.signal)
    controller.abort()
    return { bots: [bot] }
  })
  const request = () => invoke('items', { bot: bot.id, closed: false }, controller.signal)
  assert.equal((await request()).ok, false)
  assert.equal((await request()).ok, false)
  assert.deepEqual(calls, [['list']])
})

test('worker exports all eight profiles over bounded messages in a temporary registry', async t => {
  const base = await sandbox(t)
  const selections = {}
  const bots = []
  for (const role of roles) {
    const dir = join(base, '.orca/bots', role.chave)
    await mkdir(dir, { recursive: true })
    const id = 'local-' + role.chave
    await writeFile(join(dir, 'bot.json'), JSON.stringify({ id, name: role.nome, agent: role.agente }))
    bots.push({ id, name: role.nome, agent: role.agente })
    selections[role.chave] = id
  }
  const invoke = worker(join(base, '.orca/bots'), async () => ({ bots }))
  assert.equal((await invoke('profiles')).data.bots.length, 8)
  const { comunicacao, ...custom } = config
  const result = await invoke('prepare', { config: custom, selection: selections })
  assert.equal(result.ok, true, result.error)
  const { count, size, token } = result.data
  const buffers = []
  for (let index = 0; index < count; index++) {
    const part = await invoke('part', { token, index })
    assert.ok(JSON.stringify(part).length < 1024 * 1024)
    buffers.push(Buffer.from(part.data, 'base64'))
  }
  const bytes = Buffer.concat(buffers)
  assert.equal(bytes.length, size)
  assert.equal((await invoke('part', { token, index: 0 })).error, 'expired')
  const installer = join(base, 'legion.pyz')
  await writeFile(installer, bytes)
  execFileSync('python3', ['-I', '-B', installer, '--extrair', join(base, 'export')])
  for (const role of roles) {
    const soul = await readFile(join(base, 'export', role.chave, 'SOUL.md'), 'utf8')
    assert.ok(soul.startsWith('# ' + role.nome + '\n') && soul.includes(comunicacao))
  }
})
