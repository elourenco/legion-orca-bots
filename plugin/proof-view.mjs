import { actionable, batchResults, answersView } from './review-actions-view.mjs'
// Escudos dos critérios combinados e o bloco do PR até o merge.
// Um escudo por critério: enche até a metade com o código pronto e se completa quando ele é comprovado.
import { esc } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'
import { openThreads } from './follow.mjs'
import { checkExecutionCurrent } from './evidence-ledger.mjs'

const outline = 'M12 1.8 20.4 5v7.2q0 6.4-8.4 10.4-8.4-4-8.4-10.4V5Z'
// Só o desenho, sem texto: ele também entra no documento, onde os comentários contam caracteres.
export const shield = (state, i = 0) => `<svg class="sp-shield" data-state="${esc(state)}" style="--i:${i}" viewBox="0 0 24 24" aria-hidden="true"><path class="sp-back" d="${outline}"/><g clip-path="url(#sp-cut)"><rect class="sp-fill" width="24" height="24"/></g><path class="sp-check" pathLength="1" d="m7.6 12 3.2 3.2 5.6-6.2"/><path class="sp-mark" data-mark="ask" d="M9.6 9.3q0-2.3 2.4-2.3t2.4 2.1q0 1.6-2.4 2.7v1.3m0 2.6v.2"/><path class="sp-mark" data-mark="alert" d="M12 7.2v5.4m0 2.9v.2"/></svg>`

const notes = { wait: mark('Ainda não começou'), work: mark('Provando agora'), half: mark('Código pronto, falta provar'), ok: mark('Comprovado'),
  bad: mark('Não passou'), waived: mark('Dispensado por você'), old: mark('O código mudou, vai provar de novo'), loose: mark('Sem prova própria') }
export const proofNote = (row, building = false) => [t(row.state === 'work' && building ? mark('Escrevendo o código') : notes[row.state]), row.evidence].filter(Boolean).join(' · ')

const maxShields = 8
export const shieldRow = states => {
  const shown = states.length > maxShields ? states.slice(0, maxShields - 1) : states
  return shown.map(shield).join('') + (shown.length < states.length ? `<b>+${states.length - shown.length}</b>` : '')
}

const chevron = '<svg data-chevron viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
// Cada critério abre as próprias provas (`drawer`); a dúvida leva à especificação, onde é respondida.
export function pactView(coverage, { open = false, asking = false, expanded = new Set(), drawer = () => '' } = {}) {
  if (!coverage) return ''
  const { items, proven, total, building } = coverage
  const questions = asking ? coverage.questions : []
  const label = questions.length ? t('{criteria} e {questions}', { criteria: tn(total, '{n} critério', '{n} critérios'), questions: tn(questions.length, '{n} dúvida', '{n} dúvidas') })
    : proven === total ? tn(total, '{n} critério comprovado', '{n} critérios comprovados')
    : items.every(row => row.state === 'wait') ? tn(total, '{n} critério combinado', '{n} critérios combinados')
    : t('{done} de {total} comprovados', { done: proven, total })
  const line = (row, state, note) => `${shield(state)}<code>${esc(row.id)}</code><small>${esc(note)}</small><span>${esc(row.text)}</span>`
  return `<section class="sp-pact" data-key="pact" data-open="${open}"><button type="button" class="sp-top" data-act="pact" aria-expanded="${open}" aria-controls="sp-rows">
      <span class="sp-shields">${shieldRow([...items.map(row => row.state), ...questions.map(() => 'ask')])}</span><b>${esc(label)}</b>${chevron}</button>
    <div class="sp-rows" id="sp-rows"><div${open ? '' : ' inert'}>${questions.map(row => `<button type="button" class="sp-row" data-act="documents" data-value="${esc(row.id)}" data-key="row-${esc(row.id)}" data-state="ask">${line(row, 'ask', t('Esperando sua resposta'))}</button>`).join('')}
      ${items.map((row, i) => {
        const shown = expanded.has(row.id), id = 'sp-proof-' + i
        return `<div class="sp-item" data-key="row-${esc(row.id)}" data-state="${esc(row.state)}" style="--i:${Math.min(i, 8)}">
        <button type="button" class="sp-row" data-act="outcome" data-value="${esc(row.id)}" aria-expanded="${shown}" aria-controls="${id}">${line(row, row.state, proofNote(row, building))}${chevron}</button>
        <div class="sp-proof" id="${id}" data-key="proof-${esc(row.id)}"${shown ? '' : ' hidden'}>${shown ? `<div>${drawer(row)}
          <button type="button" class="link" data-act="documents" data-value="${esc(row.id)}">${esc(t('Especificação'))} →</button></div>` : ''}</div></div>`
      }).join('')}</div></div></section>`
}

