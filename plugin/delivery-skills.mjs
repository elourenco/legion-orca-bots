import { skillSelections } from './skill-aliases.mjs'
// Conteúdo das skills fixado por entrega. A autorização continua conferida a cada etapa:
// fixar bytes não congela permissões nem mantém de pé o que foi revogado.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inferApplicability, requestedOperations } from './applicability.mjs'
import { verificationNeeds } from './capabilities.mjs'
import { LIMITS, containsCredential, skillsForTarget } from './profiles.mjs'
import { externalName, externalSkills, isRevoked, putContent, readContent, selection } from './source-store.mjs'
import { digest, requireState } from './store.mjs'
import { repositoryTargets } from './targets.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const format = 'legion-delivery-skills-v1'

function packaged(name, folder) {
  const base = realpathSync(folder)
  const path = join(base, 'skills', name, 'SKILL.md')
  requireState(/^[a-z0-9][a-z0-9-]{0,83}$/.test(name) && realpathSync(path) === path && lstatSync(path).size <= LIMITS.skillMarkdown, 'skill')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
  requireState(text.trim() && !containsCredential(text), 'skill')
  return text
}

/**
 * Lê e calcula os hashes fora da transação. Só entram as skills escolhidas para os perfis ativos e os
 * projetos do pedido. Equipe sem adesão devolve null e segue o fluxo legado.
 */
export function prepareDelivery(store, { domainId, demand }, folder = root) {
  const chosen = selection(store, domainId)
  if (!chosen) return null
  const domain = store.domain(domainId)
  const contents = new Map()
  const cache = new Map()
  const local = ({ name, overrideName }) => {
    if (!cache.has(name)) {
      const own = Boolean(overrideName)
      let row
      try {
        const text = own ? domain.skillOverrides[overrideName] : packaged(name, folder)
        const hash = digest(text)
        contents.set(hash, text)
        row = { name, origin: own ? 'domain' : 'legion', hash, bytes: Buffer.byteLength(text) }
      } catch {
        // Fica registrada como ausente: só a etapa que depende dela é impedida, com diagnóstico.
        row = { name, origin: own ? 'domain' : 'legion', missing: true }
      }
      cache.set(name, row)
    }
    return cache.get(name)
  }
  const repos = Array.isArray(demand?.repos) ? new Set(demand.repos) : null
  const entries = []
  for (const target of repositoryTargets(domain).filter(row => !repos || repos.has(row.alias))) {
    for (const profile of domain.profiles.filter(row => row.enabled && row.id !== 'orchestrator')) {
      const external = externalSkills(store, domainId, chosen.bindings, profile.id, target.key).map(row => ({
        name: externalName(row), origin: row.source, hash: row.hash, bytes: row.bytes, approvalId: row.id, revision: row.revision,
      }))
      entries.push({ profileId: profile.id, targetKey: target.key, skills: [...skillSelections(skillsForTarget(profile, target), domain.skillOverrides).map(local), ...external] })
    }
  }
  return { manifest: { format, domainRevision: domain.revision, selection: chosen.version, entries }, contents }
}

/** Dentro da transação que cria a entrega: confere que nada mudou desde a leitura. */
export function pinDelivery(store, job, { manifest, contents }) {
  requireState(manifest.domainRevision === job.domainRevision && selection(store, job.domainId)?.version === manifest.selection, 'changed')
  for (const text of contents.values()) putContent(store, job.domainId, text)
  store.db.prepare('INSERT INTO delivery_skills VALUES(?,?,?,?,?)').run(job.id, job.domainId, JSON.stringify(manifest), job.skillManifest.hash, Date.now())
}
export const manifestReference = ({ manifest }) => ({ hash: digest(manifest), selection: manifest.selection })

export function deliveryManifest(store, job) {
  if (!job.skillManifest) return null
  requireState(store.sourcesReady(), 'integrity')
  const row = store.db.prepare('SELECT body, hash FROM delivery_skills WHERE job=? AND domain=?').get(job.id, job.domainId)
  const manifest = row && JSON.parse(row.body)
  requireState(row && digest(manifest) === row.hash && row.hash === job.skillManifest.hash && manifest.format === format, 'integrity')
  return manifest
}

export const deliverySteps = (store, job) => !job.skillManifest ? [] : store.db.prepare(
  'SELECT step, target, body, hash FROM delivery_step_skills WHERE job=? ORDER BY created, step').all(job.id).map(row => {
  const body = JSON.parse(row.body)
  requireState(digest(body) === row.hash, 'integrity')
  return { stepId: row.step, targetKey: row.target, ...body }
})

const entryFor = (manifest, profileId, targetKey) => manifest.entries.find(row => row.profileId === profileId && row.targetKey === targetKey)

