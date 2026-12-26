import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { applicable, inferApplicability, requestedOperations, roleOperations } from '../plugin/applicability.mjs'
import { observedCapabilities, verificationNeeds } from '../plugin/capabilities.mjs'
import { detectProject, detectStack, nearestModule } from '../plugin/project-stack.mjs'

const corpus = JSON.parse(await readFile(new URL('./fixtures/selecao/corpus.json', import.meta.url), 'utf8'))
const eligible = (tags, wanted, pending = false) => corpus.itens.filter(item => {
  const result = applicable(inferApplicability(item.id), { module: { tags }, operations: wanted })
  return result.eligible && Boolean(result.pending.length) === pending
}).map(item => item.id).sort()

test('a evidência do módulo decide; tag genérica e coincidência de texto não bastam', () => {
  for (const row of corpus.stack) {
    const operations = roleOperations[row.perfil].filter(name => !['contract', 'migration', 'accessibility'].includes(name))
    assert.deepEqual(eligible(row.tags, operations), [...row.esperado].sort(), row.caso)
    if (row.pendente) assert.deepEqual(eligible(row.tags, operations, true), row.pendente, row.caso)
  }
  assert.deepEqual(inferApplicability('cisco-ios-patterns').technologies, ['cisco-ios'])
  assert.deepEqual(inferApplicability('product-lens'), { operations: [], technologies: [], inferred: true })
})

test('o texto da tarefa aciona operações em idiomas diferentes e respeita negações', () => {
  for (const row of corpus.tarefas) {
    const operations = requestedOperations([row.texto])
    assert.deepEqual(operations, row.operacoes, row.caso)
    assert.deepEqual(eligible([], operations), row.esperado, row.caso)
  }
  assert.deepEqual(requestedOperations([undefined, 7, '']), [])
})

test('a versão só é comprovada por um número exato do mesmo módulo', () => {
  const applies = { operations: ['implement'], technologies: ['react'], version: '19.0' }
  const check = versions => applicable(applies, { module: { tags: ['react'], versions }, operations: ['implement'] })
  assert.deepEqual(check({}).pending, ['version'])
  assert.equal(check({ react: '19.1.0' }).eligible, true)
  assert.equal(check({ react: '18.3.1' }).eligible, false)
})

async function project(t, files) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-modulos-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}

test('módulos guardam a própria evidência e só herdam o que o workspace declara', async t => {
  const root = await project(t, {
    'package.json': { workspaces: ['apps/*', '!apps/legado'], devDependencies: { typescript: '5.9.2', react: '^19.0.0' }, segredo: 'nao-expor' },
    'apps/web app/package.json': { dependencies: { vite: '7.1.0' } },
    'apps/web app/playwright.config.ts': '',
    'apps/legado/package.json': { dependencies: { vue: '3.0.0' } },
    'servicos/api/go.mod': 'module exemplo',
    'servicos/api/deploy/Dockerfile': '',
  })
  const { modules, tags, partial } = await detectProject(root)
  assert.equal(partial, false)
  assert.deepEqual(await detectStack(root), { tags, partial })
  const module = path => modules.find(item => item.path === path)
  assert.deepEqual(module('apps/web app').tags, ['frontend', 'node', 'playwright', 'react', 'typescript', 'vite', 'web'])
  assert.deepEqual(module('apps/web app').versions, { typescript: '5.9.2', vite: '7.1.0' })
  assert.deepEqual(module('apps/web app').evidence.filter(row => row.shared).map(row => row.path), ['package.json'])
  assert.ok(!module('apps/legado').tags.includes('typescript'))
  assert.deepEqual(module('servicos/api').tags, ['docker', 'go'])
  assert.equal(nearestModule('servicos/api/deploy/k8s', modules), 'servicos/api')
  assert.equal(nearestModule('outro/lugar', modules), '.')
  assert.equal(nearestModule('outro', [{ path: 'apps/web' }]), null)
  assert.equal(JSON.stringify(modules).includes('nao-expor'), false)
})

test('padrões de workspace hostis não travam a leitura e sinais sem manifesto valem para o projeto', async t => {
  const patterns = Array.from({ length: 64 }, (_, index) => Array(60).fill('**').join('/') + '/' + index)
  const hostile = await project(t, { 'package.json': { workspaces: ['a/**', ...patterns] }, 'a/b/c/package.json': {}, 'x/y/z/package.json': {} })
  const start = performance.now()
  const { modules } = await detectProject(hostile)
  assert.ok(performance.now() - start < 1000)
  assert.equal(modules.find(item => item.path === 'a/b/c').evidence.length, 2)
  assert.equal(modules.find(item => item.path === 'x/y/z').evidence.length, 1)
  const loose = await detectProject(await project(t, { 'playwright.config.ts': '', 'servico/go.mod': 'module x' }))
  assert.deepEqual(loose.modules.map(item => [item.path, item.tags]), [['.', ['playwright', 'web']], ['servico', ['go']]])
})

test('ambientes diferentes registram o que comprovaram sem mudar a escolha da equipe', () => {
  const profile = { agente: 'claude', mcp: ['Vinculado', 'PorNome'], mcpBindings: [{ name: 'Vinculado' }] }
  const before = structuredClone(profile)
  const states = authorized => observedCapabilities(profile, { authorized }, 1).mcp.map(row => row.state)
  assert.deepEqual(states(['Vinculado', 'PorNome']), ['available', 'unknown'])
  assert.deepEqual(states(['PorNome']), ['missing', 'unknown'])
  assert.equal(observedCapabilities(profile, undefined), null)
  assert.deepEqual(profile, before)
  assert.deepEqual(verificationNeeds(['test', 'contract', 'implement'], {}), [{ need: 'contract', state: 'pending' }, { need: 'test', state: 'pending' }])
  assert.deepEqual(verificationNeeds(['test', 'contract'], { commands: ['npm test'], criteria: 2 }).map(row => row.by), ['criteria', 'project-checks'])
})
