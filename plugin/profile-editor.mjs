import { agentLabel } from './agents.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'
import { esc } from './ui.mjs'
import { avatarMarkup, diagramMarkup, extraProfiles, roleButton } from './team-diagram.mjs'
import { modelPicker } from './model-picker.mjs'
import { botIntegrations, integrationDetail, mergeIntegrations } from './mcp-list.mjs'
import { LIMITS, containsCredential, defaultProfiles, isCatalogName, isProfileId,
  newProfile, profileForExport, profileMcpNotice, validateDraftProfiles, validateProfiles, validateSkillMarkdown } from './profiles.mjs'

const views = [
  ['profiles', mark('Perfis')],
  ['skills', mark('Biblioteca')],
  ['integrations', mark('Integrações')],
]
const fieldNames = { nome: mark('Nome'), funcao: mark('Função'), avatar: mark('Ícone'), agente: mark('Agente'), modelo: mark('Modelo'),
  esforco: mark('Esforço'), alternativas: mark('Alternativas'), soul: mark('Instruções'), skills: mark('Skills'), mcp: mark('MCPs'),
  github_toolsets: mark('Toolsets do GitHub'), tools: mark('Ferramentas'), permissions: mark('Permissões'),
  communication: mark('Comunicação'), memory: mark('Memória'), enabled: mark('Ativação') }
const probeStatus = { operational: mark('Operacional'), available: mark('Disponível'), unavailable: mark('Indisponível'), unknown: mark('Sem confirmação'),
  error: mark('Falha no teste') }
const catalogStatus = { available: mark('Disponível'), unavailable: mark('Indisponível'), missing: mark('Ausente'),
  unknown: mark('Sem confirmação'), invalid: mark('Inválida'), unverified: mark('Sem confirmação') }

function el(tag, className, ...children) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children.filter(child => child != null && child !== false))
  return node
}

function button(label, act, { kind = '', disabled = false } = {}) {
  const node = el('button', 'lp-button ' + kind, label)
  node.type = 'button'
  node.disabled = disabled
  node.addEventListener('click', act)
  return node
}

function buttons(...children) { return el('div', 'lp-actions', ...children) }
function hint(text) { return el('p', 'lp-hint', text) }
function notify(text = '') {
  const node = el('p', 'lp-notice', text)
  node.setAttribute('role', 'status')
  return node
}

function choice(value, options, change, label) {
  const select = el('select', 'lp-control')
  if (label) select.setAttribute('aria-label', label)
  for (const [id, name] of options) {
    const option = el('option', '', name)
    option.value = id
    select.append(option)
  }
  select.value = value
  select.addEventListener('change', () => change(select.value))
  return select
}

function input(value, change, { multiline = false, maxlength = 160, rows = 3, placeholder, type = 'text' } = {}) {
  const node = el(multiline ? 'textarea' : 'input', 'lp-control')
  if (multiline) node.rows = rows
  else node.type = type
  node.maxLength = maxlength
  node.value = value ?? ''
  if (placeholder) node.placeholder = placeholder
  node.addEventListener('input', () => change(node.value))
  return node
}

function field(label, node, help) {
  return el('label', 'lp-field', el('span', '', label), node, help && hint(help))
}

function toggle(label, checked, change, disabled = false) {
  const node = el('input')
  node.type = 'checkbox'
  node.checked = checked
  node.disabled = disabled
  node.addEventListener('change', () => change(node.checked))
  return el('label', 'lp-check', node, el('span', '', label))
}

function fold(title, ...content) {
  return el('details', 'lp-fold', el('summary', '', title), el('div', 'lp-fold-body', ...content))
}

function narrowText(value, max = 240) {
  return typeof value === 'string' && !containsCredential(value) ? value.slice(0, max) : ''
}

function entriesByName(entries = []) {
  return new Map(entries.filter(item => isCatalogName(item?.name)).map(item => [item.name, item]))
}

function withReferences(catalog, profiles, field, missing = 'unknown') {
  const entries = entriesByName(catalog)
  for (const profile of profiles) {
    for (const name of profile[field] ?? []) {
      if (!entries.has(name)) entries.set(name, { name, status: missing })
    }
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, localeTag()))
}

function tag(text, tone = '') {
  return el('span', 'lp-tag ' + tone, text)
}

function statusText(status) {
  return t(Object.hasOwn(catalogStatus, status) ? catalogStatus[status] : catalogStatus.unknown)
}

function updateEntry(entries, item) {
  const index = entries.findIndex(entry => entry.id === item.id)
  return index === -1 ? [...entries, item] : entries.map((entry, i) => i === index ? item : entry)
}

function nonEmptyLines(value) {
  return [...new Set(value.split('\n').map(line => line.trim()).filter(Boolean))]
}

function displayText(value) {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? ''
}

function compare(before, after) {
  const previous = displayText(before)
  const proposed = displayText(after)
  const left = previous.split('\n')
  const right = proposed.split('\n')
  let leading = 0
  while (leading < left.length && leading < right.length && left[leading] === right[leading]) leading++
  let trailing = 0
  while (trailing < left.length - leading && trailing < right.length - leading &&
    left[left.length - 1 - trailing] === right[right.length - 1 - trailing]) trailing++
  if (previous === proposed) return hint(t('Conteúdo igual à versão atual.'))
  const context = Math.max(0, leading - 2)
  const pane = (lines, title, tone, empty) => el('div', 'lp-diff-pane ' + tone, el('strong', '', title),
    el('pre', '', (context ? '…\n' : '') + (lines.slice(context, lines.length - Math.max(0, trailing - 2))
      .join('\n') || empty) + (trailing > 2 ? '\n…' : '')))
  return el('div', 'lp-diff',
    pane(left, t('Versão atual'), 'lp-minus', t('Sem conteúdo')),
    pane(right, t('Versão proposta'), 'lp-plus', t('Sem conteúdo')))
}

