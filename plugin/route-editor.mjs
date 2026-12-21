import { executionGraph } from './execution-graph.mjs'
import { esc } from './ui.mjs'
import { conditionFields, defaultRoutes, maintenanceRoutes, nodeTypes, simulate, validateRoute } from './routes.mjs'
import { mark, t, tn } from './i18n.mjs'

const attrs = (key, matches) => matches ? ' ' + key : ''
const selected = (value, current) => attrs('selected', value === current)
const disabled = value => attrs('disabled', value)
const field = (name, content) => '<label><span>' + esc(name) + '</span>' +
  content.replace(/^<(input|select) /, '<$1 aria-label="' + esc(name) + '" ') + '</label>'
const button = (action, label, off = false, extra = '') => `<button type="button" data-route-action="${action}"${disabled(off)}${extra}>${esc(label)}</button>`
const option = (value, name, current, off = false) => `<option value="${esc(value)}"${selected(value, current)}${disabled(off)}>${esc(name)}</option>`
const comma = value => [...new Set(String(value).split(',').map(part => part.trim()).filter(Boolean))]
const levelNames = [mark('Consulta'), mark('Simples'), mark('Média'), mark('Complexa'), mark('Crítica')]
const stageNames = { consulta: mark('consulta'), plano: mark('plano'), entrega: mark('entrega') }
const statusLabels = {
  ready: mark('Pronta'), running: mark('Em execução'), completed: mark('Concluída'), approved: mark('Aprovada'),
  failed: mark('Falhou'), blocked: mark('Bloqueada'), waiting: mark('Aguardando'), pending: mark('Aguardando dependências'),
  done: mark('Concluída'), unknown: mark('Estado a confirmar'), stopping: mark('Interrompendo'), starting: mark('Iniciando'),
  decision: mark('Aguardando decisão'), cancelled: mark('Cancelada'),
}
const rows = values => values.map(value => '<li>' + esc(value) + '</li>').join('')
const meta = entry => {
  const type = nodeTypes[entry.type] ?? entry.type
  const status = statusLabels[entry.status] ?? statusLabels[entry.state]
  return [type !== entry.label ? (nodeTypes[entry.type] ? t(type) : type) : '', status && t(status)].filter(Boolean).map(esc).join(' · ')
}

function graphWaves(nodes, provided) {
  const remaining = new Map(nodes.map(entry => [entry.id, entry]))
  const waves = []
  for (const ids of provided ?? []) {
    const entries = ids.filter(id => remaining.has(id)).map(id => {
      const entry = remaining.get(id)
      remaining.delete(id)
      return entry
    })
    if (entries.length) waves.push(entries)
  }
  while (remaining.size) {
    let entries = [...remaining.values()].filter(entry => (entry.deps ?? []).every(dep => !remaining.has(dep)))
    if (!entries.length) entries = [...remaining.values()]
    waves.push(entries)
    for (const entry of entries) remaining.delete(entry.id)
  }
  return waves
}

