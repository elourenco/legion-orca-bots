import { $, esc, mark, icon, request, errorMessage } from './ui.mjs'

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

function profile(role, bots, selected) {
  const { chave, nome, skills, funcao, modelo, esforco, mcp } = role
  return `<div class="role">
    <details>
      <summary><span>${esc(nome)}${role.opcional ? '<small>Opcional</small>' : ''}</span></summary>
      <p>${esc(funcao)}</p>
      <p><b>Referência</b> · ${esc(modelo || 'Padrão')} · ${esc(esforco || 'Padrão')}</p>
      <p><b>Skills</b> · ${esc(skills.join(', '))}</p>
      <p><b>Integrações</b> · ${esc(mcp.join(', ') || 'Nenhuma')}</p>
    </details>
    <select aria-label="Bot para ${esc(nome)}" data-role="${esc(chave)}">
      <option value="">Não incluir</option>
      ${bots.map(bot => `<option value="${esc(bot.id)}" ${selected === bot.id ? 'selected' : ''}>${esc(bot.label || bot.name)}</option>`).join('')}
    </select>
  </div>`
}

export function team({ bots, roles, setup, version }, current) {
  const host = $('team')
  const active = bots.find(bot => bot.id === current)
  const selected = active?.role ? { [active.role]: active.id } : {}
  const prior = host.dataset.context === current && host.querySelector('form')
  host.dataset.context = current
  if (prior) {
    for (const select of prior.querySelectorAll('[data-role]')) selected[select.dataset.role] = select.value
  }
  const values = prior ? new FormData(prior) : new FormData()
  const field = (name, label, example, required = false) => `<label>${label}
    <input name="${name}" maxlength="256" placeholder="${esc(example)}" value="${esc(values.get(name))}" ${required ? 'required' : ''}>
  </label>`
  host.innerHTML = `<div class="hero">
      <div><small>LEGION · ${esc(version)}</small><h1>Monte sua equipe</h1>
      <p>Comece pelo Orchestrator. Inclua outros papéis quando precisar.</p></div>${mark}
    </div>
    <p class="hint">Cadastre os bots pelo <b>+</b> do Orca e reúna-os em um grupo. Vincule cada papel a um bot deste computador. Os provedores e conectores atuais serão mantidos.</p>
    <details id="match">
      <summary>Preencher vários papéis</summary>
      <p>Use os nomes da referência ou informe o prefixo de uma equipe que já tem as skills do Legion. Confira o grupo no Orca antes de instalar.</p>
      <label>Prefixo dos nomes <input id="prefix" placeholder="Ex. Atlas" maxlength="100"></label>
      <button id="matchBots" class="link">Sugerir vínculos ${icon('arrow')}</button>
      <p id="matched" role="status"></p>
    </details>
    <form>
      <fieldset><legend>1. Escolha os perfis</legend>
        ${roles.map(role => profile(role, bots, selected[role.chave])).join('')}
      </fieldset>
      <fieldset class="fields"><legend>2. Personalize o projeto</legend>
        ${field('grupo', 'Nome do grupo', 'Equipe Atlas', true)}
        ${field('workspace', 'Pasta dos repositórios', '~/Workspace/Atlas', true)}
        ${field('organizacao', 'Organização', 'atlas', true)}
        ${field('ui', 'Repositório da interface', 'atlas-web', true)}
        <details><summary>Mais opções</summary>
          ${field('projeto', 'Projeto', 'Usar nome do grupo')}
          ${field('automacao', 'Repositório dos testes', 'Usar o da interface')}
          ${field('pessoa', 'Quem aprova', 'responsável')}
          ${field('prefixo', 'Prefixo de branch', 'feature/')}
        </details>
      </fieldset>
      <fieldset><legend>3. Revise e instale</legend>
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
  let bytes
  let generation = 0
  function readSelection() {
    const ids = [...form.querySelectorAll('[data-role]')].filter(select => select.value)
    return Object.fromEntries(ids.map(select => [select.dataset.role, select.value]))
  }
  function invalidate() {
    generation++
    bytes = undefined
    save.hidden = $('run').hidden = true
    prepare.hidden = false
    const ids = Object.values(readSelection())
    const duplicate = new Set(ids).size !== ids.length
    prepare.disabled = !setup || !ids.length || duplicate
    status.textContent = !setup ? 'Use o pacote portátil neste sistema.' :
      duplicate ? 'Escolha um bot diferente para cada papel.' :
      !ids.length ? 'Vincule ao menos um perfil acima.' :
      ids.map(id => bots.find(bot => bot.id === id).name).join(' · ')
  }
  invalidate()
  form.addEventListener('input', invalidate)
  $('matchBots').onclick = () => {
    const matches = suggest(roles, bots, $('prefix').value.trim())
    const count = Object.keys(matches).length
    if (count) {
      for (const select of form.querySelectorAll('[data-role]')) select.value = matches[select.dataset.role] || ''
      invalidate()
    }
    $('matched').textContent = count ? `${count} sugestões. Revise a seleção abaixo.` :
      'Nenhuma correspondência única. Selecione os bots manualmente.'
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (prepare.disabled || prepare.hidden) return
    const revision = generation
    const config = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]))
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
      const { token, size, count } = await request('prepare', { config, selection: readSelection() })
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
      save.focus()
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
        $('run').scrollIntoView({ block: 'nearest' })
      }
    } catch {
      status.textContent = 'Não foi possível salvar. Abra o painel no Orca Desktop e tente novamente.'
    } finally {
      save.disabled = false
    }
  }
}
