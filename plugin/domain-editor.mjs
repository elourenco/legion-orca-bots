import { containsCredential, isProfileId } from './profiles.mjs'
import { mountProfiles } from './profile-editor.mjs'
import { mountRoutes } from './route-editor.mjs'
import { errorMessage, esc, request } from './ui.mjs'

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
  ['bootstrap', 'Não foi possível ler a prévia do cadastro. Confira o vínculo e os arquivos locais do bot.'],
  ['capacity', 'O conteúdo excedeu o limite de armazenamento ou de transferência do painel.'],
])
const problem = error => domainErrors.get(error?.message) || errorMessage(error instanceof Error ? error : new Error())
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

export function mountTeam(host, { domain, bots = [], domains = [], onChange, onSelect, onExpand } = {}) {
  let current = domain
  let inventory = bots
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
  let activationPreview
  let archive
  let coverage
  let diagnosticId = 'orchestrator'
  const inFlight = new Map()
  const shell = document.createElement('section')
  shell.className = 'legion-domains'
  shell.setAttribute('aria-label', 'Equipe Legion')
  shell.innerHTML = '<div data-de-header></div><p class="de-feedback" role="status"></p>' +
    '<div data-de-tasks></div><dialog class="de-dialog" aria-label="Criar domínio"></dialog>'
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
    const bound = new Set(roster.filter(item => item.id !== ownId && item.botId).map(item => item.botId))
    return inventory.filter(bot => knownAgents.has(bot.agent) && !bound.has(bot.id))
  }

  function drawHeader() {
    const choices = [...roster]
    if (current && !choices.some(item => item.id === current.id)) choices.push(current)
    const selector = choices.length ? field('Domínio',
      '<select name="de-domain" aria-label="Selecionar domínio">' +
      (!current ? option('', 'Selecione um domínio', '') : '') +
      choices.map(item => option(item.id, item.name + (item.workspace ? ' · ' + item.workspace : ''), current?.id)).join('') +
      '</select>') : ''
    const menu = current ? field('Gerenciar', '<select name="de-pane" aria-label="Gerenciar domínio">' +
      panes.map(([key,title])=>option(key,title,activePane)).join('') + '</select>') : ''
    const lead = inventory.find(bot => bot.id === current?.botId)
    const binding = current && (lead ? 'Bot · ' + lead.name : current.botId ?
      'Cadastro vinculado fora do inventário' : 'Domínio sem bot vinculado')
    header.innerHTML = '<div class="de-heading"><div><h1>' + (current ? esc(current.name) : 'Equipe') + '</h1>' +
      (binding ? '<p class="de-meta">' + esc(binding) + '</p>' : '') + '</div>' +
      (current ? action('create', 'Novo domínio') : '') + '</div>' +
      (selector ? '<div class="de-selector de-grid">' + selector + menu + '</div>' : menu)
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
    if (!routes) routes = mountRoutes(panels.get('routes'), { domain: current, onExpand,
      onSave: routes => patchDomain({ routes }, { origin: 'routes' }) })
  }

  function drawDiagnosis() {
    const panel = panels.get('diagnosis')
    const profiles = current.profiles
    if (!profiles.some(profile => profile.id === diagnosticId)) diagnosticId = profiles[0]?.id
    panel.innerHTML = '<h2>Verificar configuração</h2>' +
      help('Confira a prontidão do perfil salvo e o vínculo dos repositórios com o inventário do Orca.') +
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
      const available = availableBots(current.id)
      panel.innerHTML = '<div class="de-card"><h2>Vincular orquestrador</h2>' +
        help('Escolha o cadastro individual que receberá a identidade Legion. O domínio já pode ser simulado.') +
        field('Cadastro no Orca', '<select name="de-bind-bot"' + (available.length ? '' : ' disabled') + '>' +
          botOptions(available, '') + '</select>') + action('bind', 'Vincular bot', true, !available.length) +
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
    panel.innerHTML = '<div class="de-card"><h2>Ativar orquestrador</h2>' +
      help(live ? 'Cadastro confirmado · ' + live.name + ' · ' + knownAgents.get(live.agent) :
        'Atualize o inventário para reconfirmar o cadastro vinculado.') +
      help('A prévia confere os arquivos no cadastro. A instalação requer o Orca fechado.') +
      action('activation-preview', preview ? 'Atualizar prévia' : 'Conferir prévia', !preview, !live) +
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
            '<code class="de-code">' + esc(reviewed) + '</code></details>' : '') : '') : '') + '</div>' +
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
    activePane = pane
    feedback()
    draw()
    const signal = scope.signal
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
    if (input.name === 'de-domain' && input.value && input.value !== current?.id) {
      const id = input.value
      const generation = ++selectionGeneration
      feedback('Carregando domínio…')
      void Promise.resolve().then(() => onSelect?.(id)).then(value => {
        if (generation === selectionGeneration && value?.id === id) assign(value)
      }).catch(error => {
        if (generation !== selectionGeneration) return
        feedback(problem(error), true)
        drawHeader()
      })
    }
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

  shell.addEventListener('click', event => {
    const control = event.target.closest('[data-de-action]')
    if (!control || control.disabled) return
    const { deAction } = control.dataset
    if (deAction === 'create') { showCreate(); return }
    if (deAction === 'close') { dialog.close(); return }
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
      case 'activation-preview': {
        const snapshot = envelope()
        activationPreview = undefined
        archive = undefined
        void scoped(signal => request('bootstrapPreview', snapshot, signal), control, 'Conferindo arquivos…', preview => {
          if (snapshot.revision !== current.revision) return feedback('A revisão mudou. Atualize a prévia.', true)
          activationPreview = { revision: snapshot.revision, value: preview }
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

  draw()
  return {
    selectPane,
    update(next = {}) {
      if (disposed) return
      if (Array.isArray(next.bots)) inventory = next.bots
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
