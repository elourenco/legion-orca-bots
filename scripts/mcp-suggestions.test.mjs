import assert from 'node:assert/strict'
import test from 'node:test'
import { candidates, suggestions } from '../plugin/mcp-suggestions.mjs'
import { newDomain } from '../plugin/domains.mjs'

const team = await newDomain({ name: 'Equipe', workspace: '~/Workspace', repos: ['api', 'web'] })
const server = { id: 'custom', name: 'Atlas', status: 'available', source: 'orca', host: 'local',
  transport: 'http', agentsOff: [] }
const profile = id => team.profiles.find(row => row.id === id)
const list = (...names) => () => ({ tools: names.map(name => ({ name })) })

test('cada especialista recebe capacidades pertinentes sem depender do catálogo do autor', () => {
  const before = structuredClone(team)
  const examples = {
    researcher: 'run_report', planner: 'resolve-library-id', developer: 'find_symbols',
    'product-designer': 'listFrames', 'technical-writer': 'search_guides',
    'qa-engineer': 'get_test_results', reviewer: 'list_pull_requests',
  }
  for (const [id, tool] of Object.entries(examples)) {
    const groups = suggestions(profile(id), [server], list(tool))
    assert.ok(groups.some(group => group.matches.some(match => match.names.includes(tool))), id)
    assert.ok(suggestions(profile(id), [], list()).every(group => !group.matches.length && group.fallback))
  }
  assert.deepEqual(suggestions(profile('orchestrator'), [server], list('search_docs')), [])
  assert.deepEqual(team, before)
})

test('descrições, origem, skills personalizadas e listagem vazia prevalecem sobre nomes', () => {
  const custom = { ...profile('developer'), id: 'especialista', skills: ['research'] }
  const docs = { ...server, name: 'Docs locais' }
  const [hint] = suggestions(custom, [docs], () => undefined)
  assert.equal(hint.title, 'Documentação')
  assert.deepEqual(hint.matches[0].names, [])
  for (const result of [{ tools: [] }, { error: true }, { loading: true }]) {
    assert.deepEqual(suggestions(custom, [docs], () => result)[0].matches, [])
  }
  const evidence = { tools: [{ name: 'lookup', description: 'Consultar a documentação técnica' }] }
  const [group] = suggestions(custom, [docs, server], row => row === server ? evidence : undefined)
  assert.deepEqual(group.matches.map(match => match.names), [['lookup'], []])
  assert.equal(suggestions(custom, [server], list('get_trace')).length, 1)
  assert.ok(suggestions({ ...custom, skills: ['custom'] }, [server], list('get_trace'))
    .some(group => group.matches.length))
})

test('exclusões, legado, homônimos, transporte, política e catálogo desatualizado não ampliam o acesso', () => {
  const developer = profile('developer')
  const policy = { ...server, source: 'policy', transport: 'stdio', profiles: ['developer'] }
  assert.deepEqual(candidates(developer, [server, policy]), [server, policy])
  assert.deepEqual(candidates(developer, [
    { ...server, agentsOff: [developer.agente] }, { ...server, status: 'stale' },
    { ...server, name: 'Asaas' }, { ...server, pluginKey: 'asaas' },
    { ...server, host: 'remote' }, { ...server, transport: 'stdio' }, { ...policy, profiles: ['planner'] },
  ]), [])
  const legacy = { ...developer, mcp: [server.name] }
  assert.deepEqual(candidates(legacy, [server, policy]), [])
  assert.deepEqual(candidates({ ...legacy, mcpBindings: [server] },
    [policy, { ...server, id: 'changed' }, server]), [server])
})

test('nomes com maiúsculas internas são apenas indícios antes da listagem', () => {
  const rows = ['GitHub', 'CodeGraph', 'Context7'].map(name => ({ ...server, name }))
  const matches = suggestions(profile('developer'), rows, () => undefined).flatMap(group => group.matches)
  assert.deepEqual(new Set(matches.map(match => match.row.name)), new Set(rows.map(row => row.name)))
  assert.ok(matches.every(match => !match.names.length))
})
