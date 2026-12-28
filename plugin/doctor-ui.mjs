// Tela do diagnóstico da equipe: achados com severidade, evidência e impacto, e a prévia de cada correção.
// Só monta HTML. Quem roda o diagnóstico e aplica o patch é o editor da equipe.
import { esc } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'

const severities = { error: mark('Erro'), warning: mark('Atenção'), info: mark('Informativo') }
const areas = {
  routes: mark('Rotas'), permissions: mark('Permissões'), models: mark('Modelos'), integrations: mark('Integrações'),
  git: 'Git', orca: 'Orca', storage: mark('Armazenamento'), tokens: mark('Consumo'), security: mark('Segurança'),
  environment: mark('Ambiente'), enforcement: mark('O que é aplicado'),
}
const sources = {
  team: mark('equipe'), repositories: mark('projetos'), integrations: mark('integrações'), storage: mark('armazenamento'),
  environment: mark('ambiente'), tokens: mark('consumo'),
}
// Achados chegam como [texto, valores] para serem traduzidos aqui. Texto solto é dado do projeto e sai como veio.
export const say = value => typeof value === 'string' ? value : t(value[0], value[1])

function fixView(finding, fix, pending) {
  const open = pending?.finding === finding.id && pending.fix === fix.id
  const button = `<button type="button" data-de-action="doctor-fix" data-finding="${esc(finding.id)}" data-fix="${esc(fix.id)}"${open ? ' disabled' : ''}>${esc(say(fix.label))}</button>`
  if (!open) return button
  return button + `<div class="de-doctor-preview" role="group" aria-label="${esc(t('Prévia da correção'))}">
    <table><thead><tr><th>${esc(t('O que muda'))}</th><th>${esc(t('De'))}</th><th>${esc(t('Para'))}</th></tr></thead><tbody>${
      fix.changes.map(change => `<tr><td>${esc(say(change.what))}</td><td>${esc(say(change.from))}</td><td>${esc(say(change.to))}</td></tr>`).join('')
    }</tbody></table>
    <p class="de-hint">${esc(fix.repair ? t('O Legion guarda uma cópia do banco antes de apagar.') : t('A correção cria uma nova revisão da equipe. Dá para desfazer em seguida.'))}</p>
    <div class="de-actions"><button type="button" class="de-primary" data-de-action="doctor-apply">${esc(t('Aplicar'))}</button>
    <button type="button" data-de-action="doctor-cancel">${esc(t('Cancelar'))}</button></div></div>`
}

export function doctorView(report, { pending = null, undo = null } = {}) {
  if (!report) return ''
  const { error, warning, info } = report.summary
  const head = report.findings.length
    ? [tn(error, '{n} erro', '{n} erros'), tn(warning, '{n} ponto de atenção', '{n} pontos de atenção'), tn(info, '{n} informativo', '{n} informativos')].join(' · ')
    : t('Nenhum achado.')
  const skipped = report.skipped.length
    ? `<p class="de-inline-warning">${esc(t('Não conferido: {areas}. Isso não é aprovação: rode de novo quando o Orca responder.', { areas: report.skipped.map(name => t(sources[name] ?? name)).join(', ') }))}</p>` : ''
  return `<p class="de-doctor-summary"><b>${esc(head)}</b></p>${skipped}
    ${undo ? `<p class="de-hint">${esc(t('Correção aplicada na revisão {revision}.', { revision: undo.applied }))} <button type="button" class="link" data-de-action="doctor-undo">${esc(t('Desfazer'))}</button></p>` : ''}
    <ul class="de-doctor">${report.findings.map(row => `<li class="de-doctor-${esc(row.severity)}">
      <div><span class="de-doctor-badge">${esc(t(severities[row.severity]))}</span> <small>${esc(t(areas[row.area] ?? row.area))}</small>
        ${row.accepted ? `<small>· ${esc(t('aceito pela equipe'))}</small>` : ''}</div>
      <b>${esc(say(row.title))}</b>
      ${row.evidence.length ? `<ul>${row.evidence.map(item => `<li>${esc(say(item))}</li>`).join('')}</ul>` : ''}
      ${row.impact ? `<p>${esc(say(row.impact))}</p>` : ''}
      ${row.fixes.length ? `<div class="de-actions">${row.fixes.map(fix => fixView(row, fix, pending)).join('')}</div>` : ''}
    </li>`).join('')}</ul>`
}