const good = text => `<span class="tl-tag ds-tag-ok">${esc(text)}</span>`
const press = (label, act, value = '', kind = 'lg-accent') => `<button type="button" class="${kind}" data-act="${act}"${value ? ` data-value="${esc(value)}"` : ''}>${esc(label)}</button>`

// Três linhas por PR: o que pediram, as verificações e o merge. A que espera a pessoa vem em âmbar.
// Testes do projeto rodados pelo Legion: o resultado é o código de saída, não o relato de alguém.
export function checksView(job) {
  const step = job.nodes.find(row => row.auto)
  const running = step?.state === 'running', rows = Object.entries(job.checks?.repos ?? {})
  const history = checkHistoryView(job)
  if (job.checksWaived) return `<p class="sp-tests" data-key="tests" data-state="old">${esc(t('Testes dispensados por você'))}<small>${esc(job.checksWaived.note)}</small></p>` + history
  if (running) return `<p class="sp-tests" data-key="tests" data-state="work"><i aria-hidden="true"></i>${esc(t('Rodando os testes do projeto'))}</p>` + history
  if (!rows.length) return history
  const results = rows.flatMap(([repo, row]) => row.results.map(result => ({ repo, ...result })))
  const failed = results.filter(row => !row.passed), altered = rows.filter(([, row]) => row.altered.length), touched = rows.flatMap(([, row]) => row.touched)
  // Com o código reaberto, o último resultado já não vale para o que está sendo escrito.
  const stale = step && !['done', 'blocked'].includes(step.state) || job.checks?.attemptId && !checkExecutionCurrent(job, job.checks)
  const incomplete = !results.length || rows.some(([, row]) => row.complete === false || row.expected && row.results.length !== row.expected.length)
  const state = stale ? 'stale' : failed.length || altered.length || incomplete ? 'bad' : 'ok'
  return `<details class="sp-tests" data-key="tests" data-state="${state}"><summary><i aria-hidden="true"></i><span>${esc(stale ? t('Testes do projeto: vão rodar de novo') : failed.length ? tn(failed.length, '{n} teste do projeto falhou', '{n} testes do projeto falharam')
      : incomplete ? t('Comandos não executados') : altered.length ? t('Os testes alteraram arquivos da entrega') : tn(results.length, '{n} teste do projeto passou', '{n} testes do projeto passaram'))}</span></summary>
    ${touched.length ? `<p class="hint">${esc(t('A entrega mudou a definição dos testes: {files}', { files: touched.join(', ') }))}</p>` : ''}
    ${results.map(row => `<div data-state="${row.passed ? 'ok' : 'bad'}"><code>${esc(rows.length > 1 ? row.repo + ' · ' + row.command : row.command)}</code><small>${esc(row.passed ? t('Passou') : row.stopped === 'timeout' ? t('Passou do tempo') : t('Saiu com código {code}', { code: row.code }))} · ${Math.max(1, Math.round(row.ms / 1000))} s</small>${row.passed || !row.tail ? '' : `<pre tabindex="0">${esc(row.tail)}</pre>`}</div>`).join('')}</details>` + history
}

const validationReasons = { 'team-policy': mark('Política da equipe'), 'impact-uncertain': mark('Impacto não confirmado'),
  'unproven-unaffected-target': mark('Sem prova vigente dos alvos preservados'), 'verified-changes-and-dependencies': mark('Alterações e dependências verificadas') }
