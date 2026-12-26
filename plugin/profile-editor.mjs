import { agentLabel } from './agents.mjs'
import { localeTag, mark, t, tn } from './i18n.mjs'
import { esc } from './ui.mjs'
import { avatarMarkup, chevron, placeRail, profileTags } from './team-list.mjs'
import { modelPicker, providerModels } from './model-picker.mjs'
import { botIntegrations, integrationDetail } from './mcp-list.mjs'
import { LIMITS, containsCredential, defaultProfiles, isCatalogName, isProfileId,
  newProfile, profileForExport, profileMcpNotice, skillsForTarget, httpTransport, validateDraftProfiles, validateProfiles, validateSkillMarkdown } from './profiles.mjs'
import { skillSuggestions } from './skill-suggestions.mjs'
import { candidates, suggestions } from './mcp-suggestions.mjs'
import { bindingOf, eligible, sameBinding, blockedServer } from './mcp-catalog.mjs'

const views = [
  ['profiles', mark('Perfis')],
  ['skills', mark('Biblioteca')],
  ['integrations', mark('Integrações')],
]
const fieldNames = { nome: mark('Nome'), funcao: mark('Função'), avatar: mark('Ícone'), agente: mark('Agente'), modelo: mark('Modelo'),
  esforco: mark('Esforço'), alternativas: mark('Alternativas'), soul: mark('Instruções'), skills: mark('Skills'), projectSkills: mark('Skills por projeto'), mcpBindings: mark('Origens dos MCPs'), mcp: mark('MCPs'),
  github_toolsets: mark('Toolsets do GitHub'), tools: mark('Ferramentas'), permissions: mark('Permissões'),
  communication: mark('Comunicação'), memory: mark('Memória'), enabled: mark('Ativação') }
const probeStatus = { operational: mark('Operacional'), available: mark('Disponível'), unavailable: mark('Indisponível'), unknown: mark('Sem confirmação'),
  error: mark('Falha no teste') }
