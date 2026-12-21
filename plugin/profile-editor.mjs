import { agentLabel, agentOptions } from './agents.mjs'
import { localeTag, mark, t } from './i18n.mjs'
import { EFFORTS, LIMITS, containsCredential, defaultProfiles, isCatalogName, isProfileId,
  newProfile, profileForExport, validateDraftProfiles, validateProfiles, validateSkillMarkdown } from './profiles.mjs'

const views = [
  ['profiles', mark('Perfis')],
  ['skills', mark('Biblioteca')],
  ['integrations', mark('Integrações')],
]
const efforts = { minimal: mark('Mínimo'), low: mark('Baixo'), medium: mark('Médio'), high: mark('Alto'),
  xhigh: mark('Muito alto'), max: mark('Máximo'), ultra: mark('Ultra') }
const fieldNames = { nome: mark('Nome'), funcao: mark('Função'), avatar: mark('Ícone'), agente: mark('Agente'), modelo: mark('Modelo'),
  esforco: mark('Esforço'), alternativas: mark('Alternativas'), soul: mark('Instruções'), skills: mark('Skills'), mcp: mark('MCPs'),
  github_toolsets: mark('Toolsets do GitHub'), tools: mark('Ferramentas'), permissions: mark('Permissões'),
  communication: mark('Comunicação'), memory: mark('Memória'), enabled: mark('Ativação') }
const probeStatus = { operational: mark('Operacional'), unavailable: mark('Indisponível'), unknown: mark('Sem confirmação'),
  error: mark('Falha no teste') }
const catalogStatus = { available: mark('Disponível'), unavailable: mark('Indisponível'), missing: mark('Ausente'),
  unknown: mark('Sem confirmação'), invalid: mark('Inválida'), unverified: mark('Sem confirmação') }
let modelListSequence = 0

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

