// Tela de um critério: o que foi combinado, o estado, as ações e tudo o que o comprova.
// Abre no lugar do painel, como uma aba da entrega. As ações ficam no topo, antes da leitura.
// Nada é inferido: só aparecem as etapas, os arquivos e as provas que alguém registrou para o critério.
import { esc, stamp } from './ui.mjs'
import { mark, t } from './i18n.mjs'
import { labels } from './observability.mjs'
import { agentLabel } from './agents.mjs'
import { avatarMarkup } from './team-list.mjs'
import { outcomeProjection } from './delivery-scene.mjs'
import { coverageOf } from './requirements.mjs'
import { checkHistoryView, shield, stateNote } from './proof-view.mjs'
import { clock, stepRole, stepTitle } from './monitor.mjs'
import { prose, rich } from './prose.mjs'

const proofKinds = { case: mark('Caso de teste'), suite: mark('Suíte'), check: mark('Verificação'), opinion: mark('Parecer'), report: mark('Relato') }
const proofStates = { passed: mark('Passou'), failed: mark('Falhou'), done: mark('Código pronto') }
const targetStates = { ok: mark('Comprovado'), bad: mark('Falhou') }
const arrow = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
const docIcon = arrow('M14 2H5v20h14V7zM14 2v6h5M9 12h6m-6 4h4')
const stateLabel = state => labels[state] ? t(labels[state]) : state
const busy = step => ['starting', 'running'].includes(step.state)
const short = id => String(id).length > 12 ? String(id).slice(0, 8) : String(id)

// "Quando…, então…" é o formato combinado para os critérios: cada metade ganha a própria linha.
// As palavras vêm do próprio texto; fora do formato, ele aparece como parágrafo.
const clause = /^(Quando|Se|Dado que|When|If|Given|Cuando|Si|Quand|Wenn)\s+(.+?),\s+(então|then|entonces|alors|dann)\s+(.+)$/isu
const capital = word => word[0].toLocaleUpperCase() + word.slice(1)
function statement(text) {
  const parts = clause.exec(text.trim())
  if (!parts) return `<p class="cr-text">${rich(text)}</p>`
  return `<dl class="cr-text cr-clauses"><div><dt>${esc(capital(parts[1]))}</dt><dd>${rich(parts[2])}</dd></div>
    <div><dt>${esc(capital(parts[3]))}</dt><dd>${rich(parts[4])}</dd></div></dl>`
}

// O que a etapa disse sobre este critério: o relatório parcial de quem ainda trabalha ou o registro da última tentativa.
function reportOf(step, row, live) {
  const partial = busy(step) ? (live[step.id] ?? []).find(item => item.id === row.id) : null
  if (partial) return partial
  const past = row.history.filter(proof => proof.stepId === step.id)
  return past.find(proof => proof.current) ?? past.at(-1) ?? null
}

const said = report => !report ? '' : `<p class="cr-said" data-state="${esc(report.state)}"><b>${esc(t(proofStates[report.state] ?? mark('Indisponível')))}</b>${
  report.kind && report.state !== 'done' ? `<small>${esc(t(proofKinds[report.kind] ?? mark('Relato')))}</small>` : ''}${report.evidence ? `<span>${rich(report.evidence)}</span>` : ''}</p>`

function stepCard(step, row, live) {
  const attempt = step.attempts?.at(-1), spent = attempt?.end && attempt.start ? clock(attempt.end - attempt.start) : ''
  const worker = [attempt?.provider && agentLabel(attempt.provider), attempt?.model, spent].filter(Boolean)
  return `<div class="cr-step" data-key="cr-step-${esc(step.id)}" data-state="${esc(step.state)}">
    <header><span class="cr-avatar" aria-hidden="true">${avatarMarkup({ id: step.profileId || 'orchestrator', nome: stepRole(step) })}</span>
      <div><b>${esc(stepRole(step))}</b><small>${esc([stepTitle(step.label), step.repo].filter(Boolean).join(' · '))}</small></div>
      <span class="lg-status" data-status="${esc(step.state)}"><i></i>${esc(stateLabel(step.state))}</span></header>
    ${said(reportOf(step, row, live))}
    ${step.result?.summary ? `<details class="cr-more" data-key="cr-result-${esc(step.id)}"><summary>${esc(t('Resultado da etapa'))}</summary>${prose(step.result.summary)}
      ${step.result.signed === false ? `<small>${esc(t('Resultado informado pelo orquestrador: o especialista não gravou o próprio parecer.'))}</small>` : ''}</details>` : ''}
    ${worker.length ? `<p class="cr-meta">${worker.map(text => `<span>${esc(text)}</span>`).join('')}</p>` : ''}</div>`
}

// As ações de cada etapa ligada ao critério, agrupadas por quem trabalhou. `actions` devolve os botões da etapa.
function toolbar(row, actions) {
  const groups = row.steps.map(step => [step, actions(step)]).filter(([, buttons]) => buttons.trim())
  return `<div class="cr-bar" data-key="cr-bar" role="toolbar" aria-label="${esc(t('Ações do critério'))}">
    <button type="button" class="lg-accent" data-act="documents" data-value="${esc(row.id)}">${docIcon}${esc(t('Especificação'))}</button>
    ${groups.map(([step, buttons]) => `<div class="cr-group" role="group" data-key="cr-group-${esc(step.id)}" aria-label="${esc(stepRole(step))}">
      <span class="cr-who"><span class="cr-avatar" aria-hidden="true">${avatarMarkup({ id: step.profileId || 'orchestrator', nome: stepRole(step) })}</span>${esc(stepRole(step))}${
        groups.filter(([other]) => stepRole(other) === stepRole(step)).length > 1 && step.repo ? ' · ' + esc(step.repo) : ''}</span>${buttons}</div>`).join('')}</div>`
}