const catalogStatus = { stale: mark('Desatualizado'), available: mark('Disponível'), unavailable: mark('Indisponível'), missing: mark('Ausente'),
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
  section, models = {}, agents = [], integrationsFailed = false, loadBotIntegrations, skillTargets = [], onStack, onEvidence, onDecline,
  discoveryStatus, onRefresh, onSave, onDiagnose, onSkill, onSkillRead, onProbe, onListHttp, onExport = exportFile, onRoutes }) {
  let current = domain
  let area = views.some(([id]) => id === section) ? section : 'profiles'
  // A aba abre com a equipe inteira à vista; tocar num perfil abre o editor.
  let selected = null
  let editorTab = 'model'
  let settled = false
  let railWatch
  let selectedSkill = ''
  let creating = false
  let beforeSave = false
  let savedHistory = [...versions]
  const edits = new Map()
  const probeResults = new Map()
  const pendingProbes = new Set()
  const httpListings = new Map()
  const suggestionProjects = new Map()
  const mcpQueries = new Map()
  const stacks = new Map()
  const evidences = new Map()
  const usesSkill = (profile, name) => profile.skills.includes(name) ||
    profile.projectSkills?.some(scope => scope.skills.includes(name))
  let listingGeneration = 0
  async function loadTools(profile, row, repo) {
    const binding = bindingOf(row)
    const key = JSON.stringify([profile.id, profile.agente, binding, repo])
    if (httpListings.get(key)?.loading) return
    const token = { loading: true }
    httpListings.set(key, token)
    try {
      const listing = await onListHttp({ binding, profileId: profile.id, agent: profile.agente, repo })
      if (!Array.isArray(listing?.tools) || listing.tools.some(tool => !isCatalogName(tool?.name))) throw new Error('tools')
      if (httpListings.get(key) === token) httpListings.set(key, {
        tools: [...new Map(listing.tools.map(tool => [tool.name,
          { name: tool.name, description: narrowText(tool.description) }])).values()],
      })
    } catch {
      if (httpListings.get(key) === token) httpListings.set(key, { error: true })
    }
  }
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
        description: current.skillOverrides[name].match(/^description:\s*(.+)$/m)?.[1]?.slice(0, 200) ?? '',
        status: validateSkillMarkdown(current.skillOverrides[name]) ? 'invalid' : 'available', override: true })
    }
    const references = allReferences().flatMap(profile => [profile, ...(profile.projectSkills ?? [])])
    return withReferences([...catalog.values()], references, 'skills', 'missing')
  }
  const identifiable = row => ['orca', 'policy'].includes(row.source) &&
    [row.host, row.id, row.transport].every(isCatalogName)
  const usable = (row, profile) => identifiable(row) ? eligible(row, profile) :
    ['legacy', 'pending'].includes(row.source) ? [...profiles(), ...drafts()].some(saved =>
      saved.id === profile.id && saved.mcp.includes(row.name)) :
    !['missing', 'unavailable', 'invalid', 'stale'].includes(row.status)
  const linked = (profile, row) => {
    if (!profile?.mcp?.includes(row.name)) return false
    const binding = profile.mcpBindings?.find(entry => entry.name === row.name)
    return binding ? sameBinding(binding, row) : !identifiable(row)
  }
  const integrationCatalog = () => {
    const rows = integrations.map(row => {
      const bot = fromBot.state.items.find(item => item.name === row.name)
      return bot ? { ...row, access: bot.access } : row
    })
    for (const row of fromBot.state.items) {
      if (!rows.some(item => item.name === row.name)) rows.push(row)
    }
    for (const profile of allReferences()) {
      for (const name of profile.mcp) {
        if (rows.some(row => row.name === name && linked(profile, row))) continue
        const binding = profile.mcpBindings?.find(row => row.name === name)
        rows.push(binding ? { ...binding, status: 'missing' } : { name, source: 'legacy', status: 'unknown' })
      }
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name, localeTag()))
  }
  const fromBot = botIntegrations(loadBotIntegrations, () => {
    if (shell.parentNode === host && editorTab === 'mcp') refreshMcp?.()
  })
  let refreshMcp = null
  const integrationText = (item, lead) => integrationDetail(item.source ? item : null,
    { lead, failed: integrationsFailed || fromBot.pending() })
  const sourceLabel = row => row.source === 'pending' ? t('Rascunho antigo · selecione a origem') : row.source === 'legacy' ? t('Legado · por nome') :
    [row.source === 'policy' ? t('Política local') : row.source === 'bot' ? t('Próprio do bot') : row.source === 'agent' ? t('Configurado no agente do bot') : 'Orca', row.transport, row.id].filter(Boolean).join(' · ')
  const availability = (row, profile) => {
    if (!identifiable(row)) return integrationText(row, profile?.id === 'orchestrator')
    if (row.status !== 'available') return statusText(row.status)
    if (!usable(row, profile)) return t('Não autorizado para este perfil')
    if (row.source === 'policy') return t('Teste local') + ' · ' + t('Diagnóstico')
    if (blockedServer(row)) return t('Bloqueado')
    if (profile?.id === 'orchestrator') return t('Gerido no Orca')
    const scopes = profile?.mcpBindings?.find(binding => sameBinding(binding, row))?.access
    return scopes?.length ? tn(scopes.length, 'Ferramentas selecionadas em {n} projeto', 'Ferramentas selecionadas em {n} projetos') :
      t('Catalogado · requer seleção de ferramentas por projeto')
  }
  let refreshing = false
  function catalogControls() {
    const messages = {
      unavailable: t('Orca indisponível. As preferências foram preservadas.'),
      unsupported: t('A versão da CLI não forneceu um catálogo compatível.'),
      timeout: t('O Orca demorou para responder. Atualize o catálogo para tentar novamente.'),
      partial: t('Algumas entradas não puderam ser identificadas.'),
    }
    const refresh = button(t('Atualizar catálogo'), async () => {
      if (refreshing) return
      listingGeneration++
      httpListings.clear()
      refreshing = true
      refresh.disabled = true
      try {
        const result = await onRefresh()
        integrations = result.integrations
        integrationsFailed = !['ready', 'partial'].includes(result.discoveryStatus)
        discoveryStatus = result.discoveryStatus
        probeResults.clear()
        httpListings.clear()
      } catch {
        discoveryStatus = 'unavailable'
        integrations = integrations.map(entry => ({ ...entry, status: 'stale' }))
      } finally {
        refreshing = false
        if (shell.parentNode === host) render()
      }
    }, { disabled: refreshing })
    return el('div', '', onRefresh && refresh, messages[discoveryStatus] && notify(messages[discoveryStatus]))
  }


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
    evidences.clear()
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

  // Nomes dos modelos como o Orca mostra. Até chegarem, vale o identificador.
  const modelNames = new Map()
  const asked = new Set()
  function learnModels(items) {
    for (const agent of new Set(items.map(item => item.agente))) {
      if (!agent || asked.has(agent)) continue
      asked.add(agent)
      providerModels(agent).then(rows => {
        for (const row of rows) modelNames.set(agent + ' ' + row.id, row.label)
        for (const tag of stage.querySelectorAll('[data-tl-model]')) tag.textContent = modelNames.get(tag.dataset.tlModel) ?? tag.textContent
      }, () => asked.delete(agent))
    }
  }

  // No painel estreito o perfil ocupa a tela, e este botão volta para a lista.
  const backButton = () => button('← ' + t('Equipe'), closeProfile, { kind: 'lp-link lp-back' })

  function teamRow(item, index) {
    const { id } = item
    const changed = edits.has(id)
    const draft = !changed && Boolean(pending(id) || !profiles().some(profile => profile.id === id))
    const mark = changed ? t('Pendente') : draft ? t('Rascunho') : ''
    const open = id === selected && !creating
    return `<li class="tl-item" data-tl-item="${esc(id)}" style="--i:${index}">
      <button type="button" class="tl-main${changed ? ' st-dirty' : draft ? ' st-saved' : ''}" data-st-role="${esc(id)}" aria-pressed="${open}">
        <span class="st-avatar" aria-hidden="true">${avatarMarkup(item)}</span>
        <span class="tl-text"><span class="tl-name"><b>${esc(item.nome || id)}</b>${chevron}</span>
          ${item.funcao ? `<small>${esc(item.funcao)}</small>` : ''}
          ${profileTags(item, modelNames.get(item.agente + ' ' + item.modelo),
            `<span class="tl-tag lp-mark" data-st-mark${mark ? '' : ' hidden'}>${esc(mark)}</span>`)}</span></button></li>`
  }

  // A equipe aparece como na montagem: a lista ligada ao orquestrador por um trilho.
  function renderTeam() {
    const items = listed()
    const inside = items.filter(item => item.enabled), outside = items.filter(item => !item.enabled)
    const scene = el('div', 'lp-list')
    scene.innerHTML = `<div class="tl-stage" style="--n:${inside.length}"><span class="tl-rail" aria-hidden="true"><i></i></span>
        <ul class="tl-list" aria-label="${esc(t('Na equipe'))}">${inside.map(teamRow).join('')}</ul></div>
      ${outside.length ? `<section class="tl-out"><h2>${esc(t('Fora da equipe'))}</h2>
        <ul class="tl-list" aria-label="${esc(t('Fora da equipe'))}">${outside.map((item, i) => teamRow(item, inside.length + i)).join('')}</ul></section>` : ''}
      <button type="button" class="lp-add" data-lp-new aria-pressed="${creating}">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>${esc(t('Novo perfil'))}</button>
      ${edits.size ? `<p class="lp-pending" aria-live="polite">${esc(tn(edits.size, '{n} com alterações pendentes', '{n} com alterações pendentes'))}</p>` : ''}`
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
    // O trilho acompanha a altura das linhas, que muda com a largura do painel.
    railWatch?.disconnect()
    const { ResizeObserver } = host.ownerDocument.defaultView
    railWatch = new ResizeObserver(() => placeRail(scene.querySelector('.tl-stage')))
    railWatch.observe(scene)
    learnModels(items)
    const team = el('div', 'st-team lp-team' + (settled ? ' tl-settled' : ''), scene,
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
    return el('section', 'st-editor lp-editor lp-new', backButton(), el('header', 'st-ed-head', avatar, heading),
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
        if (mark) Object.assign(mark, { textContent: t('Pendente'), hidden: false })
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
    const selectedMcp = profile.mcp ?? []
    const toolsets = field(t('Toolsets do GitHub'), input(profile.github_toolsets, value => update('github_toolsets', value.trim()),
      { maxlength: 320, placeholder: 'repos,issues,pull_requests,actions' }), t('Acesso somente leitura.'))
    toolsets.hidden = !selectedMcp.includes('GitHub') || (!profile.github_toolsets &&
      profile.mcpBindings?.some(row => row.name === 'GitHub' && row.source === 'orca'))
    const rows = integrationCatalog()
    const mcpChoices = rows.length ? el('div', 'lp-choices lp-mcp-choices') : hint(t('Nenhum MCP listado no domínio.'))
    const listingKey = (row, repo) => JSON.stringify([profile.id, profile.agente, bindingOf(row), repo])
    const repo = suggestionProjects.get(profile.id) ?? current.repos[0]
    const listing = row => httpListings.get(listingKey(row, repo))
    const controls = new Map()
    const available = candidates(profile, rows.filter(identifiable)).filter(httpTransport)
    const effectiveProfile = { ...profile, skills: skillsForTarget(profile, skillTargets.find(t => t.alias === repo)) }
    const suggestionsView = () => {
      const panel = el('div', 'lp-suggestions', el('h3', '', t('Sugestões por capacidade')),
        hint(t('O papel e as skills orientam as sugestões. Confira o projeto e marque as ferramentas manualmente.')))
      const project = choice(repo, current.repos.map(name => [name, name]), value => {
        suggestionProjects.set(profile.id, value)
        rerender()
      }, t('Projeto das sugestões'))
      const missing = available.filter(row => !listing(row)?.tools)
      const loading = available.some(row => listing(row)?.loading)
      panel.append(field(t('Projeto das sugestões'), project))
      if (available.length && onListHttp) {
        const inspect = button(loading ? t('Consultando ferramentas…') : t('Analisar ferramentas HTTP ({n})', { n: missing.length }), async () => {
          const generation = listingGeneration
          const queue = [...missing]
          const agent = profile.agente
          const run = async () => {
            while (queue.length && generation === listingGeneration && selected === profile.id &&
                editorTab === 'mcp' && profile.agente === agent &&
                shell.parentNode === host && area === 'profiles' &&
                (suggestionProjects.get(profile.id) ?? current.repos[0]) === repo) {
              await loadTools(profile, queue.shift(), repo)
            }
          }
          const pending = Promise.all([run(), run()])
          rerender()
          await pending
          if (shell.parentNode === host && generation === listingGeneration) rerender()
        }, { disabled: loading || !missing.length || refreshing })
        panel.append(inspect, hint(t('Consulta apenas o catálogo de ferramentas dos servidores HTTP elegíveis para este projeto.')))
        const failed = available.filter(row => listing(row)?.error)
        if (failed.length) panel.append(notify(t('Falha na listagem de {names}. Tente novamente.', { names: failed.map(row => row.name).join(', ') })))
      }
      for (const { title, matches, fallback } of suggestions(effectiveProfile, rows.filter(identifiable), listing)) {
        const section = el('div', 'lp-capability', el('strong', '', t(title)))
        if (!matches.length) section.append(hint(t('Sem sugestão. {fallback}', { fallback: t(fallback) })))
        for (const { row, names } of matches) {
          const label = names.length ? tn(names.length, '{n} ferramenta de leitura', '{n} ferramentas de leitura') : t('indício pelo nome')
          const view = button(t('Ver {name}', { name: row.name }), () => {
            if (controls.get(row)?.closest('.lp-mcp-entry')?.hidden) {
              mcpSearch.querySelector('input').value = ''
              filterMcp('')
            }
            const control = controls.get(row)
            control?.focus()
            control?.scrollIntoView({ block: 'center' })
          }, { kind: 'lp-link' })
          section.append(el('div', 'lp-match', view, el('small', '', sourceLabel(row) + ' · ' + label),
            names.length ? hint(names.join(', ')) : null))
        }
        panel.append(section)
      }
      return panel
    }
    const httpAccess = row => {
      const binding = profile.mcpBindings?.find(item => sameBinding(item, row))
      const key = listingKey(row, repo)
      const result = httpListings.get(key)
      const projectAccess = binding?.access?.find(item => item.repo === repo)
      const selectedTools = projectAccess?.tools ?? []
      const content = el('div', 'lp-http-access', hint(t('Selecione ferramentas de leitura por projeto. A seleção entra no briefing dos workers nativos; não impõe bloqueio técnico. A listagem não comprova execução operacional.')))
      content.append(field(t('Projeto para {name}', { name: row.name }), choice(repo, (current.repos ?? []).map(name => [name, name]), value => {
        suggestionProjects.set(profile.id, value)
        rerender()
      }, t('Projeto para {name}', { name: row.name }))))
      content.append(button(result?.loading ? t('Listando ferramentas…') : t('Listar ferramentas de leitura de {name}', { name: row.name }), async () => {
        if (httpListings.get(key)?.loading) return
        const pending = loadTools(profile, row, repo)
        rerender()
        await pending
        if (shell.parentNode === host) rerender()
      }, { disabled: !onListHttp || !repo || result?.loading || row.status !== 'available' }))
      if (result?.error) content.append(notify(t('Falha ao listar ferramentas. As concessões existentes foram preservadas.')))
      for (const name of selectedTools.filter(name => !result?.tools?.some(tool => tool.name === name))) {
        content.append(toggle(t('{name} · vínculo salvo, sem confirmação', { name }), true, () => {
          const tools = selectedTools.filter(tool => tool !== name)
          binding.access = binding.access.filter(scope => scope.repo !== repo)
          if (tools.length) binding.access.push({ ...projectAccess, tools })
          if (!binding.access.length) delete binding.access
          remember()
          rerender()
        }))
      }
      if (result?.tools) {
        content.append(hint(result.tools.length ? t('Marque apenas as ferramentas que este perfil pode consultar.') : t('Nenhuma ferramenta de leitura disponível para este projeto.')))
        const list = el('div', 'lp-http-tools')
        const filter = value => {
          result.query = value
          const query = value.trim().toLocaleLowerCase()
          for (const label of list.children) label.hidden = !label.textContent.toLocaleLowerCase().includes(query)
        }
        if (result.tools.length > 5) content.append(field(t('Buscar por nome ou função'), input(result.query, filter, { type: 'search' })))
        for (const tool of result.tools) list.append(toggle(tool.name + (tool.description ? ' · ' + tool.description : ''),
          selectedTools.includes(tool.name), enable => {
            const access = (binding.access ?? []).filter(item => item.repo !== repo)
            const tools = selectedTools.filter(name => name !== tool.name)
            if (enable) tools.push(tool.name)
            if (tools.length) access.push({ ...projectAccess, repo, tools })
            if (access.length) binding.access = access
            else delete binding.access
            remember()
            rerender()
          }, !selectedTools.includes(tool.name) && selectedTools.length >= LIMITS.tools))
        filter(result.query ?? '')
        content.append(list)
      }
      return content
    }
    for (const row of rows) {
      const entry = el('div', 'lp-mcp-entry')
      mcpChoices.append(entry)
      const checked = linked(profile, row)
      const conflict = !checked && profile.mcp.includes(row.name)
      const description = conflict ? t('Desmarque o vínculo anterior para trocar a origem') : availability(row, profile)
      entry.append(toggle([row.name, sourceLabel(row), description].join(' · '), checked, enable => {
        const names = profile.mcp.filter(name => name !== row.name)
        const bindings = (profile.mcpBindings ?? []).filter(item => item.name !== row.name)
        if (enable) {
          names.push(row.name)
          if (identifiable(row)) bindings.push(bindingOf(row))
        }
        if (bindings.length) profile.mcpBindings = bindings
        else delete profile.mcpBindings
        update('mcp', names)
        if (row.name === 'GitHub') {
          update('github_leitura', enable)
          if (!enable) update('github_toolsets', '')
        }
        rerender()
      }, !checked && (conflict || !usable(row, profile) || blockedServer(row))))
      controls.set(row, entry.querySelector('input'))
      if (checked && identifiable(row) && profile.mcpBindings?.some(binding => sameBinding(binding, row)) && row.source === 'orca' && !isOrch && !blockedServer(row)) {
        if (row.name === 'GitHub' && profile.github_toolsets) {
          entry.append(hint(t('O Orca não informa toolsets do GitHub. Os toolsets salvos entram no briefing e não impõem bloqueio técnico nos workers nativos.')))
        } else if (['http', 'streamable-http'].includes(row.transport)) entry.append(httpAccess(row))
        else entry.append(hint(t('Este transporte do Orca não oferece seleção HTTP neste editor.')))
      }
    }
    const filterMcp = value => {
      mcpQueries.set(profile.id, value)
      const query = value.trim().toLocaleLowerCase(localeTag())
      for (const entry of mcpChoices.children) entry.hidden = !entry.textContent.toLocaleLowerCase(localeTag()).includes(query)
    }
    filterMcp(mcpQueries.get(profile.id) ?? '')
    const mcpSearch = field(t('Buscar MCP'), input(mcpQueries.get(profile.id), filterMcp, { type: 'search' }))
    const projectPanel = el('div', 'lp-project-skills')
    const target = skillTargets.find(row => row.alias === repo)
    const projectScope = profile.projectSkills?.find(row => row.targetKey === target?.key)
    const scopedSkills = projectScope?.skills ?? []
    const library = skillCatalog()
    function drawProjectSkills() {
      const state = stacks.get(target.key)
      const tags = state?.tags ?? []
      const matches = skillSuggestions(profile, roles, library, tags)
      const byName = new Map(matches.map(item => [item.name, item]))
      const selected = new Set(profile.skills)
      const setExtra = (name, enabled) => {
        const rest = (profile.projectSkills ?? []).filter(scope => scope.targetKey !== target.key)
        const extra = enabled ? [...scopedSkills, name] : scopedSkills.filter(skill => skill !== name)
        if (extra.length) rest.push({ targetKey: target.key, skills: extra })
        if (rest.length) profile.projectSkills = rest
        else delete profile.projectSkills
        remember()
        rerender()
      }
      const option = name => {
        const match = byName.get(name)
        const reason = match?.stack.length ? match.stack.join(', ') : match ? t('Papel') : ''
        const shared = selected.has(name)
        const extra = scopedSkills.includes(name)
        const label = [name, reason, shared ? t('Todos os projetos') : ''].filter(Boolean).join(' · ')
        if (shared && !extra) return hint(label)
        return toggle(label, extra, value => setExtra(name, value),
          !extra && new Set([...profile.skills, ...scopedSkills]).size >= LIMITS.skills)
      }
      const list = el('div', 'lp-choices')
      // Com a sugestão por evidência ligada, ela substitui a lista por papel e mostra o arquivo que a justifica.
      const proof = evidences.get(evidenceKey)?.value?.suggestions ?? null
      const proven = proof?.filter(row => row.source === 'legion' || row.source === 'domain')
      if (proven) {
        byName.clear()
        for (const row of proven) byName.set(row.name, { name: row.name, stack: row.technologies })
      }
      for (const name of new Set([...scopedSkills, ...(proven ?? matches).map(match => match.name)])) list.append(option(name))
      const details = proof && el('div', 'lp-choices', ...proof.filter(row => row.evidence.length || row.pending.length || !proven.includes(row)).map(row => {
        const external = !proven.includes(row)
        const places = row.modules.length > 1 || (row.modules[0] ?? '.') !== '.' ? t('Módulos: {names}', { names: row.modules.join(', ') }) : ''
        return el('div', 'lp-capability', el('strong', '', row.name + (external ? ' · ' + row.source.toLocaleUpperCase(localeTag()) : '')),
          hint([row.evidence.length ? t('Evidência: {files}', { files: row.evidence.join(', ') }) : '', places,
            row.pending.length ? t('Versão da tecnologia não comprovada') : '', external ? row.bound ? t('Já vinculada a este perfil') : row.approved ? t('Aprovada: vincule em Fontes') : t('Só no catálogo: revise em Fontes') : '',
            row.bytes ? t('{n} bytes a mais no briefing', { n: new Intl.NumberFormat(localeTag()).format(row.bytes) }) : ''].filter(Boolean).join(' · ')),
          onDecline && !scopedSkills.includes(row.name) && !selected.has(row.name) && button(t('Não sugerir esta versão'), async () => {
            await onDecline({ profileId: profile.id, targetKey: target.key, key: row.key, hash: row.hash }).catch(() => setStatus(t('Não foi possível guardar a recusa. Tente de novo.'), 'lp-warn'))
            loadStack(true)
          }, { kind: 'lp-link' }))
      }))
      const other = library.filter(item => item.status === 'available' && !byName.has(item.name) &&
        !selected.has(item.name) && !scopedSkills.includes(item.name))
      const status = state?.loading ? t('Identificando a stack…') : state?.error ?
        t('Stack indisponível. Sugestões baseadas no papel.') :
        [tags.join(' · ') || t('Nenhuma stack identificada.'), state?.partial && t('Leitura parcial.')].filter(Boolean).join(' ')
      projectPanel.replaceChildren(el('h3', '', t('Sugestões de skills')),
        field(t('Projeto das skills'), choice(repo, current.repos.map(alias => [alias, alias]), value => {
          suggestionProjects.set(profile.id, value)
          rerender()
        }, t('Projeto das skills'))),
        notify(status), button(t('Atualizar stack'), () => loadStack(true), { disabled: state?.loading }),
        hint(t('Marque para adicionar somente a este projeto. As skills compartilhadas continuam ativas.')),
        list.childElementCount ? list : hint(t('Sem sugestões específicas para este perfil.')),
        ...(details?.childElementCount ? [details] : []),
        other.length ? fold(t('Outras skills para este projeto'), el('div', 'lp-choices', ...other.map(item => option(item.name)))) : null)
    }
    // Depende do perfil, ao contrário da stack. Desligada ou sem resposta, vale o seletor de sempre.
    const evidenceKey = profile.id + ' ' + target?.key
    function loadEvidence(force) {
      if (!onEvidence || (!force && evidences.has(evidenceKey))) return
      const row = {}
      evidences.set(evidenceKey, row)
      void Promise.resolve().then(() => onEvidence({ profileId: profile.id, repo, skills: profile.skills })).then(result => {
        if (evidences.get(evidenceKey) !== row) return
        if (!result?.enabled) { evidences.delete(evidenceKey); return }
        row.value = result
        if (projectPanel.isConnected) drawProjectSkills()
      }).catch(() => { if (evidences.get(evidenceKey) === row) evidences.delete(evidenceKey) })
    }
    function loadStack(force = false) {
      if (!projectPanel.isConnected || !target || !onStack) return
      let state = stacks.get(target.key)
      if (!state || (force && !state.loading)) {
        state = { loading: true }
        stacks.set(target.key, state)
        state.pending = Promise.resolve().then(() => onStack(repo)).then(result => {
          state.tags = result.tags
          state.partial = result.partial
        }).catch(() => { state.error = true }).finally(() => { state.loading = false })
      }
      loadEvidence(force)
      drawProjectSkills()
      if (state.loading) state.pending.then(() => {
        if (projectPanel.isConnected && stacks.get(target.key) === state) drawProjectSkills()
      })
    }
    const rerender = () => {
      render()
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
        const reference = roles.find(role => role.chave === profile.id)?.soul
        return [reference && reference !== profile.soul &&
          fold(t('Comparar com a versão em uso') + ' · Legion', compare(profile.soul, reference)),
        el('div', 'lp-grid',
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
        if (!isOrch && target && onStack) drawProjectSkills()
        return [el('div', 'lp-pane-head', hint(t('Skills de todos os projetos')),
          button(t('Consultar biblioteca'), () => openLibrary(), { kind: 'lp-link' })),
        pickList(library.map(item => [item.name, item.name]), () => profile.skills, value => {
          update('skills', value)
          rerender()
        }, { empty: t('Nenhuma skill listada no domínio.'), search: true, label: t('Skills') }),
        !isOrch && target && onStack ? projectPanel : null]
      },
      mcp() {
        fromBot.start()
        const note = fromBot.note()
        return [hint(profileMcpNotice(profile)),
          integrationsFailed && hint(t('Não foi possível ler os MCPs do Orca.')),
          note && hint(note), catalogControls(), mcpSearch, !isOrch && suggestionsView(),
          isOrch && button(t('Abrir Integrações'), () => go('integrations'), { kind: 'lp-link' }),
          !isOrch && button(t('Desmarcar todos os MCPs'), () => {
            delete profile.mcpBindings
            update('mcp', [])
            update('github_leitura', false)
            update('github_toolsets', '')
            rerender()
          }, { kind: 'lp-link', disabled: !profile.mcp.length }), mcpChoices, toolsets]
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
        return [hint(t('Ferramentas, caminhos e comandos entram no briefing dos workers nativos; não impõem bloqueio técnico.')), el('div', 'lp-switches',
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
      if (key === 'skills') queueMicrotask(() => loadStack())
      body.classList.remove('lp-enter')
      void body.offsetWidth
      body.classList.add('lp-enter')
    }
    refreshMcp = () => {
      const search = body.querySelector('input[type=search]')
      const term = search?.value ?? ''
      const searching = search && search === document.activeElement
      render()
      const next = stage.querySelector('.lp-fields input[type=search]')
      if (!next) return
      next.value = term
      next.dispatchEvent(new Event('input'))
      if (searching) next.focus()
    }
    for (const [key, label, list] of names) {
      const tab = button(label, () => { editorTab = key; render() })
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
        const result = await onDiagnose({ profile: structuredClone(profile), repo, revision: current.revision })
        const issues = Array.isArray(result?.issues) ? result.issues : []
        const warnings = Array.isArray(result?.warnings) ? result.warnings : []
        const optional = Array.isArray(result?.evidence?.integrations?.issues) ? result.evidence.integrations.issues : []
        const findings = [...new Set([...issues, ...warnings, ...optional].map(issue => narrowText(issue)).filter(Boolean))]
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
    editor = el('section', 'st-editor lp-editor', backButton(), header,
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
        const matchesProfile = !profileFilter || profiles().some(profile => profile.id === profileFilter && usesSkill(profile, item.name))
        return terms.every(term => searchable.includes(term)) && matchesProfile &&
          (!filter || (filter === 'override' ? item.override : (item.status ?? 'unknown') === filter))
      })
      list.replaceChildren()
      if (!filtered.length) list.append(hint(t('Nenhuma skill corresponde aos filtros.')))
      for (const item of filtered) {
        const linked = profiles().filter(profile => usesSkill(profile, item.name))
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
    let repo = current.repos[0]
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
        const profile = team.find(item => item.id === profileId)
        const bound = linked(profile, entry)
        const key = JSON.stringify([current.revision, profileId, repo, entry.source, entry.id, entry.name])
        const revision = current.revision
        const result = probeResults.get(key)
        const probe = button(t('Testar'), async () => {
          if (pendingProbes.has(key) || current.revision !== revision) return
          pendingProbes.add(key)
          probe.disabled = true
          const requestedId = profileId
          const requestedRepo = repo
          feedback.textContent = t('Testando {name}…', { name: entry.name })
          let outcome
          try {
            outcome = await onProbe({ repo: requestedRepo, name: entry.name, profileId: requestedId, revision })
          } catch {
            outcome = { status: 'error', message: t('Não foi possível concluir o teste.') }
          } finally {
            pendingProbes.delete(key)
          }
          if (current.revision !== revision) return
          probeResults.set(key, { status: Object.hasOwn(probeStatus, outcome?.status) ? outcome.status : 'unknown',
            message: narrowText(outcome?.message) })
          if (profileId === requestedId && repo === requestedRepo) {
            feedback.textContent = ''
            drawMatrix()
          }
        }, { disabled: !bound || !onProbe || pendingProbes.has(key) || entry.status === 'missing' ||
          (profile.id !== 'orchestrator' && identifiable(entry) && entry.source === 'orca' && !profile.mcpBindings?.some(row => sameBinding(row, entry) &&
            row.access?.some(scope => scope.repo === repo))) })
        probe.setAttribute('aria-label', t('Testar {name}', { name: bound ? entry.name : entry.name + ' · ' + sourceLabel(entry) }))
        body.append(el('tr', '', th('row', entry.name + ' · ' + sourceLabel(entry)), el('td', '', availability(entry, profile)),
          el('td', '', el('div', 'lp-probe', result && tag(t(probeStatus[result.status]), result.status === 'operational' ? 'lp-good' : ''),
            bound ? probe : hint(t('Sem vínculo')), result?.message && hint(result.message))),
          ...team.map(profile => el('td', 'lp-matrix-mark', linked(profile, entry) ? t('Vinculado') : '—'))))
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
      hint(t('Escolha os vínculos em Perfis → MCP. O teste HTTP confere as ferramentas selecionadas sem consultar dados.')),
      catalogControls(),
      field(t('Perfil para teste'), filter),
      field(t('Projeto para teste'), choice(repo, current.repos.map(alias => [alias, alias]), value => {
        repo = value
        feedback.textContent = ''
        drawMatrix()
      })), feedback, catalog.length ? scroll : hint(t('Nenhum MCP listado neste domínio.')))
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

  // Uma mudança em Fontes vale na hora, sem desmontar o editor nem perder edições.
  const refreshEvidence = () => {
    evidences.clear()
    if (area === 'profiles' && selected && editorTab === 'skills') render()
  }
  host.addEventListener('legion-sources', refreshEvidence)
  render()
  return () => { host.removeEventListener('legion-sources', refreshEvidence); railWatch?.disconnect(); listingGeneration++; httpListings.clear(); if (shell.parentNode === host) shell.remove() }
}
