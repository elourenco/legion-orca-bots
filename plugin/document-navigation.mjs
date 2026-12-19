import { listReviews, sendQuote } from './reviews.mjs'
import { chatKey } from './runtime.mjs'
import { constants, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { home, requireState, Store } from './store.mjs'
import { documentPublication, documentHistory, documentBody } from './documents.mjs'
import { readLocal } from './orca.mjs'
import manifest from '../orca-plugin.json' with { type: 'json' }

const ticketKey = 'reader:' + manifest.id + ':ticket'

function currentNavigation(store) {
  const db = store.db
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reader_navigation'").get()) return null
  const row = db.prepare('SELECT sequence,target FROM reader_navigation WHERE plugin=?').get(manifest.id)
  return row ? { ...JSON.parse(row.target), sequence: row.sequence } : null
}

function context(store, {domainId, jobId}, botId) {
  const job = store.job(domainId, jobId)
  requireState(job.domainId === domainId && job.id === jobId && job.botId === store.domain(domainId).botId &&
    (!botId || job.botId === botId), 'binding')
  return job
}

function decision(job, revision) {
  return job.decisions?.findLast(d => d.documentRevision === revision)
}

export function registerDocuments(orca, handle, store, folder = home) {
  handle('review.list', (input,signal) => listReviews(store(),context(store(),input),input,signal))
  handle('review.quote', (input,signal) => sendQuote(store(),context(store(),input),input,readLocal,signal))
  handle('review.diff', async input => {
    const db = store()
    context(db,input)
    const after = documentBody(db,input)
    if (input.revision === 1) return {changes:null}
    const previous = {...input,revision:input.revision-1}
    if (!documentPublication(db,previous).documents.some(d => d.kind === input.kind)) return {changes:null}
    const { wordDiff } = await import('./word-diff.mjs')
    return {previousRevision:previous.revision,changes:wordDiff(documentBody(db,previous),after)}
  })
  handle('documentIndex', input => {
    const db = store(), job = context(db, input)
    const {publications, nextBefore} = documentHistory(db, input)
    return {title:job.request.title, nextBefore, versions:publications.map(p => ({
      revision:p.revision, version:p.revision, createdAt:p.publishedAt,
      decisionId:decision(job,p.revision)?.id,
      documents:p.documents.map(d => ({kind:d.kind,title:d.title,sha256:d.hash}))
    }))}
  })
  handle('documentRead', input => {
    const db = store(), job = context(db, input)
    const {domainId,jobId,revision,kind} = input
    const doc = documentPublication(db,input).documents.find(d => d.kind === kind)
    requireState(doc)
    const d = decision(job,revision)
    return {domainId,jobId,revision,kind,sha256:doc.hash,body:documentBody(db,input),
      decision:d && {id:d.id,label:d.question,result:[d.state,d.note].filter(Boolean).join(' · '),at:d.atResolution,origin:d.resolutionSource}}
  })
  let watcher
  const current = () => currentNavigation(store())
  handle('documentNavigation', () => {
    store()
    if (!watcher && folder !== ':memory:') {
      watcher = watch(folder,{persistent:false},(_,file) => {
        if (file === manifest.id+'.navigate') {
          Promise.resolve().then(() => orca.panels.post('documentNavigate',current())).catch(() => {})
        }
      })
      watcher.on('error', () => { watcher?.close(); watcher = undefined })
    }
    return current()
  })
  return () => watcher?.close()
}

// Order clicks across stdio processes before waiting on Orca. A late host
// response cannot supersede a newer click. The signal file carries no data.
function reserve(store) {
  return store.atomic(() => {
    const sequence = Math.max(store.flag(ticketKey, 0), currentNavigation(store)?.sequence ?? 0) + 1
    store.setFlag(ticketKey, sequence)
    return sequence
  })
}

function navigate(store, target, folder) {
  const selected = store.atomic(() => {
    if (store.flag(ticketKey) !== target.sequence) return false
    store.db.exec(`CREATE TABLE IF NOT EXISTS reader_navigation(
      plugin TEXT PRIMARY KEY, sequence INTEGER NOT NULL, target TEXT NOT NULL
    )`)
    const { sequence, ...selection } = target
    return store.db.prepare(`INSERT INTO reader_navigation VALUES(?,?,?)
      ON CONFLICT(plugin) DO UPDATE SET sequence=excluded.sequence,target=excluded.target
      WHERE excluded.sequence > reader_navigation.sequence`)
      .run(manifest.id, sequence, JSON.stringify(selection)).changes === 1
  })
  if (selected) writeFileSync(join(folder, manifest.id + '.navigate'), '1', {
    flag: constants.O_CREAT | constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW, mode: 0o600
  })
  return selected
}

export function openDecision(job, decision, read = readLocal, folder = home) {
  return documentCard(job.botId, {domainId:job.domainId, jobId:job.id, revision:decision.documentRevision,
    kind:'plan'}, true, read, folder, {id:decision.id, scope:decision.scope, version:job.version})
}

export async function documentCard(botId, input, open, read = readLocal, folder = home, approval) {
  const {domainId, jobId, revision, kind} = input
  requireState(botId && Number.isSafeInteger(revision) && revision > 0 &&
    Object.keys(input).length === (open ? 4 : 3) && (!open || ['spec','plan'].includes(kind)))
  const store = new Store(folder)
  try {
    const job = context(store,input,botId)
    const publication = documentPublication(store,input)
    const kinds = publication.documents.map(d => d.kind)
    requireState(!open || kinds.includes(kind))
    const target = {domainId,jobId,revision}
    const sequence = open && reserve(store)
    const [{chats}, inventory] = await Promise.all([
      read(['bot','chats','--bot',botId]),
      open ? read(['plugin','list']) : null,
    ])
    requireState(chatKey(job.chatId) && chats.some(c => chatKey(c.id) === chatKey(job.chatId) && !c.closed && c.home && (c.homeOf ?? 'owner') === 'owner'), 'binding')
    if (!open) return {...target,kinds,title:job.request.title.slice(0,160)}
    requireState(context(store,input,botId).chatId === job.chatId, 'binding')
    const {plugins} = inventory
    const keys = ['local.'+manifest.id, manifest.repository.split('/').at(-2)+'.'+manifest.id]
    const candidates = plugins.filter(p => keys.includes(p.pluginKey) && p.repository === manifest.repository &&
      ['idle','running'].includes(p.status) && p.panels.some(panel => panel.id === 'legion'))
    requireState(candidates.length === 1,'binding')
    if (approval) {
      const current = context(store,input,botId)
      requireState(current.version === approval.version && current.decisions.some(d =>
        d.state === 'open' && d.id === approval.id && d.scope === approval.scope &&
        d.documentRevision === revision), 'changed')
      target.decisionId = approval.id
    }
    if (!navigate(store,{...target,kind,sequence},folder)) return {opened:false}
    await read(['plugin','open',candidates[0].pluginKey,'--panel','legion'])
    return {opened:true}
  } finally { store.close() }
}
