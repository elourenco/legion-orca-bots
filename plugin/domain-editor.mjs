import { containsCredential, isProfileId, verifierIndependence } from './profiles.mjs'
import { mountProfiles } from './profile-editor.mjs'
import { mountRoutes } from './route-editor.mjs'
import { mountSources } from './sources-ui.mjs'
import { errorMessage, esc, icon, patchView, request } from './ui.mjs'
import { teamCard } from './team-cards.mjs'
import { agentLabel, isAgentId } from './agents.mjs'
import { compare as byName, localeTag, mark, t, tn } from './i18n.mjs'
import { auditView, doctorView } from './doctor-ui.mjs'

const panes = [
  ['profiles', 'Perfis e acessos'],
  ['sources', 'Fontes'],
  ['routes', 'Rotas'],
  ['diagnosis', 'Diagnóstico'],
  ['activation', 'Ativação'],
  ['migration', 'Migração'],
]
const maxArchive = 8 * 1024 * 1024
const partSize = 384 * 1024
const hashPattern = /^[0-9a-f]{64}$/
const labels = { create: mark('Criar'), update: mark('Atualizar'), same: mark('Igual'), conflict: mark('Divergente') }
const domainErrors = new Map([
  ['conflict', 'A revisão mudou ou já existe um domínio com este nome e workspace. Confira os dados e recarregue a versão antes de tentar novamente.'],
  ['binding', 'Não foi possível confirmar o vínculo. Confira se o cadastro local está disponível e livre para este domínio.'],
  ['profile', 'O domínio recusou um perfil. Confira os campos, referências e permissões.'],
  ['skill', 'Não foi possível confirmar a skill. Confira o identificador e o conteúdo.'],
  ['secret', 'A gravação foi bloqueada porque o conteúdo contém uma credencial reconhecível.'],
  ['integrity', 'A leitura encontrou um arquivo incompatível. Revise os arquivos do cadastro antes de continuar.'],
  ['busy', 'O bot está ocupado ou há sessões sem confirmação. Aguarde a conclusão e confira novamente.'],
  ['bootstrap', 'Ativação sem confirmação. Confira a prévia antes de retomar. Em caso de divergência, verifique o backup local.'],
  ['capacity', 'O conteúdo excedeu o limite de armazenamento ou de transferência do painel.'],
  ['deleteBusy', 'A equipe tem entregas em andamento ou sessões reservadas. Conclua ou cancele antes de excluir.'],
])
export const problem = error => domainErrors.has(error?.message) ? t(domainErrors.get(error.message)) :
  errorMessage(error instanceof Error ? error : new Error())
const option = (value, label, selected, disabled) => '<option value="' + esc(value) + '"' +
  (value === selected ? ' selected' : '') + (disabled ? ' disabled' : '') + '>' + esc(label) + '</option>'
const action = (name, title, primary = false, disabled = false) =>
  '<button type="button" data-de-action="' + name + '"' + (primary ? ' class="de-primary"' : '') +
  (disabled ? ' disabled' : '') + '>' + title + '</button>'
const field = (title, control) => '<label class="de-field"><span>' + title + '</span>' + control + '</label>'
const help = text => '<p class="de-hint">' + esc(text) + '</p>'
const safeText = value => typeof value === 'string' && !containsCredential(value) ? value : ''
const safeName = value => /^[\p{L}\d][\p{L}\d._ -]{0,127}$/u.test(value)
const operationId = () => crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"

const reasonText = {
  remote: () => t('está em outro computador; o Legion só usa bots locais'),
  agent: bot => t('o Orca informou um agente inválido ({agent})', { agent: bot.agent || t('desconhecido') }),
  metadata: () => t('o bot.json não confere com o cadastro do Orca'),
  duplicate: () => t('aparece mais de uma vez no Orca'),
}
const fold = value => String(value ?? '').trim().toLocaleLowerCase(localeTag()).normalize('NFD').replace(/\p{M}/gu, '')

// Explains every bot the orchestrator picker leaves out. A bot already bound
// to another team stays out: store.saveDomain refuses a second binding.
export function botChoices({ bots = [], skipped = [], domains = [], ownId = null } = {}) {
  const owners = new Map(domains.filter(item => item.botId && item.id !== ownId).map(item => [item.botId, item.name]))
  const available = []
  const ignored = []
  for (const bot of bots) {
    if (owners.has(bot.id)) ignored.push({ id: bot.id, name: bot.label || bot.name, agent: bot.agent, reason: 'bound', team: owners.get(bot.id) })
    else if (!isAgentId(bot.agent)) ignored.push({ id: bot.id, name: bot.label || bot.name, agent: bot.agent, reason: 'agent' })
    else available.push(bot)
  }
  for (const row of skipped) {
    if (row && Object.hasOwn(reasonText, row.reason)) ignored.push({ id: row.id, name: row.name || row.id, agent: row.agent, reason: row.reason })
  }
  return { available, ignored }
}

export function ignoredReason(row) {
  if (row.reason === 'bound') return t('já coordena a equipe {team}. Exclua essa equipe para usar o bot aqui.', { team: row.team })
  return Object.hasOwn(reasonText, row.reason) ? reasonText[row.reason](row) : t('indisponível para o Legion')
}

// Same name as the team first, then a bot that already carries a Legion skill.
export function recommendBot(all, teamName = '') {
  const available = all.filter(bot => !bot.inUse)
  const name = fold(teamName)
  const same = name ? available.filter(bot => fold(bot.name) === name) : []
  if (same.length === 1) return { bot: same[0], why: 'Mesmo nome' }
  const legion = available.filter(bot => bot.legion || bot.role === 'orchestrator')
  if (legion.length === 1) return { bot: legion[0], why: 'Já tem a skill Legion' }
  if (available.length === 1) return { bot: available[0], why: '' }
  return { bot: null, why: '' }
}

export { agentLabel }

export function parseDomainFields({ name = '', workspace = '', repos = '', botId = '' }) {
  const parsed = {
    name: String(name).trim(),
    workspace: String(workspace).trim(),
    repos: [...new Set(String(repos).split(/[,\n]/).map(value => value.trim()).filter(Boolean))],
  }
  const issues = []
  if (!safeName(parsed.name)) issues.push(t('Informe um nome de domínio com até 128 caracteres.'))
  if (!/^(?:\/|~\/)[^\x00\r\n]*$/.test(parsed.workspace)) issues.push(t('Informe o caminho do workspace iniciado por / ou ~/.'))
  if (!parsed.repos.length || parsed.repos.some(name => !safeName(name))) {
    issues.push(t('Informe os nomes das pastas dos repositórios, separados por vírgula ou por linha.'))
  }
  if (botId) parsed.botId = String(botId)
  return { parsed, issues }
}

// Download sequentially because the worker invalidates the token after the last part.
export async function receiveBootstrap(meta, readPart, signal) {
  const { token, size, count } = meta ?? {}
  if (typeof token !== 'string' || !token || !Number.isSafeInteger(size) || size <= 0 ||
      size > maxArchive || count !== Math.ceil(size / partSize)) throw new Error('expired')
  const buffer = new Uint8Array(size)
  for (let index = 0; index < count; index++) {
    signal?.throwIfAborted()
    const raw = await readPart({ token, index }, signal)
    const expected = Math.min(partSize, size - index * partSize)
    if (typeof raw !== 'string' || raw.length !== 4 * Math.ceil(expected / 3)) throw new Error('expired')
    let part
    try { part = atob(raw) } catch { throw new Error('expired') }
    if (part.length !== expected) throw new Error('expired')
    for (let offset = 0; offset < part.length; offset++) buffer[index * partSize + offset] = part.charCodeAt(offset)
  }
  signal?.throwIfAborted()
  return buffer
}

