import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insights } from '../plugin/insights.mjs'

const minute = 60000, t0 = 1_700_000_000_000
const session = (profileId, provider, model, start, end, patch = {}) => ({ id: profileId + start, profileId, provider, model, start: t0 + start * minute,
  end: end == null ? 0 : t0 + end * minute, state: 'done', queued: 0, ...patch })
const usage = (inputTokens, outputTokens, cacheReadTokens = 0) => ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens: 0, reasoningTokens: 0, sessions: 1, source: 'log' })

const jobs = [
  { id: 'a', state: 'done', route: 'Entrega padrão', createdAt: t0, events: [{ kind: 'requested', at: t0 }, { kind: 'fallback', at: t0 + minute }, { kind: 'completed', at: t0 + 60 * minute }],
    corrections: [{ id: 'c1', count: 2 }], decisions: [{ at: t0 + 10 * minute, atResolution: t0 + 30 * minute, state: 'approved' }],
    nodes: [
      { id: 'plano', label: 'Planner: plano', attempts: [{ id: 'o1', profileId: 'orchestrator', start: t0, end: t0 + minute, state: 'done' }] },
      { id: 'implementar--r1', originId: 'implementar', label: 'Developer: implementar · api', attempts: [
        session('developer', 'codex', 'gpt-x', 10, 20, { state: 'failed', cause: 'throttled', usage: usage(1000, 100, 9000), queued: 2 * minute }),
        session('developer', 'claude', 'sonnet', 20, 40, { usage: usage(3000, 500, 1000), capabilities: { mcp: [{ name: 'github', state: 'available' }, { name: 'sentry', state: 'missing' }] } }),
      ] },
      { id: 'implementar--r2', originId: 'implementar', label: 'Developer: implementar · site', attempts: [
        session('developer', 'claude', 'sonnet', 25, 45, { usage: usage(2000, 400), capabilities: { mcp: [{ name: 'github', state: 'available' }] } }),
      ] },
      { id: 'aceite', label: 'QA: aceite', attempts: [session('qa-engineer', 'antigravity', 'gemini', 45, 50, { instructions: 4000 })] },
    ] },
  { id: 'b', state: 'cancelled', route: 'Entrega padrão', createdAt: t0 + 5 * minute, events: [{ kind: 'requested', at: t0 + 5 * minute }, { kind: 'loop', at: t0 + 9 * minute }],
    decisions: [{ at: t0 + 6 * minute, state: 'open' }],
    nodes: [{ id: 'implementar', label: 'Developer: implementar', attempts: [
      session('developer', 'codex', 'gpt-x', 6, 8, { state: 'failed', cause: 'timeout' }), session('developer', 'codex', 'gpt-x', 8, 9, { state: 'failed', cause: 'timeout' }) ] }] },
  { id: 'c', state: 'running', route: 'Consulta', createdAt: t0 + 50 * minute, events: [{ kind: 'requested', at: t0 + 50 * minute }],
    nodes: [{ id: 'esclarecer', label: 'Researcher: esclarecer', attempts: [session('researcher', 'antigravity', 'gemini', 51, null, { state: 'running' })] }] },
  { id: 'velha', state: 'done', route: 'Consulta', createdAt: t0 - 90 * 24 * 60 * minute, events: [], nodes: [] },
]

test('os indicadores somam as entregas do período sem contar o que o orquestrador resolve no chat', () => {
  const view = insights(jobs, { since: t0 - minute, now: t0 + 55 * minute })
  assert.deepEqual(view.deliveries, { total: 3, done: 1, cancelled: 1, open: 1, blocked: 0, successRate: 0.5, leadTime: 60 * minute })
  // Entrada, saída e gravação de cache medidas. A do QA é estimada pelo briefing (4000 bytes ≈ 1000 tokens).
  assert.equal(view.tokens.total, 1100 + 3500 + 2400 + 1000)
  // 10 000 lidos do cache sobre 17 000 de entrada (os 1 000 estimados do QA contam como entrada nova).
  assert.equal(view.tokens.cacheShare, 0.588)
  assert.equal(view.tokens.measuredShare, 0.75)
  assert.deepEqual([view.sessions.total, view.sessions.failed, view.sessions.retries, view.sessions.rework], [7, 3, 2, 2])
  assert.deepEqual([view.sessions.fallbacks, view.sessions.loops, view.sessions.cooling], [1, 1, 0])
  assert.deepEqual(view.sessions.causes, [{ key: 'timeout', count: 2 }, { key: 'throttled', count: 1 }])
  // Entre os minutos 25 e 40 as duas escritas da entrega A rodaram juntas.
  assert.equal(view.sessions.peak, 2)
  assert.ok(view.sessions.average > 1 && view.sessions.average < 2)
  assert.deepEqual(view.approvals, { resolved: 1, pending: 1, medianWait: 20 * minute, totalWait: 20 * minute })
})

test('gargalos, modelos, rotas e MCPs saem agrupados para comparação', () => {
  const view = insights(jobs, { since: t0 - minute, now: t0 + 55 * minute })
  const top = view.bottlenecks[0]
  // As duas cópias por projeto da implementação contam como a mesma etapa.
  assert.deepEqual([top.key, top.label, top.sessions, top.work, top.queue, top.failed], ['implementar', 'Developer: implementar', 5, (10 + 20 + 20 + 2 + 1) * minute, 2 * minute, 3])
  const models = Object.fromEntries(view.models.map(row => [row.key, row]))
  assert.deepEqual([models['codex · gpt-x'].sessions, models['codex · gpt-x'].failed, models['codex · gpt-x'].passRate], [3, 3, 0])
  assert.deepEqual([models['claude · sonnet'].sessions, models['claude · sonnet'].passRate, models['claude · sonnet'].averageTokens, models['claude · sonnet'].averageDuration],
    [2, 1, 2950, 20 * minute])
  // A sessão ainda aberta não entra na taxa de acerto.
  assert.deepEqual([models['antigravity · gemini'].sessions, models['antigravity · gemini'].passRate], [2, 1])
  assert.equal(view.profiles[0].key, 'developer')
  const routes = Object.fromEntries(view.routes.map(row => [row.key, row]))
  assert.deepEqual([routes['Entrega padrão'].deliveries, routes['Entrega padrão'].done, routes['Entrega padrão'].successRate, routes['Entrega padrão'].leadTime], [2, 1, 0.5, 60 * minute])
  assert.deepEqual([routes.Consulta.deliveries, routes.Consulta.successRate, routes.Consulta.leadTime], [1, null, null])
  assert.deepEqual(view.mcp, [{ key: 'github', sessions: 2, missing: 0 }, { key: 'sentry', sessions: 1, missing: 1 }])
  // Sem entregas, nada quebra e nada é inventado.
  const empty = insights([], { now: t0 })
  assert.deepEqual([empty.deliveries.total, empty.deliveries.successRate, empty.tokens.cacheShare, empty.sessions.peak, empty.bottlenecks], [0, null, null, 0, []])
})
