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
