import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executionProjection } from '../plugin/observability.mjs'
import { readingsView } from '../plugin/monitor.mjs'

const minute = 60_000, start = 1_800_000_000_000
const job = metrics => ({ id: 'j', version: 1, state: 'done', createdAt: start, updatedAt: start + 9 * minute, decisions: [], events: [], request: { repos: ['app'] }, nodes: [
  { id: 'plano', type: 'task', label: 'Plano curto', profileId: 'orchestrator', state: 'done', attempts: [{ id: 'l', profileId: 'orchestrator', state: 'done', start, end: start + 1 }] },
  { id: 'dev', type: 'task', label: 'Developer: implementar', profileId: 'developer', state: 'done', attempts: [
    { id: 'a', profileId: 'developer', provider: 'codex', model: 'modelo-a', state: 'done', start, end: start + 4 * minute, instructions: 24 * 1024, metrics },
    { id: 'b', profileId: 'developer', provider: 'codex', state: 'done', start: start + 5 * minute, end: start + 7 * minute, instructions: 8 * 1024 }] },
] })

test('sem tokens informados, o Resumo mostra sessões, tempo e instruções', () => {
  const { performance } = executionProjection(job())
  assert.equal(performance.sessions, 2, 'o orquestrador não abre sessão')
  assert.equal(performance.instructions, 32 * 1024)
  const view = readingsView(job(), 'sessions')
  assert.match(view, /Sessões abertas/)
  assert.doesNotMatch(view, /Tokens · /)
  assert.match(view, /modelo-a · 24 KB/)
  assert.match(view, /--share:50%/)
  assert.match(view, /Instruções enviadas · 32 KB/)
})

test('com tokens informados pelo agente, o cartão de tokens continua', () => {
  const view = readingsView(job({ inputTokens: 900, outputTokens: 100 }), 'tokens')
  assert.match(view, /Tokens · /)
  assert.match(view, /Consumo observado/)
})

test('entregas antigas não têm o tamanho das instruções e não mostram número inventado', () => {
  const old = job()
  for (const attempt of old.nodes[1].attempts) delete attempt.instructions
  assert.equal(executionProjection(old).performance.instructions, null)
  assert.doesNotMatch(readingsView(old, 'sessions'), /KB|Instruções enviadas/)
})
