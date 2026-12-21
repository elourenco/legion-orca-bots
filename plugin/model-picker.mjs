// Agente, modelo e esforço num só controle. Ao trocar o agente, a lista de
// modelos vem do Orca (`orca agent models`), com rótulo, modelo padrão e os
// esforços que cada modelo aceita. Sem resposta do Orca, oferece os modelos
// já usados na equipe e um campo para digitar o identificador.
import { agentEfforts, agentLabel, agentOptions, requiresModel } from './agents.mjs'
import { EFFORTS } from './profiles.mjs'
import { request } from './ui.mjs'
import { mark, t } from './i18n.mjs'

const effortNames = { minimal: mark('Mínimo'), low: mark('Baixo'), medium: mark('Médio'), high: mark('Alto'),
  xhigh: mark('Muito alto'), max: mark('Máximo'), ultra: mark('Ultra') }
const custom = ':custom'
const cache = new Map()
let sequence = 0

function normalize(rows) {
  if (!Array.isArray(rows)) return []
  const seen = new Set()
  return rows.flatMap(row => {
    const item = typeof row === 'string' ? { id: row } : row
    const id = typeof item?.id === 'string' ? item.id : ''
    if (!id || seen.has(id)) return []
    seen.add(id)
    const efforts = (Array.isArray(item.efforts) ? item.efforts : [])
      .map(value => typeof value === 'string' ? value : value?.value).filter(value => EFFORTS.includes(value))
    return [{
      id,
      label: typeof item.label === 'string' && item.label ? item.label : id,
      description: typeof item.description === 'string' ? item.description : '',
      isDefault: item.isDefault === true,
      efforts,
      defaultEffort: EFFORTS.includes(item.defaultEffort) ? item.defaultEffort : '',
    }]
  })
}

// Uma consulta por agente durante a sessão do painel; uma falha libera nova tentativa.
export function providerModels(agent) {
  if (!cache.has(agent)) {
    const pending = request('providerModels', { agent }).then(normalize)
    pending.catch(() => cache.delete(agent))
    cache.set(agent, pending)
  }
  return cache.get(agent)
}

export function clearModelCache() { cache.clear() }

function node(tag, className, ...children) {
  const element = document.createElement(tag)
  if (className) element.className = className
  element.append(...children.filter(child => child != null && child !== false && child !== ''))
  return element
}

// Esforços oferecidos: os do modelo no Orca; sem essa informação, os do agente.
export function effortChoices(agent, model) {
  const listed = model?.efforts?.length ? model.efforts : agentEfforts(agent)?.filter(value => EFFORTS.includes(value))
  return listed?.length ? [...listed] : [...EFFORTS]
}

// Escolhe o esforço depois de uma troca: mantém o atual se o modelo aceitar.
export function fitEffort(current, choices, preferred) {
  if (choices.includes(current)) return current
  if (preferred && choices.includes(preferred)) return preferred
  return choices.includes('medium') ? 'medium' : choices[0]
}

