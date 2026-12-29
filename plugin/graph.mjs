// Aba Graph: os projetos que entram no índice do código da equipe, a fila e o que está sincronizando.
// O desenho do topo e a lista mostram o mesmo estado. Só há movimento onde algo de fato passa.
import { createProjectSelection } from './project-picker.mjs'
import { duration, errorMessage, esc, icon, initials, patchView, request as send } from './ui.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'

const paths = {
  phone: 'M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5ZM11 18.5h2',
  server: 'M4 4h16v6.5H4zM4 13.5h16V20H4zM7.5 7.2v.1m0 9.4v.1M11 7.2h5m-5 9.5h5',
  layout: 'M4 4h16v16H4zM4 9.5h16M10 9.5V20',
  box: 'M3.5 7 12 2.5 20.5 7v10L12 21.5 3.5 17ZM3.5 7l8.5 4.5L20.5 7M12 11.5v10',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
}
const draw = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
// O nome próprio de cada tecnologia. As etiquetas genéricas só aparecem quando nada mais específico foi achado.
const stacks = { 'react-native': 'React Native', expo: 'Expo', nextjs: 'Next.js', angular: 'Angular', vue: 'Vue', svelte: 'Svelte', react: 'React', swift: 'Swift', kotlin: 'Kotlin',
  dotnet: '.NET', go: 'Go', rust: 'Rust', python: 'Python', ruby: 'Ruby', php: 'PHP', java: 'Java', typescript: 'TypeScript', bun: 'Bun', node: 'Node.js', docker: 'Docker' }
export function stackTags(tags) {
  const has = new Set(tags)
  if (has.has('react-native')) { has.delete('react'); has.delete('java') }
  if (has.has('typescript') || has.has('bun')) has.delete('node')
  // Um backend com React costuma ter só modelos de e-mail nele: o React não o define.
  const order = Object.keys(stacks).filter(key => has.has(key))
  if (has.has('backend') && has.has('react') && !has.has('nextjs')) order.push(...order.splice(order.indexOf('react'), 1))
  return order.slice(0, 3).map(key => ({ key, label: stacks[key] }))
}
export function projectIcon(tags) {
  const has = tag => tags.includes(tag)
  return ['react-native', 'expo', 'ios', 'android', 'swift', 'kotlin'].some(has) ? 'phone' : has('nextjs') || (has('frontend') && !has('backend')) ? 'layout'
    : ['backend', 'dotnet', 'go', 'java', 'python', 'php', 'ruby', 'rust'].some(has) ? 'server' : 'box'
}

const reasons = {
  binding: mark('A pasta do projeto mudou ou não é mais o mesmo repositório. Confira o projeto no Orca.'),
  timeout: mark('Demorou mais do que o limite.'),
  partial: mark('O índice ficou incompleto.'),
  npm: mark('O npm não foi encontrado neste computador. Instale o Node.js e tente de novo.'),
  failed: mark('O CodeGraph parou sem explicar o motivo.'),
}
const reasonText = value => Object.hasOwn(reasons, value) ? t(reasons[value]) : t('Motivo: {reason}', { reason: value })
const number = value => value.toLocaleString(localeTag())
const megabytes = bytes => number(Math.max(1, Math.round(bytes / 1048576))) + ' MB'
const ago = at => Date.now() - at < 60000 ? t('Sincronizado agora') : t('Sincronizado há {time}', { time: duration(Date.now() - at) })

export function projectStatus(project, running) {
  if (project.state === 'running') return running?.step === 'reading' ? t('Lendo os arquivos…') : running?.step === 'syncing' ? t('Sincronizando…') : t('Indexando…')
  if (project.state === 'queued') return t('Na fila · {n}º', { n: Math.max(1, project.position) })
  if (project.state === 'ready') return tn(project.files, '{n} arquivo', '{n} arquivos', { n: number(project.files) })
  if (project.state === 'error') return reasonText(project.error ?? 'failed')
  return t('Fora do índice')
}

