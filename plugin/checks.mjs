// Os testes do projeto rodados pelo Legion. Os comandos são da pessoa, nunca do agente, e o resultado é o
// código de saída: ninguém precisa acreditar no relato de quem implementou.
import { scrubEnv } from './guard.mjs'
import { setting } from './team-options.mjs'
import { execFile, spawn } from 'node:child_process'
import { readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { containsCredential } from './profiles.mjs'
import { requireState } from './store.mjs'
import { activeStep, advance, correctChecks, event, finishStep, latest } from './executions.mjs'
import { captureChanges, changedPaths } from './changes.mjs'
import { measureRevision, revisionSummary } from './runtime.mjs'
import { appendCheckExecution } from './evidence-ledger.mjs'
import { deriveValidationImpact, planRevalidation, validationPolicy } from './check-policy.mjs'
import { assertReusedRevisions } from './revisions.mjs'

const limit = 6
const timeout = 15 * 60 * 1000
const checkOwners = new Set()
const key = domainId => 'checks:' + domainId

export function validChecks(value, repos) {
  requireState(value && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).every(repo => repos.includes(repo)), 'setup')
  const clean = {}
  for (const [repo, commands] of Object.entries(value)) {
    requireState(Array.isArray(commands) && commands.length <= limit && commands.every(line => typeof line === 'string' && line.length <= 400 &&
      !/[\u0000-\u001f\u007f]/.test(line) && !containsCredential(line)), 'setup')
    const kept = [...new Set(commands.map(line => line.trim()).filter(Boolean))]
    if (kept.length) clean[repo] = kept
  }
  return clean
}
export const readChecks = (store, domainId) => store.flag(key(domainId), {})
export const saveChecks = (store, domain, value) => store.setFlag(key(domain.id), validChecks(value, domain.repos))
export const checksOf = (store, job) => Object.fromEntries(Object.entries(readChecks(store, job.domainId)).filter(([repo]) => job.request.repos.includes(repo)))
export const hasChecks = (store, job) => !job.checksWaived && Object.keys(checksOf(store, job)).length > 0

const exists = path => lstat(path).then(() => true, () => false)
// Sugestões a partir do que o projeto já declara. Nada roda para descobrir isso.
export async function suggestChecks(root) {
  const manifest = await readFile(join(root, 'package.json'), 'utf8').then(JSON.parse).catch(() => null)
  if (manifest) {
    const has = await Promise.all(['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'package-lock.json'].map(name => exists(join(root, name))))
    const [tool, install] = has[0] ? ['pnpm', 'pnpm install --frozen-lockfile --prefer-offline'] : has[1] ? ['yarn', 'yarn install --immutable']
      : has[2] || has[3] ? ['bun', 'bun install --frozen-lockfile'] : ['npm', has[4] ? 'npm ci --prefer-offline' : 'npm install']
    const scripts = Object.keys(manifest.scripts ?? {})
    const wanted = ['typecheck', 'type-check', 'lint', 'test'].filter(name => scripts.includes(name) && !/no test specified/.test(manifest.scripts[name]))
    if (wanted.length) return [install, ...wanted.map(name => tool + ' run ' + name)]
  }
  if (await exists(join(root, 'Cargo.toml'))) return ['cargo test']
  if (await exists(join(root, 'go.mod'))) return ['go vet ./...', 'go test ./...']
  if (await exists(join(root, 'Package.swift'))) return ['swift test']
  if (await exists(join(root, 'pyproject.toml')) || await exists(join(root, 'pytest.ini'))) return ['python3 -m pytest']
  return []
}

// O shell de login da pessoa encontra node, pnpm e companhia como no terminal dela.
// O ambiente que o shell de login da pessoa monta, lido uma vez: é dele que saem PATH e companhia quando o
// comando roda sem reler o perfil. Sem resposta, vale o ambiente do Orca.
export function loginEnvironment(shell = process.env.SHELL || '/bin/sh', base = process.env) {
  return new Promise(resolve => {
    execFile(shell, ['-lc', 'env -0'], { env: base, timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      const rows = error ? [] : String(stdout).split('\0').map(row => [row.slice(0, row.indexOf('=')), row.slice(row.indexOf('=') + 1)])
        .filter(([name]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
      resolve(rows.length ? Object.fromEntries(rows) : { ...base })
    })
  })
}

// `env` troca o ambiente herdado. Com a limpeza ligada, o shell também não relê o perfil de login da pessoa,
// que traria de volta o que acabou de sair.
export function runCommand(cwd, command, { signal, limitMs = timeout, shell = process.env.SHELL || '/bin/sh', env = process.env, login = true } = {}) {
  return new Promise(resolve => {
    const started = Date.now()
    const child = spawn(shell, [login ? '-lc' : '-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' } })
    let output = '', stopped = '', ended = false
    const add = chunk => { output = (output + chunk).slice(-16000) }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    // O comando pode abrir outros processos: o encerramento alcança o grupo todo.
    const kill = why => {
      stopped ||= why
      try { process.kill(-child.pid, 'SIGTERM') } catch {}
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }, 5000).unref()
    }
    const timer = setTimeout(() => kill('timeout'), limitMs)
    const abort = () => kill('cancelled')
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const end = code => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      // eslint-disable-next-line no-control-regex
      const text = output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(-3000)
      resolve({ command, passed: code === 0 && !stopped, code, ms: Date.now() - started, ...(stopped ? { stopped } : {}),
        tail: containsCredential(text) ? 'Saída retida: parece conter uma credencial.' : text })
    }
    child.on('error', () => end(127))
    child.on('close', code => end(code ?? 1))
  })
}

