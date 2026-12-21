import { containsCredential, isProfileId, verifierIndependence } from './profiles.mjs'
import { mountProfiles } from './profile-editor.mjs'
import { mountRoutes } from './route-editor.mjs'
import { errorMessage, esc, icon, patchView, request } from './ui.mjs'
import { teamCard } from './team-cards.mjs'

const panes = [
  ['profiles', 'Perfis e acessos'],
  ['routes', 'Rotas'],
  ['diagnosis', 'Diagnóstico'],
  ['activation', 'Ativação'],
  ['migration', 'Migração'],
]
const knownAgents = new Map([['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']])
const maxArchive = 8 * 1024 * 1024
const partSize = 384 * 1024
const hashPattern = /^[0-9a-f]{64}$/
const labels = { create: 'Criar', update: 'Atualizar', same: 'Igual', conflict: 'Divergente' }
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
])
export const problem = error => domainErrors.get(error?.message) || errorMessage(error instanceof Error ? error : new Error())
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
  remote: () => 'está em outro computador; o Legion só usa bots locais',
  agent: bot => 'usa o agente ' + (bot.agent || 'desconhecido') + ', sem suporte no Legion',
  metadata: () => 'o bot.json não confere com o cadastro do Orca',
  duplicate: () => 'aparece mais de uma vez no Orca',
}
const fold = value => String(value ?? '').trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '')

// Explains every bot the orchestrator picker leaves out. A bot already bound
// to another team stays out: store.saveDomain refuses a second binding.
export function botChoices({ bots = [], skipped = [], domains = [], ownId = null } = {}) {
  const owners = new Map(domains.filter(item => item.botId && item.id !== ownId).map(item => [item.botId, item.name]))
  const available = []
  const ignored = []
  for (const bot of bots) {
    if (owners.has(bot.id)) ignored.push({ id: bot.id, name: bot.label || bot.name, agent: bot.agent, reason: 'bound', team: owners.get(bot.id) })
    else if (!knownAgents.has(bot.agent)) ignored.push({ id: bot.id, name: bot.label || bot.name, agent: bot.agent, reason: 'agent' })
    else available.push(bot)
  }
  for (const row of skipped) {
    if (row && Object.hasOwn(reasonText, row.reason)) ignored.push({ id: row.id, name: row.name || row.id, agent: row.agent, reason: row.reason })
  }
  return { available, ignored }
}

export function ignoredReason(row) {
  if (row.reason === 'bound') return 'já coordena a equipe ' + row.team
  return Object.hasOwn(reasonText, row.reason) ? reasonText[row.reason](row) : 'indisponível para o Legion'
}

// Same name as the team first, then a bot that already carries a Legion skill.
export function recommendBot(available, teamName = '') {
  const name = fold(teamName)
  const same = name ? available.filter(bot => fold(bot.name) === name) : []
  if (same.length === 1) return { bot: same[0], why: 'Mesmo nome' }
  const legion = available.filter(bot => bot.legion || bot.role === 'orchestrator')
  if (legion.length === 1) return { bot: legion[0], why: 'Já tem a skill Legion' }
  if (available.length === 1) return { bot: available[0], why: '' }
  return { bot: null, why: '' }
}

export function agentLabel(agent) {
  return knownAgents.get(agent) ?? agent ?? ''
}

export function parseDomainFields({ name = '', workspace = '', repos = '', botId = '' }) {
  const parsed = {
    name: String(name).trim(),
    workspace: String(workspace).trim(),
    repos: [...new Set(String(repos).split(/[,\n]/).map(value => value.trim()).filter(Boolean))],
  }
  const issues = []
  if (!safeName(parsed.name)) issues.push('Informe um nome de domínio com até 128 caracteres.')
  if (!/^(?:\/|~\/)[^\x00\r\n]*$/.test(parsed.workspace)) issues.push('Informe o caminho do workspace iniciado por / ou ~/.')
  if (!parsed.repos.length || parsed.repos.some(name => !safeName(name))) {
    issues.push('Informe os nomes das pastas dos repositórios, separados por vírgula ou por linha.')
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
    if (!bot || !knownAgents.has(bot.agent) || (bot.role && bot.role !== role)) {
      issues.push(role + ' · Cadastro fora do inventário confirmado para este papel.')
      continue
    }
    if (used.has(id)) {
      issues.push(role + ' · Cada cadastro pode ser importado para um papel.')
      continue
    }
    used.add(id)
    selection[role] = id
  }
  if (!used.size && !issues.length) issues.push('Escolha pelo menos um cadastro de origem.')
  return { selection, issues }
}

