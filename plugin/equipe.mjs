import { registration, creationRequest, repositoriesFor, reference, reviewBindings } from './review.mjs'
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
  const { chave, nome, skills, funcao, mcp } = role
  return `<div class="role">
    <details>
      <summary><span>${esc(nome)}${role.opcional ? '<small>Opcional</small>' : ''}</span></summary>
      <p>${esc(funcao)}</p>
      <p><b>Referência</b> · ${esc(reference(role))}</p>
      <p><b>Skills</b> · ${esc(skills.join(', '))}</p>
      <p><b>Integrações</b> · ${esc(mcp.join(', ') || 'Nenhuma')}</p>
    </details>
    <select aria-label="Bot para ${esc(nome)}" data-role="${esc(chave)}"></select>
  </div>`
}

function hasExtra(fields) {
  return fields.repos.split(',').some(name => name.trim() && name.trim() !== fields.ui)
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
    <p class="hint">O Orca abre uma conversa quando você cria um bot. Para voltar a este painel, abra um workspace de projeto e escolha Legion na lateral direita.</p>
    <form>
      <div class="draftActions">
        <select id="draftPicker" aria-label="Equipes salvas" disabled><option>Buscando equipes…</option></select>
        <button type="button" id="saveDraft" class="link">Salvar rascunho</button>
      </div>
      <button id="resumeDraft" type="button" class="link" hidden></button>
      <p id="scopeNotice" class="attention" role="status" hidden></p>
      <p class="hint" id="draftStatus" role="status"></p>
      <button type="button" id="deleteDraft" class="link" hidden>Excluir rascunho</button>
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
          <p class="hint">A lista define o contexto da SOUL.md. O Orca mantém os vínculos de projeto e as permissões de cada bot.</p>
        </div>
        <details><summary>Mais opções</summary>
          ${field('pessoa', 'Quem aprova', 'responsável')}
          ${field('prefixo', 'Prefixo de branch', 'feature/')}
        </details>
      </fieldset>
      <fieldset><legend>2. Escolha os papéis</legend>
        <p class="hint">Escolha um bot existente ou marque “Criar ou vincular”. No Orca, use + para criar os bots que faltam, organize o grupo e atualize o painel para vinculá-los.</p>
        <button type="button" id="includeAll" class="link">Incluir todos os papéis</button>
        <details id="registration">
          <summary>Preparar cadastros no Orca</summary>
          <p class="hint">Salve o rascunho. Em Bots → + → Novo bot, use a identidade abaixo e confira o agente antes de criar. Volte ao Legion, atualize a lista e selecione o bot pelo papel.</p>
          <label>Papel pendente<select id="pendingRole"></select></label>
          <p id="suggestedSettings"></p>
          <p id="identityWarning" class="attention" role="status" hidden></p>
          <label>Identidade sugerida<textarea id="identity" rows="4" readonly></textarea></label>
          <button type="button" id="selectIdentity" class="link">Selecionar identidade</button>
          <span class="hint" id="identityHint"></span>
          <details id="offer">
            <summary>Preparar pedido ao Lead</summary>
            <p>Revise o pedido e cole no chat do Lead. Confira o cartão do Orca antes de aceitar. Depois, atualize a lista e vincule o novo bot.</p>
            <label>Pedido para o chat<textarea id="offerText" rows="6" readonly></textarea></label>
            <button type="button" id="selectOffer" class="link">Selecionar pedido</button>
            <span class="hint" id="offerHint" role="status"></span>
          </details>
        </details>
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
        <p class="warning" id="otherTeam" hidden></p>
        <div id="teamPreview" class="hint" aria-live="polite"></div>
        <p class="hint">No Orca, abra Bots → grupo e confira Membros e Respostas. Defina o Lead como respondente padrão.</p>
        <button type="button" id="checkProjects" class="link">Conferir projetos no Orca</button>
        <div id="coverage" class="hint" role="status"></div>
        <div id="review"></div>
        <p class="hint">O pacote é pessoal e fica no seu computador. Requer Python 3.9+ no macOS ou Linux. Nenhum perfil muda ao baixar.</p>
        <div id="setupStatus" role="status"></div>
        <button class="primary" id="prepare" type="submit">${icon('box')}Preparar instalador</button>
        <div id="packageScope" hidden><strong id="packageTeam"></strong><p id="packageRepos"></p><p id="packageNotice" role="status"></p></div>
        <button class="primary" id="save" type="button" hidden>${icon('download')}Salvar legion.pyz</button>
        <div id="run" hidden><p>Feche o Orca e execute na pasta do arquivo salvo.</p>
          <code>python3 legion.pyz</code>
          <p>O Orca cria uma SOUL.md no cadastro. Enter preserva essa identidade e pode deixar o perfil incompleto. Para comparar antes da instalação, extraia a proposta em uma pasta nova.</p>
          <code>python3 legion.pyz --extrair revisao-legion</code>
          <p>Para substituir, escolha os números dos arquivos revisados e confirme com SUBSTITUIR. APLICAR cria o backup e grava as alterações.</p></div>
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
  const remove = $('deleteDraft')
  const confirm = $('changeTeam')
  const stay = $('stay')
  let bytes
  let generation = 0
  let drafts = []
  let saving = false
  let requestId = 0
  let dirty = false
  let target
  let deletion
  const reload = $('reloadDraft')
  const resume = $('resumeDraft')
  const pendingRole = $('pendingRole')
  const check = $('checkProjects')
  let scopeKey
  let checking
  let reviewKey
  let contextRequest
  let contextPending = false
  let savingFile = false
  const packageScope = $('packageScope')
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

  function openDraft(draft) {
    form.reset()
    resume.hidden = true
    contextRequest?.abort()
    reviewKey = undefined
    scopeKey = undefined
    for (const detail of form.querySelectorAll('details')) detail.open = false
    for (const [key, value] of Object.entries(draft?.fields ?? {})) form.elements[key].value = value
    form.dataset.id = picker.value = draft?.id ?? ''
    form.dataset.revision = draft?.revision ?? 0
    remove.hidden = !draft
    draftStatus.textContent = ''
    reload.hidden = true
    dirty = false
    renderBindings(draft?.selection ?? { orchestrator: null })
    if (draft) void refreshContext()
  }

  function showDrafts(list) {
    drafts = list
    picker.replaceChildren(new Option('Nova equipe', ''))
    for (const entry of list) {
      picker.add(new Option(entry.fields.grupo + ' · ' + entry.fields.workspace, entry.id))
    }
    picker.value = form.dataset.id
    checkAssignments()
    picker.disabled = !list.length || !discard.hidden
    const latest = list.find(entry => entry.id === form.dataset.id)
    remove.hidden = !latest
    if (form.dataset.id && !latest) {
      form.dataset.id = ''
      form.dataset.revision = 0
      dirty = true
      draftStatus.textContent = 'O rascunho foi removido. Seus dados continuam no formulário para salvar uma nova cópia.'
    }
    reload.hidden = !latest || latest.revision === Number(form.dataset.revision)
    if (!reload.hidden) draftStatus.textContent = 'Há uma versão mais recente desta equipe. Confira antes de salvar.'
  }

  function markScope(result) {
    const notice = $('scopeNotice')
    contextPending = result === 'loading'
    save.disabled = contextPending || savingFile
    notice.hidden = result !== false
    notice.textContent = result === false ? 'O workspace ativo está fora do escopo desta equipe. Suas escolhas foram mantidas.' : ''
    const message = $('packageNotice')
    message.classList.toggle('attention', result !== true)
    if (contextPending) message.textContent = 'Conferindo o workspace…'
    else if (result === true) message.textContent = 'O workspace ativo pertence a este escopo.'
    else if (result === false) message.textContent = 'O pacote é de outra equipe ou projeto. Confira o destino antes de salvar.'
    else message.textContent = 'Workspace não identificado. Confira o destino antes de salvar.'
  }

  async function refreshContext() {
    contextRequest?.abort()
    resume.hidden = true
    if (host.hidden) {
      markScope(null)
      return
    }
    contextRequest = new AbortController()
    const { signal } = contextRequest
    const { fields } = snapshot(form)
    if (form.dataset.id || dirty || bytes) {
      if (!fields.workspace || !fields.ui) return markScope(null)
      markScope('loading')
      const match = await request('checkScope', fields, signal).catch(() => null)
      if (!signal.aborted) markScope(match)
      return
    }
    if (!drafts.length || !discard.hidden) return
    const match = await request('resume', {}, signal).catch(() => null)
    if (signal.aborted || dirty || saving || !discard.hidden || host.hidden || form.dataset.id) return
    const entry = match ? drafts.find(draft => draft.id === match) : drafts[0]
    if (!entry || (!match && drafts.length !== 1)) return
    resume.textContent = (match ? 'Retomar neste workspace · ' : 'Retomar rascunho · ') + entry.fields.grupo
    resume.onclick = () => confirmChange(entry)
    resume.hidden = false
  }

  // The panel can stay mounted as the user changes worktrees. Terminal title
  // changes also generate events, so only react to changes of workspace.
  let focusedId
  orca.on?.('workspace.changed', ({ context }) => {
    const id = context?.workspaceId
    if (id && id === focusedId) return
    focusedId = id
    void refreshContext()
  })

  async function loadDrafts() {
    const id = ++requestId
    contextRequest?.abort()
    const hasScope = Boolean(form.dataset.id || dirty || bytes)
    const scopeRead = hasScope ? refreshContext() : null
    resume.hidden = true
    host.setAttribute('aria-busy', 'true')
    try {
      const list = await request('drafts')
      if (id !== requestId || !form.isConnected || saving || !discard.hidden) return false
      showDrafts(list)
      if (!hasScope) await refreshContext()
      return true
    } catch {
      if (id !== requestId || !form.isConnected || saving) return false
      picker.disabled = true
      picker.replaceChildren(new Option('Equipes indisponíveis', ''))
      draftStatus.textContent = 'Não foi possível carregar os rascunhos. Reabra a aba para tentar novamente.'
      return false
    } finally {
      await scopeRead
      if (id === requestId) host.setAttribute('aria-busy', 'false')
    }
  }

  function confirmChange(next, deleting = false) {
    if (!dirty && !deleting) return openDraft(next)
    target = next
    deletion = deleting
    picker.value = form.dataset.id
    const name = next?.fields.grupo ?? 'uma nova equipe'
    $('discardPrompt').textContent = deleting
      ? 'Excluir o rascunho de ' + name + ' em ' + next.fields.workspace + '? Os bots, grupos e perfis instalados serão preservados.'
      : 'Descartar as alterações e abrir ' + name + '?'
    confirm.textContent = deleting ? 'Confirmar exclusão' : 'Descartar e trocar'
    stay.textContent = deleting ? 'Cancelar' : 'Continuar editando'
    remove.disabled = true
    discard.hidden = false
    picker.disabled = saveDraft.disabled = reload.disabled = true
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.inert = true
    stay.focus()
  }

  function closePrompt() {
    discard.hidden = true
    remove.disabled = false
    picker.disabled = saveDraft.disabled = reload.disabled = false
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.inert = false
    picker.focus()
  }

  picker.onchange = () => confirmChange(drafts.find(entry => entry.id === picker.value))
  reload.onclick = () => confirmChange(drafts.find(entry => entry.id === form.dataset.id))
  remove.onclick = () => {
    const current = drafts.find(entry => entry.id === form.dataset.id)
    if (current && current.revision === Number(form.dataset.revision)) confirmChange(current, true)
    else draftStatus.textContent = 'Recarregue a versão salva antes de excluir.'
  }
  confirm.onclick = async () => {
    if (!deletion) {
      closePrompt()
      openDraft(target)
      return
    }
    const id = form.dataset.id
    const revision = Number(form.dataset.revision)
    confirm.disabled = stay.disabled = saving = true
    try {
      await request('deleteDraft', { id, revision })
      drafts = drafts.filter(entry => entry.id !== id)
      if (dirty) {
        form.dataset.id = ''
        form.dataset.revision = 0
        invalidate()
      } else {
        openDraft(null)
      }
      showDrafts(drafts)
      draftStatus.textContent = dirty ? 'Rascunho excluído. Edições mantidas no formulário.' : 'Rascunho excluído.'
    } catch (error) {
      draftStatus.textContent = error.message === 'conflict'
        ? 'O rascunho mudou em outra janela. Confira a versão salva antes de excluir.'
        : 'Não foi possível confirmar a exclusão. Confira a lista antes de tentar novamente.'
    } finally {
      confirm.disabled = stay.disabled = saving = false
      closePrompt()
      void loadDrafts()
    }
  }
  stay.onclick = closePrompt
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
    picker.disabled = saveDraft.disabled = reload.disabled = remove.disabled = saving = true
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
        draftStatus.textContent = 'Limite de 64 equipes ou 256 KiB atingido. Reduza os campos ou exclua um rascunho antigo.'
      } else {
        draftStatus.textContent = 'Não foi possível confirmar a gravação. Confira as equipes salvas e tente novamente.'
      }
    } finally {
      saveDraft.disabled = reload.disabled = remove.disabled = saving = false
      if (form.isConnected) void loadDrafts()
    }
  }
  const names = new Map(roles.map(role => [role.chave, role.nome]))

  function identity() {
    const role = roles.find(entry => entry.chave === pendingRole.value)
    if (!role) return
    $('suggestedSettings').textContent = reference(role)
    const { fields } = snapshot(form)
    const warning = $('identityWarning')
    const missing = !fields.grupo || !fields.ui || (fields.scope === 'group' && !hasExtra(fields))
    warning.hidden = !missing
    warning.textContent = missing ? 'Preencha a equipe e os repositórios do escopo antes de copiar a identidade.' : ''
    $('identity').value = missing ? '' : registration(role, fields)
    $('selectIdentity').disabled = missing
    $('identityHint').textContent = ''
    const lead = form.querySelector('[data-role="orchestrator"]').value
    $('offer').hidden = missing || !labels.has(lead) || role.chave === 'orchestrator'
    $('offerText').value = $('offer').hidden ? '' : creationRequest(role, fields)
    $('offerHint').textContent = ''
  }
  pendingRole.onchange = identity
  $('selectIdentity').onclick = () => {
    $('identity').focus()
    $('identity').select()
    $('identityHint').textContent = 'Copie com ⌘C ou Ctrl+C.'
  }
  $('selectOffer').onclick = () => {
    $('offerText').focus()
    $('offerText').select()
    $('offerHint').textContent = 'Copie com ⌘C ou Ctrl+C.'
  }
  $('includeAll').onclick = () => {
    for (const select of selectors) {
      if (!select.value) select.value = pending
    }
    edited()
  }

  check.onclick = async () => {
    const { fields } = snapshot(form)
    const names = repositoriesFor(fields)
    checking = new AbortController()
    const { signal } = checking
    check.disabled = true
    $('coverage').textContent = 'Consultando os projetos…'
    try {
      const results = await request('projectCoverage', { workspace: fields.workspace, names }, signal)
      if (signal.aborted) return
      $('coverage').innerHTML = names.map((name, index) =>
        `<p><b>${esc(name)}</b> · ${esc(results[index])}</p>`).join('') +
        '<p>O cadastro do projeto não comprova acesso. Confira cada bot abaixo.</p>'
    } catch {
      if (!signal.aborted) $('coverage').textContent = 'Consulta indisponível. Confira a pasta e os projetos no Orca.'
    } finally {
      if (!signal.aborted) check.disabled = false
    }
  }

  function checkAssignments() {
    const { selection, id } = snapshot(form)
    const chosen = new Set(Object.values(selection).filter(Boolean))
    const shared = drafts.filter(draft => draft.id !== id &&
      Object.values(draft.selection).some(value => chosen.has(value)))
    const warning = $('otherTeam')
    warning.hidden = !shared.length
    warning.textContent = shared.length
      ? 'Há bots selecionados em outros rascunhos. Confira os vínculos antes de instalar · ' +
        shared.map(draft => draft.fields.grupo).join(', ')
      : ''
  }

  function invalidate() {
    generation++
    bytes = undefined
    packageScope.hidden = save.hidden = $('run').hidden = true
    prepare.hidden = false
    const { selection, fields } = snapshot(form)
    const group = fields.scope === 'group'
    $('groupFields').hidden = !group
    const repositories = repositoriesFor(fields)
    const scope = JSON.stringify([fields.workspace, fields.grupo, fields.projeto, fields.scope, repositories])
    if (scopeKey !== scope) {
      scopeKey = scope
      contextRequest?.abort()
      markScope(null)
      checking?.abort()
      $('coverage').replaceChildren()
      check.disabled = !fields.workspace || !fields.ui
    }
    form.elements.repos.setCustomValidity(group && !hasExtra(fields) ? 'Informe outro repositório para o grupo.' : '')
    checkAssignments()
    const entries = Object.entries(selection)
    const previousRole = pendingRole.value
    const unbound = roles.filter(role => selection[role.chave] === null)
    $('includeAll').hidden = entries.length === roles.length
    $('registration').hidden = !unbound.length
    pendingRole.replaceChildren(...unbound.map(role => new Option(role.nome, role.chave)))
    if (unbound.some(role => role.chave === previousRole)) pendingRole.value = previousRole
    identity()
    const nextReview = JSON.stringify([scope, selection])
    if (reviewKey !== nextReview) {
      reviewKey = nextReview
      const rows = roles.map(role => ({ role, bot: bots.find(bot => bot.id === selection[role.chave]) }))
      reviewBindings($('review'), rows.filter(row => row.bot), repositories)
    }
    const missing = entries.filter(([, id]) => !labels.has(id)).map(([role]) => names.get(role))
    const reuse = entries.filter(([, id]) => labels.has(id)).map(([role, id]) => `${names.get(role)} → ${labels.get(id)}`)
    const lead = labels.get(selection.orchestrator) || 'a definir'
    $('teamPreview').innerHTML = `
      <p><b>Repositórios</b> · ${esc(repositories.join(', ') || 'A informar')}</p>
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
    resume.hidden = true
    if (!saving) draftStatus.textContent = ''
    invalidate()
  }
  form.addEventListener('input', event => {
    if (event.target.name || event.target.hasAttribute('data-role')) edited()
  })
  form.addEventListener('change', event => {
    if (['workspace', 'ui', 'automacao', 'repos', 'scope', 'grupo', 'projeto'].includes(event.target.name)) void refreshContext()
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
    const repositories = repositoriesFor(config)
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
      $('packageTeam').textContent = 'Equipe · ' + config.grupo
      $('packageRepos').textContent = repositories.join(', ')
      packageScope.hidden = false
      void refreshContext()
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
    savingFile = save.disabled = true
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
      savingFile = false
      save.disabled = contextPending
    }
  }

  // Keep the same form while worker requests are pending. Only the roster
  // changes on refresh, and an unavailable ID is never rebound by name.
  return function update(next) {
    const changed = bots !== next
    if (changed) {
      reviewKey = undefined
      scopeKey = undefined
    }
    bots = next
    if (changed) labels = new Map(bots.map(bot => [bot.id, bot.label || bot.name]))
    if (!form.dataset.revision) openDraft(null)
    else if (changed) renderBindings(snapshot(form).selection)
    if (!saving && discard.hidden) return loadDrafts()
    return refreshContext().then(() => false)
  }
}