const definitions = /(?:^|\/)(?:package\.json|Makefile|justfile|tox\.ini|pytest\.ini|pyproject\.toml|(?:vitest|jest|playwright|karma|cypress)\.config\.[cm]?[jt]s|\.mocharc(?:\.\w+)?)$/

export async function runChecks(workspace, commands, { signal, run = runCommand, capture = captureChanges } = {}) {
  const before = await capture(workspace)
  const results = []
  for (const command of commands) {
    if (signal?.aborted) break
    const result = await run(workspace, command, { signal })
    results.push(result)
    // Sem instalar ou compilar, os comandos seguintes só repetiriam a mesma falha.
    if (!result.passed) break
  }
  // Um teste vermelho já é a resposta. O verde só vale com a medição que mostra o que os comandos alteraram.
  const passed = results.length === commands.length && results.length > 0 && results.every(result => result.passed)
  const row = { results, expected: [...commands], complete: passed, altered: [], touched: Object.keys(before.files).filter(path => definitions.test(path)).slice(0, 5) }
  const after = await capture(workspace).catch(error => {
    if (passed) { error.checks = { ...row, complete: false, measurement: 'unavailable' }; throw error }
  })
  row.altered = after ? changedPaths(before, after).slice(0, 20) : []
  row.complete = passed && Boolean(after) && !row.altered.length
  return row
}

const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
const failing = rows => Object.entries(rows).filter(([, row]) => row.altered.length || row.results.some(result => !result.passed))

export function failureText(rows) {
  return failing(rows).map(([repo, row]) => {
    const bad = row.results.find(result => !result.passed)
    return bad ? `${repo} · ${bad.command} falhou${bad.stopped === 'timeout' ? ' por tempo' : ' com código ' + bad.code}.\n${bad.tail.slice(-1800)}`
      : `${repo} · os comandos de teste alteraram arquivos da entrega: ${row.altered.join(', ')}.`
  }).join('\n\n')
}