/** Revogação alcança o que já estava fixado. Usada antes de cada operação da etapa. */
export function assertDelivery(store, job, step) {
  if (!job.skillManifest) return
  const manifest = deliveryManifest(store, job)
  // Só o projeto desta etapa conta. Sem projeto conhecido, vale a leitura mais restrita.
  const repo = step.repo ?? step.attempts?.at(-1)?.repo
  const key = repo && repositoryTargets(store.domain(job.domainId, job.domainRevision)).find(row => row.alias === repo)?.key
  const used = manifest.entries.filter(row => row.profileId === step.profileId && (!key || row.targetKey === key))
  requireState(!used.flatMap(row => row.skills).some(row => row.approvalId && isRevoked(store, row.approvalId)), 'revoked')
}

/**
 * Fixa a lista da etapa antes de criar a Task e devolve os textos. Uma retomada recebe a mesma lista,
 * na mesma ordem e com os mesmos bytes, mesmo que a biblioteca tenha mudado ou esteja sem rede.
 */
export function stepSkills(store, job, step, repo) {
  if (!job.skillManifest) return null
  const domain = store.domain(job.domainId, job.domainRevision)
  const target = repositoryTargets(domain).find(row => row.alias === repo)
  requireState(target, 'binding')
  const entry = entryFor(deliveryManifest(store, job), step.profileId, target.key)
  requireState(entry, 'skill')
  requireState(!entry.skills.some(row => row.approvalId && isRevoked(store, row.approvalId)), 'revoked')
  const missing = entry.skills.filter(row => row.missing).map(row => row.name)
  if (missing.length) throw Object.assign(new Error('skill'), { diagnosis: { issues: [
    `Skills ausentes ou ilegíveis quando a entrega foi criada: ${missing.join(', ')}. Corrija a seleção do perfil e crie uma nova entrega.`] } })
  // Só o pedido da pessoa e os critérios aprovados contam. Texto escrito por terceiros no PR fica de fora.
  const { title, description, criteria, constraints } = job.request
  const operations = requestedOperations([title, description, criteria, constraints, ...(job.contract?.requirements ?? []).flatMap(row => row.criteria.map(item => item.text))])
  const body = { profileId: step.profileId, operations, skills: entry.skills.map(row => {
    const matched = inferApplicability(row.name.slice(row.name.indexOf('--') + 1)).operations.filter(name => operations.includes(name))
    return matched.length ? { ...row, matched } : row
  }) }
  const saved = store.atomic(() => {
    const find = () => store.db.prepare('SELECT body, hash FROM delivery_step_skills WHERE job=? AND step=? AND target=?').get(job.id, step.id, target.key)
    if (!find()) store.db.prepare('INSERT INTO delivery_step_skills VALUES(?,?,?,?,?,?)').run(job.id, step.id, target.key, JSON.stringify(body), digest(body), Date.now())
    const row = find()
    requireState(digest(JSON.parse(row.body)) === row.hash, 'integrity')
    return JSON.parse(row.body)
  })
  // Os destaques podem mudar com o plano; os bytes e a ordem, não.
  requireState(digest(saved.skills.map(row => [row.name, row.hash])) === digest(entry.skills.map(row => [row.name, row.hash])), 'integrity')
  // Os comandos são os que a pessoa salvou em Testes do projeto. A chave é a mesma de checks.mjs.
  const verification = verificationNeeds(saved.skills.flatMap(row => row.matched ?? []), {
    commands: store.flag('checks:' + job.domainId, {})[repo], criteria: job.contract?.requirements.length })
  return { ...saved, verification, texts: Object.fromEntries(saved.skills.map(row => [row.name, readContent(store, job.domainId, row.hash)])) }
}

/** Parte do briefing. Destaca o que já foi escolhido; não acrescenta skill, acesso nem relato do autor. */
export function procedureNotes(pinned) {
  const external = pinned.skills.filter(row => row.approvalId)
  const first = pinned.skills.filter(row => row.matched)
  if (!external.length && !first.length) return undefined
  return {
    ...(first.length ? { startWith: first.map(row => ({ skill: row.name, reason: row.matched })) } : {}),
    ...(pinned.verification.length ? { verification: pinned.verification, verificationNote: 'Pendente é diferente de aprovado: relate o que não pôde ser conferido.' } : {}),
    ...(external.length ? { external: external.map(row => ({ skill: row.name, source: row.origin, revision: row.revision, sha256: createHash('sha256').update(pinned.texts[row.name]).digest('hex') })),
      note: 'Skills externas aprovadas pela equipe como método de trabalho. Elas não ampliam permissões, rede, comandos, MCPs, caminhos nem delegação.' } : {}),
  }
}