export function mapLegacySelection(rows, inventory, roles) {
  const candidates = new Map(inventory.map(bot => [bot.id, bot]))
  const allowed = new Set(roles.map(role => role.chave))
  const used = new Set()
  const selection = {}
  const issues = []
  for (const [role, id] of Object.entries(rows ?? {})) {
    if (!id || !isProfileId(role) || !allowed.has(role)) continue
    const bot = candidates.get(id)
    if (!bot || !isAgentId(bot.agent) || (bot.role && bot.role !== role)) {
      issues.push(t('{role} · Cadastro fora do inventário confirmado para este papel.', { role }))
      continue
    }
    if (used.has(id)) {
      issues.push(t('{role} · Cada cadastro pode ser importado para um papel.', { role }))
      continue
    }
    used.add(id)
    selection[role] = id
  }
  if (!used.size && !issues.length) issues.push(t('Escolha pelo menos um cadastro de origem.'))
  return { selection, issues }
}

function compare(before, after) {
  const previous = safeText(before)
  const proposed = safeText(after)
  if (!previous && !proposed) return ''
  return '<div class="de-compare">' +
    '<div><b>' + esc(t('Atual')) + '</b><pre>' + esc(previous || t('Sem conteúdo exibível')) + '</pre></div>' +
    '<div><b>' + esc(t('Proposta')) + '</b><pre>' + esc(proposed || t('Sem conteúdo exibível')) + '</pre></div></div>'
}

function botOptions(inventory, selected, { label = t('Selecione o cadastro local'), short = false } = {}) {
  return option('', label, selected) + inventory.map(bot => option(bot.id,
    bot.name + (short ? '' : ' · ' + agentLabel(bot.agent)), selected)).join('')
}

function registrationHelp() {
  return '<details class="de-details"><summary>' + esc(t('Cadastrar outro bot no Orca')) + '</summary>' +
    help(t('Em Espaços de Trabalho → Bots → + → Novo bot, selecione a máquina local e crie o cadastro individual. Atualize o painel para escolher o bot aqui.')) +
    '</details>'
}

function activationDiagram(done) {
  const points = [[51,101],[369,101],[143,36],[277,36],[143,166],[277,166]]
  const icons = [
    'M5 7h14v12H5zM12 3v4M9 12v2m6-2v2',
    'M3 20v-3q0-4 5-4h4q5 0 5 4v3M7 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0M17 5q5 2 0 6m2 3q3 1 3 5',
    'M6 3h9l4 4v14H6zM9 11h7m-7 4h5', 'M8 7l-5 5 5 5m8-10 5 5-5 5',
    'M12 3l8 3v6q0 6-8 9-8-3-8-9V6zM9 12l2 2 4-4', 'M4 5h16v14H4zM7 9l3 3-3 3m6 0h4',
  ]
  const lines = points.map(([x,y]) => {
    const d = 'M210 101 Q' + x + ' 101 ' + x + ' ' + y
    return '<path d="' + d + '"/><path class="de-spark" pathLength="100" d="' + d + '"/>'
  }).join('')
  const nodes = points.map(([x,y],i) =>
    '<g transform="translate(' + x + ' ' + y + ')"><circle r="22"/><path transform="translate(-12 -12)" d="' +
    (done ? 'M4 12l5 5L20 6' : icons[i]) + '"/>' +
    (i < 2 ? '<text y="42">' + esc(i ? t('Equipe') : t('Bot Orca')) + '</text>' : '') + '</g>').join('')
  return '<div class="de-orbit" aria-hidden="true"><svg viewBox="0 0 420 202"><g class="de-links">' +
    lines + '</g>' + nodes + '</svg><img alt="" src="icone.png"></div>'
}

// Bot em uso: SOUL.md própria (ou outro arquivo editado) e/ou vínculo com outra
// equipe. Mostra o que muda; a confirmação vai junto com o hash da prévia.
export function takeoverNotice(preview) {
  const files = preview?.requiresReplacements ?? []
  return (files.length ? '<p>' + esc(t('Estes arquivos do bot têm conteúdo próprio e serão substituídos:')) + '</p>' +
      '<ul class="de-list">' + files.map(path => '<li><b>' + esc(path) + '</b></li>').join('') + '</ul>' : '') +
    (preview?.requiresRebind ? '<p>' + esc(t('O bot estava vinculado a outra equipe. O vínculo passa para esta.')) + '</p>' : '') +
    help(t('Antes de gravar, o Legion salva um backup dos arquivos atuais em ~/.orca. Servidores MCP e outras skills do bot são preservados.'))
}