const block = (key, title, body, count = '') => !body.trim() ? '' : `<section class="cr-block" data-key="cr-${key}"><h3>${esc(title)}${count === '' ? '' : `<small>${esc(count)}</small>`}</h3>${body}</section>`

function proofBlock(row) {
  const targets = row.targets?.length > 1 || row.targets?.some(target => target.state !== 'missing') ? row.targets : []
  return `${row.evidence ? `<div class="cr-evidence">${prose(row.evidence)}</div>` : ''}
    ${targets.length ? `<ul class="sp-targets">${targets.map(target => `<li data-target="${esc(target.repo)}" data-state="${esc(target.state)}">${esc(target.repo)} · ${esc(t(targetStates[target.state] ?? mark('Sem comprovação')))}</li>`).join('')}</ul>` : ''}
    ${row.evidence || targets.length ? '' : `<p class="hint">${esc(t('Sem comprovação'))}</p>`}`
}

const historyBlock = row => [...row.history].reverse().map(proof => `<li data-state="${esc(proof.state)}" data-current="${proof.current}">
    <p><b>${esc(t(proofStates[proof.state] ?? mark('Indisponível')))}</b><small>${esc(t(proofKinds[proof.kind] ?? mark('Relato')))}</small>${proof.current ? `<span class="tl-tag ds-tag-ok">${esc(t('Revisão atual'))}</span>` : ''}</p>
    ${proof.evidence ? `<p class="cr-quote">${rich(proof.evidence)}</p>` : ''}
    <small>${[proof.at ? stamp(proof.at) : '', esc(proof.targets.join(', ')), proof.revision ? `<code>${esc(short(proof.revision))}</code>` : '',
      `<code title="${esc(proof.attemptId)}">${esc(short(proof.attemptId))}</code>`].filter(Boolean).join(' · ')}</small></li>`).join('')

const commitsBlock = row => row.commits.map(commit => `<li data-state="${esc(commit.state)}"><code>${esc(commit.sha ? short(commit.sha) : t('Prévia'))}</code><span>${rich(commit.message)}</span><small>${esc(commit.repo)}</small></li>`).join('')

// `actions(step)` devolve os botões de uma etapa. Sem o critério na especificação atual, devolve ''.
export function criterionView(job, id, { live = {}, actions = () => '' } = {}) {
  const coverage = coverageOf(job, live)
  const rows = coverage ? outcomeProjection(job, live, coverage) : []
  const at = rows.findIndex(item => item.id === id), row = rows[at]
  if (!row) return ''
  const requirement = job.contract.requirements.find(item => item.criteria.some(criterion => criterion.id === id))
  // A chave fixa mantém o botão, e o foco, quando a seta leva a outro critério.
  const step = (key, label, target, path) => `<button type="button" class="icon" data-key="cr-${key}" data-act="outcome" data-value="${esc(target?.id ?? '')}" aria-label="${esc(label)}" title="${esc(label)}"${target ? '' : ' disabled'}>${arrow(path)}</button>`
  return `<section class="cr" data-key="criterion" data-state="${esc(row.state)}">
    <nav class="cr-nav" aria-label="${esc(t('Critérios'))}"><button type="button" class="link" data-act="criteria">${arrow('m15 6-6 6 6 6')}${esc(t('Critérios'))}</button>
      <small data-key="cr-position">${esc(t('{position} de {total}', { position: at + 1, total: rows.length }))}</small>
      ${step('prev', t('Critério anterior'), rows[at - 1], 'm15 6-6 6 6 6')}${step('next', t('Próximo critério'), rows[at + 1], 'm9 6 6 6-6 6')}</nav>
    <header class="cr-head" data-key="cr-head-${esc(row.id)}">
      ${requirement && requirement.title !== requirement.id ? `<small class="cr-req"><code>${esc(requirement.id)}</code>${rich(requirement.title)}</small>` : ''}
      <h2>${shield(row.state)}<code>${esc(row.id)}</code><span class="cr-state">${esc(stateNote(row, coverage.building))}</span></h2>
      ${statement(row.title)}</header>
    ${toolbar(row, actions)}
    ${block('proof', t('Prova'), proofBlock(row))}
    ${block('steps', t('Quem trabalhou neste critério'), row.steps.length ? row.steps.map(item => stepCard(item, row, live)).join('')
      : `<p class="hint">${esc(t('Ninguém registrou trabalho neste critério ainda.'))}</p>`)}
    ${block('files', t('Arquivos'), row.files.length ? `<ul class="cr-files">${row.files.map(path => `<li><code>${esc(path)}</code></li>`).join('')}</ul>` : '', row.files.length || '')}
    ${block('commits', t('Commits'), row.commits.length ? `<ul class="cr-commits">${commitsBlock(row)}</ul>` : '', row.commits.length || '')}
    ${block('history', t('Histórico de evidências'), row.history.length ? `<ol class="cr-history">${historyBlock(row)}</ol>` : '', row.history.length || '')}
    ${checkHistoryView(job, { criterion: row.id })}
  </section>`
}