export function renderGraph(host, { nodes = [], waves, onSelect, selectedId, label = t('Grafo da rota') } = {}) {
  const groups = graphWaves(nodes, waves)
  if (nodes.length && host.hasAttribute("data-execution-graph")) return executionGraph(host, groups, selectedId, onSelect)
  const cardWidth = 184
  const cardHeight = 72
  const spacingX = 42
  const spacingY = 20
  const margin = 12
  const width = Math.max(1, groups.length) * (cardWidth + spacingX) - spacingX + margin * 2
  const height = Math.max(1, ...groups.map(group => group.length)) * (cardHeight + spacingY) - spacingY + margin * 2
  const coordinates = new Map()
  const cards = groups.map((group, column) => group.map((entry, row) => {
    const x = margin + column * (cardWidth + spacingX)
    const y = margin + row * (cardHeight + spacingY)
    coordinates.set(entry.id, [x, y])
    const detail = meta(entry)
    return `<button type="button" class="route-card" data-graph-node="${esc(entry.id)}" aria-pressed="${entry.id === selectedId}"
      title="${esc(entry.label)}" style="--route-x:${x}px;--route-y:${y}px;--route-card-w:${cardWidth}px;--route-card-h:${cardHeight}px">
      ${detail ? '<small>' + detail + '</small>' : ''}<strong>${esc(entry.label)}</strong>
    </button>`
  }).join('')).join('')
  const paths = nodes.flatMap(entry => (entry.deps ?? []).map(dep => {
    if (!coordinates.has(dep) || !coordinates.has(entry.id)) return ''
    const [fromX, fromY] = coordinates.get(dep)
    const [toX, toY] = coordinates.get(entry.id)
    const startX = fromX + cardWidth
    const startY = fromY + cardHeight / 2
    const endY = toY + cardHeight / 2
    const offset = Math.max(12, Math.abs(toX - startX) / 2)
    return `<path d="M${startX} ${startY} C${startX + offset} ${startY} ${toX - offset} ${endY} ${toX} ${endY}"/>`
  })).join('')
  const ordered = groups.map((group, index) => `<li><small>${esc(t('Onda {n}', { n: index + 1 }))}</small>
    <ul>${group.map(entry => {
      const from = (entry.deps ?? []).map(id => nodes.find(candidate => candidate.id === id)?.label ?? id)
      const detail = meta(entry)
      return `<li><button type="button" data-graph-node="${esc(entry.id)}" aria-pressed="${entry.id === selectedId}">
        <strong>${esc(entry.label)}</strong>
        ${detail ? '<small>' + detail + '</small>' : ''}
        ${from.length ? '<small>' + esc(t('Após {steps}', { steps: from.join(', ') })) + '</small>' : ''}
      </button></li>`
    }).join('')}</ul></li>`).join('')

  host.innerHTML = `<div class="route-graph" role="group" aria-label="${esc(label)}">
    ${nodes.length ? `<div class="route-graph-toolbar" aria-label="${esc(t('Zoom do grafo'))}">
      <button type="button" aria-label="${esc(t('Reduzir zoom'))}" data-graph-zoom="out">−</button>
      <output aria-label="${esc(t('Zoom'))}">100%</output>
      <button type="button" aria-label="${esc(t('Ampliar zoom'))}" data-graph-zoom="in">+</button>
      <button type="button" data-graph-zoom="fit">${esc(t('Ajustar à largura'))}</button>
      <button type="button" data-graph-zoom="reset">100%</button>
    </div>
    <div class="route-graph-viewport" tabindex="0" aria-label="${esc(t('Área rolável do grafo'))}">
      <div class="route-graph-size"><div class="route-graph-stage" style="width:${width}px;height:${height}px">
        <svg aria-hidden="true" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${paths}</svg>
        ${cards}
      </div></div>
    </div>
    <ol class="route-graph-list" aria-label="${esc(t('Etapas por onda'))}">${ordered}</ol>` : '<p class="hint">' + esc(t('Nenhuma etapa para exibir.')) + '</p>'}
  </div>`

  const viewport = host.querySelector('.route-graph-viewport')
  const sized = host.querySelector('.route-graph-size')
  const stage = host.querySelector('.route-graph-stage')
  const output = host.querySelector('output')
  let scale = 1
  const zoom = next => {
    if (!stage) return
    scale = Math.min(1.8, Math.max(.05, next))
    sized.style.width = width * scale + 'px'
    sized.style.height = height * scale + 'px'
    stage.style.transform = 'scale(' + scale + ')'
    output.textContent = Math.round(scale * 100) + '%'
  }
  const fit = () => {
    if (viewport?.clientWidth) zoom(Math.min(1, viewport.clientWidth / width))
  }
  const select = id => {
    for (const target of host.querySelectorAll('[data-graph-node]')) {
      target.setAttribute('aria-pressed', String(target.dataset.graphNode === id))
    }
  }
  const handle = event => {
    const controls = event.target.closest('[data-graph-zoom]')
    switch (controls?.dataset.graphZoom) {
      case 'out': zoom(scale / 1.25); return
      case 'in': zoom(scale * 1.25); return
      case 'fit': fit(); return
      case 'reset': zoom(1); return
    }
    const selectedNode = event.target.closest('[data-graph-node]')
    if (!selectedNode) return
    const id = selectedNode.dataset.graphNode
    select(id)
    onSelect?.(id, nodes.find(entry => entry.id === id))
  }
  host.addEventListener('click', handle)
  zoom(1)
  // During execution the graph is frozen. Keep the existing viewport and zoom.
  const updateStates = next => {
    nodes = next
    const byId = new Map(next.map(node => [node.id, node]))
    for (const target of host.querySelectorAll('[data-graph-node]')) {
      const node = byId.get(target.dataset.graphNode)
      const label = target.querySelector('small')
      if (node && label && label.innerHTML !== meta(node)) label.innerHTML = meta(node)
    }
  }
  return { fit, zoom, select, updateStates, destroy: () => host.removeEventListener('click', handle) }
}

const snapshot = ({ id, name, level, maxParallel, nodes, corrections, evidence }) =>
  structuredClone({ id, name, level, maxParallel, nodes, corrections: corrections ?? [], ...(evidence ? { evidence } : {}) })
const hash = value => JSON.stringify(value)
const limitOf = level => level === 0 ? 1 : level < 3 ? 2 : 3
const newId = (prefix, used) => {
  let index = 1
  while (used.has(prefix + '-' + index)) index++
  return prefix + '-' + index
}

