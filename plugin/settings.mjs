import { esc, request, errorMessage, stamp } from './ui.mjs'

const options = (values, selected) =>
  values
    .map(([id, text]) => `<option value="${esc(id)}" ${selected === id ? 'selected' : ''}>${esc(text)}</option>`)
    .join('')
const select = (name, label, items, current) =>
  `<label>${esc(label)}<select name="${name}">${options(items, current)}</select></label>`
const input = (name, label, value, attrs = '') =>
  `<label>${esc(label)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`
const toggle = (name, label, checked) =>
  `<label class="lg-toggle"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${esc(label)}</label>`
const notices = {
  decision: 'Decisões pendentes',
  blocked: 'Bloqueios',
  failed: 'Falhas',
  review: 'Pareceres',
  done: 'Entregas concluídas',
  budget: 'Consumo atingido',
}

export async function downloadFile(name, text) {
  return orca.files.saveAs({
    suggestedName: name,
    data: new TextEncoder().encode(text).buffer,
    mimeType: name.endsWith('.json') ? 'application/json' : 'text/markdown',
  })
}

export function mountSettings(
  host,
  { domain: d, domains, hostLimit, options: pref, onPreferences, onChange, onProfiles, onImport }
) {
  const s = d?.settings
  const domainId = d?.id
  const form = `<details open><summary>Geral</summary>
    <form class="lg-form" id="landing">
      ${select('defaultDomain', 'Domínio padrão', [['', 'Usar o workspace ativo'], ...domains.map(v => [v.id, v.name])], pref.defaultDomain)}
      ${select(
        'landing',
        'Ao abrir o painel',
        [
          ['last', 'Última entrega do domínio'],
          ['decisions', 'Decisões pendentes'],
          ['list', 'Lista de domínios'],
        ],
        pref.landing
      )}
      <p class="hint">A retomada restaura apenas a visualização.</p>
    </form></details>`
  const panel = `<details><summary>Capacidade do computador</summary>
    <form id="hostPolicy" class="lg-form">
      ${input('hostLimit', 'Sessões simultâneas em todos os domínios', hostLimit, 'type="number" min="1" max="16" required')}
      <button class="lg-secondary">Salvar limite</button>
    </form></details>`
  host.innerHTML = `<div class="lg-stack">${form}${panel}</div>`
  const stack = host.firstElementChild
  if (d)
    stack.insertAdjacentHTML(
      'beforeend',
      `
    <div class="lg-heading"><h2>${esc(d.name)}</h2><small>Revisão ${d.revision}</small></div>
    <form id="domainSettings" class="lg-form">
      <details><summary>Projetos</summary>
        ${input('name', 'Domínio', d.name, 'required maxlength="128"')}
        ${input('workspace', 'Pasta dos repositórios', d.workspace, 'required')}
        ${input('repos', 'Repositórios, com o principal primeiro', d.repos.join(', '), 'required')}
        <button type="button" class="link" data-control="coverage">Conferir workspaces</button>
        <p class="hint" id="coverageResult"></p>
        ${input('organization', 'Organização', s.organization)}
        ${input('operator', 'Responsável pela aprovação', s.operator, 'required')}
        ${input('prefix', 'Prefixo de branch', s.prefix, 'required')}
        ${select(
          'strategy',
          'Estratégia de escrita',
          [
            ['isolated', 'Worktree isolada'],
            ['existing', 'Permitir o checkout existente'],
          ],
          s.strategy
        )}
        ${input('resources', 'Recursos exclusivos, separados por vírgula', s.resources.join(', '))}
      </details>
      <details><summary>Execução e concorrência</summary>
        ${input('parallel', 'Sessões por domínio', s.parallel, 'type="number" min="1" max="3" required')}
        <div class="lg-limits">${['Consulta', 'Simples', 'Média', 'Complexa', 'Crítica']
          .map((tier, i) =>
            input(
              'level' + i,
              tier,
              s.limits[i],
              'type="number" min="1" max="' + [1, 2, 2, 3, 3][i] + '" required'
            )
          )
          .join('')}</div>
        ${input('attempts', 'Máximo de tentativas após falha', s.attempts, 'type="number" min="1" max="2" required')}
        ${input('timeout', 'Duração máxima da etapa, em minutos', s.timeout, 'type="number" min="1" max="30" required')}
        ${select(
          'retention',
          'Sessões concluídas',
          [
            ['release', 'Liberar conforme o Orca'],
            ['keep', 'Manter abertas'],
          ],
          s.retention
        )}
        ${toggle('communication', 'Permitir repasses entre perfis autorizados', s.communication)}
      </details>
      <details><summary>Modelos e consumo</summary>
        ${select(
          'modelFallback',
          'Quando o provedor falhar',
          [
            ['ask', 'Revisar alternativas autorizadas'],
            ['never', 'Bloquear até recuperação'],
          ],
          s.modelFallback
        )}
        ${input('tokenLimit', 'Limite por entrega em tokens observados', s.tokenLimit, 'type="number" min="0" required')}
        <p class="hint">Zero desativa o limite. Valores indisponíveis não entram na soma. O limite bloqueia novos despachos.</p>
        <button type="button" class="link" data-control="profiles">Revisar modelos por perfil →</button>
      </details>
      <details><summary>Permissões</summary>
        ${toggle('write', 'Permitir etapas de escrita após aprovação', s.write)}
        ${toggle('network', 'Permitir rede nos perfis que a exigem', s.network)}
        <p class="hint">Os limites do domínio e do provedor se somam às restrições do perfil. Publicação e ações externas exigem autorização específica.</p>
        <button type="button" class="link" data-control="profiles">Revisar permissões por perfil →</button>
      </details>
      <details><summary>Notificações do Orca</summary>
        ${Object.entries(notices)
          .map(([key, label]) => toggle('notice-' + key, label, s.notifications.includes(key)))
          .join('')}
      </details>
      <button class="primary">Salvar alterações do domínio</button>
    </form>
    <details id="memoryPanel"><summary>Memória</summary>
      <p class="hint">Só entradas revisadas são compartilhadas com a execução. Remover uma entrada não altera o contexto de um turno já iniciado.</p>
      <div id="memoryRows"></div>
      <form id="proposal" class="lg-form">
        ${select('profile', 'Visibilidade', [['', 'Domínio'], ...d.profiles.map(p => [p.id, p.nome])], '')}
        ${input('origin', 'Origem ou revisão', '', 'required maxlength="160"')}
        <label>Conhecimento proposto<textarea name="content" maxlength="2000" rows="3" required></textarea></label>
        <button class="lg-secondary">Salvar para revisão</button>
      </form>
    </details>
    <details><summary>Diagnóstico e recuperação</summary>
      <button class="link" data-control="integrity">Verificar integridade local</button>
      <button class="link" data-control="profiles">Testar perfis e integrações</button>
      <button class="link" data-control="export">Exportar configuração</button>
      <button class="link" data-control="import">Importar uma equipe</button>
      <button class="link" data-control="versions">Backups de configuração</button>
      <div id="backupRows"></div>
    </details>`
    )
  const feedback = document.createElement('p')
  feedback.className = 'lg-feedback'
  feedback.role = 'status'
  host.append(feedback)
  const $ = id => host.querySelector('#' + id)
  const send = async (target, task) => {
    if (target.disabled) return
    target.disabled = true
    feedback.textContent = 'Aguarde…'
    try {
      feedback.textContent = (await task()) || 'Alterações salvas.'
    } catch (e) {
      feedback.textContent = errorMessage(e)
    } finally {
      target.disabled = false
    }
  }
  const activate = async next => {
    onChange(next, true)
  }
  $('landing').onchange = () => {
    const values = Object.fromEntries(new FormData($('landing')))
    onPreferences(values)
  }
  const refreshMemory = async () => {
    const rows = await request('memories', { domainId })
    $('memoryRows').innerHTML =
      rows
        .map(
          row => `<section class="lg-entry">
      <small>${esc(row.profile || 'Domínio')} · ${esc(row.origin)} · ${row.approved ? 'Aprovada' : 'Em revisão'}</small>
      <p>${esc(row.content)}</p><div class="lg-actions">
      ${row.approved ? '' : `<button class="link" data-memory="approve" data-id="${esc(row.id)}">Aprovar</button>`}
      <button class="link danger" data-memory="remove" data-id="${esc(row.id)}">Remover</button></div></section>`
        )
        .join('') || '<p class="hint">Sem entradas neste domínio.</p>'
  }
  if (d)
    $('memoryPanel').ontoggle = () => {
      if ($('memoryPanel').open)
        refreshMemory().catch(e => {
          feedback.textContent = errorMessage(e)
        })
    }
  const split = text =>
    text
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)
  host.onsubmit = event => {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.target))
    const submit = event.submitter || event.target.querySelector('button:not([type=button])')
    if (!submit) return
    void send(submit, async () => {
      const requestId = crypto.randomUUID()
      if (event.target.id === 'hostPolicy') {
        await request('hostLimit', { value: Number(data.hostLimit) })
        return
      }
      if (event.target.id === 'proposal') {
        await request('memory', { ...data, domainId, revision: d.revision, requestId, operation: 'propose' })
        event.target.reset()
        await refreshMemory()
        return
      }
      if (event.target.id !== 'domainSettings') throw new Error('setup')
      const settings = {
        ...s,
        resources: split(data.resources),
        limits: s.limits.map((_, i) => Number(data['level' + i])),
        notifications: Object.keys(notices).filter(key => data['notice-' + key]),
      }
      for (const key of ['operator', 'organization', 'prefix', 'strategy', 'retention', 'modelFallback'])
        settings[key] = data[key].trim()
      for (const key of ['parallel', 'timeout', 'attempts', 'tokenLimit']) settings[key] = Number(data[key])
      for (const key of ['communication', 'write', 'network']) settings[key] = Boolean(data[key])
      const patch = {
        settings,
        name: data.name.trim(),
        workspace: data.workspace.trim(),
        repos: split(data.repos),
      }
      await activate(await request('saveDomain', { domainId, revision: d.revision, requestId, patch }))
    })
  }
  host.onclick = event => {
    const target = event.target.closest('button[data-control],button[data-memory],button[data-backup]')
    if (!target) return
    const { control, memory, id, backup, hash } = target.dataset
    if (control === 'profiles') return onProfiles()
    if (control === 'import') return onImport()
    void send(target, async () => {
      if (control === 'coverage') {
        const data = new FormData($('domainSettings'))
        const rows = await request('projectCoverage', {
          workspace: data.get('workspace'),
          names: split(data.get('repos')),
        })
        const names = split(data.get('repos'))
        $('coverageResult').textContent = rows.map((status, i) => names[i] + ' · ' + status).join(' · ')
        return 'Conferência concluída.'
      }
      if (memory) {
        if (memory === 'remove' && target.dataset.confirm !== 'true') {
          target.dataset.confirm = 'true'
          target.textContent = 'Confirmar remoção'
          return 'Confirme para retirar a entrada do contexto futuro.'
        }
        await request('memory', {
          domainId,
          revision: d.revision,
          requestId: crypto.randomUUID(),
          id,
          operation: memory,
        })
        await refreshMemory()
      } else if (control === 'integrity') {
        return (await request('integrity'))
          ? 'Banco do Legion íntegro.'
          : 'Falha na verificação. Preserve o banco e os backups.'
      } else if (control === 'export') {
        const snapshot = { ...d, botId: '', botName: '', revision: 0, id: '', draftProfiles: [] }
        delete snapshot.updatedAt
        const result = await downloadFile('legion-dominio.json', JSON.stringify(snapshot, null, 2))
        return result?.status === 'saved'
          ? 'Configuração exportada. Guarde o arquivo em local privado.'
          : 'Exportação cancelada.'
      } else if (control === 'versions') {
        const versions = await request('history', { domainId })
        $('backupRows').innerHTML = versions
          .map(
            v => `<div class="lg-entry">
          <b>Revisão ${v.revision}</b> · ${stamp(v.updatedAt)}
          <small>${esc(v.hash.slice(0, 12))}</small>
          ${v.revision === d.revision ? ' · atual' : `<button class="link" data-backup="${v.revision}" data-hash="${v.hash}">Revisar</button>`}</div>`
          )
          .join('')
        return 'A restauração cria uma nova revisão. Os arquivos do bot não são alterados.'
      } else if (backup) {
        const selected = Number(backup)
        if (target.dataset.confirm !== 'true') {
          const prior = await request('domain', { domainId, revision: selected })
          const changes = Object.keys(prior).filter(
            key =>
              !['revision', 'updatedAt'].includes(key) && JSON.stringify(prior[key]) !== JSON.stringify(d[key])
          )
          target.dataset.confirm = 'true'
          target.textContent = 'Restaurar revisão ' + selected
          return 'Campos diferentes · ' + (changes.join(', ') || 'nenhum')
        }
        await activate(
          await request('restoreDomain', {
            domainId,
            revision: d.revision,
            selected,
            hash,
            requestId: crypto.randomUUID(),
          })
        )
      }
    })
  }
}
