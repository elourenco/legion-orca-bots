import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newProfile } from '../plugin/profiles.mjs'
import { registerHandlers } from '../plugin/worker.mjs'

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-platform-test-'))
  const botsFolder = join(folder, 'bots')
  const workspace = join(folder, 'workspace')
  const bot = { id: 'fixture-lead', name: 'Lead local', agent: 'claude' }
  const old = { id: 'fixture-review', name: 'Reviewer local', agent: 'codex' }
  for (const [record, soul] of [[bot, '# Lead local'], [old, '# Origem legada']]) {
    const path = join(botsFolder, record.id)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'bot.json'), JSON.stringify(record))
    await writeFile(join(path, 'SOUL.md'), soul)
  }
  const handlers = new Map(), commands = new Map()
  const cli = [], posts = []
  const roster = [bot, old, { id: 'paired', name: 'Remoto', agent: 'claude', server: 'remote' }]
  let projects = [{ id: 'fixture-project', path: join(workspace, 'repo'), hostId: 'local' }]
  let pendingProjects
  let plugins = [{ pluginKey: 'local.legion', status: 'running' }, { pluginKey: 'other.legion', status: 'idle' }]
  const storage = new Map()
  const worker = registerHandlers({
    panels: { handle: (name, fn) => handlers.set(name, fn), post: (...args) => posts.push(args) },
    commands: { register: (name, fn) => commands.set(name, fn) },
    events: { on: () => ({ dispose() {} }) },
    host: { call: async (command, input) => {
      switch (command) {
        case 'workspace.readContext': return { workspaceId: 'fixture-wt' }
        case 'workspace.list': return { workspaces: [{ id: 'fixture-wt', hostId: 'local', projectId: 'fixture-project' }] }
        case 'project.list': {
          const snapshot = projects
          const wait = pendingProjects
          pendingProjects = undefined
          if (wait) {
            wait.started()
            await wait.released
          }
          return { projects: snapshot }
        }
        case 'storage.get': return { value: storage.get(input.key) }
        case 'storage.set':
          storage.set(input.key, structuredClone(input.value))
          return { ok: true }
        case 'statusBar.update': return { ok: true }
        default: assert.fail('Unexpected host method ' + command)
      }
    } },
  }, {
    base: botsFolder,
    folder: join(folder, 'state'),
    read: async args => {
      assert.deepEqual(args, ['list'])
      return { bots: roster }
    },
    local: async args => {
      cli.push(args)
      if (args.join(' ') === 'plugin list') return { plugins }
      if (args.join(' ') === 'mcp list') return { servers: [{ name: 'Local Fixture' }] }
      if (args.join(' ') === 'plugin open local.legion --panel legion') return {}
      assert.fail('Unexpected CLI call ' + args.join(' '))
    },
  })
  t.after(async () => {
    worker.dispose()
    await rm(folder, { recursive: true, force: true })
  })
  const call = (name, input = {}) => handlers.get(name)(input, { signal: new AbortController().signal })
  const ask = async (name, input) => {
    const reply = await call(name, input)
    assert.equal(reply.ok, true, name + ' returned ' + reply.error)
    return reply.data
  }
  const create = (name, extra) => ask('createDomain', { name, workspace, repos: ['repo'], requestId: randomUUID(), ...extra })
  function deferProjectList() {
    let started, release
    const requested = new Promise(resolve => { started = resolve })
    const released = new Promise(resolve => { release = resolve })
    pendingProjects = { started, released }
    return { requested, release }
  }
  return { bot, old, botsFolder, workspace, ask, call, create, commands, cli, posts, deferProjectList,
    projects: value => { projects = value }, plugins: value => { plugins = value } }
}

