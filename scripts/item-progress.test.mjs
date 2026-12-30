import assert from 'node:assert/strict'
import test from 'node:test'
import { itemProgress, projectItem } from '../plugin/item-progress.mjs'

const item = { uid:'unique',number:9,version:4,status:'in_progress',chat:{id:'chat'},owner:{botId:'bot'} }
const job = { id:'job',domainId:'team',state:'decision',intake:{ownsItem:true},runId:'run',item,
  botId:'bot',chatId:'chat',nodes:[],version:2,itemProgress:'needs_you' }
const store = { job:()=>job,domain:()=>({botId:'bot'}) }
const key = s=>s

test('só um Item próprio pode receber o marco, sem fechar trabalho maior ou substituir uma pergunta', async () => {
  assert.equal(itemProgress({...job,intake:{}}), null)
  assert.equal(itemProgress({...job,state:'done'}), null)
  assert.equal(itemProgress({...job,state:'running'}), 'in_progress')
  let calls = 0
  for (const patch of [{uid:'x'},{chat:{id:'other'}},{questions:['pending']},{version:null},{status:'waiting'}])
    await projectItem(store,job,{...item,...patch},async()=>{calls++},key)
  assert.equal(calls,0)
})

test('resposta perdida é conferida pela leitura do Item e um conflito não força o envio', async () => {
  for (const status of ['needs_you','waiting']) {
    const calls = []
    const result = await projectItem(store,job,item,async args=>{
      calls.push(args)
      if (args[2]==='set') throw Error('timeout')
      return {item:{...item,version:5,status}}
    },key)
    assert.deepEqual(calls,[['bot','item','set','9','--expected-version','4','--status','needs-you'],['bot','item','show','9']])
    assert.equal(result,status==='needs_you'?'confirmed':'pending')
  }
})
