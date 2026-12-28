import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expandCoverage } from '../plugin/coverage.mjs'
import { diagnose, projectFindings } from '../plugin/doctor.mjs'
import { portFindings } from '../plugin/doctor-host.mjs'
import { newDomain, updateDomain } from '../plugin/domains.mjs'
import { createExecution, invalidate } from '../plugin/executions.mjs'
import { busyElsewhere, heldByDeliveries, readPorts } from '../plugin/ports.mjs'
import { cycleOf, deliveryNote, dependentsOf, fromSequence, graphOf, orderOf, restrict, validDependencies, waves } from '../plugin/projects.mjs'
import { brief } from '../plugin/runtime.mjs'
import { Store } from '../plugin/store.mjs'

test('dependências entre projetos formam um grafo sem ciclos, com camadas que andam juntas', () => {
  const graph = { site: ['api'], app: ['api'], api: ['banco'], painel: ['site', 'app'] }
  assert.equal(validDependencies(graph), true)
  assert.equal(validDependencies({}), true)
  for (const bad of [{ a: ['a'] }, { a: ['b'], b: ['a'] }, { a: ['b'], b: ['c'], c: ['a'] }, { a: [] }, { a: ['b', 'b'] }, { a: 'b' }, [], null, { '': ['a'] }]) {
    assert.equal(validDependencies(bad), false, JSON.stringify(bad))
  }
  assert.deepEqual(cycleOf({ a: ['b'], b: ['c'], c: ['a'], d: ['a'] }), ['a', 'b', 'c', 'a'])
  assert.equal(cycleOf(graph), null)
  const repos = ['painel', 'site', 'app', 'api', 'banco']
  assert.deepEqual(waves(graph, repos), [['banco'], ['api'], ['site', 'app'], ['painel']])
  assert.deepEqual(orderOf(graph, repos), ['banco', 'api', 'site', 'app', 'painel'])
  // Projeto que ficou fora da entrega passa a dependência adiante: o site espera o banco, sem a API no meio.
  assert.deepEqual(restrict(graph, ['site', 'banco', 'outro']), { site: ['banco'] })
  assert.deepEqual(restrict(graph, ['site', 'app']), {})
  assert.deepEqual(dependentsOf(graph, 'api', repos).sort(), ['app', 'painel', 'site'])
  assert.deepEqual(fromSequence(['api', 'site', 'app']), { site: ['api'], app: ['site'] })
  assert.deepEqual(graphOf({ sequence: ['api', 'site'], dependencies: { site: ['banco'] } }), { site: ['api'] })
  assert.equal(deliveryNote(['api'], {}, 'api'), '')
  assert.equal(deliveryNote(['api', 'site'], {}, 'site'), 'Entrega em 2 projetos (api, site).')
  assert.equal(deliveryNote(['site', 'app', 'api'], { site: ['api'], app: ['api'] }, 'site'),
    'Entrega em 3 projetos (site, app, api). Este PR depende de: api. Ordem de merge: api → site e app.')
})

const plan = () => ({ limit: 3, nodes: [
  { id: 'inicio', type: 'start', deps: [] },
  { id: 'implementar', type: 'task', profileId: 'developer', access: 'write', deps: ['inicio'], label: 'Developer: implementar' },
  { id: 'testar', type: 'task', profileId: 'developer', access: 'write', deps: ['implementar'], label: 'Developer: testar' },
  { id: 'fim', type: 'finish', deps: ['testar'] },
] })
const depsOf = (covered, origin, repo) => covered.nodes.find(node => node.originId === origin && node.repo === repo).deps

