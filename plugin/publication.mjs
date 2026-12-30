import { suggestedGroups, linkCommitEvidence } from './commit-proposal.mjs'
import { readGitLabPull } from './follow-gitlab.mjs'
import { randomUUID } from 'node:crypto'
import { digest, requireState } from './store.mjs'
import { advance, publicationBusy, checkWrite, event, invalidate, safeText } from './executions.mjs'
import { verifyRepositories } from './revisions.mjs'
import { prepareDeliveryBranches } from './branches.mjs'
import { validatePR } from './publication-pr.mjs'
import * as git from './publication-git.mjs'
import { fileKey, reviewFiles, reviewOpen } from './review-model.mjs'
import { diffHash, saveDiffs } from './diffs.mjs'
import { attachReview, endFollow, finishFollow, startFollow } from './follower.mjs'
import { reviewLink, pullIdentity } from './hosts.mjs'
import { openThreads } from './follow.mjs'
import { setting } from './team-options.mjs'
import { mark } from './i18n.mjs'
import { injectionSignals } from './guard.mjs'
import { deliveryNote, graphOf, orderOf } from './projects.mjs'

import { ticketPlan } from './ticket-sync.mjs'
import { reviewPoints } from './review-points.mjs'
import { prepareAnswers, preflightAnswers, runAnswers } from './review-batch.mjs'
import { verifyPullTarget, writablePull } from './pull-intake.mjs'
import { readPull } from './follow-github.mjs'
const phases = { commit: 'push', push: 'pr', pr: 'done' }
const keys = { commit: 'committed', push: 'pushed', pr: 'receipt' }
function context(job, repo) {
  const b = job.branchBindings[repo]
  const pull = job.correctionTargets?.[repo] ?? (job.request.pull?.repo === repo ? job.request.pull : null)
  return {
    historyPolicy: {mode:job.deliveryContract?.policies?.gitHistory ?? 'preserve',
      requireSignature:job.deliveryContract?.policies?.gitSignature === true},
    ...(pull && { pullRequest: pull, confirmedLocalHead: b.confirmedLocalHead,
      ...(pull.mode === 'conflict' && b.confirmedLocalHead !== job.repositoryRevisions[repo]?.head && { mergeParents: [pull.head, pull.base] }) }),
    repo, workspace:b.workspace, branch:b.branch, base:b.base, baseSha:pull?.base ?? b.baseCommit, initialHead:b.head,
    revision:job.repositoryRevisions[repo], remote:'origin', title:job.request.title, demand:job.request,
    validation:job.nodes.filter(n => n.type === 'qa' && (!n.repo || n.repo === repo)).map(n=>n.result?.summary).join(' ').slice(0,2000),
    summary:job.nodes.find(n => n.type === 'task' && n.profileId === 'developer' && n.access === 'write' &&
      (!n.repo || n.repo === repo) && !n.localFreeze)?.result?.summary,
    // Numa entrega com vários projetos, o rascunho do PR já diz de quem ele depende e a ordem de merge.
    related:deliveryNote(job.request.repos, graphOf(job.request), repo),
  }
}

// O que a pessoa já leu continua lido na próxima versão, desde que o diff do arquivo seja o mesmo.
function draftOf(p, comments = []) {
  const diffs = new Map(reviewFiles(p).map(file => [file.key, diffHash(file)]))
  const seen = p.phase === 'review' ? p.seen : reviewFiles(p)
  return { comments, seen: seen.map(({repo,path}) => ({repo,path,hash:diffs.get(fileKey(repo,path))})) }
}
function fromDraft(draft, repos) {
  const diffs = new Map(reviewFiles({repos}).map(file => [file.key, diffHash(file)]))
  return {
    seen: (draft?.seen ?? []).filter(s => diffs.get(fileKey(s.repo,s.path)) === s.hash).map(({repo,path}) => ({repo,path})),
    comments: (draft?.comments ?? []).filter(c => diffs.has(fileKey(c.repo,c.path))),
  }
}

