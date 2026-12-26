// Aprovações, vínculos e conteúdo fixado das fontes externas, no banco das equipes (esquema 3).
// Sincronizar não aprova, aprovar não vincula e nada disto concede ferramentas ou permissões.
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { LIMITS, skillsForTarget } from './profiles.mjs'
import { contentReasons, relativeLinks } from './sources.mjs'
import { digest, home, requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'

const preferenceKey = domainId => 'sources:' + domainId
const empty = { evidence: false, learning: false, sources: {}, declined: [] }
export const readPreferences = (store, domainId) => ({ ...empty, ...store.flag(preferenceKey(domainId), {}) })
export const writePreferences = (store, domainId, change) => {
  const next = { ...readPreferences(store, domainId), ...change }
  store.setFlag(preferenceKey(domainId), next)
  return next
}

/** Cópia consistente do banco, com WAL incluído, conferida antes de ser aceita. */
export function backupState(folder = home) {
  return db => {
    const target = join(folder, 'backups')
    mkdirSync(target, { recursive: true, mode: 0o700 })
    const path = join(target, `state-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.sqlite`)
    const picture = source => ['domains', 'versions', 'jobs', 'claims', 'memories', 'flags', 'receipts', 'document_publications', 'document_bodies']
      .map(table => source.prepare(`SELECT count(*) AS n FROM ${table}`).get().n)
      .concat(source.prepare('PRAGMA user_version').get().user_version)
    try {
      db.prepare('VACUUM INTO ?').run(path)
      chmodSync(path, 0o600)
      const copy = new DatabaseSync(path, { readOnly: true })
      try {
        requireState(copy.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
          !copy.prepare('PRAGMA foreign_key_check').get() && digest(picture(copy)) === digest(picture(db)), 'storage')
      } finally { copy.close() }
    } catch {
      rmSync(path, { force: true })
      throw new Error('storage')
    }
    return path
  }
}

const parse = row => {
  requireState(row)
  const value = JSON.parse(row.body)
  requireState(digest(value) === row.hash, 'integrity')
  return value
}
const ready = store => requireState(store.sourcesReady(), 'sourceSetup')

export function putContent(store, domainId, text) {
  const hash = digest(text)
  if (!store.db.prepare('SELECT 1 FROM source_contents WHERE domain=? AND hash=?').get(domainId, hash)) {
    store.db.prepare('INSERT INTO source_contents VALUES(?,?,?,?)').run(domainId, hash, text, Date.now())
  }
  return hash
}

/** Bytes fixados. Divergência impede o uso; nunca se busca outra versão no lugar. */
export function readContent(store, domainId, hash) {
  const row = store.db.prepare('SELECT body FROM source_contents WHERE domain=? AND hash=?').get(domainId, hash)
  requireState(row && digest(row.body) === hash, 'integrity')
  return row.body
}

export function selection(store, domainId, version = null) {
  if (!store.sourcesReady()) return null
  const row = store.db.prepare(`SELECT version, body, hash, created FROM source_selections WHERE domain=?
    AND version=coalesce(?, (SELECT max(version) FROM source_selections WHERE domain=?))`).get(domainId, version, domainId)
  return row ? { version: row.version, at: row.created, ...parse(row) } : null
}
export const selectionHistory = (store, domainId) => !store.sourcesReady() ? [] : store.db.prepare(
  'SELECT version, body, hash, created FROM source_selections WHERE domain=? ORDER BY version DESC LIMIT 20').all(domainId)
  .map(row => ({ version: row.version, at: row.created, bindings: parse(row).bindings.length }))

function saveSelection(store, domainId, expected, bindings) {
  const current = selection(store, domainId)?.version ?? 0
  requireState(current === expected, 'conflict')
  const body = { bindings }
  store.db.prepare('INSERT INTO source_selections VALUES(?,?,?,?,?)').run(domainId, current + 1, JSON.stringify(body), digest(body), Date.now())
  return { version: current + 1 }
}

/** A equipe adota o conteúdo fixado. A primeira adesão deste computador também troca o esquema. */
export function adoptSources(store, { domainId, revision, requestId }, { folder = home, backup = backupState(folder) } = {}) {
  requireState(store.domain(domainId).revision === revision, 'conflict')
  const { backup: path } = store.enableSources(backup)
  const reply = store.once({ type: 'sourceAdopt', domainId, revision, requestId }, () => {
    requireState(store.domain(domainId).revision === revision && !store.deletedDomains().has(domainId), 'conflict')
    return selection(store, domainId) ? { version: selection(store, domainId).version } : saveSelection(store, domainId, 0, [])
  })
  return { ...reply, ...(path ? { backup: path } : {}) }
}

export const isRevoked = (store, approvalId) => Boolean(store.db.prepare('SELECT 1 FROM source_revocations WHERE approval=?').get(approvalId))
export function approval(store, domainId, id) {
  return parse(store.db.prepare('SELECT body, hash FROM source_approvals WHERE domain=? AND id=?').get(domainId, id))
}
export function approvals(store, domainId) {
  if (!store.sourcesReady()) return []
  return store.db.prepare(`SELECT a.body, a.hash, r.reason, r.created AS revokedAt FROM source_approvals a
    LEFT JOIN source_revocations r ON r.approval=a.id WHERE a.domain=? ORDER BY a.created DESC, a.id`).all(domainId)
    .map(row => ({ ...parse(row), ...(row.revokedAt ? { revoked: { at: row.revokedAt, reason: row.reason } } : {}) }))
}

const pendingOrigin = new Set(['license', 'origin', 'link', 'resources', 'kind'])
/** Impedimentos do item com o texto que será usado. Uma adaptação resolve o conteúdo, não a origem. */
export const approvalReasons = (item, text) => [...new Set([...item.reasons.filter(code => pendingOrigin.has(code)),
  // Só Markdown sem anexos é aprovado, então qualquer link relativo que sobrar aponta para o vazio.
  ...(relativeLinks(text).length ? ['reference'] : []),
  ...contentReasons(text), ...(/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id) ? [] : ['format'])])].sort()

