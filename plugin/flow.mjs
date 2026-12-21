import { esc, initials, icon, duration, statusOf, stamp, errorMessage } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'

const label = status => `<span class="status ${statusOf(status)[1]}"><i></i>${statusOf(status)[0]}</span>`
const showBot = b => `<button class="botRow" data-bot="${esc(b.id)}">
  <span class="avatar">${esc(initials(b.name))}</span><span>${esc(b.label || b.name)}</span>
  <small>${esc(b.agent)}</small>${icon('next')}</button>`

export function intro(bots) {
  const leads = bots.filter(bot => bot.role === 'orchestrator')
  const others = bots.filter(bot => bot.role !== 'orchestrator')
  const title = `<h1>${esc(t('Bots locais · {n}', { n: bots.length }))}</h1>`
  const setup = `<button id="setupLink" class="link">${esc(t('Configurar equipe'))} ${icon('arrow')}</button>`
  const note = `<p class="hint inventoryHint">${esc(t('Todos os bots locais, independentemente do grupo. Se a barra do Orca mostrar outra contagem, confira os filtros em Bots.'))}</p>`
  const heading = `<div class="heading">${title}${setup}</div>`
  if (!bots.length) {
    return `${heading}<p class="hint">${esc(t('Nenhum bot local encontrado. Crie seu primeiro bot no Orca e configure a equipe.'))}</p>${note}`
  }
  return `${leads.length ? `${heading}<h2>${esc(t('Coordenadores'))}</h2>${leads.map(showBot).join('')}` : setup}
    ${others.length ? `<details class="others"${leads.length ? '' : ' open'}>
      <summary>${leads.length ? esc(t('Outros bots · {n}', { n: others.length })) : title}</summary>
      ${others.map(showBot).join('')}</details>` : ''}${note}`
}

// Only measured intervals in the displayed window. Never count time after closure.
export function elapsed(changes, end) {
  const spans = []
  for (const { at, status } of changes) {
    if (!Number.isFinite(at) || at > end) return []
    if (end > at && status !== 'done' && status !== 'canceled') {
      const span = spans.at(-1)
      if (span?.status === status) span.ms += end - at
      else spans.push({ status, ms: end - at })
    }
    end = at
  }
  return spans.reverse()
}

function distribution(changes, readAt) {
  const spans = elapsed(changes, readAt)
  const totals = new Map()
  for (const { status, ms } of spans) totals.set(status, ms + (totals.get(status) ?? 0))
  if (totals.size < 2) return ''
  const legend = [...totals].map(([status, ms]) => `<span class="${statusOf(status)[1]}">
    <i></i><span>${statusOf(status)[0]}</span><b>${esc(duration(ms))}</b></span>`).join('')
  return `<div class="durations">
    <div class="track" aria-hidden="true">${spans.map(({ status, ms }) =>
      `<span class="${statusOf(status)[1]}" style="flex:${ms}" title="${statusOf(status)[0]} · ${esc(duration(ms))}"></span>`).join('')}</div>
    <div class="legend">${legend}</div>
    </div>`
}

function timeline({ changes, since }, expanded, readAt) {
  const points = changes.map(({ at, status, by }) =>
    `<li><time>${stamp(at)}</time>${label(status)}<small>${by === 'owner' ? esc(t('Você')) : by === 'bot' ? esc(t('Bot')) : ''}</small></li>`)
  return `<details id="timeline" ${expanded ? 'open' : ''}>
    <summary><span>${icon('pulse')}${esc(t('Atividade'))}</span><small>${tn(points.length, '{n} registro', '{n} registros')}</small></summary>
    ${since ? distribution(changes, readAt) : ''}
    <ol>${points.join('')}</ol>
    <p class="hint">${esc(t('Até 20 registros recentes. Os tempos somam apenas os intervalos exibidos.'))}</p>
    </details>`
}

