import { esc } from './ui.mjs'

const efforts = new Map([
  ['low', 'Baixo'], ['medium', 'Médio'], ['high', 'Alto'],
  ['xhigh', 'Extra alto'], ['max', 'Máximo'], ['ultra', 'Ultra'],
])

function settings(agent, model, effort) {
  return [agent, model, efforts.get(effort) || effort].filter(Boolean).join(' · ')
}

export function compareProfile(role, actual) {
  const fields = [[role.agente, actual.agent], [role.modelo, actual.model], [role.esforco, actual.effort]]
  if (fields.some(([expected, value]) => expected && value && value !== expected)) return 'Divergente'
  return fields.every(([expected, value]) => !expected || value) ? 'Conforme' : 'Conferir no Orca'
}

export function repositoriesFor(fields) {
  const extra = fields.scope === 'group' ? (fields.repos || '').split(',') : []
  return [...new Set([fields.ui, fields.automacao, ...extra].map(name => name?.trim()).filter(Boolean))]
}

export function registration(role, fields) {
  const context = [fields.grupo, repositoriesFor(fields).join(', ')].filter(Boolean).join(' · ')
  return [context, role.funcao, 'Aguarde um pedido explícito para iniciar tarefas.'].filter(Boolean).join('\n')
}

export function reference(role) {
  return settings(role.agente, role.modelo, role.esforco)
}

export function reviewBindings(host, rows, repos) {
  host.hidden = !rows.length
  if (!rows.length) {
    host.replaceChildren()
    return
  }
  host.innerHTML = `<h3>Conferência por papel</h3>
    <p class="hint">Confira modelo e esforço no seletor do chat. Preencha os valores que o Orca omitir. A conferência é temporária. Mudanças no escopo, nos vínculos ou nos bots reiniciam a revisão.</p>
    ${rows.map(({ role, bot }) => `<details class="checkRole">
      <summary><span>${esc(role.nome)}</span><small data-verdict></small></summary>
      <p><b>Referência</b> · ${esc(reference(role))}</p>
      <p><b>${esc(bot.label || bot.name)}</b> · ${esc(settings(bot.agent, bot.model, bot.effort))}</p>
      <div class="checkFields">
        ${bot.model ? '' : '<label>Modelo observado<input maxlength="128" data-model placeholder="ID do modelo"></label>'}
        ${bot.effort ? '' : `<label>Esforço observado<select data-effort><option value="">A conferir</option>
          ${[...efforts].map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}
        </select></label>`}
      </div>
      ${repos.length ? `<p>Confirme no Orca o projeto vinculado e o acesso deste bot a cada repositório.</p>
        ${repos.map(name => `<label class="access"><span>${esc(name)}</span>
          <select data-access><option value="">A conferir</option>
            <option value="yes">Com acesso</option><option value="no">Sem acesso</option>
          </select></label>`).join('')}` : ''}
    </details>`).join('')}`

  host.querySelectorAll('.checkRole').forEach((element, index) => {
    const { role, bot } = rows[index]
    const verdict = element.querySelector('[data-verdict]')
    function review() {
      const actual = {
        agent: bot.agent,
        model: bot.model || element.querySelector('[data-model]').value.trim(),
        effort: bot.effort || element.querySelector('[data-effort]').value,
      }
      const result = compareProfile(role, actual)
      const access = [...element.querySelectorAll('[data-access]')].map(select => select.value)
      const confirmed = access.filter(value => value === 'yes').length
      const denied = access.filter(value => value === 'no').length
      const coverage = repos.length ? ` · Acessos ${confirmed}/${repos.length}` : ''
      verdict.textContent = result + coverage + (denied ? ` · Sem acesso ${denied}` : '')
      verdict.classList.toggle('attention', result === 'Divergente' || denied > 0)
    }
    element.oninput = review
    review()
  })
}