// O pedido feito no PR volta para quem implementou. Vai só o que a pessoa leu e marcou, com a origem separada:
// o texto foi escrito por terceiros no GitHub e não vale como orientação dela.
const commentCaution = mark('Um comentário do PR parece trazer instruções para o agente. Leia antes de seguir.')
export function fixPull(job, heads, { threads, checks, note, conflictRepo, repo: selectedRepo, versions }) {
  const { follow, publication } = job
  requireState(Array.isArray(threads) && Array.isArray(checks), 'setup')
  const comments = [], failures = [], repos = new Set()
  const cautious = () => {
    // Comentário de PR é texto de terceiros indo para o briefing do Developer.
    const signals = injectionSignals(comments.map(row => row.text))
    if (!signals.length) return
    job.caution = [...new Set([...(job.caution ?? []), ...signals])]
    event(job, 'caution', null, commentCaution)
  }
  for (const { repo } of publication.repos.filter(row => row.receipt)) {
    const pull = follow.pulls[repo]
    if (selectedRepo && selectedRepo !== repo) continue
    if (pull?.state !== 'open') continue
    if (conflictRepo === repo) {
      requireState(pull.conflict && pull.identity && pull.reading?.stable, 'changed')
      repos.add(repo)
    }
    const points = pull.review ? reviewPoints(pull.review) : openThreads(follow,pull)
    for (const thread of points.filter(row => threads.includes(row.id) && !row.withheld)) {
      comments.push({ id: randomUUID(), repo, path: thread.path, line: thread.line, text: thread.text, author: thread.author })
      if (pull.review) Object.assign(comments.at(-1), { pointId: thread.id, kind:thread.kind,
        version:thread.version, url:pull.identity.url })
      else follow.handled[thread.id] = thread.at
      repos.add(repo)
    }
    for (const { name, detail } of pull.checks.failed.filter(row => checks.includes(fileKey(repo, row.name)))) {
      failures.push({ repo, name, detail })
      repos.add(repo)
    }
  }
  // Só a orientação da pessoa também vale: é o caminho quando o provedor não mostra os comentários.
  if (!threads.length && !checks.length && note && !conflictRepo) {
    const open = publication.repos.filter(r => follow.pulls[r.repo]?.state === 'open' && (!selectedRepo || selectedRepo === r.repo))
    requireState(open.length === 1, 'binding')
    repos.add(open[0].repo)
  }
  job.correctionTargets = {}
  for (const repo of repos) {
    const pull = follow.pulls[repo]
    if (!pull.reading) continue
    requireState(writablePull(pull) && pull.review?.complete && versions?.[repo] === pull.reading.version &&
      job.branchBindings[repo].branch === pull.headRef && job.branchBindings[repo].base === pull.baseRef, 'changed')
    job.correctionTargets[repo] = { repo, url:pull.identity.url, number:pull.identity.number, head:pull.head, base:pull.base,
      headRef:pull.headRef, baseRef:pull.baseRef, reviewVersion:pull.review.version,
      mode:conflictRepo === repo ? 'conflict' : 'address' }
  }
  requireState(repos.size && comments.length === new Set(threads).size && new Set(failures.map(row => fileKey(row.repo, row.name))).size === new Set(checks).size, 'changed')
  // Um commit feito direto no GitHub precisa chegar à worktree antes, ou o push da correção seria recusado no fim.
  requireState([...repos].every(repo => !follow.pulls[repo].head || follow.pulls[repo].head === heads[repo]), 'pull-ahead')
  const writers = job.nodes.filter(n => n.profileId === 'developer' && n.type === 'task' && n.access === 'write' && !n.localFreeze)
  const steps = writers.filter(n => !n.repo || repos.has(n.repo))
  endFollow(job)
  requireState(steps.length && (repos.size === job.request.repos.length || steps.every(n => n.repo)), 'route')
  reopen(job, steps, heads, { note, comments, failures, ...(conflictRepo && {conflictRepo}), source: 'pull-request' }, [])
  cautious()
}

