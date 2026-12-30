// O PR depois de criado: o que falta para o merge. Regras iguais no worker e no painel.
import { mark } from './i18n.mjs'
import { pullIdentity, samePull, reviewLink } from './hosts.mjs'

export const followHeadline = { create: mark('Falta criar o PR'), gone: mark('A branch saiu do remoto'), reading: mark('Lendo o PR'), comments: mark('Pediram uma mudança no PR'), failed: mark('Uma verificação do PR falhou'), conflict: mark('O PR tem conflito com a base'),
  closed: mark('O PR foi fechado sem merge'), draft: mark('Pronto, mas ainda é rascunho'), ready: mark('Pronto para o merge'), checking: mark('Esperando as verificações do PR'),
  review: mark('Esperando a revisão do PR'), merged: mark('PR integrado') }

// Um comentário enviado para correção só volta a pedir atenção quando alguém escreve de novo nele.
const answered = (follow, thread) => (follow.handled?.[thread.id] ?? 0) >= thread.at

export const openThreads = (follow, pull) => (pull?.threads ?? []).filter(thread => !answered(follow, thread))

export function pullStage(follow, pull) {
  if (!pull) return 'reading'
  if (['merged', 'closed', 'gone'].includes(pull.state)) return pull.state
  if (pull.create) return 'create'
  if (openThreads(follow, pull).length) return 'comments'
  if (pull.checks.failed.length) return 'failed'
  if (pull.conflict) return 'conflict'
  if (pull.checks.pending || pull.unknown) return 'checking'
  if (pull.draft) return 'draft'
  return pull.waiting ? 'review' : 'ready'
}

// Etapas em que a próxima ação é da pessoa, da mais urgente para a menos.
const urgent = ['create', 'comments', 'failed', 'conflict', 'closed', 'gone', 'draft', 'ready']

// Completion is evidence for every mandatory destination, independently of its UI stage.
export function completionEvidence(pull, target = {}, policy = 'merge') {
  const gaps = []
  if (!pull || pull.state !== 'merged' || pull.via === 'git') gaps.push('integration:unconfirmed')
  const expectedIdentity = target.identity ?? pullIdentity(target.receipt?.url ?? target.url)
  if (!expectedIdentity || !samePull(expectedIdentity, pull?.identity) || (target.remote && !reviewLink(target.receipt?.url ?? target.url, target.remote))) gaps.push('identity:unconfirmed')
  const approvedHead = target.receipt?.head ?? target.head
  if (!approvedHead || approvedHead !== pull?.head) gaps.push('head:changed')
  if (target.base && target.base !== pull?.baseRef) gaps.push('base:changed')
  if (!pull?.mergeCommit) gaps.push('merge:sha-missing')
  if (pull?.draft) gaps.push('draft')
  if (!pull?.reading?.complete || !pull.reading.stable || !pull?.review?.complete) gaps.push('reading:incomplete')
  if (!pull?.checks?.complete || !pull.checks.policyKnown || !pull.checks.satisfied || pull.testedHead !== pull.head && !(pull.checks.policyKnown && pull.checks.total === 0 && pull.checks.required?.length === 0 && !pull.testedHead)) gaps.push('checks:unconfirmed')
  if (['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(pull?.reviewDecision)) gaps.push('review:pending')
  if (policy !== 'merge') {
    const milestone = pull?.milestones?.[policy]
    if (!['base-ci', 'deploy', 'acceptance'].includes(policy) || !milestone?.confirmed || milestone.sha !== pull?.mergeCommit) gaps.push('milestone:' + policy)
  }
  return { complete: gaps.length === 0, gaps, policy }
}

export function followState(job) {
  const follow = job.follow
  if (!follow || job.publication?.phase !== 'follow') return null
  const mandatory = job.publication.repos.filter(row => row.required !== false && !row.skipped)
  const pulls = job.publication.repos.filter(row => row.receipt).map(({ repo, receipt }) => {
    const pull = follow.pulls?.[repo]
    const evidence = completionEvidence(pull, job.publication.repos.find(row => row.repo === repo), job.deliveryContract?.policies?.completionPolicy ?? 'merge')
    let stage = pullStage(follow, pull)
    // Legacy snapshots remain visible, but cannot silently authorize completion.
    if (stage === 'merged' && !evidence.complete) stage = 'checking'
    return { repo, url: receipt.url, number: receipt.number, pull, stage, evidence }
  })
  const stage = urgent.find(key => pulls.some(row => row.stage === key)) ??
    ['reading', 'checking', 'review'].find(key => pulls.some(row => row.stage === key)) ?? 'merged'
  const pending = job.answerBatch?.points.some(point => !point.state || ['stale','uncertain','reopened'].includes(point.state))
  const complete = !pending && mandatory.length > 0 && !follow.error && mandatory.every(row => row.receipt && pulls.find(pull => pull.repo === row.repo)?.evidence.complete)
  return { stage: stage === 'merged' && !complete ? 'reading' : stage, attention: !!pending || urgent.includes(stage), pulls, complete, error: follow.error ?? '' }
}