export function headline({ projects, running, program, index }) {
  const ready = projects.filter(row => row.state === 'ready' || (row.state === 'running' && row.files > 0)).length
  const waiting = projects.filter(row => row.state === 'queued').length
  const on = projects.filter(row => row.on).length
  if (!projects.length) return { title: t('Nenhum projeto na lista'), detail: t('Adicione um projeto do Orca para começar.') }
  if (!on) return { title: t('Escolha o que entra no Graph'), detail: t('Ligue um projeto e os agentes passam a consultar o mapa do código dele. Nada é indexado antes disso.') }
  const title = t('{ready} de {total} projetos no índice', { ready, total: projects.length })
  if (!program.installed) return { title, detail: tn(on, '{n} projeto espera a instalação do CodeGraph', '{n} projetos esperam a instalação do CodeGraph') }
  const current = running && projects.find(row => row.key === running.key)
  if (running) return { title, detail: [current ? t('Sincronizando {name}', { name: current.name }) : t('Conferindo o que mudou'),
    waiting && tn(waiting, '{n} na fila', '{n} na fila')].filter(Boolean).join(' · ') }
  if (waiting) return { title, detail: tn(waiting, '{n} na fila', '{n} na fila') }
  // A hora vale para o índice inteiro, então aparece uma vez aqui e não em cada linha.
  return { title, detail: index ? [ago(index.at), t('{files} arquivos · {size} em disco', { files: number(index.files), size: megabytes(index.bytes) })].join(' · ') : t('Um índice só para a equipe, com todos os projetos ligados.') }
}

// "atlas-app" e "atlas-bff" viram AP e BF: o começo que todos dividem não distingue ninguém.
export function shortNames(names) {
  const words = names.map(name => name.split(/[\s._-]+/).filter(Boolean))
  const shared = words.length > 1 && words.every(row => row.length > 1 && row[0].toLowerCase() === words[0][0].toLowerCase())
  const own = words.map((row, i) => (shared ? row.slice(1) : row).join(' ') || names[i])
  const short = own.map(name => (name.includes(' ') ? initials(name) : name.slice(0, 2)).toUpperCase())
  // Se duas ficarem iguais, como app e api, a última letra desempata.
  return short.map((value, i) => short.indexOf(value) === short.lastIndexOf(value) ? value : (own[i][0] + own[i].at(-1)).toUpperCase())
}

// O logo do Legion, com a estrela à parte: é ela que pulsa quando o brilho das ligações chega.
const logo = (x, y) => `<g transform="translate(${x - 28} ${y - 28.5}) scale(.875)"><path class="gr-guard" d="M6 31L17 36L19 44L27 50V62L9 49Z M58 31L47 36L45 44L37 50V62L55 49Z"/>
  <path class="gr-helm" d="M5 26Q6 13 17 7L32 24L47 7Q58 13 59 26L37 34V42L32 47L27 42V34Z"/><path class="gr-star" d="M32 1C34 6 36 8 42 10C36 12 34 14 32 19C30 14 28 12 22 10C28 8 30 6 32 1Z"/></g>`

