#!/usr/bin/env node
// Benchmark controlado: compara braços (Legion completo, agente enxuto, agente único) nas mesmas tarefas.
// O aceite é determinístico: um comando de testes ocultos roda na revisão final de cada braço.
// Uso:
//   node scripts/benchmark.mjs collect --experiment <rótulo> [--db ~/.orca/legion/state.sqlite]
//   node scripts/benchmark.mjs score --manifest benchmark.json [--timeout 600]
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { performanceOf } from '../plugin/observability.mjs'

const run = promisify(execFile)
const verifiers = new Set(['qa', 'review', 'design-review', 'architecture-review'])
const sha = /^[0-9a-f]{40}([0-9a-f]{24})?$/

// Métricas comparáveis de uma entrega do Legion. Nenhum valor ausente vira zero.
export function jobMetrics(job) {
  const performance = performanceOf(job, job.updatedAt ?? Date.now())
  const results = job.nodes.filter(n => verifiers.has(n.type)).flatMap(n => n.attempts.map(a => a.result?.outcome).filter(Boolean))
  const verify = job.nodes.find(n => n.type === 'verify')
  const { inputTokens, outputTokens } = performance.totals
  // Consumo parcial distorce a comparação: só some quando todas as tentativas mediram entrada e saída.
  const tokens = inputTokens.status === 'complete' && outputTokens.status === 'complete'
    ? inputTokens.value + outputTokens.value
    : null
  return {
    arm: job.request.experiment ?? null,
    task: job.request.title,
    job: job.id,
    route: job.route,
    level: job.level,
    state: job.state,
    accepted: job.state === 'done' && verify?.state === 'done',
    targets: job.targets ?? {},
    tokens,
    tokensStatus: inputTokens.status === outputTokens.status ? inputTokens.status : 'partial',
    workMs: performance.work,
    decisionWaitMs: performance.decisionWaiting,
    elapsedMs: performance.elapsed,
    retries: performance.retries,
    reopens: performance.reopens,
    corrections: (job.corrections ?? []).reduce((sum, c) => sum + (c.count ?? 0), 0),
    vetoes: results.filter(outcome => outcome === 'rejected').length,
    contested: job.events.filter(e => e.kind === 'contest').length,
    waived: job.nodes.filter(n => n.result?.outcome === 'waived').length,
  }
}

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Resumo por braço. Tokens e minutos só entram quando foram medidos naquela execução.
export function summarize(rows) {
  const arms = new Map()
  for (const row of rows) {
    if (!arms.has(row.arm)) arms.set(row.arm, [])
    arms.get(row.arm).push(row)
  }
  return [...arms].map(([arm, items]) => {
    const scored = items.filter(item => typeof item.passed === 'boolean')
    const passes = scored.filter(item => item.passed).length
    const tokens = items.map(item => item.tokens).filter(Number.isFinite)
    const minutes = items.map(item => item.humanMinutes).filter(Number.isFinite)
    return {
      arm,
      runs: items.length,
      scored: scored.length,
      passRate: scored.length ? passes / scored.length : null,
      tokensMean: mean(tokens),
      tokensMedian: median(tokens),
      tokensMeasured: tokens.length,
      tokensPerPass: passes && tokens.length === items.length ? tokens.reduce((a, b) => a + b, 0) / passes : null,
      humanMinutesMean: mean(minutes),
      vetoes: items.reduce((sum, item) => sum + (item.vetoes ?? 0), 0),
    }
  })
}

function options(argv) {
  const values = {}
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i]?.startsWith('--') || argv[i + 1] === undefined) throw new Error('Argumento inválido: ' + argv[i])
    values[argv[i].slice(2)] = argv[i + 1]
  }
  return values
}

export async function collect({ db = join(homedir(), '.orca', 'legion', 'state.sqlite'), experiment }) {
  if (!experiment) throw new Error('Informe --experiment com o rótulo usado nas entregas.')
  const { DatabaseSync } = await import('node:sqlite')
  // Somente leitura: o benchmark nunca altera o banco do Legion.
  const database = new DatabaseSync(db, { readOnly: true })
  try {
    return database.prepare("SELECT body FROM jobs WHERE json_extract(body,'$.request.experiment')=?")
      .all(experiment)
      .map(row => jobMetrics(JSON.parse(row.body)))
  } finally {
    database.close()
  }
}

// Roda o aceite oculto numa worktree destacada do SHA. Nada é alterado no checkout de origem.
async function acceptance(task, revision, timeout) {
  if (!sha.test(revision)) return { passed: null, error: 'Revisão sem SHA completo.' }
  const folder = await mkdtemp(join(tmpdir(), 'legion-bench-'))
  const tree = join(folder, 'tree')
  try {
    await run('git', ['-C', task.repo, 'worktree', 'add', '--detach', tree, revision])
    try {
      await run(task.accept[0], task.accept.slice(1), { cwd: tree, timeout: timeout * 1000, maxBuffer: 16 * 1024 * 1024 })
      return { passed: true }
    } catch (error) {
      return { passed: false, error: (error.stderr || error.message || '').toString().slice(-2000) }
    }
  } finally {
    await run('git', ['-C', task.repo, 'worktree', 'remove', '--force', tree]).catch(() => {})
    await rm(folder, { recursive: true, force: true })
  }
}

export async function score({ manifest, timeout = '600' }) {
  const data = JSON.parse(await readFile(manifest, 'utf8'))
  const tasks = new Map((data.tasks ?? []).map(task => [task.id, task]))
  for (const task of tasks.values()) {
    if (!isAbsolute(task.repo ?? '') || !Array.isArray(task.accept) || !task.accept.length || task.accept.some(arg => typeof arg !== 'string')) {
      throw new Error('Tarefa inválida: ' + task.id + '. Use repo absoluto e accept como lista de argumentos.')
    }
  }
  const rows = []
  for (const entry of data.runs ?? []) {
    const task = tasks.get(entry.task)
    if (!task) throw new Error('Execução sem tarefa conhecida: ' + entry.task)
    const result = await acceptance(task, entry.sha, Number(timeout))
    rows.push({ ...entry, ...result })
  }
  return { runs: rows, summary: summarize(rows) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...rest] = process.argv.slice(2)
  const args = options(rest)
  const output = command === 'collect' ? await collect(args) : command === 'score' ? await score(args) : null
  if (!output) {
    console.error('Uso: benchmark.mjs collect --experiment <rótulo> [--db caminho] | score --manifest arquivo.json [--timeout s]')
    process.exit(2)
  }
  console.log(JSON.stringify(output, null, 2))
}
