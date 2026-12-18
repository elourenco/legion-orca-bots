import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { diagnoseMcp, openMcp, probeIntegration } from '../plugin/mcp-broker.mjs'

// This fixture uses stdio and has no account configuration or network calls.
const fixtureProgram = String.raw`
import { createInterface } from 'node:readline'
for await (const line of createInterface({ input:process.stdin })) {
  const { method, id, params } = JSON.parse(line)
  if (id === undefined) continue
  let result
  if (method === 'initialize') {
    result = { protocolVersion:'2025-11-25', capabilities:{tools:{}} }
  } else if (method === 'tools/list') {
    const annotations = process.argv[1] === 'destructive' ? {readOnlyHint:true,destructiveHint:true} : {readOnlyHint:true}
    result = {tools:[
      {name:'lookup', annotations, inputSchema:{
        type:'object', properties:{query:{type:'string'},tenant:{type:'string'}}, required:['query','tenant'],
      }},
      {name:'unapproved', annotations:{readOnlyHint:true}},
    ]}
  } else if (method === 'tools/call') {
    const args = params.arguments
    if (args.query === 'refuse') {
      result = {isError:true,content:[{type:'text',text:'controlled failure'}]}
    } else if (args.query === 'malformed') {
      process.stdout.write('invalid-json\n')
      continue
    } else {
      result = {content:[
        {type:'text',text:JSON.stringify({args,method:params.name,allowed:process.env.LEGION_MCP_TEST,absent:process.env.UNRELATED_FIXTURE})},
        {type:'text',text:'ghp_'+'q'.repeat(36)},
        {type:'image',data:'ignored'},
      ]}
    }
  }
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n')
}
`

const profile = { id: 'researcher', mcp: ['Fixture'], herdar_mcp: false, github_leitura: false, github_toolsets: '' }
const env = { LEGION_MCP_TEST: 'scope-fixture', UNRELATED_FIXTURE: 'should-not-inherit' }

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-mcp-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const workspace = await realpath(folder)
  const server = {
    id: 'fixture', name: 'Fixture', command: process.execPath,
    args: ['--input-type=module', '-e', fixtureProgram, '--', 'readonly'],
    profiles: [profile.id], workspaces: [workspace], env: ['LEGION_MCP_TEST'],
    tools: [{ name: 'lookup', inputs: ['query'], fixed: { tenant: 'atlas' } }],
  }
  return { server, options: { workspace, env, load: async () => [server] } }
}

test('autoriza somente o MCP registrado para o perfil e checkout canônicos', async t => {
  const { server, options } = await fixture(t)
  assert.equal((await diagnoseMcp(profile, options)).grants.length, 1)
  for (const [candidate, config] of [
    [{ ...profile, herdar_mcp: true }, [server]],
    [{ ...profile, id: 'reviewer' }, [server]],
    [{ ...profile, mcp: ['Outro'] }, [server]],
    [profile, [server, server]],
    [profile, [{ ...server, command: 'node' }]],
    [profile, [{ ...server, env: ['UNRELATED_FIXTURE'] }]],
    [profile, [{ ...server, tools: [{ ...server.tools[0], inputs: ['query', 'tenant'] }] }]],
    [{ ...profile, mcp: ['GitHub'] }, [{ ...server, name: 'GitHub' }]],
    [{ ...profile, mcp: ['GitHub'], github_leitura: true, github_toolsets: 'issues' },
      [{ ...server, name: 'GitHub', tools: [{ ...server.tools[0], toolset: 'repos' }] }]],
  ]) {
    const result = await diagnoseMcp(candidate, { ...options, load: async () => config })
    assert.deepEqual(result.grants, [])
    assert.equal(result.issues.length, 1)
  }
  assert.deepEqual((await diagnoseMcp(profile, { ...options, workspace: join(options.workspace, 'missing') })).grants, [])
  assert.deepEqual((await diagnoseMcp(profile, { ...options, load: async () => { throw new Error('fixture') } })).grants, [])
})

