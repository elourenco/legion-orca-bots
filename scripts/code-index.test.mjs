import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { changeGraph, codeIndexFor, graphHome, graphList, graphSnapshot, graphState, intervals, programPath, retryAt, saveGraphState, teamFolder } from '../plugin/code-index.mjs'
import { codegraph, consultSource, createCodeIndexer, mirrorProject } from '../plugin/code-indexer.mjs'
import { projectFacts, projectNotes } from '../plugin/code-index-facts.mjs'
import { botCommand, botConnection, registerCodeIndex } from '../plugin/code-index-panel.mjs'
import { newDomain, updateDomain } from '../plugin/domains.mjs'
import { DatabaseSync } from 'node:sqlite'
import { choicesView, graphView, projectView, headline, projectIcon, projectStatus, shortNames, stackTags } from '../plugin/graph.mjs'
import { codeIndexFindings } from '../plugin/doctor-host.mjs'
import { codeIndexRules } from '../plugin/providers.mjs'
import { Store } from '../plugin/store.mjs'
import { selectedRepositoryTargets } from '../plugin/targets.mjs'

const exec = promisify(execFile)
const git = (root, ...args) => exec('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args])
async function repository(base, name) {
  const root = join(base, name)
  await mkdir(join(root, 'src'), { recursive: true })
  await git(root, 'init', '-q', '-b', 'main')
  await writeFile(join(root, 'src/a.ts'), `export const ${name} = 1\n`)
  await writeFile(join(root, '.gitignore'), 'node_modules\n')
  await git(root, 'add', '.')
  await git(root, 'commit', '-qm', 'base')
  return { id: 'orca-' + name, name, path: root, hostId: 'local' }
}

// Um CodeGraph de mentira: indexa as pastas que encontra e anota o que foi pedido.
function fake(base) {
  const calls = [], indexes = new Map()
  const read = async folder => (await readdir(folder)).filter(name => name !== '.codegraph').sort()
  const build = kind => async folder => {
    calls.push([kind, await read(folder)])
    if (tool.fail) { const error = tool.fail(kind, await read(folder)); if (error) throw error }
    await mkdir(join(folder, '.codegraph'), { recursive: true })
    await writeFile(join(folder, '.codegraph/codegraph.db'), '')
    indexes.set(folder, await read(folder))
  }
  const tool = { calls, ready: true, program: programPath(base), installed: async () => tool.ready, init: build('init'), index: build('index'), sync: build('sync'),
    status: async folder => ({ initialized: true, projectPath: folder, version: '1.6.7', dbSizeBytes: 10, fileCount: indexes.get(folder)?.length ?? 0, index: { state: 'complete', reindexRecommended: false, ...tool.health?.() } }) }
  return tool
}

async function setup(t, names = ['app', 'bff', 'admin'], extra = []) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'legion-graph-')))
  const work = join(base, 'work'), folder = join(base, 'legion')
  await mkdir(work)
  const projects = [], outside = []
  for (const name of names) projects.push(await repository(work, name))
  for (const name of extra) outside.push(await repository(work, name))
  const store = new Store(folder)
  t.after(async () => { store.close(); await rm(base, { recursive: true, force: true }) })
  const targets = await selectedRepositoryTargets(projects)
  const create = async (name, list = targets, bot = { id: randomUUID(), name: 'Bot ' + name, agent: 'claude' }) => store.saveDomain(await newDomain({ name, targets: list }, bot), randomUUID())
  const domain = await create('Equipe')
  const tool = fake(graphHome(store))
  let clock = Date.now()
  const links = []
  const indexer = createCodeIndexer(() => store, { tool, interval: 1e9, now: () => clock,
    settle: () => ({}), connect: async (team, value) => { links.push(['connect', team.id, value.folder]); return { state: 'connected', owned: true, bot: team.botId } },
    disconnect: async bot => { links.push(['disconnect', bot.id]) } })
  t.after(() => indexer.dispose())
  const key = name => targets.find(row => row.alias === name).key
  const states = () => Object.fromEntries(graphSnapshot(store, store.domain(domain.id)).projects.map(row => [row.folder, row.state]))
  return { base, work, store, domain, targets, tool, indexer, links, key, states, create, projects, outside, advance: ms => { clock += ms }, home: teamFolder(graphHome(store), domain.id) }
}

