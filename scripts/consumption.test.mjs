import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyUsage, budget, jobSpent, jobUsage, metricsOf, reading, spent } from '../plugin/consumption.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { claimStep, createExecution, userAction } from '../plugin/executions.mjs'
import { measureJob } from '../plugin/measure.mjs'
import { executionProjection } from '../plugin/observability.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'
import { claudeFolder, readTranscripts } from '../plugin/transcripts.mjs'
import { usageFindings } from '../plugin/doctor-host.mjs'

const minute = 60 * 1000
const usage = (inputTokens, outputTokens, extra = {}) => ({ inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, sessions: 1, source: 'log', ...extra })

async function homes(t) {
  const root = await mkdtemp(join(tmpdir(), 'legion-usage-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, env: { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex') } }
}

test('lê o consumo dos registros do Claude Code e do Codex sem contar a mesma resposta duas vezes', async t => {
  const { root, env } = await homes(t)
  const cwd = '/work/tree.one', started = Date.now() - minute, attempt = randomUUID()
  const at = offset => new Date(started + offset).toISOString()
  const folder = claudeFolder(cwd, env)
  assert.equal(folder, join(root, 'claude', 'projects', '-work-tree-one'))
  await mkdir(join(folder, 's1', 'subagents'), { recursive: true })
  const reply = (id, tokens, offset = 1000) => JSON.stringify({ type: 'assistant', cwd, timestamp: at(offset), message: { id, model: 'claude-teste', usage: tokens } })
  await writeFile(join(folder, 's1.jsonl'), [
    JSON.stringify({ type: 'user', cwd, timestamp: at(0), message: { content: 'Legion ' + attempt + ' · Implementar\n\nbriefing' } }),
    // A mesma resposta aparece a cada bloco: vale a última contagem.
    reply('m1', { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }),
    reply('m1', { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }, 2000),
    reply('m2', { input_tokens: 5, output_tokens: 3 }, 9000),
    '{"type":"assistant","message":{"usage":',
    JSON.stringify({ type: 'assistant', message: { id: 'm3', usage: { input_tokens: -4, output_tokens: 'muito' } } }),
  ].join('\n') + '\n')
  await writeFile(join(folder, 's1', 'subagents', 'agent-a1.jsonl'), reply('x1', { input_tokens: 2, output_tokens: 2 }) + '\n')
  // Sessão antiga, de antes da tentativa: não é lida.
  await writeFile(join(folder, 'velha.jsonl'), reply('v1', { input_tokens: 999, output_tokens: 999 }) + '\n')
  const { utimes } = await import('node:fs/promises')
  await utimes(join(folder, 'velha.jsonl'), new Date(started - 60 * minute), new Date(started - 60 * minute))

  const day = new Date(started)
  const dated = join(root, 'codex', 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'))
  await mkdir(dated, { recursive: true })
  const count = (input, cached, output, reasoning) => JSON.stringify({ timestamp: at(5000), type: 'event_msg', payload: { type: 'token_count',
    info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output } } } })
  const meta = (id, where) => JSON.stringify({ timestamp: at(0), type: 'session_meta', payload: { id, cwd: where, timestamp: at(0) } })
  await writeFile(join(dated, 'rollout-a.jsonl'), [
    meta('c1', cwd),
    JSON.stringify({ timestamp: at(100), type: 'turn_context', payload: { model: 'gpt-teste', cwd } }),
    count(1000, 600, 50, 20), count(2000, 1500, 90, 30),
    // O total recuou: a contagem recomeçou e o trecho anterior continua valendo.
    count(300, 100, 10, 0),
  ].join('\n') + '\n')
  await writeFile(join(dated, 'rollout-b.jsonl'), [meta('c2', '/outro/projeto'), count(5000, 0, 500, 0)].join('\n') + '\n')

  const attempts = [
    { id: attempt, agent: 'claude', cwd, start: started, end: started + 30000 },
    { id: 'b', agent: 'codex', cwd, start: started, end: started + 30000 },
    { id: 'c', agent: 'gemini', cwd, start: started, end: started + 30000 },
  ]
  const { sessions, sources } = await readTranscripts(attempts, { env })
  assert.deepEqual(sources, { claude: { status: 'ok' }, codex: { status: 'ok' } })
  const claude = sessions.find(row => row.agent === 'claude')
  assert.deepEqual([claude.id, claude.inputTokens, claude.outputTokens, claude.cacheReadTokens, claude.cacheWriteTokens, claude.model, claude.cwd],
    ['s1', 17, 12, 100, 50, 'claude-teste', cwd])
  assert.deepEqual(claude.markers, [attempt])
  assert.equal(claude.end - claude.start, 8000)
  const codex = sessions.filter(row => row.agent === 'codex')
  assert.equal(codex.length, 1)
  assert.deepEqual([codex[0].id, codex[0].inputTokens, codex[0].cacheReadTokens, codex[0].outputTokens, codex[0].reasoningTokens, codex[0].model],
    ['c1', 700, 1600, 100, 30, 'gpt-teste'])
  // Nada do texto das conversas sai daqui.
  assert.doesNotMatch(JSON.stringify(sessions), /briefing/)

  // Outra entrega rodando na mesma pasta e na mesma hora: a sessão dela não entra na conta desta.
  const other = '99999999-3d7b-4b61-8fdc-7b62e91d0a27', told = id => JSON.stringify({ timestamp: at(100), type: 'response_item', payload: { text: `=== TASK ===\\nLegion ${id} · Planner: plano` } })
  await writeFile(join(dated, 'rollout-c.jsonl'), [meta('c3', cwd), told(other), count(9000, 0, 900, 0)].join('\n') + '\n')
  // Citar a outra não tira a sessão de quem a abriu.
  const mine = '11111111-3d7b-4b61-8fdc-7b62e91d0a27'
  await writeFile(join(dated, 'rollout-d.jsonl'), [meta('c4', cwd), told(mine), told(other), count(400, 0, 40, 0)].join('\n') + '\n')
  const parallel = await readTranscripts([{ id: mine, agent: 'codex', cwd, start: started, end: started + 30000 }], { env })
  assert.deepEqual(parallel.sessions.map(row => row.id).sort(), ['c1', 'c4'])
  assert.deepEqual(parallel.sessions.find(row => row.id === 'c4').markers, [mine])

  const empty = await readTranscripts(attempts.slice(0, 1), { env: { CLAUDE_CONFIG_DIR: join(root, 'nada'), CODEX_HOME: join(root, 'nada') } })
  assert.deepEqual(empty, { sessions: [], sources: { claude: { status: 'missing' }, codex: null } })

  const team = { profiles: [{ id: 'dev', enabled: true, agente: 'claude' }, { id: 'qa', enabled: true, agente: 'codex' }, { id: 'orchestrator', enabled: true, agente: 'gemini' }] }
  assert.deepEqual(await usageFindings(team, { env }), [])
  assert.deepEqual((await usageFindings(team, { env: { CLAUDE_CONFIG_DIR: join(root, 'nada'), CODEX_HOME: env.CODEX_HOME } })).map(row => [row.id, row.severity]),
    [['tokens.logs:claude', 'warning']])
})