export const externalName = ({ source, item }) => source + '--' + item.slice(item.indexOf('/') + 1)

export function approve(store, { domainId, index, item, text, requestId }) {
  ready(store)
  const reasons = approvalReasons(item, text)
  requireState(!reasons.length, reasons.includes('credential') ? 'secret' : 'sourceBlocked')
  const action = { type: 'sourceApprove', domainId, source: index.source, key: item.key, revision: index.revision, fingerprint: item.fingerprint, content: digest(text), requestId }
  return store.once(action, () => {
    requireState(selection(store, domainId) && !store.deletedDomains().has(domainId), 'sourceSetup')
    const hash = putContent(store, domainId, text)
    // Aprovar de novo o mesmo conteúdo devolve a aprovação ativa. Duas iguais escapariam de uma revogação.
    const active = approvals(store, domainId).find(row => !row.revoked && row.source === index.source && row.item === item.key && row.hash === hash && row.originalHash === item.originalHash)
    if (active) return { id: active.id, hash }
    const row = { id: randomUUID(), domainId, source: index.source, item: item.key, name: item.name, description: item.description,
      revision: index.revision, release: index.release, adapter: index.adapter, path: item.path, blob: item.blob,
      originalHash: item.originalHash, adaptedHash: item.hash, resourcesHash: digest(item.resources), hash, bytes: Buffer.byteLength(text),
      edited: hash !== item.hash, license: item.license, applies: item.applies, author: 'owner', at: Date.now(), requestId }
    store.db.prepare('INSERT INTO source_approvals VALUES(?,?,?,?,?,?,?)').run(row.id, domainId, row.source, row.item, JSON.stringify(row), digest(row), row.at)
    return { id: row.id, hash }
  })
}

const scoped = (binding, profileId, targetKey) => binding.profileId === profileId && (binding.targetKey === null || binding.targetKey === targetKey)

