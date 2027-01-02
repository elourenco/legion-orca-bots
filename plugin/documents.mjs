import { createHash } from 'node:crypto'
import { containsCredential } from './profiles.mjs'
import { digest, requireState } from './store.mjs'
import { planTasks } from './plan-tasks.mjs'

export const maxDocumentBytes = 256 * 1024
export const maxPlanReportBytes = 4 * maxDocumentBytes + 64 * 1024
const pageSize = 20
const titles = { spec: 'Especificação', plan: 'Plano' }
const kinds = Object.keys(titles)
const contentHash = markdown => createHash('sha256').update(markdown, 'utf8').digest('hex')
const revisionNumber = revision => Number.isSafeInteger(revision) && revision > 0
const identifier = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value)

export function planningStep(job, step) {
  return ['plano', 'entrega'].includes(job.request.stage) && step.type === 'task' &&
    step.access === 'read' && step.outputs?.includes('plano')
}

export function validateDocumentInput(input) {
  requireState(input && Object.getPrototypeOf(input) === Object.prototype &&
    Object.hasOwn(input, 'plan') && Object.keys(input).every(kind => kinds.includes(kind)), 'setup')
  return kinds.filter(kind => Object.hasOwn(input, kind)).map(kind => {
    const markdown = input[kind]
    requireState(typeof markdown === 'string', 'setup')
    requireState(markdown.length <= maxDocumentBytes, 'capacity')
    const bytes = Buffer.byteLength(markdown)
    requireState(bytes <= maxDocumentBytes, 'capacity')
    requireState(markdown.isWellFormed() && markdown.trim() &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(markdown), 'setup')
    requireState(!containsCredential(markdown), 'secret')
    return { kind, title: titles[kind], bytes, hash: contentHash(markdown), markdown }
  })
}

// Called inside the same transaction that accepts the planning report, opens
// its decisions and writes its receipt. Document bodies never enter job JSON.
export function publishDocuments(store, job, step, attempt, input) {
  requireState(store.db.isTransaction === true, 'storage')
  requireState(job.item?.uid && job.runId && job.chatId && planningStep(job, step), 'binding')
  const validated = validateDocumentInput(input)
  const documents = validated.map(({ markdown, ...metadata }) => metadata)
  const existing = store.db.prepare(`SELECT revision,manifest,hash FROM document_publications
    WHERE job=? AND step=? AND attempt=?`).get(job.id, step.id, attempt.id)
  if (existing) {
    const publication = readManifest(existing)
    requireState(digest(publication.documents) === digest(documents), 'conflict')
    return publication
  }
  const { revision } = store.db.prepare(`SELECT coalesce(max(revision), 0) + 1 AS revision
    FROM document_publications WHERE job=?`).get(job.id)
  requireState(revisionNumber(revision), 'integrity')
  const publication = { revision, publishedAt: Date.now(), documents }
  store.db.prepare('INSERT INTO document_publications VALUES(?,?,?,?,?,?)').run(
    job.id, revision, step.id, attempt.id, JSON.stringify(publication), digest(publication))
  const insert = store.db.prepare('INSERT INTO document_bodies VALUES(?,?,?,?)')
  for (const { kind, markdown } of validated) insert.run(job.id, revision, kind, markdown)
  return publication
}

function readManifest(row) {
  requireState(row, 'binding')
  let publication
  try {
    publication = JSON.parse(row.manifest)
  } catch {
    throw new Error('integrity')
  }
  requireState(publication?.revision === row.revision && digest(publication) === row.hash, 'integrity')
  return publication
}

function requireJob(store, domainId, jobId) {
  requireState(identifier(domainId) && identifier(jobId) &&
    store.db.prepare('SELECT 1 FROM jobs WHERE domain=? AND id=?').get(domainId, jobId), 'binding')
}

export function documentHistory(store, { domainId, jobId, before = Number.MAX_SAFE_INTEGER }) {
  requireJob(store, domainId, jobId)
  requireState(revisionNumber(before), 'binding')
  const rows = store.db.prepare(`SELECT revision,manifest,hash FROM document_publications
    WHERE job=? AND revision<? ORDER BY revision DESC LIMIT ?`).all(jobId, before, pageSize + 1)
  const publications = rows.slice(0, pageSize).map(readManifest)
  return { publications, nextBefore: rows.length > pageSize ? publications.at(-1).revision : null }
}

export function documentPublication(store, { domainId, jobId, revision }) {
  requireJob(store, domainId, jobId)
  requireState(revisionNumber(revision), 'binding')
  return readManifest(store.db.prepare(`SELECT revision,manifest,hash FROM document_publications
    WHERE job=? AND revision=?`).get(jobId, revision))
}

// As tarefas do plano vigente, lidas do texto guardado. Sem plano, sem lista numerada ou com a leitura
// recusada, nenhuma: a entrega segue só com os critérios.
const taskCache = new Map()
export function planTasksOf(store, job) {
  const revision = job.documents?.revision
  if (!revision || !job.documents.documents?.some(document => document.kind === 'plan')) return []
  const key = job.id + ':' + revision
  if (!taskCache.has(key)) {
    let tasks = []
    try { tasks = planTasks(documentBody(store, { domainId: job.domainId, jobId: job.id, revision, kind: 'plan' }), job.contract) } catch {}
    if (taskCache.size > 60) taskCache.delete(taskCache.keys().next().value)
    taskCache.set(key, tasks)
  }
  return taskCache.get(key)
}

export function documentBody(store, { domainId, jobId, revision, kind }) {
  requireState(kinds.includes(kind), 'binding')
  const publication = documentPublication(store, { domainId, jobId, revision })
  const metadata = publication.documents.find(document => document.kind === kind)
  requireState(metadata, 'binding')
  const row = store.db.prepare(`SELECT markdown FROM document_bodies
    WHERE job=? AND revision=? AND kind=?`).get(jobId, revision, kind)
  requireState(row && Buffer.byteLength(row.markdown) === metadata.bytes &&
    contentHash(row.markdown) === metadata.hash, 'integrity')
  return row.markdown
}