test('a medição vai para a tentativa certa, e o que não dá para separar conta só na entrega', async () => {
  const now = 100 * minute
  const attempt = (id, start, end, extra = {}) => ({ id, provider: 'claude', workspace: '/w', start, end, instructions: 4000, ...extra })
  const job = { nodes: [
    { id: 'a', attempts: [attempt('t1', 10 * minute, 12 * minute)] },
    { id: 'b', attempts: [attempt('t2', 20 * minute, 30 * minute), attempt('t3', 21 * minute, 29 * minute)] },
    { id: 'c', attempts: [attempt('t4', 99 * minute, 0), attempt('t5', 40 * minute, 41 * minute, { provider: 'codex' })] },
    // O que o orquestrador resolve no chat não é sessão. O agente sem leitor de registros fica sem medição.
    { id: 'd', attempts: [{ id: 'lead', start: 5 * minute, end: 6 * minute }, attempt('t6', 50 * minute, 51 * minute, { provider: 'gemini', instructions: 0 })] },
  ] }
  const session = (id, start, tokens, extra = {}) => ({ agent: 'claude', id, cwd: '/w', start, end: start + 1000, ...usage(...tokens), ...extra })
  let read = 0, orcaRead = 0
  const measured = await measureJob(job, {
    now,
    read: async attempts => {
      read++
      assert.deepEqual(attempts.map(row => row.id), ['t1', 't2', 't3', 't4', 't5', 't6'])
      return { sources: { claude: { status: 'ok' } }, sessions: [
        session('s1', 10.5 * minute, [100, 10]),
        // Duas tentativas no mesmo checkout ao mesmo tempo: sem o marcador, a sessão não é de nenhuma.
        session('s2', 22 * minute, [300, 30]),
        session('s3', 23 * minute, [500, 50], { markers: ['t3'] }),
        session('s4', 99.5 * minute, [40, 4]),
      ] }
    },
    orca: async () => { orcaRead++; return { sources: {}, sessions: [{ agent: 'codex', id: 'o1', cwd: '/w', start: 40.2 * minute, end: 41 * minute, ...usage(70, 7) }] } },
  })
  assert.deepEqual([read, orcaRead], [1, 1])
  assert.deepEqual([...measured.usage].map(([id, row]) => [id, row.inputTokens, row.source]).sort(),
    [['t1', 100, 'log'], ['t3', 500, 'log'], ['t4', 40, 'log'], ['t5', 70, 'orca']])
  assert.deepEqual(Object.keys(measured.shared), ['claude:s2'])
  assert.equal(applyUsage(job, measured), true)
  assert.equal(applyUsage(job, measured), false)
  const [t1, t2, t3, t4] = ['a', 'b', 'b', 'c'].map((node, index) => job.nodes.find(row => row.id === node).attempts[index === 2 ? 1 : 0])
  // Encerrada há mais de dois minutos: o número não muda mais e a tentativa não é lida de novo.
  assert.equal(t1.usage.final, true)
  assert.equal(t4.usage.final, undefined)
  assert.equal(t3.usage.inputTokens, 500)
  // Sem medição, vale o piso do briefing: 4000 bytes são 1000 tokens de entrada.
  assert.deepEqual([reading(t2).source, spent(t2)], ['estimate', 1000])
  assert.equal(spent(t1), 110)
  assert.equal(jobSpent(job), 110 + 1000 + 550 + 44 + 77 + 330)
  const totals = jobUsage(job)
  assert.deepEqual([totals.measured, totals.estimated, totals.unmeasured, totals.shared, totals.estimatedTokens], [4, 1, 1, 1, 1000])
  assert.deepEqual(metricsOf(t1), { inputTokens: 100, outputTokens: 10, cacheTokens: 0 })
  assert.deepEqual(metricsOf(t2), {})
  // Tudo encerrado e definitivo: nada é lido.
  for (const row of job.nodes.flatMap(node => node.attempts)) if (row.usage) row.usage.final = true
  job.nodes[2].attempts[0].end = 99.6 * minute
  job.nodes[1].attempts[0].end = now - 25 * 60 * minute
  assert.equal(await measureJob(job, { now: now + 30 * 60 * minute, read: () => assert.fail('não deveria ler') }), null)
})