test('stdio aplica filtros de ferramentas, argumentos fixos e ambiente mínimo', async t => {
  const { options } = await fixture(t)
  const { grants } = await diagnoseMcp(profile, options)
  const broker = await openMcp(grants, options)
  t.after(() => broker.cleanup())
  assert.deepEqual(broker.tools.map(tool => tool.name), ['fixture__lookup'])
  assert.deepEqual(broker.tools[0].inputSchema, {
    type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false,
  })
  const result = await broker.call('fixture__lookup', { query: 'alfabeto' })
  assert.equal(result.content.length, 1)
  assert.deepEqual(JSON.parse(result.content[0].text), {
    args: { query: 'alfabeto', tenant: 'atlas' }, method: 'lookup', allowed: 'scope-fixture',
  })
  for (const args of [{ query: '/tmp' }, { query: '../cadastro' }, { query: 'a\\b' },
    {}, { query: 123 }, { query: true }, { query: ['must be scalar'] },
    { query: 'a'.repeat(2001) }, { query: 'ghp_' + 'm'.repeat(36) },
    { query: 'alfabeto', tenant: 'outro' }, { query: 'alfabeto', other: true }]) {
    await assert.rejects(broker.call('fixture__lookup', args), /permission/)
  }
  await assert.rejects(broker.call('fixture__unapproved', { query: 'x' }), /permission/)
  await assert.rejects(broker.call('fixture__lookup', { query: 'refuse' }), /permission/)
  await assert.rejects(broker.call('fixture__lookup', { query: 'x' }, {
    signal: AbortSignal.abort(new Error('cancelled')),
  }), /cancelled/)
})

test('consulta de prova usa a política local e distingue listagem de operação', async t => {
  const { options, server } = await fixture(t)
  const { workspace } = options
  const probe = (arguments_, name = 'lookup') => probeIntegration(profile, 'Fixture', workspace, undefined, {
    ...options, load: async () => [{ ...server, probe: { name, arguments: arguments_ } }],
  })
  assert.equal((await probeIntegration(profile, 'Fixture', workspace, undefined, options)).status, 'unknown')
  assert.equal((await probeIntegration(profile, 'Outro', workspace, undefined, options)).status, 'unavailable')
  const success = await probe({ query: 'identidade-fixture' })
  assert.equal(success.status, 'operational')
  assert.doesNotMatch(success.message, /identidade-fixture|scope-fixture/)
  assert.equal((await probe({ query: 'refuse' })).status, 'error')
  assert.equal((await probe({ query: false })).status, 'error')
  assert.equal((await probe({})).status, 'error')
  assert.equal((await probe({ query: 'x', tenant: 'outra' })).status, 'unavailable')
  assert.equal((await probe({}, 'unapproved')).status, 'unavailable')
})

test('conexão rejeita alterações na política, ambiente incompleto e anúncio destrutivo', async t => {
  const { options, server } = await fixture(t)
  const { grants } = await diagnoseMcp(profile, options)
  await assert.rejects(openMcp(grants, { ...options, load: async () => [{ ...server, args: [] }] }), /permission/)
  await assert.rejects(openMcp(grants, { ...options, env: {} }), /permission/)
  const destructive = { ...server, args: [...server.args.slice(0, -1), 'destructive'] }
  const launch = { ...options, load: async () => [destructive] }
  await assert.rejects(openMcp((await diagnoseMcp(profile, launch)).grants, launch), /permission/)
})

test('resposta stdio inválida bloqueia chamadas posteriores', async t => {
  const { options } = await fixture(t)
  const { grants } = await diagnoseMcp(profile, options)
  const broker = await openMcp(grants, options)
  t.after(() => broker.cleanup())
  await assert.rejects(broker.call('fixture__lookup', { query: 'malformed' }), /unavailable/)
  await assert.rejects(broker.call('fixture__lookup', { query: 'next' }), /permission/)
})
