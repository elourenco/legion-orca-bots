import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import activate, { bindingsFor } from '../plugin/worker.mjs'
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
  await register('different-folder', bot)
  await register('malformed', { ...bot, id: '--help' })
  await register('invalid', null)
  await symlink(join(base, 'different-folder'), join(base, 'alias'), 'dir')
  const skill = join(base, 'different-folder/skills/legion-orchestrator')
  await mkdir(skill, { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), '')
  assert.deepEqual(await registry(roles, base), [bot])
  assert.deepEqual(await registry(roles, base, 'nonexistent'), [])
  await register('duplicate', bot)
  assert.deepEqual(await registry(roles, base), [])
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

test('worker exports all eight profiles over bounded messages in a temporary HOME', async t => {
  const base = await sandbox(t)
  const selections = {}
  for (const role of roles) {
    const dir = join(base, '.orca/bots', role.chave)
    await mkdir(dir, { recursive: true })
    const id = 'local-' + role.chave
    await writeFile(join(dir, 'bot.json'), JSON.stringify({ id, name: role.nome, agent: role.agente }))
    selections[role.chave] = id
  }
  const prior = process.env.HOME
  process.env.HOME = base
  t.after(() => { if (prior === undefined) delete process.env.HOME; else process.env.HOME = prior })
  const handlers = new Map()
  activate({ panels: { handle: (name, fn) => handlers.set(name, fn) } })
  const invoke = (name, input) => handlers.get(name)(input, { signal: new AbortController().signal })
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