const pairs = entries => `<dl>${entries.map(([label, value]) =>
  `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`

export function milestones(history, selected) {
  if (!history) return ''
  if (history.error) return `<p class="warning">${esc(t('Marcos indisponíveis.'))} ${errorMessage(new Error(history.error))}</p>`
  const { marcos, total, posteriores } = history
  const item = marcos.find(m => m.id === selected) ?? marcos[0]
  const { estado, frentes, pareceres } = item
  const old = item.id !== marcos[0].id || posteriores
  const review = ['QA', 'Review', 'Design', 'CI'].filter(key => pareceres[key]).map(key => [key, pareceres[key]])
  const next = [mark('Ação'), mark('Dependência'), mark('Decisão'), mark('Próximo')].filter(key => estado[key])
  return `<section class="milestones" aria-label="${esc(t('Marcos do Lead'))}">
    <div class="heading"><h2>${esc(t('Marcos'))}</h2>
      <select aria-label="${esc(t('Selecionar marco'))}" id="milestone">
        ${marcos.map((m, i) => `<option value="${esc(m.id)}" ${m === item ? 'selected' : ''}>${i === 0 ? esc(t('Último')) : '#' + (total - i)} · ${stamp(m.at)}</option>`).join('')}
      </select>
    </div>
    ${old ? `<p class="warning">${esc(t('Registro histórico. Há atividade mais recente no item.'))}</p>` : ''}
    <h3>${esc(item.titulo)}</h3>
    ${next.map(key => `<div class="note"><strong>${esc(t(key))}</strong> ${esc(estado[key])}</div>`).join('')}
    ${frentes.length ? `<h4>${esc(t('Frentes'))}</h4>${pairs(frentes)}` : ''}
    ${estado['Revisão'] ? `<h4>${esc(t('Pareceres por revisão'))}</h4>
      <div class="revision">${icon('branch')}<code>${esc(estado['Revisão'])}</code></div>
      ${review.length ? pairs(review) : `<p class="hint">${esc(t('Sem parecer nesta revisão.'))}</p>`}` : ''}
    ${total > marcos.length ? `<small>${esc(t('Últimos {count} de {total} marcos', { count: marcos.length, total }))}</small>` : ''}
  </section>`
}

export function selectedItem(item, detail, options) {
  const { closed, readAt, expanded, selected } = options
  const { number, status, assignee, question, groupChat, canOpen, title, updatedAt } = item
  const since = detail?.since
  const when = !closed && since && since <= readAt ? t('há {time}', { time: duration(readAt - since) }) : stamp(updatedAt)
  return `<article>
    <div class="itemTop">${label(status)}<span class="number">#${number}</span>
      ${!groupChat && canOpen ? `<button id="chat" class="link">${esc(t('Conversa'))} ${icon('chat')}</button>` : ''}</div>
    <h1>${esc(title || t('Item {number}', { number }))}</h1>
    <div class="byline">${assignee ? `<span>${icon('user')}${esc(assignee)}</span>` : ''}
      <span title="${esc(since && !closed ? t('Neste estado desde {time}', { time: stamp(since) }) : t('Última alteração'))}">${icon('clock')}${esc(when)}</span>
    </div>
    ${groupChat ? `<p class="hint">${esc(t('No Orca, abra Bots → sala coletiva da equipe e confira Membros e Respostas.'))}</p>` : ''}
    ${question ? `<div class="question">${icon('alert')}<div>${esc(question)}</div></div>` : ''}
    ${detail ? `<div id="history">${milestones(detail.history, selected)}</div>
      ${timeline(detail, expanded ?? !detail.history?.marcos, readAt)}` :
      `<p class="hint" role="status">${esc(t('Consultando o histórico…'))}</p>`}
  </article>`
}

export function renderBoard(state) {
  const { items, current, closed, next, detail } = state
  if (!items.length) return `<div class="empty">${icon('check')}
    <h3>${esc(closed ? t('Nenhum item encerrado') : t('Nenhum item em aberto'))}</h3>
    ${!closed ? `<button id="seeClosed" class="link">${esc(t('Ver encerrados →'))}</button>` : ''}</div>`
  const others = items.filter(item => item.uid !== current.uid)
  return `<div class="layout">
    ${selectedItem(current, detail, state)}
    ${others.length || next ? `<aside>
      <h2>${esc(closed ? t('Outros encerrados') : t('Outros em aberto'))}</h2>
      ${others.map(row => `<button class="row" data-item="${esc(row.uid)}">
        <span class="line"><span class="number">#${row.number}</span>${label(row.status)}<time>${stamp(row.updatedAt)}</time></span>
        <b>${esc(row.title)}</b></button>`).join('')}
      ${next ? `<button class="link" id="more">${esc(t('Mostrar mais'))}</button>` : ''}
    </aside>` : ''}
  </div>`
}