test('equipe existente aparece listada e desligada, sem instalar, indexar ou gravar nada', async t => {
  const { store, domain, tool, indexer, states } = await setup(t)
  const list = graphList(store, domain)
  assert.equal(list.decided, false)
  assert.equal(list.interval, intervals.default)
  assert.deepEqual(states(), { app: 'off', bff: 'off', admin: 'off' })
  await indexer.tick()
  assert.deepEqual(tool.calls, [])
  assert.equal(existsSync(graphHome(store)), false)
  assert.equal(codeIndexFor(store, domain), null)
  assert.equal(store.flag('codeIndex:' + domain.id, null), null)
})

test('a fila segue a ordem das chaves e o primeiro já fica disponível', async t => {
  const { store, domain, tool, indexer, key, states, links, home } = await setup(t)
  changeGraph(store, domain, { action: 'on', key: key('bff') })
  changeGraph(store, domain, { action: 'on', key: key('app') })
  assert.deepEqual(states(), { app: 'queued', bff: 'queued', admin: 'off' })
  assert.deepEqual(graphSnapshot(store, domain).projects.map(row => row.position), [2, 1, 0])
  await indexer.tick()
  assert.deepEqual(tool.calls, [['init', ['bff']], ['index', ['app', 'bff']]])
  assert.deepEqual(states(), { app: 'ready', bff: 'ready', admin: 'off' })
  assert.deepEqual(links, [['connect', domain.id, home]])
  const index = codeIndexFor(store, domain)
  assert.equal(index.path, home)
  assert.match(await readFile(index.command, 'utf8'), /^#!\/bin\/sh/)
  assert.deepEqual(index.projects.map(row => [row.folder, row.branch, row.commit.length]), [['bff', 'main', 40], ['app', 'main', 40]])
  // Dentro do intervalo nada roda, mas um comando apagado volta.
  await rm(index.command)
  await indexer.tick()
  assert.equal(existsSync(index.command), true)
  assert.equal(tool.calls.length, 2)
})

test('sincroniza quando o intervalo vence, só se algo mudou, e o projeto original fica intacto', async t => {
  const { store, domain, tool, indexer, key, advance, work, home } = await setup(t)
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  const before = (await git(join(work, 'app'), 'status', '--porcelain')).stdout
  advance(16 * 60 * 1000)
  await indexer.tick()
  assert.equal(tool.calls.length, 1)
  await writeFile(join(work, 'app/src/novo.ts'), 'export const novo = 1\n')
  // O computador dormiu por horas: ao voltar, uma sincronização basta.
  advance(8 * 60 * 60 * 1000)
  await indexer.tick()
  assert.deepEqual(tool.calls.slice(1), [['sync', ['app']]])
  assert.equal(await readFile(join(home, 'app/src/novo.ts'), 'utf8'), 'export const novo = 1\n')
  assert.equal(before, '')
  assert.deepEqual((await readdir(join(work, 'app'))).sort(), ['.git', '.gitignore', 'src'])
  assert.throws(() => changeGraph(store, domain, { action: 'interval', value: 1 }), /setup/)
  changeGraph(store, domain, { action: 'interval', value: 5 })
  assert.equal(graphList(store, domain).interval, 5)
})

test('desligar tira do índice; remover some da lista; desligar tudo limpa a pasta e o bot', async t => {
  const { store, domain, tool, indexer, key, states, links, home, work } = await setup(t)
  for (const name of ['app', 'bff', 'admin']) changeGraph(store, domain, { action: 'on', key: key(name) })
  await indexer.tick()
  changeGraph(store, domain, { action: 'off', key: key('bff') })
  await indexer.tick()
  assert.deepEqual(tool.calls.at(-1), ['index', ['admin', 'app']])
  assert.deepEqual(states(), { app: 'ready', bff: 'off', admin: 'ready' })
  changeGraph(store, domain, { action: 'remove', key: key('admin') })
  await indexer.tick()
  assert.deepEqual(states(), { app: 'ready', bff: 'off' })
  assert.equal(existsSync(join(home, 'admin')), false)
  assert.equal(existsSync(join(work, 'admin/src/a.ts')), true)
  changeGraph(store, domain, { action: 'off', key: key('app') })
  await indexer.tick()
  assert.equal(existsSync(home), false)
  assert.deepEqual(await readdir(join(graphHome(store), 'bin')), [])
  assert.deepEqual(links.at(-1), ['disconnect', domain.botId])
  assert.equal(codeIndexFor(store, domain), null)
})

test('projeto de fora entra só para consulta e não muda a equipe', async t => {
  const { store, domain, indexer, states, outside } = await setup(t, ['app'], ['docs'])
  const targets = await selectedRepositoryTargets(outside)
  changeGraph(store, domain, { action: 'add', targets })
  await indexer.tick()
  assert.deepEqual(states(), { app: 'off', docs: 'ready' })
  assert.equal(graphSnapshot(store, domain).projects.find(row => row.folder === 'docs').member, false)
  assert.deepEqual(store.domain(domain.id), domain)
  changeGraph(store, domain, { action: 'remove', key: targets[0].key })
  assert.deepEqual(states(), { app: 'off' })
})

test('projeto novo entra ligado na equipe que já usa o Graph e desligado na que não usa', async t => {
  const { store, domain, targets, projects, outside, key, states } = await setup(t, ['app'], ['novo'])
  const more = await selectedRepositoryTargets([...projects, ...outside])
  const next = store.saveDomain(updateDomain(domain, { targets: more }), randomUUID())
  assert.deepEqual(states(), { app: 'off', novo: 'off' })
  changeGraph(store, next, { action: 'on', key: key('app') })
  assert.deepEqual(states(), { app: 'queued', novo: 'off' })
  const alone = store.saveDomain(updateDomain(next, { targets }), randomUUID())
  changeGraph(store, alone, { action: 'interval', value: 30 })
  store.saveDomain(updateDomain(alone, { targets: more }), randomUUID())
  assert.deepEqual(states(), { app: 'queued', novo: 'queued' })
})

test('o setup decide só pela equipe que ainda não decidiu', async t => {
  const { store, domain, states } = await setup(t)
  assert.equal(changeGraph(store, domain, { action: 'setup', on: true }), true)
  assert.deepEqual(states(), { app: 'queued', bff: 'queued', admin: 'queued' })
  assert.equal(changeGraph(store, domain, { action: 'setup', on: false }), false)
  assert.deepEqual(states(), { app: 'queued', bff: 'queued', admin: 'queued' })
})

test('uma falha não trava a fila, espera cada vez mais e volta com tentar de novo', async t => {
  const { store, domain, tool, indexer, key, states, advance } = await setup(t)
  tool.fail = (kind, folders) => folders.includes('bff') ? new Error('quebrou') : null
  for (const name of ['app', 'bff', 'admin']) changeGraph(store, domain, { action: 'on', key: key(name) })
  await indexer.tick()
  assert.deepEqual(states(), { app: 'ready', bff: 'error', admin: 'ready' })
  const row = graphState(store, domain.id).projects[key('bff')]
  assert.equal(retryAt(row) - row.failedAt, 60 * 1000)
  tool.fail = null
  const calls = tool.calls.length
  await indexer.tick()
  assert.equal(states().bff, 'error')
  assert.ok(tool.calls.length >= calls)
  await indexer.force(domain.id)
  assert.deepEqual(states(), { app: 'ready', bff: 'ready', admin: 'ready' })
  advance(1)
})

test('projeto que mudou de pasta fica pendente sem parar os outros', async t => {
  const { store, domain, indexer, key, states, work } = await setup(t)
  await rename(join(work, 'bff'), join(work, 'outro'))
  for (const name of ['bff', 'app']) changeGraph(store, domain, { action: 'on', key: key(name) })
  await indexer.tick()
  assert.deepEqual(states(), { app: 'ready', bff: 'error', admin: 'off' })
  assert.equal(graphSnapshot(store, domain).projects.find(row => row.folder === 'bff').error, 'binding')
})

test('trava de outro processo não conta como falha, e a fila continua de onde parou', async t => {
  const { store, domain, tool, indexer, key, states } = await setup(t)
  const busy = Object.assign(new Error('busy'))
  tool.fail = () => busy
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  assert.equal(states().app, 'queued')
  tool.fail = null
  // Um Orca que fechou no meio deixa o registro de um processo que não existe mais.
  saveGraphState(store, domain.id, { running: { key: key('app'), step: 'indexing', pid: 2 ** 30, at: Date.now() } })
  assert.equal(states().app, 'queued')
  await indexer.tick()
  assert.equal(states().app, 'ready')
})

test('índice incompleto é refeito uma vez por versão e não é oferecido se continuar assim', async t => {
  const { store, domain, tool, indexer, key, states } = await setup(t, ['app'])
  let partial = 1
  tool.health = () => ({ state: partial-- > 0 ? 'partial' : 'complete' })
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  assert.deepEqual(tool.calls.map(row => row[0]), ['init', 'index'])
  assert.equal(states().app, 'ready')
})

test('duas equipes com o mesmo projeto têm índices separados, e excluir uma leva só o dela', async t => {
  const { store, domain, indexer, key, create, home, links } = await setup(t)
  const other = await create('Outra')
  changeGraph(store, domain, { action: 'on', key: key('app') })
  changeGraph(store, other, { action: 'on', key: key('app') })
  changeGraph(store, other, { action: 'on', key: key('bff') })
  await indexer.tick()
  const second = teamFolder(graphHome(store), other.id)
  assert.deepEqual((await readdir(home)).sort(), ['.codegraph', 'app'])
  assert.deepEqual((await readdir(second)).sort(), ['.codegraph', 'app', 'bff'])
  store.deleteDomain({ id: other.id, revision: other.revision, requestId: randomUUID() })
  await indexer.tick()
  assert.equal(existsSync(second), false)
  assert.equal(existsSync(home), true)
  assert.deepEqual(links.at(-1), ['disconnect', other.botId])
})

test('sem o CodeGraph instalado a fila espera', async t => {
  const { store, domain, tool, indexer, key, states } = await setup(t)
  tool.ready = false
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  assert.equal(states().app, 'queued')
  assert.equal(existsSync(graphHome(store)), false)
})

test('o espelho traz só código versionado ou novo, acompanha mudanças e nunca grava no projeto', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'legion-mirror-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const { path: root } = await repository(base, 'app')
  await mkdir(join(root, 'node_modules/x'), { recursive: true })
  await mkdir(join(root, 'src/telas [id]'))
  await writeFile(join(root, 'node_modules/x/i.js'), 'x')
  await writeFile(join(root, '.env'), 'A=1')
  await writeFile(join(root, 'logo.png'), 'x')
  await writeFile(join(root, '-p.ts'), 'x')
  await writeFile(join(root, 'src/telas [id]/é.tsx'), 'x')
  await writeFile(join(base, 'fora.ts'), 'segredo')
  await symlink(join(base, 'fora.ts'), join(root, 'src/link.ts'))
  const folder = join(base, 'espelho')
  const files = async () => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(row => row.isFile()).map(row => join(row.parentPath, row.name).slice(folder.length + 1).normalize('NFC')).sort()
  assert.deepEqual(await mirrorProject(root, folder), { changed: 4, files: 4 })
  assert.deepEqual(await files(), ['-p.ts', '.gitignore', 'src/a.ts', 'src/telas [id]/é.tsx'])
  assert.equal((await mirrorProject(root, folder)).changed, 0)
  // Um arquivo vira pasta e uma pasta vira arquivo.
  await rm(join(root, 'src/a.ts'))
  await mkdir(join(root, 'src/a.ts'))
  await writeFile(join(root, 'src/a.ts/b.ts'), 'b')
  await rm(join(root, 'src/telas [id]'), { recursive: true })
  await writeFile(join(root, 'src/telas [id]'), 'agora é arquivo')
  await mirrorProject(root, folder)
  assert.deepEqual(await files(), ['-p.ts', '.gitignore', 'src/a.ts/b.ts', 'src/telas [id]'])
  await writeFile(join(folder, 'src/a.ts/b.ts'), 'mexido no espelho')
  assert.equal(await readFile(join(root, 'src/a.ts/b.ts'), 'utf8'), 'b')
})

