import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { focusedBot } from '../plugin/orca.mjs'
import { focusedTeam } from '../plugin/status.mjs'

function bridge(workspaceId, workspaces, projects = []) {
  return { call: async method => structuredClone({
    'workspace.readContext': workspaceId ? { workspaceId } : {},
    'workspace.list': { workspaces },
    'project.list': { projects },
  }[method]) }
}

test('o chat de bot em foco aponta a equipe que tem esse bot como orquestrador', async t => {
  const root = await mkdtemp(join(tmpdir(), 'legion-focus-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = join(root, 'bots')
  await mkdir(join(base, 'dona'), { recursive: true })
  await mkdir(join(base, 'solto'), { recursive: true })
  await writeFile(join(base, 'dona', 'bot.json'), JSON.stringify({ id: 'bot-dona', name: 'Dona' }))
  await writeFile(join(base, 'solto', 'bot.json'), JSON.stringify({ id: 'bot-solto', name: 'Solto' }))
  const home = (id, folder) => ({ id, kind: 'folder', name: folder, path: join(base, folder), hostId: null })
  const repo = join(root, 'repos', 'web')
  const worktree = { id: 'wt', kind: 'worktree', projectId: 'p', path: repo, hostId: 'local' }
  const rows = [home('f-dona', 'dona'), home('f-solto', 'solto'), worktree,
    { id: 'f-fora', kind: 'folder', name: 'fora', path: join(root, 'fora'), hostId: null }]
  const projects = [{ id: 'p', hostId: 'local', path: repo }]
  const domains = [
    { id: 'd-dona', botId: 'bot-dona', targets: [] },
    { id: 'd-web', botId: 'bot-web', workspace: join(root, 'repos'), repos: ['web'] },
  ]

  assert.deepEqual(await focusedBot(bridge('f-dona', rows), undefined, base), { id: 'bot-dona', name: 'Dona' })
  for (const id of [null, 'wt', 'f-fora', 'ausente']) assert.equal(await focusedBot(bridge(id, rows), undefined, base), null)
  assert.equal(await focusedBot(bridge('f-dona', [{ ...rows[0], hostId: 'remoto' }]), undefined, base), null)

  const dona = await focusedTeam(bridge('f-dona', rows, projects), domains, undefined, base)
  assert.equal(dona.domain.id, 'd-dona')
  // Bot sem equipe Legion: o painel mostra o convite para configurar a equipe dele.
  assert.deepEqual(await focusedTeam(bridge('f-solto', rows, projects), domains, undefined, base),
    { domain: null, bot: { id: 'bot-solto', name: 'Solto' } })
  // Fora de um chat de bot vale o projeto do workspace ativo; sem foco, nenhuma equipe.
  assert.deepEqual(await focusedTeam(bridge(null, rows, projects), domains, undefined, base), { domain: null, bot: null })
})

test('o foco compartilha o inventário somente durante a leitura atual', async () => {
  const calls = []
  const host = bridge('w', [{id:'w', hostId:'local', projectId:'p'}])
  const count = { call(method) { calls.push(method); return host.call(method) } }
  for (let i = 1; i <= 2; i++) {
    await focusedTeam(count, [])
    for (const method of ['workspace.readContext', 'workspace.list']) {
      assert.equal(calls.filter(m => m === method).length, i)
    }
  }
})

test('barra de estado limita nomes e traduções extensas sem dividir caracteres', async () => {
  const { statusText } = await import('../plugin/status.mjs')
  const totals = { running: 2, decisions: 3, blocked: 4 }
  assert.equal(statusText('API', '3 decisões', totals), 'API · 3 decisões')
  for (const details of ['3 decisões', '文'.repeat(100)]) {
    const text = statusText('🟢'.repeat(100), details, totals)
    assert.ok(text.length <= 64 && text.isWellFormed())
    assert.ok(text.includes('3'))
  }
})

test('registro E2E só aceita a dupla home/data do laboratório', async () => {
  const { botRegistryPath } = await import('../plugin/orca.mjs')
  const home = '/lab/home'
  assert.equal(botRegistryPath({},home), '/lab/home/.orca/bots')
  const env = {ORCA_E2E_USER_DATA_DIR:'/lab/data', ORCA_E2E_HOME_DIR:home}
  assert.equal(botRegistryPath(env,home),'/lab/data/bots')
  assert.equal(botRegistryPath({ ORCA_USER_DATA_PATH: '/lab/data' }, home), '/lab/data/bots')
  assert.equal(botRegistryPath({ ORCA_USER_DATA_PATH: '/external/data' },home),'/lab/home/.orca/bots')
  assert.throws(() => botRegistryPath({...env, ORCA_USER_DATA_PATH:'/other/data'},home),/binding/)
  assert.throws(() => botRegistryPath({...env, ORCA_E2E_USER_DATA_DIR:'/other/data'}, home),/binding/)
  assert.throws(() => botRegistryPath(env,'/other/home'),/binding/)
})