const requestId = () => randomUUID()
let teams = 0
async function approved(store, settings = {}) {
  const key = ++teams
  const domain = await newDomain({ name: 'Legion consumo ' + key, workspace: '/tmp/legion-test', repos: ['repo'] }, { id: 'lead-' + key, name: 'Lead ' + key, agent: 'claude' })
  Object.assign(domain.settings, settings)
  const saved = store.saveDomain(domain, requestId())
  const create = () => {
    const { id } = createExecution(store, { domainId: saved.id, domainRevision: saved.revision, source: 'panel', requestId: requestId(),
      demand: { title: 'Integrar processamento', stage: 'entrega', repos: ['repo'], local: true } })
    const start = inJob(store, saved.id, id, job => { job.start = { id: randomUUID() }; job.runId = 'run-' + id; job.chatId = randomUUID(); job.item = { number: 1, uid: randomUUID() } })
    leadReport(store, saved.id, id, { version: start.version, stepId: 'plano', documents: { spec: 'Escopo', plan: 'Plano' }, outcome: 'passed', summary: 'Plano', requestId: requestId() })
    const job = store.job(saved.id, id)
    const decision = job.decisions.at(-1)
    userAction(store, { domainId: saved.id, jobId: id, version: job.version, stepId: decision.stepId, decisionId: decision.id, scope: decision.scope,
      confirmed: true, source: 'panel', type: 'approve', requestId: requestId() })
    return id
  }
  // Uma tentativa anterior da etapa, já encerrada, é o que a medição encontra antes do próximo despacho.
  const spentBefore = (id, patch = {}) => inJob(store, saved.id, id, job => {
    const step = job.nodes.find(node => node.id === 'implementar')
    step.attempts.push({ id: 'anterior', start: Date.now() - 2 * minute, end: Date.now() - minute, state: 'failed', revision: 'outra',
      profileId: step.profileId, provider: 'claude', workspace: '/tmp/wt', instructions: 4000, ...patch })
  })
  const claim = (id, measured) => claimStep(store, saved.id, id, 'implementar', ['/tmp/wt'], store.job(saved.id, id).version,
    measured ? { usage: { usage: new Map([['anterior', measured]]), shared: {}, at: Date.now() } } : undefined)
  return { domain: saved, create, spentBefore, claim, job: id => store.job(saved.id, id) }
}

