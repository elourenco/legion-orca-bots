import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { classifyRoute, defaultRoutes, simulate, validateRoute } from '../plugin/routes.mjs'
import { defaultProfiles } from '../plugin/profiles.mjs'

const { bots } = JSON.parse(await readFile(new URL('../config.json', import.meta.url)))
const profiles = defaultProfiles(bots)
const route = level => defaultRoutes()[level]
// O QA só automatiza testes com escrita autorizada em caminhos de teste.
const testers = profiles.map(profile => profile.id === 'qa-engineer'
  ? { ...profile, permissions: { ...profile.permissions, write: true, paths: ['tests'] } } : profile)
const entry = (definition, id) => definition.nodes.find(node => node.id === id)
const noMark = definition => {
  const marker = new Set(['start', 'finish'])
  const labels = new Map(definition.nodes.filter(node => !marker.has(node.type)).map(node => [node.id, node.label]))
  return definition.waves.map(ids => ids.flatMap(id => labels.has(id) ? [labels.get(id)] : [])).filter(wave => wave.length)
}

test('cinco rotas padrão são independentes e válidas para os perfis de referência', () => {
  const first = defaultRoutes()
  assert.deepEqual(first.map(def => [def.id, def.level, def.maxParallel]), [
    ['consulta', 0, 1], ['simples', 1, 2], ['media', 2, 2], ['complexa', 3, 3], ['critica', 4, 3],
  ])
  for (const def of first) assert.deepEqual(validateRoute(def, { profiles }).issues, [])
  first[1].nodes[0].label = 'Mudança local'
  first[2].corrections.length = 0
  assert.equal(route(1).nodes[0].label, 'Início')
  assert.ok(route(2).corrections.length)
})

test('simulação reproduz rota.py nas etapas, capacidades e combinações de sinais', () => {
  const combinations = []
  const bool = [false, true]
  const signal = [{}, { local: true }, { local: true, behavior: true }, { integration: true },
    { critical: true, integration: true, local: true }, { gap: true }]
  for (const stage of ['consulta', 'plano', 'entrega']) {
    for (const facts of signal) {
      for (const capacity of [1, 2, 3]) for (const ux of bool) for (const docs of bool) for (const designReview of bool) {
        for (const tests of bool) combinations.push({ stage, capacity, ux, docs, designReview, tests, ...facts })
      }
    }
  }
  const script = `
import json, runpy, sys
rota = runpy.run_path(sys.argv[1])["rota"]
keys = {"capacity": "capacidade", "designReview": "design_review", "tests": "testes", "behavior": "comportamento", "integration": "integracao", "critical": "critico", "gap": "lacuna"}
fixtures = json.load(sys.stdin)
print(json.dumps([rota(item.pop("stage"), **{keys.get(k, k): v for k, v in item.items()}) for item in fixtures]))
`
  const python = new URL('../skills/legion-orchestrator/rota.py', import.meta.url)
  const original = JSON.parse(execFileSync('python3', ['-c', script, decodeURIComponent(python.pathname)], {
    encoding: 'utf8', input: JSON.stringify(combinations),
  }))
  for (const [index, facts] of combinations.entries()) {
    const level = classifyRoute(facts)
    const result = simulate(route(level), { ...facts, profiles: testers })
    const expected = original[index]
    assert.equal(level, expected.nivel)
    assert.equal(result.valid, true, result.issues.join('\n'))
    assert.equal(result.limit, expected.limite)
    assert.equal(result.reclassify, expected.reclassificar)
    assert.deepEqual(noMark(result), expected.etapas, JSON.stringify(facts))
  }
})

test('detecta ciclos e referências ausentes e proíbe escrita sem aprovação em qualquer ramo', () => {
  const critical = route(4)
  entry(critical, 'inicio').deps = ['fim']
  assert.match(validateRoute(critical).issues.join(), /ciclo/)
  entry(critical, 'inicio').deps = ['outra']
  assert.match(validateRoute(critical).issues.join(), /inexistente/)
  entry(critical, 'inicio').deps = []
  entry(critical, 'aprovacao').when = { stages: ['entrega'], docs: true }
  assert.match(validateRoute(critical).issues.join(), /aprovação humana/)
  entry(critical, 'aprovacao').when = { stages: ['entrega'] }
  entry(critical, 'arquitetura').when = { ux: true }
  assert.match(validateRoute(critical).issues.join(), /revisão de arquitetura/)
  entry(critical, 'arquitetura').when = {}
  entry(critical, 'plano').outputs = []
  assert.match(validateRoute(critical).issues.join(), /produza o plano/)
})