const maxNodes = 16
const width = 420, middle = { x: 210, y: 116 }
export function graphArt(name, projects) {
  const shown = projects.slice(0, projects.length > maxNodes ? maxNodes - 1 : maxNodes)
  const total = shown.length + (projects.length > shown.length ? 1 : 0)
  const names = total <= 9
  const place = i => {
    const turn = -Math.PI / 2 + i * 2 * Math.PI / Math.max(total, 1)
    return [Math.round(middle.x + 156 * Math.cos(turn)), Math.round(middle.y + 90 * Math.sin(turn))]
  }
  const short = value => value.length > 16 ? value.slice(0, 15) + '…' : value
  const letters = shortNames(projects.map(project => project.name))
  const nodes = shown.map((project, i) => {
    const [x, y] = place(i)
    // O brilho sai da borda do projeto e termina na borda do centro. Só corre em quem está no índice.
    const far = Math.hypot(x - middle.x, y - middle.y), edge = distance => [middle.x + (x - middle.x) / far * distance, middle.y + (y - middle.y) / far * distance].map(value => value.toFixed(1))
    const [[fx, fy], [tx, ty]] = [edge(far - 17), edge(39)]
    return `<g class="gr-node" data-key="${esc(project.key)}" data-gr="open" data-project="${esc(project.key)}" data-state="${project.state}" style="--i:${i}"><title>${esc(project.name)}</title>
      <line x1="${middle.x}" y1="${middle.y}" x2="${x}" y2="${y}"/><line class="gr-pulse" pathLength="1" x1="${fx}" y1="${fy}" x2="${tx}" y2="${ty}"/><circle class="gr-halo" cx="${x}" cy="${y}" r="17"/><circle class="gr-dot" cx="${x}" cy="${y}" r="16"/>
      <text class="gr-short" x="${x}" y="${y + 4}">${esc(letters[i])}</text>${names ? `<text class="gr-label" x="${x}" y="${y + 30}">${esc(short(project.name))}</text>` : ''}</g>`
  }).join('')
  const [mx, my] = place(shown.length)
  const more = projects.length > shown.length ? `<g class="gr-node" data-key="more" data-state="off"><line x1="${middle.x}" y1="${middle.y}" x2="${mx}" y2="${my}"/><circle class="gr-dot" cx="${mx}" cy="${my}" r="16"/><text class="gr-short" x="${mx}" y="${my + 4}">+${projects.length - shown.length}</text></g>` : ''
  const live = projects.some(row => row.state === 'running')
  // A altura acompanha o nó mais baixo: com poucos projetos não sobra vazio embaixo.
  const height = Math.max(middle.y + 40, ...Array.from({ length: total }, (_, i) => place(i)[1] + (names ? 38 : 22)))
  return `<svg class="gr-art" viewBox="0 0 ${width} ${height}" aria-hidden="true" data-live="${live}">${nodes}${more}
    <g class="gr-hub" data-key="hub" data-on="${projects.some(row => row.on)}"><title>${esc(name)}</title><circle class="gr-ring" cx="${middle.x}" cy="${middle.y}" r="38"/>${logo(middle.x, middle.y)}</g></svg>`
}

const intervals = [5, 15, 30, 60, 240, 1440]
const intervalLabel = minutes => minutes < 60 ? t('{m} min', { m: minutes }) : minutes === 1440 ? t('1 dia') : tn(minutes / 60, '{n} hora', '{n} horas')