test('o limite da entrega recusa o despacho com o consumo medido e deixa o motivo gravado', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const f = await approved(store, { tokenLimit: 2000 })
  const id = f.create()
  f.spentBefore(id)
  // 85% do limite: a etapa segue e a entrega avisa uma vez.
  const near = f.claim(id, usage(1500, 200, { cacheReadTokens: 90000 }))
  assert.equal(near.step.state, 'starting')
  assert.deepEqual(f.job(id).events.filter(row => row.kind.startsWith('budget')).map(row => row.kind), ['budgetNear'])
  assert.equal(f.job(id).nodes.find(node => node.id === 'implementar').attempts[0].usage.source, 'log')
  // A leitura de cache não conta: 90 mil tokens lidos não estouraram o limite.
  assert.equal(jobSpent(f.job(id)), 1700)

  const other = f.create()
  f.spentBefore(other)
  assert.throws(() => f.claim(other, usage(1800, 300)), /^Error: budget$/)
  const refused = f.job(other)
  assert.deepEqual(refused.events.filter(row => row.kind.startsWith('budget')).map(row => [row.kind, row.stepId]), [['budget', 'implementar']])
  assert.ok(refused.budgetAt)
  assert.equal(refused.nodes.find(node => node.id === 'implementar').state, 'ready')
  // A recusa repetida não repete o aviso.
  assert.throws(() => f.claim(other), /^Error: budget$/)
  assert.equal(f.job(other).events.filter(row => row.kind === 'budget').length, 1)
  const projected = executionProjection(f.job(other)).performance.consumption
  assert.deepEqual([projected.spent, projected.measured, projected.inputTokens], [2100, 1, 1800])
})

test('sem medição o limite conta o piso do briefing, e etapa, perfil e período têm limite próprio', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const floor = await approved(store, { tokenLimit: 900 })
  const a = floor.create()
  floor.spentBefore(a)
  assert.throws(() => floor.claim(a), /^Error: budget$/)

  const perStep = await approved(store, { tokenLimitStep: 500 })
  const b = perStep.create()
  perStep.spentBefore(b)
  assert.throws(() => perStep.claim(b, usage(450, 60)), /^Error: budgetStep$/)
  assert.match(perStep.job(b).events.at(-1).message, /etapa/)

  const profileId = perStep.job(b).nodes.find(node => node.id === 'implementar').profileId
  const perProfile = await approved(store, { tokenLimitProfiles: { [profileId]: 500 } })
  const c = perProfile.create()
  perProfile.spentBefore(c)
  assert.throws(() => perProfile.claim(c, usage(450, 60)), /^Error: budgetProfile$/)
  assert.deepEqual(budget(perProfile.domain, perProfile.job(c), { profileId }).map(row => [row.scope, row.used, row.over]), [['profile', 510, true]])

  const perPeriod = await approved(store, { tokenLimitPeriod: 1500, tokenPeriod: 'day' })
  const d = perPeriod.create(), e = perPeriod.create()
  perPeriod.spentBefore(d)
  perPeriod.spentBefore(e)
  // Cada entrega gastou o piso de 1000: a segunda encontra a equipe acima do limite do período.
  assert.throws(() => perPeriod.claim(e), /^Error: budgetPeriod$/)
  // Fora da janela, o gasto antigo não segura ninguém.
  inJob(store, perPeriod.domain.id, d, job => { job.nodes.find(node => node.id === 'implementar').attempts[0].start = Date.now() - 3 * 24 * 60 * minute })
  assert.equal(perPeriod.claim(e).step.state, 'starting')
})
