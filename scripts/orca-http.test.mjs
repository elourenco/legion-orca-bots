import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cli } from '../plugin/orca.mjs'
import { diagnoseMcp, listHttpTools, openMcp, probeIntegration } from '../plugin/mcp-broker.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { changedBindings } from '../plugin/mcp-catalog.mjs'
import { repositoryTargets } from '../plugin/targets.mjs'
import { validateProfiles } from '../plugin/profiles.mjs'
import { policyHash } from '../plugin/executions.mjs'

const program = String.raw`
import {createInterface} from 'node:readline'
const inputSchema = {type:'object',properties:{query:{type:'string'}},required:['query']}
const tool = {name:'search-guides',description:'Consult product guides',annotations:{readOnlyHint:true,destructiveHint:false},inputSchema}
for await(const line of createInterface({input:process.stdin})){
  const {method,id,params} = JSON.parse(line)
  if (id === undefined) continue
  const result = method === 'initialize' ? {capabilities:{tools:{}},protocolVersion:'2025-11-25'} :
    method === 'tools/list' ? {tools:process.argv[1]==='off' ? [] : [
      tool, {...tool,name:'search_guides'}, {...tool,name:'edit',annotations:{readOnlyHint:false}},
      {...tool,name:'unknown',annotations:{}}, {...tool,name:'delete',annotations:{readOnlyHint:true,destructiveHint:true}},
      {...tool,name:'auth',inputSchema:{type:'object',properties:{password:{type:'string'}},required:['password']}}
    ]} : {content:[{type:'text',text:params.name+' '+params.arguments.query}]}
  process.stdout.write(JSON.stringify({id,jsonrpc:'2.0',result})+'\n')
}
`

async function fixture() {
  const domain = await newDomain({ name: 'Demo', workspace: '~/Workspace', repos: ['api', 'ui'] })
  const [target, other] = repositoryTargets(domain)
  const profile = domain.profiles.find(row => row.id === 'developer')
  const binding = { name: 'Docs da empresa', id: 'org-1', transport: 'http', host: 'local', source: 'orca',
    access: [{repo: target.alias, targetKey: target.key, tools:['search-guides']}] }
  profile.mcp = [binding.name]
  profile.mcpBindings = [binding]
  const state = { disabled: false, count: 0, server: {id: binding.id, name: binding.name, transport:'http', agentsOff:[]} }
  const options = { workspace: process.cwd(), target, load: async () => [],
    env: { LEGION_CODEX_API_KEY: 'must-not-leak', ORCA_WORKSPACE_ID:'unrelated' },
    read: async () => ({ servers:[state.server] }),
    start(command, args, opts) {
      assert.equal(command, cli)
      assert.deepEqual(args, ['mcp','connect','org-1','--agent',profile.agente,'--environment','local'])
      assert.equal(opts.cwd, process.cwd())
      assert.equal(opts.env.LEGION_CODEX_API_KEY, undefined)
      assert.equal(opts.env.ORCA_WORKSPACE_ID, undefined)
      state.count++
      return spawn(process.execPath, ['--input-type=module','-e',program,'--',state.disabled?'off':'on'],opts)
    } }
  return {domain,target,other,profile,binding,state,options}
}

test('servidor arbitrário do Orca usa somente as operações de leitura escolhidas para este projeto', async t => {
  const {profile,other,binding,options,state} = await fixture()
  const inventory = await listHttpTools(binding,profile,options.workspace,options)
  assert.deepEqual(inventory.tools.map(t=>t.name), ['search-guides','search_guides'])
  assert.deepEqual((await diagnoseMcp(profile,{...options,target:other})).grants, [])
  const {grants} = await diagnoseMcp(profile,options)
  assert.equal(grants.length,1)
  const broker = await openMcp(grants,options)
  t.after(broker.cleanup)
  assert.equal(broker.tools.length,1)
  const [tool] = broker.tools
  assert.equal(tool.annotations.readOnlyHint,true)
  assert.match(tool.name,/__search_guides$/)
  assert.equal((await broker.call(tool.name,{query:'demo'})).content[0].text,'search-guides demo')
  await assert.rejects(broker.call('edit',{}),/permission/)
  assert.equal((await probeIntegration(profile,binding.name,options.workspace,undefined,options)).status,'unknown')
  state.disabled = true
  await assert.rejects(broker.call(tool.name,{query:'removed'}),/permission/)
  const count = state.count
  state.server.agentsOff = [profile.agente]
  await assert.rejects(broker.call(tool.name,{query:'excluded'}),/permission/)
  state.server = {...state.server, agentsOff:[], id:'recreated'}
  await assert.rejects(broker.call(tool.name,{query:'replaced'}),/permission/)
  assert.equal(state.count,count)
})

test('vínculo sem escolha não concede acesso e alterações de ferramentas alteram a política', async () => {
  const {domain,profile,binding,options} = await fixture()
  const before = structuredClone(domain)
  const previous = before.profiles.find(p=>p.id===profile.id)
  delete previous.mcpBindings[0].access
  assert.deepEqual((await diagnoseMcp(previous,options)).grants,[])
  assert.equal(changedBindings(before,domain)[0].added.length,1)
  assert.equal(changedBindings(domain,before).length,0)
  assert.notEqual(policyHash(previous,before),policyHash(profile,domain))
  assert.deepEqual(validateProfiles(domain.profiles),[])
  const duplicate = structuredClone(binding.access[0])
  binding.access.push(duplicate)
  assert.match(validateProfiles(domain.profiles).join(' '),/vínculos MCP/)
  binding.access.pop()
  for(const name of ['Asaas','GitHub']){
    profile.mcp = [name]
    binding.name = name
    profile.github_leitura = true
    profile.github_toolsets = name==='GitHub'?'repos':''
    assert.match(validateProfiles(domain.profiles).join(' '),/vínculos MCP/)
    assert.deepEqual((await diagnoseMcp(profile,options)).grants,[])
  }
})
