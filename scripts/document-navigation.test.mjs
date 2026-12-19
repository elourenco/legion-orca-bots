import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../plugin/store.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { createExecution } from '../plugin/executions.mjs'
import { inJob, leadReport } from '../plugin/runtime.mjs'
import { documentCard, registerDocuments } from '../plugin/document-navigation.mjs'

test('duas conexões, respostas invertidas, Home, plugin e versão exatos', async t => {
  const folder = await mkdtemp(join(tmpdir(),'legion-navigation-'))
  const db = new Store(folder)
  const handlers = {}
  const dispose = registerDocuments({panels:{post(){}}},(key,fn) => {handlers[key]=fn},() => db,folder)
  t.after(async () => { dispose(); db.close(); await rm(folder,{recursive:true}) })
  const bot = {id:randomUUID(),name:'Atlas',agent:'claude'}
  const domain = db.saveDomain(await newDomain({name:'Atlas',workspace:'/tmp/atlas',repos:['app']},bot),randomUUID())
  const chatId = randomUUID()
  const {id} = createExecution(db,{domainId:domain.id,domainRevision:domain.revision,source:'chat',requestId:randomUUID(),
    chatId,demand:{title:'Atlas',stage:'entrega',repos:['app'],local:true}})
  inJob(db,domain.id,id,job => { job.item={number:1,uid:'test'}; job.runId='run_test' })
  leadReport(db,domain.id,id,{requestId:randomUUID(),version:db.job(domain.id,id).version,stepId:'plano',
    outcome:'passed',summary:'Resumo',documents:{plan:'Plano original',spec:'Especificação original'}})
  const target = {domainId:domain.id,jobId:id,revision:1}
  const spec = {...target,kind:'spec'}, plan = {...target,kind:'plan'}
  const opened = []
  const plugin = {pluginKey:'elourenco.legion',repository:'https://github.com/elourenco/legion-orca-bots',status:'running',panels:[{id:'legion'}]}
  const read = async args => {
    if (args[0]==='bot') return {chats:[{home:true,id:chatId,closed:false}]}
    if (args[1]==='list') return {plugins:[plugin]}
    opened.push(args)
  }
  const click = (input,cli=read) => documentCard(bot.id,input,true,cli,folder)
  assert.equal(handlers.documentNavigation(),null)
  assert.equal(handlers.documentRead(plan).body,'Plano original')
  assert.equal(handlers.documentIndex(target).versions.length,1)
  await assert.rejects(documentCard('other',spec,true,read,folder),/binding/)
  await assert.rejects(click({...spec,revision:2}),/binding/)
  await assert.rejects(click(spec,async () => ({chats:[]})),/binding/)
  await assert.rejects(click(plan,async args => args[0]==='bot' ? read(args) : {plugins:[plugin,{...plugin,pluginKey:'local.legion'}]}),/binding/)
  assert.equal(handlers.documentNavigation(),null)
  const delay = Promise.withResolvers()
  const first = click(spec,async args => { await delay.promise; return read(args) })
  await click(plan)
  delay.resolve()
  assert.equal((await first).opened,false)
  assert.equal(handlers.documentNavigation().kind,'plan')
  assert.deepEqual(opened,[['plugin','open','elourenco.legion','--panel','legion']])
})