export function graphView(view, { name, teams = [], teamId = '', busy = '', notice = '', warning = false }) {
  const { projects, program, running } = view
  const { title, detail } = headline(view)
  const wanted = projects.some(row => row.on)
  const install = !program.installed && wanted
  const options = [...new Set([...intervals, view.interval])].sort((a, b) => a - b)
  const failed = projects.some(row => row.state === 'error') || view.error
  return `${teams.length > 1 ? `<label class="gr-team" data-key="team"><span>${esc(t('Equipe'))}</span><select id="grTeam">${teams.map(row =>
    `<option value="${esc(row.id)}"${row.id === teamId ? ' selected' : ''}>${esc(row.name)}</option>`).join('')}</select></label>` : ''}
    <header class="gr-hero" data-key="hero">${graphArt(name, projects)}<h1>${esc(title)}</h1><p class="gr-detail">${esc(detail)}</p></header>
    ${install ? `<section class="gr-install" data-key="install" data-state="${program.installing ? 'running' : program.error ? 'error' : 'idle'}">
      <h2>${program.installing ? esc(t('Instalando o CodeGraph…')) : esc(t('Falta instalar o CodeGraph'))}</h2>
      <p>${esc(t('É ele que monta o mapa do código. A versão {version} vem do npm e ocupa cerca de 300 MB na pasta do Legion. Não muda o resto do computador, e o CodeGraph não envia o seu código a lugar nenhum.', { version: program.version }))}</p>
      ${program.error && !program.installing ? `<p class="gr-reason" role="alert">${esc(reasonText(program.error))}</p><details><summary>${esc(t('Instalar pelo terminal'))}</summary><code>${esc(program.command)}</code></details>` : ''}
      <button type="button" class="primary" data-gr="install"${program.installing ? ' disabled' : ''}>${program.installing ? '<i class="gr-spin" aria-hidden="true"></i>' + esc(t('Instalando…')) : esc(program.error ? t('Tentar de novo') : t('Instalar e sincronizar'))}</button></section>` : ''}
    <div class="gr-tools" data-key="tools"><label for="grInterval">${esc(t('Sincronizar a cada'))}</label><select id="grInterval">${options.map(value =>
      `<option value="${value}"${value === view.interval ? ' selected' : ''}>${esc(intervalLabel(value))}</option>`).join('')}</select>
      <button type="button" class="link" data-gr="sync"${!wanted || !program.installed || running || busy === 'sync' ? ' disabled' : ''}>${draw('refresh')}${esc(failed ? t('Tentar de novo') : t('Sincronizar agora'))}</button></div>
    ${view.error ? `<p class="gr-reason" data-key="reason" role="alert">${esc(t('A última sincronização falhou. O índice anterior continua valendo.'))} ${esc(reasonText(view.error))}</p>` : ''}
    <ul class="gr-list" data-key="list">${projects.map((project, i) => `<li class="gr-row" data-key="${esc(project.key)}" data-state="${project.state}" style="--i:${Math.min(i, 12)}">
        <button type="button" class="gr-open" data-gr="open" data-project="${esc(project.key)}" aria-label="${esc(t('Ver o raio-x de {name}', { name: project.name }))}"></button>
        <span class="gr-tile">${draw(project.state === 'running' ? 'refresh' : projectIcon(project.tags ?? []))}</span>
        <div class="gr-text"><div class="gr-name"><b title="${esc(project.name)}">${esc(project.name)}</b><small class="gr-status">${esc(projectStatus(project, running))}</small></div>
          <div class="gr-meta">${project.member ? '' : `<span class="gr-only" title="${esc(t('Não faz parte da equipe. Os agentes só consultam.'))}">${esc(t('Só consulta'))}</span>`}${stackTags(project.tags ?? []).map(({ key, label }) => `<span class="gr-tag" data-tech="${key}">${esc(label)}</span>`).join('')}</div>
          <span class="gr-bar" aria-hidden="true"><i></i></span></div>
        <button type="button" class="gr-switch" role="switch" aria-checked="${project.on}" data-gr="toggle" data-project="${esc(project.key)}" aria-label="${esc(t('{name} no índice', { name: project.name }))}"><span></span></button>
        <button type="button" class="icon gr-remove" data-gr="remove" data-project="${esc(project.key)}" aria-label="${esc(t('Remover {name} da lista', { name: project.name }))}" title="${esc(t('Remover da lista'))}">${icon('trash')}</button></li>`).join('')}</ul>
    <button type="button" class="gr-add" data-key="add" data-gr="choices" aria-haspopup="dialog">${icon('plus')}${esc(t('Adicionar projeto'))}</button>
    <p class="gr-foot" data-key="foot">${esc(view.bot === 'connected' && wanted ? t('O bot e os especialistas já consultam este índice.') : view.bot === 'failed' && wanted ? t('O Orca ainda não cadastrou a consulta no bot. O Legion tenta de novo sozinho.')
      : t('Os seus projetos não são alterados. O índice fica na pasta do Legion.'))}</p>
    <p class="gr-notice${warning ? ' warn' : ''}" data-key="notice" role="status">${esc(notice)}</p>`
}

