import { esc, initials, icon, duration, statusOf, stamp, errorMessage } from './ui.mjs'

const label = status => `<span class="status ${statusOf(status)[1]}"><i></i>${statusOf(status)[0]}</span>`
const showBot = b => `<button class="botRow" data-bot="${esc(b.id)}">
  <span class="avatar">${esc(initials(b.name))}</span><span>${esc(b.label || b.name)}</span>
  <small>${esc(b.agent)}</small>${icon('next')}</button>`

export function intro(bots) {
  const leads = bots.filter(bot => bot.role === 'orchestrator')
  const others = bots.filter(bot => bot.role !== 'orchestrator')
  const title = `<h1>Bots locais · ${bots.length}</h1>`
  const setup = `<button id="setupLink" class="link">Configurar equipe ${icon('arrow')}</button>`
  const note = `<p class="hint inventoryHint">Todos os bots locais, independentemente do grupo. Se a barra do Orca mostrar outra contagem, confira os filtros em Bots.</p>`
  const heading = `<div class="heading">${title}${setup}</div>`
  if (!bots.length) {
    return `${heading}<p class="hint">Nenhum bot local encontrado. Crie seu primeiro bot no Orca e configure a equipe.</p>${note}`
  }
  return `${leads.length ? `${heading}<h2>Coordenadores</h2>${leads.map(showBot).join('')}` : setup}
    ${others.length ? `<details class="others"${leads.length ? '' : ' open'}>
      <summary>${leads.length ? `Outros bots · ${others.length}` : title}</summary>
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
    `<li><time>${stamp(at)}</time>${label(status)}<small>${by === 'owner' ? 'Você' : by === 'bot' ? 'Bot' : ''}</small></li>`)
  return `<details id="timeline" ${expanded ? 'open' : ''}>
    <summary><span>${icon('pulse')}Atividade</span><small>${points.length} ${points.length === 1 ? 'registro' : 'registros'}</small></summary>
    ${since ? distribution(changes, readAt) : ''}
    <ol>${points.join('')}</ol>
    <p class="hint">Até 20 registros recentes. Os tempos somam apenas os intervalos exibidos.</p>
    </details>`
}

const pairs = entries => `<dl>${entries.map(([label, value]) =>
  `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`

export function milestones(history, selected) {
  if (!history) return ''
  if (history.error) return `<p class="warning">Marcos indisponíveis. ${errorMessage(new Error(history.error))}</p>`
  const { marcos, total, posteriores } = history
  const item = marcos.find(m => m.id === selected) ?? marcos[0]
  const { estado, frentes, pareceres } = item
  const old = item.id !== marcos[0].id || posteriores
  const review = ['QA', 'Review', 'Design', 'CI'].filter(key => pareceres[key]).map(key => [key, pareceres[key]])
  const next = ['Ação', 'Dependência', 'Decisão', 'Próximo'].filter(key => estado[key])
  return `<section class="milestones" aria-label="Marcos do Lead">
    <div class="heading"><h2>Marcos</h2>
      <select aria-label="Selecionar marco" id="milestone">
        ${marcos.map((m, i) => `<option value="${esc(m.id)}" ${m === item ? 'selected' : ''}>${i === 0 ? 'Último' : '#' + (total - i)} · ${stamp(m.at)}</option>`).join('')}
      </select>
    </div>
    ${old ? '<p class="warning">Registro histórico. Há atividade mais recente no item.</p>' : ''}
    <h3>${esc(item.titulo)}</h3>
    ${next.map(key => `<div class="note"><strong>${key}</strong> ${esc(estado[key])}</div>`).join('')}
    ${frentes.length ? `<h4>Frentes</h4>${pairs(frentes)}` : ''}
    ${estado['Revisão'] ? `<h4>Pareceres por revisão</h4>
      <div class="revision">${icon('branch')}<code>${esc(estado['Revisão'])}</code></div>
      ${review.length ? pairs(review) : '<p class="hint">Sem parecer nesta revisão.</p>'}` : ''}
    ${total > marcos.length ? `<small>Últimos ${marcos.length} de ${total} marcos</small>` : ''}
  </section>`
}

export function selectedItem(item, detail, options) {
  const { closed, readAt, expanded, selected } = options
  const { number, status, assignee, question, groupChat, canOpen, title, updatedAt } = item
  const since = detail?.since
  const when = !closed && since && since <= readAt ? 'há ' + duration(readAt - since) : stamp(updatedAt)
  return `<article>
    <div class="itemTop">${label(status)}<span class="number">#${number}</span>
      ${!groupChat && canOpen ? `<button id="chat" class="link">Conversa ${icon('chat')}</button>` : ''}</div>
    <h1>${esc(title || 'Item ' + number)}</h1>
    <div class="byline">${assignee ? `<span>${icon('user')}${esc(assignee)}</span>` : ''}
      <span title="${since && !closed ? 'Neste estado desde ' + stamp(since) : 'Última alteração'}">${icon('clock')}${esc(when)}</span>
    </div>
    ${groupChat ? '<p class="hint">No Orca, abra Bots → sala coletiva da equipe e confira Membros e Respostas.</p>' : ''}
    ${question ? `<div class="question">${icon('alert')}<div>${esc(question)}</div></div>` : ''}
    ${detail ? `<div id="history">${milestones(detail.history, selected)}</div>
      ${timeline(detail, expanded ?? !detail.history?.marcos, readAt)}` :
      '<p class="hint" role="status">Consultando o histórico…</p>'}
  </article>`
}

export function renderBoard(state) {
  const { items, current, closed, next, detail } = state
  if (!items.length) return `<div class="empty">${icon('check')}
    <h3>${closed ? 'Nenhum item encerrado' : 'Nenhum item em aberto'}</h3>
    ${!closed ? '<button id="seeClosed" class="link">Ver encerrados →</button>' : ''}</div>`
  const others = items.filter(item => item.uid !== current.uid)
  return `<div class="layout">
    ${selectedItem(current, detail, state)}
    ${others.length || next ? `<aside>
      <h2>${closed ? 'Outros encerrados' : 'Outros em aberto'}</h2>
      ${others.map(row => `<button class="row" data-item="${esc(row.uid)}">
        <span class="line"><span class="number">#${row.number}</span>${label(row.status)}<time>${stamp(row.updatedAt)}</time></span>
        <b>${esc(row.title)}</b></button>`).join('')}
      ${next ? '<button class="link" id="more">Mostrar mais</button>' : ''}
    </aside>` : ''}
  </div>`
}
