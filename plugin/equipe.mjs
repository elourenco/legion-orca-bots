import { $, esc, icon, request, errorMessage } from './ui.mjs'

// Suggestions populate a draft only. A prefix never proves group membership.
export function suggest(roles, bots, prefix) {
  const selection = {}
  for (const role of roles) {
    const candidates = bots.filter(bot => prefix
      ? bot.name.startsWith(prefix + ' ') && bot.role === role.chave
      : bot.name === role.nome && (!bot.role || bot.role === role.chave))
    if (candidates.length === 1) selection[role.chave] = candidates[0].id
  }
  return selection
}

// A colon is outside the alphabet accepted for local registration IDs.
const pending = ':pending'

function profile(role) {
  const { chave, nome, skills, funcao, modelo, esforco, mcp } = role
  return `<div class="role">
    <details>
      <summary><span>${esc(nome)}${role.opcional ? '<small>Opcional</small>' : ''}</span></summary>
      <p>${esc(funcao)}</p>
      <p><b>Referência</b> · ${esc(modelo || 'Padrão')} · ${esc(esforco || 'Padrão')}</p>
      <p><b>Skills</b> · ${esc(skills.join(', '))}</p>
      <p><b>Integrações</b> · ${esc(mcp.join(', ') || 'Nenhuma')}</p>
    </details>
    <select aria-label="Bot para ${esc(nome)}" data-role="${esc(chave)}"></select>
  </div>`
}

function snapshot(form) {
  const fields = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]))
  const selection = {}
  for (const select of form.querySelectorAll('[data-role]')) {
    if (select.value) selection[select.dataset.role] = select.value === pending ? null : select.value
  }
  return { fields, selection, id: form.dataset.id, revision: Number(form.dataset.revision) }
}