const kinds = { function: mark('função'), method: mark('método'), component: mark('componente'), class: mark('classe'), struct: mark('classe'), interface: mark('interface') }
/** O raio-x de um projeto. `detail` é null enquanto carrega; `facts` é null quando o projeto não está no índice. */
export function projectView(view, project, detail, { notice = '', warning = false, busy = '' } = {}) {
  const { facts, notes, branch } = detail ?? {}
  const ready = project.state === 'ready' || (project.state === 'running' && project.files > 0)
  const numbers = facts && [[facts.routes || facts.screens, facts.routes ? t('rotas') : t('telas')], [facts.functions, t('funções')], [facts.classes, t('classes')], [facts.interfaces, t('interfaces')]].filter(([n]) => n > 0)
  const most = facts?.used[0]?.n ?? 1
  return `<button type="button" class="link gr-back" data-key="back" data-gr="back">${icon('back')}Graph</button>
    <header class="gr-head" data-key="head" data-state="${project.state}"><span class="gr-tile">${draw(project.state === 'running' ? 'refresh' : projectIcon(project.tags ?? []))}</span>
      <div><h1 id="grProject" tabindex="-1">${esc(project.name)}</h1><div class="gr-meta">${project.member ? '' : `<span class="gr-only">${esc(t('Só consulta'))}</span>`}${stackTags(project.tags ?? []).map(({ key, label }) => `<span class="gr-tag" data-tech="${key}">${esc(label)}</span>`).join('')}</div></div>
      <button type="button" class="gr-switch" role="switch" aria-checked="${project.on}" data-gr="toggle" data-project="${esc(project.key)}" aria-label="${esc(t('{name} no índice', { name: project.name }))}"><span></span></button></header>
    <p class="gr-line" data-key="line" data-state="${project.state}"><span class="gr-status">${esc(project.state === 'ready' ? ago(project.at) + ' · ' + projectStatus(project, view.running) : projectStatus(project, view.running))}</span>${ready && branch ? `<code title="${esc(t('Branch indexada: a que estava aberta na pasta do projeto.'))}">${icon('branch')}${esc(branch)}</code>` : ''}</p>
    ${!detail ? `<p class="gr-empty" data-key="wait" role="status">${esc(t('Lendo o índice do projeto…'))}</p>` : !facts ? `<p class="gr-empty" data-key="none">${esc(!project.on ? t('Ligue o projeto para ver o raio-x do código dele.')
      : ready ? t('Não foi possível ler os números deste projeto. A consulta dos agentes não é afetada.') : t('O raio-x aparece quando o projeto entrar no índice.'))}</p>` : `
    <dl class="gr-numbers" data-key="numbers">${numbers.map(([n, label]) => `<div><dt>${esc(label)}</dt><dd>${number(n)}</dd></div>`).join('')}</dl>
    ${facts.methods.length ? `<section class="gr-block" data-key="methods"><h2>${esc(t('Rotas por método'))}</h2><div class="gr-split" aria-hidden="true">${facts.methods.map(({ method, n }) => `<i data-method="${method}" style="flex:${n}"></i>`).join('')}</div>
      <ul class="gr-legend">${facts.methods.map(({ method, n }) => `<li data-method="${method}">${method} <b>${number(n)}</b></li>`).join('')}</ul></section>` : ''}
    ${facts.used.length ? `<section class="gr-block" data-key="used"><h2>${esc(t('Mudar aqui afeta mais gente'))}</h2><ul class="gr-used">${facts.used.map(row => `<li><code>${esc(row.name)}</code><span>${esc(tn(row.n, '{n} arquivo usa', '{n} arquivos usam', { n: number(row.n) }))}</span>
      <small title="${esc(row.file + ':' + row.line)}">${esc(t(kinds[row.kind] ?? row.kind))} · ${esc(row.file)}:${row.line}</small><i aria-hidden="true"><b style="width:${Math.max(3, Math.round(row.n / most * 100))}%"></b></i></li>`).join('')}</ul></section>` : ''}`}
    ${detail ? `<section class="gr-block" data-key="notes"><h2><i class="gr-gold" aria-hidden="true"></i>${esc(t('Memória da equipe'))}</h2>${notes.rows.length ? `<ul class="gr-notes">${notes.rows.map(row => `<li><p>${esc(row.text)}</p><small>${esc(row.kind === 'learned' ? t('Aprendizado') : t('Memória'))} · ${esc(new Date(row.at).toLocaleDateString(localeTag()))}</small></li>`).join('')}</ul>${notes.total > notes.rows.length ? `<small>${esc(t('E mais {n}.', { n: notes.total - notes.rows.length }))}</small>` : ''}`
      : `<p class="gr-none">${esc(t('Nenhuma memória aprovada cita este projeto. Registre decisões em Configuração → Memória, com o nome dele no texto.'))}</p>`}</section>` : ''}
    <div class="gr-actions" data-key="actions"><button type="button" class="link" data-gr="sync"${!project.on || !view.program.installed || view.running || busy ? ' disabled' : ''}>${draw('refresh')}${esc(project.state === 'error' ? t('Tentar de novo') : t('Sincronizar agora'))}</button>
      <button type="button" class="link gr-danger" data-gr="remove" data-project="${esc(project.key)}">${icon('trash')}${esc(t('Remover da lista'))}</button></div>
    <p class="gr-notice${warning ? ' warn' : ''}" data-key="notice" role="status">${esc(notice)}</p>`
}

