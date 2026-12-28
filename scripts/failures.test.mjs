import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, looping, modelCauses, nextAlternative, recentThrottles, throttled } from '../plugin/failures.mjs'

test('cada falha recebe a causa que decide o passo seguinte', () => {
  assert.equal(classify({ refused: true, prepared: true }), 'unavailable')
  assert.equal(classify({ refused: false, prepared: false }), 'setup')
  assert.equal(classify({ timedOut: true, budget: true, cancelled: true }), 'budget')
  assert.equal(classify({ timedOut: true, cancelled: true }), 'timeout')
  assert.equal(classify({ cancelled: true }), null)
  assert.equal(classify({ strayed: true }), 'scope')
  assert.equal(classify({ missingSpec: true }), 'spec')
  assert.equal(classify({ passed: false }), 'crashed')
  assert.equal(classify({ passed: false, summary: 'API Error: 429 rate limit exceeded' }), 'throttled')
  assert.equal(classify({ reported: true, summary: 'Não achei o arquivo de rotas.' }), 'reported')
  assert.equal(classify({ reported: true, summary: 'Usage limit reached. Try again at 5pm.' }), 'throttled')
  // Veto de quem verifica e etapa que passou não são falha.
  assert.equal(classify({ rejected: true }), null)
  assert.equal(classify({}), null)
  for (const text of ['Rate limited by the provider', 'quota exceeded for this model', 'Overloaded', 'cota esgotada até amanhã', 'HTTP 529', 'too many requests'])
    assert.equal(throttled(text), true, text)
  for (const text of ['O limite de linhas do relatório mudou.', 'Adicionei rate limiting ao endpoint? Não, isso ficou fora.', 'porta 4290 ocupada', '', null])
    assert.equal(throttled(text), false, String(text))
  assert.deepEqual([...modelCauses].sort(), ['throttled', 'unavailable'])
})

const failed = (cause, provider = 'codex', model = 'm1', revision = '') => ({ state: 'failed', cause, provider, model, revision, end: Date.now() })

test('a troca automática percorre as alternativas uma vez cada, e só quando a causa é do modelo', () => {
  const profile = { alternativas: [{ agente: 'codex', modelo: 'm1', esforco: 'medium' }, { agente: 'claude', modelo: 'm2', esforco: 'medium' }, { agente: 'claude', modelo: 'm3', esforco: 'high' }] }
  // A primeira alternativa é o mesmo agente e modelo que acabou de falhar: pula.
  assert.equal(nextAlternative({ attempts: [failed('unavailable')] }, '', profile), 1)
  assert.equal(nextAlternative({ attempts: [failed('unavailable'), failed('throttled', 'claude', 'm2')] }, '', profile), 2)
  assert.equal(nextAlternative({ attempts: [failed('unavailable'), failed('throttled', 'claude', 'm2'), failed('unavailable', 'claude', 'm3')] }, '', profile), null)
  assert.equal(nextAlternative({ attempts: [failed('scope')] }, '', profile), null)
  assert.equal(nextAlternative({ attempts: [failed('unavailable')] }, '', { alternativas: [] }), null)
  assert.equal(nextAlternative({ attempts: [] }, '', profile), null)
  // Falha de outra revisão não conta como tentativa desta.
  assert.equal(nextAlternative({ attempts: [failed('unavailable', 'claude', 'm2', 'r1'), failed('unavailable', 'codex', 'm1', 'r2')] }, 'r2', profile), 1)
})

test('a mesma falha duas vezes com o mesmo modelo é um laço, e cota recente pede menos sessões', () => {
  assert.deepEqual(looping({ attempts: [failed('timeout'), failed('timeout')] }, ''), { cause: 'timeout', times: 2 })
  assert.deepEqual(looping({ attempts: [failed('timeout'), failed('scope'), failed('timeout'), failed('timeout')] }, ''), { cause: 'timeout', times: 3 })
  assert.equal(looping({ attempts: [failed('timeout'), failed('scope')] }, ''), null)
  assert.equal(looping({ attempts: [failed('timeout'), failed('timeout', 'claude', 'm2')] }, ''), null)
  assert.equal(looping({ attempts: [failed('timeout')] }, ''), null)
  assert.equal(looping({ attempts: [failed(undefined), failed(undefined)] }, ''), null)
  const now = Date.now()
  const jobs = [{ nodes: [{ attempts: [{ cause: 'throttled', end: now - 60000 }, { cause: 'throttled', end: now - 20 * 60000 }] }, { attempts: [{ cause: 'timeout', end: now }] }] },
    { nodes: [{ attempts: [{ cause: 'throttled', end: now - 1000 }] }] }, {}]
  assert.equal(recentThrottles(jobs, now), 2)
  assert.equal(recentThrottles([], now), 0)
})