test('uma pasta trocada por link não é seguida ao apagar', async t => {
  const { store, domain, indexer, key, home, work } = await setup(t, ['app', 'bff'])
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  await rm(home, { recursive: true })
  await symlink(join(work, 'bff'), home)
  changeGraph(store, domain, { action: 'off', key: key('app') })
  await indexer.tick()
  assert.equal((await lstat(join(work, 'bff/src/a.ts'))).isFile(), true)
})

test('o executável roda sem telemetria nem segredos, e a falha vira um motivo curto', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'legion-cg-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const program = join(base, 'codegraph')
  await writeFile(program, `#!/bin/sh
[ "$1" = sync ] && { echo "Failed to sync: could not acquire the file lock; retry when ready" >&2; exit 1; }
[ "$1" = index ] && { echo "Failed to index: disco cheio" >&2; exit 1; }
printf '{"args":"%s","telemetry":"%s","token":"%s","ceiling":"%s"}' "$*" "$CODEGRAPH_TELEMETRY" "$GITHUB_TOKEN" "$GIT_CEILING_DIRECTORIES"
`, { mode: 0o755 })
  const tool = codegraph(base, { program, environment: async () => ({ PATH: process.env.PATH, GITHUB_TOKEN: 'x' }) })
  assert.deepEqual(await tool.status('/pasta com espaço'), { args: 'status /pasta com espaço --json', telemetry: '0', token: '', ceiling: join(base, 'teams') })
  await assert.rejects(tool.sync('/x'), error => error.detail === 'busy')
  await assert.rejects(tool.index('/x'), error => /disco cheio/.test(error.detail))
  const missing = codegraph(base, { program, environment: async () => ({ PATH: '/nada' }) })
  await assert.rejects(missing.install(), error => error.detail === 'npm')
})

