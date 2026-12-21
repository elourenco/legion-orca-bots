import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { jobMetrics, score, summarize } from './benchmark.mjs'

const exec = promisify(execFile)

function job(patch = {}) {
  const at = 1_000_000
  const attempt = (state, outcome, start, end, metrics) => ({ id: 'a' + start, state, start, end, profileId: 'x', metrics, result: { outcome, summary: 's' } })
  return {
    id: 'job-1', route: 'Simples', level: 1, state: 'done', createdAt: at, updatedAt: at + 60_000,
    request: { title: 'Busca por nome', experiment: 'legion' },
    targets: { api: 'a'.repeat(40) },
    corrections: [{ id: 'corrigir-revisao', count: 1 }],
    decisions: [{ at: at + 1_000, atResolution: at + 11_000, state: 'approved' }],
    events: [{ seq: 1, at, kind: 'requested' }, { seq: 2, at: at + 30_000, kind: 'contest' }],
    nodes: [
      { id: 'implementar', type: 'task', state: 'done', attempts: [attempt('done', 'passed', at + 12_000, at + 20_000, { inputTokens: 100, outputTokens: 10 })] },
      { id: 'revisao', type: 'review', state: 'done', result: { outcome: 'waived' },
        attempts: [attempt('blocked', 'rejected', at + 21_000, at + 25_000, { inputTokens: 50, outputTokens: 5 })] },
      { id: 'verificar', type: 'verify', state: 'done', attempts: [] },
    ],
    ...patch,
  }
}

test('métricas de uma entrega separam veto, contestação, dispensa e espera humana', () => {
  const row = jobMetrics(job())
  assert.equal(row.arm, 'legion')
  assert.equal(row.accepted, true)
  assert.equal(row.tokens, 165)
  assert.equal(row.decisionWaitMs, 10_000)
  assert.deepEqual([row.vetoes, row.contested, row.waived, row.corrections], [1, 1, 1, 1])
  // Consumo não medido fica ausente, nunca zero.
  const unmeasured = jobMetrics(job({ nodes: job().nodes.map(n => ({ ...n, attempts: n.attempts.map(a => ({ ...a, metrics: {} })) })) }))
  assert.equal(unmeasured.tokens, null)
})

test('resumo por braço calcula acerto e custo por acerto só com dados medidos', () => {
  const summary = summarize([
    { arm: 'legion', passed: true, tokens: 300 },
    { arm: 'legion', passed: false, tokens: 100 },
    { arm: 'enxuto', passed: true, tokens: 80 },
    { arm: 'enxuto', passed: true },
  ])
  const legion = summary.find(row => row.arm === 'legion')
  const lean = summary.find(row => row.arm === 'enxuto')
  assert.equal(legion.passRate, 0.5)
  assert.equal(legion.tokensPerPass, 400)
  assert.equal(lean.passRate, 1)
  assert.equal(lean.tokensMeasured, 1)
  assert.equal(lean.tokensPerPass, null)
})

test('aceite oculto roda numa worktree destacada de cada SHA e não altera o checkout', async t => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'legion-bench-test-')))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const repo = join(folder, 'repo')
  const git = (...args) => exec('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args])
  await exec('git', ['init', '-q', repo])
  await writeFile(join(repo, 'code.txt'), 'sem aceite\n')
  await git('add', '.')
  await git('commit', '-qm', 'base')
  const failing = (await git('rev-parse', 'HEAD')).stdout.trim()
  await writeFile(join(repo, 'ok.txt'), 'aceite\n')
  await git('add', '.')
  await git('commit', '-qm', 'aceite')
  const passing = (await git('rev-parse', 'HEAD')).stdout.trim()
  const manifest = join(folder, 'benchmark.json')
  await writeFile(manifest, JSON.stringify({
    tasks: [{ id: 'busca', repo, accept: ['test', '-f', 'ok.txt'] }],
    runs: [
      { arm: 'legion', task: 'busca', sha: passing, tokens: 900 },
      { arm: 'agente-unico', task: 'busca', sha: failing, tokens: 300 },
      { arm: 'agente-unico', task: 'busca', sha: 'main' },
    ],
  }))
  const result = await score({ manifest, timeout: '60' })
  assert.deepEqual(result.runs.map(run => run.passed), [true, false, null])
  assert.equal(result.summary.find(row => row.arm === 'legion').passRate, 1)
  assert.equal(result.summary.find(row => row.arm === 'agente-unico').passRate, 0)
  const { stdout } = await git('worktree', 'list')
  assert.equal(stdout.trim().split('\n').length, 1)
  assert.equal((await git('status', '--porcelain')).stdout, '')
})
