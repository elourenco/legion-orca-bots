import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launcherPath, refreshLauncher } from '../plugin/launcher.mjs'
import { root } from '../plugin/orca.mjs'

async function sandbox(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'legion-launcher-')))
  const home = process.env.HOME
  process.env.HOME = folder
  t.after(async () => {
    process.env.HOME = home
    await rm(folder, { recursive: true, force: true })
  })
  return folder
}

// Simula plugins/<chave>/<hash>/plugin/coordinator.mjs de uma versão instalada.
async function install(folder, hash) {
  const base = join(folder, 'Application Support', 'orca', 'plugins', 'local.legion', hash)
  await mkdir(join(base, 'plugin'), { recursive: true })
  await writeFile(join(base, 'plugin', 'coordinator.mjs'),
    'export async function main() { console.log(JSON.stringify({ hash: ' + JSON.stringify(hash) + ', args: process.argv.slice(2) })) }\n')
  return base
}

const run = (...args) => JSON.parse(execFileSync(process.execPath, [launcherPath(), ...args], { encoding: 'utf8' }))

test('o launcher fixo segue a instalação ativa a cada atualização', async t => {
  const folder = await sandbox(t)
  const path = launcherPath()
  assert.equal(path, join(folder, '.orca', 'legion', 'coordinator.mjs'))
  const first = await install(folder, 'a'.repeat(64))
  const second = await install(folder, 'b'.repeat(64))
  assert.equal(await refreshLauncher(first), path)
  assert.deepEqual(run('dominio', 'execucao', 'show'), { hash: 'a'.repeat(64), args: ['dominio', 'execucao', 'show'] })
  const { ino } = await lstat(path)
  await refreshLauncher(first)
  assert.equal((await lstat(path)).ino, ino, 'conteúdo igual não regrava')
  await refreshLauncher(second)
  assert.equal(run('d', '-', 'queue').hash, 'b'.repeat(64))
  assert.equal((await lstat(path)).mode & 0o777, 0o600)
})

test('o launcher troca um link sem seguir o destino e recusa coordenador por link', async t => {
  const folder = await sandbox(t)
  const outside = join(folder, 'fora.mjs')
  await writeFile(outside, 'intacto')
  await mkdir(join(folder, '.orca', 'legion'), { recursive: true })
  await symlink(outside, launcherPath())
  await refreshLauncher(await install(folder, 'c'.repeat(64)))
  assert.equal(await readFile(outside, 'utf8'), 'intacto')
  assert.ok((await lstat(launcherPath())).isFile())
  const linked = join(folder, 'link')
  await symlink(await install(folder, 'd'.repeat(64)), linked)
  await assert.rejects(refreshLauncher(linked), /bootstrap/)
})

test('o launcher executa o coordenador real e a SOUL.md cita o mesmo caminho', async t => {
  const folder = await sandbox(t)
  await refreshLauncher()
  const result = spawnSync(process.execPath, [launcherPath()], { encoding: 'utf8', env: { ...process.env, HOME: folder } })
  assert.equal(result.status, 1)
  assert.match(result.stderr.split('\n')[0], /^{"error":"[a-z]+"}$/)
  const soul = execFileSync('python3', ['-I', '-B', '-c',
    'import sys; sys.path.insert(0, sys.argv[1]); import setup; print(setup.installation_soul("x", "d").decode())',
    join(root, 'plugin')], { encoding: 'utf8', env: { ...process.env, HOME: folder } })
  assert.ok(soul.includes(launcherPath()))
  assert.ok(!soul.includes(join(root, 'plugin')))
})

test('ativar uma equipe antiga troca o idioma fixo e remove o roteamento do pacote', () => {
  const render = body => execFileSync('python3', ['-I', '-B', '-c',
    'import sys; sys.path.insert(0, sys.argv[1]); import setup; print(setup.installation_soul(sys.stdin.read(), "d").decode())',
    join(root, 'plugin')], { encoding: 'utf8', input: body })
  const routing = '# Lead\n\n## Roteamento\nUse skills/legion-orchestrator/diagnostico.md\n\n'
  for (const line of ['Chat em pt-BR. ', 'No chat, use o idioma em que a pessoa escreve. ']) {
    const soul = render(routing + line + 'Comentários seguem o projeto.')
    assert.match(soul, /\nNo chat, use o idioma em que a pessoa escreve\. Comentários seguem o projeto\./)
    assert.doesNotMatch(soul, /pt-BR|## Roteamento/)
  }
})

test('o MCP do bot usa o launcher estável e exige o vínculo explícito', async t => {
  await sandbox(t)
  await refreshLauncher()
  const bot = 'de37e87a-e6ac-46bd-bea4-fa24407fc168'
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n'
  const reply = execFileSync(process.execPath, [launcherPath(), '--stdio', '--bot', bot], { input, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(reply).result.tools.map(tool => tool.name),
    ['legion_execution', 'legion_documents', 'legion_open_document'])
  assert.equal(spawnSync(process.execPath, [launcherPath(), '--stdio'], { input }).status, 1)
})