test('a aba lista, adiciona do Orca, remove e devolve, e avisa só até ser aberta', async t => {
  const { store, domain, tool, projects, outside } = await setup(t, ['app', 'bff'], ['docs'])
  const handlers = new Map(), posts = []
  const rows = [...projects, ...outside].map(row => ({ ...row, groupId: 'atlas' }))
  const read = async args => {
    if (args[0] === 'repo') return { repos: rows.map(({ id, path }) => ({ id: 'repo-' + id, path, kind: 'git', hostId: 'local', displayName: id.slice(5) })) }
    if (args[0] === 'project') return { projects: rows.map(({ id }) => ({ id, hostId: 'local', sourceRepoIds: ['repo-' + id] })) }
    if (args[1] === 'tools' && args[2] === '--bot') return { own: [], inherited: [] }
    return {}
  }
  const host = { call: async name => name === 'project.list' ? { projects: rows.map(row => ({ ...row, kind: 'git' })) } : name === 'workspace.list' ? { workspaces: [] } : {} }
  const panel = registerCodeIndex({ handle: (name, fn) => handlers.set(name, fn), host, store: () => store, read, post: (...args) => posts.push(args), tool, settle: () => ({}) })
  t.after(() => panel.dispose())
  const ask = (name, input = {}) => handlers.get(name)({ domainId: domain.id, ...input }, new AbortController().signal)
  assert.equal(panel.fresh(), true)
  await ask('graphSeen')
  assert.equal(panel.fresh(), false)
  const first = await ask('graph')
  assert.deepEqual(first.projects.map(row => [row.folder, row.on, row.state]), [['app', false, 'off'], ['bff', false, 'off']])
  assert.match(first.program.command, /@colbymchenry\/codegraph@1\.6\.7$/)
  const { projects: free } = await ask('graphChoices')
  assert.deepEqual(free.map(row => [row.name, row.listed]), [['app', true], ['bff', true], ['docs', false]])
  const added = await ask('graphSet', { action: 'add', projectIds: [free.find(row => !row.listed).id] })
  assert.deepEqual(added.projects.map(row => [row.folder, row.on, row.member]), [['app', false, true], ['bff', false, true], ['docs', true, false]])
  await panel.indexer.tick()
  assert.equal((await ask('graph')).projects.at(-1).state, 'ready')
  await ask('graphSet', { action: 'remove', key: first.projects[1].key })
  const again = (await ask('graphChoices')).projects.filter(row => !row.listed)
  assert.deepEqual(again.map(row => row.name), ['bff'])
  // Um projeto da equipe que volta não vira "só consulta".
  const back = await ask('graphSet', { action: 'add', projectIds: [again[0].id] })
  assert.equal(back.projects.find(row => row.folder === 'bff').member, true)
  await assert.rejects(ask('graphSet', { action: 'add', projectIds: ['nada'] }), /changed/)
  assert.ok(posts.some(([name]) => name === 'graph'))
  assert.ok(store.auditTrail(domain.id).some(row => row.action === 'graph:add'))
})

