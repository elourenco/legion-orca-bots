// Cena da entrega: o elmo do Legion enche conforme as etapas terminam, um anel tem uma parte por
// etapa e, em volta, ficam os especialistas que participam ou, com mais de um projeto, os projetos.
// Tudo sai do registro da entrega; a marcação é estável para as animações não recomeçarem.
import { esc } from './ui.mjs'
import { avatarMarkup } from './team-list.mjs'
import { mark, t, tn } from './i18n.mjs'
import { coverageOf } from './requirements.mjs'
import { criterionEvidence, commitEvidence } from './evidence-ledger.mjs'

const width = 320
const height = 300
const middle = [width / 2, height / 2]
const maxParts = 18 // acima disso o anel vira um arco só, com o total
const maxRepos = 6
const guards = 'M6 31L17 36L19 44L27 50V62L9 49ZM58 31L47 36L45 44L37 50V62L55 49Z'
const helm = 'M5 26Q6 13 17 7L32 24L47 7Q58 13 59 26L37 34V42L32 47L27 42V34Z'
const star = 'M32 1C34 6 36 8 42 10C36 12 34 14 32 19C30 14 28 12 22 10C28 8 30 6 32 1Z'
const round = value => Math.round(value * 100) / 100
const point = (turn, radius) => {
  const angle = (turn - .25) * 2 * Math.PI
  return [round(middle[0] + Math.cos(angle) * radius), round(middle[1] + Math.sin(angle) * radius)]
}
const place = ([x, y]) => `left:${round(x / width * 100)}%;top:${round(y / height * 100)}%`

function arc(from, to, radius) {
  const steps = to - from > .5 ? [from, (from + to) / 2, to] : [from, to]
  return steps.map((turn, i) => (i ? `A${radius} ${radius} 0 0 1 ` : 'M') + point(turn, radius).join(' ')).join('')
}

function ring(tasks, fill) {
  if (tasks.length > maxParts) return `<path class="ds-track" d="${arc(0, .9999, 82)}"/>
    <path class="ds-part" data-key="part-total" data-state="done" pathLength="1" style="stroke-dasharray:${round(fill)} 1" d="${arc(0, .9999, 82)}"/>`
  const gap = tasks.length > 1 ? Math.min(.014, .16 / tasks.length) : 0
  return tasks.map((task, i) => `<path class="ds-part" data-key="part-${esc(task.id)}" data-state="${esc(task.state)}"
    d="${arc(i / tasks.length + gap, Math.min(.9999, (i + 1) / tasks.length - gap), 82)}"/>`).join('')
}

// 'loja-api' e 'loja-app' viram 'api' e 'app' dentro do círculo; o nome inteiro fica embaixo.
export function shortNames(repos) {
  const cut = repos[0]?.search(/[-_/](?=[^-_/]*$)/) ?? -1
  const prefix = cut > 0 ? repos[0].slice(0, cut + 1) : ''
  const shared = prefix && repos.every(repo => repo.startsWith(prefix) && repo.length > prefix.length)
  return new Map(repos.map(repo => [repo, (shared ? repo.slice(prefix.length) : repo).slice(0, 6)]))
}