const checkOutcomes = { passed: mark('Passou'), rejected: mark('Não passou'), failed: mark('Falhou'), cancelled: mark('Cancelada'), superseded: mark('Revisão anterior') }

// Raw execution history is never folded into the current green/red summary.
export function checkHistoryView(job, { criterion } = {}) {
  const executions = (job.checkHistory ?? []).filter(row => !criterion || Object.values(row.repos).some(repo =>
    repo.results.some(result => result.criteria?.includes(criterion))))
  if (!executions.length) return ''
  return `<details class="sp-tests" data-key="test-history"><summary>${esc(t('Histórico dos testes'))} · ${executions.length}</summary>${[...executions].reverse().map(row => {
    const current = checkExecutionCurrent(job, row)
    return `<details data-key="test-attempt-${esc(row.attemptId)}-${esc(row.observation || 'result')}" data-current="${current}"><summary><code>${esc(row.attemptId)}</code> · ${esc(current ? t('Revisão atual') : t('Resultado histórico'))} · ${esc(t(checkOutcomes[row.outcome] || mark('Indisponível')))} · ${Math.max(1, Math.round(row.ms / 1000))} s</summary>
      <p><code>${esc(row.revision || '')}</code> · ${esc(row.profileId || '')}</p>
      ${row.validation ? `<p>${esc(t('Revalidação'))} · ${esc(row.validation.mode === 'impact' ? t('Partes afetadas e dependentes') : t('Suíte completa'))} · ${esc(t(validationReasons[row.validation.reason] || mark('Impacto não confirmado')))}</p>` : ''}
      ${Object.entries(row.configured ?? {}).map(([repo, commands]) => {
        const results = row.repos[repo]?.results ?? [], missing = commands.filter(command => !results.some(result => result.command === command))
        return `<section><b>${esc(repo)}</b>${results.map(result => `<div data-state="${result.passed && !result.stopped ? 'ok' : 'bad'}"><code>${esc(result.command)}</code><small>${esc(result.stopped ? result.stopped === 'timeout' ? t('Passou do tempo') : t('Cancelada') : (result.passed ? t('Passou') : t('Saiu com código {code}', { code: result.code })))} · ${Math.max(1, Math.round(result.ms / 1000))} s</small>${result.tail ? `<pre tabindex="0">${esc(result.tail)}</pre>` : ''}</div>`).join('')}
          ${missing.length ? `<p>${esc(t('Comandos não executados'))}: ${missing.map(command => `<code>${esc(command)}</code>`).join(', ')}</p>` : ''}</section>`
      }).join('')}</details>`
  }).join('')}</details>`
}

// Tudo o que vai para o Desenvolvedor aparece inteiro antes do envio. A pessoa tira o que não quer.
export function fixForm(job, follow, repoFilter, conflict = false) {
  const item = (name, value, head, text, locked = false) => `<label class="sp-pick"><input type="checkbox" name="${name}" value="${esc(value)}" ${locked ? 'disabled' : 'checked'}><span><small>${esc(head)}</small>${text ? `<span class="lg-pre">${esc(text)}</span>` : ''}</span></label>`
  const rows = follow.pulls.flatMap(({ repo, pull, number }) => conflict || (repoFilter && repo !== repoFilter) || pull?.state !== 'open' ? [] : [
    ...actionable(pull, job.follow, openThreads).map(row => item('thread', row.id, [row.author, row.path && row.path + (row.line ? ':' + row.line : ''), 'PR #' + number].filter(Boolean).join(' · '), row.text, row.withheld)),
    ...pull.checks.failed.filter((row, i, all) => all.findIndex(other => other.name === row.name) === i).map(row => item('check', JSON.stringify([repo, row.name]), t('Verificação que falhou') + ' · ' + row.name, row.detail))])
  return `<form class="lg-form sp-fix" id="lg-fix" data-repo="${esc(repoFilter || '')}" data-conflict="${conflict}" data-versions="${esc(JSON.stringify(Object.fromEntries(follow.pulls.filter(row => !repoFilter || row.repo === repoFilter).map(row => [row.repo,row.pull?.reading?.version]))))}"><h2>${esc(t('Enviar para correção'))}</h2>
    ${conflict ? `<p>${esc(repoFilter)} · ${esc(t('Resolver conflito'))}</p>` : ''}
    ${!rows.length ? '' : `<p class="hint">${esc(t('Este texto foi escrito no PR por outras pessoas. Leia antes de enviar e desmarque o que não faz sentido.'))}</p>
    <div class="sp-picks">${rows.join('')}</div>`}
    <label>${esc(rows.length ? t('Orientação sua (opcional)') : t('O que precisa mudar?'))}<textarea name="note" rows="${rows.length ? 2 : 5}" maxlength="2000" ${rows.length || conflict ? '' : 'required'}>${conflict ? esc(t('Resolver o conflito com a base e testar localmente.')) : ''}</textarea></label>
    <div class="lg-actions"><button type="button" class="lg-secondary" data-act="dismiss">${esc(t('Voltar'))}</button><button type="submit" class="lg-accent">${esc(t('Enviar'))}</button></div></form>`
}