/** Itens externos de um perfil em um projeto. O vínculo do projeto prevalece sobre o de todos os projetos. */
export function externalSkills(store, domainId, bindings, profileId, targetKey) {
  const found = new Map()
  for (const binding of bindings.filter(row => scoped(row, profileId, targetKey))) {
    const row = approval(store, domainId, binding.approvalId)
    const key = row.source + ':' + row.item
    if (!found.has(key) || binding.targetKey !== null) found.set(key, row)
  }
  return [...found.values()]
}

/** Vincula ou retira uma versão aprovada. Confere juntas a revisão da equipe e a versão da seleção. */
export function bind(store, { domainId, revision, version, approvalId, profileId, targetKey = null, enabled, requestId }) {
  ready(store)
  return store.once({ type: 'sourceBind', domainId, revision, version, approvalId, profileId, targetKey, enabled, requestId }, () => {
    const domain = store.domain(domainId)
    const current = selection(store, domainId)
    requireState(domain.revision === revision && current?.version === version && !store.deletedDomains().has(domainId), 'conflict')
    const row = approval(store, domainId, approvalId)
    const same = binding => binding.profileId === profileId && binding.targetKey === targetKey
    // Uma versão nova ocupa o lugar da anterior do mesmo item, sem somar as duas.
    const rest = current.bindings.filter(binding => {
      if (!same(binding)) return true
      const other = approval(store, domainId, binding.approvalId)
      return other.source !== row.source || other.item !== row.item
    })
    if (!enabled) {
      requireState(rest.length < current.bindings.length, 'changed')
      return saveSelection(store, domainId, version, rest)
    }
    const profile = domain.profiles.find(item => item.id === profileId)
    const targets = repositoryTargets(domain)
    requireState(profile?.enabled && profileId !== 'orchestrator', 'profile')
    requireState(targetKey === null || targets.some(target => target.key === targetKey), 'binding')
    requireState(!isRevoked(store, approvalId), 'revoked')
    const next = [...rest, { approvalId, profileId, targetKey }]
    for (const target of targets.filter(item => targetKey === null || item.key === targetKey)) {
      requireState(skillsForTarget(profile, target).length + externalSkills(store, domainId, next, profileId, target.key).length <= LIMITS.skills, 'capacity')
    }
    return saveSelection(store, domainId, version, next)
  })
}

/** Volta aos vínculos de uma versão anterior, sem reativar o que foi revogado ou perdeu o escopo. */
export function revertSelection(store, { domainId, revision, version, selected, requestId }) {
  ready(store)
  return store.once({ type: 'sourceRevert', domainId, revision, version, selected, requestId }, () => {
    const domain = store.domain(domainId)
    requireState(domain.revision === revision && selected < version, 'conflict')
    const old = selection(store, domainId, selected)
    requireState(old, 'changed')
    const keys = new Set(repositoryTargets(domain).map(target => target.key))
    const kept = old.bindings.filter(row => !isRevoked(store, row.approvalId) && domain.profiles.some(item => item.id === row.profileId && item.enabled) &&
      (row.targetKey === null || keys.has(row.targetKey)))
    return { ...saveSelection(store, domainId, version, kept), skipped: old.bindings.length - kept.length }
  })
}

/** Revogação de segurança: vale também para versões já fixadas em entregas. */
export function revoke(store, { domainId, approvalId, reason, requestId }) {
  ready(store)
  return store.once({ type: 'sourceRevoke', domainId, approvalId, reason, requestId }, () => {
    const { hash } = approval(store, domainId, approvalId)
    requireState(!isRevoked(store, approvalId), 'changed')
    // A revogação é do conteúdo: alcança toda aprovação ativa com os mesmos bytes.
    const revoked = new Set(approvals(store, domainId).filter(row => !row.revoked && row.hash === hash).map(row => row.id))
    for (const id of revoked) store.db.prepare('INSERT INTO source_revocations VALUES(?,?,?,?)').run(id, domainId, reason, Date.now())
    const current = selection(store, domainId)
    const rest = current.bindings.filter(row => !revoked.has(row.approvalId))
    return rest.length < current.bindings.length ? saveSelection(store, domainId, current.version, rest) : { version: current.version }
  })
}