test('a instalação só roda a pedido, e a falha fica à vista', async t => {
  const { store, domain, tool } = await setup(t, ['app'])
  const handlers = new Map()
  let asked = 0
  Object.assign(tool, { ready: false, install: async () => { asked++; throw Object.assign(new Error('codeIndex'), { detail: 'npm' }) } })
  const panel = registerCodeIndex({ handle: (name, fn) => handlers.set(name, fn), store: () => store, read: async () => ({}), tool })
  t.after(() => panel.dispose())
  const ask = (name, input = {}) => handlers.get(name)({ domainId: domain.id, ...input }, new AbortController().signal)
  await ask('graphSet', { action: 'setup', on: true })
  await panel.indexer.tick()
  assert.equal(asked, 0)
  assert.equal((await ask('graphInstall')).program.installing, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal((await ask('graph')).program.error, 'npm')
  assert.equal(asked, 1)
})

test('o bot recebe a ferramenta apontada para o índice da equipe e a do usuário é preservada', async () => {
  const calls = []
  let own = []
  const link = botConnection(async args => {
    calls.push(args)
    if (args[2] === 'add') own = [{ name: 'codegraph', command: args[3] }]
    if (args[2] === 'rm') own = []
    return { own, inherited: [] }
  })
  const value = { program: '/pasta com espaço/codegraph', folder: '/legion/teams/x' }
  assert.deepEqual(await link.connect({ botId: 'b1' }, value), { state: 'connected', owned: true })
  assert.deepEqual(calls[1], ['bot', 'tools', 'add', botCommand(value), '--name', 'codegraph', '--bot', 'b1'])
  assert.match(botCommand(value), /"\/pasta com espaço\/codegraph" serve --mcp --path "\/legion\/teams\/x" --no-watch --no-telemetry$/)
  assert.deepEqual(await link.connect({ botId: 'b1' }, value), { state: 'connected', owned: true })
  await link.disconnect({ id: 'b1' })
  assert.deepEqual(own, [])
  own = [{ name: 'CodeGraph', command: 'codegraph serve --mcp' }]
  assert.deepEqual(await link.connect({ botId: 'b1' }, value), { state: 'connected', owned: false })
})

test('uma falha preserva o índice bom; só um banco corrompido recomeça do zero', async t => {
  const { store, domain, tool, indexer, key, states } = await setup(t)
  changeGraph(store, domain, { action: 'on', key: key('app') })
  await indexer.tick()
  tool.fail = () => Object.assign(new Error('codeIndex'), { detail: 'failed' })
  changeGraph(store, domain, { action: 'on', key: key('bff') })
  await indexer.tick()
  assert.deepEqual(tool.calls.map(row => row[0]), ['init', 'index'])
  assert.equal(codeIndexFor(store, domain).projects.length, 1)
  let first = true
  tool.fail = kind => kind === 'index' && first ? (first = false, new Error('malformed')) : null
  await indexer.force(domain.id)
  assert.deepEqual(tool.calls.slice(2).map(row => row[0]), ['index', 'init'])
  assert.deepEqual(states(), { app: 'ready', bff: 'ready', admin: 'off' })
})

test('o comando dos agentes só consulta e não troca de índice', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "legion-consulta d'agua-")))
  t.after(() => rm(base, { recursive: true, force: true }))
  const program = join(base, 'codegraph'), command = join(base, 'consulta')
  await writeFile(program, '#!/bin/sh\nfor a in "$@"; do printf "[%s]" "$a"; done; printf "%s" "$CODEGRAPH_TELEMETRY"\n', { mode: 0o755 })
  await writeFile(command, consultSource(base, program, join(base, 'teams/x')), { mode: 0o755 })
  assert.equal((await exec(command, ['explore', 'quem chama $(id) "isto"'])).stdout, `[explore][-p][${join(base, 'teams/x')}][quem chama $(id) "isto"]0`)
  for (const args of [['sync'], ['index'], ['uninit', '--force'], ['install'], [], ['query', 'x', '-p', '/outra'], ['query', '--path=/outra', 'x']])
    await assert.rejects(exec(command, args), error => error.code === 64)
})

