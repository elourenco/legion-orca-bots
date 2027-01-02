import { esc, icon, stamp } from './ui.mjs'
import { stepRole, stepTitle } from './monitor.mjs'
import { mark, t, tn } from './i18n.mjs'
import { checkHistoryView } from './proof-view.mjs'
import { commitEvidence } from './evidence-ledger.mjs'
import { prose } from './prose.mjs'

const outcomes = new Map([['passed',mark('Aprovada')],['failed',mark('Falhou')],['rejected',mark('Rejeitada')],['cancelled',mark('Cancelada')],['waived',mark('Dispensada')]])
const documentIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H5v20h14V7zM14 2v6h5M9 12h6m-6 4h4"/></svg>'
const revisionCode = rev => `<code title="${esc(rev)}">${esc(rev.slice(0, 12))}</code>`

export function evidenceView(job) {
  const targets = Object.entries(job.targets || {}), commits = commitEvidence(job)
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
          <small data-outcome="${esc(result.outcome)}">${esc(outcomes.has(result.outcome) ? t(outcomes.get(result.outcome)) : result.outcome)}</small></div>
        ${prose(result.summary)}</div>`)
    })
    // A dispensa é uma decisão humana sobre o último parecer: registre quem venceu o veto e por quê.
    const waiver = node.result?.waiver
    if (waiver && node.result.revision) {
      if (!revisions.has(node.result.revision)) revisions.set(node.result.revision, [])
      revisions.get(node.result.revision).push(`<div class="lg-verdict">
        <div class="lg-heading"><b>${esc(stepTitle(node.label))}</b>
          <small data-outcome="waived">${esc(t('Dispensada pela pessoa responsável'))} · ${stamp(waiver.at)}</small></div>
        <p>${esc(waiver.note)}</p></div>`)
    }
  }
  // Artifacts are appended to the job. The original index distinguishes identical reports.
  const entries = job.artifacts.map((item, index) => {
    const node = steps.get(item.stepId)
    const attempt = attempts.get(item.attempt)
    if (item.revision && !revisions.has(item.revision)) revisions.set(item.revision, [])
    const context = node ? [stepRole(node), stepTitle(node.label), node.repo] : [item.stepId]
    if (attempt) context.push(t('Tentativa {n}', { n: attempt }))
    return `<li class="lg-proof" data-key="proof-${index}">
      <span class="lg-proof-icon">${documentIcon}</span>
      <div><div class="lg-heading"><b>${esc(item.label)}</b><time>${stamp(item.at)}</time></div>
        <small>${context.filter(Boolean).map(esc).join(' · ')}</small>
        <p>${esc(item.reference)}</p>
        ${item.revision ? `<small>${t('Revisão {revision}', { revision: revisionCode(item.revision) })}</small>` : ''}
      </div></li>`
  }).reverse()
  return `<section class="lg-evidence" data-key="evidence-${esc(job.id)}">
    <div class="lg-proof-head">
      <div class="lg-heading"><h2>${icon('branch')} ${esc(t('Revisão atual'))}</h2>
        <div class="lg-exports">${['markdown','json'].map(format => {
          const label = format === 'markdown' ? 'Markdown' : 'JSON'
          return `<button type="button" data-act="${format}" aria-label="${esc(t('Exportar {format}', { format: label }))}">${icon('download')}${label}</button>`
        }).join('')}</div></div>
      ${targets.length ? targets.map(([repo,revision]) => `<div class="lg-proof-target"><b>${esc(repo)}</b><code>${esc(revision)}</code></div>`).join('')
        : `<p class="hint">${esc(t('Nenhuma revisão fixada.'))}</p>`}
    </div>
    <div class="lg-heading"><h2>${esc(t('Evidências'))}</h2><small>${esc(entries.length ? t('Mais recentes primeiro · {n}', { n: entries.length }) : t('0 registros'))}</small></div>
    <ol class="lg-proofs" data-key="proofs" aria-live="polite" aria-relevant="additions">${entries.join('') ||
      `<li class="lg-proof-empty"><span>${documentIcon}</span><b>${esc(t('Nenhuma evidência registrada'))}</b>
       <p>${esc(t('Quando uma etapa registrar um arquivo, link ou resultado, ele aparecerá aqui.'))}</p></li>`}</ol>
    ${checkHistoryView(job)}
    ${commits.length ? `<details data-key="commit-evidence"><summary>${esc(t('Commits'))} · ${commits.length}</summary>${commits.map(row => `<div><b>${esc(row.repo)}</b> · <code>${esc(row.sha || t('Prévia'))}</code><p>${esc(row.message)}</p>${row.tree ? `<small>tree · <code>${esc(row.tree)}</code></small>` : ''}${row.parents.length ? `<p>parents · ${row.parents.map(parent => `<code>${esc(parent)}</code>`).join(' ')}</p>` : ''}</div>`).join('')}</details>` : ''}
    ${revisions.size ? `<h2>${esc(t('Comparar revisões'))}</h2><div class="lg-revisions">${[...revisions].map(([revision,rows]) =>
      `<details data-key="revision-${esc(revision)}"><summary>${revisionCode(revision)}
        <small>${tn(rows.length, '{n} resultado', '{n} resultados')}</small></summary>
        ${rows.join('') || `<p class="hint">${esc(t('Sem resultados de etapas nesta revisão.'))}</p>`}</details>`).join('')}</div>` : ''}
  </section>`
}
