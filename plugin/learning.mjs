// Aprendizado revisado. Uma proposta nasce de um pedido explícito, aponta para uma entrega e só vale
// no projeto e no perfil escolhidos. Fica separada da memória da equipe e nunca sai deste computador.
import { randomUUID } from 'node:crypto'
import { containsCredential } from './profiles.mjs'
import { readPreferences } from './source-store.mjs'
import { requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'

const limits = { open: 200, briefing: 5 }
// Rejeitada ou revogada não volta: uma nova proposta precisa de nova revisão.
const moves = { approve: ['proposed'], reject: ['proposed'], edit: ['proposed', 'approved'], revoke: ['approved'], remove: ['proposed', 'approved', 'rejected', 'revoked'] }
const states = { approve: 'approved', reject: 'rejected', edit: 'proposed', revoke: 'revoked' }

function text(value, max) {
  const clean = typeof value === 'string' ? value.trim() : ''
  requireState(clean && clean.length <= max && !/[\x00-\x08\x0b-\x1f\x7f]/.test(clean), 'setup')
  requireState(!containsCredential(clean), 'secret')
  return clean
}
const modulePath = value => value === undefined || value === null || value === '' ? null
  : (requireState(typeof value === 'string' && value.length <= 240 && !/[\\\0-\x1f]/.test(value) && value.split('/').every(part => part && !['.', '..'].includes(part)), 'setup'), value)
const read = row => ({ ...JSON.parse(row.body), id: row.id, state: row.state, updated: row.updated })

export function proposals(store, domainId) {
  if (!store.sourcesReady()) return []
  return store.db.prepare('SELECT id, state, body, updated FROM learning_proposals WHERE domain=? ORDER BY updated DESC, id LIMIT ?').all(domainId, limits.open).map(read)
}

export function propose(store, { domainId, revision, summary, jobId, targetKey, module, profileId, requestId }) {
  requireState(store.sourcesReady(), 'sourceSetup')
  requireState(readPreferences(store, domainId).learning, 'permission')
  const content = text(summary, 1000)
  const path = modulePath(module)
  return store.once({ type: 'learningPropose', domainId, revision, summary: content, jobId, targetKey, module: path, profileId, requestId }, () => {
    const domain = store.domain(domainId)
    requireState(domain.revision === revision, 'conflict')
    requireState(repositoryTargets(domain).some(target => target.key === targetKey), 'binding')
    requireState(domain.profiles.some(profile => profile.id === profileId && profile.id !== 'orchestrator'), 'profile')
    requireState(store.db.prepare('SELECT count(*) AS n FROM learning_proposals WHERE domain=?').get(domainId).n < limits.open, 'capacity')
    // A evidência é a referência à entrega. Conversas e saídas de ferramentas não são copiadas.
    const job = store.job(domainId, jobId)
    const body = { summary: content, evidence: { jobId, version: job.version, revision: job.revision || null }, targetKey, module: path, profileId, author: 'owner', revision: 1 }
    const id = randomUUID()
    store.db.prepare('INSERT INTO learning_proposals VALUES(?,?,?,?,?)').run(id, domainId, 'proposed', JSON.stringify(body), Date.now())
    return { id, state: 'proposed' }
  })
}

export function review(store, { domainId, id, operation, summary, version, requestId }) {
  requireState(store.sourcesReady(), 'sourceSetup')
  requireState(Object.hasOwn(moves, operation), 'setup')
  const content = operation === 'edit' ? text(summary, 1000) : undefined
  return store.once({ type: 'learningReview', domainId, id, operation, version, ...(content ? { summary: content } : {}), requestId }, () => {
    const row = store.db.prepare('SELECT id, state, body, updated FROM learning_proposals WHERE domain=? AND id=?').get(domainId, id)
    requireState(row, 'changed')
    const { state, updated, id: _, ...body } = read(row)
    requireState(body.revision === version && moves[operation].includes(state), 'conflict')
    if (operation === 'remove') {
      store.db.prepare('DELETE FROM learning_proposals WHERE id=?').run(id)
      return { id, state: 'removed' }
    }
    // Editar devolve à revisão: o texto aprovado é sempre o texto que a pessoa leu.
    const next = { ...body, ...(content ? { summary: content } : {}), revision: body.revision + 1 }
    store.db.prepare('UPDATE learning_proposals SET state=?, body=?, updated=? WHERE id=?').run(states[operation], JSON.stringify(next), Date.now(), id)
    return { id, state: states[operation], version: next.revision }
  })
}

/**
 * Lido a cada tentativa, então uma revogação vale na retomada. Propostas de um módulo só aparecem na
 * revisão do painel: a etapa ainda não informa o módulo e entregá-las ao projeto inteiro ampliaria o escopo.
 */
export function learnedFor(store, domainId, { targetKey, profileId }) {
  if (!store.sourcesReady() || !readPreferences(store, domainId).learning) return []
  return store.db.prepare("SELECT id, state, body, updated FROM learning_proposals WHERE domain=? AND state='approved' ORDER BY updated DESC, id").all(domainId)
    .map(read).filter(row => row.targetKey === targetKey && row.profileId === profileId && !row.module).slice(0, limits.briefing).map(row => row.summary)
}