// tone: 'live', 'you' (espera a pessoa), 'halt' (parada) ou 'done'.
export function sceneView({ tone, fill, tasks, people, projects, pressed, label, orchestrator }) {
  // Projected attempts expose status; raw attempts expose state. Starting is
  // reservation, never evidence of an executing worker.
  const observed = tasks.filter(task => task.state === 'running' &&
    (task.attempts?.at(-1)?.status ?? task.attempts?.at(-1)?.state) === 'running')
  const activeRoles = new Set(observed.map(task => task.profileId))
  const activeProjects = new Set(observed.map(task => task.repo))
  people = people.map(person => ({ ...person, state: person.state === 'running' && !activeRoles.has(person.id) ? 'pending' : person.state }))
  projects = projects.map(project => ({ ...project, state: project.state === 'running' && !activeProjects.has(project.name) ? 'pending' : project.state, tokens: activeProjects.has(project.name)
    ? project.tokens.filter(person => observed.some(task => task.repo === project.name && task.profileId === person.id)) : [] }))
  const multiple = projects.length > 1
  const shown = multiple && projects.length > maxRepos
    ? [...projects].sort((a, b) => b.tokens.length - a.tokens.length || a.progress - b.progress).slice(0, maxRepos - 1) : projects
  const around = multiple ? shown.length + (shown.length < projects.length ? 1 : 0) : people.length
  const radius = multiple ? 108 : 120
  const start = multiple || people.length < 2 ? 0 : .5
  const spot = i => (i + start) / around
  const beams = (multiple ? shown.map(item => [item.name, item.tokens.length > 0]) : people.map(item => [item.id, item.state === 'running']))
    .map(([key, live], i) => {
      const line = `M${point(spot(i), multiple ? 78 : 100).join(' ')}L${point(spot(i), 60).join(' ')}`
      return `<g data-key="beam-${esc(key)}"><path class="ds-wire" d="${line}"/>${live ? `<path class="ds-beam" d="${line}"/>` : ''}</g>`
    }).join('')
  const names = shortNames(projects.map(item => item.name))
  const nodes = multiple ? shown.map((item, i) => `<button type="button" class="ds-node ds-repo" data-key="node-${esc(item.name)}" data-act="card" data-value="repo:${esc(item.name)}"
      data-state="${esc(item.state)}" style="${place(point(spot(i), radius))};--i:${i}" aria-pressed="${pressed === 'repo:' + item.name}" aria-label="${esc(item.name + ' · ' + item.text)}" title="${esc(item.name + ' · ' + item.text)}">
      <svg viewBox="0 0 60 60" aria-hidden="true"><circle class="ds-track" cx="30" cy="30" r="27"/><circle class="ds-share" cx="30" cy="30" r="27" pathLength="1" style="stroke-dasharray:${round(item.progress)} 1${item.progress ? '' : ';stroke:none'}"/></svg>
      <b>${esc(names.get(item.name))}</b>${names.get(item.name) === item.name ? '' : `<span>${esc(item.name)}</span>`}</button>`).join('') +
      (shown.length < projects.length ? `<span class="ds-node ds-repo ds-more" data-key="node-more" style="${place(point(spot(shown.length), radius))}"><b>+${projects.length - shown.length}</b></span>` : '')
    : people.map((item, i) => `<button type="button" class="ds-node" data-key="node-${esc(item.id)}" data-act="role" data-value="${esc(item.id)}" data-state="${esc(item.state)}"
      style="${place(point(spot(i), radius))};--i:${i}" aria-pressed="${pressed === item.id}" aria-label="${esc(item.name + ' · ' + item.text)}" title="${esc(item.name + ' · ' + item.text)}">${avatarMarkup({ id: item.id, nome: item.name })}</button>`).join('')
  // Com vários projetos, o ícone de quem trabalha encosta no projeto da vez e desliza até o próximo.
  const tokens = !multiple ? '' : shown.flatMap((item, i) => item.tokens.map((person, n) => {
    const [x, y] = point(spot(i), radius)
    return `<span class="ds-token" data-key="token-${esc(item.name)}-${esc(person.id)}-${n}" style="${place([x + (n % 2 ? -25 : 25), y - 22 + Math.floor(n / 2) * 30])}" aria-hidden="true">${avatarMarkup({ id: person.id, nome: person.name })}</span>`
  })).join('')
  return `<div class="ds-stage" data-key="stage" data-tone="${tone}" data-active="${observed.length > 0}" data-mode="${multiple ? 'repos' : 'roles'}">
    <svg viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <defs><clipPath id="ds-level"><rect class="ds-level" width="64" height="64" style="transform:translateY(${round(64 - 64 * fill)}px)"/></clipPath></defs>
      <circle class="ds-ticks" cx="${middle[0]}" cy="${middle[1]}" r="143"/><circle class="ds-orbit" cx="${middle[0]}" cy="${middle[1]}" r="58"/>
      <circle class="ds-wave" cx="${middle[0]}" cy="${middle[1]}" r="120"/>${beams}
      ${multiple ? '' : `<g data-key="ring">${ring(tasks, fill)}</g><g class="ds-comet" data-key="comet"><path d="${arc(.87, 1, 82)}"/><circle cx="${middle[0]}" cy="${middle[1] - 82}" r="4.2"/></g>`}
      ${tone === 'done' ? `<g data-key="sparks">${Array.from({ length: 12 }, (_, i) => `<circle class="ds-spark" cx="${middle[0]}" cy="${middle[1]}" r="${i % 2 ? 2.6 : 4}" style="--x:${round(Math.cos(i * Math.PI / 6) * 128)}px;--y:${round(Math.sin(i * Math.PI / 6) * 120)}px"/>`).join('')}</g>` : ''}
      <g transform="translate(${middle[0] - 40} ${middle[1] - 41}) scale(1.25)"><path class="ds-shell" d="${guards}${helm}"/>
        <g clip-path="url(#ds-level)"><path class="ds-guard" d="${guards}"/><path class="ds-helm" d="${helm}"/></g><path class="ds-star" d="${star}"/></g>
    </svg>
    ${orchestrator ? `<button type="button" class="ds-core" data-key="node-orchestrator" data-act="role" data-value="orchestrator" aria-pressed="${pressed === 'orchestrator'}" aria-label="${esc(label)}" title="${esc(label)}"></button>` : ''}
    ${nodes}${tokens}</div>`
}