test('o briefing aponta a worktree da etapa, avisa da branch e autoriza só a consulta', () => {
  const index = { command: '/l/bin/x', at: Date.now() - 4 * 60000, own: '/w/bff', base: 'refs/remotes/origin/main',
    projects: [{ folder: 'app', root: '/w/app', branch: 'develop', commit: 'a'.repeat(40) }, { folder: 'bff', root: '/w/bff', branch: 'trabalho', commit: 'b'.repeat(40) }] }
  const text = codeIndexRules(index, { workspace: '/wt/bff', write: false })
  assert.match(text, /"\/l\/bin\/x" explore/)
  assert.match(text, /app: só leitura, em \/w\/app \(indexado da branch develop, commit aaaaaaaaa\)/)
  assert.match(text, /bff: abra os arquivos em \/wt\/bff/)
  assert.match(text, /4 min atrás/)
  assert.match(text, /A entrega parte de main, e o índice é da branch trabalho/)
  assert.doesNotMatch(codeIndexRules({ ...index, base: 'refs/heads/trabalho' }, { workspace: '/wt/bff', write: true }), /A entrega parte/)
})

test('o diagnóstico só fala do Graph para quem o usa', async t => {
  const { store, domain, key, indexer } = await setup(t)
  const ids = (installed, now) => codeIndexFindings(domain, { snapshot: graphSnapshot(store, domain), installed, now }).map(row => row.id)
  assert.deepEqual(ids(false), [])
  changeGraph(store, domain, { action: 'on', key: key('app') })
  assert.deepEqual(ids(false), ['graph.missing'])
  await indexer.tick()
  assert.deepEqual(ids(true), [])
  assert.deepEqual(ids(true, Date.now() + 46 * 60000), ['graph.stale'])
})