function compare(before, after) {
  const previous = safeText(before)
  const proposed = safeText(after)
  if (!previous && !proposed) return ''
  return '<div class="de-compare">' +
    '<div><b>Atual</b><pre>' + esc(previous || 'Sem conteúdo exibível') + '</pre></div>' +
    '<div><b>Proposta</b><pre>' + esc(proposed || 'Sem conteúdo exibível') + '</pre></div></div>'
}

function botOptions(inventory, selected, { label = 'Selecione o cadastro local', short = false } = {}) {
  return option('', label, selected) + inventory.map(bot => option(bot.id,
    bot.name + (short ? '' : ' · ' + (knownAgents.get(bot.agent) ?? bot.agent)), selected)).join('')
}

function registrationHelp() {
  return '<details class="de-details"><summary>Cadastrar outro bot no Orca</summary>' +
    help('Em Espaços de Trabalho → Bots → + → Novo bot, selecione a máquina local e crie o cadastro individual. Atualize o painel para escolher o bot aqui.') +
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
    (i < 2 ? '<text y="42">' + (i ? 'Equipe' : 'Bot Orca') + '</text>' : '') + '</g>').join('')
  return '<div class="de-orbit" aria-hidden="true"><svg viewBox="0 0 420 202"><g class="de-links">' +
    lines + '</g>' + nodes + '</svg><img alt="" src="icone.png"></div>'
}

