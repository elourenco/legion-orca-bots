import assert from 'node:assert/strict'
import test from 'node:test'
import { planTasks, readTaskProof, taskProgress, taskReports } from '../plugin/plan-tasks.mjs'
import { planView } from '../plugin/plan-view.mjs'
import { monitor } from '../plugin/monitor.mjs'

const contract = { requirements: [{ id: 'R1', title: 'Mover', criteria: [{ id: 'R1.1', text: 'a' }, { id: 'R1.2', text: 'b' }] },
  { id: 'R2', title: 'Religar', criteria: [{ id: 'R2.1', text: 'c' }] }], questions: [] }
const plan = `# Plano

**PLANO PRONTO** · texto.

1. Um item numerado fora da seção, sem critério.

## Etapas

1. **Conferir base e permissões — R1.1, R2.1.** Comparar a revisão com a base. A linha R4.1 de outra spec não conta.
2. **Mover com \`git mv\` — R1.1, R1.2.** Criar as pastas
   e executar as renomeações.
3. Religar os documentos (R2.1). Ajustar os caminhos.

## Aceite

- **R1 e R2** — Examinar o diff.

\`\`\`sh
1. isto é código, não tarefa — R1.1
\`\`\`
`

test('tarefas do plano: saem da lista numerada que cita critérios, com título limpo e só critérios da especificação', () => {
  assert.deepEqual(planTasks(plan, contract), [
    { id: '1', title: 'Conferir base e permissões', criteria: ['R1.1', 'R2.1'] },
    { id: '2', title: 'Mover com git mv', criteria: ['R1.1', 'R1.2'] },
    { id: '3', title: 'Religar os documentos', criteria: ['R2.1'] },
  ])
  // Sem critérios citados, vale a lista da seção de etapas; sem seção nem critérios, nenhuma.
  assert.deepEqual(planTasks('## Tarefas\n\n1. Criar a rota\n2. Testar a rota\n', null).map(row => row.title), ['Criar a rota', 'Testar a rota'])
  assert.deepEqual(planTasks('# Plano\n\n1. Um\n2. Dois\n', contract), [])
  assert.deepEqual(planTasks('', contract), [])
  assert.deepEqual(planTasks(null, null), [])
})

test('tarefas do plano: o relato do especialista é lido com rigor', () => {
  assert.deepEqual(readTaskProof({ criteria: [], tasks: [{ id: 1, state: 'done' }, { id: '2', state: 'doing' }, { id: 2, state: 'done' },
    { id: 0, state: 'done' }, { id: 3, state: 'passed' }, { id: '<b>', state: 'done' }, null] }), [{ id: '1', state: 'done' }, { id: '2', state: 'done' }])
  assert.deepEqual(readTaskProof([{ id: 'R1.1', state: 'done' }]), [])
  assert.deepEqual(readTaskProof(null), [])
})

const node = (id, state, extra = {}) => ({ id, type: 'task', label: id, profileId: 'developer', access: 'write', state, deps: [], attempts: [], ...extra })
const coverage = (states, building = true) => ({ building, items: Object.entries(states).map(([id, state]) => ({ id, state })) })

