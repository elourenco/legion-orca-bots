import { criterionEvidence, currentRevision } from './evidence-ledger.mjs'
// Requisitos da especificação: leitura do Markdown, resposta de dúvidas e estado de cada critério.
// Funções puras, iguais no worker e no painel. Uma especificação sem identificadores não gera contrato.
const heading = /^ {0,3}#{2,6}[ \t]+\**(R\d{1,3})\**[ \t]*(?:[·:.)–—-][ \t]*)?(.*?)[ \t]*#*[ \t]*$/
const criterionLine = /^ {0,8}[-*+][ \t]+(?:\[[ xX]\][ \t]+)?\**(R\d{1,3}\.\d{1,3})\**[ \t]*(?:[·:–—-][ \t]*)?(.+?)[ \t]*$/
const questionLine = /^ {0,3}[-*+][ \t]+\[([ xX])\][ \t]+\**(Q\d{1,3})\**[ \t]*(?:[·:.–—-][ \t]*)?(.+?)[ \t]*$/
const optionLine = /^ {2,12}[-*+][ \t]+(.+?)[ \t]*$/
const effect = /^(.*?)[ \t]*(?:→|->)[ \t]*\**(R\d{1,3}\.\d{1,3})\**[ \t]*(?:[·:–—-][ \t]*)?(.+)$/
const fence = /^ {0,3}(`{3,}|~{3,})/
const limits = { requirements: 40, criteria: 80, questions: 12, options: 4 }
const clean = text => text.replace(/\*\*|`/g, '').trim().slice(0, 400)
const requirementOf = id => id.split('.')[0]

// Percorre as linhas fora de blocos de código. `at` é o índice no documento original.
function* prose(lines) {
  let open = ''
  for (const [at, line] of lines.entries()) {
    const mark = fence.exec(line)?.[1]
    if (open) {
      if (mark?.[0] === open[0] && mark.length >= open.length) open = ''
      continue
    }
    if (mark) open = mark
    else yield [at, line]
  }
}

function scan(markdown) {
  const lines = String(markdown ?? '').split(/\r\n?|\n/)
  const requirements = [], questions = [], seen = new Set()
  let asking = null, last = null
  for (const [at, line] of prose(lines)) {
    let match
    if (/^ {0,3}#{1,6}[ \t]/.test(line)) {
      match = heading.exec(line)
      asking = last = null
      if (match && !seen.has(match[1])) {
        seen.add(match[1])
        requirements.push({ id: match[1], title: clean(match[2]) || match[1], criteria: [], at })
      }
    } else if ((match = questionLine.exec(line)) && !seen.has(match[2])) {
      seen.add(match[2])
      last = null
      asking = { id: match[2], text: clean(match[3]), raw: match[3], done: match[1] !== ' ', options: [], at, end: at }
      questions.push(asking)
    } else if (asking && at === asking.end + 1 && (match = optionLine.exec(line))) {
      // As opções ficam logo abaixo da pergunta. Uma lista mais adiante é outro assunto.
      const linked = effect.exec(match[1])
      asking.options.push(linked ? { label: clean(linked[1]), raw: linked[1], criterion: { id: linked[2], text: clean(linked[3]), raw: linked[3] } } : { label: clean(match[1]), raw: match[1] })
      asking.end = at
    } else if ((match = criterionLine.exec(line)) && !seen.has(match[1])) {
      const owner = requirements.find(row => row.id === requirementOf(match[1]))
      if (!owner) continue
      seen.add(match[1])
      asking = null
      last = { id: match[1], text: clean(match[2]), at, end: at }
      owner.criteria.push(last)
    } else if (/^[ \t]+\S/.test(line)) {
      // Detalhes recuados pertencem ao critério de cima.
      if (last) last.end = at
    } else if (line.trim()) asking = last = null
  }
  return { lines, requirements, questions }
}

