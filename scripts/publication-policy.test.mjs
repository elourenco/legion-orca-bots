import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDomain} from '../plugin/domains.mjs'
import {strategy} from '../plugin/executions.mjs'
import {suggestedGroups, linkCommitEvidence} from '../plugin/commit-proposal.mjs'
import {pullIdentity} from '../plugin/hosts.mjs'
import {ticketPlan,syncTicket} from '../plugin/ticket-sync.mjs'
import {followState} from '../plugin/follow.mjs'
import {actionable} from '../plugin/review-actions-view.mjs'

test('preparação sob demanda tem acesso de leitura e consome somente propostas da revisão corrente',async()=>{
  const domain=await newDomain({name:'Equipe',workspace:'/tmp/projetos',repos:['api']})
  const input={stage:'entrega',title:'Alterar API',repos:['api']}
  assert.ok(!strategy(domain,input).nodes.some(n=>n.id==='preparar-publicacao'))
  const job=strategy(domain,{...input,preparePublication:true})
  const step=job.nodes.find(n=>n.id==='preparar-publicacao')
  assert.equal(step.access,'read')
  assert.equal(step.profileId,'developer')
  assert.deepEqual(job.nodes.find(n=>n.type==='finish').deps,[step.id])
  job.revision='v1'
  step.state='done'
  step.result={summary:JSON.stringify({revision:'v1',repos:[{repo:'api',groups:[
    {paths:['a','a.test'],message:'A',tree:'untrusted'}, {paths:['b'],message:'B'}]}]})}
  const groups=suggestedGroups(job,'api')
  assert.equal(groups.length,2)
  assert.equal(groups[0].tree,undefined)
  assert.equal(linkCommitEvidence(job,'api',groups)[0].proposal,'v1')
  job.revision='v2'
  assert.equal(suggestedGroups(job,'api'),undefined)
})
test('parecer superado continua no histórico mas deixa de aparecer como ação',()=>{
  const review={complete:true,comments:[],threads:[],reviews:[
    {id:'old',author:'a',state:'CHANGES_REQUESTED',body:'mudar'},
    {id:'new',author:'a',state:'APPROVED',body:'ok'}]}
  assert.deepEqual(actionable({review}),[])
  assert.equal(review.reviews.length,2)
})
function fixture() {
  const url='https://github.com/example/api/pull/5'
  const issue='https://github.com/example/api/issues/7'
  const repo={repo:'api',remote:'https://github.com/example/api.git',head:'h',base:'main',receipt:{head:'h',url,number:5}}
  const pull={state:'merged',identity:pullIdentity(url),head:'h',baseRef:'main',mergeCommit:'m',testedHead:'h',
    checks:{complete:true,policyKnown:true,satisfied:true},reading:{stable:true,complete:true},review:{complete:true}}
  const job={id:'id',domainId:'team',domainRevision:1,revision:'v1',state:'done',botId:'bot',request:{source:issue},
    publication:{phase:'done',repos:[repo]},follow:{pulls:{api:pull}},deliveryContract:{policies:{ticketSync:'controlled'}}}
  let current=structuredClone(job)
  const domain={botId:'bot',revision:1,settings:{write:true}}
  const store={job:()=>structuredClone(current),domain:()=>domain,atomic:fn=>fn(),put:x=>{current=structuredClone(x)}}
  const ticket={node_id:'issue',number:7,state:'open',html_url:issue,updated_at:'2026-01-01'}
  let writes=0
  const api=async (_,write)=>{
    if(write){writes++;ticket.state='closed';throw Error('timeout')}
    return structuredClone(ticket)
  }
  return {job,domain,store,api,count:()=>writes}
}
test('o encerramento distingue merge de pendência no lote e exclusão explícita de um PR',()=>{
  const {job}=fixture()
  job.publication.phase='follow'
  job.publication.repos.push({repo:'app',skipped:true})
  assert.equal(followState(job).complete,true)
  job.answerBatch={points:[{state:'uncertain'}]}
  assert.equal(followState(job).complete,false)
  job.answerBatch.points[0].state='resolved'
  assert.equal(followState(job).complete,true)
})
test('issue requer permissão, reconcilia perda de resposta e nunca repete o PATCH',async()=>{
  const {job,store,domain,api,count}=fixture()
  assert.equal(await ticketPlan(job,domain,false,api),null)
  job.ticketPlan=await ticketPlan(job,domain,true,api)
  store.put(job)
  await Promise.all([syncTicket(store,job,api),syncTicket(store,job,api)])
  assert.equal(count(),1)
  assert.equal(store.job().ticketPlan.state,'closed')
  await syncTicket(store,store.job(),api)
  assert.equal(count(),1)
})
test('revogação após prévia, merge manual ou evidência obsoleta não fecham issue',async()=>{
  for (const reason of ['revoked','manual','old','crash']) {
    const {job,store,domain,api,count}=fixture()
    job.ticketPlan=await ticketPlan(job,domain,true,api)
    if(reason==='revoked') domain.revision++
    if(reason==='manual') job.manualClosure={at:1}
    if(reason==='old') job.follow.pulls.api.head='other'
    if(reason==='crash') job.ticketPlan.state='sending'
    store.put(job)
    if(reason==='revoked') await assert.rejects(syncTicket(store,job,api),/revoked/)
    else await syncTicket(store,job,api)
    assert.equal(count(),0)
  }
})

test('arquivo compartilhado sem árvore aprovada usa o grupo único da inspeção',async()=>{
  const {publicationCommand}=await import('../plugin/publication.mjs')
  const job={id:'j',domainId:'d',revision:'v1',version:3,state:'decision',managedDelivery:true,gate:'publication',
    branchReady:true,request:{title:'Entrega',repos:['api']},branchBindings:{api:{branch:'feature',base:'main',workspace:'/tmp/test'}},
    nodes:[{id:'preparar-publicacao',state:'done',result:{summary:JSON.stringify({revision:'v1',repos:[{repo:'api',
      groups:[{paths:['shared'],message:'A'},{paths:['shared'],message:'B'}]}]})}}],repositoryRevisions:{api:{head:'h'}},events:[]}
  const {DatabaseSync}=await import('node:sqlite')
  let persisted=job
  const store={db:new DatabaseSync(':memory:'),atomic:fn=>fn(),job:()=>structuredClone(persisted),domain:()=>({settings:{}}),put:j=>{j.version++;persisted=structuredClone(j)},audit(){}}
  let inspected=false
  await publicationCommand(store,{domainId:'d',jobId:'j',version:3,action:'inspect'},{
    verify:async()=>{},policy:()=>{},ops:{inspectRepo:async ctx=>{
      assert.equal(ctx.commitGroups,undefined)
      inspected=true
      return {files:[{path:'shared',diff:'+novo'}],groups:[{message:'A e B',paths:['shared']}]}
    }}
  })
  assert.equal(persisted.publication.repos[0].groups.length,1)
  store.db.close()
  assert.equal(inspected,true)
})