// Roda no processo do plugin, que continua vivo entre os turnos do orquestrador. Um teste demorado não prende o chat.
export function createCheckRunner(getStore, { notify = async () => {}, onChange = () => {}, run, capture, measure = measureRevision, interval = 5000, environment = loginEnvironment } = {}) {
  let busy = null, disposed = false
  const ownerId = crypto.randomUUID()
  checkOwners.add(ownerId)
  const controller = new AbortController()
  const pending = store => store.db.prepare(`SELECT domain,id FROM jobs WHERE state IN ('running','cancelling')`).all()
    .map(row => store.job(row.domain, row.id)).filter(job => job.nodes.some(step => step.auto && ['ready', 'running', 'stopping'].includes(step.state)) && hasChecks(store, job))

  function claim(store, job) {
    return store.atomic(() => {
      const live = store.job(job.domainId, job.id)
      const step = live.nodes.find(row => row.auto && ['ready', 'running', 'stopping'].includes(row.state))
      if (!step || !live.runId || live.publicationLock) return null
      const attempt = latest(step)
      if (activeStep(step)) {
        if (attempt?.pid && (attempt.pid !== process.pid ? alive(attempt.pid) : checkOwners.has(attempt.ownerId))) return null
        // O Orca fechou no meio: a tentativa termina e outra começa.
        if (attempt) {
          Object.assign(attempt, { state: 'cancelled', end: Date.now() })
          appendCheckExecution(live, { stepId: step.id, attemptId: attempt.id, revision: attempt.revision,
            profileId: 'orchestrator', runId: attempt.runId ?? live.runId, at: attempt.end, start: attempt.start,
            ms: attempt.end - attempt.start, outcome: 'cancelled', validation: attempt.validation ?? null,
            configured: attempt.commands ?? {}, repos: {}, observation: 'interrupted', reason: 'interrupted-before-result' })
        }
        step.state = step.state === 'stopping' ? 'cancelled' : 'ready'
        if (step.state === 'cancelled') { if (live.state === 'cancelling') live.state = 'cancelled'; store.put(live); return null }
      }
      if (live.state !== 'running') return null
      step.state = 'running'
      delete live.validationImpact
      const commands = checksOf(store, live), validation = planRevalidation({ ...live, validationImpact: undefined }, commands, store.domain(live.domainId))
      step.attempts.push({ id: crypto.randomUUID(), start: Date.now(), revision: live.revision, profileId: 'orchestrator', state: 'running', pid: process.pid, ownerId,
        runId: live.runId, commands, validation, ...(step.repo ? { repo: step.repo } : {}) })
      event(live, 'checks', step)
      store.put(live)
      return { stepId: step.id, attemptId: step.attempts.at(-1).id, job: live }
    })
  }

  async function execute(claimed) {
    const store = getStore(), { job, stepId, attemptId } = claimed
    const stop = new AbortController()
    const signal = AbortSignal.any([controller.signal, stop.signal])
    // A pessoa pode pausar, parar ou cancelar enquanto os testes rodam.
    const watch = setInterval(() => {
      let step
      // Com o banco fechado no encerramento, ou ocupado, a leitura falha. Um erro solto no timer derrubaria o worker.
      try { step = getStore().job(job.domainId, job.id).nodes.find(row => row.id === stepId) } catch { return }
      if (step?.state !== 'running') stop.abort()
    }, 1500)
    const rows = {}, recorded = {}
    const claimedAttempt = job.nodes.find(row => row.id === stepId).attempts.find(row => row.id === attemptId)
    const configured = claimedAttempt.commands
    let validation = claimedAttempt.validation, validationSnapshots = job.repositoryRevisions
    let measured, failure
    // Os testes rodam código que um agente acabou de escrever: a equipe pode tirar do ambiente o que tem nome de segredo.
    const domain = job.deliveryContract ? { settings: job.deliveryContract.policies } : store.domain(job.domainId)
    let scrubbed = null
    const isolated = (cwd, command, options) => (run ?? runCommand)(cwd, command, scrubbed ? { ...options, env: scrubbed.env, login: false } : options)
    try {
      const policy = validationPolicy(job, domain)
      if (job.deliveryContract?.policies?.dependenciesComplete === true && policy.scope !== 'full' && policy.criticality !== 'high' && job.checkHistory?.length) {
        // Measure outside SQLite's transaction. A failed measurement means full validation, never guessed impact.
        const current = await measure(store, job).catch(() => null)
        const impact = current && deriveValidationImpact(job, current)
        if (impact) {
          validationSnapshots = current
          validation = planRevalidation({ ...job, revision: impact.revision, repositoryRevisions: current, validationImpact: impact }, configured, domain)
          store.atomic(() => {
            const live = store.job(job.domainId, job.id), step = live.nodes.find(row => row.id === stepId)
            requireState(latest(step)?.id === attemptId && step.state === 'running' && live.version === job.version, 'changed')
            live.validationImpact = impact
            latest(step).validation = validation
            store.put(live)
          })
        }
      }
      scrubbed = setting(domain, 'checksEnv') === 'scrubbed' ? scrubEnv(await environment(), setting(domain, 'checksEnvKeep')) : null
      const commands = Object.fromEntries(Object.entries(configured).filter(([repo]) => validation.repos.includes(repo)))
      for (const repo of validation.reused) rows[repo] = recorded[repo] = { ...structuredClone(job.checkHistory.at(-1).repos[repo]), reusedFrom: validation.previousAttemptId }
      // Se um repositório não puder ser verificado, os outros são interrompidos, e nada é registrado com um comando ainda vivo.
      // O que terminar depois disso foi cortado pelo Legion e não conta como teste vermelho.
      await Promise.allSettled(Object.entries(commands).map(async ([repo, list]) => {
        try {
          const row = await runChecks(job.branchBindings?.[repo]?.workspace ?? latestWorkspace(job, repo), list, { signal, run: isolated, ...(capture ? { capture } : {}) })
          recorded[repo] = row
          if (!failure && !signal.aborted) rows[repo] = row
        } catch (error) {
          if (error.checks) recorded[repo] = error.checks
          failure ??= error; stop.abort()
        }
      }))
      if (!failure && !signal.aborted && Object.keys(rows).length === Object.keys(configured).length &&
        Object.values(rows).every(row => row.complete) && !failing(rows).length) {
        measured = await measure(store, job)
        assertReusedRevisions(validation, validationSnapshots, measured)
        // Even a target without local commands may feed a reused suite through the graph.
        if (validation.mode === 'impact') for (const repo of validation.impact.targets ?? []) {
          requireState(['fingerprint', 'workspace', 'common', 'gitDir', 'head'].every(key =>
            measured?.[repo]?.[key] === validationSnapshots?.[repo]?.[key]), 'changed')
        }
      }
    } catch (error) { failure = error; measured = undefined } finally { clearInterval(watch) }
    return store.atomic(() => {
      const live = store.job(job.domainId, job.id), step = live.nodes.find(row => row.id === stepId)
      const attempt = step.attempts.find(row => row.id === attemptId)
      const execution = { stepId, attemptId, profileId: 'orchestrator', revision: claimedAttempt.revision, runId: job.runId,
        taskId: attempt?.taskId ?? null, dispatchId: attempt?.dispatchId ?? null, at: Date.now(), start: claimedAttempt.start,
        ms: Date.now() - claimedAttempt.start, validation, configured, repos: recorded, repositoryRevisions: measured ?? job.repositoryRevisions ?? {} }
      if (latest(step)?.id !== attemptId || !activeStep(step)) {
        appendCheckExecution(live, { ...execution, outcome: 'superseded' })
        store.put(live)
        return null
      }
      live.checks = { at: execution.at, repos: rows, attemptId, stepId, revision: claimedAttempt.revision, validation }
      if (measured) live.repositoryRevisions = measured
      const failed = failing(rows)
      finishStep(store, live, step, step.state === 'stopping' || controller.signal.aborted || !failure && signal.aborted ? { attempt: attemptId, outcome: 'cancelled', summary: 'Testes interrompidos.' }
        : measured ? { attempt: attemptId, outcome: 'passed', targets: Object.fromEntries(Object.entries(measured).map(([repo, value]) => [repo, value.head])), summary: revisionSummary(live, rows) }
        : failed.length ? { attempt: attemptId, outcome: 'rejected', summary: 'Os testes do projeto não passaram.\n\n' + failureText(rows), failedRepos: failed.map(([repo]) => repo) }
        : { attempt: attemptId, outcome: 'failed', summary: failure?.message === 'unmeasured' ? failure.diagnosis.issues[0] : 'Não foi possível rodar os testes ou fixar a revisão: ' + (/^[\w-]{1,40}$/.test(failure?.message ?? '') ? failure.message : 'unavailable') + '.' })
      appendCheckExecution(live, { ...execution, revision: live.revision || claimedAttempt.revision, outcome: step.result.outcome })
      // A primeira falha volta sozinha para quem implementou, dentro do que já foi aprovado. Depois, a pessoa decide.
      if (step.result.outcome === 'rejected' && !live.checkRounds && live.state === 'blocked') {
        correctChecks(live, step)
        event(live, 'retry', step, 'Os testes do projeto não passaram.')
        advance(live)
        store.put(live)
      }
      store.put(live)
      return live
    })
  }

  async function sweep() {
    const store = getStore()
    for (const job of pending(store)) {
      if (disposed) return
      const claimed = claim(store, job)
      if (!claimed) continue
      onChange()
      const live = await execute(claimed)
      onChange()
      if (live && live.state === 'running') await notify(live)
    }
  }
  const tick = () => { busy ??= sweep().catch(() => {}).finally(() => { busy = null }); return busy }
  const timer = setInterval(tick, interval)
  timer.unref?.()
  return { tick, dispose() {
    disposed = true; clearInterval(timer); controller.abort()
    if (busy) void busy.finally(() => checkOwners.delete(ownerId))
    else checkOwners.delete(ownerId)
  } }
}

const latestWorkspace = (job, repo) => job.nodes.flatMap(step => step.attempts).filter(row => row.repo === repo && row.workspace).at(-1)?.workspace