// Functional outcomes are projections of the approved specification, never new
// scheduler nodes. No proof links are inferred from filenames or role names.
export function outcomeProjection(job, live = {}) {
  const steps = (job.nodes ?? []).filter(step => !['start', 'finish'].includes(step.type))
  const coverage = coverageOf(job, live)
  if (!coverage) return steps.filter(step => step.type === 'task').map(step => ({
    id: step.id, title: step.outputs?.[0] || step.label, state: step.state,
    steps: [step], files: [], evidence: step.result?.summary || '',
  }))
  const proofs = criterionEvidence(job), commits = commitEvidence(job)
  return coverage.items.map(item => {
    const history = proofs.filter(row => row.criterion === item.id)
    const linked = steps.filter(step => history.some(row => row.stepId === step.id) || [...(step.result?.criteria ?? []), ...(live[step.id] ?? [])].some(row => row.id === item.id))
    const files = [...new Set(linked.flatMap(step => [...(step.result?.criteria ?? []), ...(live[step.id] ?? [])]
      .filter(row => row.id === item.id).flatMap(row => row.files ?? [])))]
    return { id: item.id, title: item.text, state: item.state, steps: linked, files, evidence: item.evidence || '', targets: item.targets, history,
      commits: commits.filter(commit => commit.criteria.includes(item.id) || history.some(proof => proof.targets.includes(commit.repo) && proof.files.some(path => commit.paths.includes(path)))) }
  })
}

const proofKinds = { case: mark('Caso de teste'), suite: mark('Suíte'), check: mark('Verificação'), opinion: mark('Parecer'), report: mark('Relato') }
const proofStates = { passed: mark('Passou'), failed: mark('Falhou'), done: mark('Código pronto') }

const outcomeStates = { ok: mark('Comprovado'), bad: mark('Falhou'), half: mark('Código pronto'), old: mark('Revisão anterior'),
  work: mark('Em andamento'), loose: mark('Sem comprovação'), wait: mark('Na fila'), waived: mark('Dispensado'),
  running: mark('Em andamento'), starting: mark('Verificando início'), unknown: mark('Indisponível'),
  blocked: mark('Bloqueado'), ready: mark('Na fila'), pending: mark('Na fila'), done: mark('Concluída'), cancelled: mark('Cancelada') }

export function outcomesView(job, live = {}, expanded = new Set(), detail = () => '') {
  if (job.request?.stage === 'consulta') return ''
  const rows = outcomeProjection(job, live)
  if (!rows.length) return ''
  return `<section class="ds-outcomes ds-monitor" data-key="outcomes-${esc(job.id)}" aria-label="${esc(t('Resultados esperados'))}">
    <h2>${esc(t('Resultados esperados'))}</h2>${rows.map(row => {
      const open = expanded.has(row.id)
      const repos = [...new Set(row.steps.map(step => step.repo).filter(Boolean))]
      const drawerId = 'outcome-' + job.id + '-' + row.id
      return `<article class="ds-outcome" data-key="outcome-${esc(row.id)}" data-state="${esc(row.state)}">
        <button type="button" data-act="outcome" data-value="${esc(row.id)}" aria-expanded="${open}" aria-controls="${esc(drawerId)}">
          <span><b>${esc(row.title)}</b><small>${esc(row.id)}${repos.length ? ' · ' + esc(repos.join(', ')) : ''}</small></span>
          <span class="tl-tag">${esc(t(outcomeStates[row.state] || 'Indisponível'))}</span></button>
        <div class="ds-outcome-detail" id="${esc(drawerId)}" data-key="outcome-detail-${esc(row.id)}"${open ? '' : ' hidden'}>${open ? `
          ${row.evidence ? `<p>${esc(row.evidence)}</p>` : ''}
          ${row.targets?.length ? `<ul>${row.targets.map(target => `<li data-target="${esc(target.repo)}" data-state="${esc(target.state)}">${esc(target.repo)} · ${esc(target.state === 'ok' ? t('Comprovado') : target.state === 'bad' ? t('Falhou') : t('Sem comprovação'))}</li>`).join('')}</ul>` : ''}
          ${row.history?.length ? `<details data-key="proof-history-${esc(row.id)}"><summary>${esc(t('Histórico de evidências'))} · ${row.history.length}</summary>${[...row.history].reverse().map(proof => `<p data-current="${proof.current}"><code>${esc(proof.revision || '')}</code> · ${esc(proof.attemptId)} · ${esc(proof.targets.join(', '))} · ${esc(t(proofKinds[proof.kind] || 'Relato'))} · ${esc(t(proofStates[proof.state] || 'Indisponível'))}${proof.evidence ? `<br>${esc(proof.evidence)}` : ''}</p>`).join('')}</details>` : ''}
          ${row.commits?.length ? `<details data-key="commits-${esc(row.id)}"><summary>${esc(t('Commits'))} · ${row.commits.length}</summary>${row.commits.map(commit => `<p data-state="${esc(commit.state)}">${esc(commit.repo)} · <code>${esc(commit.sha || t('Prévia'))}</code> · ${esc(commit.message)}</p>`).join('')}</details>` : ''}
          ${row.files.length ? `<details data-key="files-${esc(row.id)}"><summary>${esc(tn(row.files.length, '{n} arquivo', '{n} arquivos'))}</summary><ul>${row.files.map(path => `<li><code>${esc(path)}</code></li>`).join('')}</ul></details>` : ''}
          ${row.steps.length ? row.steps.map(step => detail(step, job)).join('') : `<p class="hint">${esc(t('Sem comprovação'))}</p>`}
        ` : ''}</div></article>`
    }).join('')}</section>`
}
