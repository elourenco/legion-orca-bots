import { esc, icon, stamp } from './ui.mjs'
import { stepRole, stepTitle } from './monitor.mjs'

const outcomes = new Map([['passed','Aprovada'],['failed','Falhou'],['rejected','Rejeitada'],['cancelled','Cancelada'],['waived','Dispensada']])
const documentIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H5v20h14V7zM14 2v6h5M9 12h6m-6 4h4"/></svg>'
const revisionCode = rev => `<code title="${esc(rev)}">${esc(rev.slice(0, 12))}</code>`

export function evidenceView(job) {
  const targets = Object.entries(job.targets || {})
  const steps = new Map(job.nodes.map(n => [n.id, n]))
  const revisions = new Map()
  const attempts = new Map()
  for (const node of job.nodes) {
    node.attempts.forEach((attempt, index) => {
      attempts.set(attempt.id, index + 1)
      const result = attempt.result
      if (!result?.revision) return
      if (!revisions.has(result.revision)) revisions.set(result.revision, [])
      revisions.get(result.revision).push(`<div class="lg-verdict">
        <div class="lg-heading"><b>${esc(stepTitle(node.label))}</b>
          <small data-outcome="${esc(result.outcome)}">${esc(outcomes.get(result.outcome) || result.outcome)}</small></div>
        <p>${esc(result.summary)}</p></div>`)
    })
    // A dispensa é uma decisão humana sobre o último parecer: registre quem venceu o veto e por quê.
    const waiver = node.result?.waiver
    if (waiver && node.result.revision) {
      if (!revisions.has(node.result.revision)) revisions.set(node.result.revision, [])
      revisions.get(node.result.revision).push(`<div class="lg-verdict">
        <div class="lg-heading"><b>${esc(stepTitle(node.label))}</b>
          <small data-outcome="waived">Dispensada pela pessoa responsável · ${stamp(waiver.at)}</small></div>
        <p>${esc(waiver.note)}</p></div>`)
    }
  }
  // Artifacts are appended to the job. The original index distinguishes identical reports.
  const entries = job.artifacts.map((item, index) => {
    const node = steps.get(item.stepId)
    const attempt = attempts.get(item.attempt)
    if (item.revision && !revisions.has(item.revision)) revisions.set(item.revision, [])
    const context = node ? [stepRole(node), stepTitle(node.label), node.repo] : [item.stepId]
    if (attempt) context.push('Tentativa ' + attempt)
    return `<li class="lg-proof" data-key="proof-${index}">
      <span class="lg-proof-icon">${documentIcon}</span>
      <div><div class="lg-heading"><b>${esc(item.label)}</b><time>${stamp(item.at)}</time></div>
        <small>${context.filter(Boolean).map(esc).join(' · ')}</small>
        <p>${esc(item.reference)}</p>
        ${item.revision ? `<small>Revisão ${revisionCode(item.revision)}</small>` : ''}
      </div></li>`
  }).reverse()
  return `<section class="lg-evidence" data-key="evidence-${esc(job.id)}">
    <div class="lg-proof-head">
      <div class="lg-heading"><h2>${icon('branch')} Revisão atual</h2>
        <div class="lg-exports">${['markdown','json'].map(format => {
          const label = format === 'markdown' ? 'Markdown' : 'JSON'
          return `<button type="button" data-act="${format}" aria-label="Exportar ${label}">${icon('download')}${label}</button>`
        }).join('')}</div></div>
      ${targets.length ? targets.map(([repo,revision]) => `<div class="lg-proof-target"><b>${esc(repo)}</b><code>${esc(revision)}</code></div>`).join('')
        : '<p class="hint">Nenhuma revisão fixada.</p>'}
    </div>
    <div class="lg-heading"><h2>Evidências</h2><small>${entries.length ? 'Mais recentes primeiro · ' + entries.length : '0 registros'}</small></div>
    <ol class="lg-proofs" data-key="proofs" aria-live="polite" aria-relevant="additions">${entries.join('') ||
      `<li class="lg-proof-empty"><span>${documentIcon}</span><b>Nenhuma evidência registrada</b>
       <p>Quando uma etapa registrar um arquivo, link ou resultado, ele aparecerá aqui.</p></li>`}</ol>
    ${revisions.size ? `<h2>Comparar revisões</h2><div class="lg-revisions">${[...revisions].map(([revision,rows]) =>
      `<details data-key="revision-${esc(revision)}"><summary>${revisionCode(revision)}
        <small>${rows.length} ${rows.length === 1 ? 'resultado' : 'resultados'}</small></summary>
        ${rows.join('') || '<p class="hint">Sem resultados de etapas nesta revisão.</p>'}</details>`).join('')}</div>` : ''}
  </section>`
}
