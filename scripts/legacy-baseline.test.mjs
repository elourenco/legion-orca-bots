// Linha de base do modo legado. As provas aqui não dependem de rede e precisam continuar
// passando com as fontes externas desligadas, que é o estado de toda equipe existente.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { catalog, newDomain, templates } from '../plugin/domains.mjs'
import { newProfile, skillsForTarget } from '../plugin/profiles.mjs'
import { prepareWorker } from '../plugin/providers.mjs'
import { skillSuggestions } from '../plugin/skill-suggestions.mjs'
import { digest, Store } from '../plugin/store.mjs'
import { repositoryTargets } from '../plugin/targets.mjs'

const fixtures = new URL('./fixtures/selecao/', import.meta.url)
const corpus = JSON.parse(await readFile(new URL('corpus.json', fixtures), 'utf8'))
const markdown = (name, description, body = '# ' + name) => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`

test('o seletor legado reproduz os falsos positivos conhecidos', async () => {
  const domain = await newDomain({ name: 'Base', workspace: '~/Workspace', repos: ['app'] })
  const roles = await templates(domain)
  domain.skillOverrides = Object.fromEntries(corpus.itens.map(item => [item.id, markdown(item.id, item.description)]))
  const library = await catalog(domain)
  const known = new Set(corpus.itens.map(item => item.id))
  const names = library.filter(row => known.has(row.name)).map(row => ({ ...row, override: true }))
  for (const row of corpus.stack) {
    const profile = domain.profiles.find(item => item.id === row.perfil)
    const found = skillSuggestions(profile, roles, names, row.tags).map(item => item.name)
    for (const name of row.legado_indevido) assert.ok(found.includes(name), row.caso + ' · ' + name)
    assert.deepEqual(skillSuggestions(profile, roles, [...names].reverse(), row.tags).map(item => item.name), found, row.caso)
  }
})

// Equipes com sete e oito perfis, um perfil próprio, rascunho, override homônimo e vínculos MCP.
async function teams() {
  const eight = await newDomain({ name: 'Oito', workspace: '/tmp/legion-base', repos: ['app', 'api'] },
    { id: 'lead-8', name: 'Lead 8', agent: 'claude' })
  const [app, api] = repositoryTargets(eight)
  const extra = { ...newProfile('auditoria'), nome: 'Auditoria', modelo: 'modelo-exemplo', soul: 'Audite o módulo.', enabled: true,
    skills: ['code-review', 'procedimento-local'] }
  eight.profiles.push(extra)
  eight.draftProfiles = [newProfile('rascunho')]
  eight.skillOverrides = { 'code-review': markdown('code-review', 'Revisão da equipe'), 'procedimento-local': markdown('procedimento-local', 'Local') }
  const qa = eight.profiles.find(item => item.id === 'qa-engineer')
  qa.projectSkills = [{ targetKey: app.key, skills: ['detox-skill'] }, { targetKey: api.key, skills: ['procedimento-local'] }]
  const developer = eight.profiles.find(item => item.id === 'developer')
  developer.mcp = ['Local', 'Web']
  developer.mcpBindings = [{ id: 'a', source: 'orca', host: 'local', transport: 'stdio', name: 'Local' },
    { id: 'b', source: 'orca', host: 'local', transport: 'http', name: 'Web', access: [{ repo: 'app', targetKey: app.key, tools: ['read_item'] }] }]
  const seven = await newDomain({ name: 'Sete', workspace: '/tmp/legion-base-7', repos: ['app'] }, { id: 'lead-7', name: 'Lead 7', agent: 'codex' })
  seven.profiles = seven.profiles.filter(item => item.id !== 'product-designer')
  seven.profiles.find(item => item.id === 'technical-writer').enabled = false
  return [eight, seven]
}

test('abrir, consultar, desistir e reiniciar não regrava equipes existentes', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'legion-base-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  let store = new Store(folder)
  const saved = (await teams()).filter(team => team.routes).map(team => store.saveDomain(team, randomUUID()))
  const picture = db => db.db.prepare('SELECT domain,revision,body,hash FROM versions ORDER BY domain,revision').all()
    .concat(db.db.prepare('PRAGMA user_version').all()).map(row => ({ ...row }))
  const before = picture(store)
  const selection = db => saved.map(({ id }) => {
    const team = db.domain(id)
    return repositoryTargets(team).map(target => team.profiles.map(profile => [profile.id, target.alias, skillsForTarget(profile, target)]))
  })
  const chosen = selection(store)
  const roles = await templates(saved[0])
  for (const team of saved) {
    const library = await catalog(team)
    for (const profile of team.profiles) skillSuggestions(profile, roles, library, ['react-native', 'go'])
  }
  store.close()
  store = new Store(folder)
  assert.deepEqual(picture(store), before)
  assert.deepEqual(selection(store), chosen)
  assert.equal(before.at(-1).user_version, 1)
  store.close()
})

test('o briefing legado normalizado continua igual ao registrado', async t => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'legion-briefing-')))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  await mkdir(join(workspace, 'docs'))
  const [team] = await teams()
  const [app] = repositoryTargets(team)
  const profile = { ...newProfile('auditoria'), nome: 'Auditoria', modelo: 'modelo-exemplo', soul: 'Audite o módulo.', enabled: true,
    skills: ['curta'], projectSkills: [{ targetKey: app.key, skills: ['longa'] }] }
  profile.permissions.paths = ['docs']
  const launch = await prepareWorker({ profile, target: app, workspace, task: 'Confira o guia.', runId: 'run_base',
    skillOverrides: { curta: markdown('curta', 'Procedimento curto'), longa: markdown('longa', 'Procedimento longo', 'x'.repeat(9000)) } })
  t.after(() => launch.cleanup())
  const text = (await readFile(launch.specFile, 'utf8')).replaceAll(launch.contextDir, '<contexto>').replaceAll(workspace, '<projeto>')
  const golden = new URL('briefing-legado.md', fixtures)
  if (process.env.LEGION_REGISTRAR_BASE === '1') await writeFile(golden, text)
  assert.equal(digest(text), digest(await readFile(golden, 'utf8')))
})