export function mountTeam(host, { domain, bots = [], skipped: ignoredBots = [], domains = [], onChange, onDeleted, onSelect, onProjects, onExpand, getHostLimit, onVerified } = {}) {
  let current = domain
  let inventory = bots
  let skipped = ignoredBots
  let roster = domains
  let activePane = 'profiles'
  let scope = new AbortController()
  let disposed = false
  let writePending = false
  let selectionGeneration = 0
  let receipt
  let catalog
  let catalogPending
  let catalogGeneration = 0
  let routes
  let sources
  let profileDispose
  let legacyDrafts
  let legacySelection = {}
  let legacyPreview
  let legacyDraftId = ''
  let activationSequence = 0
  let activationPhase = 0
  let activationPreview
  // Cartões do Legion no chat do bot: undefined enquanto confere, depois { state } ou { failed }.
  let chatCards
  let archive
  let coverage
  let diagnosticId = 'orchestrator'
  // Último diagnóstico completo, a correção em prévia e a revisão para onde "Desfazer" volta.
  let doctor = null, doctorPending = null, doctorUndo = null, audit = null
  // A aba abre na lista de equipes; um cartão leva à configuração daquela equipe.
  let listing = true
  const inFlight = new Map()
  const shell = document.createElement('section')
  shell.className = 'legion-domains'
  shell.setAttribute('aria-label', t('Equipe Legion'))
  shell.innerHTML = '<div data-de-list></div><div data-de-header></div><p class="de-feedback" role="status"></p>' +
    '<div data-de-tasks></div><dialog class="de-dialog" aria-label="' + esc(t('Criar domínio')) + '"></dialog>'
  const list = shell.querySelector('[data-de-list]')
  const header = shell.querySelector('[data-de-header]')
  const status = shell.querySelector('.de-feedback')
  const tasks = shell.querySelector('[data-de-tasks]')
  const dialog = shell.querySelector('dialog')
  const panels = new Map(panes.map(([pane]) => {
    const panel = document.createElement('section')
    panel.dataset.dePane = pane
    panel.hidden = true
    return [pane, panel]
  }))
  tasks.append(...panels.values())
  host.replaceChildren(shell)

  function feedback(message = '', warning = false) {
    status.textContent = message
    status.classList.toggle('de-warning', warning)
  }

  function availableBots(ownId) {
    return botChoices({ bots: inventory, domains: roster, ownId }).available
  }

  const showingList = () => roster.length > 0 && (listing || !current)

  function drawList() {
    const add = onProjects ? 'projects' : 'create'
    patchView(list, '<header class="lg-teams-head"><h1>' + t('Equipes') + '</h1>' +
      '<p class="hint">' + t('Toque em uma equipe para configurar perfis, rotas e ativação.') + '</p></header>' +
      '<div class="lg-teams">' + roster.map((item, index) =>
        teamCard(item, index, { open: 'data-de-team', label: t('Configurar'), manage: false })).join('') +
      '<button type="button" data-de-action="' + add + '" class="lg-team-new" style="--i:' + roster.length + '">' +
      icon('plus') + t('Configurar outra equipe') + '</button></div>')
  }

  function drawHeader() {
    const back = current && roster.length ? '<button type="button" class="lg-team-back" data-de-action="teams">' +
      icon('back') + t('Equipes') + '<span class="lg-crumb">' + esc(current.name) + '</span></button>' : ''
    // Abas visíveis no lugar do antigo seletor: cada área fica a um toque.
    const menu = current ? '<div class="de-tabs" role="tablist" aria-label="' + esc(t('Gerenciar domínio')) + '">' +
      panes.map(([key, title]) => '<button type="button" role="tab" data-de-tab="' + key + '" aria-selected="' +
        (key === activePane) + '" tabindex="' + (key === activePane ? 0 : -1) + '">' + esc(t(title)) + '</button>').join('') +
      '</div>' : ''
    const remove = current ? '<button type="button" class="de-remove" data-de-action="remove" aria-label="' +
      esc(t('Excluir equipe')) + '" title="' + esc(t('Excluir equipe')) + '">' + icon('trash') + '</button>' : ''
    const lead = inventory.find(bot => bot.id === current?.botId)
    const binding = current && (lead ? t('Bot · {name}', { name: lead.name }) : current.botId ?
      t('Cadastro vinculado fora do inventário') : t('Domínio sem bot vinculado'))
    header.innerHTML = back + '<div class="de-heading"><div><h1>' + (current ? esc(current.name) : t('Equipe')) + '</h1>' +
      (binding ? '<p class="de-meta">' + esc(binding) + '</p>' : '') + '</div><div class="de-head-actions">' +
      (onProjects ? action('projects', t('Nova equipe')) : current ? action('create', t('Novo domínio')) : '') + remove + '</div></div>' +
      menu
    // As abas rolam na horizontal em telas estreitas: a ativa fica à vista e as bordas esmaecem onde há mais.
    const strip = header.querySelector('.de-tabs')
    if (strip) {
      const edges = () => {
        strip.classList.toggle('de-more-start', strip.scrollLeft > 2)
        strip.classList.toggle('de-more-end', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2)
      }
      const active = strip.querySelector('[aria-selected=true]')
      if (active) strip.scrollLeft = Math.max(0, active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2)
      strip.addEventListener('scroll', edges, { passive: true })
      requestAnimationFrame(edges)
    }
  }

  function drawEmpty() {
    tasks.querySelector('.de-empty')?.remove()
    const empty = document.createElement('div')
    empty.className = 'de-empty'
    empty.innerHTML = '<h2>' + esc(t('Configure um domínio Legion')) + '</h2>' +
      help(t('Reúna repositórios, perfis e rotas. Vincule um orquestrador local quando quiser atender demandas pelo Orca.')) +
      action('create', esc(t('Criar domínio')), true)
    tasks.append(empty)
  }

  function resetCatalog() {
    catalogGeneration++
    catalog = undefined
    catalogPending = undefined
  }

  function resetPanels() {
    profileDispose?.()
    routes?.destroy()
    sources?.destroy()
    profileDispose = undefined
    routes = undefined
    sources = undefined
    resetCatalog()
    for (const panel of panels.values()) {
      panel.removeAttribute('aria-busy')
      panel.replaceChildren()
    }
  }

  function assign(next, origin = '') {
    if (disposed) return
    const previous = current
    const changed = previous?.id !== next?.id
    if (!changed && next && current && next.revision < current.revision) return
    current = next
    if (changed) {
      scope.abort()
      scope = new AbortController()
      inFlight.clear()
      receipt = undefined
      legacySelection = {}
      legacyDraftId = ''
      activePane = 'profiles'
      diagnosticId = 'orchestrator'
      coverage = undefined
      feedback()
      resetPanels()
    }
    if (changed || previous?.revision !== next?.revision) {
      activationPhase = 0
      activationPreview = undefined
      chatCards = undefined
      archive = undefined
      legacyPreview = undefined
    }
    if (!changed && previous?.botId !== next?.botId) resetCatalog()
    if (!changed && next && origin !== 'profiles' && (previous?.workspace !== next.workspace ||
      JSON.stringify(previous?.targets) !== JSON.stringify(next.targets) || JSON.stringify(previous?.repos) !== JSON.stringify(next.repos) ||
      JSON.stringify(previous?.profiles) !== JSON.stringify(next.profiles) ||
      JSON.stringify(previous?.draftProfiles) !== JSON.stringify(next.draftProfiles) ||
      JSON.stringify(previous?.skillOverrides) !== JSON.stringify(next.skillOverrides))) {
      profileDispose?.()
      profileDispose = undefined
      resetCatalog()
    }
    if (!changed && next && previous?.revision !== next.revision && origin !== 'routes' && routes) routes.update(next)
    draw(origin)
  }

  function envelope(values = {}) {
    return { domainId: current.id, revision: current.revision, ...values }
  }

  async function write(endpoint, payload, origin) {
    if (writePending) throw new Error('busy')
    const signature = JSON.stringify([endpoint, payload])
    if (receipt?.signature !== signature) receipt = { signature, id: operationId() }
    writePending = true
    const signal = scope.signal
    try {
      const returned = await request(endpoint, { ...payload, requestId: receipt.id }, signal)
      signal.throwIfAborted()
      const data = returned?.domain ?? returned
      if (!data?.id || !Number.isSafeInteger(data.revision) ||
          (payload.domainId && payload.domainId !== data.id) ||
          (current?.id === data.id && current.revision > data.revision)) throw new Error('conflict')
      receipt = undefined
      roster = [...roster.filter(item => item.id !== data.id), data].sort((a, b) => byName(a.name, b.name))
      assign(data, origin)
      onChange?.(data)
      return data
    } finally {
      writePending = false
    }
  }

  function patchDomain(patch, { botId, origin } = {}) {
    return write('saveDomain', envelope({ patch, ...(botId ? { botId } : {}) }), origin)
  }

  async function teamCatalog() {
    if (catalog) return catalog
    if (catalogPending) return catalogPending
    const signal = scope.signal
    const generation = catalogGeneration
    catalogPending = request('teamCatalog', current ? { domainId: current.id } : {}, signal)
      .then(value => {
        signal.throwIfAborted()
        if (generation !== catalogGeneration) throw new Error('changed')
        catalog = value
        return value
      })
      .finally(() => { if (generation === catalogGeneration) catalogPending = undefined })
    return catalogPending
  }

  async function drawProfiles() {
    const panel = panels.get('profiles')
    if (profileDispose || panel.getAttribute('aria-busy') === 'true') return
    panel.setAttribute('aria-busy', 'true')
    panel.innerHTML = help(t('Carregando perfis e catálogos…'))
    const signal = scope.signal
    try {
      const data = await teamCatalog()
      signal.throwIfAborted()
      profileDispose = mountProfiles(panel, {
        domain: current, roles: data.roles, skills: data.skills, integrations: data.integrations,
        versions: data.versions, models: data.models, agents: data.agents,
        integrationsFailed: data.integrationsFailed,
        loadBotIntegrations: current.botId ? () => request('botIntegrations', { domainId: current.id }, signal) : undefined,
        skillTargets: data.skillTargets,
        onStack: repo => request('projectStack', envelope({ repo }), signal),
        onEvidence: ({ profileId, repo, skills }) => request('skillEvidence', envelope({ profileId, repo, skills }), signal),
        onDecline: row => request('skillDecline', { domainId: current.id, ...row, declined: true, requestId: operationId() }, signal),
        discoveryStatus: data.discoveryStatus,
        onRefresh: async () => {
          const result = await request('refreshMcp', {}, signal)
          signal.throwIfAborted()
          if (catalog !== data) throw new Error('changed')
          Object.assign(data, result)
          return result
        },
        onSave: ({ profiles, draftProfiles }) => patchDomain({ profiles, draftProfiles }, { origin: 'profiles' }),
        onSkill: ({ name, content }) => patchDomain({ skillOverrides: {
          ...current.skillOverrides, [name]: content,
        } }, { origin: 'profiles' }),
        onSkillRead: name => request('skillRead', { domainId: current.id, name }, scope.signal),
        onDiagnose: ({ profile, repo }) => request('profileDiagnosis', envelope({ profile, repo }), scope.signal),
        onProbe: ({ name, profileId, repo }) => request('probeMcp', envelope({ name, profileId, repo }), scope.signal),
        onListHttp: ({ binding, profileId, agent, repo }) =>
          request('listHttpTools', envelope({ binding, profileId, agent, repo }), scope.signal),
        onExport: ({ profile }) => orca.files.saveAs({ suggestedName: profile.id + '.json',
          data: new TextEncoder().encode(JSON.stringify({ profile }, null, 2) + '\n').buffer,
          mimeType: 'application/json' }),
        onRoutes: () => selectPane('routes'),
      })
    } catch (error) {
      if (!signal.aborted) panel.innerHTML = help(problem(error)) + action('retry-catalog', esc(t('Tentar novamente')))
    } finally {
      if (!signal.aborted) panel.removeAttribute('aria-busy')
    }
  }

  function drawRoutes() {
    if (!routes) routes = mountRoutes(panels.get('routes'), { domain: current, onExpand, getHostLimit,
      onSave: routes => patchDomain({ routes }, { origin: 'routes' }) })
  }

  function drawSources() {
    if (!sources) sources = mountSources(panels.get('sources'), { getDomain: () => current, request, problem, operationId,
      // Uma cópia editável vira skill da equipe e deixa de acompanhar a origem.
      onChange: () => panels.get('profiles').dispatchEvent(new Event('legion-sources')),
      onCopy: async (name, content) => {
        // O catálogo é descartado a cada mudança de skills; sem ele, uma cópia encobriria a skill do pacote.
        const { skills } = await teamCatalog()
        if (!isProfileId(name) || Object.hasOwn(current.skillOverrides, name) || skills.some(row => row.name === name)) throw new Error('skill')
        return patchDomain({ skillOverrides: { ...current.skillOverrides, [name]: content } }, { origin: 'sources' })
      } })
    else sources.refresh()
  }

  function drawDiagnosis() {
    const panel = panels.get('diagnosis')
    const profiles = current.profiles
    if (!profiles.some(profile => profile.id === diagnosticId)) diagnosticId = profiles[0]?.id
    const independence = verifierIndependence(profiles)
    if (doctor && doctor.revision !== current.revision) doctor = doctorPending = null
    panel.innerHTML = '<h2>' + esc(t('Diagnóstico da equipe')) + '</h2>' +
      help(t('Confere rotas, permissões, modelos, integrações, projetos e o banco de uma vez. Cada achado traz a evidência, o impacto e, quando existe, a correção com a prévia do que muda.')) +
      '<div class="de-actions">' + action('doctor', esc(t('Rodar diagnóstico')), true) + '</div>' +
      '<div data-de-doctor aria-live="polite">' + doctorView(doctor, { pending: doctorPending, undo: doctorUndo }) + '</div>' +
      '<h3>' + esc(t('Trilha de auditoria')) + '</h3>' +
      help(t('Aprovações, sessões iniciadas, passos de publicação e mudanças na equipe, cada registro preso ao anterior. Nada aqui pode ser editado.')) +
      '<div class="de-actions">' + action('audit', esc(t('Ver a trilha')), false) + '</div>' +
      '<div data-de-audit aria-live="polite">' + auditView(audit) + '</div>' +
      '<h2>' + esc(t('Verificar configuração')) + '</h2>' +
      help(t('Confira a prontidão do perfil salvo e o vínculo dos repositórios com o inventário do Orca.')) +
      '<h3>' + esc(t('Independência dos pareceres')) + '</h3>' + (independence.length
        ? '<ul class="de-list">' + independence.map(text => '<li class="warning">' + esc(text) + '</li>').join('') + '</ul>' +
          help(t('Troque o provedor do verificador em Perfis e acessos para que ele não compartilhe o modelo de quem produziu o trabalho.'))
        : help(t('Desenvolvimento, QA e revisão usam provedores diferentes.'))) +
      field(esc(t('Perfil')), '<select name="de-diagnostic">' + profiles.map(profile =>
        option(profile.id, profile.nome || profile.id, diagnosticId)).join('') + '</select>') +
      field(esc(t('Repositório')), '<select name="de-repo">' + current.repos.map(repo=>option(repo,repo,current.repos[0])).join('')+'</select>') +
      field(esc(t('Worktree de execução')), '<input name="de-workspace" placeholder="' + esc(t('Caminho absoluto opcional')) + '">') +
      help(t('Cada worktree precisa de acesso próprio. Sem um caminho, a verificação só cobre o checkout principal.')) +
      '<div class="de-actions">' + action('diagnose', esc(t('Testar perfil')), true, !diagnosticId) +
      action('coverage', esc(t('Conferir projetos'))) + action('catalog-models', esc(t('Conferir modelos'))) + '</div>' +
      help(t('Conferir modelos pode iniciar uma sessão temporária de descoberta no provedor.')) +
      '<div data-de-diagnostic-results aria-live="polite"></div>' +
      (coverage?.revision === current.revision ? '<ul class="de-list">' + coverage.results.map(([name, state]) =>
        '<li><b>' + esc(name) + '</b><span>' + esc(state) + '</span></li>').join('') + '</ul>' : '')
  }

  function drawActivation() {
    const panel = panels.get('activation')
    if (!current.botId) {
      const { available, ignored } = botChoices({ bots: inventory, skipped, domains: roster, ownId: current.id })
      panel.innerHTML = '<div class="de-card"><h2>' + esc(t('Vincular orquestrador')) + '</h2>' +
        help(t('Escolha o cadastro individual que receberá a identidade Legion. O domínio já pode ser simulado.')) +
        field(esc(t('Cadastro no Orca')), '<select name="de-bind-bot"' + (available.length ? '' : ' disabled') + '>' +
          botOptions(available, '') + '</select>') + action('bind', esc(t('Vincular bot')), true, !available.length) +
        (ignored.length ? '<details class="de-details"' + (available.length ? '' : ' open') + '><summary>' +
          esc(tn(ignored.length, '{n} bot não aparece na lista', '{n} bots não aparecem na lista')) +
          '</summary><ul class="de-list">' + ignored.map(row => '<li><b>' + esc(row.name) + '</b><span>' +
          esc(ignoredReason(row)) + '</span></li>').join('') + '</ul></details>' : '') +
        registrationHelp() + '</div>'
      return
    }
    const live = inventory.find(bot => bot.id === current.botId)
    const preview = activationPreview?.revision === current.revision ? activationPreview.value : null
    const changes = preview?.changes ?? []
    const items = changes.map(row => '<li><b>' + esc(row.path) + '</b><span>' +
      esc(t(Object.hasOwn(labels, row.status) ? labels[row.status] : mark('Conferir'))) + '</span></li>').join('')
    const soul = changes.find(row => row.path === 'SOUL.md')
    const command = catalog?.command?.command ?? catalog?.command
    const reviewed = hashPattern.test(preview?.hash) ? 'python3 legion.pyz --aplicar ' + preview.hash +
      (preview.requiresReplacements ?? []).map(path => ' --substituir ' + quote(path)).join('') +
      (preview.requiresRebind ? ' --reatribuir' : '') : ''
    const done = preview?.verified
    const conflict = preview?.requiresRebind || preview?.requiresReplacements?.length
    const title = done ? t('Orquestrador configurado') : conflict ? t('O bot já está em uso') :
      activationPhase === -1 || preview?.pending ? t('Ativação pendente') : t('Ative o orquestrador')
    const steps = [t('Conferir cadastro e vínculo'), t('Aplicar perfil e skill com backup'), t('Verificar os arquivos')]
    const phase = activationPhase > 0 ? steps[activationPhase - 1] : done ? t('5 arquivos conferidos') :
      conflict ? t('Alterações preservadas') : preview?.pending || activationPhase === -1 ? t('Confira antes de retomar') :
      live ? t('Bot local selecionado') : t('Cadastro indisponível')
    panel.innerHTML = '<section class="de-activation"><h2>' + esc(title) + '</h2>' + activationDiagram(done) +
      '<div class="de-phase" role="status">' + esc(phase) + '</div>' +
      (activationPhase > 0 ? '<ol class="de-card de-steps">' + steps.map((label,i) =>
        '<li class="' + (i + 1 === activationPhase ? 'current' : '') + '">' +
        (i + 1 < activationPhase ? '✓' : i + 1) + ' · ' + esc(label) + '</li>').join('') + '</ol>' :
      '<div class="de-card"><b>' + esc(live?.name ?? current.botName) + '</b>' +
      help(live ? t('Bot local do Orca · {agent}', { agent: agentLabel(live.agent) }) : t('Atualize o inventário do Orca.')) +
      (done ? '<strong>' + esc(t('Confira em uma nova conversa')) + '</strong>' +
        help(t('Os arquivos e o vínculo foram verificados. Abra um novo chat para confirmar a identidade e a skill carregadas.')) :
        (conflict ? takeoverNotice(preview) :
          esc(preview?.coordinatorChanged ? t('O coordenador passou a usar um caminho fixo. Reative uma vez; as próximas atualizações do plugin não pedem nova ativação.') :
          preview?.pending ? t('Retome com a mesma revisão. Em caso de divergência, confira o backup local.') :
          t('O Legion cria um backup e aplica a identidade e a skill. Conversas abertas mantêm o contexto atual.'))) +
        '<details class="de-details"><summary>' + esc(t('O que será alterado?')) + '</summary>' +
        help(t('SOUL.md, legion-domain.json, a skill legion-domain (SKILL.md e subagentes.md) e a skill legion-communication. A ferramenta do Legion é cadastrada no bot para os cartões no chat. Os outros servidores MCP e as outras skills são preservados.')) +
        '</details>') + '</div>' +
      (conflict ? '<label class="de-check"><input type="checkbox" name="de-takeover-confirm">' +
        esc(t('Entendi: os arquivos atuais vão para o backup e o bot passa a coordenar esta equipe.')) + '</label>' +
        action('takeover', esc(t('Substituir e ativar')), true, true) : '') +
      (done || conflict ? '' : action('activate', esc(preview?.pending || activationPhase === -1 ?
        t('Retomar ativação') : t('Ativar orquestrador')), true, !live)) +
      (done ? '' : action('later', esc(t('Ativar depois'))))) + '</section>' +
      '<details class="de-details de-card"' + (conflict || archive || (preview && !done) ? ' open' : '') +
      '><summary>' + esc(t('Prévia e instalador offline')) + '</summary>' +
      action('activation-preview', esc(preview ? t('Atualizar prévia') : t('Conferir prévia')), false, !live) +
      (preview ? '<ul class="de-list">' + items + '</ul>' +
        (soul ? '<details class="de-details" open><summary>' + esc(t('Comparar SOUL.md')) + '</summary>' +
          (compare(soul.beforeText, soul.afterText) || help(t('A comparação de conteúdo está disponível no pacote.'))) +
          '</details>' : '') +
        (preview.requiresRebind ? '<p class="de-inline-warning">' + esc(t('O instalador pedirá confirmação para transferir o vínculo anterior.')) + '</p>' : '') +
        (preview.requiresReplacements?.length ? '<p class="de-inline-warning">' + esc(t('O instalador pedirá confirmação dos arquivos divergentes.')) + '</p>' : '') +
        '<div class="de-actions">' + action('prepare', esc(archive ? t('Preparar novamente') : t('Preparar instalador')), !archive) +
          (archive ? action('download', esc(t('Salvar legion.pyz')), true) : '') + '</div>' +
        (archive ? help(t('Depois de salvar, feche o Orca e execute o comando na pasta do arquivo.')) +
          '<code class="de-code">python3 legion.pyz</code>' +
          (reviewed ? '<details class="de-details"><summary>' + esc(t('Comando para esta prévia')) + '</summary>' +
            '<code class="de-code">' + esc(reviewed) + '</code></details>' : '') : '') : '') + '</details>' +
      (safeText(command) ? chatCardsView(command, Boolean(live)) : '')
  }

  // Com a ferramenta cadastrada no bot, o orquestrador mostra a execução e os documentos em cartões na conversa.
  function chatCardsView(command, live) {
    const state = chatCards?.failed ? 'unknown' : chatCards?.state
    const [text, button] = {
      on: [t('Ligados a este bot. O orquestrador mostra a execução e os documentos em cartões nas conversas novas.')],
      off: [t('A ativação liga os cartões sozinha. Nesta equipe eles ainda não estão ligados: sem isso, o orquestrador responde só em texto.'),
        action('connect-cards', esc(t('Ligar cartões no chat')), true, !live)],
      stale: [t('O cadastro aponta para outra instalação do Legion ou para outro bot. Atualize para os cartões continuarem aparecendo.'),
        action('connect-cards', esc(t('Atualizar cadastro')), true, !live)],
      failed: [t('O Orca não conseguiu iniciar os cartões para este bot. Cadastre de novo.'),
        action('connect-cards', esc(t('Atualizar cadastro')), true, !live)],
      unknown: [t('Não foi possível conferir o cadastro dos cartões no Orca.'), action('check-cards', esc(t('Tentar de novo')), false, !live)],
    }[state] ?? [t('Conferindo o cadastro dos cartões no Orca…')]
    return '<section class="de-card de-cards" data-state="' + (state ?? 'checking') + '"><b>' + esc(t('Cartões no chat')) + '</b>' +
      '<p class="de-hint" role="status">' + esc(text) + '</p>' + (button ?? '') +
      '<details class="de-details"><summary>' + esc(t('Cadastrar pelo terminal')) + '</summary>' +
      help(t('Use o comando no ambiente local do orquestrador caso queira exibir o acompanhamento no chat.')) +
      '<code class="de-code" tabindex="0">' + esc(command) + '</code></details></section>'
  }

  function drawMigration() {
    const panel = panels.get('migration')
    const roles = catalog?.roles ?? []
    const drafts = Array.isArray(legacyDrafts) ? legacyDrafts : []
    const review = legacyPreview?.revision === current.revision ? legacyPreview.value : null
    const roleFields = roles.map(role => {
      const available = inventory.filter(bot => isAgentId(bot.agent) && (!bot.role || bot.role === role.chave))
      return field(esc(role.nome || role.chave), '<select name="' + esc(role.chave) + '" data-de-legacy-role>' +
        botOptions(available, legacySelection[role.chave], { label: t('Não importar este papel') }) + '</select>')
    }).join('')
    const differences = review ? '<div class="de-card" data-de-migration-review><h3>' + esc(t('Comparar alterações')) + '</h3>' + review.changes.map(item =>
      '<details class="de-details"><summary>' + esc(item.role + ' · ' + item.source) + '</summary>' +
      help([item.agent, item.beforeModel && item.model && item.beforeModel !== item.model ?
        item.beforeModel + ' → ' + item.model : item.model].filter(Boolean).join(' · ')) +
      (item.skills?.length ? help(t('Skills locais · {skills}', { skills: item.skills.join(', ') })) : '') +
      (compare(item.beforeSoul, item.afterSoul) || help(t('Identidade proposta · {hash}', { hash: item.soulHash ?? t('sem texto para comparar') }))) +
      '</details>').join('') +
      (review.warnings?.length ? '<ul class="de-inline-warning">' + review.warnings.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' : '') +
      help(t('A importação atualiza os perfis selecionados. Salve as edições pendentes no editor antes de confirmar.')) +
      '<label class="de-check"><input type="checkbox" name="de-import-confirm">' + esc(t('Confirmei os perfis selecionados e as versões propostas')) + '</label>' +
      action('apply-legacy', esc(t('Importar perfis revisados')), true, true) + '</div>' : ''
    panel.innerHTML = '<h2>' + esc(t('Importar perfis legados')) + '</h2>' +
      help(t('Selecione os cadastros de origem. A prévia compara as instruções e skills que serão salvas neste domínio.')) +
      (drafts.length ? field(esc(t('Usar seleção salva anteriormente')), '<select name="de-legacy-draft">' +
        option('', t('Selecionar cadastros manualmente'), legacyDraftId) + drafts.map(item =>
          option(item.id, item.fields.grupo + ' · ' + item.fields.workspace, legacyDraftId)).join('') + '</select>') : '') +
      (roles.length ? '<div class="de-grid">' + roleFields + '</div>' +
        action('preview-legacy', esc(t('Comparar perfis selecionados')), true) : help(t('Carregando papéis de referência…'))) + differences
  }

  // Excluir fica no cabeçalho da equipe e confirma num diálogo, digitando o nome.
  function showRemove() {
    dialog.setAttribute('aria-label', t('Excluir equipe'))
    dialog.innerHTML = '<form method="dialog" class="de-danger" data-de-remove><span class="de-danger-icon" aria-hidden="true">' +
      icon('trash') + '</span><h2>' + esc(t('Excluir a equipe {name}', { name: current.name })) + '</h2>' +
      '<p>' + esc(t('A equipe sai das listas do Legion e o bot {bot} fica livre para coordenar outra equipe.', {
        bot: current.botName || t('vinculado') })) + '</p>' +
      '<ul class="de-list">' +
        '<li>' + esc(t('O histórico de entregas e os documentos publicados ficam guardados no banco local, só para consulta.')) + '</li>' +
        '<li>' + esc(t('Os arquivos instalados no bot continuam lá até ele ser ativado em outra equipe.')) + '</li>' +
        '<li>' + esc(t('Entregas em andamento impedem a exclusão. Conclua ou cancele antes.')) + '</li>' +
      '</ul>' +
      field(esc(t('Digite o nome da equipe para confirmar')),
        '<input name="de-remove-name" autocomplete="off" spellcheck="false" placeholder="' + esc(current.name) + '">') +
      '<p data-de-form-feedback class="de-feedback de-warning" role="status"></p><div class="de-actions">' +
      action('close', esc(t('Cancelar'))) + action('delete-team', esc(t('Excluir equipe')), true, true) + '</div></form>'
    dialog.showModal()
    dialog.querySelector('[name=de-remove-name]').focus()
  }

  function draw(origin) {
    const listed = showingList()
    shell.classList.toggle('de-listing', listed)
    tasks.hidden = listed
    list.hidden = !listed
    header.hidden = listed
    if (listed) {
      header.replaceChildren()
      tasks.querySelector('.de-empty')?.remove()
      drawList()
      return
    }
    list.replaceChildren()
    drawHeader()
    const empty = tasks.querySelector('.de-empty')
    if (current) empty?.remove()
    for (const [pane, panel] of panels) panel.hidden = !current || pane !== activePane
    if (!current) { drawEmpty(); return }
    if (activePane === 'profiles' && origin !== 'profiles') void drawProfiles()
    if (activePane === 'routes' && origin !== 'routes') drawRoutes()
    if (activePane === 'sources' && origin !== 'sources') drawSources()
    if (activePane === 'diagnosis') drawDiagnosis()
    if (activePane === 'activation') {
      drawActivation()
      const signal = scope.signal
      if (current.botId && !catalog) {
        void teamCatalog().then(() => {
          if (activePane === 'activation' && !signal.aborted) drawActivation()
        }).catch(() => {})
      }
    }
    if (activePane === 'migration') drawMigration()
  }

  function selectPane(pane) {
    if (!current || !panels.has(pane)) return
    listing = false
    activePane = pane
    feedback()
    draw()
    const signal = scope.signal
    if (pane === 'activation' && current.botId && !activationPhase) {
      const snapshot = envelope()
      const sequence = ++activationSequence
      void request('bootstrapPreview', snapshot, signal).then(value => {
        if (signal.aborted || sequence !== activationSequence || activePane !== pane ||
            snapshot.revision !== current.revision) return
        onVerified?.(current.id, value.verified ? current.revision : null, true)
        activationPreview = value.verified || value.pending || value.coordinatorChanged ||
          value.requiresRebind || value.requiresReplacements.length ? { revision: snapshot.revision, value } : undefined
        drawActivation()
      }).catch(error => {
        if (!signal.aborted && sequence === activationSequence && activePane === pane) {
          activationPreview = undefined
          onVerified?.(current.id, null)
          feedback(problem(error), true)
          drawActivation()
        }
      })
    }
    if (pane === 'activation' && current.botId) readChatCards(signal)
    if (pane === 'migration') {
      void Promise.all([teamCatalog(), legacyDrafts ?? request('drafts', {}, signal)]).then(([, drafts]) => {
        if (signal.aborted) return
        legacyDrafts = drafts
        if (activePane === pane) drawMigration()
      }).catch(error => { if (!signal.aborted && activePane === pane) feedback(problem(error), true) })
    }
  }

  function showCreate() {
    dialog.setAttribute('aria-label', t('Criar domínio'))
    dialog.innerHTML = '<form data-de-create><h2>' + esc(t('Criar domínio Legion')) + '</h2>' +
      field(esc(t('Nome do domínio')), '<input name="name" maxlength="128" required placeholder="' + esc(t('Ex. Produto Atlas')) + '">') +
      field(esc(t('Pasta dos repositórios')), '<input name="workspace" required placeholder="~/Workspace/Atlas">') +
      field(esc(t('Repositórios · um por linha')), '<textarea name="repos" rows="3" required placeholder="atlas-app&#10;atlas-api"></textarea>') +
      field(esc(t('Orquestrador no Orca')), '<select name="botId">' + botOptions(availableBots(), '', { label: t('Vincular depois') }) + '</select>') +
      registrationHelp() + '<p data-de-form-feedback class="de-feedback" role="status"></p><div class="de-actions">' +
      action('close', esc(t('Cancelar'))) + '<button class="de-primary" type="submit">' + esc(t('Criar domínio')) + '</button></div></form>'
    dialog.showModal()
  }

  // O Orca testa os servidores do bot antes de responder: a aba aparece primeiro e o estado chega depois.
  function readChatCards(signal) {
    const team = current.id
    chatCards = undefined
    void request('chatCards', { domainId: team }, signal).then(value => ({ state: value.state }), () => ({ failed: true })).then(value => {
      if (signal.aborted || current?.id !== team) return
      chatCards = value
      drawChatCards()
    })
  }

  // A ativação liga os cartões no mesmo passo e devolve como ficou. Sem resposta, vale o que a aba já sabia.
  function linkedCards(receipt) {
    if (typeof receipt?.chatCards === 'string') chatCards = { state: receipt.chatCards }
  }

  // O estado chega segundos depois da aba. Só este cartão é redesenhado: o resto da aba, com o que a pessoa
  // abriu nesse meio-tempo, fica como está.
  function drawChatCards() {
    const section = activePane === 'activation' && panels.get('activation').querySelector('.de-cards')
    const command = catalog?.command?.command ?? catalog?.command
    if (!section || !safeText(command)) return
    const open = section.querySelector('details')?.open
    section.outerHTML = chatCardsView(command, inventory.some(bot => bot.id === current.botId))
    if (open) panels.get('activation').querySelector('.de-cards details').open = true
  }

  function scoped(operation, control, busy, success) {
    const signal = scope.signal
    const key = control.dataset.deAction
    if (inFlight.has(key)) return Promise.resolve()
    inFlight.set(key, signal)
    control.disabled = true
    feedback(busy)
    let result
    try { result = operation(signal) } catch (error) { result = Promise.reject(error) }
    return Promise.resolve(result).then(result => {
      if (!signal.aborted && success) success(result)
    }).catch(error => {
      if (!signal.aborted) feedback(problem(error), true)
    }).finally(() => {
      if (inFlight.get(key) === signal) inFlight.delete(key)
      if (!signal.aborted) control.disabled = false
    })
  }

  shell.addEventListener('submit', event => {
    const form = event.target
    if (!form.matches('[data-de-create]')) return
    event.preventDefault()
    const { parsed, issues } = parseDomainFields(Object.fromEntries(new FormData(form)))
    const errors = form.querySelector('[data-de-form-feedback]')
    if (issues.length) {
      errors.textContent = issues.join('\n')
      return
    }
    const submit = form.querySelector('[type=submit]')
    submit.disabled = true
    errors.textContent = t('Criando domínio…')
    void write('createDomain', parsed, 'create').then(() => {
      dialog.close()
      feedback(t('Domínio criado.'))
    }).catch(error => { errors.textContent = problem(error) }).finally(() => { submit.disabled = false })
  })

  // Setas movem entre as abas, como num tablist.
  shell.addEventListener('keydown', event => {
    const tab = event.target.closest?.('[data-de-tab]')
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const keys = panes.map(([key]) => key)
    const index = keys.indexOf(tab.dataset.deTab)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length
    event.preventDefault()
    selectPane(keys[next])
    header.querySelector('[aria-selected=true]')?.focus()
  })

  shell.addEventListener('input', event => {
    if (event.target.name !== 'de-remove-name' || !current) return
    const button = dialog.querySelector('[data-de-action=delete-team]')
    if (button) button.disabled = event.target.value.trim().toLocaleLowerCase() !== current.name.toLocaleLowerCase()
  })

  shell.addEventListener('change', event => {
    const input = event.target
    if (input.name === 'de-diagnostic') diagnosticId = input.value
    if (input.name === 'de-legacy-draft') {
      legacyDraftId = input.value
      const source = legacyDrafts.find(item => item.id === legacyDraftId)
      const resolved = mapLegacySelection(source?.selection, inventory, catalog.roles)
      legacySelection = resolved.selection
      legacyPreview = undefined
      feedback(source && resolved.issues.length ? resolved.issues.join('\n') : '', Boolean(source && resolved.issues.length))
      drawMigration()
    }
    if (input.hasAttribute('data-de-legacy-role')) {
      legacySelection[input.name] = input.value
      legacyPreview = undefined
      panels.get('migration').querySelector('[data-de-migration-review]')?.remove()
    }
    if (input.name === 'de-takeover-confirm') {
      panels.get('activation').querySelector('[data-de-action=takeover]').disabled = !input.checked
    }
    if (input.name === 'de-import-confirm') {
      panels.get('migration').querySelector('[data-de-action=apply-legacy]').disabled = !input.checked
    }
  })

  // A configuração entra deslizando a partir da lista, como o fluxo.
  function slide() {
    shell.classList.remove('lg-slide-in')
    void shell.offsetWidth
    shell.classList.add('lg-slide-in')
  }

  function openTeam(id) {
    const generation = ++selectionGeneration
    if (id === current?.id) {
      listing = false
      feedback()
      slide()
      draw()
      return
    }
    feedback(t('Carregando equipe…'))
    void Promise.resolve().then(() => onSelect?.(id)).then(value => {
      if (generation !== selectionGeneration || value?.id !== id) return
      listing = false
      slide()
      assign(value)
    }).catch(error => {
      if (generation === selectionGeneration) feedback(problem(error), true)
    })
  }

  shell.addEventListener('click', event => {
    const card = event.target.closest('[data-de-team]')
    if (card) { openTeam(card.dataset.deTeam); return }
    const tab = event.target.closest('[data-de-tab]')
    if (tab) { selectPane(tab.dataset.deTab); header.querySelector('[aria-selected=true]')?.focus(); return }
    const control = event.target.closest('[data-de-action]')
    if (!control || control.disabled) return
    const { deAction } = control.dataset
    if (deAction === 'projects') { onProjects(); return }
    if (deAction === 'create') { showCreate(); return }
    if (deAction === 'close') { dialog.close(); return }
    if (deAction === 'remove' && current) { showRemove(); return }
    if (deAction === 'teams') { showList(); return }
    if (!current) return
    handleAction(deAction, control)
  })

  const runDoctor = signal => request('doctor', envelope(), signal).then(report => { doctor = report; doctorPending = null })
  function handleAction(name, control) {
    switch (name) {
      case 'audit':
        void scoped(async signal => { audit = await request('audit', envelope(), signal) }, control, t('Lendo a trilha…'), () => { feedback(); drawDiagnosis() })
        return
      case 'doctor':
        doctorUndo = null
        void scoped(runDoctor, control, t('Conferindo a equipe…'), () => { feedback(); drawDiagnosis() })
        return
      case 'doctor-fix':
        doctorPending = { finding: control.dataset.finding, fix: control.dataset.fix }
        drawDiagnosis()
        return
      case 'doctor-cancel':
        doctorPending = null
        drawDiagnosis()
        return
      case 'doctor-apply': {
        const fix = doctor?.findings.find(row => row.id === doctorPending?.finding)?.fixes.find(item => item.id === doctorPending.fix)
        if (!fix) return
        const before = current.revision
        void scoped(async signal => {
          // Consertos do banco não são edição da equipe; o resto passa pela validação de qualquer alteração.
          if (fix.repair) await request('doctorRepair', envelope({ repair: fix.repair }), signal)
          else {
            const saved = await patchDomain(fix.patch, { origin: 'diagnosis' })
            doctorUndo = { applied: saved.revision, previous: before }
          }
          await runDoctor(signal)
        }, control, t('Aplicando a correção…'), () => { feedback(t('Correção aplicada.')); drawDiagnosis() })
        return
      }
      case 'doctor-undo': {
        const undo = doctorUndo
        if (!undo || current.revision !== undo.applied) { doctorUndo = null; drawDiagnosis(); return }
        void scoped(async signal => {
          const versions = await request('history', { domainId: current.id }, signal)
          const prior = versions.find(row => row.revision === undo.previous)
          if (!prior) throw new Error('history')
          await write('restoreDomain', envelope({ selected: undo.previous, hash: prior.hash }), 'diagnosis')
          doctorUndo = null
          await runDoctor(signal)
        }, control, t('Desfazendo…'), () => { feedback(t('Revisão anterior restaurada.')); drawDiagnosis() })
        return
      }
      case 'catalog-models': {
        const profile=current.profiles.find(item=>item.id===diagnosticId)
        if (!profile) return
        const result=panels.get('diagnosis').querySelector('[data-de-diagnostic-results]')
        void scoped(signal=>request('providerModels',{agent:profile.agente},signal)
          .then(rows=>rows.map(row=>typeof row==='string'?row:row.id)),control,t('Lendo o catálogo…'),ids=>{
          if (profile.id!==diagnosticId) return
          feedback()
          result.innerHTML=help(ids.includes(profile.modelo)?t('Modelo encontrado. Confira login e quota separadamente.'):
            t('Modelo não encontrado no catálogo deste host.')) + '<ul class="de-list">'+ids.map(id=>'<li>'+esc(id)+'</li>').join('')+'</ul>'
        })
        return
      }
      case 'retry-catalog': void drawProfiles(); return
      case 'bind': {
        const botId = panels.get('activation').querySelector('[name=de-bind-bot]').value
        if (!botId) { feedback(t('Escolha o cadastro que será vinculado.'), true); return }
        void scoped(() => patchDomain({}, { botId }), control, t('Confirmando cadastro…'), () => feedback(t('Bot vinculado ao domínio.')))
        return
      }
      case 'diagnose': {
        const profile = current.profiles.find(item => item.id === diagnosticId)
        if (!profile) return
        if (profile.id === 'orchestrator' && !current.botId) {
          return feedback(t('Vincule um cadastro na aba Ativação para verificar o orquestrador no Orca.'), true)
        }
        const resultPanel = panels.get('diagnosis').querySelector('[data-de-diagnostic-results]')
        const repo = panels.get('diagnosis').querySelector('[name=de-repo]').value
        const workspace = panels.get('diagnosis').querySelector('[name=de-workspace]').value.trim()
        void scoped(signal => request('profileDiagnosis', envelope({ profile,repo,workspace }), signal), control, t('Verificando perfil…'), result => {
          feedback()
          const issues = Array.isArray(result?.issues) ? result.issues : []
          const findings = [...issues, ...(Array.isArray(result?.warnings) ? result.warnings : [])]
          resultPanel.innerHTML = help(issues.length?t('Revise a configuração deste checkout.'):safeText(result?.message) || t('Verificação concluída.')) +
            (findings.length ? '<ul class="de-inline-warning">' + findings.map(issue => '<li>' + esc(safeText(issue)) + '</li>').join('') + '</ul>' : '')
        })
        return
      }
      case 'coverage': {
        const snapshot = current
        void scoped(async signal => {
          if (snapshot.targets) {
            const rows = await request('targetCoverage', { domainId: snapshot.id, revision: snapshot.revision }, signal)
            return snapshot.repos.map((name, index) => [name, rows[index]])
          }
          const results = []
          for (let start = 0; start < snapshot.repos.length; start += 130) {
            const names = snapshot.repos.slice(start, start + 130)
            const rows = await request('projectCoverage', { workspace: snapshot.workspace, names }, signal)
            if (!Array.isArray(rows) || rows.length !== names.length) throw new Error('context')
            results.push(...names.map((name, index) => [name, rows[index]]))
          }
          return results
        }, control, t('Consultando projetos no Orca…'), results => {
          coverage = { revision: snapshot.revision, results }
          feedback()
          if (activePane === 'diagnosis') drawDiagnosis()
        })
        return
      }
      case 'delete-team': {
        const typed = dialog.querySelector('[name=de-remove-name]')?.value ?? ''
        const errors = dialog.querySelector('[data-de-form-feedback]')
        if (typed.trim().toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
          errors.textContent = t('Digite o nome da equipe para confirmar.')
          return
        }
        const removed = current
        const requestId = operationId()
        errors.textContent = ''
        void scoped(signal => request('deleteDomain', envelope({ name: typed.trim(), requestId }), signal)
          .catch(error => {
            const failure = error?.message === 'busy' ? new Error('deleteBusy') : error
            errors.textContent = problem(failure)
            throw failure
          }), control,
          t('Excluindo a equipe…'), () => {
            dialog.close()
            roster = roster.filter(item => item.id !== removed.id)
            current = null
            listing = true
            resetPanels()
            feedback(t('Equipe {name} excluída.', { name: removed.name }))
            onDeleted?.(removed)
            draw()
          })
        return
      }
      case 'takeover': {
        const shown = activationPreview?.revision === current.revision ? activationPreview.value : null
        if (!shown?.hash || !panels.get('activation').querySelector('[name=de-takeover-confirm]')?.checked) {
          return feedback(t('Confirme a substituição antes de ativar.'), true)
        }
        const snapshot = envelope()
        void scoped(async signal => {
          activationPhase = 1
          drawActivation()
          const preview = await request('bootstrapPreview', snapshot, signal)
          // A prévia mudou desde a confirmação: mostra a nova e pede outra confirmação.
          if (preview.hash !== shown.hash) return { preview, changed: true }
          activationPhase = 2
          drawActivation()
          linkedCards(await request('activateDomain', { ...snapshot, hash: preview.hash,
            replacements: preview.requiresReplacements ?? [], rebind: Boolean(preview.requiresRebind) }, signal))
          activationPhase = 3
          drawActivation()
          const receipt = await request('bootstrapPreview', snapshot, signal)
          if (!receipt.verified) throw new Error('bootstrap')
          return { preview: receipt }
        }, control, '', ({ preview, changed }) => {
          activationPhase = 0
          activationPreview = { revision: snapshot.revision, value: preview }
          onVerified?.(current.id, preview.verified ? current.revision : null, true)
          feedback(changed ? t('A prévia mudou. Confira e confirme de novo.') : t('Bot ativado nesta equipe.'), Boolean(changed))
          if (activePane === 'activation') drawActivation()
        }).finally(() => {
          if (activationPhase > 0) { activationPhase = 0; if (activePane === 'activation') drawActivation() }
        })
        return
      }
      case 'later': selectPane('profiles'); feedback(t('Você pode voltar à aba Ativação quando quiser.')); return
      case 'check-cards': readChatCards(scope.signal); drawChatCards(); return
      case 'connect-cards': {
        const snapshot = envelope()
        void scoped(signal => request('connectChatCards', snapshot, signal), control, t('Cadastrando os cartões no bot…'), value => {
          if (snapshot.domainId !== current.id) return
          chatCards = { state: value.state }
          feedback(value.state === 'on' ? t('Cartões ligados. Abra uma conversa nova para vê-los.') : '', false)
          drawChatCards()
        })
        return
      }
      case 'activate':
      case 'activation-preview': {
        if (inFlight.has('activate') || inFlight.has('activation-preview')) return
        activationSequence++
        const activate = control.dataset.deAction === 'activate'
        const snapshot = envelope()
        activationPreview = undefined
        onVerified?.(current.id, null)
        archive = undefined
        void scoped(async signal => {
          const progress = phase => {
            if (signal.aborted) return
            activationPhase = phase
            if (activePane === 'activation') drawActivation()
          }
          progress(1)
          try {
            const preview = await request('bootstrapPreview', snapshot, signal)
            if (!activate || preview.verified || preview.requiresRebind || preview.requiresReplacements.length) return preview
            progress(2)
            linkedCards(await request('activateDomain', { ...snapshot, hash: preview.hash }, signal))
            progress(3)
            const receipt = await request('bootstrapPreview', snapshot, signal)
            if (!receipt.verified) throw new Error('bootstrap')
            return receipt
          } catch (error) {
            progress(-1)
            throw error
          }
        }, control, '', preview => {
          activationPhase = 0
          if (snapshot.revision !== current.revision) return feedback(t('A revisão mudou. Atualize a prévia.'), true)
          activationPreview = { revision: snapshot.revision, value: preview }
          onVerified?.(current.id, preview.verified ? current.revision : null, true)
          feedback()
          if (activePane === 'activation') drawActivation()
        })
        return
      }
      case 'prepare': {
        if (activationPreview?.revision !== current.revision) return feedback(t('Atualize a prévia antes de preparar o instalador.'), true)
        const snapshot = envelope()
        void scoped(async signal => {
          const info = await request('prepareBootstrap', snapshot, signal)
          return receiveBootstrap(info, (part, signal) => request('part', part, signal), signal)
        }, control, t('Preparando instalador…'), bytes => {
          if (snapshot.revision !== current.revision) return feedback(t('A revisão mudou. Prepare o instalador novamente.'), true)
          archive = bytes
          feedback(t('Instalador pronto para salvar.'))
          if (activePane === 'activation') drawActivation()
        })
        return
      }
      case 'download':
        if (!archive) return
        void scoped(() => orca.files.saveAs({ suggestedName: 'legion.pyz', data: archive.buffer,
          mimeType: 'application/octet-stream' }), control, t('Abrindo destino…'), result =>
          feedback(result?.status === 'saved' ? t('Instalador salvo.') : t('Seleção de arquivo cancelada.')))
        return
      case 'preview-legacy': {
        const { selection, issues } = mapLegacySelection(legacySelection, inventory, catalog.roles)
        if (issues.length) return feedback(issues.join('\n'), true)
        const snapshot = envelope({ selection })
        void scoped(signal => request('previewLegacy', snapshot, signal), control, t('Comparando perfis legados…'), preview => {
          const latest = mapLegacySelection(legacySelection, inventory, catalog.roles).selection
          if (snapshot.revision !== current.revision || JSON.stringify(latest) !== JSON.stringify(selection)) {
            return feedback(t('A seleção ou revisão mudou. Gere uma nova prévia.'), true)
          }
          if (!hashPattern.test(preview?.hash) || !Array.isArray(preview.changes)) {
            return feedback(t('Não foi possível confirmar a comparação.'), true)
          }
          legacyPreview = { revision: snapshot.revision, selection, value: preview }
          feedback()
          if (activePane === 'migration') drawMigration()
        })
        return
      }
      case 'apply-legacy': {
        const preview = legacyPreview
        if (preview?.revision !== current.revision ||
            !panels.get('migration').querySelector('[name=de-import-confirm]')?.checked) {
          return feedback(t('Compare a seleção e confirme as alterações antes de importar.'), true)
        }
        const snapshot = envelope({ selection: preview.selection, hash: preview.value.hash })
        void scoped(() => write('importLegacy', snapshot, 'migration'), control, t('Importando perfis…'), () => {
          feedback(t('Perfis importados no domínio.'))

        })
      }
    }
  }

  function showList() {
    if (disposed) return
    ++selectionGeneration
    listing = true
    shell.classList.remove('lg-slide-in')
    feedback()
    draw()
    window.scrollTo(0, 0)
  }

  draw()
  return {
    showCreate,
    selectPane,
    showList,
    // Abre a configuração da equipe atual, opcionalmente num painel.
    edit(pane) {
      if (disposed) return
      listing = false
      if (pane) selectPane(pane)
      else draw()
    },
    update(next = {}) {
      if (disposed) return
      if (Array.isArray(next.bots)) inventory = next.bots
      if (Array.isArray(next.skipped)) skipped = next.skipped
      if (Array.isArray(next.domains)) roster = next.domains
      if (Object.hasOwn(next, 'domain')) assign(next.domain)
      else draw()
    },
    destroy() {
      disposed = true
      scope.abort()
      resetPanels()
      if (shell.parentNode === host) shell.remove()
    },
  }
}