test('a escrita em cada projeto espera só os projetos de que ele depende', () => {
  const repos = ['site', 'app', 'api']
  const covered = expandCoverage(plan(), repos, [], 'api', [], { site: ['api'], app: ['api'] })
  const id = (origin, repo) => covered.nodes.find(node => node.originId === origin && node.repo === repo).id
  assert.deepEqual(depsOf(covered, 'implementar', 'api'), ['inicio'])
  assert.deepEqual(depsOf(covered, 'implementar', 'site'), ['inicio', id('implementar', 'api')])
  assert.deepEqual(depsOf(covered, 'implementar', 'app'), ['inicio', id('implementar', 'api')])
  // Só a primeira escrita espera: o resto da linha do projeto já vem depois dela.
  assert.deepEqual(depsOf(covered, 'testar', 'site'), [id('implementar', 'site')])
  // A ordem linear de sempre continua igual.
  const chained = expandCoverage(plan(), repos, [], 'api', ['api', 'site', 'app'])
  const chain = (origin, repo) => chained.nodes.find(node => node.originId === origin && node.repo === repo)
  assert.deepEqual(chain('implementar', 'app').deps, ['inicio', chain('implementar', 'site').id])
  assert.deepEqual(expandCoverage(plan(), repos, [], 'api').nodes.filter(node => node.originId === 'implementar').map(node => node.deps), [['inicio'], ['inicio'], ['inicio']])
})

async function team(store, settings = {}) {
  const domain = await newDomain({ name: 'Multi ' + randomUUID().slice(0, 6), workspace: '/tmp/legion-multi', repos: ['site', 'app', 'api'] },
    { id: 'lead-' + randomUUID().slice(0, 8), name: 'Lead', agent: 'claude' })
  Object.assign(domain.settings, settings)
  return store ? store.saveDomain(domain, randomUUID()) : domain
}

test('a entrega segue o grafo da equipe, e uma ordem pedida para ela vale mais', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = await team(store, { projectDependencies: { site: ['api'], app: ['api'] } })
  const create = patch => store.job(domain.id, createExecution(store, { domainId: domain.id, domainRevision: domain.revision, source: 'panel', requestId: randomUUID(),
    demand: { title: 'Novo campo no pedido', stage: 'entrega', repos: ['site', 'app', 'api'], local: true, ...patch } }).id)
  const job = create()
  assert.deepEqual(job.request.dependencies, { site: ['api'], app: ['api'] })
  const first = repo => job.nodes.find(node => node.repo === repo && node.access === 'write' && node.profileId === 'developer' && !node.localFreeze)
  assert.ok(first('site').deps.includes(first('api').id) && first('app').deps.includes(first('api').id))
  assert.ok(!first('api').deps.some(id => [first('site').id, first('app').id].includes(id)))
  // Quem escreve depois recebe o caminho do projeto anterior, por referência.
  job.branchBindings = { api: { workspace: '/wt/api', branch: 'legion/1-x', base: 'main' } }
  const data = text => JSON.parse(text.split('--- DADOS ---\n')[1].split('\n--- FIM ---')[0])
  assert.deepEqual(data(brief(job, first('site'), domain, [], 'site')).upstream.map(({ repo, workspace, branch }) => [repo, workspace, branch]), [['api', '/wt/api', 'legion/1-x']])
  assert.equal(data(brief(job, first('api'), domain, [], 'api')).upstream, undefined)
  // Devolver o trabalho da API devolve também o de quem depende dela. O contrário não.
  for (const node of job.nodes) node.state = 'done'
  invalidate(job, first('site'))
  assert.deepEqual([first('site').state, first('app').state, first('api').state], ['pending', 'done', 'done'])
  for (const node of job.nodes) node.state = 'done'
  invalidate(job, first('api'))
  assert.deepEqual([first('site').state, first('app').state, first('api').state], ['pending', 'pending', 'pending'])
  // Entrega só com os dois que não dependem um do outro: sem espera.
  assert.equal(create({ repos: ['site', 'app'] }).request.dependencies, undefined)
  // A ordem pedida para esta entrega substitui o grafo.
  const ordered = create({ sequence: ['site', 'api', 'app'] })
  assert.deepEqual([ordered.request.sequence, ordered.request.dependencies], [['site', 'api', 'app'], undefined])
  const one = repo => ordered.nodes.find(node => node.repo === repo && node.access === 'write' && node.profileId === 'developer' && !node.localFreeze)
  assert.ok(one('api').deps.includes(one('site').id))
})