test('a tela escapa nomes, distingue iniciais e resume o estado', () => {
  assert.deepEqual(shortNames(['atlas-app', 'atlas-api', 'atlas-bff']), ['AP', 'AI', 'BF'])
  assert.deepEqual(shortNames(['site', 'Painel Novo']), ['SI', 'PN'])
  assert.deepEqual(stackTags(['react', 'react-native', 'typescript', 'node']), [{ key: 'react-native', label: 'React Native' }, { key: 'typescript', label: 'TypeScript' }])
  // Uma API com modelos de e-mail em React continua sendo um servidor.
  const api = ['backend', 'bun', 'docker', 'frontend', 'react', 'typescript']
  assert.equal(projectIcon(api), 'server')
  assert.deepEqual(stackTags(api).map(row => row.label), ['TypeScript', 'Bun', 'Docker'])
  assert.equal(projectIcon(['frontend', 'react']), 'layout')
  const row = { key: 'k', name: '<img src=x>', folder: 'x', member: false, on: true, state: 'queued', position: 2, tags: [], files: 0, at: null, error: null }
  const view = { projects: [row], running: null, interval: 15, index: null, error: null, bot: null, program: { installed: false, installing: false, error: null, version: '1.6.7', command: '' } }
  const html = graphView(view, { name: 'Atlas' })
  assert.doesNotMatch(html, /<img src=x>/)
  assert.match(html, /Falta instalar o CodeGraph/)
  assert.equal(projectStatus(row, null), 'Na fila · 2º')
  assert.equal(headline({ ...view, projects: [{ ...row, on: false, state: 'off' }] }).title, 'Escolha o que entra no Graph')
  assert.equal(projectStatus({ ...row, state: 'error', error: 'binding' }), 'A pasta do projeto mudou ou não é mais o mesmo repositório. Confira o projeto no Orca.')
})

test('desligar e religar troca o índice pelo anterior e só confere o que mudou', async t => {
  const { store, domain, tool, indexer, key, states, work, home } = await setup(t)
  for (const name of ['app', 'bff']) changeGraph(store, domain, { action: 'on', key: key(name) })
  await indexer.tick()
  const flip = async (action, name) => { const from = tool.calls.length; changeGraph(store, domain, { action, key: key(name) }); await indexer.tick(); return tool.calls.slice(from) }
  // O conjunto anterior, só com o app, também está guardado.
  assert.deepEqual(await flip('off', 'bff'), [['sync', ['app']]])
  await writeFile(join(work, 'bff/src/a.ts'), 'mudou enquanto estava fora')
  assert.deepEqual(await flip('on', 'bff'), [['sync', ['app', 'bff']]])
  assert.equal(await readFile(join(home, 'bff/src/a.ts'), 'utf8'), 'mudou enquanto estava fora')
  assert.deepEqual(await flip('off', 'bff'), [['sync', ['app']]])
  assert.deepEqual(await flip('on', 'bff'), [['sync', ['app', 'bff']]])
  // Uma lista nova não tem versão guardada.
  assert.deepEqual(await flip('on', 'admin'), [['index', ['admin', 'app', 'bff']]])
  // Com o servidor do bot aberto, o arquivo não é trocado por baixo dele.
  await writeFile(join(home, '.codegraph/daemon.pid'), JSON.stringify({ pid: process.pid }))
  assert.deepEqual(await flip('off', 'admin'), [['index', ['app', 'bff']]])
  // Se a versão guardada não servir, a indexação completa assume.
  await rm(join(home, '.codegraph/daemon.pid'))
  await flip('on', 'admin')
  tool.fail = kind => kind === 'sync' ? new Error('malformed') : null
  assert.deepEqual((await flip('off', 'admin')).map(row => row[0]), ['sync', 'index'])
  assert.deepEqual(states(), { app: 'ready', bff: 'ready', admin: 'off' })
})

test('o modal esconde quem está na lista, mostra quem saiu e mantém o nome do grupo', () => {
  const row = (name, groupId, listed) => ({ id: name, name, groupId, root: '/w/' + (groupId ?? 'x') + '/' + name, listed })
  const choices = { status: 'ok', projects: [row('app', 'Atlas', true), row('bff', 'Atlas', false), row('site', 'Boreal', false), row('vitral', 'Boreal', true), row('solto', null, false)] }
  const html = choicesView(choices)
  assert.doesNotMatch(html, /<span>app<\/span>|<span>vitral<\/span>/)
  assert.match(html, /<h3>Atlas<\/h3>[\s\S]*<span>bff<\/span>[\s\S]*<h3>Boreal<\/h3>[\s\S]*<span>site<\/span>/)
  assert.match(choicesView({ ...choices, projects: choices.projects.map(item => ({ ...item, listed: item.name !== 'app' })) }), /<span>app<\/span>/)
  assert.match(choicesView({ ...choices, projects: choices.projects.map(item => ({ ...item, listed: true })) }), /Todos os projetos do Orca já estão na lista/)
  assert.doesNotMatch(choicesView(choices, { search: 'BFF' }), /<span>site<\/span>/)
  assert.match(choicesView(choices, { search: 'zzz' }), /Nenhum projeto com esse nome/)
})