export function createTeam({ roles, setup }) {
  const host = $('team')
  let bots = []
  let labels = new Map()
  const field = (name, label, example, required = false) => `<label>${label}
    <input name="${name}" maxlength="256" placeholder="${esc(example)}" ${required ? 'required' : ''}>
  </label>`
  host.innerHTML = `<h1>Monte sua equipe</h1>
    <p class="hint">Cadastre bots e grupos no Orca. O cadastro inicia uma conversa antes da instalação do perfil do Legion.</p>
    <form>
      <div class="draftActions">
        <select id="draftPicker" aria-label="Equipes salvas" disabled><option>Buscando equipes…</option></select>
        <button type="button" id="saveDraft" class="link">Salvar rascunho</button>
      </div>
      <p class="hint" id="draftStatus" role="status"></p>
      <button type="button" id="reloadDraft" class="link" hidden>Recarregar versão salva</button>
      <div id="discard" hidden>
        <p id="discardPrompt"></p>
        <button type="button" id="changeTeam">Descartar e trocar</button>
        <button type="button" id="stay">Continuar editando</button>
      </div>
      <fieldset class="fields"><legend>1. Defina o escopo</legend>
        <label>Escopo
          <select name="scope">
            <option value="single">Projeto único</option>
            <option value="group">Grupo de projetos</option>
          </select>
        </label>
        ${field('grupo', 'Nome da equipe', 'Equipe Atlas', true)}
        ${field('projeto', 'Nome do projeto ou conjunto', 'Usar nome da equipe')}
        ${field('workspace', 'Pasta dos repositórios', '~/Workspace/Atlas', true)}
        ${field('organizacao', 'Organização', 'atlas', true)}
        ${field('ui', 'Repositório principal (interface)', 'atlas-web', true)}
        ${field('automacao', 'Repositório dos testes', 'Usar o principal')}
        <div id="groupFields" hidden>
          ${field('repos', 'Outros repositórios, separados por vírgula', 'atlas-api, atlas-app')}
          <p class="hint">Os repositórios informados entram no perfil como contexto. Confira o vínculo de projeto e os acessos no Orca.</p>
        </div>
        <details><summary>Mais opções</summary>
          ${field('pessoa', 'Quem aprova', 'responsável')}
          ${field('prefixo', 'Prefixo de branch', 'feature/')}
        </details>
      </fieldset>
      <fieldset><legend>2. Escolha os papéis</legend>
        <p class="hint">Escolha um bot existente ou marque “Criar ou vincular”. No Orca, use + para criar os bots que faltam, organize o grupo e atualize o painel para vinculá-los.</p>
        <details id="match">
          <summary>Preencher vários papéis</summary>
          <p>Busque nomes exatos ou use o prefixo de bots com skills Legion. Confira o grupo no Orca.</p>
          <label>Prefixo dos nomes <input id="prefix" placeholder="Ex. Atlas" maxlength="100"></label>
          <button type="button" id="matchBots" class="link">Sugerir vínculos ${icon('arrow')}</button>
          <p id="matched" role="status"></p>
        </details>
        ${roles.map(profile).join('')}
      </fieldset>
      <fieldset><legend>3. Revise e instale</legend>
        <div id="teamPreview" class="hint" aria-live="polite"></div>
        <p class="hint">Confira os membros do grupo no Orca e defina o Lead como respondente padrão.</p>
        <p class="hint">O pacote é pessoal e fica no seu computador. Requer Python 3.9+ no macOS ou Linux. Nenhum perfil muda ao baixar.</p>
        <div id="setupStatus" role="status"></div>
        <button class="primary" id="prepare" type="submit">${icon('box')}Preparar instalador</button>
        <button class="primary" id="save" type="button" hidden>${icon('download')}Salvar legion.pyz</button>
        <div id="run" hidden><p>Feche o Orca e execute na pasta do arquivo salvo.</p>
          <code>python3 legion.pyz</code>
          <p>Confira a prévia. Enter preserva as diferenças locais. Confirme a aplicação para criar o backup, instalar e verificar os arquivos.</p></div>
      </fieldset>
    </form>
    <details class="updates"><summary>Como atualizar o Legion</summary>
      <p>Na instalação via Git, use <b>Configurações → Plugins → Atualizações</b> ou execute <code>orca plugin update elourenco.legion</code>. Para uma pasta local, instale a nova pasta.</p>
      <p>Para atualizar as Almas e skills, gere outro pacote e revise as diferenças. O Orca mantém os bots ao desativar o plugin.</p>
    </details>`

  const form = host.querySelector('form')
  const status = $('setupStatus')
  const save = $('save')
  const prepare = $('prepare')
  const picker = $('draftPicker')
  const saveDraft = $('saveDraft')
  const draftStatus = $('draftStatus')
  const discard = $('discard')
  let bytes
  let generation = 0
  let drafts = []
  let saving = false
  let requestId = 0
  let dirty = false
  let target
  let lastCurrent
  const reload = $('reloadDraft')
  const selectors = form.querySelectorAll('[data-role]')

  function renderBindings(selection) {
    for (const select of selectors) {
      const id = selection[select.dataset.role]
      select.replaceChildren(new Option('Não incluir', ''), new Option('Criar ou vincular', pending))
      for (const [value, label] of labels) select.add(new Option(label, value))
      if (id && !labels.has(id)) {
        const unavailable = new Option('Indisponível · ' + id, id)
        unavailable.disabled = true
        select.add(unavailable)
      }
      select.value = id === null ? pending : id ?? ''
    }
    $('matched').textContent = ''
    invalidate()
  }

  function openDraft(draft, active) {
    form.reset()
    for (const detail of form.querySelectorAll('details')) detail.open = false
    for (const [key, value] of Object.entries(draft?.fields ?? {})) form.elements[key].value = value
    form.dataset.id = picker.value = draft?.id ?? ''
    form.dataset.revision = draft?.revision ?? 0
    draftStatus.textContent = ''
    reload.hidden = true
    dirty = false
    const initial = active?.role ? { [active.role]: active.id } : { orchestrator: null }
    renderBindings(draft?.selection ?? initial)
  }

  function showDrafts(list) {
    drafts = list
    picker.replaceChildren(new Option('Nova equipe', ''))
    for (const entry of list) {
      picker.add(new Option(entry.fields.grupo + ' · ' + entry.fields.workspace, entry.id))
    }
    picker.value = form.dataset.id
    picker.disabled = !list.length || !discard.hidden
    const latest = list.find(entry => entry.id === form.dataset.id)
    reload.hidden = !latest || latest.revision === Number(form.dataset.revision)
    if (!reload.hidden) draftStatus.textContent = 'Há uma versão mais recente desta equipe. Confira antes de salvar.'
  }

  async function loadDrafts() {
    const id = ++requestId
    try {
      const list = await request('drafts')
      if (id === requestId && form.isConnected && !saving) showDrafts(list)
    } catch {
      if (id !== requestId || !form.isConnected || saving) return
      picker.disabled = true
      picker.replaceChildren(new Option('Equipes indisponíveis', ''))
      draftStatus.textContent = 'Não foi possível carregar os rascunhos. Reabra a aba para tentar novamente.'
    }
  }

  function confirmChange(next) {
    if (!dirty) return openDraft(next)
    target = next
    picker.value = form.dataset.id
    $('discardPrompt').textContent = 'Descartar as alterações e abrir ' + (next?.fields.grupo ?? 'uma nova equipe') + '?'
    discard.hidden = false
    picker.disabled = saveDraft.disabled = reload.disabled = true
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.inert = true
    $('stay').focus()
  }

  function closePrompt() {
    discard.hidden = true
    picker.disabled = saveDraft.disabled = reload.disabled = false
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.inert = false
    picker.focus()
  }

  picker.onchange = () => confirmChange(drafts.find(entry => entry.id === picker.value))
  reload.onclick = () => confirmChange(drafts.find(entry => entry.id === form.dataset.id))
  $('changeTeam').onclick = () => {
    closePrompt()
    openDraft(target)
  }
  $('stay').onclick = closePrompt
  saveDraft.onclick = async () => {
    const input = snapshot(form)
    if (!input.fields.grupo || !input.fields.workspace) {
      draftStatus.textContent = 'Informe o nome da equipe e a pasta dos repositórios para salvar.'
      form.elements[input.fields.grupo ? 'workspace' : 'grupo'].focus()
      return
    }
    const ids = Object.values(input.selection).filter(Boolean)
    if (new Set(ids).size !== ids.length) {
      draftStatus.textContent = 'Escolha um bot diferente para cada papel.'
      return
    }
    const savedInput = JSON.stringify(input)
    picker.disabled = saveDraft.disabled = reload.disabled = saving = true
    draftStatus.textContent = 'Salvando…'
    try {
      const result = await request('saveDraft', input)
      dirty = savedInput !== JSON.stringify(snapshot(form))
      form.dataset.id = result.id
      form.dataset.revision = result.revision
      draftStatus.textContent = !dirty ? 'Rascunho salvo neste computador.' : 'Há alterações por salvar.'
    } catch (error) {
      if (error.message === 'conflict') {
        draftStatus.textContent = 'Essa equipe já existe ou mudou em outra janela. Confira a versão salva antes de continuar.'
      } else if (error.message === 'capacity') {
        draftStatus.textContent = 'Limite de 64 equipes ou 256 KiB atingido. Reduza os campos ou edite uma equipe existente.'
      } else {
        draftStatus.textContent = 'Não foi possível confirmar a gravação. Confira as equipes salvas e tente novamente.'
      }
    } finally {
      saveDraft.disabled = reload.disabled = saving = false
      if (form.isConnected) void loadDrafts()
    }
  }
  const names = new Map(roles.map(role => [role.chave, role.nome]))
  function invalidate() {
    generation++
    bytes = undefined
    save.hidden = $('run').hidden = true
    prepare.hidden = false
    const { scope, ui, automacao, repos } = form.elements
    const group = scope.value === 'group'
    $('groupFields').hidden = !group
    const repositories = new Set([ui.value, automacao.value, ...(group ? repos.value.split(',') : [])]
      .map(name => name.trim()).filter(Boolean))
    const extra = repos.value.split(',').some(name => name.trim() && name.trim() !== ui.value.trim())
    repos.setCustomValidity(group && !extra ? 'Informe outro repositório para o grupo.' : '')
    const { selection } = snapshot(form)
    const entries = Object.entries(selection)
    const missing = entries.filter(([, id]) => !labels.has(id)).map(([role]) => names.get(role))
    const reuse = entries.filter(([, id]) => labels.has(id)).map(([role, id]) => `${names.get(role)} → ${labels.get(id)}`)
    const lead = labels.get(selection.orchestrator) || 'a definir'
    $('teamPreview').innerHTML = `
      <p><b>Repositórios</b> · ${esc([...repositories].join(', ') || 'A informar')}</p>
      <p><b>Falta criar ou vincular</b> · ${esc(missing.join(', ') || 'Nenhum')}</p>
      <p><b>Reaproveitar</b> · ${esc(reuse.join(' · ') || 'Nenhum bot')}</p>
      <p><b>Lead sugerido</b> · ${esc(lead)}</p>`
    const ids = Object.values(selection).filter(Boolean)
    const duplicate = new Set(ids).size !== ids.length
    prepare.disabled = !setup || !ids.length || duplicate || missing.length > 0
    status.textContent = !setup ? 'Use o pacote portátil neste sistema.' :
      duplicate ? 'Escolha um bot diferente para cada papel.' :
      missing.length ? 'Vincule os papéis pendentes antes de preparar o pacote.' :
      !ids.length ? 'Vincule ao menos um perfil acima.' :
      'Provedores e conectores serão mantidos.'
  }
  function edited() {
    dirty = true
    if (!saving) draftStatus.textContent = ''
    invalidate()
  }
  form.addEventListener('input', event => {
    if (event.target !== picker && event.target.id !== 'prefix') edited()
  })
  $('matchBots').onclick = () => {
    const matches = suggest(roles, bots, $('prefix').value.trim())
    let count = 0
    for (const select of form.querySelectorAll('[data-role]')) {
      const id = matches[select.dataset.role]
      if (!id || (select.value && select.value !== pending)) continue
      select.value = id
      count++
    }
    if (count) edited()
    $('matched').textContent = count ? `Novos vínculos sugeridos · ${count}. Revise a seleção abaixo.` :
      'Nenhum novo vínculo sugerido. Selecione os bots manualmente.'
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (prepare.disabled || prepare.hidden || !discard.hidden) return
    const revision = generation
    const { fields: config, selection } = snapshot(form)
    if (config.scope !== 'group') delete config.repos
    delete config.scope
    config.pessoa ||= 'responsável'
    config.prefixo ||= 'feature/'
    config.projeto ||= config.grupo
    config.automacao ||= config.ui
    if (!/^(~\/|\/)/.test(config.workspace)) {
      status.textContent = 'Use um caminho iniciado por / ou ~/.'
      form.elements.workspace.focus()
      return
    }
    status.textContent = 'Preparando os arquivos…'
    prepare.disabled = true
    try {
      const { token, size, count } = await request('prepare', { config, selection })
      const buffer = new Uint8Array(size)
      let offset = 0
      for (let index = 0; index < count; index++) {
        if (revision !== generation || !form.isConnected) return
        const base64 = await request('part', { token, index })
        const part = Uint8Array.from(atob(base64), value => value.charCodeAt(0))
        buffer.set(part, offset)
        offset += part.length
      }
      if (revision !== generation || !form.isConnected) return
      if (offset !== size) throw new Error('expired')
      bytes = buffer
      status.textContent = `Pacote pronto · ${Math.ceil(size / 1024)} KiB`
      prepare.hidden = true
      save.hidden = false
      if (!host.hidden && discard.hidden) save.focus()
    } catch (error) {
      if (revision === generation) status.textContent = errorMessage(error)
    } finally {
      if (revision === generation) prepare.disabled = false
    }
  }

  // Save only on a second, synchronous gesture. A worker round trip consumes the first one.
  save.onclick = async () => {
    const revision = generation
    save.disabled = true
    try {
      const result = await orca.files.saveAs({ suggestedName: 'legion.pyz', data: bytes.buffer,
        mimeType: 'application/octet-stream' })
      if (result.status === 'saved' && revision === generation && form.isConnected) {
        $('run').hidden = false
        status.textContent = 'Instalador salvo.'
        if (!host.hidden) $('run').scrollIntoView({ block: 'nearest' })
      }
    } catch {
      if (revision !== generation) return
      status.textContent = 'Não foi possível salvar. Abra o painel no Orca Desktop e tente novamente.'
    } finally {
      save.disabled = false
    }
  }

  // Keep the same form while worker requests are pending. Only the roster
  // changes on refresh, and an unavailable ID is never rebound by name.
  return function update(next, current) {
    const changed = bots !== next
    bots = next
    if (changed) labels = new Map(bots.map(bot => [bot.id, bot.label || bot.name]))
    const fresh = !form.dataset.id && !dirty && !saving
    if (fresh && lastCurrent !== current) {
      openDraft(null, bots.find(bot => bot.id === current))
    } else if (changed) {
      renderBindings(snapshot(form).selection)
    }
    lastCurrent = current
    if (!saving && discard.hidden) void loadDrafts()
  }
}