test('QA e Reviewer são independentes, verificam o mesmo alvo e têm bloqueio até parecer final', () => {
  const standard = route(2)
  entry(standard, 'revisao').deps = ['aceite']
  assert.match(validateRoute(standard).issues.join(), /independentes/)
  entry(standard, 'revisao').deps = ['fixar-revisao']
  entry(standard, 'revisao').profileId = 'qa-engineer'
  assert.match(validateRoute(standard, { profiles }).issues.join(), /papel reviewer/)
  entry(standard, 'revisao').profileId = 'reviewer'
  entry(standard, 'revisao').revisionFrom = 'implementar'
  assert.match(validateRoute(standard).issues.join(), /mesma revisão imutável/)
  entry(standard, 'revisao').revisionFrom = 'fixar-revisao'
  entry(standard, 'verificar').deps = ['aceite']
  assert.match(validateRoute(standard).issues.join(), /todos os pareceres/)
})

test('perfil opcional indisponível bloqueia o cenário ativo sem impedir a consulta do grafo publicado', () => {
  const local = profiles.map(profile => profile.id === 'product-designer' ? { ...profile, enabled: false } : profile)
  assert.equal(validateRoute(route(2), { profiles: local }).valid, false)
  assert.equal(validateRoute(route(2), { profiles: local, allowInactive: true }).valid, true)
  assert.equal(simulate(route(2), { profiles: local }).valid, true)
  assert.match(simulate(route(2), { profiles: local, designReview: true }).issues.join(), /Perfil indisponível/)
  const limited = profiles.map(profile => ({ ...profile, permissions: { ...profile.permissions, write: false } }))
  assert.equal(simulate(route(2), { profiles: limited, stage: 'plano' }).valid, true)
  assert.match(simulate(route(2), { profiles: limited }).issues.join(), /não permite escrita/)
  // A automação de testes só exige escrita do QA quando a demanda a ativa.
  assert.equal(validateRoute(route(2), { profiles }).valid, true)
  assert.equal(simulate(route(2), { profiles }).valid, true)
  assert.match(simulate(route(2), { profiles, tests: true }).issues.join(), /QA Engineer: automatizar testes não permite escrita/)
})

test('QA automatiza testes depois da implementação e antes do congelamento, sem paralelo com outra escrita', () => {
  for (const level of [1, 2, 3, 4]) {
    const result = simulate(route(level), { profiles: testers, tests: true, docs: true })
    assert.ok(result.valid, result.issues.join())
    const order = result.waves.flat()
    const at = id => order.indexOf(id)
    assert.ok(at('implementar') < at('automatizar-testes'))
    assert.ok(at('automatizar-testes') < at('impacto-docs'))
    assert.ok(at('automatizar-testes') < at('fixar-revisao'))
    assert.deepEqual(result.waves.find(wave => wave.includes('automatizar-testes')), ['automatizar-testes'])
  }
})

test('recursos concorrentes são serializados e falha tem retorno limitado fora do DAG', () => {
  const definition = route(3)
  entry(definition, 'planejar-qa').reads = ['workspace:app']
  const result = simulate(definition, { profiles })
  assert.ok(result.valid)
  assert.deepEqual(result.conflicts, [{ nodes: ['implementar', 'planejar-qa'], resources: ['workspace'] }])
  assert.deepEqual(result.waves.find(wave => wave.includes('implementar')), ['implementar'])
  const review = result.failures.find(failure => failure.nodeId === 'revisao')
  assert.deepEqual(review.blocked, ['verificar', 'fim'])
  assert.deepEqual(review.recoveries.map(correction => [correction.to, correction.maxAttempts]), [['implementar', 2]])
  assert.ok(!entry(definition, 'implementar').deps.includes('revisao'))
  definition.corrections[0].maxAttempts = 3
  assert.match(validateRoute(definition).issues.join(), /uma ou duas tentativas/)
})

test('rota rejeita condições executáveis, atalhos de escrita ou nível diferente do classificado', () => {
  const definition = route(2)
  entry(definition, 'implementar').when = { script: 'true || false' }
  assert.match(validateRoute(definition).issues.join(), /Condição inválida/)
  entry(definition, 'implementar').when = {}
  assert.match(validateRoute(definition).issues.join(), /só permitem leitura/)
  assert.match(simulate(route(2), { level: 4 }).issues.join(), /nível classificado/)
  assert.match(simulate(route(2), { capacity: 0 }).issues.join(), /Capacidade/)
})