test('dependência para projeto que saiu da equipe vira achado com correção, e ciclo vira erro', async () => {
  const domain = await team(null, { projectDependencies: { site: ['api', 'legado'], antigo: ['api'] } })
  const [finding] = projectFindings(domain)
  assert.deepEqual([finding.id, finding.severity, finding.title[1].nomes], ['projects.unknown', 'warning', 'legado, antigo'])
  assert.deepEqual(finding.fixes[0].changes[0], { what: finding.fixes[0].changes[0].what, from: 'site ← api, legado; antigo ← api', to: 'site ← api' })
  const fixed = updateDomain(domain, finding.fixes[0].patch)
  assert.deepEqual(fixed.settings.projectDependencies, { site: ['api'] })
  assert.deepEqual(projectFindings(fixed), [])
  // A validação não deixa salvar um ciclo. Se ele chegar por outro caminho, o diagnóstico diz.
  assert.throws(() => updateDomain(domain, { settings: { ...domain.settings, projectDependencies: { site: ['api'], api: ['site'] } } }))
  const looped = { ...domain, settings: { ...domain.settings, projectDependencies: { site: ['api'], api: ['site'] } } }
  const cycle = (await diagnose(looped)).findings.find(row => row.id === 'projects.cycle')
  assert.deepEqual([cycle.severity, cycle.evidence], ['error', ['site → api → site']])
})

test('porta presa a outro workspace vira aviso para quem vai subir um servidor', async () => {
  // O formato é o que o Orca 1.4.324 devolve em `orca ports --all --json`.
  const result = { platform: 'darwin', scannedAt: 1, ports: [
    { port: 3000, kind: 'workspace', processName: 'node', owner: { path: '/wt/api-outra', displayName: 'api-outra', confidence: 'cwd' } },
    { port: 5173, kind: 'workspace', processName: 'node', owner: { path: '/wt/site/apps/web', displayName: 'site', confidence: 'cwd' } },
    { port: 5432, kind: 'external', processName: 'postgres' },
    { port: 'x', kind: 'workspace' },
  ] }
  const calls = []
  const reading = await readPorts(async args => { calls.push(args); return result })
  assert.deepEqual(calls, [['ports', '--all']])
  assert.deepEqual(reading.ports.map(row => [row.port, row.kind, row.path]), [[3000, 'workspace', '/wt/api-outra'], [5173, 'workspace', '/wt/site/apps/web'], [5432, 'external', '']])
  // O que é do próprio workspace e o que não é de workspace nenhum ficam de fora.
  assert.deepEqual(busyElsewhere(reading.ports, ['/wt/site']), [{ port: 3000, workspace: 'api-outra' }])
  assert.deepEqual(busyElsewhere(reading.ports, ['/wt/sit']), [{ port: 3000, workspace: 'api-outra' }, { port: 5173, workspace: 'site' }])
  assert.deepEqual(await readPorts(async () => ({ unavailableReason: 'ssh', ports: [] })), { unavailable: 'ssh', ports: [] })
  const deliveries = [{ title: 'Novo campo', workspaces: { api: '/wt/api-outra', site: '/wt/site' } }, { title: 'Sem worktree', workspaces: {} }]
  assert.deepEqual(heldByDeliveries(reading.ports, deliveries).map(row => [row.port, row.title, row.repo]), [[3000, 'Novo campo', 'api'], [5173, 'Novo campo', 'site']])
  const domain = await team(null)
  const [finding] = portFindings(domain, { reading, deliveries })
  assert.deepEqual([finding.id, finding.severity, finding.title[1].n, finding.evidence.length], ['ports.held', 'info', 2, 2])
  assert.ok(finding.fixes.some(fix => fix.id === 'accept'))
  assert.deepEqual(portFindings(domain, { reading: { unavailable: 'ssh', ports: [] }, deliveries }), [])
  assert.deepEqual(portFindings(domain, { reading, deliveries: [] }), [])
})
