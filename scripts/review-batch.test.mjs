import assert from 'node:assert/strict'
import {test} from 'node:test'
import {pullIdentity} from '../plugin/hosts.mjs'
import {prepareAnswers, preflightAnswers, runAnswers} from '../plugin/review-batch.mjs'
import {reviewPoints} from '../plugin/review-points.mjs'
import {sanitizeReviewText} from '../plugin/follow-github.mjs'
import {answersView, batchResults} from '../plugin/review-actions-view.mjs'

const url='https://github.com/example/api/pull/42'
function scenario({resolve=true,reopen=true}={}) {
  const thread={id:'thread',isResolved:false,messages:[{id:'root',body:'<script>foo</script>',updatedAt:'1'}]}
  const live={nodeId:'pr',identity:pullIdentity(url),head:'v1',base:'main',state:'open',
    reading:{complete:true,stable:true},review:{complete:true,threads:[thread],comments:[],reviews:[]}}
  const points=reviewPoints(live.review)
  const job={id:'j',revision:'v1',pullRequests:{api:{url}},publication:{repos:[{repo:'api',head:'v2',pushed:{head:'v2'},receipt:{url,head:'v2'}}]},
    reviewRounds:[{source:'pull-request',comments:points.map(p=>({...p,repo:'api',pointId:p.id,url}))}]}
  const input=[{id:'thread',repo:'api',body:'Corrigido com o commit v2',resolve,reopen}]
  const log=[], saved=[]
  const read=async()=>structuredClone(live)
  const send=async (_,kind,args)=>{
    log.push(kind)
    assert.equal(saved.at(-1).points[0].effects[kind==='thread'?'reply':kind].token,args.clientMutationId)
    if (kind==='thread') {
      thread.messages.push({id:'answer',body:args.body,updatedAt:'2'})
      return {id:'answer'}
    }
    thread.isResolved=kind==='resolve'
    thread.resolvedBy=thread.isResolved?'legion':''
    return {id:thread.id,isResolved:thread.isResolved,resolvedBy:{login:thread.resolvedBy}}
  }
  const prepare=async()=>{
    const points=prepareAnswers(job,input)
    await preflightAnswers(points,read)
    job.answerBatch={id:'a',jobId:'j',revision:'v1',points}
    live.head='v2'
  }
  const run=(overrides={})=>runAnswers(job,{read,send,save:()=>saved.push(structuredClone(job.answerBatch)),authorize:()=>{},...overrides})
  return {job,live,thread,log,prepare,run,send,input}
}
test('prévia escapa conteúdo, rejeita IDs repetidos e não permite reabrir uma divergência',async()=>{
  const f=scenario()
  assert.doesNotMatch(answersView(f.job),/<script>/)
  assert.throws(()=>prepareAnswers(f.job,[...f.input,...f.input]),/setup/)
  assert.throws(()=>prepareAnswers(f.job,[{...f.input[0],resolve:false}]),/setup/)
  f.live.reading.complete=false
  await assert.rejects(f.prepare(),/changed/)
})
test('a resposta do próprio lote não cria novidade e replay não duplica efeitos',async()=>{
  for (const resolve of [true,false]) {
    const f=scenario({resolve,reopen:resolve})
    await f.prepare()
    await f.run()
    await f.run()
    assert.deepEqual(f.log,resolve?['thread','resolve']:['thread'])
    assert.equal(f.thread.isResolved,resolve)
    assert.match(batchResults(f.job),/api/)
  }
})
test('resposta com caractere invisível ou comentário HTML é confirmada pelo texto que a leitura devolve',async()=>{
  const f=scenario()
  f.input[0].body='Corrigido\u200b no commit v2 <!-- nota -->'
  await f.prepare()
  // A leitura do PR entrega o texto já sem o que fica escondido de quem lê.
  await f.run({send:async(point,kind,args)=>{
    const result=await f.send(point,kind,args)
    if (kind==='thread') f.thread.messages.at(-1).body=sanitizeReviewText(args.body)
    return result
  }})
  assert.deepEqual([f.log,f.job.answerBatch.points[0].state,f.thread.isResolved],[['thread','resolve'],'resolved',true])
})
test('edição anterior impede escrita; mudança após a resposta não fecha a thread',async()=>{
  for (const when of ['before','after']) {
    const f=scenario()
    await f.prepare()
    if (when==='before') f.thread.messages[0].updatedAt='9'
    await f.run({send:async(...args)=>{const reply=await f.send(...args);f.thread.messages[0].updatedAt='9';return reply}})
    assert.deepEqual(f.log,when==='before'?[]:['thread'])
    assert.equal(f.job.answerBatch.points[0].state,'stale')
  }
})
test('comentário concorrente só reabre a própria resolução com autorização vigente',async()=>{
  for (const condition of ['authorized','denied','other']) {
    const f=scenario({reopen:condition!=='denied'})
    await f.prepare()
    await f.run({send:async(...args)=>{
      const response=await f.send(...args)
      if (args[1]==='resolve') {
        f.thread.messages.push({id:'new',updatedAt:'3',body:'Ainda falta o teste'})
        if (condition==='other') f.thread.resolvedBy='reviewer'
      }
      return response
    }})
    await f.run()
    assert.deepEqual(f.log,condition==='authorized'?['thread','resolve','reopen']:['thread','resolve'])
    assert.equal(f.job.answerBatch.points[0].state,condition==='authorized'?'reopened':'uncertain')
  }
})
test('queda após efeito, reinício, revogação e mudança de SHA não repetem mutação',async()=>{
  for(const lose of ['thread','resolve','reopen']) {
    const f=scenario()
    await f.prepare()
    await f.run({send:async(...args)=>{
      const r=await f.send(...args)
      if(args[1]==='resolve') f.thread.messages.push({id:'late',updatedAt:'3',body:'Novo'})
      if(args[1]===lose) throw Error('timeout')
      return r
    }})
    const sent=[...f.log]
    f.job.answerBatch=structuredClone(f.job.answerBatch)
    await f.run()
    assert.deepEqual(f.log,sent)
  }
  const f=scenario()
  await f.prepare()
  await assert.rejects(f.run({authorize:()=>{throw Error('permission')}}),/permission/)
  f.live.head='v3'
  await f.run()
  assert.deepEqual(f.log,[])
})

test('um ajuste intermediário não apaga os pontos selecionados do PR',async()=>{
  const f=scenario()
  f.job.reviewRounds.push({note:'Ajustar novamente',comments:[]})
  assert.match(answersView(f.job),/data-answer/)
  await f.prepare()
  await f.run()
  assert.deepEqual(f.log,['thread','resolve'])
})

test('alteração no mesmo instante é percebida pelo conteúdo e merge nunca inicia resposta',async()=>{
  for(const state of ['open','merged']){
    const f=scenario()
    await f.prepare()
    f.live.state=state
    if(state==='open')f.thread.messages[0].body='Edição com o mesmo timestamp'
    await f.run()
    assert.deepEqual(f.log,[])
    assert.equal(f.job.answerBatch.points[0].state,state==='open'?'stale':'uncertain')
  }
})