const plain = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** O modal de adicionar. Quem já está na lista não aparece; quem foi removido volta a aparecer. */
export function choicesView(choices, { busy = '', search = '', problem = '' } = {}) {
  const head = `<header><h2 id="gr-title" tabindex="-1">${esc(t('Adicionar projeto'))}</h2><p>${esc(t('Entram na fila e no índice da equipe. Os de fora dela ficam só para consulta.'))}</p>
    <button type="button" class="icon" data-gr="close" aria-label="${esc(t('Fechar'))}" title="${esc(t('Fechar'))}">${icon('cross')}</button></header>${problem ? `<p class="gr-reason" data-key="problem" role="alert">${esc(problem)}</p>` : ''}`
  if (choices.loading) return `${head}<p class="gr-empty" data-key="empty" role="status">${esc(t('Lendo os projetos do Orca…'))}</p>`
  // O nome do grupo sai do inventário inteiro. Só depois saem os que já estão na lista.
  const sections = createProjectSelection({ projects: choices.projects }).sections
    .map(section => ({ ...section, projects: section.projects.filter(row => !row.listed) })).filter(section => section.projects.length)
  const free = sections.reduce((sum, section) => sum + section.projects.length, 0)
  if (!free) return `${head}<p class="gr-empty" data-key="empty">${esc(choices.status === 'unavailable' ? t('O inventário de projetos do Orca está indisponível.') : t('Todos os projetos do Orca já estão na lista.'))}</p>`
  const wanted = plain(search.trim())
  const shown = sections.map(section => ({ ...section, found: section.projects.filter(row => plain(row.name + ' ' + section.name).includes(wanted)) })).filter(section => section.found.length)
  return `${head}${free > 5 ? `<label class="gr-search" data-key="search">${icon('search')}<input id="grSearch" type="search" autocomplete="off" placeholder="${esc(t('Buscar projeto'))}" aria-label="${esc(t('Buscar projeto'))}"></label>` : ''}
    <div class="gr-choices" data-key="choices">${shown.map(section => `<section data-key="s-${esc(section.id ?? 'loose')}"><div class="gr-group"><h3>${esc(section.name)}</h3>${section.id && section.found.length > 1
    ? `<button type="button" class="link" data-gr="add" data-ids="${esc(JSON.stringify(section.found.map(row => row.id)))}"${busy ? ' disabled' : ''}>${esc(t('Adicionar os {n}', { n: section.found.length }))}</button>` : ''}</div>
    ${section.found.map(row => `<button type="button" class="gr-choice" data-key="c-${esc(row.id)}" data-gr="add" data-ids="${esc(JSON.stringify([row.id]))}"${busy ? ' disabled' : ''}><span>${esc(row.name)}</span>${icon('plus')}</button>`).join('')}</section>`).join('') ||
    `<p class="gr-empty">${esc(t('Nenhum projeto com esse nome.'))}</p>`}</div>`
}