export function followView(job, follow, open = '') {
  if (!follow) return ''
  const several = follow.pulls.length > 1
  const line = (key, title, text, side, tone = '') => `<div class="ds-line" data-key="${esc(key)}"${tone === 'you' ? ' data-state="attention"' : tone === 'live' ? ' data-live' : ''}><b>${esc(title)}</b><small>${esc(text)}</small><span class="sp-side">${side}</span></div>`
  const block = ({ repo, url, number, pull, stage }) => {
    const live = pull?.state === 'open', threads = live ? actionable(pull,job.follow,openThreads) : [], failed = live ? pull.checks.failed : [], checks = pull?.checks
    const fixing = threads.length ? 'comments' : stage === 'failed' ? 'failed' : ''
    const expanded = open === repo
    if (stage === 'create') return `<div class="sp-after" data-key="pull-${esc(repo)}" data-stage="create">${line(repo + '-create', several ? repo : t('Falta criar o PR'), t('A branch já está no remoto. O Legion reconhece o PR quando ele existir.'), url ? press(t('Criar PR'), 'follow-link', url) : '', 'you')}
      <form class="sp-attach" data-attach="${esc(repo)}" data-key="${esc(repo)}-attach"><input name="url" type="url" required maxlength="400" placeholder="https://" aria-label="${esc(t('Endereço do PR'))}"><button type="submit" class="lg-secondary">${esc(t('Já criei'))}</button></form></div>`
    // Sem adaptador para o provedor, o Legion sabe do merge pelo Git e não finge saber do resto.
    if (pull?.via === 'git') return `<div class="sp-after" data-key="pull-${esc(repo)}" data-stage="${stage}">${line(repo + '-page', several ? 'PR · ' + repo : number ? t('PR #{n}', { n: number }) : 'PR', stage === 'gone' ? t('Se ela já entrou na base, conclua a entrega.') : t('Comentários e verificações ficam na página do PR.'), press(t('Pedir ajustes'), 'follow-fix', repo, 'link'), stage === 'gone' ? 'you' : '')}
      ${line(repo + '-merge', t('Merge'), stage === 'merged' ? t('PR integrado') : t('O Legion avisa quando a branch entrar na base'), stage === 'merged' ? good(t('Tudo certo')) : press(t('Abrir PR'), 'follow-link', url), stage === 'review' ? 'live' : '')}</div>`
    if (pull?.reading && (!pull.reading.complete || !pull.reading.stable)) {
      return line(repo + '-partial',repo,t('Leitura incompleta. Atualize antes de continuar.'),press(t('Tentar de novo'),'follow-read'),'you')
    }
    const rows = !pull ? line(repo + '-read', t('PR #{n}', { n: number }), follow.error ? t('Não foi possível ler o PR. Confira a conexão e o acesso ao remoto.') : t('Lendo o PR'), follow.error ? press(t('Tentar de novo'), 'follow-read', '', 'lg-secondary') : '', follow.error ? 'you' : 'live')
      : [line(repo + '-comments', t('Comentários'), threads.length ? tn(threads.length, '{n} pedido de mudança', '{n} pedidos de mudança') : pull.sent ? t('Correção já enviada') : t('Nenhum pedido aberto'),
          threads.length ? press(t('Corrigir'), 'follow-fix', repo) : good(t('Tudo certo')), threads.length ? 'you' : ''),
        threads.length ? `<div class="sp-threads" data-key="${esc(repo)}-threads">${(expanded ? threads : threads.slice(0, 1)).map(item => `<blockquote data-key="${esc(item.id)}"><small>${esc([item.author, item.path && item.path + (item.line ? ':' + item.line : '')].filter(Boolean).join(' · '))}</small><p>${esc(item.text)}</p></blockquote>`).join('')}
          ${threads.length > 1 ? press(expanded ? t('Mostrar menos') : tn(threads.length - 1, 'Ver mais {n}', 'Ver mais {n}'), 'follow-open', repo, 'link') : ''}</div>` : '',
        line(repo + '-checks', t('Verificações'), failed.length ? failed.map(row => row.name).slice(0, 3).join(', ') : checks.pending ? t('{done} de {total} terminaram', { done: checks.passed, total: checks.total })
          : checks.total ? tn(checks.total, '{n} passou', '{n} passaram') : t('O projeto não tem verificações'),
          failed.length ? fixing === 'failed' ? press(t('Corrigir'), 'follow-fix', repo) : `<span class="tl-tag ds-tag-you">${esc(t('Falhou'))}</span>` : checks.pending || !checks.total ? '' : good(t('Tudo certo')),
          failed.length ? stage === 'checking' ? 'live' : 'you' : checks.pending ? 'live' : ''),
        line(repo + '-merge', several ? t('Merge') + ' · ' + repo : t('Merge'), { merged: t('PR integrado'), closed: t('Fechado sem merge'), conflict: t('O PR tem conflito com a base'), draft: t('Marque como pronto na página do PR'),
          ready: t('Liberado para você'), review: t('Falta uma aprovação no PR') }[stage] ?? t('Espera os itens acima'),
          stage === 'merged' ? good(t('Tudo certo')) : press(t('Abrir PR'), 'follow-link', url, ['ready', 'draft', 'conflict', 'closed'].includes(stage) ? 'lg-accent' : 'link'), ['draft', 'conflict', 'closed'].includes(stage) ? 'you' : '')].join('')
    const conflict = live && pull.conflict && pull.reading?.stable
      ? line(repo + '-conflict', repo, pull.head.slice(0,8) + ' → ' + pull.base.slice(0,8), press(t('Resolver conflito'),'follow-conflict',repo),'you') : ''
    return `<div class="sp-after" data-key="pull-${esc(repo)}" data-stage="${stage}">${conflict}${rows}</div>`
  }
  const policy = job.deliveryContract?.policies?.completionPolicy
  const milestones = ['deploy','acceptance'].includes(policy) ? follow.pulls.filter(({pull,evidence}) =>
    pull?.state === 'merged' && pull.reading?.complete && pull.mergeCommit && evidence?.gaps.includes('milestone:' + policy)).map(({repo,pull}) =>
    `<form data-milestone="${esc(repo)}" data-sha="${esc(pull.mergeCommit)}" class="lg-form">
    <label>${esc(policy === 'deploy' ? 'Deploy' : t('Homologação'))} · ${esc(repo)} · ${esc(pull.mergeCommit.slice(0,10))}
      <input name="evidence" maxlength="500" placeholder="${esc(t('Evidência do marco'))}" required></label>
    <button type="submit" class="lg-secondary">${esc(t('Confirmar marco'))}</button></form>`).join('') : ''
  const responses = answersView(job, { standalone:true })
  const form = responses ? `<form id="lg-answers">${responses}</form>` : ''
  const resume = job.answerBatch?.points.some(p => !p.state || p.state === 'uncertain')
    ? press(t('Conferir respostas pendentes'),'follow-answers',job.answerBatch.id,'link') : ''
  return follow.pulls.map(block).join('') + milestones + form + batchResults(job) + resume + `<p class="sp-quit" data-key="quit">${press(t('Concluir sem esperar o merge'), 'follow-finish', '', 'link')}</p>`
}