function reopen(job, steps, heads, round, comments) {
  const p = job.publication
  requireState(!job.answerBatch?.points.some(p => Object.keys(p.effects).length && (!p.state || p.state === 'uncertain')), 'unknown')
  requireState(steps.length, 'route')
  ;(job.reviewRounds ??= []).push({ revision:job.revision,...round,files:p.repos.flatMap(r=>r.files.map(f=>({...f,repo:r.repo}))) })
  job.reviewDraft = draftOf(p, comments)
  if (job.answerBatch) {
    ;(job.answerHistory ??= []).push(job.answerBatch)
    delete job.answerBatch
  }
  // Commits já feitos ficam na branch. A próxima versão parte deles, e o que mudar entra em commits novos.
  for (const [repo,head] of Object.entries(heads)) {
    const binding = job.branchBindings[repo]
    const row = p.repos.find(r => r.repo === repo)
    binding.head = head
    if (row?.committed?.head === head && !row.pushed) binding.confirmedLocalHead = head
    else delete binding.confirmedLocalHead
  }
  for (const step of steps) invalidate(job, step)
  delete job.publication
  delete job.ticketPlan
  delete job.gate
  advance(job)
}

export function humanReview(job, action, data, heads = {}) {
  const p = job.publication
  requireState(job.revision && p?.revision === job.revision, 'changed')
  requireState(p.phase === 'review' || (reviewOpen(p) && ['comment','uncomment','adjust','edited'].includes(action)), 'permission')
  const {repo, path} = data
  if (action === 'seen' && data.files) {
    requireState(Array.isArray(data.files) && data.files.length && data.seen === true && data.files.every(row =>
      p.repos.find(r => r.repo === row.repo)?.files.some(f => f.path === row.path)), 'changed')
    for (const row of data.files) if (!p.seen.some(f => f.repo === row.repo && f.path === row.path)) p.seen.push({ repo: row.repo, path: row.path })
  } else if (action === 'seen' || action === 'comment') {
    const file = p.repos.find(r => r.repo === repo)?.files.find(f => f.path === path)
    requireState(file, 'changed')
    if (action === 'seen') {
      requireState(typeof data.seen === 'boolean')
      p.seen = p.seen.filter(f => f.repo !== repo || f.path !== path)
      if (data.seen) p.seen.push({repo,path})
    } else {
      const text = safeText(data.text,2000)
      requireState(text && Number.isSafeInteger(data.line) && data.line >= 0 && p.comments.length < 100,'setup')
      p.comments.push({id:randomUUID(),repo,path,line:data.line,text})
    }
  } else if (action === 'uncomment') {
    requireState(data.id && p.comments.some(c => c.id === data.id), 'changed')
    p.comments = p.comments.filter(c => c.id !== data.id)
  } else if (action === 'adjust') {
    const note = safeText(data.note,2000)
    requireState(note || p.comments.length, 'setup')
    const steps = job.nodes.filter(n => n.profileId === 'developer' && n.type === 'task' && n.access === 'write' && !n.localFreeze)
    reopen(job, steps, heads, {note,comments:p.comments})
  } else if (action === 'edited') {
    // A pessoa editou os arquivos: a nova versão é fixada, e Reviewer e QA conferem de novo antes da aprovação.
    reopen(job, job.nodes.filter(n => n.type === 'freeze-revision'), heads,
      {note:'A pessoa editou os arquivos desta entrega. Preserve essas alterações.',comments:[]}, p.comments)
  } else {
    requireState(action === 'approve' && p.repos.some(r => r.files.length) &&
      p.repos.every(r => r.files.every(f => p.seen.some(s => s.repo === r.repo && s.path === f.path))), 'reviews')
    p.approved = { revision:job.revision, at:Date.now() }
    p.phase = 'commit'
  }
}