function changes(before, after) {
  const oldNodes = new Map(before.nodes.map(entry => [entry.id, entry]))
  const newNodes = new Map(after.nodes.map(entry => [entry.id, entry]))
  const result = []
  const level = value => levelNames[value] ? t(levelNames[value]) : value
  if (before.name !== after.name) result.push(t('Nome: {before} → {after}', { before: before.name, after: after.name }))
  if (before.level !== after.level) result.push(t('Nível: {before} → {after}', { before: level(before.level), after: level(after.level) }))
  if (before.maxParallel !== after.maxParallel) {
    result.push(t('Paralelismo: {before} → {after}', { before: before.maxParallel, after: after.maxParallel }))
  }
  if (hash(before.corrections ?? []) !== hash(after.corrections ?? [])) result.push(t('Regras de correção alteradas'))
  for (const entry of before.nodes) {
    if (!newNodes.has(entry.id)) result.push(t('Removida: {name}', { name: entry.label }))
  }
  for (const entry of after.nodes) {
    const old = oldNodes.get(entry.id)
    if (!old) result.push(t('Adicionada: {name}', { name: entry.label }))
    else {
      const fields = {
        label: mark('nome'), type: mark('tipo'), profileId: mark('perfil'), deps: mark('dependências'), when: mark('condições'),
        reads: mark('recursos de leitura'), writes: mark('recursos de escrita'), access: mark('acesso'), inputs: mark('entradas'),
        outputs: mark('resultados'), revisionFrom: mark('origem da revisão'), exclusive: mark('execução exclusiva'),
      }
      const changed = Object.keys(fields).filter(key => hash(old[key]) !== hash(entry[key]))
      if (changed.length) {
        const names = changed.map(key => t(fields[key])).join(', ')
        result.push(old.label === entry.label
          ? t('Alterada: {name} · {fields}', { name: entry.label, fields: names })
          : t('Alterada: {before} → {after} · {fields}', { before: old.label, after: entry.label, fields: names }))
      }
    }
  }
  const commonBefore = before.nodes.filter(entry => newNodes.has(entry.id)).map(entry => entry.id)
  const commonAfter = after.nodes.filter(entry => oldNodes.has(entry.id)).map(entry => entry.id)
  if (hash(commonBefore) !== hash(commonAfter)) result.push(t('Ordem de etapas alterada'))
  return result
}

function inspector(entry, route, profiles) {
  if (!entry) return '<p class="hint">' + esc(t('Selecione uma etapa para editar.')) + '</p>'
  const structural = ['approval', 'start', 'finish'].includes(entry.type)
  const revision = ['qa', 'review', 'design-review', 'verify'].includes(entry.type)
  const profile = profiles.find(value => value.id === entry.profileId)
  const choices = profile || !entry.profileId ? '' : option(entry.profileId, t('{id} (indisponível)', { id: entry.profileId }), entry.profileId)
  const text = (key, label, value) => field(label, `<input data-node-field="${key}" value="${esc(value)}" maxlength="500">`)
  const list = (key, label) => text(key, label, (entry[key] ?? []).join(', '))
  const deps = route.nodes.filter(node => node.id !== entry.id).map(node => `<label class="route-check">
    <input type="checkbox" data-node-dep="${esc(node.id)}"${attrs('checked', entry.deps.includes(node.id))}>
    ${esc(node.label)}
  </label>`).join('')

  return `<div class="route-inspector">
    <h3>${esc(t('Editar etapa'))}</h3>
    ${text('label', t('Nome'), entry.label)}
    ${field(t('Tipo'), `<select data-node-field="type">${Object.entries(nodeTypes).map(([id, name]) => option(id, t(name), entry.type)).join('')}</select>`)}
    ${structural ? '' : `
      ${field(t('Perfil'), `<select data-node-field="profileId">${option('', t('Selecione'), entry.profileId ?? '')}${choices}
        ${profiles.map(item => option(item.id, item.enabled ? item.nome ?? item.id : t('{name} (inativo)', { name: item.nome ?? item.id }), entry.profileId, item.enabled !== true)).join('')}
      </select>`)}
      ${profile ? `<p class="hint">${esc([profile.agente, profile.modelo, profile.esforco].filter(Boolean).join(' · '))}</p>` : ''}
      ${field(t('Acesso'), `<select data-node-field="access">${option('read', t('Leitura'), entry.access)}${option('write', t('Escrita'), entry.access)}</select>`)}
    `}
    ${revision ? field(t('Origem da revisão'), `<select data-node-field="revisionFrom">${option('', t('Selecione'), entry.revisionFrom ?? '')}
      ${route.nodes.filter(node => node.type === 'freeze-revision').map(node => option(node.id, node.label, entry.revisionFrom)).join('')}
    </select>`) : ''}
    <details open><summary>${esc(t('Dependências ({n})', { n: entry.deps.length }))}</summary>
      <div class="route-deps">${deps || '<p class="hint">' + esc(t('Nenhuma outra etapa.')) + '</p>'}</div>
    </details>
    <details><summary>${esc(t('Condições'))}</summary>
      <fieldset><legend>${esc(t('Quando executar'))}</legend>
        ${['consulta', 'plano', 'entrega'].map(stage => `<label class="route-check">
          <input type="checkbox" data-node-stage="${stage}"${attrs('checked', !entry.when?.stages || entry.when.stages.includes(stage))}> ${esc(t(stageNames[stage]))}
        </label>`).join('')}
      </fieldset>
      ${Object.entries(conditionFields).map(([key, label]) => field(t(label), `<select data-node-when="${key}">
        ${option('', t('Qualquer'), String(entry.when?.[key] ?? ''))}
        ${option('true', t('Sim'), String(entry.when?.[key] ?? ''))}
        ${option('false', t('Não'), String(entry.when?.[key] ?? ''))}
      </select>`)).join('')}
      ${field(t('Capacidade mínima'), `<select data-node-when="minCapacity">
        ${[1, 2, 3].map(limit => option(limit, limit, entry.when?.minCapacity ?? 1)).join('')}
      </select>`)}
    </details>
    <details><summary>${esc(t('Entradas, resultados e recursos'))}</summary>
      <p class="hint">${esc(t('Separe os nomes por vírgula. Use o mesmo nome de recurso para operações que precisam ser serializadas.'))}</p>
      ${list('inputs', t('Entradas'))}${list('outputs', t('Resultados'))}
      ${structural ? '' : list('reads', t('Recursos de leitura'))}
      ${entry.access === 'write' ? list('writes', t('Recursos de escrita')) : ''}
      <label class="route-check"><input type="checkbox" data-node-field="exclusive"${attrs('checked', entry.exclusive)}> ${esc(t('Executar sem etapas em paralelo'))}</label>
    </details>
    ${button('remove', t('Remover etapa'))}
  </div>`
}