// O que a entrega precisa cumprir. null quando a especificação não numera critérios.
export function contractOf(markdown) {
  const { requirements, questions } = scan(markdown)
  let left = limits.criteria
  const rows = requirements.slice(0, limits.requirements).map(({ id, title, criteria }) => {
    const kept = criteria.slice(0, left).map(({ id, text }) => ({ id, text }))
    left -= kept.length
    return { id, title, criteria: kept }
  }).filter(row => row.criteria.length || questions.some(q => !q.done && q.options.some(o => o.criterion && requirementOf(o.criterion.id) === row.id)))
  if (!rows.length) return null
  return { requirements: rows, questions: questions.slice(0, limits.questions).map(({ id, text, done, options }) =>
    done ? { id, text, answer: options[0]?.label ?? '' } : { id, text, options: options.slice(0, limits.options).map(({ label, criterion }) => ({ label, ...(criterion ? { criterion: { id: criterion.id, text: criterion.text } } : {}) })) }) }
}

export const criteriaOf = contract => contract?.requirements.flatMap(row => row.criteria) ?? []
export const openQuestions = contract => contract?.questions.filter(row => row.answer === undefined) ?? []

// Grava a resposta na própria especificação. A opção pode trazer o critério que ela cria ou troca.
export function answerQuestion(markdown, id, choice) {
  const { lines, requirements, questions } = scan(markdown)
  const question = questions.find(row => row.id === id && !row.done)
  const option = question?.options[choice]
  if (!option) throw new Error('changed')
  const edits = [[question.at, question.end, [`- [x] ${question.id} ${question.raw}`, `  - ${option.raw}`]]]
  if (option.criterion) {
    const { id: key, raw: text } = option.criterion
    const owner = requirements.find(row => row.id === requirementOf(key))
    if (!owner) throw new Error('setup')
    const same = owner.criteria.find(row => row.id === key)
    const last = owner.criteria.at(-1)
    const line = `- **${key}** ${text}`
    if (same) edits.push([same.at, same.end, [line]])
    else edits.push(last ? [last.end, last.end, [lines[last.end], line]] : [owner.at, owner.at, [lines[owner.at], '', line]])
  }
  // De baixo para cima, para os índices continuarem valendo.
  for (const [from, to, next] of edits.sort((a, b) => b[0] - a[0])) lines.splice(from, to - from + 1, ...next)
  return lines.join('\n')
}

const states = ['done', 'passed', 'failed']
const relative = path => typeof path === 'string' && path.length > 0 && path.length <= 300 && !path.startsWith('/') &&
  !path.includes('\\') && !path.split('/').includes('..') && !/[\u0000-\u001f]/.test(path)