// A worker can disappear after an external write. Each saved receipt fences its
// repository. A new request must reconcile the remaining operation first.
export async function publicationCommand(db, input, {call, signal, ops=git, verify=verifyRepositories, prepare=prepareDeliveryBranches, policy=checkWrite}) {
  const {domainId,jobId,action,payload={},version} = input
  const id = randomUUID()
  const read = () => db.job(domainId, jobId)
  const separate = () => setting(db.domain(domainId), 'publicationSteps') === 'separate'
  const occupied = (_,workspace) => Boolean(db.db.prepare(
    "SELECT 1 FROM jobs j, json_each(j.body,'$.branchBindings') b WHERE j.id<>? AND j.state NOT IN ('done','cancelled') AND json_extract(b.value,'$.workspace')=? LIMIT 1"
  ).get(jobId, workspace))
  const fences = []
  const job = db.atomic(() => {
    const j = read()
    // A leitura do PR muda a versão a cada verificação. Aqui a seleção é conferida item a item.
    requireState((j.version === version || (j.gate === 'merge' && ['fix','finish','attach'].includes(action))) && j.managedDelivery && j.gate &&
      (j.state === 'decision' || (j.gate === 'merge' && j.state === 'running')), 'conflict')
    requireState(!publicationBusy(j.publicationLock),'busy')
    // Concluir só encerra o registro: não depende da autorização de escrita.
    if (action !== 'finish') policy(db,j,{access:'write'})
    if (['publish','commit','push','pr','answers'].includes(action)) {
      for (const repo of j.publication?.repos ?? []) {
        const binding = j.branchBindings[repo.repo]
        for (const key of [digest(['checkout', binding.workspace]),
            digest(['ref', repo.remote || binding.workspace, binding.branch])]) {
          const fence = 'publication-ref:' + key
          const prior = db.flag(fence)
          requireState(!prior || prior.id === id || !publicationBusy(prior),'busy')
          db.setFlag(fence,{id,pid:process.pid,jobId})
          fences.push(fence)
        }
      }
    }
    j.publicationLock = {id,pid:process.pid,action}
    db.put(j)
    return j
  })
  function release() {
    for (const key of fences) if (db.flag(key)?.id === id) db.clearFlag(key)
  }
  function save(final=false) {
    db.atomic(() => {
      const current = read()
      requireState(current.publicationLock?.id === id && current.version === job.version,'conflict')
      if (final) { delete job.publicationLock; release() }
      db.put(job)
    })
  }
  // Uma etapa da publicação, projeto por projeto. Cada recibo é gravado antes do próximo passo externo.
  async function runPhase(action) {
    const p = job.publication
    requireState(p.phase === action && p.approved?.revision === job.revision,'permission')
    const key = keys[action]
    const planned = p.repos.filter(r => !r[key] && !(action === 'pr' && r.skipped)).map(r => {
      const item = payload.repos?.find(row => row.repo === r.repo)
      const proposal = action === 'commit' ? item?.groups : action === 'pr' ? item?.pr : {head:r.head}
      requireState(proposal,'setup')
      if (action === 'pr') requireState(safeText(proposal.title,256) && safeText(proposal.body,65536) &&
        safeText(proposal.summary,4000) && typeof proposal.draft === 'boolean','setup')
      if (action === 'pr') validatePR(proposal)
      if (action === 'commit') {
        git.validateGroups(proposal,r.pending)
        return {r,proposal:linkCommitEvidence(job,r.repo,proposal)}
      }
      return {r,proposal}
    })
    // Quem é dependência sai primeiro: o push e o PR do projeto de que os outros precisam existem antes dos deles.
    const order = orderOf(graphOf(job.request), job.request.repos)
    planned.sort((a,b) => order.indexOf(a.r.repo) - order.indexOf(b.r.repo))
    for (const {r,proposal} of planned) {
      signal?.throwIfAborted()
      const known = action === 'push' && job.pullRequests?.[r.repo]
      if (known) {
        const last = job.follow?.pulls?.[r.repo]
        // Um projeto que já entrou e não mudou nesta rodada fica como está.
        if (last?.state === 'merged' && last.head === r.head) { r.pushed = {head:r.head}; continue }
        const live = await ops.pullState?.(known.url).catch(() => null)
        if (ops.pullState && !live) throw new Error('unknown')
        if (live && live !== 'open') {
          throw new Error('pull-closed')
        }
      }
      policy(db,job,{access:'write'})
      const ctx = {...context(job,r.repo),head:r.head,tree:r.tree,snapshot:r}
      if (ctx.pullRequest && ['commit','push'].includes(action)) {
        const target = ctx.pullRequest
        const read = ops.readPull ?? readPull
        const live = await read(target.url)
        const published = action === 'push' && r.pendingIntent && live.head === r.head ? r.head : undefined
        await verifyPullTarget(target, async () => live, { published, review:target.mode === 'address' })
      }
      const fingerprint = digest([action,r.repo,proposal])
      requireState(!r.pendingIntent || r.pendingIntent === fingerprint,'conflict')
      if (action === 'commit') r.groups = proposal
      if (action === 'pr') r.pr = proposal
      if (action === 'pr') {
        ctx.beforeCreate = () => {
          signal?.throwIfAborted()
          policy(db,job,{access:'write'})
          r.pendingIntent = fingerprint
          save()
        }
      } else {
        r.pendingIntent = fingerprint
        save()
      }
      const result = action === 'commit' ? await ops.commitRepo(ctx,proposal)
        : action === 'push' ? await ops.pushRepo(ctx) : await ops.createPR(ctx,proposal)
      if (action === 'commit') {
        requireState(result.tree === r.tree && result.head,'changed')
        r.head = result.head
        r.groups = proposal
      } else requireState(result.head === r.head,'changed')
      if (action === 'pr') {
        requireState(result.manual || (result.number && result.url),'unknown')
        r.pr = proposal
        if (!result.manual) {
          ;(job.pullRequests ??= {})[r.repo] = {number:result.number,url:result.url}
          job.artifacts.push({label:'PR · '+r.repo,reference:result.url,revision:job.revision,at:Date.now()})
        }
      }
      r[key] = result
      delete r.pendingIntent
      event(job,'publication',null,r.repo+' · '+action+' · '+result.head)
      save()
      const binding = job.branchBindings[r.repo]
      if (action === 'pr' && !result.manual && binding.worktreeId && call && !signal?.aborted) {
        // The PR receipt, not sidebar decoration, determines completion.
        try { await call(['reference','add',result.url,'--worktree','id:'+binding.worktreeId],signal) }
        catch { event(job,'publication',null,r.repo+' · Não foi possível vincular a referência no Orca.') }
      }
    }
    // Numa nova rodada o PR já existe: o push o atualiza, sem criar outro.
    if (action === 'push') for (const r of p.repos) if (job.pullRequests?.[r.repo]) r.receipt = {...job.pullRequests[r.repo],head:r.head}
    p.phase = phases[action]
    if (p.phase === 'pr' && p.repos.every(r => r.receipt)) p.phase = 'done'
    if (p.phase === 'done' && p.repos.some(r => r.receipt)) {
      startFollow(job)
      advance(job)
    } else if (p.phase === 'done') {
      delete job.gate
      advance(job)
    }
  }
  try {
    signal?.throwIfAborted()
    const domain = db.domain(domainId)
    if (job.gate === 'branches') {
      requireState(action === 'prepare','permission')
      job.branchBindings = await prepare(job,domain,payload.choices,{call,signal,isOccupied:occupied,
        persistIntent(repo,intent) {
          job.branchIntents = {...job.branchIntents,[repo]:intent}
          save()
        },
        // O painel mostra por que o setup do projeto parou. O texto some quando a worktree fica pronta.
        report(repo,note) {
          job.branchNotes = {...job.branchNotes,[repo]:note}
          save()
        },
        persist(repo,receipt) {
          db.atomic(() => {
            const j = read()
            requireState(j.publicationLock?.id === id && j.version === job.version && !occupied(repo,receipt.workspace),'busy')
            if (job.branchIntents) delete job.branchIntents[repo]
            if (job.branchNotes && receipt.setup !== 'pending') delete job.branchNotes[repo]
            job.branchBindings = {...job.branchBindings,[repo]:receipt}
            db.put(job)
          })
        }})
      job.branchReady = true
      delete job.gate
      advance(job)
    } else if (job.gate === 'merge') {
      requireState(['fix','finish','attach','answers','milestone'].includes(action), 'permission')
      if (action === 'milestone') {
        const kind = job.deliveryContract?.policies?.completionPolicy
        requireState(['deploy','acceptance'].includes(kind), 'permission')
        const row = job.publication.repos.find(r => r.repo === payload.repo)
        const pull = row && job.follow.pulls[row.repo]
        const evidence = safeText(payload.evidence,500)
        requireState(evidence && pull?.reading?.complete && pull.reading.stable && pull.state === 'merged' &&
          pull.mergeCommit && pull.mergeCommit === payload.sha && row.receipt.head === pull.head,'changed')
        const mark = {sha:pull.mergeCommit,confirmed:true,evidence,source:'panel',at:Date.now()}
        ;(job.follow.attestations ??= {})[row.repo] = {kind,...mark}
        ;(pull.milestones ??= {})[kind] = mark
      } else if (action === 'answers') {
        if (!job.answerBatch) {
          const points = prepareAnswers(job,payload.answers)
          await preflightAnswers(points,ops.readPull ?? readPull)
          for (const point of points) {
            const row = job.publication.repos.find(r => r.repo === point.repo)
            requireState(point.head === row.receipt?.head && point.base === context(job,point.repo).pullRequest?.base,'changed')
          }
          job.answerBatch = { id, jobId, revision:job.revision, points }
          save()
        } else requireState(payload.resume === job.answerBatch.id,'permission')
        await runAnswers(job,{save,signal,read:ops.readPull,send:ops.githubEffect,
          authorize:()=>policy(db,job,{access:'write'})})
      } else if (action === 'fix') {
        const heads = {}
        for (const repo of job.request.repos) heads[repo] = await ops.branchHead(context(job,repo))
        for (const r of job.publication.repos) {
          const pull = job.follow.pulls[r.repo]
          if (!pull?.reading || !payload.versions?.[r.repo]) continue
          const live = await (ops.readPull ?? readPull)(pull.identity.url)
          requireState(live.reading?.stable && live.reading.complete && live.reading.version === pull.reading.version, 'changed')
        }
        fixPull(job, heads, { ...payload, note:safeText(payload.note ?? '',2000) })
      } else if (action === 'attach') {
        const target = job.publication.repos.find(row => row.repo === payload.repo)
        const link = target?.receipt && reviewLink(payload.url, target.remote ?? target.receipt.url)
        requireState(link, 'review-link')
        const adapter = pullIdentity(link.url)?.provider === 'gitlab' ? readGitLabPull : readPull
        const current = await (ops.readPull ?? adapter)(link.url,{policy:job.deliveryContract?.policies?.ciPolicy})
        attachReview(job, target.repo, link, current)
        requireState(job.pullRequests?.[target.repo]?.url === link.url, 'binding')
        if (job.follow.pulls[target.repo]) delete job.follow.pulls[target.repo].create
        advance(job)
      } else {
        job.manualClosure = { at:Date.now(), revision:job.revision }
        finishFollow(job)
      }
    } else if (!job.publication) {
      requireState(action === 'inspect' && job.gate === 'publication' && job.branchReady && job.revision,'permission')
      await verify(job)
      const repos = []
      for (const repo of job.request.repos) {
        const ctx = context(job,repo)
        if (ctx.pullRequest) await verifyPullTarget(ctx.pullRequest, ops.readPull ?? readPull, {review:ctx.pullRequest.mode === 'address'})
        if (!ctx.mergeParents) ctx.commitGroups = suggestedGroups(job,repo)
        const snapshot = await ops.inspectRepo(ctx)
        if (snapshot.groups) snapshot.groups = linkCommitEvidence(job,repo,snapshot.groups)
        if (snapshot.commitPlan) snapshot.commitPlan = linkCommitEvidence(job,repo,snapshot.commitPlan)
        if (snapshot.files.length) repos.push({repo,branch:ctx.branch,base:ctx.base,...snapshot})
      }
      requireState(repos.length,'changed')
      requireState(Buffer.byteLength(JSON.stringify([repos,job.reviewRounds])) < 10*1024*1024,'capacity')
      for (const row of repos) row.files = saveDiffs(db,job.id,row.files)
      job.publication = {phase:'review',revision:job.revision,repos,...fromDraft(job.reviewDraft,repos)}
      delete job.reviewDraft
    } else if (action === 'draft') {
      const target = job.publication.repos.find(r => r.repo === payload.repo)
      requireState(Object.hasOwn(phases,job.publication.phase) && target?.pr && !target.receipt && !target.pendingIntent,'permission')
      validatePR(payload.pr)
      const {title,summary,body,draft} = payload.pr
      requireState(safeText(title,240) && safeText(summary,4000) && safeText(body,65536),'setup')
      const template = payload.pr.template ?? target.pr.template
      requireState(!target.variants || target.variants.some(row=>row.template===template),'changed')
      target.pr = {...target.pr,title,summary,body,draft,template}
    } else if (action === 'skip') {
      // O PR sai da entrega sem tocar na branch. Enquanto ela estiver aberta, a pessoa pode restaurar.
      const target = job.publication.repos.find(r => r.repo === payload.repo)
      requireState(Object.hasOwn(phases,job.publication.phase) && target && !target.receipt && !target.pendingIntent,'permission')
      requireState(typeof payload.skipped === 'boolean')
      if (payload.skipped) target.skipped = true
      else delete target.skipped
    } else if (job.publication.phase === 'review' || ['comment','uncomment','adjust','edited'].includes(action)) {
      if (action === 'approve') {
        await verify(job)
        requireState(!job.publication.repos.some(r=>r.hooks?.status === 'blocked'),'publication-commit-hooks')
      }
      const heads = {}
      if (['adjust','edited'].includes(action)) {
        requireState(reviewOpen(job.publication),'permission')
        for (const repo of job.request.repos) heads[repo] = await ops.branchHead(context(job,repo))
      }
      humanReview(job,action,payload,heads)
      // A tela segue a regra que valia quando a pessoa aprovou.
      if (action === 'approve') { if (separate()) job.publication.separate = true; else delete job.publication.separate }
    } else {
      const p = job.publication
      requireState((action === 'publish' ? Object.hasOwn(phases,p.phase) : Object.hasOwn(phases,action)) && p.approved?.revision === job.revision,'permission')
      // A equipe pode exigir um pedido da pessoa para cada passo: commit, push e PR não saem juntos.
      requireState(action !== 'publish' || !separate(), 'publication-separate')
      if (['publish','push'].includes(action) && !job.ticketPlan) {
        const ticket = await ticketPlan(job,domain,payload.closeTicket === true,ops.issue)
        if (ticket) { job.ticketPlan = ticket; save() }
      }
      if (action === 'publish') {
        // Um pedido só para commits, push e PRs. Tudo o que a pessoa escreveu é conferido antes da primeira escrita.
        for (const r of p.repos) {
          const item = payload.repos?.find(row => row.repo === r.repo)
          if (!r.committed) git.validateGroups(item?.groups,r.pending)
          if (!r.receipt && !r.skipped && !job.pullRequests?.[r.repo]) {
            requireState(safeText(item?.pr?.title ?? '',256) && safeText(item.pr.summary ?? '',4000),'setup')
            validatePR(item.pr)
          }
        }
        if (payload.answers?.length && !job.answerBatch) {
          const points = prepareAnswers(job,payload.answers)
          await preflightAnswers(points,ops.readPull ?? readPull)
          for (const point of points) {
            const target = context(job,point.repo).pullRequest
            requireState(target && point.head === target.head && point.base === target.base,'changed')
          }
          job.answerBatch = { id, jobId, revision:job.revision, points }
          save()
        }
        while (Object.hasOwn(phases,p.phase)) await runPhase(p.phase)
        if (job.answerBatch && job.gate === 'merge') {
          await runAnswers(job,{save,signal,read:ops.readPull,send:ops.githubEffect,
            authorize:()=>policy(db,job,{access:'write'})})
        }
      } else await runPhase(action)
    }
    if (job.state !== 'done') event(job,'publication',null,action)
    save(true)
    // Cada passo que a pessoa pediu na publicação fica na trilha, com a revisão em que valeu.
    db.audit(domainId, 'publication:' + action, { revision: job.revision || null, phase: job.publication?.phase ?? null }, jobId)
  } catch (error) {
    db.atomic(() => {
      const j = read()
      release()
      if (j.publicationLock?.id !== id) return
      delete j.publicationLock
      event(j,'publication',null,'Ação interrompida · '+action)
      db.put(j)
    })
    throw error
  }
}

// Diz se os arquivos da entrega mudaram depois da revisão, por exemplo no editor do Orca.
export async function publicationEdited(job, ops = git) {
  requireState(reviewOpen(job.publication) && job.revision, 'permission')
  for (const repo of job.request.repos) {
    if (await ops.worktreeEdited(context(job,repo), job.publication.repos.find(r => r.repo === repo))) return true
  }
  return false
}