function corrections(route) {
  const targets = (id, filter) => option('', t('Selecione'), id) + route.nodes.filter(filter).map(entry => option(entry.id, entry.label, id)).join('')
  return `<details class="route-box"><summary>${esc(t('Correções ({n})', { n: route.corrections.length }))}</summary>
    <p class="hint">${esc(t('Uma falha pode encaminhar a uma etapa anterior com limite explícito de tentativas.'))}</p>
    ${route.corrections.map((entry, index) => `<fieldset data-correction-index="${index}">
      <legend>${esc(entry.label || t('Correção'))}</legend>
      ${field(t('Nome'), `<input data-correction="label" value="${esc(entry.label)}" maxlength="160">`)}
      ${field(t('Após falha em'), `<select data-correction="from">${targets(entry.from, node => !['start', 'finish', 'approval'].includes(node.type))}</select>`)}
      ${field(t('Retornar a'), `<select data-correction="to">${targets(entry.to, node => node.id !== entry.from && !['start', 'finish', 'approval'].includes(node.type))}</select>`)}
      ${field(t('Máximo de tentativas'), `<select data-correction="maxAttempts">${option(1, 1, entry.maxAttempts)}${option(2, 2, entry.maxAttempts)}</select>`)}
      ${button('remove-correction', t('Remover correção'), false, ' data-index="' + index + '"')}
    </fieldset>`).join('')}
    ${button('add-correction', t('Adicionar correção'))}
  </details>`
}

