import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { registerHandlers, bindingsFor } from '../plugin/worker.mjs'
import { registry, root } from '../plugin/orca.mjs'
import { suggest } from '../plugin/equipe.mjs'

const { bots: roles, config } = JSON.parse(await readFile(root + 'config.json', 'utf8'))
const bot = { id: 'lead-1', name: 'Equipe Lead', agent: 'codex', role: 'orchestrator' }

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
  assert.deepEqual(await invoke('prepare', { selection: { planner: bot.id }, config }), { ok: false, error: 'context' })
  assert.deepEqual(calls, Array(2).fill(['list']))
  for (roster of [null, {}, { bots: {} }, { bots: [null] }, new Error('private')]) {
    assert.deepEqual(await invoke('profiles'), { ok: false, error: 'unavailable' })
  }
  assert.equal(await readFile(meta, 'utf8'), JSON.stringify(bot))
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
  const invoke = worker(base, async args => {
    assert.deepEqual(args, ['list'])
    return { bots: roster }
  })
  const profiles = await invoke('profiles')
  assert.equal(profiles.ok, true)
  const { bots, partial, unverifiedBotIds } = profiles.data
  assert.deepEqual(bots, [{ ...bot, role: null }])
  assert.equal(partial, true)
  assert.deepEqual(unverifiedBotIds, [denied.id, vanished.id, skillsFailed.id])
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

test('canceling a roster read stops the request', async t => {
  const controller = new AbortController()
  const calls = []
  const invoke = worker(await sandbox(t), async (args, signal) => {
    calls.push(args)
    assert.equal(signal, controller.signal)
    controller.abort()
    return { bots: [bot] }
  })
  const request = () => invoke('profiles', {}, controller.signal)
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