test('domínio, rascunho isolado, versões, restauração e idempotência do recibo', async t => {
  const { ask, call, create } = await fixture(t)
  const domain = await create('Atlas')
  const initial = await ask('overview')
  assert.equal(initial.domains[0].id, domain.id)
  assert.deepEqual(initial.domains[0].counts, { running: 0, decisions: 0, blocked: 0, queued: 0, paused: 0 })
  const action = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    patch: { draftProfiles: [newProfile('novo-perfil')] } }
  const saved = await ask('saveDomain', action)
  assert.deepEqual(await ask('saveDomain', action), saved)
  assert.equal(saved.draftProfiles.length, 1)
  assert.equal(saved.profiles.some(profile => profile.id === 'novo-perfil'), false)
  assert.equal((await call('saveDomain', { ...action, requestId: randomUUID() })).error, 'conflict')
  assert.equal((await call('saveDomain', { ...action, patch: { name: 'Outro' } })).error, 'conflict')
  const [old] = await ask('history', { domainId: domain.id, before: saved.revision })
  assert.equal(old.revision, domain.revision)
  assert.deepEqual(await ask('domain', { domainId: domain.id, revision: old.revision }), domain)
  const restore = { domainId: domain.id, revision: saved.revision, selected: old.revision, hash: old.hash, requestId: randomUUID() }
  assert.equal((await call('restoreDomain', { ...restore, hash: 'f'.repeat(64) })).error, 'changed')
  const restored = await ask('restoreDomain', restore)
  assert.equal(restored.revision, saved.revision + 1)
  assert.deepEqual(restored.draftProfiles, [])
  assert.equal(await ask('integrity'), true)
})

test('navegação relê o workspace mesmo com atualização do status anterior em andamento', async t => {
  const { create, commands, projects, posts, deferProjectList } = await fixture(t)
  const domain = await create('Atlas')
  assert.match(await commands.get('status')(), /^Atlas/)
  const held = deferProjectList()
  const refresh = commands.get('status')()
  await held.requested
  projects([{ id: 'fixture-project', path: join(domain.workspace, 'repo'), hostId: 'remote' }])
  const navigate = commands.get('decisions')()
  held.release()
  await refresh
  assert.equal(await navigate, 'Legion')
  assert.equal(posts.at(-1)[1].domainId, null)
})

test('memória usa confirmação por domínio, recusa credenciais e deduplica propostas', async t => {
  const { ask, call, create } = await fixture(t)
  const here = await create('Atlas')
  const other = await create('Outro')
  const input = { domainId: here.id, revision: here.revision, requestId: randomUUID(), profile: 'orchestrator',
    operation: 'propose', content: 'A equipe exige validação de contratos.', origin: 'solicitação local' }
  await ask('memory', input)
  await ask('memory', input)
  const [memory] = await ask('memories', { domainId: here.id })
  assert.equal((await ask('memories', { domainId: here.id })).length, 1)
  assert.equal(memory.approved, 0)
  const approve = { operation: 'approve', id: memory.id, revision: here.revision, requestId: randomUUID(), domainId: here.id }
  assert.equal((await call('memory', { ...approve, domainId: other.id })).ok, false)
  await ask('memory', approve)
  assert.equal((await ask('memories', { domainId: here.id }))[0].approved, 1)
  assert.deepEqual(await ask('memories', { domainId: other.id }), [])
  assert.equal((await call('memory', { ...input, requestId: randomUUID(), content: 'ghp_' + 'x'.repeat(36) })).ok, false)
  assert.equal((await call('skillRead', { domainId: here.id, name: '../../config' })).ok, false)
  assert.equal((await call('saveDomain', { domainId: here.id, revision: here.revision, requestId: randomUUID(),
    patch: { skillOverrides: JSON.parse('{"__proto__":"# Unsafe"}') } })).ok, false)
})