test('o raio-x lê só o projeto pedido e ignora testes entre os mais usados', async t => {
  const base = await mkdtemp(join(tmpdir(), 'legion-raio-x-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  assert.equal(projectFacts(base, 'bff'), null)
  await mkdir(join(base, '.codegraph'))
  const db = new DatabaseSync(join(base, '.codegraph/codegraph.db'))
  db.exec('CREATE TABLE nodes (id TEXT, kind TEXT, name TEXT, file_path TEXT, start_line INTEGER); CREATE TABLE edges (source TEXT, target TEXT, kind TEXT)')
  const node = (id, kind, file, name = id) => db.prepare('INSERT INTO nodes VALUES(?,?,?,?,7)').run(id, kind, name, file)
  node('Erro', 'class', 'bff/src/erro.ts'); node('ajuda', 'function', 'bff/tests/ajuda.ts'); node('r1', 'route', 'bff/src/r.ts', 'GET /a'); node('r2', 'route', 'bff/src/r.ts', 'POST /a')
  node('tela', 'route', 'app/src/App.tsx', '/login'); node('Outro', 'class', 'bff-novo/src/x.ts')
  for (const n of [1, 2, 3]) { node('f' + n, 'function', `bff/src/f${n}.ts`); for (const target of ['Erro', 'ajuda']) db.prepare('INSERT INTO edges VALUES(?,?,?)').run('f' + n, target, 'calls') }
  node('vizinho', 'function', 'app/src/v.ts'); db.prepare('INSERT INTO edges VALUES(?,?,?)').run('vizinho', 'Erro', 'calls')
  db.close()
  const facts = projectFacts(base, 'bff')
  assert.deepEqual([facts.functions, facts.classes, facts.routes, facts.screens], [4, 1, 2, 0])
  assert.deepEqual(facts.methods, [{ method: 'GET', n: 1 }, { method: 'POST', n: 1 }])
  // O uso vindo de outro projeto não conta: pode ser só coincidência de nome.
  assert.deepEqual(facts.used, [{ name: 'Erro', kind: 'class', file: 'src/erro.ts', line: 7, n: 3 }])
  assert.equal(projectFacts(base, 'app').screens, 1)
})

test('o raio-x traz as memórias aprovadas que citam o projeto', async t => {
  const { store, domain } = await setup(t, ['app', 'bff'])
  const remember = (content, approve = true) => {
    store.memory({ domainId: domain.id, operation: 'propose', content, origin: 'reunião' })
    if (approve) store.memory({ domainId: domain.id, operation: 'approve', id: store.memories(domain.id).find(row => row.content === content).id })
  }
  remember('O bff valida o opt-in.'); remember('No BFF, erro vira CustomError'); remember('O bff-novo é outro.'); remember('Aplicar cache.'); remember('bff sem aprovação', false)
  const project = name => graphSnapshot(store, domain).projects.find(row => row.folder === name)
  assert.deepEqual(projectNotes(store, domain, project('bff')).rows.map(row => row.text).sort(), ['No BFF, erro vira CustomError', 'O bff valida o opt-in.'])
  assert.equal(projectNotes(store, domain, project('app')).total, 0)
})

test('a tela do raio-x escapa o que vem do código e explica quando não há números', () => {
  const project = { key: 'k', name: 'bff', folder: 'bff', member: true, on: true, state: 'ready', position: 0, tags: [], files: 9, at: Date.now(), error: null }
  const view = { projects: [project], running: null, program: { installed: true } }
  const facts = { functions: 4, classes: 0, interfaces: 1, routes: 2, screens: 0, methods: [{ method: 'GET', n: 2 }], used: [{ name: '<b>x</b>', kind: 'class', file: 'src/<i>.ts', line: 3, n: 5 }] }
  const html = projectView(view, project, { branch: '<u>b</u>', notes: { total: 1, rows: [{ kind: 'memory', text: '<script>', at: 1 }] }, facts })
  assert.doesNotMatch(html, /<b>x<|<u>b|<script>|src\/<i>/)
  assert.match(html, /5 arquivos usam/)
  assert.doesNotMatch(html, /classes/)
  assert.match(projectView(view, { ...project, on: false, state: 'off', files: 0 }, { branch: '', notes: { total: 0, rows: [] }, facts: null }), /Ligue o projeto para ver o raio-x/)
})
