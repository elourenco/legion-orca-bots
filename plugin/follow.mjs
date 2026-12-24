// O PR depois de criado: o que falta para o merge. Regras iguais no worker e no painel.
import { mark } from './i18n.mjs'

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

export function followState(job) {
  const follow = job.follow
  if (!follow || job.publication?.phase !== 'follow') return null
  const pulls = job.publication.repos.filter(row => row.receipt).map(({ repo, receipt }) => {
    const pull = follow.pulls?.[repo]
    return { repo, url: receipt.url, number: receipt.number, pull, stage: pullStage(follow, pull) }
  })
  const stage = urgent.find(key => pulls.some(row => row.stage === key)) ??
    ['reading', 'checking', 'review'].find(key => pulls.some(row => row.stage === key)) ?? 'merged'
  return { stage, attention: urgent.includes(stage), pulls, error: follow.error ?? '' }
}