export function mountRoutes(host, { domain, onSave, onExpand, getHostLimit } = {}) {
  let saved = domain?.routes?.length ? domain.routes : defaultRoutes()
  let profiles = domain?.profiles ?? []
  let routeId = saved[0].id
  let nodeId = ''
  let comparison = ''
  let simulation = false
  let scenario = { stage: 'entrega', capacity: 3, ux: false, designReview: false, docs: false, gap: false }
  let failedId = ''
  let result = null
  let feedback = ''
  let error = false
  let saving = false
  let disposed = false
  let graph
  let expanded
  let dragId
  const edits = new Map()
  const active = () => saved.find(route => route.id === routeId)
  const missingTemplates = () => maintenanceRoutes().filter(template => !saved.some(item => item.id === template.id))
  const editor = () => {
    const route = active()
    if (!edits.has(route.id)) edits.set(route.id, { value: snapshot(route.draft ?? route), past: [], next: [] })
    return edits.get(route.id)
  }
  const changed = () => hash(editor().value) !== hash(snapshot(active().draft ?? active()))
  const graphOptions = () => {
    const failure = result?.failures.find(entry => entry.nodeId === failedId)
    const nodes = result?.nodes ?? editor().value.nodes
    return {
      nodes: nodes.map(entry => ({
        ...entry, status: failure?.nodeId === entry.id ? 'failed' : failure?.blocked.includes(entry.id) ? 'blocked' : entry.status,
      })),
      waves: result?.waves, selectedId: nodeId, label: editor().value.name,
    }
  }
  const runSimulation = () => {
    const route = editor().value
    const capacity = Math.min(scenario.capacity, getHostLimit?.() ?? 3, domain?.settings?.parallel ?? 3,
      domain?.settings?.limits?.[route.level] ?? 3, route.maxParallel)
    result = simulate(route, { ...scenario, capacity, stage: route.level === 0 ? 'consulta' : scenario.stage, profiles })
    if (!result.failures.some(failure => failure.nodeId === failedId)) failedId = ''
  }
  const validationHTML = validation => validation.valid ? '' :
    '<ul class="route-issues" aria-label="' + esc(t('Impedimentos para publicar')) + '">' + rows(validation.issues) + '</ul>'

  function draw(focus) {
    if (disposed) return
    graph?.destroy()
    expanded?.destroy()
    const route = active()
    const edit = editor()
    const working = edit.value
    const entry = working.nodes.find(node => node.id === nodeId)
    const versions = route.history ?? []
    const compare = comparison === 'published' ? route : versions.find(version => String(version.version) === comparison)?.snapshot
    const delta = compare ? changes(compare, working) : []
    const validation = validateRoute(working, { profiles })
    const versionLabel = route.version ? t('Versão {n}', { n: route.version }) : t('Ainda sem versão publicada')
    const list = working.nodes.map((item, index) => `<li draggable="true" data-route-order="${esc(item.id)}">
      <button type="button" aria-pressed="${item.id === nodeId}" data-route-action="select-node" data-node-id="${esc(item.id)}">
        <span>${esc(item.label)}</span><small>${esc(nodeTypes[item.type] ? t(nodeTypes[item.type]) : '')}</small>
      </button>
      ${button('move-up', '↑', index === 0, ` data-node-id="${esc(item.id)}" aria-label="${esc(t('Subir {name}', { name: item.label }))}"`)}
      ${button('move-down', '↓', index === working.nodes.length - 1, ` data-node-id="${esc(item.id)}" aria-label="${esc(t('Descer {name}', { name: item.label }))}"`)}
    </li>`).join('')
    const failure = result?.failures.find(entry => entry.nodeId === failedId)
    const failureLabels = result ? new Map(result.nodes.map(item => [item.id, item.label])) : new Map()
    const simulationResult = result ? `
      <p class="hint">${esc(tn(result.waves.length, '{n} onda', '{n} ondas'))} · ${esc(tn(result.limit, 'Até {n} etapa em paralelo', 'Até {n} etapas em paralelo'))}</p>
      ${result.reclassify ? '<p class="hint">' + esc(t('Reclassifique a demanda depois de esclarecer a lacuna.')) + '</p>' : ''}
      ${result.issues.length ? '<ul class="route-issues">' + rows(result.issues) + '</ul>' : ''}
      ${result.conflicts.length ? '<h3>' + esc(t('Conflitos serializados')) + '</h3><ul class="route-conflicts">' + rows(result.conflicts.map(conflict =>
        conflict.nodes.map(id => failureLabels.get(id)).join(' / ') + ' · ' + conflict.resources.join(', '))) + '</ul>' : ''}
      ${field(t('Simular falha em'), `<select data-route-failure>${option('', t('Selecione uma etapa'), failedId)}
        ${result.failures.map(path => option(path.nodeId, failureLabels.get(path.nodeId), failedId)).join('')}
      </select>`)}
      ${failure ? `<p>${failure.recoveries.length ? failure.recoveries.map(path =>
        esc(tn(path.maxAttempts, 'Retorno a {name} · até {n} tentativa', 'Retorno a {name} · até {n} tentativas', { name: failureLabels.get(path.to) }))
      ).join('<br>') : esc(t('A rota fica bloqueada para intervenção.'))}</p>
      <p class="hint">${esc(t('Etapas bloqueadas: {steps}', { steps: failure.blocked.map(id => failureLabels.get(id)).join(', ') || t('nenhuma') }))}</p>` : ''}
    ` : ''
    host.innerHTML = `<section class="routes-view" aria-label="${esc(t('Rotas'))}">
      <div class="route-heading">
        <div><h1>${esc(t('Rotas'))}</h1><p class="hint">${esc(versionLabel)}${route.draft ? ' · ' + esc(t('Rascunho salvo')) : ''}${changed() ? ' · ' + esc(t('Alterações locais')) : ''}</p></div>
        <div class="route-actions">
          ${missingTemplates().length ? button('templates', t('Adicionar rotas de manutenção'), saving || !onSave) : ''}
          ${button('duplicate', t('Duplicar'), saving || !onSave)}
        </div>
      </div>
      <fieldset class="route-workspace"${disabled(saving)}>
        ${field(t('Rota'), `<select data-route-select>${saved.map(item => option(item.id, item.draft?.name ?? item.name, routeId)).join('')}</select>`)}
        <div class="route-actions">
          ${button('undo', t('Desfazer'), !edit.past.length)}
          ${button('redo', t('Refazer'), !edit.next.length)}
          ${button('toggle-simulation', simulation ? t('Voltar à edição') : t('Simular'))}
          ${button('expand', t('Expandir grafo'))}
        </div>
        ${simulation ? `<section class="route-box routes-simulation" aria-label="${esc(t('Simulação'))}">
          <h2>${esc(t('Simulação'))}</h2>
          <div class="route-settings">
            ${field(t('Etapa'), `<select data-route-scenario="stage"${disabled(working.level === 0)}>
              ${option('consulta', t('Consulta'), working.level === 0 ? 'consulta' : scenario.stage)}
              ${option('plano', t('Plano'), scenario.stage)}${option('entrega', t('Entrega'), scenario.stage)}
            </select>`)}
            ${field(t('Capacidade'), `<select data-route-scenario="capacity">${[1, 2, 3].map(value => option(value, value, scenario.capacity)).join('')}</select>`)}
          </div>
          ${Object.entries(conditionFields).map(([id, name]) => `
            <label class="route-check"><input type="checkbox" data-route-scenario="${id}"${attrs('checked', scenario[id])}> ${esc(t(name))}</label>
          `).join('')}
          ${simulationResult}
        </section>` : `<div class="route-settings">
          ${field(t('Nome da rota'), `<input data-route-field="name" value="${esc(working.name)}" maxlength="160">`)}
          ${field(t('Limite de paralelismo'), `<select data-route-field="maxParallel">${Array.from({ length: limitOf(working.level) },
            (_, i) => option(i + 1, i + 1, working.maxParallel)).join('')}</select>`)}
        </div>`}
        <div data-route-graph></div>
        ${simulation ? '' : `<div class="route-edit-body">
          <section class="route-box">
            <h2>${esc(t('Etapas'))}</h2>
            <ol class="route-order">${list}</ol>
            ${button('add', t('Adicionar etapa'), working.nodes.length >= 100)}
          </section>
          <section class="route-box">${inspector(entry, working, profiles)}</section>
        </div>
        ${corrections(working)}
        <details class="route-box" data-route-history${attrs('open', comparison)}>
          <summary>${esc(t('Versões'))}</summary>
          ${field(t('Comparar edição com'), `<select data-route-compare>${option('', t('Selecione uma versão'), comparison)}
            ${route.version ? option('published', t('Versão {n} · publicada', { n: route.version }), comparison) : ''}
            ${[...versions].reverse().map(item => option(String(item.version), t('Versão {n}', { n: item.version }), comparison)).join('')}
          </select>`)}
          ${compare ? (delta.length ? '<ul>' + rows(delta) + '</ul>' : '<p class="hint">' + esc(t('Sem diferenças.')) + '</p>') : ''}
          ${compare ? button('restore', t('Restaurar como rascunho')) : ''}
        </details>
        <div data-route-validation>${validationHTML(validation)}</div>
        <div class="route-actions">
          ${button('save', t('Salvar rascunho'), !onSave)}
          ${button('publish', t('Publicar versão'), !validation.valid || !onSave, ' class="route-publish"')}
        </div>`}
      </fieldset>
      <p class="${error ? 'route-error' : 'hint'}" data-route-feedback role="status">${esc(feedback)}</p>
      <dialog class="route-dialog">
        <div class="route-heading"><h2>${esc(working.name)}</h2>${button('close-expand', t('Fechar'))}</div>
        <div data-route-expanded></div>
      </dialog>
    </section>`
    graph = renderGraph(host.querySelector('[data-route-graph]'), { ...graphOptions(), onSelect: selectNode })
    focus?.()
  }

  function selectNode(id) {
    if (!editor().value.nodes.some(entry => entry.id === id)) return
    nodeId = id
    if (simulation) {
      failedId = id
      draw(() => host.querySelector('[data-route-failure]')?.focus())
    } else {
      draw(() => host.querySelector('[data-node-field="label"]')?.focus())
    }
  }

  function edit(mutator, { redraw = true, focus, group } = {}) {
    const state = editor()
    const before = snapshot(state.value)
    mutator(state.value)
    if (hash(before) === hash(state.value)) return
    if (!group || state.group !== group) {
      state.past.push(before)
      if (state.past.length > 40) state.past.shift()
    }
    state.group = group
    state.next = []
    result = null
    if (redraw) draw(focus)
    else {
      host.querySelector('[data-route-action="undo"]').disabled = false
      host.querySelector('[data-route-action="redo"]').disabled = true
      const validation = validateRoute(state.value, { profiles })
      host.querySelector('[data-route-validation]').innerHTML = validationHTML(validation)
      host.querySelector('[data-route-action="publish"]').disabled = !validation.valid || !onSave
    }
  }

  function move(id, position) {
    const nodes = editor().value.nodes
    const source = nodes.findIndex(item => item.id === id)
    if (source < 0 || position < 0 || position >= nodes.length) return
    edit(route => route.nodes.splice(position, 0, ...route.nodes.splice(source, 1)), {
      focus: () => [...host.querySelectorAll('[data-route-action="select-node"]')].find(control => control.dataset.nodeId === id)?.focus(),
    })
  }

  async function persist(next, id, message) {
    if (saving || !onSave) return
    saving = true
    feedback = t('Salvando…')
    error = false
    draw()
    try {
      const returned = await onSave(structuredClone(next))
      const data = returned?.domain ?? returned
      saved = data?.routes ?? next
      profiles = data?.profiles ?? profiles
      edits.delete(id)
      routeId = id
      feedback = message
    } catch (failure) {
      feedback = failure?.message ? t('A alteração não foi salva. {reason}', { reason: failure.message }) : t('A alteração não foi salva.')
      error = true
    } finally {
      saving = false
      draw()
    }
  }

  function action(event) {
    const control = event.target.closest('[data-route-action]')
    if (!control || control.disabled || saving) return
    const id = control.dataset.nodeId
    const route = active()
    const state = editor()
    const working = state.value
    let next
    switch (control.dataset.routeAction) {
      case 'select-node': selectNode(id); return
      case 'move-up': move(id, working.nodes.findIndex(item => item.id === id) - 1); return
      case 'move-down': move(id, working.nodes.findIndex(item => item.id === id) + 1); return
      case 'undo':
      case 'redo': {
        const undo = control.dataset.routeAction === 'undo'
        const source = undo ? state.past : state.next
        const other = undo ? state.next : state.past
        if (!source.length) return
        other.push(state.value)
        state.value = source.pop()
        state.group = null
        if (simulation) runSimulation()
        draw(() => host.querySelector('[data-route-action="' + control.dataset.routeAction + '"]')?.focus())
        return
      }
      case 'add': {
        nodeId = newId('etapa', new Set(working.nodes.map(entry => entry.id)))
        edit(value => {
          const end = value.nodes.find(item => item.type === 'finish')
          const previous = end?.deps ?? []
          const start = value.nodes.find(item => item.type === 'start')
          const deps = previous.length ? [...previous] : start ? [start.id] : []
          const entry = {
            id: nodeId, type: 'task', label: t('Nova etapa'), profileId: null, deps, access: 'read',
            when: {}, reads: [], writes: [], inputs: [], outputs: [],
          }
          if (end) {
            value.nodes.splice(value.nodes.indexOf(end), 0, entry)
            end.deps = [entry.id]
          } else value.nodes.push(entry)
        }, { focus: () => host.querySelector('[data-node-field="label"]')?.focus() })
        return
      }
      case 'remove': {
        const removed = working.nodes.find(entry => entry.id === nodeId)
        if (!removed) return
        const removedId = nodeId
        nodeId = ''
        edit(value => {
          value.nodes = value.nodes.filter(entry => entry.id !== removedId)
          for (const entry of value.nodes) {
            entry.deps = [...new Set(entry.deps.flatMap(dep => dep === removedId ? removed.deps : [dep]))]
            if (entry.revisionFrom === removedId) delete entry.revisionFrom
          }
          value.corrections = value.corrections.filter(item => item.from !== removedId && item.to !== removedId)
        }, { focus: () => host.querySelector('[data-route-action="add"]')?.focus() })
        return
      }
      case 'add-correction':
        edit(value => value.corrections.push({
          id: newId('correcao', new Set(value.corrections.map(item => item.id))),
          label: t('Nova correção'), from: '', to: '', maxAttempts: 1,
        }), { focus: () => {
          const details = host.querySelector('fieldset[data-correction-index]:last-of-type')?.closest('details')
          if (details) details.open = true
          details?.querySelector('fieldset[data-correction-index]:last-of-type input')?.focus()
        } })
        return
      case 'remove-correction':
        edit(value => value.corrections.splice(Number(control.dataset.index), 1))
        return
      case 'toggle-simulation':
        simulation = !simulation
        failedId = ''
        if (simulation) runSimulation()
        else result = null
        draw(() => host.querySelector('[data-route-action="toggle-simulation"]')?.focus())
        return
      case 'expand': {
        const data = graphOptions()
        if (onExpand) onExpand(data)
        else {
          const dialog = host.querySelector('dialog')
          dialog.showModal()
          expanded?.destroy()
          expanded = renderGraph(dialog.querySelector('[data-route-expanded]'), { ...data, onSelect: id => {
            dialog.close()
            selectNode(id)
          } })
        }
        return
      }
      case 'close-expand': host.querySelector('dialog')?.close(); return
      case 'templates': {
        // Domínios anteriores recebem os modelos como rascunho, para publicar com os perfis atuais.
        const added = missingTemplates().map(template => ({ ...template, version: 0, history: [], draft: snapshot(template) }))
        if (!added.length) return
        simulation = false
        result = null
        return persist([...saved, ...added], added[0].id, t('Rotas de manutenção salvas como rascunho. Revise e publique cada uma.'))
      }
      case 'duplicate': {
        const newRoute = newId(route.id.slice(0, 75) + '-copia', new Set(saved.map(item => item.id)))
        const draft = { ...snapshot(working), id: newRoute, name: t('{name} (cópia)', { name: working.name }) }
        const base = { ...snapshot(route), id: newRoute, name: draft.name }
        simulation = false
        result = null
        return persist([...saved, { ...base, version: 0, history: [], draft }], newRoute, t('Cópia salva como rascunho.'))
      }
      case 'restore': {
        const version = comparison === 'published' ? route : route.history?.find(item => String(item.version) === comparison)?.snapshot
        if (!version) return
        comparison = ''
        const restored = snapshot(version)
        edit(value => Object.assign(value, restored))
        return persist(saved.map(item => item.id === routeId ? { ...item, draft: restored } : item), routeId, t('Versão restaurada como rascunho.'))
      }
      case 'save':
        next = { ...route, draft: snapshot(working) }
        return persist(saved.map(item => item.id === routeId ? next : item), routeId, t('Rascunho salvo.'))
      case 'publish': {
        if (!validateRoute(working, { profiles }).valid) return
        const history = [...(route.history ?? [])]
        if (route.version) history.push({ version: route.version, publishedAt: route.publishedAt ?? null, snapshot: snapshot(route) })
        next = { ...snapshot(working), version: (route.version ?? 0) + 1, history, draft: null, publishedAt: new Date().toISOString() }
        return persist(saved.map(item => item.id === routeId ? next : item), routeId, t('Versão {n} publicada.', { n: next.version }))
      }
    }
  }

  function fieldChange(event) {
    if (saving) return
    const target = event.target
    if (target.type === 'text') return
    const data = target.dataset
    const focus = () => {
      const attr = [...target.attributes].find(value => value.name.startsWith('data-'))
      if (!attr) return
      const index = target.closest('[data-correction-index]')?.dataset.correctionIndex
      const scope = index === undefined ? host : host.querySelector('[data-correction-index="' + index + '"]')
      const same = [...(scope?.querySelectorAll('[' + attr.name + ']') ?? [])].find(value => value.getAttribute(attr.name) === attr.value)
      if (same) {
        const details = same.closest('details')
        if (details) details.open = true
        same.focus()
      }
    }
    if (Object.hasOwn(data, 'routeSelect')) {
      routeId = target.value
      nodeId = ''
      comparison = ''
      failedId = ''
      feedback = ''
      if (simulation) runSimulation()
      draw(focus)
    } else if (Object.hasOwn(data, 'routeCompare')) {
      comparison = target.value
      draw(focus)
    } else if (Object.hasOwn(data, 'routeFailure')) {
      failedId = target.value
      draw(focus)
    } else if (data.routeScenario) {
      const key = data.routeScenario
      scenario = { ...scenario, [key]: target.type === 'checkbox' ? target.checked : key === 'capacity' ? Number(target.value) : target.value }
      runSimulation()
      draw(focus)
    } else if (data.routeField) {
      edit(value => { value[data.routeField] = target.type === 'select-one' ? Number(target.value) : target.value }, { focus })
    } else if (data.correction) {
      const index = Number(target.closest('[data-correction-index]').dataset.correctionIndex)
      edit(value => {
        value.corrections[index][data.correction] = data.correction === 'maxAttempts' ? Number(target.value) : target.value
      }, { focus })
    } else if (data.nodeField || data.nodeDep || data.nodeWhen || data.nodeStage) {
      edit(value => {
        const entry = value.nodes.find(item => item.id === nodeId)
        if (!entry) return
        entry.when ??= {}
        if (data.nodeDep) {
          entry.deps = target.checked ? [...entry.deps, data.nodeDep] : entry.deps.filter(id => id !== data.nodeDep)
        } else if (data.nodeWhen) {
          if (!target.value || (data.nodeWhen === 'minCapacity' && target.value === '1')) delete entry.when[data.nodeWhen]
          else entry.when[data.nodeWhen] = data.nodeWhen === 'minCapacity' ? Number(target.value) : target.value === 'true'
        } else if (data.nodeStage) {
          entry.when.stages = [...target.closest('fieldset').querySelectorAll('[data-node-stage]:checked')].map(item => item.dataset.nodeStage)
          if (entry.when.stages.length === 3) delete entry.when.stages
        } else {
          const key = data.nodeField
          const list = ['reads', 'writes', 'inputs', 'outputs'].includes(key)
          entry[key] = target.type === 'checkbox' ? target.checked : list ? comma(target.value) : target.value
          if (key === 'type' && ['start', 'finish', 'approval'].includes(entry.type)) {
            entry.profileId = null
            entry.access = 'none'
            entry.reads = []
          } else if (key === 'type' && entry.access === 'none') {
            entry.access = 'read'
          }
          if (entry.access !== 'write') entry.writes = []
        }
      }, { focus })
    }
  }

  function textInput(event) {
    const target = event.target
    if (target.type !== 'text' || saving) return
    const data = target.dataset
    if (data.routeField === 'name') {
      edit(value => { value.name = target.value }, { redraw: false, group: 'nome' })
    } else if (data.nodeField) {
      const key = data.nodeField
      const list = ['reads', 'writes', 'inputs', 'outputs'].includes(key)
      edit(value => {
        const entry = value.nodes.find(item => item.id === nodeId)
        if (entry) entry[key] = list ? comma(target.value) : target.value
      }, { redraw: false, group: nodeId + '-' + key })
      if (key === 'label') {
        const controls = [...host.querySelectorAll('[data-node-id]')].filter(item => item.dataset.nodeId === nodeId)
        for (const control of controls) {
          if (control.dataset.routeAction === 'select-node') control.querySelector('span').textContent = target.value
          if (control.dataset.routeAction === 'move-up') control.setAttribute('aria-label', t('Subir {name}', { name: target.value }))
          if (control.dataset.routeAction === 'move-down') control.setAttribute('aria-label', t('Descer {name}', { name: target.value }))
        }
        for (const control of host.querySelectorAll('[data-graph-node]')) {
          if (control.dataset.graphNode !== nodeId) continue
          control.querySelector('strong').textContent = target.value
          control.title = target.value
        }
      }
    } else if (data.correction === 'label') {
      const index = Number(target.closest('[data-correction-index]').dataset.correctionIndex)
      edit(value => { value.corrections[index].label = target.value }, { redraw: false, group: 'correcao-' + index })
    }
  }

  function endTextEdit(event) {
    if (event.target.type === 'text') editor().group = null
  }

  function dragStart(event) {
    const row = event.target.closest('[data-route-order]')
    if (!row || saving) return
    dragId = row.dataset.routeOrder
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', dragId)
  }
  function dragOver(event) {
    if (dragId && event.target.closest('[data-route-order]')) event.preventDefault()
  }
  function drop(event) {
    const row = event.target.closest('[data-route-order]')
    if (!dragId || !row || saving) return
    event.preventDefault()
    move(dragId, editor().value.nodes.findIndex(entry => entry.id === row.dataset.routeOrder))
    dragId = undefined
  }
  function dragEnd() { dragId = undefined }
  const handlers = {
    click: action, change: fieldChange, input: textInput, focusout: endTextEdit,
    dragstart: dragStart, dragover: dragOver, drop, dragend: dragEnd,
  }
  for (const [name, handler] of Object.entries(handlers)) host.addEventListener(name, handler)
  draw()
  return {
    update(nextDomain) {
      for (const [id, state] of edits) {
        const previous = saved.find(route => route.id === id)
        if (!previous || hash(state.value) === hash(snapshot(previous.draft ?? previous))) edits.delete(id)
      }
      saved = nextDomain?.routes?.length ? nextDomain.routes : defaultRoutes()
      profiles = nextDomain?.profiles ?? []
      if (!active()) routeId = saved[0].id
      if (simulation) runSimulation()
      draw()
    },
    destroy() {
      disposed = true
      graph?.destroy()
      expanded?.destroy()
      for (const [name, handler] of Object.entries(handlers)) host.removeEventListener(name, handler)
      host.replaceChildren()
    },
  }
}
