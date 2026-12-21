import { introduceOnly, waitForRequest } from './bot-identity.mjs'
import { esc } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'

const efforts = new Map([
  ['low', mark('Baixo')], ['medium', mark('Médio')], ['high', mark('Alto')],
  ['xhigh', mark('Extra alto')], ['max', mark('Máximo')], ['ultra', 'Ultra'],
])

const modelLabels = {
  codex: {
    'gpt-6.3-astra': 'GPT-6.3-Astra',
    'gpt-6.2-sol': 'GPT-6.2-Sol',
  },
  claude: { 'claude-opus-5-5': 'Opus 5.5' },
  antigravity: { 'gemini-4-neon': 'Gemini 4 Neon' },
}

function settings(agent, model, effort) {
  return [agent, model, efforts.has(effort) ? t(efforts.get(effort)) : effort].filter(Boolean).join(' · ')
}

export function compareProfile(role, actual) {
  const labels = Object.hasOwn(modelLabels, role.agente) ? modelLabels[role.agente] : {}
  const modelLabel = Object.hasOwn(labels, role.modelo) ? labels[role.modelo] : undefined
  const model = actual.model && actual.model === modelLabel ? role.modelo : actual.model
  const fields = [[role.agente, actual.agent], [role.modelo, model], [role.esforco, actual.effort]]
  if (fields.some(([expected, value]) => expected && value && value !== expected)) return mark('Divergente')
  return fields.every(([expected, value]) => !expected || value) ? mark('Conforme') : mark('Conferir no Orca')
}

export function summarizeAccess(values) {
  const confirmed = values.filter(value => value === 'yes').length
  const denied = values.filter(value => value === 'no').length
  return { confirmed, denied, pending: values.length - confirmed - denied }
}

export function repositoriesFor(fields) {
  const extra = fields.scope === 'group' ? (fields.repos || '').split(',') : []
  return [...new Set([fields.ui, fields.automacao, ...extra].map(name => name?.trim()).filter(Boolean))]
}

export function registration(role, fields) {
  const context = [fields.grupo, repositoriesFor(fields).join(', ')].filter(Boolean).join(' · ')
  return [context, role.funcao, waitForRequest].filter(Boolean).join('\n')
}

export function creationRequest(role, fields, { name } = {}) {
  const bot = {
    name: name || fields.grupo + ' ' + role.nome,
    purpose: registration(role, fields).replaceAll('\n', ' ') + ' ' + introduceOnly,
    agent: role.agente, model: role.modelo, effort: role.esforco,
  }
  return [
    'Proponha um único bot local neste chat com orca bot create --offer.',
    'Antes, confira orca bot list. Se o nome já existir ou houver proposta pendente, pare e avise.',
    'Use os dados abaixo como valores literais das opções indicadas. Não delegue tarefas nem vincule worktrees.',
    JSON.stringify(bot),
    'Aguarde minha confirmação no cartão do Orca.',
  ].join('\n')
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
  host.innerHTML = `<h3>${esc(t('Conferência por papel'))}</h3>
    <p class="hint">${esc(t('Confirme modelo, esforço e acessos no Orca. Esta conferência manual e temporária é opcional para gerar o pacote. Mudanças no escopo, nos vínculos ou nos bots reiniciam a revisão.'))}</p>
    ${rows.map(({ role, bot }) => `<details class="checkRole">
      <summary>
        <span>${esc(role.nome)}</span>
        <small data-verdict></small>
        ${repos.length ? '<small data-access-counts></small>' : ''}
      </summary>
      <p><b>${esc(t('Referência'))}</b> · ${esc(settings(role.agente, '', role.esforco))}</p>
      ${role.modelo ? `<label>${esc(t('ID do modelo de referência'))}<input data-model-id readonly value="${esc(role.modelo)}"></label>
        <p class="hint">${esc(t('O seletor do Orca pode mostrar o nome do catálogo. Na conferência, use esse nome ou o ID acima.'))}</p>` : ''}
      <p><b>${esc(bot.label || bot.name)}</b> · ${esc(settings(bot.agent, bot.model, bot.effort))}</p>
      <div class="checkFields">
        ${bot.model ? '' : `<label>${esc(t('Modelo observado'))}<input maxlength="128" data-model placeholder="${esc(t('Nome no Orca ou ID'))}"></label>`}
        ${bot.effort ? '' : `<label>${esc(t('Esforço observado'))}<select data-effort><option value="">${esc(t('A conferir'))}</option>
          ${[...efforts].map(([id, label]) => `<option value="${id}">${esc(t(label))}</option>`).join('')}
        </select></label>`}
      </div>
      ${repos.length ? `<p>${esc(t('Confirme no Orca o projeto vinculado e o acesso deste bot a cada repositório.'))}</p>
        ${repos.map(name => `<label class="access"><span>${esc(name)}</span>
          <select data-access><option value="">${esc(t('A conferir'))}</option>
            <option value="yes">${esc(t('Com acesso'))}</option><option value="no">${esc(t('Sem acesso'))}</option>
          </select></label>`).join('')}` : ''}
    </details>`).join('')}`

  host.querySelectorAll('.checkRole').forEach((element, index) => {
    const { role, bot } = rows[index]
    const verdict = element.querySelector('[data-verdict]')
    const accessCounts = element.querySelector('[data-access-counts]')
    const accessInputs = [...element.querySelectorAll('[data-access]')]
    const modelId = element.querySelector('[data-model-id]')
    if (modelId) modelId.onfocus = () => modelId.select()
    function review() {
      const actual = {
        agent: bot.agent,
        model: bot.model || element.querySelector('[data-model]').value.trim(),
        effort: bot.effort || element.querySelector('[data-effort]').value,
      }
      const result = compareProfile(role, actual)
      verdict.textContent = t('Perfil · {result}', { result: t(result) })
      verdict.classList.toggle('attention', result === 'Divergente')
      if (accessCounts) {
        const { confirmed, denied, pending } = summarizeAccess(accessInputs.map(select => select.value))
        accessCounts.textContent = [
          t('Acessos'), tn(confirmed, '{n} confirmado', '{n} confirmados'),
          tn(denied, '{n} negado', '{n} negados'), tn(pending, '{n} pendente', '{n} pendentes'),
        ].join(' · ')
        accessCounts.classList.toggle('attention', denied > 0)
      }
    }
    element.oninput = review
    review()
  })
}