function initials(profile) {
  const custom = profile.avatar?.startsWith('mascot:') ? profile.avatar.slice(7) : profile.avatar
  return custom || (profile.nome || profile.id).split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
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
  section, models = {}, agents = [], onSave, onDiagnose, onSkill, onSkillRead, onProbe, onExport = exportFile, onRoutes }) {
  let current = domain
  let area = views.some(([id]) => id === section) ? section : 'profiles'
  let selected = 'orchestrator'
  let selectedSkill = ''
  let creating = false
  let beforeSave = false
  let savedHistory = [...versions]
  const edits = new Map()
  const probeResults = new Map()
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
  const integrationCatalog = () => withReferences(integrations, allReferences(), 'mcp')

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

  function modelField(profile, change) {
    const ids = (models?.[profile.agente] ?? []).flatMap(item => {
      if (typeof item === 'string') return [item]
      return item?.id ? [item.id] : []
    })
    if (!ids.length) return field(t('Modelo'), input(profile.modelo, change, { maxlength: 100 }))
    const list = el('datalist')
    list.id = 'legion-models-' + ++modelListSequence
    for (const id of ids) {
      const option = el('option')
      option.value = id
      list.append(option)
    }
    const control = input(profile.modelo, change, { maxlength: 100 })
    control.setAttribute('list', list.id)
    const label = field(t('Modelo'), control)
    label.append(list)
    return label
  }

  function modelFields(profile, change, rerender) {
    return el('div', 'lp-grid',
      field(t('Agente'), choice(profile.agente, agentOptions(agents, profile.agente), value => {
        change('agente', value)
        change('modelo', '')
        rerender()
      })),
      modelField(profile, value => change('modelo', value.trim())),
      field(t('Esforço'), choice(profile.esforco, EFFORTS.map(id => [id, t(efforts[id])]), value => change('esforco', value))))
  }

  function checkList(items, get, change, empty) {
    if (!items.length) return hint(empty)
    const counts = el('div', 'lp-choices')
    for (const [id, label] of items) {
      counts.append(toggle(label, get().includes(id), checked => {
        const list = get()
        change(checked ? [...list, id] : list.filter(entry => entry !== id))
      }))
    }
    return counts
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
    stage.querySelector('.lp-editor h2, .lp-editor h1')?.focus()
  }

  function openLibrary(name = '') {
    selectedSkill = name
    go('skills')
  }

  function renderProfileList() {
    const list = el('div', 'lp-profile-list')
    const items = listed()
    for (const item of items) {
      const isOrch = item.id === 'orchestrator'
      const draft = !profiles().some(profile => profile.id === item.id)
      const row = button('', () => openProfile(item.id), { kind: 'lp-person' })
      row.setAttribute('aria-pressed', String(item.id === selected && !creating))
      const avatar = el('span', 'lp-avatar', initials(item))
      avatar.setAttribute('aria-hidden', 'true')
      row.append(avatar, el('span', 'lp-person-text', el('b', '', item.nome || item.id),
        el('small', '', draft ? t('Rascunho') : (isOrch ? t('Orquestrador') : agentLabel(item.agente) || t('Subagente')))),
      pending(item.id) ? tag(t('Rascunho'), 'lp-draft') : tag(item.enabled ? t('Ativo') : t('Inativo'), item.enabled ? 'lp-good' : ''))
      list.append(row)
    }
    const compact = choice(creating ? '' : selected, [['', t('Selecione um perfil')],
      ...items.map(item => [item.id, (item.nome || item.id) + (pending(item.id) ? ' · ' + t('Rascunho') :
        !item.enabled ? ' · ' + t('Inativo') : '')])], id => { if (id) openProfile(id) }, t('Perfil para editar'))
    return el('aside', 'lp-roster', el('div', 'lp-roster-head', el('h2', '', t('Equipe')),
      button(t('Novo perfil'), () => {
        creating = true
        setStatus()
        render()
        stage.querySelector('.lp-new input')?.focus()
      }, { kind: 'lp-strong' })), el('div', 'lp-roster-compact', compact), list)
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
    return el('div', 'lp-new lp-editor', el('h2', '', t('Novo subagente')),
      hint(t('O perfil começa desativado. Revise as instruções e conceda apenas os acessos necessários.')),
      field(t('Origem'), choice('', sources, value => { source = value })),
      field(t('Identificador'), idInput, t('Usado pelas rotas e pela comunicação entre perfis.')),
      buttons(button(t('Cancelar'), () => {
        creating = false
        render()
      }),
        button(t('Editar rascunho'), create, { kind: 'lp-strong' })))
  }

  function profileHistory(profile, published) {
    const history = savedHistory.flatMap(version => {
      const earlier = (version.profiles ?? version.domain?.profiles ?? []).find(item => item.id === profile.id)
      return earlier ? [{ version, earlier }] : []
    }).filter(({ version }) => version.revision !== current.revision)
    if (!history.length) return fold(t('Histórico'), hint(t('Nenhuma revisão anterior deste perfil.')))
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
    return fold(t('Histórico'), field(t('Comparar com a versão em uso'), picker), compareView)
  }

  function renderEditor() {
    if (creating) return renderNew()
    const published = profiles().find(item => item.id === selected)
    const baseline = pending(selected) ?? published
    if (!baseline) return el('div', 'lp-editor', hint(t('Escolha um perfil para editar.')))
    const profile = edits.get(selected) ?? structuredClone(baseline)
    const remember = () => {
      edits.set(profile.id, profile)
      editor.querySelector('.lp-edit-state').textContent = t('Alterações pendentes')
    }
    const update = (key, value) => {
      profile[key] = value
      remember()
    }
    const rerender = () => render()
    const statusName = edits.has(profile.id) ? t('Alterações pendentes') :
      drafts().some(item => item.id === profile.id) ? t('Rascunho salvo') : t('Revisão {n}', { n: current.revision })
    const heading = el('h2', '', profile.nome || t('Novo subagente'))
    heading.tabIndex = -1
    const headingText = el('div', '', heading, el('div', 'lp-meta', el('code', '', profile.id),
      el('small', 'lp-edit-state', statusName)))
    const header = el('div', 'lp-editor-header', el('span', 'lp-avatar lp-avatar-lg', initials(profile)), headingText)
    const isOrch = profile.id === 'orchestrator'
    const identity = el('div', 'lp-grid',
      field(t('Nome'), input(profile.nome, value => update('nome', value), { maxlength: 80 })),
      field(t('Ícone'), input(profile.avatar, value => update('avatar', value), { maxlength: 32, placeholder: t('Ex. 🧭') })),
      field(t('Função'), input(profile.funcao, value => update('funcao', value), { maxlength: 320 })))
    const alternatives = profile.alternativas ?? (profile.alternativas = [])
    const alternativeFields = alternatives.map((entry, i) => el('div', 'lp-alternative',
      modelFields(entry, (key, value) => {
        entry[key] = value
        remember()
      }, rerender),
      button(t('Remover alternativa {n}', { n: i + 1 }), () => {
        alternatives.splice(i, 1)
        remember()
        rerender()
      })))
    const modelsFold = fold(t('Modelos alternativos'),
      hint(t('Ordem de preferência após o modelo principal.')), ...alternativeFields,
      button(t('Adicionar alternativa'), () => {
        alternatives.push({ agente: profile.agente, modelo: '', esforco: profile.esforco })
        remember()
        rerender()
      }, { disabled: alternatives.length >= LIMITS.alternativas }))
    const permission = (key, value) => {
      profile.permissions[key] = value
      remember()
    }
    const selectedMcp = profile.mcp ?? []
    const toolsets = field(t('Toolsets do GitHub'), input(profile.github_toolsets, value => update('github_toolsets', value.trim()),
      { maxlength: 320, placeholder: 'repos,issues,pull_requests,actions' }), t('Acesso somente leitura.'))
    toolsets.hidden = !selectedMcp.includes('GitHub')
    const mcpChoices = checkList(integrationCatalog().map(item => [item.name, item.name + ' · ' + statusText(item.status)]),
      () => profile.mcp, value => {
        update('mcp', value)
        const github = value.includes('GitHub')
        update('github_leitura', github)
        toolsets.hidden = !github
        if (toolsets.hidden) {
          update('github_toolsets', '')
          toolsets.querySelector('input').value = ''
        }
      }, t('Nenhum MCP listado no domínio.'))
    const skillChoices = checkList(skillCatalog().map(item => [item.name, item.name]),
      () => profile.skills, value => update('skills', value), t('Nenhuma skill listada no domínio.'))
    const communication = checkList(listed().filter(item => item.id !== profile.id)
      .map(item => [item.id, item.nome || item.id]), () => profile.communication ?? [],
    value => update('communication', value), t('Adicione outro perfil para permitir comunicação.'))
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
        const issues = Array.isArray(result?.issues) ? result.issues.map(issue => narrowText(issue)).filter(Boolean) : []
        setStatus([narrowText(result?.message) || t('Validação de configuração concluída.'), ...issues.slice(0, 4)].join('\n'),
          issues.length ? 'lp-warn' : 'lp-good')
      } catch {
        setStatus(t('Falha ao verificar a configuração. Tente novamente.'), 'lp-warn')
      } finally {
        diagnose.disabled = false
      }
    })
    const editor = el('div', 'lp-editor', header, identity,
      toggle(t('Perfil ativo para chamadas'), profile.enabled, value => update('enabled', value), isOrch),
      el('div', 'lp-block', el('h3', '', t('Execução')), modelFields(profile, update, rerender), modelsFold),
      el('div', 'lp-block',
        field(t('Instruções · SOUL.md'), input(profile.soul, value => update('soul', value), {
          multiline: true, maxlength: LIMITS.soul, rows: 9,
        }), t('Markdown carregado como instruções do perfil.'))),
      fold(t('Skills e integrações'), el('h3', '', t('Skills')),
        button(t('Consultar biblioteca'), () => openLibrary(), { kind: 'lp-link' }), skillChoices,
        el('h3', '', t('MCPs explícitos')),
        hint(t('O especialista usa os MCPs configurados no Orca. Os marcados aqui entram no briefing como os que ele pode usar.')),
        !isOrch && button(t('Desmarcar todos os MCPs'), () => {
          update('mcp', [])
          update('github_leitura', false)
          update('github_toolsets', '')
          rerender()
        }, { kind: 'lp-link', disabled: !selectedMcp.length }),
        mcpChoices, toolsets),
      fold(t('Ferramentas e permissões'), listField(t('Ferramentas'), profile.tools ?? [], value => update('tools', value),
        t('Use read para leitura ou write para alterar arquivos em etapas de escrita.')),
      toggle(t('Permitir escrita'), profile.permissions.write, value => permission('write', value)),
      toggle(t('Permitir acesso à rede'), profile.permissions.network, value => permission('network', value)),
      listField(t('Caminhos permitidos'), profile.permissions.paths, value => permission('paths', value),
        t('Um caminho relativo ao repositório por linha.')),
      listField(t('Comandos permitidos'), profile.permissions.commands, value => permission('commands', value),
        t('Entram no briefing do especialista. Sem lista, ele roda só o que a etapa exige, como testes e lint.'))),
      fold(t('Comunicação e memória'), hint(t('Escolha os perfis para os quais este perfil pode enviar mensagens.')),
        communication, toggle(t('Habilitar memória do perfil'), profile.memory, value => update('memory', value))),
      profileHistory(profile, published),
      el('div', 'lp-editor-actions', buttons(diagnose, onRoutes && !isOrch && button(t('Ver rotas'), () => onRoutes({ profileId: profile.id })),
        button(t('Exportar perfil'), async () => {
          try { await onExport(profileForExport(profile)) }
          catch { setStatus(t('Falha ao exportar o perfil.'), 'lp-warn') }
        })),
      buttons(button(t('Salvar rascunho'), () => save(profile, true), { disabled: !onSave }),
        button(t('Salvar perfil'), () => save(profile, false), { kind: 'lp-strong', disabled: !onSave }))))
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
    const columns = ['MCP', t('Catálogo'), t('Teste do perfil')].map(value => th('col', value))
    table.append(title, el('thead', '', el('tr', '', ...columns, ...shortHeading)), body)
    function drawMatrix() {
      body.replaceChildren()
      for (const entry of catalog) {
        const linked = team.find(profile => profile.id === profileId)?.mcp?.includes(entry.name)
        const key = profileId + '\u0000' + entry.name
        const result = probeResults.get(key)
        const probe = button(t('Testar'), async () => {
          probe.disabled = true
          const requestedId = profileId
          feedback.textContent = t('Testando {name}…', { name: entry.name })
          try {
            const outcome = await onProbe({ name: entry.name, profileId: requestedId, revision: current.revision })
            probeResults.set(key, { status: Object.hasOwn(probeStatus, outcome?.status) ? outcome.status : 'unknown',
              message: narrowText(outcome?.message) })
          } catch {
            probeResults.set(key, { status: 'error', message: t('Não foi possível concluir o teste.') })
          }
          if (profileId === requestedId) {
            feedback.textContent = ''
            drawMatrix()
          }
        }, { disabled: !linked || !onProbe })
        probe.setAttribute('aria-label', t('Testar {name}', { name: entry.name }))
        body.append(el('tr', '', th('row', entry.name), el('td', '', statusText(entry.status)),
          el('td', '', el('div', 'lp-probe', result && tag(t(probeStatus[result.status]), result.status === 'operational' ? 'lp-good' : ''),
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
      hint(t('A disponibilidade vem do catálogo. O teste verifica a integração para o perfil selecionado.')),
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
    if (area === 'profiles') stage.replaceChildren(el('div', 'lp-workspace', renderProfileList(), renderEditor()))
    else stage.replaceChildren(area === 'skills' ? renderSkills() : renderIntegrations())
    for (const details of stage.querySelectorAll('details.lp-fold')) {
      details.open = openDetails.has(details.firstChild.textContent)
    }
  }

  render()
  return () => { if (shell.parentNode === host) shell.remove() }
}