export function mountGraph(host, { domains, focused, request = send, onSeen = () => {} }) {
  let chosen = '', view = null, choices = null, busy = '', notice = '', warning = false, failure = ''
  let search = '', open = '', detail = null
  host.innerHTML = '<div class="gr-root"></div><dialog class="gr-sheet" aria-labelledby="gr-title"><div></div></dialog>'
  const main = host.firstElementChild, sheet = host.lastElementChild
  let scope = null, timer = null, reading = null, again = false, paused = true, seen = false
  const team = () => {
    const rows = domains()
    return rows.find(row => row.id === chosen) ?? rows.find(row => row.id === focused()) ?? rows[0] ?? null
  }
  function render() {
    const current = team()
    renderSheet()
    if (!current) return patchView(main, `<p class="gr-empty">${esc(t('Configure uma equipe no Fluxo para montar o Graph dela.'))}</p>`)
    if (!view) return patchView(main, failure ? `<p class="gr-reason" role="alert">${esc(failure)}</p><button type="button" class="link" data-gr="reload">${esc(t('Tentar de novo'))}</button>`
      : `<p class="gr-empty" role="status">${esc(t('Lendo o Graph da equipe…'))}</p>`)
    const project = open && view.projects.find(row => row.key === open)
    if (open && !project) { open = ''; detail = null }
    if (project) return patchView(main, projectView(view, project, detail, { notice, warning, busy }))
    patchView(main, graphView(view, { name: current.name, teams: domains(), teamId: current.id, busy, notice, warning }))
    // A entrada em cascata só vale na abertura.
    requestAnimationFrame(() => main.classList.add('gr-settled'))
  }
  function renderSheet() {
    if (!choices) { if (sheet.open) sheet.close(); return }
    patchView(sheet.firstElementChild, choicesView(choices, { busy, search, problem: warning ? notice : '' }))
    if (!sheet.open) { sheet.showModal(); sheet.querySelector('#gr-title').focus({ preventScroll: true }) }
    // Quem acabou de entrar some da lista: o foco fica no modal.
    else if (!sheet.contains(document.activeElement)) sheet.querySelector('.gr-choice:not(:disabled), #gr-title')?.focus({ preventScroll: true })
  }
  function closeChoices() {
    choices = null; search = ''
    render()
    main.querySelector('.gr-add')?.focus({ preventScroll: true })
  }
  const moving = () => view && (view.running || view.program.installing || (view.program.installed && view.projects.some(row => row.state === 'queued')))
  function plan() {
    clearTimeout(timer)
    if (!paused) timer = setTimeout(() => void load(), moving() ? 1500 : 30000)
  }
  async function load() {
    if (paused) return
    if (reading) { again = true; return reading }
    const current = team()
    if (!current) return render()
    const { signal } = scope
    reading = request('graph', { domainId: current.id }, signal).then(next => {
      if (signal.aborted || team()?.id !== current.id) return
      const stale = view?.index?.at !== next.index?.at || view?.projects.find(row => row.key === open)?.state !== next.projects.find(row => row.key === open)?.state
      view = next; failure = ''
      render()
      if (open && (stale || !detail)) void examine()
    }, error => {
      if (signal.aborted) return
      failure = errorMessage(error)
      if (!view) render()
    }).finally(() => {
      reading = null
      if (again) { again = false; void load() } else plan()
    })
    return reading
  }
  // O raio-x é lido à parte: a tela abre na hora com o que a lista já sabe.
  async function examine() {
    const key = open, current = team()
    try {
      const next = await request('graphProject', { domainId: current.id, key }, scope.signal)
      if (open === key) { detail = next; render() }
    } catch (error) { if (!scope?.signal.aborted && open === key) { detail ??= { key, branch: '', notes: { total: 0, rows: [] }, facts: null }; notice = errorMessage(error); warning = true; render() } }
  }
  // Telas trocam de lugar: a entrada em cascata vale de novo e o foco vai para o título ou volta para a linha.
  function go(key) {
    const before = open
    open = key; detail = null; notice = ''; warning = false
    main.replaceChildren()
    main.classList.remove('gr-settled')
    render()
    requestAnimationFrame(() => main.classList.add('gr-settled'))
    window.scrollTo(0, 0)
    if (key) { main.querySelector('#grProject')?.focus({ preventScroll: true }); void examine() }
    else [...main.querySelectorAll('.gr-open')].find(el => el.dataset.project === before)?.focus({ preventScroll: true })
  }
  async function act(name, input, { change, done = '', method = 'graphSet' } = {}) {
    const current = team()
    if (!current || busy) return
    busy = name; notice = ''; warning = false
    // A chave responde na hora. A resposta do worker confirma ou desfaz.
    const before = view
    if (change) { view = structuredClone(view); change(view) }
    render()
    try {
      const next = await request(method, { domainId: current.id, ...input }, scope.signal)
      if (team()?.id === current.id) view = next
      notice = done
    } catch (error) {
      if (scope?.signal.aborted) return
      view = before; notice = errorMessage(error); warning = true
    } finally { busy = ''; render(); plan() }
  }
  async function showChoices() {
    const current = team()
    choices = { loading: true, projects: [] }
    render()
    try {
      const next = await request('graphChoices', { domainId: current.id }, scope.signal)
      if (choices) choices = next
    } catch (error) { if (scope?.signal.aborted) return; choices = null; notice = errorMessage(error); warning = true }
    render()
  }
  const edit = (key, fn) => next => { const row = next.projects.find(item => item.key === key); if (row) fn(row, next) }
  host.addEventListener('click', event => {
    const button = event.target.closest('[data-gr]')
    if (!button || button.disabled) return
    const { gr, project: key } = button.dataset
    if (gr === 'reload') return void load()
    if (gr === 'open') return go(key)
    if (gr === 'back') return go('')
    if (gr === 'choices') return void showChoices()
    if (gr === 'close') return closeChoices()
    if (gr === 'install') return void act('install', {}, { method: 'graphInstall', change: next => { next.program.installing = true; next.program.error = null } })
    if (gr === 'sync') return void act('sync', {}, { method: 'graphSync' })
    if (gr === 'add') {
      const ids = JSON.parse(button.dataset.ids)
      return void act('add', { action: 'add', projectIds: ids }, { done: tn(ids.length, '{n} projeto entrou na fila.', '{n} projetos entraram na fila.') })
        .then(() => { if (choices && !warning) { choices = { ...choices, projects: choices.projects.map(row => ids.includes(row.id) ? { ...row, listed: true } : row) }
          if (choices.projects.every(row => row.listed)) closeChoices()
          else render()
        } })
    }
    const row = view?.projects.find(item => item.key === key)
    if (!row) return
    if (gr === 'toggle') return void act('toggle', { action: row.on ? 'off' : 'on', key },
      { change: edit(key, item => { item.on = !row.on; item.state = item.on ? 'queued' : 'off'; item.position = 1 + view.projects.filter(other => other.state === 'queued').length }) })
    if (gr === 'remove' && open) {
      go('')
      return void act('remove', { action: 'remove', key }, { change: data => { data.projects = data.projects.filter(item => item.key !== key) },
        done: t('{name} saiu da lista. Para trazer de volta, use Adicionar projeto.', { name: row.name }) })
    }
    if (gr === 'remove') {
      const near = button.closest('.gr-row')
      const next = (near.nextElementSibling ?? near.previousElementSibling)?.querySelector('.gr-switch')
      void act('remove', { action: 'remove', key }, { change: data => { data.projects = data.projects.filter(item => item.key !== key) },
        done: t('{name} saiu da lista. Para trazer de volta, use Adicionar projeto.', { name: row.name }) })
      // O foco segue para a linha vizinha, em vez de se perder com a que saiu.
      ;(next?.isConnected ? next : main.querySelector('.gr-add'))?.focus({ preventScroll: true })
    }
  })
  host.addEventListener('change', event => {
    if (event.target.id === 'grInterval') void act('interval', { action: 'interval', value: Number(event.target.value) }, { done: t('Intervalo salvo.') })
    if (event.target.id === 'grTeam') { chosen = event.target.value; view = null; choices = null; open = ''; detail = null; notice = ''; main.classList.remove('gr-settled'); reopen() }
  })
  main.addEventListener('keydown', event => { if (event.key === 'Escape' && open && !event.defaultPrevented) { event.preventDefault(); go('') } })
  sheet.addEventListener('input', event => { if (event.target.id === 'grSearch') { search = event.target.value; renderSheet() } })
  sheet.addEventListener('cancel', event => { event.preventDefault(); closeChoices() })
  sheet.addEventListener('click', event => { if (event.target === sheet) closeChoices() })
  function reopen() {
    scope?.abort()
    scope = new AbortController()
    reading = null; busy = ''
    render()
    void load()
  }
  return {
    show() {
      paused = false
      if (!seen) { seen = true; void request('graphSeen', {}).then(onSeen, () => {}) }
      if (chosen && chosen !== focused() && focused()) chosen = ''
      reopen()
    },
    hide() { paused = true; clearTimeout(timer); scope?.abort(); choices = null; search = ''; renderSheet(); notice = '' },
    update() { if (!paused) void load() },
    refresh: () => load(),
  }
}