export function mountTeam(host, { domain, bots = [], skipped: ignoredBots = [], domains = [], onChange, onSelect, onProjects, onExpand, getHostLimit, onVerified } = {}) {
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
  let profileDispose
  let legacyDrafts
  let legacySelection = {}
  let legacyPreview
  let legacyDraftId = ''
  let activationSequence = 0
  let activationPhase = 0
  let activationPreview
  let archive
  let coverage
  let diagnosticId = 'orchestrator'
  // A aba abre na lista de equipes; um cartão leva à configuração daquela equipe.
  let listing = true
  const inFlight = new Map()
  const shell = document.createElement('section')
  shell.className = 'legion-domains'
  shell.setAttribute('aria-label', 'Equipe Legion')
  shell.innerHTML = '<div data-de-list></div><div data-de-header></div><p class="de-feedback" role="status"></p>' +
    '<div data-de-tasks></div><dialog class="de-dialog" aria-label="Criar domínio"></dialog>'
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
    patchView(list, '<header class="lg-teams-head"><h1>Equipes</h1>' +
      '<p class="hint">Toque em uma equipe para configurar perfis, rotas e ativação.</p></header>' +
      '<div class="lg-teams">' + roster.map((item, index) =>
        teamCard(item, index, { open: 'data-de-team', label: 'Configurar', manage: false })).join('') +
      '<button type="button" data-de-action="' + add + '" class="lg-team-new" style="--i:' + roster.length + '">' +
      icon('plus') + 'Configurar outra equipe</button></div>')
  }

  function drawHeader() {
    const back = current && roster.length ? '<button type="button" class="lg-team-back" data-de-action="teams">' +
      icon('back') + 'Equipes<span class="lg-crumb">' + esc(current.name) + '</span></button>' : ''
    const menu = current ? field('Gerenciar', '<select name="de-pane" aria-label="Gerenciar domínio">' +
      panes.map(([key,title])=>option(key,title,activePane)).join('') + '</select>') : ''
    const lead = inventory.find(bot => bot.id === current?.botId)
    const binding = current && (lead ? 'Bot · ' + lead.name : current.botId ?
      'Cadastro vinculado fora do inventário' : 'Domínio sem bot vinculado')
    header.innerHTML = back + '<div class="de-heading"><div><h1>' + (current ? esc(current.name) : 'Equipe') + '</h1>' +
      (binding ? '<p class="de-meta">' + esc(binding) + '</p>' : '') + '</div>' +
      (onProjects ? action('projects', 'Nova equipe') : current ? action('create', 'Novo domínio') : '') + '</div>' +
      (menu ? '<div class="de-selector">' + menu + '</div>' : '')
  }

  function drawEmpty() {
    tasks.querySelector('.de-empty')?.remove()
    const empty = document.createElement('div')
    empty.className = 'de-empty'
    empty.innerHTML = '<h2>Configure um domínio Legion</h2>' +
      help('Reúna repositórios, perfis e rotas. Vincule um orquestrador local quando quiser atender demandas pelo Orca.') +
      action('create', 'Criar domínio', true)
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
    profileDispose = undefined
    routes = undefined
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
      archive = undefined
      legacyPreview = undefined
    }
    if (!changed && previous?.botId !== next?.botId) resetCatalog()
    if (!changed && next && origin !== 'profiles' && (JSON.stringify(previous?.profiles) !== JSON.stringify(next.profiles) ||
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
      roster = [...roster.filter(item => item.id !== data.id), data].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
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
    panel.innerHTML = help('Carregando perfis e catálogos…')
    const signal = scope.signal
    try {
      const data = await teamCatalog()
      signal.throwIfAborted()
      profileDispose = mountProfiles(panel, {
        domain: current, roles: data.roles, skills: data.skills, integrations: data.integrations,
        versions: data.versions, models: data.models,
        onSave: ({ profiles, draftProfiles }) => patchDomain({ profiles, draftProfiles }, { origin: 'profiles' }),
        onSkill: ({ name, content }) => patchDomain({ skillOverrides: {
          ...current.skillOverrides, [name]: content,
        } }, { origin: 'profiles' }),
        onSkillRead: name => request('skillRead', { domainId: current.id, name }, scope.signal),
        onDiagnose: ({ profile }) => request('profileDiagnosis', envelope({ profile }), scope.signal),
        onProbe: ({ name, profileId }) => request('probeMcp', envelope({ name, profileId }), scope.signal),
        onExport: ({ profile }) => orca.files.saveAs({ suggestedName: profile.id + '.json',
          data: new TextEncoder().encode(JSON.stringify({ profile }, null, 2) + '\n').buffer,
          mimeType: 'application/json' }),
        onRoutes: () => selectPane('routes'),
      })
    } catch (error) {
      if (!signal.aborted) panel.innerHTML = help(problem(error)) + action('retry-catalog', 'Tentar novamente')
    } finally {
      if (!signal.aborted) panel.removeAttribute('aria-busy')
    }
  }

  function drawRoutes() {
    if (!routes) routes = mountRoutes(panels.get('routes'), { domain: current, onExpand, getHostLimit,
      onSave: routes => patchDomain({ routes }, { origin: 'routes' }) })
  }

  function drawDiagnosis() {
    const panel = panels.get('diagnosis')
    const profiles = current.profiles
    if (!profiles.some(profile => profile.id === diagnosticId)) diagnosticId = profiles[0]?.id
    const independence = verifierIndependence(profiles)
    panel.innerHTML = '<h2>Verificar configuração</h2>' +
      help('Confira a prontidão do perfil salvo e o vínculo dos repositórios com o inventário do Orca.') +
      '<h3>Independência dos pareceres</h3>' + (independence.length
        ? '<ul class="de-list">' + independence.map(text => '<li class="warning">' + esc(text) + '</li>').join('') + '</ul>' +
          help('Troque o provedor do verificador em Perfis e acessos para que ele não compartilhe o modelo de quem produziu o trabalho.')
        : help('Desenvolvimento, QA e revisão usam provedores diferentes.')) +
      field('Perfil', '<select name="de-diagnostic">' + profiles.map(profile =>
        option(profile.id, profile.nome || profile.id, diagnosticId)).join('') + '</select>') +
      field('Repositório', '<select name="de-repo">' + current.repos.map(repo=>option(repo,repo,current.repos[0])).join('')+'</select>') +
      field('Worktree de execução', '<input name="de-workspace" placeholder="Caminho absoluto opcional">') +
      help('Cada worktree precisa de acesso próprio. Sem um caminho, a verificação só cobre o checkout principal.') +
      '<div class="de-actions">' + action('diagnose', 'Testar perfil', true, !diagnosticId) +
      action('coverage', 'Conferir projetos') + action('catalog-models','Conferir modelos') + '</div>' +
      help('Conferir modelos pode iniciar uma sessão temporária de descoberta no provedor.') +
      '<div data-de-diagnostic-results aria-live="polite"></div>' +
      (coverage?.revision === current.revision ? '<ul class="de-list">' + coverage.results.map(([name, state]) =>
        '<li><b>' + esc(name) + '</b><span>' + esc(state) + '</span></li>').join('') + '</ul>' : '')
  }

  function drawActivation() {
    const panel = panels.get('activation')
    if (!current.botId) {
      const { available, ignored } = botChoices({ bots: inventory, skipped, domains: roster, ownId: current.id })
      panel.innerHTML = '<div class="de-card"><h2>Vincular orquestrador</h2>' +
        help('Escolha o cadastro individual que receberá a identidade Legion. O domínio já pode ser simulado.') +
        field('Cadastro no Orca', '<select name="de-bind-bot"' + (available.length ? '' : ' disabled') + '>' +
          botOptions(available, '') + '</select>') + action('bind', 'Vincular bot', true, !available.length) +
        (ignored.length ? '<details class="de-details"' + (available.length ? '' : ' open') + '><summary>' +
          (ignored.length === 1 ? '1 bot não aparece na lista' : ignored.length + ' bots não aparecem na lista') +
          '</summary><ul class="de-list">' + ignored.map(row => '<li><b>' + esc(row.name) + '</b><span>' +
          esc(ignoredReason(row)) + '</span></li>').join('') + '</ul></details>' : '') +
        registrationHelp() + '</div>'
      return
    }
    const live = inventory.find(bot => bot.id === current.botId)
    const preview = activationPreview?.revision === current.revision ? activationPreview.value : null
    const changes = preview?.changes ?? []
    const items = changes.map(row => '<li><b>' + esc(row.path) + '</b><span>' +
      esc(Object.hasOwn(labels, row.status) ? labels[row.status] : 'Conferir') + '</span></li>').join('')
    const soul = changes.find(row => row.path === 'SOUL.md')
    const command = catalog?.command?.command ?? catalog?.command
    const reviewed = hashPattern.test(preview?.hash) ? 'python3 legion.pyz --aplicar ' + preview.hash +
      (preview.requiresReplacements ?? []).map(path => ' --substituir ' + quote(path)).join('') +
      (preview.requiresRebind ? ' --reatribuir' : '') : ''
    const done = preview?.verified
    const conflict = preview?.requiresRebind || preview?.requiresReplacements?.length
    const title = done ? 'Orquestrador configurado' : conflict ? 'Revisão necessária' :
      activationPhase === -1 || preview?.pending ? 'Ativação pendente' : 'Ative o orquestrador'
    const steps = ['Conferir cadastro e vínculo', 'Aplicar perfil e skill com backup', 'Verificar os quatro arquivos']
    const phase = activationPhase > 0 ? steps[activationPhase - 1] : done ? '4 arquivos conferidos' :
      conflict ? 'Alterações preservadas' : preview?.pending || activationPhase === -1 ? 'Confira antes de retomar' :
      live ? 'Bot local selecionado' : 'Cadastro indisponível'
    panel.innerHTML = '<section class="de-activation"><h2>' + title + '</h2>' + activationDiagram(done) +
      '<div class="de-phase" role="status">' + phase + '</div>' +
      (activationPhase > 0 ? '<ol class="de-card de-steps">' + steps.map((label,i) =>
        '<li class="' + (i + 1 === activationPhase ? 'current' : '') + '">' +
        (i + 1 < activationPhase ? '✓' : i + 1) + ' · ' + label + '</li>').join('') + '</ol>' :
      '<div class="de-card"><b>' + esc(live?.name ?? current.botName) + '</b>' +
      help(live ? 'Bot local do Orca · ' + knownAgents.get(live.agent) : 'Atualize o inventário do Orca.') +
      (done ? '<strong>Confira em uma nova conversa</strong>' +
        help('Os arquivos e o vínculo foram verificados. Abra um novo chat para confirmar a identidade e a skill carregadas.') :
        help(conflict ? 'O vínculo anterior ou as edições locais precisam de revisão no instalador offline.' :
          preview?.coordinatorChanged ? 'O coordenador passou a usar um caminho fixo. Reative uma vez; as próximas atualizações do plugin não pedem nova ativação.' :
          preview?.pending ? 'Retome com a mesma revisão. Em caso de divergência, confira o backup local.' :
          'O Legion cria um backup e aplica a identidade e a skill. Conversas abertas mantêm o contexto atual.') +
        '<details class="de-details"><summary>O que será alterado?</summary>' +
        help('SOUL.md, legion-domain.json, SKILL.md e subagentes.md da skill legion-domain. Servidores MCP e outras skills são preservados.') +
        '</details>') + '</div>' +
      (done || conflict ? '' : action('activate', preview?.pending || activationPhase === -1 ?
        'Retomar ativação' : 'Ativar orquestrador', true, !live)) +
      (done ? '' : action('later', 'Ativar depois'))) + '</section>' +
      '<details class="de-details de-card"' + (conflict || archive || (preview && !done) ? ' open' : '') +
      '><summary>Prévia e instalador offline</summary>' +
      action('activation-preview', preview ? 'Atualizar prévia' : 'Conferir prévia', false, !live) +
      (preview ? '<ul class="de-list">' + items + '</ul>' +
        (soul ? '<details class="de-details" open><summary>Comparar SOUL.md</summary>' +
          (compare(soul.beforeText, soul.afterText) || help('A comparação de conteúdo está disponível no pacote.')) +
          '</details>' : '') +
        (preview.requiresRebind ? '<p class="de-inline-warning">O instalador pedirá confirmação para transferir o vínculo anterior.</p>' : '') +
        (preview.requiresReplacements?.length ? '<p class="de-inline-warning">O instalador pedirá confirmação dos arquivos divergentes.</p>' : '') +
        '<div class="de-actions">' + action('prepare', archive ? 'Preparar novamente' : 'Preparar instalador', !archive) +
          (archive ? action('download', 'Salvar legion.pyz', true) : '') + '</div>' +
        (archive ? help('Depois de salvar, feche o Orca e execute o comando na pasta do arquivo.') +
          '<code class="de-code">python3 legion.pyz</code>' +
          (reviewed ? '<details class="de-details"><summary>Comando para esta prévia</summary>' +
            '<code class="de-code">' + esc(reviewed) + '</code></details>' : '') : '') : '') + '</details>' +
      (safeText(command) ? '<details class="de-details de-card"><summary>Integração MCP opcional</summary>' +
        help('Use o comando no ambiente local do orquestrador caso queira exibir o acompanhamento no chat.') +
        '<code class="de-code" tabindex="0">' + esc(command) + '</code></details>' : '')
  }

  function drawMigration() {
    const panel = panels.get('migration')
    const roles = catalog?.roles ?? []
    const drafts = Array.isArray(legacyDrafts) ? legacyDrafts : []
    const review = legacyPreview?.revision === current.revision ? legacyPreview.value : null
    const roleFields = roles.map(role => {
      const available = inventory.filter(bot => knownAgents.has(bot.agent) && (!bot.role || bot.role === role.chave))
      return field(esc(role.nome || role.chave), '<select name="' + esc(role.chave) + '" data-de-legacy-role>' +
        botOptions(available, legacySelection[role.chave], { label: 'Não importar este papel' }) + '</select>')
    }).join('')
    const differences = review ? '<div class="de-card" data-de-migration-review><h3>Comparar alterações</h3>' + review.changes.map(item =>
      '<details class="de-details"><summary>' + esc(item.role + ' · ' + item.source) + '</summary>' +
      help([item.agent, item.beforeModel && item.model && item.beforeModel !== item.model ?
        item.beforeModel + ' → ' + item.model : item.model].filter(Boolean).join(' · ')) +
      (item.skills?.length ? help('Skills locais · ' + item.skills.join(', ')) : '') +
      (compare(item.beforeSoul, item.afterSoul) || help('Identidade proposta · ' + (item.soulHash ?? 'sem texto para comparar'))) +
      '</details>').join('') +
      (review.warnings?.length ? '<ul class="de-inline-warning">' + review.warnings.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' : '') +
      help('A importação atualiza os perfis selecionados. Salve as edições pendentes no editor antes de confirmar.') +
      '<label class="de-check"><input type="checkbox" name="de-import-confirm">Confirmei os perfis selecionados e as versões propostas</label>' +
      action('apply-legacy', 'Importar perfis revisados', true, true) + '</div>' : ''
    panel.innerHTML = '<h2>Importar perfis legados</h2>' +
      help('Selecione os cadastros de origem. A prévia compara as instruções e skills que serão salvas neste domínio.') +
      (drafts.length ? field('Usar seleção salva anteriormente', '<select name="de-legacy-draft">' +
        option('', 'Selecionar cadastros manualmente', legacyDraftId) + drafts.map(item =>
          option(item.id, item.fields.grupo + ' · ' + item.fields.workspace, legacyDraftId)).join('') + '</select>') : '') +
      (roles.length ? '<div class="de-grid">' + roleFields + '</div>' +
        action('preview-legacy', 'Comparar perfis selecionados', true) : help('Carregando papéis de referência…')) + differences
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
        onVerified?.(current.id, value.verified ? current.revision : null)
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
    if (pane === 'migration') {
      void Promise.all([teamCatalog(), legacyDrafts ?? request('drafts', {}, signal)]).then(([, drafts]) => {
        if (signal.aborted) return
        legacyDrafts = drafts
        if (activePane === pane) drawMigration()
      }).catch(error => { if (!signal.aborted && activePane === pane) feedback(problem(error), true) })
    }
  }

  function showCreate() {
    dialog.innerHTML = '<form data-de-create><h2>Criar domínio Legion</h2>' +
      field('Nome do domínio', '<input name="name" maxlength="128" required placeholder="Ex. Produto Atlas">') +
      field('Pasta dos repositórios', '<input name="workspace" required placeholder="~/Workspace/Atlas">') +
      field('Repositórios · um por linha', '<textarea name="repos" rows="3" required placeholder="atlas-app&#10;atlas-api"></textarea>') +
      field('Orquestrador no Orca', '<select name="botId">' + botOptions(availableBots(), '', { label: 'Vincular depois' }) + '</select>') +
      registrationHelp() + '<p data-de-form-feedback class="de-feedback" role="status"></p><div class="de-actions">' +
      action('close', 'Cancelar') + '<button class="de-primary" type="submit">Criar domínio</button></div></form>'
    dialog.showModal()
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
    errors.textContent = 'Criando domínio…'
    void write('createDomain', parsed, 'create').then(() => {
      dialog.close()
      feedback('Domínio criado.')
    }).catch(error => { errors.textContent = problem(error) }).finally(() => { submit.disabled = false })
  })

  shell.addEventListener('change', event => {
    const input = event.target
    if (input.name === 'de-pane') { selectPane(input.value); return }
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
    feedback('Carregando equipe…')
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
    const control = event.target.closest('[data-de-action]')
    if (!control || control.disabled) return
    const { deAction } = control.dataset
    if (deAction === 'projects') { onProjects(); return }
    if (deAction === 'create') { showCreate(); return }
    if (deAction === 'close') { dialog.close(); return }
    if (deAction === 'teams') { showList(); return }
    if (!current) return
    handleAction(deAction, control)
  })

  function handleAction(name, control) {
    switch (name) {
      case 'catalog-models': {
        const profile=current.profiles.find(item=>item.id===diagnosticId)
        if (!profile) return
        const result=panels.get('diagnosis').querySelector('[data-de-diagnostic-results]')
        void scoped(signal=>request('providerModels',{agent:profile.agente},signal),control,'Lendo o catálogo…',ids=>{
          if (profile.id!==diagnosticId) return
          feedback()
          result.innerHTML=help(ids.includes(profile.modelo)?'Modelo encontrado. Confira login e quota separadamente.':
            'Modelo não encontrado no catálogo deste host.') + '<ul class="de-list">'+ids.map(id=>'<li>'+esc(id)+'</li>').join('')+'</ul>'
        })
        return
      }
      case 'retry-catalog': void drawProfiles(); return
      case 'bind': {
        const botId = panels.get('activation').querySelector('[name=de-bind-bot]').value
        if (!botId) { feedback('Escolha o cadastro que será vinculado.', true); return }
        void scoped(() => patchDomain({}, { botId }), control, 'Confirmando cadastro…', () => feedback('Bot vinculado ao domínio.'))
        return
      }
      case 'diagnose': {
        const profile = current.profiles.find(item => item.id === diagnosticId)
        if (!profile) return
        if (profile.id === 'orchestrator' && !current.botId) {
          return feedback('Vincule um cadastro na aba Ativação para verificar o orquestrador no Orca.', true)
        }
        const resultPanel = panels.get('diagnosis').querySelector('[data-de-diagnostic-results]')
        const repo = panels.get('diagnosis').querySelector('[name=de-repo]').value
        const workspace = panels.get('diagnosis').querySelector('[name=de-workspace]').value.trim()
        void scoped(signal => request('profileDiagnosis', envelope({ profile,repo,workspace }), signal), control, 'Verificando perfil…', result => {
          feedback()
          const issues = Array.isArray(result?.issues) ? result.issues : []
          resultPanel.innerHTML = help(issues.length?'Revise a configuração deste checkout.':safeText(result?.message) || 'Verificação concluída.') +
            (issues.length ? '<ul class="de-inline-warning">' + issues.map(issue => '<li>' + esc(safeText(issue)) + '</li>').join('') + '</ul>' : '')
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
        }, control, 'Consultando projetos no Orca…', results => {
          coverage = { revision: snapshot.revision, results }
          feedback()
          if (activePane === 'diagnosis') drawDiagnosis()
        })
        return
      }
      case 'later': selectPane('profiles'); feedback('Você pode voltar à aba Ativação quando quiser.'); return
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
            await request('activateDomain', { ...snapshot, hash: preview.hash }, signal)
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
          if (snapshot.revision !== current.revision) return feedback('A revisão mudou. Atualize a prévia.', true)
          activationPreview = { revision: snapshot.revision, value: preview }
          onVerified?.(current.id, preview.verified ? current.revision : null)
          feedback()
          if (activePane === 'activation') drawActivation()
        })
        return
      }
      case 'prepare': {
        if (activationPreview?.revision !== current.revision) return feedback('Atualize a prévia antes de preparar o instalador.', true)
        const snapshot = envelope()
        void scoped(async signal => {
          const info = await request('prepareBootstrap', snapshot, signal)
          return receiveBootstrap(info, (part, signal) => request('part', part, signal), signal)
        }, control, 'Preparando instalador…', bytes => {
          if (snapshot.revision !== current.revision) return feedback('A revisão mudou. Prepare o instalador novamente.', true)
          archive = bytes
          feedback('Instalador pronto para salvar.')
          if (activePane === 'activation') drawActivation()
        })
        return
      }
      case 'download':
        if (!archive) return
        void scoped(() => orca.files.saveAs({ suggestedName: 'legion.pyz', data: archive.buffer,
          mimeType: 'application/octet-stream' }), control, 'Abrindo destino…', result =>
          feedback(result?.status === 'saved' ? 'Instalador salvo.' : 'Seleção de arquivo cancelada.'))
        return
      case 'preview-legacy': {
        const { selection, issues } = mapLegacySelection(legacySelection, inventory, catalog.roles)
        if (issues.length) return feedback(issues.join('\n'), true)
        const snapshot = envelope({ selection })
        void scoped(signal => request('previewLegacy', snapshot, signal), control, 'Comparando perfis legados…', preview => {
          const latest = mapLegacySelection(legacySelection, inventory, catalog.roles).selection
          if (snapshot.revision !== current.revision || JSON.stringify(latest) !== JSON.stringify(selection)) {
            return feedback('A seleção ou revisão mudou. Gere uma nova prévia.', true)
          }
          if (!hashPattern.test(preview?.hash) || !Array.isArray(preview.changes)) {
            return feedback('Não foi possível confirmar a comparação.', true)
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
          return feedback('Compare a seleção e confirme as alterações antes de importar.', true)
        }
        const snapshot = envelope({ selection: preview.selection, hash: preview.value.hash })
        void scoped(() => write('importLegacy', snapshot, 'migration'), control, 'Importando perfis…', () => {
          feedback('Perfis importados no domínio.')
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