test('migração prende o hash à origem local e recusa symlinks, bots remotos e bootstrap sem vínculo', async t => {
  const { ask, call, create, old, botsFolder, workspace } = await fixture(t)
  const domain = await create('Atlas')
  const draft = { id: '', revision: 0, fields: { scope: 'single', grupo: 'Legado', workspace, ui: 'repo' },
    selection: { reviewer: old.id } }
  const savedDraft = await ask('saveDraft', draft)
  assert.deepEqual(await ask('saveDraft', draft), savedDraft)
  assert.deepEqual(await ask('drafts'), [savedDraft])
  const base = { domainId: domain.id, revision: domain.revision }
  assert.equal((await call('bootstrapPreview', base)).ok, false)
  assert.equal((await call('prepareBootstrap', base)).ok, false)
  assert.equal((await call('previewLegacy', { ...base, selection: { reviewer: 'paired' } })).error, 'binding')
  const selected = { ...base, selection: { reviewer: old.id } }
  const preview = await ask('previewLegacy', selected)
  assert.equal(preview.changes[0].afterSoul, '# Origem legada')
  const soul = join(botsFolder, old.id, 'SOUL.md')
  const importRequest = { ...selected, hash: preview.hash, requestId: randomUUID() }
  await writeFile(soul, '# Alteração concorrente')
  assert.equal((await call('importLegacy', importRequest)).error, 'changed')
  await rm(soul)
  await symlink(join(botsFolder, 'fixture-lead', 'SOUL.md'), soul)
  assert.equal((await call('previewLegacy', selected)).ok, false)
  await rm(soul)
  await writeFile(soul, '# Origem legada')
  const updatedPreview = await ask('previewLegacy', selected)
  const updated = await ask('importLegacy', { ...importRequest, hash: updatedPreview.hash })
  assert.equal(updated.profiles.find(profile => profile.id === 'reviewer').soul, '# Origem legada')
  assert.equal(await readFile(soul, 'utf8'), '# Origem legada')
})

test('execuções não cruzam domínios e o status só abre a instalação local inequívoca', async t => {
  const { ask, call, create, bot, commands, cli, posts, plugins, projects } = await fixture(t)
  const domain = await create('Atlas', { botId: bot.id })
  const start = { domainId: domain.id, revision: domain.revision, requestId: randomUUID(),
    demand: { title: 'Analisar escopo', stage: 'consulta', repos: ['repo'] } }
  assert.equal((await call('createDomain', { name: 'Outra', workspace: domain.workspace, repos: ['repo'],
    requestId: randomUUID(), botId: bot.id })).error, 'binding')
  const job = await ask('start', start)
  assert.deepEqual(await ask('start', start), job)
  const view = await ask('overview')
  assert.equal(view.active, domain.id)
  assert.equal(view.domains[0].counts.queued, 1)
  assert.equal(await commands.get('decisions')(), 'Legion')
  assert.deepEqual(cli.at(-1), ['plugin', 'open', 'local.legion', '--panel', 'legion'])
  assert.equal(posts.at(-1)[1].view, 'decisions')
  assert.equal(posts.at(-1)[1].domainId, domain.id)
  plugins([{ pluginKey: 'local.legion', status: 'running' }, { pluginKey: 'elourenco.legion', status: 'running' }])
  assert.match(await commands.get('flow')(), /Abra Legion na lateral/)
  assert.deepEqual(cli.at(-1), ['plugin', 'list'])
  projects([{ id: 'fixture-project', path: join(domain.workspace, 'repo'), hostId: 'remote' }])
  assert.equal((await ask('overview')).active ?? null, null)
  const other = await create('Outro')
  assert.equal((await call('delivery', { domainId: other.id, jobId: job.id })).ok, false)
  const paused = { domainId: domain.id, jobId: job.id, version: job.version, type: 'pause', requestId: randomUUID() }
  const pauseResult = await ask('action', paused)
  assert.deepEqual(await ask('action', paused), pauseResult)
  assert.equal((await call('action', { ...paused, requestId: randomUUID() })).error, 'conflict')
  const delivery = await ask('deliveries', { domainId: domain.id })
  assert.equal(delivery.totals.paused, 1)
  assert.equal(delivery.totals.queued, 0)
})