test('tarefas do plano: o estado vem do relato de quem trabalha e dos critérios citados, sem adivinhar', () => {
  const tasks = planTasks(plan, contract)
  const job = { nodes: [node('implementar', 'running')] }
  // Ninguém relatou nada: tudo a fazer, e nenhuma tarefa é apontada como a da vez.
  const idle = taskProgress(tasks, coverage({ 'R1.1': 'work', 'R1.2': 'work', 'R2.1': 'work' }), taskReports(job, {}))
  assert.deepEqual(idle.rows.map(row => row.state), ['todo', 'todo', 'todo'])
  assert.equal(idle.current, null)
  // O especialista marca a primeira como feita e a segunda como em curso.
  const told = taskReports(job, { implementar: [{ id: '1', state: 'done' }, { id: '2', state: 'doing' }] })
  const live = taskProgress(tasks, coverage({ 'R1.1': 'half', 'R1.2': 'work', 'R2.1': 'work' }), told)
  assert.deepEqual(live.rows.map(row => row.state), ['built', 'doing', 'todo'])
  assert.deepEqual([live.done, live.total, live.current.id], [1, 3, '2'])
  // Sem relato de tarefas, os critérios citados contam: parte pronta, depois feita e, com a prova, comprovada.
  const part = taskProgress(tasks, coverage({ 'R1.1': 'half', 'R1.2': 'work', 'R2.1': 'work' }))
  assert.deepEqual(part.rows.map(row => row.state), ['part', 'part', 'todo'])
  const done = { nodes: [node('implementar', 'done', { result: { tasks: [{ id: '1', state: 'done' }, { id: '2', state: 'doing' }] } })] }
  const proven = taskProgress(tasks, coverage({ 'R1.1': 'ok', 'R1.2': 'half', 'R2.1': 'ok' }, false), taskReports(done, {}))
  assert.deepEqual(proven.rows.map(row => row.state), ['ok', 'built', 'ok'])
  // Um relato "em curso" de quem já saiu não aponta tarefa da vez; um critério reprovado marca a tarefa.
  assert.equal(taskProgress(tasks, coverage({ 'R1.1': 'wait', 'R1.2': 'wait', 'R2.1': 'wait' }, false), taskReports(done, {})).current, null)
  assert.deepEqual(taskProgress(tasks, coverage({ 'R1.1': 'bad', 'R1.2': 'ok', 'R2.1': 'ok' }, false)).rows.map(row => row.state), ['bad', 'bad', 'ok'])
})

test('tarefas do plano no painel: a da vez aparece sob a frase do momento e a lista fica entre as etapas e os critérios', () => {
  const tasks = planTasks(plan, contract)
  const job = { id: 'e', state: 'running', createdAt: 1000, updatedAt: 23000, hasChat: true, version: 1, waves: [], events: [], decisions: [], contract, planTasks: tasks,
    request: { stage: 'entrega', title: 'x', repos: ['api'] },
    nodes: [{ ...node('inicio', 'done'), type: 'start', profileId: null }, { ...node('plano', 'done'), profileId: 'planner', access: 'read' },
      node('implementar', 'running', { repo: 'api', attempts: [{ id: 'a', state: 'running', start: 2000 }] }), { ...node('aceite', 'pending'), type: 'qa', profileId: 'qa-engineer' },
      { ...node('fim', 'pending'), type: 'finish', profileId: null }] }
  const html = monitor(job, '', '', () => '', () => '', false, '', { live: {}, liveTasks: { implementar: [{ id: '1', state: 'done' }, { id: '2', state: 'doing' }] } })
  assert.match(html, /class="ds-task" data-key="task-now-2"><i aria-hidden="true"><\/i>Tarefa 2 de 3 · Mover com git mv<\/span>/)
  assert.match(html, /<b>1 de 3 tarefas do plano<\/b>/)
  assert.deepEqual([...html.matchAll(/class="pl-row" data-key="task-(\d)" data-task="\d" data-state="(\w+)"/g)].map(m => m[1] + m[2]), ['1built', '2doing', '3todo'])
  // Ordem na tela: etapas da entrega, tarefas do plano e, por fim, os critérios.
  const at = key => html.indexOf(`data-key="${key}"`)
  assert.ok(at('tasks') > 0 && at('tasks') < at('plan') && at('plan') < at('pact'))
  // Recolhida, a lista guarda o título e a tarefa da vez.
  const closed = monitor(job, '', '', () => '', () => '', false, '', { liveTasks: { implementar: [{ id: '2', state: 'doing' }] }, planOpen: false })
  assert.match(closed, /data-act="plan" aria-expanded="false"/)
  assert.match(closed, /<ol inert>/)
  // Sem tarefas no plano, nada aparece; o texto do plano nunca vira HTML.
  assert.doesNotMatch(monitor({ ...job, planTasks: undefined }, '', '', () => '', () => '', false), /pl-todo|ds-task/)
  assert.doesNotMatch(planView(taskProgress([{ id: '1', title: '<img src=x>', criteria: ['<u>'] }], null)), /<img|<u>/)
})
