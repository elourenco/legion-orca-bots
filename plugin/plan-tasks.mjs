// Tarefas do plano: a lista numerada que o Planner escreve, com os critérios que cada item atende.
// Funções puras, iguais no worker, no painel e no leitor. O estado de cada tarefa sai só do que alguém
// registrou: o andamento que o especialista grava enquanto trabalha e o estado dos critérios citados.
const fence = /^ {0,3}(`{3,}|~{3,})/
const ordered = /^ {0,3}(\d{1,3})[.)][ \t]+(.+?)[ \t]*$/
const criterion = /\bR\d{1,3}\.\d{1,3}\b/g
const listHeading = /(etapas|tarefas|passos|implementa|steps|tasks|schritte|étapes|pasos|tareas)/i
const limits = { tasks: 40, title: 160, reports: 80 }
const plain = text => text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim()

// O título é o trecho em negrito do começo do item ou a primeira frase, sem a lista de critérios no fim.
function titleOf(text) {
  const lead = /^\*\*(.+?)\*\*/.exec(text)?.[1] ?? /^(.+?)(?:[.:;](?:\s|$)|\s[—–]\s|$)/.exec(text)?.[1] ?? text
  const title = plain(lead).replace(/[\s—–:·(,-]*(?:R\d{1,3}\.\d{1,3}(?:[\s,;e/&]|and)*)+[).\s]*$/i, '').replace(/[\s.:;—–-]+$/, '')
  return (title || plain(lead)).slice(0, limits.title)
}

// Grupos de itens numerados fora de blocos de código, com o título da seção em que cada grupo está.
function lists(markdown) {
  const groups = []
  let open = '', heading = '', group = null, item = null, blank = false
  for (const line of String(markdown ?? '').split(/\r\n?|\n/)) {
    const mark = fence.exec(line)?.[1]
    if (open) {
      if (mark?.[0] === open[0] && mark.length >= open.length) open = ''
      continue
    }
    if (mark) { open = mark; continue }
    const found = ordered.exec(line)
    if (found) {
      if (!group) groups.push(group = { heading, items: [] })
      group.items.push(item = { text: found[2] })
    } else if (/^ {0,3}#{1,6}[ \t]/.test(line)) {
      heading = plain(line.replace(/^[ #\t]+/, ''))
      group = item = null
    } else if (!line.trim()) blank = true
    // O texto recuado continua o item; texto sem recuo depois de uma linha vazia encerra a lista.
    else if (item && (/^[ \t]{2,}\S/.test(line) || !blank)) item.text += ' ' + line.trim()
    else group = item = null
    if (line.trim()) blank = false
  }
  return groups
}

// As tarefas do plano, na ordem em que aparecem: [{ id, title, criteria }]. Vale a lista que cita critérios
// da especificação; sem nenhuma, a primeira lista numerada de uma seção de etapas ou tarefas.
export function planTasks(markdown, contract) {
  const known = new Set(contract?.requirements.flatMap(row => row.criteria.map(item => item.id)) ?? [])
  const cited = text => [...new Set(text.match(criterion) ?? [])].filter(id => known.has(id))
  const groups = lists(markdown)
  const linked = groups.filter(group => group.items.some(item => cited(item.text).length))
  const chosen = linked.length ? linked : groups.filter(group => listHeading.test(group.heading)).slice(0, 1)
  return chosen.flatMap(group => group.items).slice(0, limits.tasks).map((item, i) => {
    const lead = /^\*\*(.+?)\*\*/.exec(item.text)?.[1] ?? ''
    // Os critérios do título valem mais que os citados de passagem no corpo do item.
    const criteria = cited(lead).length ? cited(lead) : cited(item.text)
    return { id: String(i + 1), title: titleOf(item.text), criteria }
  })
}

// O que o especialista grava enquanto trabalha: {"tasks":[{"id":1,"state":"doing"}]}. O que foge disso sai.
export function readTaskProof(input) {
  const rows = Array.isArray(input?.tasks) ? input.tasks : []
  const found = new Map()
  for (const row of rows.slice(0, limits.reports)) {
    const id = typeof row?.id === 'number' ? String(row.id) : typeof row?.id === 'string' ? row.id.trim() : ''
    if (/^[1-9]\d{0,2}$/.test(id) && ['doing', 'done'].includes(row.state)) found.set(id, { id, state: row.state })
  }
  return [...found.values()]
}

const busy = step => ['starting', 'running'].includes(step.state)
// O relato de cada tarefa: o de quem ainda trabalha (`live`, por etapa) vale mais que o da última tentativa.
export function taskReports(job, live = {}) {
  const told = new Map()
  for (const step of job.nodes ?? []) {
    for (const row of busy(step) ? live[step.id] ?? [] : step.result?.tasks ?? []) {
      if (told.get(row.id)?.state !== 'doing' || busy(step)) told.set(row.id, { ...row, stepId: step.id, live: busy(step) })
    }
  }
  return told
}

// Estado de cada tarefa: todo (a fazer), doing (em andamento), part (parte dos critérios com código),
// built (feita, falta provar), ok (critérios comprovados) e bad (um critério não passou).
export function taskProgress(tasks, coverage, reports = new Map()) {
  const items = new Map((coverage?.items ?? []).map(row => [row.id, row]))
  const building = Boolean(coverage?.building)
  const coded = row => row.state !== 'wait' && !(row.state === 'work' && building)
  const rows = (tasks ?? []).map(task => {
    const cited = task.criteria.map(id => items.get(id)).filter(Boolean)
    const proven = cited.filter(row => ['ok', 'waived'].includes(row.state)).length, built = cited.filter(coded).length
    const told = reports.get(task.id)
    const state = cited.some(row => row.state === 'bad') ? 'bad'
      : cited.length && proven === cited.length ? 'ok'
      : told?.state === 'done' || cited.length && built === cited.length ? 'built'
      : told?.state === 'doing' && told.live ? 'doing'
      : built > 0 || told?.state === 'doing' ? 'part' : 'todo'
    return { ...task, state, proven, built, total: cited.length, ...(told ? { stepId: told.stepId } : {}) }
  })
  const done = rows.filter(row => ['built', 'ok'].includes(row.state)).length
  return { rows, done, total: rows.length, current: rows.find(row => row.state === 'doing') ?? null }
}