function exportFile(payload) {
  const file = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = el('a')
  link.href = url
  link.download = payload.profile.id + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function mountProfiles(host, { domain, roles = [], skills = [], integrations = [], versions = [],
  section, models = {}, agents = [], integrationsFailed = false, loadBotIntegrations, onSave, onDiagnose, onSkill, onSkillRead, onProbe, onExport = exportFile, onRoutes }) {
  let current = domain
  let area = views.some(([id]) => id === section) ? section : 'profiles'
  // A aba abre com a equipe inteira à vista; tocar num perfil abre o editor.
  let selected = null
  let editorTab = 'model'
  let settled = false
  let selectedSkill = ''
  let creating = false
  let beforeSave = false
  let savedHistory = [...versions]
  const edits = new Map()
  const probeResults = new Map()
  const pendingProbes = new Set()
  const skillContents = new Map()
  const openDetails = new Set()
  const status = notify()
  const stage = el('div', 'lp-stage')
  const shell = el('div', 'legion-profiles')
  host.replaceChildren(shell)

  const profiles = () => current.profiles ?? defaultProfiles(roles)
  const drafts = () => current.draftProfiles ?? []
  const listed = () => {
    const roster = new Map(profiles().map(item => [item.id, item]))
    for (const item of [...drafts(), ...edits.values()]) {
      if (!roster.has(item.id)) roster.set(item.id, item)
    }
    return [...roster.values()].sort((a, b) => Number(b.id === 'orchestrator') - Number(a.id === 'orchestrator'))
  }
  const pending = id => edits.get(id) ?? drafts().find(item => item.id === id)
  const allReferences = () => [...profiles(), ...drafts(), ...edits.values()]
  const skillCatalog = () => {
    const catalog = entriesByName(skills)
    for (const name of Object.keys(current.skillOverrides ?? {})) {
      if (isCatalogName(name)) catalog.set(name, { ...catalog.get(name), name,
        status: validateSkillMarkdown(current.skillOverrides[name]) ? 'invalid' : 'available', override: true })
    }
    return withReferences([...catalog.values()], allReferences(), 'skills', 'missing')
  }
  const fromBot = botIntegrations(loadBotIntegrations, () => {
    if (shell.parentNode === host && editorTab === 'mcp') refreshMcp?.()
  })
  let refreshMcp = null
  const integrationText = (item, lead) => integrationDetail(item.source ? item : null,
    { lead, failed: integrationsFailed || fromBot.pending() })
  const integrationCatalog = () => withReferences(mergeIntegrations(integrations, fromBot.state.items), allReferences(), 'mcp')

  function setStatus(message = '', tone = '') {
    status.className = 'lp-notice ' + tone
    status.textContent = message
  }

  function go(next) {
    area = next
    render()
  }

  function replaceDomain(response) {
    const next = response?.domain ?? response
    if (!next || next.id !== current.id || !Array.isArray(next.profiles)) {
      throw new Error('Resposta de gravação inválida')
    }
    savedHistory = [{ revision: current.revision, profiles: current.profiles, updatedAt: current.updatedAt },
      ...savedHistory.filter(version => version.revision !== current.revision)]
    current = next
    probeResults.clear()
  }

  async function save(profile, draft) {
    if (beforeSave || !onSave) return
    const nextProfiles = draft ? profiles() : updateEntry(profiles(), profile)
    const nextDrafts = draft ? updateEntry(drafts(), profile) : drafts().filter(item => item.id !== profile.id)
    const issues = [...validateProfiles(nextProfiles), ...validateDraftProfiles(nextDrafts, nextProfiles)]
    if (issues.length) {
      setStatus(issues.slice(0, 4).join('\n'), 'lp-warn')
      return
    }
    beforeSave = true
    setStatus(draft ? t('Salvando rascunho…') : t('Salvando perfil…'))
    stage.inert = true
    stage.setAttribute('aria-busy', 'true')
    try {
      replaceDomain(await onSave({ profiles: nextProfiles, draftProfiles: nextDrafts, revision: current.revision }))
      edits.delete(profile.id)
      if (draft && creating) creating = false
      selected = profile.id
      setStatus(draft ? t('Rascunho salvo. A versão em uso foi preservada.') : t('Perfil salvo.'), 'lp-good')
      render()
    } catch {
      setStatus(t('Falha ao salvar. Se outra janela alterou o domínio, recarregue a versão mais recente antes de tentar novamente.'),
        'lp-warn')
    } finally {
      beforeSave = false
      stage.inert = false
      stage.removeAttribute('aria-busy')
    }
  }

  // Lista marcável com busca opcional, no mesmo visual da montagem da equipe.
  function pickList(items, get, change, { empty, search = false, label = '' } = {}) {
    if (!items.length) return hint(empty)
    const box = el('div', 'st-checks')
    const rows = items.map(([id, title, detail, disabled]) => {
      const box = el('input')
      box.type = 'checkbox'
      box.checked = get().includes(id)
      box.disabled = Boolean(disabled)
      box.addEventListener('change', () => {
        const list = get()
        change(box.checked ? [...list, id] : list.filter(entry => entry !== id))
      })
      const row = el('label', '', box, el('span', '', title, detail && el('small', '', detail)))
      row.dataset.lpOption = (title + ' ' + (detail ?? '')).toLocaleLowerCase(localeTag())
      return row
    })
    box.append(...rows)
    if (!search || items.length < 6) return box
    const finder = el('label', 'st-search')
    finder.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6"/></svg>'
    const query = el('input')
    query.type = 'search'
    query.autocomplete = 'off'
    query.placeholder = t('Buscar {name}', { name: label })
    query.setAttribute('aria-label', query.placeholder)
    query.addEventListener('input', () => {
      const term = query.value.trim().toLocaleLowerCase(localeTag())
      for (const row of rows) row.hidden = !row.dataset.lpOption.includes(term)
    })
    finder.append(query)
    return el('div', 'lp-pick', finder, box)
  }

  function listField(name, value, update, help) {
    return field(name, input(value.join('\n'), text => update(nonEmptyLines(text)), {
      multiline: true, maxlength: 8192, rows: 3,
    }), help)
  }

  function openProfile(id) {
    selected = id
    creating = false
    setStatus()
    render()
    const heading = stage.querySelector('.lp-editor h2')
    heading?.focus({ preventScroll: true })
    heading?.closest('.lp-editor')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }

  function closeProfile() {
    const id = selected
    selected = null
    creating = false
    setStatus()
    render()
    stage.querySelector(`[data-st-role="${CSS.escape(id ?? '')}"]`)?.focus()
  }

  function openLibrary(name = '') {
    selectedSkill = name
    go('skills')
  }

  // A equipe aparece como na montagem: o orquestrador no centro, os
  // especialistas em volta e os perfis adicionais logo abaixo.
  function renderTeam() {
    const items = listed()
    const extra = extraProfiles(items)
    const scene = el('div', 'st-scene' + (selected || creating ? ' st-compact' : ''))
    scene.innerHTML = diagramMarkup(items) +
      '<section class="st-extra lp-extra">' + (extra.length ? '<h2>' + esc(t('Perfis adicionais')) + '</h2>' : '') +
      extra.map((item, index) => roleButton(item, null, index)).join('') +
      '<button type="button" class="lp-add" data-lp-new aria-pressed="' + creating + '">' +
      '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>' + esc(t('Novo perfil')) + '</button></section>' +
      '<p class="st-legend" aria-live="polite"></p>'
    for (const row of scene.querySelectorAll('[data-st-role]')) {
      const id = row.dataset.stRole
      const item = items.find(entry => entry.id === id)
      const draft = !profiles().some(profile => profile.id === id)
      const changed = edits.has(id)
      const open = id === selected && !creating
      row.setAttribute('aria-pressed', String(open))
      row.classList.toggle('st-dirty', changed)
      row.classList.toggle('st-saved', !changed && (draft || drafts().some(entry => entry.id === id)))
      row.querySelector('[data-st-mark]').textContent = changed ? t('Pendente') : pending(id) ? t('Rascunho') :
        id === 'orchestrator' ? '' : agentLabel(item?.agente)
      scene.querySelector(`[data-st-wire="${CSS.escape(id)}"]`)?.classList.toggle('st-lit', open)
    }
    const changed = [...edits.keys()].length
    const legend = scene.querySelector('.st-legend')
    legend.textContent = changed ? tn(changed, '{n} com alterações pendentes', '{n} com alterações pendentes') :
      selected || creating ? '' : t('Toque em um perfil para ajustar modelo, skills e MCP.')
    legend.classList.toggle('st-dirty', Boolean(changed))
    scene.addEventListener('click', event => {
      if (beforeSave) return
      const role = event.target.closest('[data-st-role]')
      if (role) {
        if (role.dataset.stRole === selected && !creating) closeProfile()
        else openProfile(role.dataset.stRole)
        return
      }
      if (event.target.closest('[data-lp-new]')) {
        selected = null
        creating = true
        setStatus()
        render()
        stage.querySelector('.lp-new input')?.focus()
      }
    })
    // Passar o mouse num perfil acende a linha que o liga ao orquestrador.
    const peek = (event, on) => {
      const id = event.target.closest?.('[data-st-role]')?.dataset.stRole
      if (id) scene.querySelector(`[data-st-wire="${CSS.escape(id)}"]`)?.classList.toggle('st-peek', on)
    }
    scene.addEventListener('pointerover', event => peek(event, true))
    scene.addEventListener('pointerout', event => peek(event, false))
    const team = el('div', 'st-team lp-team' + (settled ? ' st-settled' : ''), scene,
      creating ? renderNew() : selected ? renderEditor() : null)
    settled = true
    return team
  }

  function renderNew() {
    const templates = defaultProfiles(roles).filter(item => item.id !== 'orchestrator')
    const sources = [['', t('Começar do zero')],
      ...templates.map(item => ['template/' + item.id, t('Modelo · {name}', { name: item.nome })]),
      ...listed().filter(item => item.id !== 'orchestrator').map(item => ['copy/' + item.id, t('Duplicar · {name}', { name: item.nome })])]
    let source = ''
    let id = ''
    const create = () => {
      if (!isProfileId(id) || listed().some(item => item.id === id) || edits.has(id)) {
        setStatus(t('Use um identificador único com letras minúsculas, números e hífens.'), 'lp-warn')
        idInput.focus()
        return
      }
      const [mode, key] = source.split('/')
      const template = mode === 'template' ? templates.find(item => item.id === key) :
        profiles().find(item => item.id === key) ?? pending(key)
      edits.set(id, newProfile(id, template))
      openProfile(id)
    }
    const idInput = input('', value => { id = value.trim() }, { maxlength: 48, placeholder: t('ex. especialista-ios') })
    const heading = el('h2', '', t('Novo subagente'))
    heading.tabIndex = -1
    const avatar = el('span', 'st-avatar')
    avatar.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
    return el('section', 'st-editor lp-editor lp-new', el('header', 'st-ed-head', avatar, heading),
      hint(t('O perfil começa desativado. Revise as instruções e conceda apenas os acessos necessários.')),
      field(t('Origem'), choice('', sources, value => { source = value })),
      field(t('Identificador'), idInput, t('Usado pelas rotas e pela comunicação entre perfis.')),
      el('div', 'st-actions', button(t('Cancelar'), closeProfile, { kind: 'st-cancel' }),
        button(t('Editar rascunho'), create, { kind: 'st-save' })))
  }

  function profileHistory(profile, published) {
    const history = savedHistory.flatMap(version => {
      const earlier = (version.profiles ?? version.domain?.profiles ?? []).find(item => item.id === profile.id)
      return earlier ? [{ version, earlier }] : []
    }).filter(({ version }) => version.revision !== current.revision)
    if (!history.length) return hint(t('Nenhuma revisão anterior deste perfil.'))
    const compareView = el('div', 'lp-history-change')
    const picker = choice('', [['', t('Selecione uma revisão')],
      ...history.map(({ version }, index) => [String(index), version.updatedAt
        ? t('Revisão {n} · {date}', { n: version.revision, date: new Date(version.updatedAt).toLocaleString(localeTag()) })
        : t('Revisão {n}', { n: version.revision })])], value => {
      compareView.replaceChildren()
      if (value === '') return
      const { earlier } = history[Number(value)]
      const changed = Object.keys(fieldNames).filter(key => displayText(published?.[key]) !== displayText(earlier[key]))
      compareView.append(changed.length ? el('strong', '', t('Campos alterados')) : hint(t('Conteúdo igual à versão atual.')))
      for (const key of changed) compareView.append(fold(t(fieldNames[key]), compare(published?.[key], earlier[key])))
      compareView.append(button(t('Restaurar em rascunho'), () => {
        edits.set(profile.id, structuredClone(earlier))
        setStatus(t('Revisão carregada no editor. Revise e salve para efetivar.'))
        render()
      }))
    })
    return el('div', 'lp-history', field(t('Comparar com a versão em uso'), picker), compareView)
  }

  function renderEditor() {
    const published = profiles().find(item => item.id === selected)
    const baseline = pending(selected) ?? published
    if (!baseline) return el('div', 'st-editor lp-editor', hint(t('Escolha um perfil para editar.')))
    const profile = edits.get(selected) ?? structuredClone(baseline)
    const isOrch = profile.id === 'orchestrator'
    let editor
    const remember = () => {
      const first = !edits.has(profile.id)
      edits.set(profile.id, profile)
      const state = editor.querySelector('.lp-edit-state')
      state.textContent = t('Alterações pendentes')
      state.dataset.state = 'pending'
      if (first) {
        const node = stage.querySelector(`[data-st-role="${CSS.escape(profile.id)}"]`)
        node?.classList.add('st-dirty')
        const mark = node?.querySelector('[data-st-mark]')
        if (mark) mark.textContent = t('Pendente')
      }
    }
    const update = (key, value) => {
      profile[key] = value
      remember()
    }
    const statusName = edits.has(profile.id) ? t('Alterações pendentes') :
      drafts().some(item => item.id === profile.id) ? t('Rascunho salvo') : t('Revisão {n}', { n: current.revision })
    const heading = el('h2', '', profile.nome || t('Novo subagente'))
    heading.tabIndex = -1
    // Estado da edição numa linha própria, com um ponto colorido: pendente, rascunho ou publicado.
    const stateLine = el('small', 'lp-edit-state', statusName)
    stateLine.dataset.state = edits.has(profile.id) ? 'pending' : drafts().some(item => item.id === profile.id) ? 'draft' : 'saved'
    const avatar = el('span', 'st-avatar')
    avatar.setAttribute('aria-hidden', 'true')
    avatar.innerHTML = avatarMarkup(profile)
    const agentChip = el('span', '', agentLabel(profile.agente))
    const active = toggle(t('Ativo'), profile.enabled, value => update('enabled', value), isOrch)
    active.classList.add('lp-switch')
    active.title = t('Perfil ativo para chamadas')
    const header = el('header', 'st-ed-head', avatar,
      el('div', '', heading, el('p', 'st-ed-meta', el('span', '', profile.id), agentChip),
        stateLine), active)

    // Cada aba monta seu conteúdo na hora; a escolha fica guardada entre perfis.
    const counts = {}
    const count = (key, list) => {
      counts[key] ??= el('span', 'st-count')
      counts[key].textContent = list.length
      return counts[key]
    }
    const panes = {
      model() {
        const alternatives = profile.alternativas ?? (profile.alternativas = [])
        const box = el('div', 'lp-alternatives')
        const drawAlternatives = () => {
          box.replaceChildren(...alternatives.map((entry, i) => el('div', 'lp-alternative',
            el('div', 'lp-alternative-head', el('b', '', t('Alternativa {n}', { n: i + 1 })),
              button(t('Remover alternativa {n}', { n: i + 1 }), () => {
                alternatives.splice(i, 1)
                remember()
                drawAlternatives()
              }, { kind: 'lp-link' })),
            modelPicker({ agents, known: models, value: entry, compact: true, onChange: next => {
              Object.assign(entry, next)
              remember()
            } }))),
          button(t('Adicionar alternativa'), () => {
            alternatives.push({ agente: profile.agente, modelo: profile.modelo, esforco: profile.esforco })
            remember()
            drawAlternatives()
          }, { kind: 'lp-add-alt', disabled: alternatives.length >= LIMITS.alternativas }))
        }
        drawAlternatives()
        return [modelPicker({ agents, known: models, value: profile, onChange: next => {
          for (const [key, value] of Object.entries(next)) profile[key] = value
          agentChip.textContent = agentLabel(profile.agente)
          remember()
        } }), fold(t('Modelos alternativos'), hint(t('Ordem de preferência após o modelo principal.')), box)]
      },
      soul() {
        return [el('div', 'lp-grid',
          field(t('Nome'), input(profile.nome, value => {
            update('nome', value)
            heading.textContent = value || t('Novo subagente')
          }, { maxlength: 80 })),
          field(t('Ícone'), input(profile.avatar, value => update('avatar', value), { maxlength: 32, placeholder: t('Ex. 🧭') }))),
        field(t('Função'), input(profile.funcao, value => update('funcao', value), { maxlength: 320 })),
        field(t('Instruções · SOUL.md'), Object.assign(input(profile.soul, value => update('soul', value), {
          multiline: true, maxlength: LIMITS.soul, rows: 12,
        }), { className: 'lp-control lp-soul' }), t('Markdown carregado como instruções do perfil.'))]
      },
      skills() {
        return [el('div', 'lp-pane-head', hint(t('Skills')),
          button(t('Consultar biblioteca'), () => openLibrary(), { kind: 'lp-link' })),
        pickList(skillCatalog().map(item => [item.name, item.name]), () => profile.skills, value => {
          update('skills', value)
          count('skills', value)
        }, { empty: t('Nenhuma skill listada no domínio.'), search: true, label: t('Skills') })]
      },
      mcp() {
        const selectedMcp = profile.mcp ?? []
        const toolsets = field(t('Toolsets do GitHub'), input(profile.github_toolsets, value => update('github_toolsets', value.trim()),
          { maxlength: 320, placeholder: 'repos,issues,pull_requests,actions' }), t('Acesso somente leitura.'))
        toolsets.hidden = !selectedMcp.includes('GitHub')
        fromBot.start()
        const note = fromBot.note()
        const entries = integrationCatalog()
        return [hint(profileMcpNotice(profile)),
          integrationsFailed && hint(t('Não foi possível ler os MCPs do Orca.')),
          note && hint(note),
          isOrch && button(t('Abrir Integrações'), () => go('integrations'), { kind: 'lp-link' }),
          !isOrch && button(t('Desmarcar todos os MCPs'), () => {
            update('mcp', [])
            update('github_leitura', false)
            update('github_toolsets', '')
            showPane('mcp')
          }, { kind: 'lp-link', disabled: !selectedMcp.length }),
          pickList(entries.map(item => [item.name, item.name, integrationText(item, isOrch)]), () => profile.mcp, value => {
            update('mcp', value)
            count('mcp', value)
            const github = value.includes('GitHub')
            update('github_leitura', github)
            toolsets.hidden = !github
            if (toolsets.hidden) {
              update('github_toolsets', '')
              toolsets.querySelector('input').value = ''
            }
          }, { empty: t('Nenhum MCP neste computador. Cadastre no Orca e volte aqui.'), search: true, label: 'MCP' }), toolsets]
      },
      access() {
        const permission = (key, value) => {
          profile.permissions[key] = value
          remember()
        }
        const flag = (label, checked, change) => {
          const node = toggle(label, checked, change)
          node.classList.add('lp-switch', 'lp-switch-row')
          return node
        }
        return [el('div', 'lp-switches',
          flag(t('Permitir escrita'), profile.permissions.write, value => permission('write', value)),
          flag(t('Permitir acesso à rede'), profile.permissions.network, value => permission('network', value)),
          flag(t('Habilitar memória do perfil'), profile.memory, value => update('memory', value))),
        listField(t('Ferramentas'), profile.tools ?? [], value => update('tools', value),
          t('Use read para leitura ou write para alterar arquivos em etapas de escrita.')),
        listField(t('Caminhos permitidos'), profile.permissions.paths, value => permission('paths', value),
          t('Um caminho relativo ao repositório por linha.')),
        listField(t('Comandos permitidos'), profile.permissions.commands, value => permission('commands', value),
          t('Entram no briefing do especialista. Sem lista, ele roda só o que a etapa exige, como testes e lint.')),
        el('h3', '', t('Comunicação')), hint(t('Escolha os perfis para os quais este perfil pode enviar mensagens.')),
        pickList(listed().filter(item => item.id !== profile.id).map(item => [item.id, item.nome || item.id]),
          () => profile.communication ?? [], value => update('communication', value),
          { empty: t('Adicione outro perfil para permitir comunicação.') })]
      },
      history() {
        return [profileHistory(profile, published)]
      },
    }
    const names = [['model', t('Modelo')], ['soul', t('Instruções')], ['skills', t('Skills'), profile.skills ?? []],
      ['mcp', 'MCP', profile.mcp ?? []], ['access', t('Permissões')], ['history', t('Histórico')]]
    const tabs = el('div', 'st-tabs lp-tabs')
    tabs.setAttribute('role', 'group')
    tabs.setAttribute('aria-label', t('Campos do perfil'))
    const body = el('div', 'st-fields lp-fields')
    function showPane(key) {
      editorTab = key
      for (const item of tabs.children) item.setAttribute('aria-pressed', String(item.dataset.lpTab === key))
      body.replaceChildren(...panes[key]().filter(Boolean))
      body.classList.remove('lp-enter')
      void body.offsetWidth
      body.classList.add('lp-enter')
    }
    refreshMcp = () => {
      const search = body.querySelector('input[type=search]')
      const term = search?.value ?? ''
      const searching = search && search === document.activeElement
      body.replaceChildren(...panes.mcp().filter(Boolean))
      const next = body.querySelector('input[type=search]')
      if (!next) return
      next.value = term
      next.dispatchEvent(new Event('input'))
      if (searching) next.focus()
    }
    for (const [key, label, list] of names) {
      const tab = button(label, () => showPane(key))
      tab.dataset.lpTab = key
      if (list) tab.append(count(key, list))
      tabs.append(tab)
    }
    if (!Object.hasOwn(panes, editorTab)) editorTab = 'model'
    const diagnose = button(t('Testar configuração'), async () => {
      if (beforeSave) return
      diagnose.disabled = true
      const findings = validateProfiles(updateEntry(profiles(), profile))
      if (findings.length || !onDiagnose) {
        setStatus(findings.length ? findings.slice(0, 4).join('\n') : t('Configuração local válida. Nenhum modelo foi executado.'),
          findings.length ? 'lp-warn' : 'lp-good')
        diagnose.disabled = false
        return
      }
      setStatus(t('Verificando a configuração…'))
      try {
        const result = await onDiagnose({ profile: structuredClone(profile), revision: current.revision })
        const issues = Array.isArray(result?.issues) ? result.issues : []
        const warnings = Array.isArray(result?.warnings) ? result.warnings : []
        const findings = [...new Set([...issues, ...warnings].map(issue => narrowText(issue)).filter(Boolean))]
        const message = narrowText(result?.message) || t('Validação de configuração concluída.')
        setStatus([...new Set([message, ...findings.slice(0, 4)])].join('\n'), findings.length ? 'lp-warn' : 'lp-good')
      } catch {
        setStatus(t('Falha ao verificar a configuração. Tente novamente.'), 'lp-warn')
      } finally {
        diagnose.disabled = false
      }
    }, { kind: 'lp-ghost' })
    const tools = el('div', 'lp-tools', diagnose,
      onRoutes && !isOrch && button(t('Ver rotas'), () => onRoutes({ profileId: profile.id }), { kind: 'lp-ghost' }),
      button(t('Exportar perfil'), async () => {
        try { await onExport(profileForExport(profile)) }
        catch { setStatus(t('Falha ao exportar o perfil.'), 'lp-warn') }
      }, { kind: 'lp-ghost' }))
    const actions = el('div', 'st-actions lp-editor-actions', tools,
      button(t('Cancelar'), () => {
        edits.delete(profile.id)
        closeProfile()
      }, { kind: 'st-cancel' }),
      button(t('Salvar rascunho'), () => save(profile, true), { kind: 'lp-ghost', disabled: !onSave }),
      button(t('Salvar perfil'), () => save(profile, false), { kind: 'st-save', disabled: !onSave }))
    editor = el('section', 'st-editor lp-editor', header,
      profile.funcao && el('p', 'st-ed-role', profile.funcao), tabs, body, status, actions)
    showPane(editorTab)
    return editor
  }

  async function readSkill(name) {
    if (Object.hasOwn(current.skillOverrides ?? {}, name)) return current.skillOverrides[name]
    const entry = skillCatalog().find(item => item.name === name)
    if (typeof entry?.content === 'string') return entry.content
    if (!entry || (entry.status && !['available', 'unknown', 'unverified'].includes(entry.status))) return ''
    if (!onSkillRead) throw new Error('Sem acesso ao conteúdo')
    if (!skillContents.has(name)) {
      const response = await onSkillRead(name)
      const content = response?.content ?? response
      if (typeof content !== 'string') throw new Error('Conteúdo inválido')
      skillContents.set(name, content)
    }
    return skillContents.get(name)
  }

  function renderSkills() {
    const catalog = skillCatalog()
    const list = el('div', 'lp-catalog')
    let query = ''
    let filter = ''
    let profileFilter = ''
    const target = el('div', 'lp-skill-panel')
    function show(entry) {
      selectedSkill = entry.name
      setStatus()
      drawList()
      target.replaceChildren(renderSkill(entry))
    }
    function drawList() {
      const terms = query.trim().toLocaleLowerCase(localeTag()).split(/\s+/)
      const filtered = catalog.filter(item => {
        const searchable = (item.name + ' ' + (item.description ?? '')).toLocaleLowerCase(localeTag())
        const matchesProfile = !profileFilter || profiles().find(profile => profile.id === profileFilter)
          ?.skills?.includes(item.name)
        return terms.every(term => searchable.includes(term)) && matchesProfile &&
          (!filter || (filter === 'override' ? item.override : (item.status ?? 'unknown') === filter))
      })
      list.replaceChildren()
      if (!filtered.length) list.append(hint(t('Nenhuma skill corresponde aos filtros.')))
      for (const item of filtered) {
        const linked = profiles().filter(profile => profile.skills?.includes(item.name))
        const row = button('', () => show(item), { kind: 'lp-catalog-row' })
        row.setAttribute('aria-pressed', String(selectedSkill === item.name))
        row.append(el('span', 'lp-catalog-title', el('b', '', item.name),
          el('small', '', linked.length ? linked.map(profile => profile.nome || profile.id).join(', ') : t('Sem vínculos'))),
        tag(item.override ? t('Local') : statusText(item.status), item.status === 'available' ? 'lp-good' : ''))
        list.append(row)
      }
    }
    const search = input('', value => {
      query = value
      drawList()
    }, { type: 'search', placeholder: t('Nome ou descrição') })
    const integrity = choice('', [['', t('Toda integridade')], ['available', t('Disponíveis')], ['missing', t('Ausentes')],
      ['invalid', t('Inválidas')], ['unknown', t('Sem confirmação')], ['override', t('Locais do domínio')]], value => {
      filter = value
      drawList()
    })
    const profilePicker = choice('', [['', t('Todos os perfis')], ...profiles().map(profile => [profile.id, profile.nome || profile.id])],
      value => {
        profileFilter = value
        drawList()
      })
    const selectedEntry = catalog.find(entry => entry.name === selectedSkill)
    if (selectedEntry) target.append(renderSkill(selectedEntry))
    drawList()
    return el('div', 'lp-library',
      el('div', 'lp-roster-head', el('div', '', el('h2', '', t('Biblioteca de skills')),
        hint(t('Consulte o conteúdo e confira quais perfis usam cada skill.'))),
      button(t('Importar Markdown'), () => {
        setStatus()
        target.replaceChildren(importSkill(selectedSkill))
      }, { kind: 'lp-strong', disabled: !onSkill })),
      el('div', 'lp-grid', field(t('Buscar skills'), search), field(t('Integridade'), integrity), field(t('Perfil'), profilePicker)),
      target, list)
  }

  function renderSkill(entry) {
    const contentView = el('div', 'lp-skill-content', hint(t('Buscando conteúdo…')))
    const info = el('div', 'lp-skill-detail',
      el('div', 'lp-roster-head', el('h3', '', entry.name), tag(statusText(entry.status))),
      entry.description && hint(narrowText(entry.description)),
      entry.location && el('code', '', narrowText(entry.location)),
      contentView)
    void readSkill(entry.name).then(content => {
      if (content && !validateSkillMarkdown(content)) contentView.replaceChildren(el('pre', 'lp-markdown', content))
      else contentView.replaceChildren(hint(content ? t('O conteúdo falhou na verificação de integridade.') :
        t('Nenhum conteúdo local encontrado.')))
    }).catch(() => contentView.replaceChildren(hint(t('Não foi possível ler o SKILL.md desta referência.'))))
    return info
  }

  function importSkill(name = '') {
    let proposed = ''
    let sequence = 0
    const feedback = notify()
    const reviewView = el('div', 'lp-import-review')
    const file = el('input', 'lp-control')
    file.type = 'file'
    file.accept = '.md,.markdown,text/markdown'
    const nameField = input(name, value => {
      name = value.trim()
      sequence++
      reviewView.replaceChildren()
    }, { maxlength: 128, placeholder: t('nome-da-skill') })
    const contentField = input('', value => {
      proposed = value
      sequence++
      reviewView.replaceChildren()
    }, { multiline: true, maxlength: LIMITS.skillMarkdown, rows: 8 })
    file.addEventListener('change', async () => {
      const item = file.files?.[0]
      if (!item) return
      const run = ++sequence
      reviewView.replaceChildren()
      feedback.textContent = ''
      if (!/\.(?:md|markdown)$/i.test(item.name) || item.size > LIMITS.skillMarkdown * 4) {
        feedback.textContent = t('Escolha um arquivo Markdown de até 64 mil caracteres.')
        return
      }
      try {
        const content = await item.text()
        if (run !== sequence) return
        const issue = validateSkillMarkdown(content)
        if (issue) {
          feedback.textContent = issue
          return
        }
        proposed = content
        contentField.value = content
        if (!name) {
          const inferred = item.name.replace(/\.(md|markdown)$/i, '')
          if (isProfileId(inferred) && inferred !== 'skill') name = inferred
          nameField.value = name
        }
      } catch {
        if (run === sequence) feedback.textContent = t('Não foi possível ler o arquivo local.')
      }
    })
    const review = button(t('Comparar versão'), async () => {
      const issue = validateSkillMarkdown(proposed)
      if (!isProfileId(name) || issue) {
        feedback.textContent = !isProfileId(name) ? t('Use um identificador de skill com letras minúsculas, números e hífens.') : issue
        return
      }
      const reviewed = { name, content: proposed, revision: current.revision }
      const run = ++sequence
      feedback.textContent = t('Lendo versão atual…')
      reviewView.replaceChildren()
      let previous
      try { previous = await readSkill(name) }
      catch {
        if (run === sequence) feedback.textContent = t('Falha ao ler a versão atual. Tente novamente antes de ativar.')
        return
      }
      if (run !== sequence) return
      if (previous && validateSkillMarkdown(previous)) {
        feedback.textContent = t('A versão atual falhou na verificação de integridade. Revise o arquivo de origem.')
        return
      }
      feedback.textContent = t('Confira a comparação antes de ativar no domínio.')
      reviewView.append(compare(previous, reviewed.content), button(t('Ativar versão revisada'), async () => {
        if (run !== sequence || beforeSave || current.revision !== reviewed.revision) return
        beforeSave = true
        stage.inert = true
        stage.setAttribute('aria-busy', 'true')
        try {
          replaceDomain(await onSkill(reviewed))
          setStatus(t('Versão local da skill ativada neste domínio.'), 'lp-good')
          selectedSkill = reviewed.name
          render()
        } catch {
          feedback.textContent = t('Falha ao ativar. Confira a revisão do domínio e tente novamente.')
        } finally {
          beforeSave = false
          stage.inert = false
          stage.removeAttribute('aria-busy')
        }
      }, { kind: 'lp-strong', disabled: previous === reviewed.content }))
    }, { kind: 'lp-strong' })
    return el('section', 'lp-skill-detail lp-import', el('h3', '', t('Importar skill local')),
      field(t('Identificador da skill'), nameField),
      field(t('Arquivo Markdown'), file),
      field(t('Conteúdo proposto'), contentField),
      buttons(review), feedback, reviewView)
  }

  function renderIntegrations() {
    const catalog = integrationCatalog()
    const team = profiles()
    let profileId = team.some(item => item.id === selected) ? selected : team[0]?.id
    const table = el('table', 'lp-matrix')
    const body = el('tbody')
    const title = el('caption', '', t('MCPs vinculados por perfil'))
    const th = (scope, label, kind = '') => {
      const node = el('th', kind, label)
      node.scope = scope
      return node
    }
    const shortHeading = team.map(profile => th('col', profile.nome || profile.id))
    const columns = ['MCP', t('Catálogo'), t('Teste local')].map(value => th('col', value))
    table.append(title, el('thead', '', el('tr', '', ...columns, ...shortHeading)), body)
    function drawMatrix() {
      body.replaceChildren()
      for (const entry of catalog) {
        const linked = team.find(profile => profile.id === profileId)?.mcp?.includes(entry.name)
        const revision = current.revision
        const key = [revision, profileId, entry.name].join('\u0000')
        const result = probeResults.get(key)
        const probe = button(t('Testar'), async () => {
          if (pendingProbes.has(key) || current.revision !== revision) return
          pendingProbes.add(key)
          probe.disabled = true
          const requestedId = profileId
          feedback.textContent = t('Testando {name}…', { name: entry.name })
          let outcome
          try {
            outcome = await onProbe({ name: entry.name, profileId: requestedId, revision })
          } catch {
            outcome = { status: 'error', message: t('Não foi possível concluir o teste.') }
          } finally {
            pendingProbes.delete(key)
          }
          if (current.revision !== revision) return
          probeResults.set(key, { status: Object.hasOwn(probeStatus, outcome?.status) ? outcome.status : 'unknown',
            message: narrowText(outcome?.message) })
          if (profileId === requestedId) {
            feedback.textContent = ''
            drawMatrix()
          }
        }, { disabled: !linked || !onProbe || pendingProbes.has(key) })
        probe.setAttribute('aria-label', t('Testar {name}', { name: entry.name }))
        body.append(el('tr', '', th('row', entry.name), el('td', '', integrationText(entry)),
          el('td', '', el('div', 'lp-probe', result && tag(t(probeStatus[result.status]), ['operational', 'available'].includes(result.status) ? 'lp-good' : ''),
            linked ? probe : hint(t('Sem vínculo')), result?.message && hint(result.message))),
          ...team.map(profile => el('td', 'lp-matrix-mark', profile.mcp?.includes(entry.name) ? t('Vinculado') : '—'))))
      }
    }
    const filter = choice(profileId, team.map(item => [item.id, item.nome || item.id]), value => {
      profileId = value
      feedback.textContent = ''
      drawMatrix()
    })
    const feedback = notify()
    drawMatrix()
    const scroll = el('div', 'lp-matrix-wrap', table)
    scroll.tabIndex = 0
    scroll.setAttribute('aria-label', t('Matriz de integrações por perfil'))
    scroll.setAttribute('role', 'region')
    return el('div', 'lp-integrations', el('h2', '', t('Integrações')),
      hint(t('No orquestrador, o teste consulta os MCPs que o Orca entrega ao bot e pode levar 30 segundos. Nos especialistas, verifica a política de leitura para o perfil e o checkout.')),
      field(t('Perfil para teste'), filter), feedback, catalog.length ? scroll : hint(t('Nenhum MCP listado neste domínio.')))
  }

  function render() {
    for (const details of stage.querySelectorAll('details.lp-fold')) {
      const key = details.firstChild.textContent
      if (details.open) openDetails.add(key)
      else openDetails.delete(key)
    }
    const header = el('div', 'switcher lp-switcher')
    header.setAttribute('aria-label', t('Configuração da equipe'))
    header.setAttribute('role', 'group')
    for (const [id, title] of views) {
      const tab = button(t(title), () => {
        setStatus()
        go(id)
      })
      tab.setAttribute('aria-pressed', String(area === id))
      header.append(tab)
    }
    shell.replaceChildren(header, status, stage)
    if (area === 'profiles') stage.replaceChildren(renderTeam())
    else stage.replaceChildren(area === 'skills' ? renderSkills() : renderIntegrations())
    // O aviso de gravação acompanha o editor aberto, perto dos botões de salvar.
    if (!stage.contains(status)) shell.insertBefore(status, stage)
    for (const details of stage.querySelectorAll('details.lp-fold')) {
      details.open = openDetails.has(details.firstChild.textContent)
    }
  }

  render()
  return () => { if (shell.parentNode === host) shell.remove() }
}
