// Agente, modelo e esforço num só controle. Ao trocar o agente, a lista de
// modelos vem do Orca (`orca agent models`), com rótulo, modelo padrão e os
// esforços que cada modelo aceita. Sem resposta do Orca, oferece os modelos
// já usados na equipe e um campo para digitar o identificador.
import { agentEfforts, agentLabel, agentOptions, requiresModel } from './agents.mjs'
import { EFFORTS } from './profiles.mjs'
import { request } from './ui.mjs'
import { mark, t } from './i18n.mjs'

export const effortNames = { minimal: mark('Mínimo'), low: mark('Baixo'), medium: mark('Médio'), high: mark('Alto'),
  xhigh: mark('Muito alto'), max: mark('Máximo'), ultra: mark('Ultra') }
const effortTexts = {
  minimal: mark('Resposta quase imediata, com pouco raciocínio.'),
  low: mark('Rápido, para tarefas simples e mecânicas.'),
  medium: mark('Equilíbrio entre rapidez e profundidade.'),
  high: mark('Mais raciocínio, para tarefas complexas.'),
  xhigh: mark('Análise profunda. Demora mais.'),
  max: mark('Raciocínio máximo. Demora e consome mais.'),
  ultra: mark('Raciocínio máximo. Demora e consome mais.'),
}
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i])
const custom = ':custom'
const mainModels = 4
const agentButtons = 6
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
      resolved: typeof item.resolved === 'string' ? item.resolved : '',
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

