import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { captureChanges, changedPaths, violations, violationText } from '../plugin/changes.mjs'
import { failureText, runChecks, runCommand, suggestChecks, validChecks } from '../plugin/checks.mjs'
import { checksView } from '../plugin/proof-view.mjs'

const exec = promisify(execFile)
async function project(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-checks-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => exec('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args])
  await git('init', '-q')
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src/a.js'), 'a\n')
  await writeFile(join(root, '.gitignore'), 'coverage\n')
  await git('add', '.')
  await git('commit', '-qm', 'base')
  return { root, git }
}

test('o Git diz o que a etapa mudou, sem depender do relato do agente', async t => {
  const { root, git } = await project(t)
  await writeFile(join(root, 'src/a.js'), 'da pessoa\n')
  const before = await captureChanges(root)
  assert.equal(violations({ before, after: before, paths: ['docs'], write: true }), null)
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'docs/guia.md'), 'ok\n')
  await writeFile(join(root, 'src/b.js'), 'fora\n')
  await mkdir(join(root, 'coverage'))
  await writeFile(join(root, 'coverage/x.json'), '{}')
  let after = await captureChanges(root)
  // O que a pessoa já tinha mudado e o que o Git ignora não contam.
  assert.deepEqual(changedPaths(before, after), ['docs/guia.md', 'src/b.js'])
  assert.deepEqual(violations({ before, after, paths: ['docs'], write: true }).outside, ['src/b.js'])
  assert.equal(violations({ before, after, paths: ['.'], write: true }), null)
  assert.deepEqual(violations({ before, after, paths: [], write: false }).outside, ['docs/guia.md', 'src/b.js'])
  await writeFile(join(root, 'logo.png'), 'x')
  after = await captureChanges(root)
  assert.deepEqual(violations({ before, after, paths: ['.'], write: true }).blocked, ['logo.png'])
  await git('add', '.')
  await git('commit', '-qm', 'do agente')
  const text = violationText(violations({ before, after: await captureChanges(root), paths: ['.'], write: true }))
  assert.match(text, /criou um commit/)
})

test('sem medir o checkout não há resposta: o limite, o Git com erro e o teste que cria arquivos demais aparecem', async t => {
  const { root } = await project(t)
  const sh = (cwd, command) => runCommand(cwd, command, { shell: '/bin/sh' })
  const fill = count => Promise.all(Array.from({ length: count }, (_, i) => writeFile(join(root, 'src/g' + i), 'a')))
  await fill(1999)
  const before = await captureChanges(root)
  // O próprio teste chega a 2.000 e ainda é medido.
  assert.deepEqual((await runChecks(root, ['echo x > src/novo.js'], { run: sh })).altered, ['src/novo.js'])
  // Com 2.001 a conta não fecha: o teste verde não vale como prova.
  await assert.rejects(runChecks(root, ['echo x > src/outro.js'], { run: sh }), /unmeasured/)
  await assert.rejects(captureChanges(root), error => error.message === 'unmeasured' && /2\.000 arquivos/.test(error.diagnosis.issues[0]))
  for (const pair of [[before, null], [null, before]]) {
    assert.throws(() => changedPaths(...pair), /unmeasured/)
    assert.throws(() => violations({ before: pair[0], after: pair[1], paths: ['.'], write: true }), /unmeasured/)
  }
  // O teste vermelho continua sendo a resposta, mesmo sem a medição do fim.
  let calls = 0
  const red = await runChecks(root, ['exit 3'], { run: sh, capture: async () => { if (calls++) throw new Error('unmeasured'); return before } })
  assert.deepEqual([red.results[0].code, red.altered], [3, []])
  await assert.rejects(captureChanges(join(root, 'nao-existe')), /unmeasured/)
})

test('um repositório ainda sem commit também é medido', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-checks-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  await exec('git', ['-C', root, 'init', '-q'])
  await writeFile(join(root, 'a.js'), 'a')
  await exec('git', ['-C', root, 'add', '.'])
  const before = await captureChanges(root)
  await writeFile(join(root, 'a.js'), 'b')
  await writeFile(join(root, 'b.js'), 'b')
  assert.deepEqual(changedPaths(before, await captureChanges(root)), ['a.js', 'b.js'])
})

test('comandos da pessoa rodam no shell dela, param no primeiro erro e não escondem alterações', async t => {
  const { root } = await project(t)
  const sh = { shell: '/bin/sh' }
  const ok = await runCommand(root, 'echo "certo $CI"', sh)
  assert.deepEqual([ok.passed, ok.code, ok.tail], [true, 0, 'certo 1'])
  assert.deepEqual((({ passed, code }) => [passed, code])(await runCommand(root, 'echo erro >&2; exit 3', sh)), [false, 3])
  const slow = await runCommand(root, 'sleep 30 & wait', { ...sh, limitMs: 200 })
  assert.deepEqual([slow.passed, slow.stopped], [false, 'timeout'])
  assert.ok(slow.ms < 5000)
  assert.equal((await runCommand(root, 'printf "password=%s" "' + 'a'.repeat(24) + '"', sh)).tail, 'Saída retida: parece conter uma credencial.')
  const run = (cwd, command) => runCommand(cwd, command, sh)
  const stopped = await runChecks(root, ['false', 'echo nunca'], { run })
  assert.deepEqual(stopped.results.map(row => row.command), ['false'])
  await writeFile(join(root, 'package.json'), '{}')
  const altered = await runChecks(root, ['echo x > src/gerado.js'], { run })
  assert.deepEqual([altered.altered, altered.touched], [['src/gerado.js'], ['package.json']])
  assert.match(failureText({ api: altered }), /alteraram arquivos/)
  assert.match(failureText({ api: stopped }), /api · false falhou com código 1/)
})

test('sugestões saem do que o projeto declara, e só comandos simples são aceitos', async t => {
  const { root } = await project(t)
  assert.deepEqual(await suggestChecks(root), [])
  await writeFile(join(root, 'pnpm-lock.yaml'), '')
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .', dev: 'vite' } }))
  assert.deepEqual(await suggestChecks(root), ['pnpm install --frozen-lockfile --prefer-offline', 'pnpm run lint', 'pnpm run test'])
  assert.deepEqual(validChecks({ api: [' npm test ', 'npm test', ''], site: [] }, ['api', 'site']), { api: ['npm test'] })
  for (const value of [{ outro: ['x'] }, { api: 'x' }, { api: ['a\nb'] }, { api: Array(7).fill('x') }, null]) assert.throws(() => validChecks(value, ['api']), /setup/)
})

test('o painel mostra o código de saída e escapa a saída do comando', () => {
  const row = patch => ({ results: [{ command: 'npm test', passed: true, code: 0, ms: 900, tail: '', ...patch }], altered: [], touched: [] })
  const job = (state, checks) => ({ nodes: [{ auto: true, state }], checks: { repos: { api: checks } } })
  assert.match(checksView(job('done', row())), /1 teste do projeto passou/)
  const bad = checksView(job('blocked', row({ passed: false, code: 1, tail: '<img src=x>' })))
  assert.match(bad, /Saiu com código 1/)
  assert.doesNotMatch(bad, /<img/)
  assert.match(checksView(job('pending', row())), /vão rodar de novo/)
  assert.equal(checksView({ nodes: [{ auto: true, state: 'ready' }] }), '')
})