// O relatório por critério que o especialista grava enquanto trabalha. O que não corresponde ao contrato sai.
export function readProof(input, contract) {
  const known = new Set(criteriaOf(contract).map(row => row.id))
  const rows = Array.isArray(input) ? input : input?.criteria
  if (!known.size || !Array.isArray(rows)) return []
  const found = new Map()
  for (const row of rows.slice(0, 200)) {
    if (!known.has(row?.id) || !states.includes(row.state)) continue
    const files = Array.isArray(row.files) ? [...new Set(row.files.filter(relative).map(path => path.replace(/^\.\//, '')))].slice(0, 100) : []
    const targets = Array.isArray(row.targets) ? [...new Set(row.targets.filter(target => typeof target === 'string' && target.length > 0 && target.length <= 128 && !/[\u0000-\u001f]/.test(target)))].slice(0, 64) : []
    const repo = typeof row.repo === 'string' && row.repo.length > 0 && row.repo.length <= 128 && !/[\u0000-\u001f]/.test(row.repo) ? row.repo : null
    const kind = ['case', 'suite', 'check', 'opinion', 'report'].includes(row.kind) ? row.kind : null
    const executionId = typeof row.executionId === 'string' && /^[\w.:-]{1,128}$/.test(row.executionId) ? row.executionId : null
    const identity = JSON.stringify([row.id, repo, targets, executionId])
    found.set(identity, { id: row.id, state: row.state,
      ...(repo ? { repo } : {}), ...(targets.length ? { targets } : {}), ...(kind ? { kind } : {}), ...(executionId ? { executionId } : {}),
      ...(typeof row.evidence === 'string' && row.evidence.trim() ? { evidence: row.evidence.replace(/\s+/g, ' ').trim().slice(0, 240) } : {}),
      ...(files.length ? { files } : {}) })
  }
  return [...found.values()]
}

const busy = step => ['starting', 'running'].includes(step.state)
const writes = step => step.type === 'task' && step.access === 'write' && step.profileId === 'developer' && !step.localFreeze
// Quem comprova é o QA. Numa rota sem ele, vale o Reviewer.
const provers = job => {
  const qa = job.nodes.filter(step => step.type === 'qa')
  return qa.length ? qa : job.nodes.filter(step => step.type === 'review')
}
export const provesCriteria = (job, step) => Boolean(job.contract) && provers(job).some(row => row.id === step.id)
export const buildsCriteria = (job, step) => Boolean(job.contract) && writes(step)

// Estado de cada critério: ok (comprovado), work (alguém trabalhando nele), half (código pronto),
// bad (não passou), old (comprovado antes da última mudança), wait e ask (dúvida aberta).
// `live` traz o relatório parcial de quem ainda trabalha: { [stepId]: [{ id, state, … }] }.
export function coverageOf(job, live = {}) {
  if (!job.contract) return null
  const builders = job.nodes.filter(writes), checkers = provers(job)
  const reports = step => step.state === 'done' || step.state === 'blocked' ? currentRevision(job, step.result?.revision) &&
    (!step.attempts?.length || !step.attempts.at(-1).result || step.attempts.at(-1).result === step.result || JSON.stringify(step.attempts.at(-1).result) === JSON.stringify(step.result)) ? step.result?.criteria ?? [] : [] : busy(step) ? live[step.id] ?? [] : []
  const pick = (steps, id) => steps.flatMap(step => reports(step).filter(row => row.id === id).map(row => ({ ...row, step })))
  const history = criterionEvidence(job).filter(row => checkers.some(step => step.id === row.stepId))
  const items = criteriaOf(job.contract).map(({ id, text, targets }) => {
    const checks = pick(checkers, id), built = pick(builders, id)
    const required = targets ?? job.request?.repos ?? []
    const targetsOf = row => row.targets ?? (row.repo ? [row.repo] : row.step.repo ? [row.step.repo] : required.length === 1 ? required : [])
    const failed = checks.find(row => row.state === 'failed'), passed = checks.find(row => row.state === 'passed')
    const targetProofs = required.map(repo => ({ repo, state: checks.some(row => row.state === 'failed' && targetsOf(row).includes(repo)) ? 'bad' :
      checks.some(row => row.state === 'passed' && row.step.result?.outcome !== 'waived' && targetsOf(row).includes(repo)) ? 'ok' : 'missing' }))
    const complete = passed && (!required.length || targetProofs.every(row => row.state === 'ok'))
    const evidence = (failed ?? passed)?.evidence
    let state
    if (failed) state = failed.step.result?.outcome === 'waived' ? 'waived' : 'bad'
    else if (complete) state = 'ok'
    else if (checkers.some(busy)) state = 'work'
    else if (checkers.length && checkers.every(step => step.state === 'done')) state = 'loose'
    else if (builders.some(busy)) state = built.length ? 'half' : 'work'
    else if (builders.length && builders.every(step => step.state === 'done')) state = 'half'
    else state = job.proven?.[id] || history.some(row => row.criterion === id && !row.current) ? 'old' : 'wait'
    return { id, text, state, targets: targetProofs, history: history.filter(row => row.criterion === id),
      ...(evidence ? { evidence } : {}), ...(state === 'old' && job.proven?.[id]?.evidence ? { evidence: job.proven[id].evidence } : {}) }
  })
  return { items, proven: items.filter(row => row.state === 'ok').length, total: items.length,
    building: builders.some(busy), questions: openQuestions(job.contract) }
}

// Que critérios cada arquivo atende, segundo quem implementou. null quando ninguém informou arquivos.
export function fileCriteria(job) {
  if (!job.contract) return null
  const files = new Map()
  for (const step of job.nodes.filter(writes)) for (const row of step.result?.criteria ?? []) for (const path of row.files ?? []) {
    const key = JSON.stringify([step.repo ?? job.request.repos[0], path])
    files.set(key, [...new Set([...files.get(key) ?? [], row.id])])
  }
  return files.size ? files : null
}