export function modelPicker({ agents = [], known = {}, value, onChange, compact = false }) {
  const id = 'mp' + ++sequence
  const state = { agente: value.agente, modelo: value.modelo ?? '', esforco: value.esforco }
  let models = null
  let failed = false
  let typing = false
  let generation = 0
  const root = node('div', 'mp' + (compact ? ' mp-compact' : ''))
  const agentSelect = node('select', 'mp-select')
  agentSelect.dataset.mpAgent = ''
  agentSelect.setAttribute('aria-label', t('Agente'))
  const list = node('div', 'mp-models')
  list.setAttribute('role', 'radiogroup')
  list.setAttribute('aria-label', t('Modelo'))
  const note = node('p', 'mp-note')
  note.setAttribute('aria-live', 'polite')
  const efforts = node('div', 'mp-efforts')
  efforts.setAttribute('role', 'radiogroup')
  efforts.setAttribute('aria-label', t('Esforço'))
  const customInput = node('input', 'mp-custom')
  customInput.dataset.mpCustom = ''
  customInput.maxLength = 100
  customInput.spellcheck = false
  customInput.autocomplete = 'off'
  customInput.placeholder = t('Identificador do modelo')
  customInput.setAttribute('aria-label', t('Identificador do modelo'))
  const label = (text, control) => node('div', 'mp-field', node('span', 'mp-label', text), control)
  root.append(label(t('Agente'), agentSelect), label(t('Modelo'), node('div', 'mp-model-box', list, customInput, note)),
    label(t('Esforço'), efforts))

  const emit = () => onChange?.({ ...state })
  const current = () => models?.find(item => item.id === state.modelo)

  function drawAgents() {
    agentSelect.replaceChildren(...agentOptions(agents, state.agente).map(([value, text]) => {
      const option = new Option(text, value)
      option.selected = value === state.agente
      return option
    }))
  }

  function option(value, title, detail, { badge = '', index = 0 } = {}) {
    const input = node('input')
    input.type = 'radio'
    input.name = id + '-model'
    input.value = value
    input.checked = value === custom ? typing : !typing && value === state.modelo
    const card = node('label', 'mp-card', input,
      node('span', 'mp-card-text', node('b', '', title, badge && node('small', 'mp-badge', badge)),
        detail && node('small', '', detail)),
      node('span', 'mp-tick'))
    card.style.setProperty('--i', index)
    return card
  }

  function drawModels() {
    if (!models) {
      list.replaceChildren(...[0, 1, 2].map(index => {
        const ghost = node('span', 'mp-card mp-ghost')
        ghost.style.setProperty('--i', index)
        return ghost
      }))
      note.textContent = t('Buscando modelos de {agent} no Orca…', { agent: agentLabel(state.agente) })
      customInput.hidden = true
      return
    }
    const cards = []
    if (!requiresModel(state.agente)) cards.push(option('', t('Padrão do agente'), t('O Orca usa o modelo configurado no agente.')))
    for (const item of models) {
      cards.push(option(item.id, item.label, item.label === item.id ? item.description : [item.id, item.description].filter(Boolean).join(' · '),
        { badge: item.isDefault ? t('Padrão') : '', index: cards.length }))
    }
    cards.push(option(custom, t('Outro modelo'), t('Digite o identificador'), { index: cards.length }))
    list.replaceChildren(...cards)
    list.classList.toggle('mp-scroll', cards.length > 5)
    customInput.hidden = !typing
    if (typing && customInput.value !== state.modelo) customInput.value = state.modelo
    note.classList.toggle('mp-warn', failed)
    note.textContent = failed ? t('Não foi possível ler os modelos do Orca. Escolha um conhecido ou digite o identificador.')
      : !models.length ? t('O Orca não listou modelos para {agent}.', { agent: agentLabel(state.agente) }) : ''
  }

  // Medidor sob as pílulas: cresce conforme o esforço escolhido.
  function level(offered = [...efforts.querySelectorAll('input')].map(input => input.value)) {
    const index = offered.indexOf(state.esforco)
    efforts.style.setProperty('--level', offered.length ? String((index + 1) / offered.length) : '0')
  }

  function drawEfforts() {
    const choices = effortChoices(state.agente, current())
    const offered = choices.includes(state.esforco) ? choices : [...choices, state.esforco].filter(Boolean)
    level(offered)
    efforts.replaceChildren(...offered.map((value, index) => {
      const input = node('input')
      input.type = 'radio'
      input.name = id + '-effort'
      input.value = value
      input.checked = value === state.esforco
      const item = node('label', 'mp-pill' + (choices.includes(value) ? '' : ' mp-off'), input,
        node('span', '', Object.hasOwn(effortNames, value) ? t(effortNames[value]) : value))
      item.style.setProperty('--i', index)
      if (!choices.includes(value)) item.title = t('O modelo não aceita este esforço.')
      return item
    }))
  }

  // Ajusta modelo e esforço só depois de uma troca feita pela pessoa.
  function settle(changed) {
    if (!models) return
    if (changed === 'agent' && !typing) {
      const preferred = models.find(item => item.isDefault) ?? models[0]
      if (!state.modelo && preferred && requiresModel(state.agente)) state.modelo = preferred.id
    }
    if (changed) state.esforco = fitEffort(state.esforco, effortChoices(state.agente, current()), current()?.defaultEffort)
  }

  async function load(changed) {
    const ticket = ++generation
    models = null
    failed = false
    drawModels()
    drawEfforts()
    let rows
    try {
      rows = await providerModels(state.agente)
    } catch {
      rows = null
    }
    if (ticket !== generation) return
    failed = rows === null
    models = rows ?? (known[state.agente] ?? []).map(item => normalize([item])[0]).filter(Boolean)
    typing = Boolean(state.modelo) && !models.some(item => item.id === state.modelo)
    settle(changed)
    drawModels()
    drawEfforts()
    if (changed) emit()
  }

  agentSelect.addEventListener('change', () => {
    state.agente = agentSelect.value
    state.modelo = ''
    typing = false
    customInput.value = ''
    emit()
    void load('agent')
  })
  list.addEventListener('change', event => {
    const input = event.target
    if (input.name !== id + '-model') return
    typing = input.value === custom
    if (!typing) state.modelo = input.value
    else state.modelo = customInput.value.trim()
    customInput.hidden = !typing
    if (typing) customInput.focus()
    state.esforco = fitEffort(state.esforco, effortChoices(state.agente, current()), current()?.defaultEffort)
    drawEfforts()
    emit()
  })
  customInput.addEventListener('input', () => {
    state.modelo = customInput.value.trim()
    emit()
  })
  efforts.addEventListener('change', event => {
    if (event.target.name !== id + '-effort') return
    state.esforco = event.target.value
    level()
    emit()
  })

  drawAgents()
  void load('')
  return root
}