// Separa os modelos principais dos demais: o padrão vem primeiro, e os apelidos de um
// modelo que já está na lista ficam por último. O escolhido nunca fica escondido.
export function splitModels(models, selected = '') {
  const ids = new Set(models.map(item => item.id))
  const alias = item => Boolean(item.resolved) && item.resolved !== item.id && ids.has(item.resolved)
  const direct = models.filter(item => !alias(item)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
  const rest = [...direct.slice(mainModels), ...models.filter(alias)]
  const main = direct.slice(0, mainModels)
  if (rest.length === 1) return { main: [...main, ...rest], more: [] }
  return { main: [...main, ...rest.filter(item => item.id === selected)], more: rest.filter(item => item.id !== selected) }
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
  let expanded = false
  const root = node('div', 'mp' + (compact ? ' mp-compact' : ''))
  const agentBox = node('div', 'mp-agents')
  const list = node('div', 'mp-models')
  list.setAttribute('role', 'radiogroup')
  list.setAttribute('aria-label', t('Modelo'))
  const note = node('p', 'mp-note')
  note.setAttribute('aria-live', 'polite')
  const customInput = node('input', 'mp-custom')
  customInput.dataset.mpCustom = ''
  customInput.maxLength = 100
  customInput.spellcheck = false
  customInput.autocomplete = 'off'
  customInput.placeholder = t('Identificador do modelo')
  customInput.setAttribute('aria-label', t('Identificador do modelo'))
  const level = node('b', 'mp-level')
  const track = node('div', 'mp-bars')
  track.setAttribute('role', 'radiogroup')
  track.setAttribute('aria-label', t('Esforço'))
  const effortText = node('p', 'mp-note')
  const label = (text, ...content) => node('div', 'mp-field', node('div', 'mp-label', text), ...content)
  root.append(label(t('Agente'), agentBox), label(t('Modelo'), node('div', 'mp-model-box', list, customInput, note)),
    node('div', 'mp-field', node('div', 'mp-label', t('Esforço'), level), track, effortText))

  const emit = () => onChange?.({ ...state })
  const current = () => models?.find(item => item.id === state.modelo)

  // Poucos agentes cabem em botões, a um toque. Muitos, ou o modo compacto, usam o menu.
  function drawAgents() {
    const options = agentOptions(agents, state.agente)
    if (compact || options.length > agentButtons) {
      const select = node('select', 'mp-select')
      select.dataset.mpAgent = ''
      select.setAttribute('aria-label', t('Agente'))
      select.append(...options.map(([value, text]) => new Option(text, value, false, value === state.agente)))
      agentBox.replaceChildren(select)
      return
    }
    // Blocos do mesmo tamanho, sem sobrar um sozinho na linha.
    agentBox.style.setProperty('--cols', String(options.length < 4 ? options.length : options.length === 4 ? 2 : 3))
    agentBox.setAttribute('role', 'radiogroup')
    agentBox.setAttribute('aria-label', t('Agente'))
    agentBox.replaceChildren(...options.map(([value, text]) => {
      const input = node('input')
      input.type = 'radio'
      input.name = id + '-agent'
      input.value = value
      input.checked = value === state.agente
      return node('label', 'mp-agent', input, node('span', '', text))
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
      list.replaceChildren(node('div', 'mp-main', ...[0, 1, 2, 3].map(index => {
        const ghost = node('span', 'mp-card mp-ghost')
        ghost.style.setProperty('--i', index)
        return ghost
      })))
      note.textContent = t('Buscando modelos de {agent} no Orca…', { agent: agentLabel(state.agente) })
      customInput.hidden = true
      return
    }
    const { main, more } = splitModels(models, typing ? '' : state.modelo)
    const labelOf = value => models.find(item => item.id === value)?.label ?? value
    let index = 0
    const card = item => {
      const alias = item.resolved && item.resolved !== item.id && models.some(other => other.id === item.resolved)
      // Alguns agentes repetem o nome no início da descrição.
      const description = item.description.startsWith(item.label + ' · ') ? item.description.slice(item.label.length + 3) : item.description
      const element = option(item.id, item.label, alias ? t('Acompanha a versão mais nova. Hoje, {model}.', { model: labelOf(item.resolved) }) : description,
        { badge: item.isDefault ? t('Padrão') : '', index: index++ })
      element.title = item.id
      return element
    }
    const other = () => option(custom, t('Outro modelo'), t('Digite o identificador'), { index: index++ })
    const cards = node('div', 'mp-main')
    const parts = [cards]
    if (!requiresModel(state.agente)) cards.append(option('', t('Padrão do agente'), t('O Orca usa o modelo configurado no agente.'), { index: index++ }))
    cards.append(...main.map(card))
    if (!more.length) cards.append(other())
    else {
      if (typing) expanded = true
      const rest = node('div', 'mp-rest', node('div', '', ...more.map(card), other()))
      const toggle = node('button', 'mp-more', t('Mais modelos'), node('small', '', String(more.length)))
      toggle.type = 'button'
      toggle.dataset.mpMore = ''
      const place = () => {
        toggle.setAttribute('aria-expanded', String(expanded))
        rest.classList.toggle('mp-open', expanded)
        rest.inert = !expanded
      }
      toggle.addEventListener('click', () => {
        expanded = !expanded
        place()
      })
      place()
      parts.push(toggle, rest)
    }
    list.replaceChildren(...parts)
    customInput.hidden = !typing
    if (typing && customInput.value !== state.modelo) customInput.value = state.modelo
    note.classList.toggle('mp-warn', failed)
    note.textContent = failed ? t('Não foi possível ler os modelos do Orca. Escolha um conhecido ou digite o identificador.')
      : !models.length ? t('O Orca não listou modelos para {agent}.', { agent: agentLabel(state.agente) }) : ''
  }

  function drawEfforts() {
    const choices = effortChoices(state.agente, current())
    const accepted = choices.includes(state.esforco)
    // Um esforço que o modelo não aceita fica visível até a pessoa escolher outro.
    const index = accepted ? choices.indexOf(state.esforco)
      : Math.max(0, choices.findLastIndex(value => EFFORTS.indexOf(value) <= EFFORTS.indexOf(state.esforco)))
    const name = Object.hasOwn(effortNames, state.esforco) ? t(effortNames[state.esforco]) : state.esforco || ''
    const known = [...track.querySelectorAll('input')].map(input => input.value)
    if (!same(known, choices)) track.replaceChildren(...choices.map((value, i) => {
      const input = node('input')
      input.type = 'radio'
      input.name = id + '-effort'
      input.value = value
      input.setAttribute('aria-label', Object.hasOwn(effortNames, value) ? t(effortNames[value]) : value)
      const bar = node('label', 'mp-bar', input, node('i'))
      bar.style.setProperty('--i', i)
      bar.style.setProperty('--h', String(choices.length > 1 ? i / (choices.length - 1) : 1))
      bar.title = input.getAttribute('aria-label')
      return bar
    }))
    ;[...track.children].forEach((bar, i) => {
      bar.classList.toggle('mp-on', i <= index)
      bar.firstChild.checked = accepted && i === index
    })
    level.textContent = name
    level.classList.toggle('mp-warn', !accepted)
    effortText.classList.toggle('mp-warn', !accepted)
    effortText.textContent = !accepted ? t('O modelo não aceita este esforço.')
      : Object.hasOwn(effortTexts, state.esforco) ? t(effortTexts[state.esforco]) : ''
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

  agentBox.addEventListener('change', event => {
    state.agente = event.target.value
    state.modelo = ''
    typing = false
    expanded = false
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
  track.addEventListener('change', event => {
    state.esforco = event.target.value
    drawEfforts()
    emit()
  })

  drawAgents()
  void load('')
  return root
}
