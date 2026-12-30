import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diagnosePull, pullDemand, verifyPullTarget } from '../plugin/pull-intake.mjs'
import { pullIdentity } from '../plugin/hosts.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { strategy } from '../plugin/executions.mjs'
const source='https://github.com/org/app/pull/42'
const live={ state:'open',identity:pullIdentity(source), head:'a'.repeat(40),base:'b'.repeat(40),headRef:'pr/feature',baseRef:'main',
  conflict:true,reading:{complete:true,stable:true},review:{complete:true,version:'snapshot',threads:[],comments:[],reviews:[]},permission:'WRITE',sourceRepository:'org/app'}
const domain = await newDomain({name:'PRs',workspace:'/tmp/legion-mock',repos:['app']})
const options = {command:async (_,args)=>args[0]==='remote'?'git@github.com:org/app.git':'c'.repeat(40),read:async()=>live}
const demand = {title:'Revisar PR',repos:['app'],source,pullMode:'review',stage:'entrega'}

test('review explícito é somente leitura, sem criar branch e com Reviewer',async()=>{
  const {request,pull}=await pullDemand(domain,demand,options)
  const plan=strategy(domain,request)
  assert.equal(pull.number,42)
  assert.equal(plan.request.stage,'consulta')
  assert.ok(plan.nodes.some(n=>n.profileId==='reviewer'))
  assert.equal(plan.nodes.some(n=>n.access==='write'),false)
})
test('a URL, o repositório e a revisão limitam a adoção',async()=>{
  const result=await diagnosePull(domain,{source:'#42',repo:'app'},options)
  assert.equal(result.url,source)
  assert.equal(result.ancestor,'c'.repeat(40))
  await assert.rejects(diagnosePull(domain,{source:source.replace('/app/','/api/'),repo:'app'},options),/review-link/)
  for (const patch of [{head:'d'.repeat(40)},{base:'d'.repeat(40)},{permission:'READ'},{state:'closed'},{sourceRepository:'other/app'}])
    await assert.rejects(verifyPullTarget(result,async()=>({...live,...patch})),/changed/)
})
test('fork ou ancestral ausente mantém diagnóstico sem liberar correção',async()=>{
  const opts={...options,read:async()=>({...live,sourceRepository:'fork/app'})}
  assert.equal((await diagnosePull(domain,{source,repo:'app'},opts)).writable,false)
  await assert.rejects(pullDemand(domain,{...demand,pullMode:'conflict'},opts),/permission/)
  await assert.rejects(pullDemand(domain,{...demand,pullMode:'conflict'},{...options,command:async(_,a)=>a[0]==='remote'?'https://github.com/org/app.git':''}),/permission/)
})
