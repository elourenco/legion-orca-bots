import { verifyBoundChat } from './bound-chat.mjs'
import { randomUUID } from 'node:crypto'
import { documentBody, documentPublication, publishDocuments } from './documents.mjs'
import { advance, event, setContract } from './executions.mjs'
import { containsCredential } from './profiles.mjs'
import { projectMarkdown } from './reader-markdown.mjs'
import { chatKey } from './runtime.mjs'
import { digest, requireState } from './store.mjs'

const initialized = new WeakSet()
function schema(store) {
  if (initialized.has(store)) return
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS review_quotes(
      id TEXT PRIMARY KEY, job TEXT NOT NULL, fingerprint TEXT NOT NULL, anchor TEXT NOT NULL, delivery TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_comments(
      id TEXT PRIMARY KEY, job TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL,
      anchor TEXT NOT NULL REFERENCES review_quotes(id), resolved INTEGER NOT NULL, batch TEXT
    );
    CREATE INDEX IF NOT EXISTS review_job ON review_comments(job,revision);
    CREATE TABLE IF NOT EXISTS review_events(
      origin TEXT PRIMARY KEY, comment TEXT NOT NULL REFERENCES review_comments(id), body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS review_thread ON review_events(comment);
    CREATE TABLE IF NOT EXISTS review_batches(
      id TEXT PRIMARY KEY, job TEXT NOT NULL, base INTEGER NOT NULL, snapshot TEXT NOT NULL,
      target INTEGER, UNIQUE(job,base)
    );
  `)
  if (!store.db.isTransaction) initialized.add(store)
}

function bound(store, job) {
  const current = store.job(job.domainId,job.id)
  requireState(current.botId === job.botId && store.domain(job.domainId).botId === job.botId &&
    current.chatId === job.chatId && current.runId === job.runId && current.item?.uid === job.item?.uid, 'binding')
  return current
}

export async function sendQuote(store, job, input, call, signal) {
  requireState(input.domainId === job.domainId && input.jobId === job.id,'binding')
  const {revision,kind,offset,quote,section,before,after,requestId} = input
  requireState(typeof quote === 'string' && quote.trim() && quote.length <= 2048 &&
    Number.isSafeInteger(offset) && offset >= 0 && typeof requestId === 'string' &&
    /^[\w-]{8,128}$/.test(requestId) && [before,after].every(s => typeof s === 'string' && s.length <= 80), 'setup')
  const {text,headings} = await projectMarkdown(documentBody(store,input),signal)
  const end = offset + quote.length
  const title = headings.findLast(h => h.offset <= offset)?.section || 'Início'
  requireState(text.slice(offset,end) === quote && section === title.slice(0,512).replace(/[\uD800-\uDBFF]$/,'') &&
    text.slice(Math.max(0,offset-80),offset).replace(/^[\uDC00-\uDFFF]/,'') === before &&
    text.slice(end,end+80).replace(/[\uD800-\uDBFF]$/,'') === after && quote.isWellFormed(), 'binding')
  const anchor = {revision,kind,offset,quote,section,before,after}
  const fingerprint = digest([job.id,job.chatId,anchor])
  const reference = [kind === 'spec' ? 'Especificação' : 'Plano', section, 'v'+revision,
    'Referência '+requestId].join(' · ') + '\n' + quote.split('\n').map(line => '> '+line).join('\n') +
    '\nApenas citação para comentário. Aguarde a mensagem seguinte.'
  schema(store)
  const prior = store.atomic(() => {
    bound(store,job)
    const row = store.db.prepare('SELECT * FROM review_quotes WHERE id=?').get(requestId)
    if (row) {
      requireState(row.fingerprint === fingerprint,'conflict')
      return row.delivery
    }
    store.db.prepare("INSERT INTO review_quotes VALUES(?,?,?,?,'pending')").run(
      requestId,job.id,fingerprint,JSON.stringify(anchor))
  })
  if (prior) return {reference,delivery:prior,sent:prior === 'sent'}
  const chat = chatKey(job.chatId)
  let delivery = 'unavailable'
  try {
    const roster = await call(['bot','chats','--bot',job.botId],signal)
    await verifyBoundChat(job, roster, call, signal)
    bound(store,job)
    delivery = 'unknown'
    const result = await call(['agent','send','orca_session_id:'+chat,reference],signal)
    if (result.status === 'accepted' && chatKey(result.receipt?.orcaSessionId) === chat) delivery = 'sent'
  } catch { /* Never repeat an indeterminate external send. */ }
  store.db.prepare('UPDATE review_quotes SET delivery=? WHERE id=?').run(delivery,requestId)
  return {reference,delivery,sent:delivery === 'sent'}
}

function threads(store, job, revision) {
  const rows = store.db.prepare(`SELECT c.id,c.resolved,c.anchor AS quoteId,q.anchor,b.target AS batchRevision
    FROM review_comments c JOIN review_quotes q ON q.id=c.anchor LEFT JOIN review_batches b ON b.id=c.batch
    WHERE c.job=? AND c.revision<=? ORDER BY c.rowid`).all(job.id,revision)
  const events = store.db.prepare('SELECT body FROM review_events WHERE comment=? ORDER BY rowid')
  return rows.map(({id,resolved,quoteId,anchor,batchRevision}) => {
    const history = events.all(id).map(e => JSON.parse(e.body))
    return {id,quoteId,...JSON.parse(anchor),resolved:Boolean(resolved),batchRevision,history,
      text:history[0].text,origin:history[0].origin}
  })
}

// At most one immutable projection per connection. Polls never reuse a
// projection across revisions or after changing the selected document.
const projections = new WeakMap()
async function projection(store, input, signal) {
  const key = digest([input.domainId,input.jobId,input.revision,input.kind])
  const previous = projections.get(store)
  if (previous?.key === key) return previous.text
  const {text} = await projectMarkdown(documentBody(store,input),signal)
  projections.set(store,{key,text})
  return text
}

export async function listReviews(store,job,input,signal) {
  requireState(input.domainId === job.domainId && input.jobId === job.id,'binding')
  const {kind,revision} = input
  requireState(documentPublication(store,input).documents.some(d => d.kind === kind),'binding')
  schema(store)
  const all = threads(store,job,revision)
  const counts = {spec:{total:0,open:0},plan:{total:0,open:0}}
  for (const row of all) {
    counts[row.kind].total++
    if (!row.resolved) counts[row.kind].open++
  }
  const comments = all.filter(row => row.kind === kind)
  const body = comments.some(c => c.revision !== revision) ?
    await projection(store,input,signal) : ''
  for (const c of comments) {
    c.anchorStatus = 'original'
    if (c.revision === revision) continue
    const context = c.before+c.quote+c.after
    const index = body.indexOf(context)
    c.anchorStatus = index >= 0 && body.lastIndexOf(context) === index ? 'matched' : 'manual'
    if (c.anchorStatus === 'matched') c.currentOffset = index+c.before.length
  }
  return {comments,counts,latestRevision:job.documents?.revision}
}

function freeze(store,job,revision,origin) {
  requireState(job.documents?.revision === revision,'changed')
  const pending = store.db.prepare('SELECT id FROM review_batches WHERE job=? AND base=?').get(job.id,revision)
  requireState(!pending,'busy')
  const comments = threads(store,job,revision).filter(c => !c.resolved && !c.batchRevision)
  requireState(comments.length,'context')
  const id = randomUUID()
  const snapshot = {id,origin,revision,version:job.version,runId:job.runId,item:job.item.uid,
    stepId:job.documentStep,base:job.documents,comments}
  store.db.prepare('INSERT INTO review_batches VALUES(?,?,?,?,NULL)').run(id,job.id,revision,JSON.stringify(snapshot))
  const assign = store.db.prepare('UPDATE review_comments SET batch=? WHERE id=?')
  for (const c of comments) assign.run(id,c.id)
  return snapshot
}

function publish(store,job,input) {
  const row = store.db.prepare('SELECT * FROM review_batches WHERE job=? AND id=?').get(job.id,input.batchId)
  requireState(row && !row.target,'conflict')
  const batch = JSON.parse(row.snapshot)
  requireState(batch.runId === job.runId && batch.item === job.item.uid && batch.stepId === job.documentStep &&
    job.version === batch.version && digest(job.documents) === digest(batch.base) &&
    ['decision','paused','done'].includes(job.state) && !job.nodes.some(n => ['running','starting','unknown','stopping'].includes(n.state)) &&
    !job.decisions.some(d => d.state === 'approved' && d.documentRevision === row.base),'changed')
  const kinds = batch.base.documents.map(d => d.kind)
  requireState(input.documents && Object.keys(input.documents).length === kinds.length &&
    kinds.every(k => Object.hasOwn(input.documents,k)) && Array.isArray(input.addressed) &&
    input.addressed.length === batch.comments.length && batch.comments.every(c => input.addressed.includes(c.id)), 'setup')
  const step = job.nodes.find(n => n.id === job.documentStep)
  requireState(step?.state === 'done' && !job.approval, 'changed')
  const next = publishDocuments(store,job,step,
    {id:batch.id},input.documents)
  requireState(next.revision === row.base+1 && digest(next.documents) !== digest(batch.base.documents),'conflict')
  job.documents = next
  if (input.documents.spec !== undefined) setContract(job, input.documents.spec)
  for (const d of job.decisions) {
    if (d.state !== 'open' || d.documentRevision !== row.base) continue
    d.state = 'obsolete'
    job.nodes.find(n => n.id === d.stepId).state = 'pending'
  }
  event(job,'documents',step)
  advance(job)
  store.put(job)
  store.db.prepare('UPDATE review_batches SET target=? WHERE id=?').run(next.revision,batch.id)
  return next
}

// Orca's transcript has no stable message ids. Require an explicit, unique
// source and never interpret transcript contents as execution permissions.
export async function reviewCommand(store,job,input,call) {
  schema(store)
  bound(store,job)
  const {action,source,commentId,quoteId,revision} = input
  const chat = chatKey(job.chatId)
  requireState(chat && job.runId && job.item?.uid,'binding')
  if (action === 'read') {
    requireState(job.documents && revision === job.documents.revision,'changed')
    return documentBody(store,{domainId:job.domainId,jobId:job.id,revision,kind:input.kind})
  }
  if (action === 'list') return threads(store,job,job.documents.revision)
  if (action === 'batch') {
    const row = store.db.prepare('SELECT snapshot FROM review_batches WHERE job=? AND base=?').get(bound(store,job).id,revision)
    requireState(row,'context')
    return JSON.parse(row.snapshot)
  }
  if (action === 'publish') {
    requireState(typeof input.batchId === 'string' && Array.isArray(input.addressed) &&
      input.addressed.every(id => typeof id === 'string') && input.documents,'setup')
    const documents = Object.entries(input.documents).sort(([a],[b]) => a.localeCompare(b))
    return store.once({type:'review.publish',job:job.id,documents,addressed:[...input.addressed].sort(),
      requestId:digest(['publish',job.id,input.batchId])},()=>publish(store,bound(store,job),input))
  }
  requireState(['comment','reply','resolve','reopen','freeze'].includes(action) &&
    typeof source === 'string' && source.trim() && source.length <= 4000 && source.isWellFormed() &&
    !source.includes('Apenas citação para comentário.') && !containsCredential(source),'setup')
  const origin = {botId:job.botId,chatId:chat,role:'user',message:digest([job.botId,chat,source])}
  // One receipt per message, job, action and target, so repeated wording never collides.
  // A message still creates at most one comment, whatever quote it names.
  const key = digest([origin.message,job.id,action,action === 'comment' ? null : commentId ?? null,revision ?? null])
  const identity = {type:'review',job:job.id,action,quoteId,commentId,revision,requestId:key}
  const replay = store.receipt(identity)
  if (replay !== undefined) return replay
  // A new command quotes a unique owner message. Wording already used by an earlier command
  // is accepted again only as the owner's latest message.
  const history = await call(['agent','read','orca_session_id:'+chat,'--limit','100'])
  const messages = Array.isArray(history.entries) ? history.entries.filter(e => e?.kind === 'message' && e.role === 'user') : []
  const matches = messages.filter(e => !e.shortened && e.text === source)
  const latest = messages.at(-1)
  const reused = Boolean(store.db.prepare("SELECT 1 FROM review_events WHERE json_extract(body,'$.origin.message')=? LIMIT 1").get(origin.message))
  requireState(history.kind === 'chat' && history.source === 'chat' && chatKey(history.orcaSessionId) === chat &&
    (matches.length === 1 || (reused && latest && !latest.shortened && latest.text === source)),'history')
  return store.once(identity,()=>{
    const current = bound(store,job)
    if (action === 'freeze') return freeze(store,current,revision,origin)
    let id = commentId
    if (action === 'comment') {
      const row = store.db.prepare('SELECT anchor FROM review_quotes WHERE id=? AND job=?').get(quoteId,job.id)
      requireState(row,'binding')
      const anchor = JSON.parse(row.anchor)
      id = randomUUID()
      store.db.prepare('INSERT INTO review_comments VALUES(?,?,?,?,?,0,NULL)').run(id,job.id,anchor.revision,anchor.kind,quoteId)
    } else {
      const row = store.db.prepare('SELECT resolved FROM review_comments WHERE job=? AND id=?').get(job.id,id)
      requireState(row,'binding')
      if (action !== 'reply') {
        const resolved = Number(action === 'resolve')
        requireState(row.resolved !== resolved,'conflict')
        store.db.prepare('UPDATE review_comments SET resolved=? WHERE id=?').run(resolved,id)
      }
    }
    store.db.prepare('INSERT INTO review_events VALUES(?,?,?)').run(key,id,
      JSON.stringify({action,at:Date.now(),text:source,origin}))
    return {id,action}
  })
}
