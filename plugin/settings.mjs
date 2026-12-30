import { insightsView } from './insights-ui.mjs'
import { esc, request, errorMessage, stamp } from './ui.mjs'
import { mark, t, tn } from './i18n.mjs'
import { compactSettings, optionalSettings, setting } from './team-options.mjs'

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
  decision: mark('Decisões pendentes'),
  blocked: mark('Bloqueios'),
  failed: mark('Falhas'),
  review: mark('Pareceres'),
  done: mark('Entregas concluídas'),
  budget: mark('Consumo atingido'),
}

export async function downloadFile(name, text) {
  return orca.files.saveAs({
    suggestedName: name,
    data: new TextEncoder().encode(text).buffer,
    mimeType: name.endsWith('.json') ? 'application/json' : 'text/markdown',
  })
}

export function domainForExport(domain) {
  const snapshot = structuredClone(domain)
  Object.assign(snapshot, { botId: '', botName: '', revision: 0, id: '', draftProfiles: [] })
  delete snapshot.updatedAt
  return snapshot
}

export function mountSettings(
  host,
  { domain: d, domains, hostLimit, usage, refreshUsage, onHost, onNext, verified, options: pref, onPreferences, onChange, onProfiles, onImport }
) {
  const s = d?.settings
  const domainId = d?.id
  let repair
  const form = `<details><summary>${esc(t('Ao abrir o painel'))}</summary>
    <form class="lg-form" id="landing">
      ${select('defaultDomain', t('Domínio padrão'), [['', t('Usar o workspace ativo')], ...domains.map(v => [v.id, v.name])], pref.defaultDomain)}
      ${select(
        'landing',
        t('Ao abrir o painel'),
        [
          ['last', t('Última entrega do domínio')],
          ['decisions', t('Decisões pendentes')],
          ['list', t('Lista de domínios')],
        ],
        pref.landing
      )}
      <p class="hint">${esc(t('A retomada restaura apenas a visualização.'))}</p>
    </form></details>`
  const panel = `<details><summary>${esc(t('Capacidade do computador'))}</summary>
    <form id="hostPolicy" class="lg-form">
      ${input('hostLimit', t('Sessões simultâneas em todos os domínios'), hostLimit, 'type="number" min="1" max="16" required')}
      ${d ? "" : `<button class="lg-secondary">${esc(t('Salvar limite'))}</button>`}
    </form></details>`
  host.innerHTML = `<div class="lg-stack">${d ? "" : form + panel}</div>`
  const stack = host.firstElementChild
  if (d)
    stack.insertAdjacentHTML(
      'beforeend',
      `
    <div class="capacity">
      <strong>${esc(d.name)} · ${esc(tn(d.repos.length, '{n} projeto', '{n} projetos'))}</strong>
      <svg id="slots" viewBox="0 0 320 116" aria-hidden="true"></svg>
      <div id="effective" role="status"></div>
      <small id="usage"></small>
    </div>
    <div class="capacityRow"><b>${esc(t('Orquestrador'))}</b><button type="button" class="link" data-control="next">${esc(!d.botId ? t('Ativar') : verified ? t('Ir ao Fluxo') : t('Validar vínculo'))} →</button></div>
    <form id="domainSettings" class="lg-form">
      <div class="capacityRow"><label for="parallel">${esc(t('Sessões simultâneas'))}<small>${esc(t('Limite desta equipe'))}</small></label>
        <div class="stepper"><button type="button" aria-label="${esc(t('Diminuir'))}" id="less">−</button>
          <input id="parallel" name="parallel" type="number" min="1" max="10" step="1" required value="${s.parallel}" aria-describedby="impact">
          <button type="button" aria-label="${esc(t('Aumentar'))}" id="more">+</button></div></div>
      <div role="status"><p id="impact" hidden>${esc(t('Mais de 3 sessões simultâneas podem reduzir o desempenho do computador.'))}</p></div>
      <small class="hint">${esc(t('Entre entregas independentes. Cada entrega respeita o nível, a rota, as dependências e os recursos exclusivos.'))}</small>
      <details><summary>${esc(t('Projetos'))}</summary>
        ${input('name', t('Domínio'), d.name, 'required maxlength="128"')}
        ${d.targets ? `<ul class="lg-stack">${d.targets.map(target =>
          `<li><b>${esc(target.alias)}</b>${target.primary ? ' · ' + esc(t('Principal')) : ''}
            <small class="hint">${esc(target.root)}</small></li>`).join('')}</ul>
          <button type="button" class="link" data-control="repair">${esc(t('Revisar caminhos dos projetos'))}</button>
          <div id="targetRepair" class="lg-stack" aria-live="polite"></div>`
        : input('workspace', t('Pasta dos repositórios'), d.workspace, 'required') +
          input('repos', t('Repositórios, com o principal primeiro'), d.repos.join(', '), 'required')}
        <button type="button" class="link" data-control="coverage">${esc(t('Conferir workspaces'))}</button>
        <p class="hint" id="coverageResult"></p>
        ${input('organization', t('Organização'), s.organization)}
        ${input('operator', t('Responsável pela aprovação'), s.operator, 'required')}
        ${input('prefix', t('Prefixo de branch'), s.prefix, 'required')}
        ${select('branchNaming', t('Nome das branches novas'), [
          ['legion', t('Prefixo da equipe')],
          ['orca', t('Prefixo configurado no Orca')],
        ], setting(d, 'branchNaming'))}
        ${select('setup', t('Setup do projeto na worktree nova'), [
          ['skip', t('Pular')],
          ['inherit', t('Seguir a política do repositório no Orca')],
          ['run', t('Sempre rodar')],
        ], setting(d, 'setup'))}
        ${select(
          'strategy',
          t('Estratégia de escrita'),
          [
            ['isolated', t('Worktree isolada')],
            ['existing', t('Permitir o checkout existente')],
          ],
          s.strategy
        )}
        ${input('resources', t('Recursos exclusivos, separados por vírgula'), s.resources.join(', '))}
        ${d.repos.length > 1 ? `<details><summary>${esc(t('Dependências entre projetos'))}</summary>
          <p class="hint">${esc(t('Em cada projeto, os outros que precisam estar prontos antes dele, separados por vírgula. Numa entrega, a escrita no projeto espera a deles e os independentes andam juntos.'))}</p>
          ${d.repos.map(repo => input('needs-' + repo, repo, (setting(d, 'projectDependencies')[repo] ?? []).join(', '))).join('')}
        </details>` : ''}
      </details>
      <details><summary>${esc(t('Execução e concorrência'))}</summary>

        <div class="lg-limits">${[t('Consulta'), t('Simples'), t('Média'), t('Complexa'), t('Crítica')]
          .map((tier, i) =>
            input(
              'level' + i,
              tier,
              s.limits[i],
              'type="number" min="1" max="' + [1, 2, 2, 3, 3][i] + '" required'
            )
          )
          .join('')}</div>
        ${input('attempts', t('Máximo de tentativas após falha'), s.attempts, 'type="number" min="1" max="2" required')}
        ${input('timeout', t('Duração máxima da etapa, em minutos'), s.timeout, 'type="number" min="1" max="30" required')}
        ${select(
          'retention',
          t('Sessões concluídas'),
          [
            ['release', t('Liberar conforme o Orca')],
            ['keep', t('Manter abertas')],
          ],
          s.retention
        )}
        ${toggle('communication', t('Permitir repasses entre perfis autorizados'), s.communication)}
      </details>
      <details><summary>${esc(t('Modelos e consumo'))}</summary>
        ${select(
          'modelFallback',
          t('Quando o provedor falhar'),
          [
            ['ask', t('Revisar alternativas autorizadas')],
            ['never', t('Bloquear até recuperação')],
          ],
          s.modelFallback
        )}
        ${select('modelRetry', t('Quando o modelo ficar indisponível ou sem cota'), [
          ['ask', t('Esperar a pessoa escolher a alternativa')],
          ['auto', t('Seguir com a próxima alternativa autorizada')],
        ], setting(d, 'modelRetry'))}
        ${toggle('throttleBackoff', t('Reduzir as sessões simultâneas quando o provedor limitar o uso'), setting(d, 'throttleBackoff'))}
        ${select('lightLevel', t('Usar um modelo mais leve nas rotas até o nível'), [
          ['-1', t('Nunca')], ['0', t('Consulta')], ['1', t('Simples')], ['2', t('Média')], ['3', t('Complexa')], ['4', t('Crítica')],
        ], String(setting(d, 'lightLevel')))}
        ${d.profiles.some(profile => profile.id !== 'orchestrator' && profile.alternativas?.length) ? `<details><summary>${esc(t('Modelo de cada perfil nessas rotas'))}</summary>
          <p class="hint">${esc(t('Só as alternativas já autorizadas no perfil aparecem aqui. Sem escolha, o perfil usa o modelo principal.'))}</p>
          ${d.profiles.filter(profile => profile.id !== 'orchestrator' && profile.alternativas?.length).map(profile => select('light-' + profile.id, profile.nome || profile.id, [
            ['', t('Modelo principal')],
            ...profile.alternativas.map((item, index) => [String(index), item.agente + ' · ' + item.modelo + ' · ' + item.esforco]),
          ], String(profile.alternativas.findIndex(item => { const chosen = setting(d, 'lightModels')[profile.id]
            return chosen && chosen.agente === item.agente && chosen.modelo === item.modelo && chosen.esforco === item.esforco })).replace('-1', ''))).join('')}
        </details>` : ''}
        ${input('tokenLimit', t('Limite por entrega em tokens observados'), s.tokenLimit, 'type="number" min="0" required')}
        <p class="hint">${esc(t('Zero desativa o limite. Conta entrada, saída e gravação de cache medidas nos registros do Claude Code e do Codex. Para outros agentes, só o tamanho do briefing.'))}</p>
        ${input('tokenLimitStep', t('Limite por etapa em tokens'), setting(d, 'tokenLimitStep'), 'type="number" min="0" required')}
        <p class="hint">${esc(t('Soma as tentativas da etapa. A sessão que ultrapassa o limite é parada, e a etapa não repete sem um limite maior.'))}</p>
        ${input('tokenLimitPeriod', t('Limite da equipe por período em tokens'), setting(d, 'tokenLimitPeriod'), 'type="number" min="0" required')}
        ${select('tokenPeriod', t('Período do limite da equipe'), [
          ['day', t('Últimas 24 horas')],
          ['week', t('Últimos 7 dias')],
          ['month', t('Últimos 30 dias')],
        ], setting(d, 'tokenPeriod'))}
        ${input('tokenAlert', t('Avisar ao chegar a este percentual de um limite'), setting(d, 'tokenAlert'), 'type="number" min="0" max="99" required')}
        <details><summary>${esc(t('Limite por perfil em cada entrega'))}</summary>
          ${d.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator').map(profile =>
            input('profileLimit-' + profile.id, profile.nome || profile.id, setting(d, 'tokenLimitProfiles')[profile.id] ?? 0, 'type="number" min="0" required')).join('')}
        </details>
        ${select('context', t('Texto fixo do briefing'), [
          ['full', t('Skills e arquivos autorizados inteiros')],
          ['lean', t('Enxuto: resumo e caminho, lidos sob demanda')],
        ], setting(d, 'context'))}
        <button type="button" class="link" data-control="profiles">${esc(t('Revisar modelos por perfil'))} →</button>
      </details>
      <details><summary>${esc(t('Permissões'))}</summary>
        ${toggle('write', t('Permitir etapas de escrita após aprovação'), s.write)}
        ${toggle('network', t('Permitir rede nos perfis que a exigem'), s.network)}
        ${select('publicationSteps', t('Passos da publicação'), [
          ['together', t('Commit, push e PR com um pedido')],
          ['separate', t('Um pedido da pessoa para cada passo')],
        ], setting(d, 'publicationSteps'))}
        ${toggle('gitSignature',t('Exigir assinatura Git'),setting(d,'gitSignature'))}
        ${toggle('linearHistory',t('Exigir histórico linear'),setting(d,'gitHistory') === 'linear')}
        ${toggle('dependenciesComplete',t('Mapa de dependências completo'),setting(d,'dependenciesComplete'))}
        ${toggle('noChecks',t('Sem checks obrigatórios'),setting(d,'ciPolicy').known && !setting(d,'ciPolicy').requiredChecks.length)}
        ${input('requiredChecks',t('Checks obrigatórios de CI, separados por vírgula'), setting(d,'ciPolicy').requiredChecks.join(', '))}
        ${select('gitPreparation', t('Preparar publicação'), [
          ['automatic', t('Verificações automáticas')], ['developer', 'Developer'],
        ], setting(d,'gitPreparation'))}
        ${select('checksScope', t('Revalidação'), [
          ['impact',t('Partes afetadas e dependentes')], ['full',t('Suíte completa')],
        ],setting(d,'checksScope'))}
        ${select('checksCriticality',t('Criticidade'),[
          ['standard',t('Padrão')], ['high',t('Alta')],
        ],setting(d,'checksCriticality'))}
        ${select('completionPolicy',t('Concluir após'),[
          ['merge',t('Merge')], ['base-ci',t('CI da base')], ['deploy','Deploy'], ['acceptance',t('Homologação')],
        ],setting(d,'completionPolicy'))}
        ${select('ticketSync',t('Fechar issue vinculada no GitHub'),[
          ['controlled',t('Com autorização')], ['automatic',t('Após integração verificada no mesmo repositório')],
        ],setting(d,'ticketSync'))}
        ${select('checksEnv', t('Ambiente dos testes do projeto'), [
          ['inherit', t('O mesmo do Orca')],
          ['scrubbed', t('Sem variáveis com nome de segredo')],
        ], setting(d, 'checksEnv'))}
        ${input('checksEnvKeep', t('Variáveis mantidas nos testes, separadas por vírgula'), setting(d, 'checksEnvKeep').join(', '))}
        <p class="hint">${esc(t('Os limites do domínio e do provedor se somam às restrições do perfil. Publicação e ações externas exigem autorização específica.'))}</p>
        <button type="button" class="link" data-control="profiles">${esc(t('Revisar permissões por perfil'))} →</button>
      </details>
      <details><summary>${esc(t('Notificações do Orca'))}</summary>
        ${Object.entries(notices)
          .map(([key, label]) => toggle('notice-' + key, t(label), s.notifications.includes(key)))
          .join('')}
      </details>

    </form>
    ${panel}${form}
    <button class="primary" form="domainSettings" id="saveSettings">${esc(t('Salvar configurações'))}</button>
    <details id="checksPanel"><summary>${esc(t('Testes do projeto'))}</summary>
      <p class="hint">${esc(t('O Legion roda estes comandos na worktree da entrega, antes de QA e Reviewer. Se um falhar, a mudança volta para correção. Eles rodam no seu computador, com o seu usuário.'))}</p>
      <form id="checks" class="lg-form">${d.repos.map(repo => `<label>${esc(repo)}<textarea name="${esc(repo)}" rows="3" spellcheck="false" maxlength="2400" placeholder="${esc(t('Um comando por linha'))}"></textarea></label>
        <button type="button" class="link" data-control="suggest-checks" data-repo="${esc(repo)}">${esc(t('Sugerir para {repo}', { repo }))}</button>`).join('')}
        <button class="lg-secondary">${esc(t('Salvar testes'))}</button></form>
    </details>
    <details id="memoryPanel"><summary>${esc(t('Memória'))}</summary>
      <p class="hint">${esc(t('Só entradas revisadas são compartilhadas com a execução. Remover uma entrada não altera o contexto de um turno já iniciado.'))}</p>
      <div id="memoryRows"></div>
      <form id="proposal" class="lg-form">
        ${select('profile', t('Visibilidade'), [['', t('Domínio')], ...d.profiles.map(p => [p.id, p.nome])], '')}
        ${input('origin', t('Origem ou revisão'), '', 'required maxlength="160"')}
        <label>${esc(t('Conhecimento proposto'))}<textarea name="content" maxlength="2000" rows="3" required></textarea></label>
        <button class="lg-secondary">${esc(t('Salvar para revisão'))}</button>
      </form>
    </details>
    ${d ? `<details id="insightsPanel"><summary>${esc(t('Indicadores da equipe'))}</summary>
      <p class="hint">${esc(t('Consumo, tempo, falhas e espera das entregas criadas no período. Só leitura.'))}</p>
      <div class="capacityRow">${select('insightsDays', t('Período'), [['7', t('7 dias')], ['30', t('30 dias')], ['90', t('90 dias')]], '30')}
        <button type="button" class="link" data-control="insights">${esc(t('Calcular'))}</button></div>
      <div id="insightsResult" aria-live="polite"></div>
    </details>` : ''}
    <details><summary>${esc(t('Diagnóstico e recuperação'))}</summary>
      <button class="link" data-control="integrity">${esc(t('Verificar integridade local'))}</button>
      <button class="link" data-control="profiles">${esc(t('Testar perfis e integrações'))}</button>
      <button class="link" data-control="export">${esc(t('Exportar configuração'))}</button>
      <button class="link" data-control="import">${esc(t('Importar uma equipe'))}</button>
      <button class="link" data-control="versions">${esc(t('Backups de configuração'))}</button>
      <div id="backupRows"></div>
    </details>`
    )
  const feedback = document.createElement('p')
  feedback.className = 'lg-feedback'
  feedback.role = 'status'
  if (d) host.querySelector('.capacity').after(feedback)
  else host.append(feedback)
  const $ = id => host.querySelector('#' + id)
  const send = async (target, task) => {
    if (target.disabled) return
    target.disabled = true
    feedback.textContent = t('Aguarde…')
    try {
      feedback.textContent = (await task()) || t('Alterações salvas.')
    } catch (e) {
      feedback.textContent = errorMessage(e)
    } finally {
      target.disabled = false
    }
  }
  const activate = async next => {
    onChange(next, true)
  }
  const values = form => Object.fromEntries(new FormData(form))
  const signature = form => JSON.stringify(values(form))
  const landing = $('landing')
  const policy = $('hostPolicy')
  const team = $('domainSettings')
  let navigation = signature(landing)
  const baseline = team && signature(team)
  const attempts = new Map()
  function token(scope, payload) {
    const key = JSON.stringify(payload)
    if (attempts.get(scope)?.key !== key) attempts.set(scope, { key, id: crypto.randomUUID() })
    return attempts.get(scope).id
  }
  if (d) {
    const field = $('parallel')
    const global = policy.elements.hostLimit
    const draw = () => {
      const n = field.valueAsNumber
      const total = global.valueAsNumber
      $('less').disabled = n <= 1
      $('more').disabled = n >= 10
      $('impact').hidden = !field.validity.valid || n <= 3
      const valid = field.validity.valid && global.validity.valid
      const limit = valid ? Math.min(total, n) : 0
      const used = usage.domains.find(row => row.id === domainId)?.sessionsInUse ?? 0
      const free = Math.max(0, Math.min(n - used, total - usage.hostSessionsInUse))
      $('effective').textContent = valid
        ? n === total ? t('Até {n} em paralelo · limite da equipe e do computador', { n: limit })
          : n < total ? t('Até {n} em paralelo · limite da equipe', { n: limit })
          : t('Até {n} em paralelo · limite do computador', { n: limit })
        : t('Informe limites inteiros válidos.')
      $('usage').textContent = valid
        ? t('Equipe {used}/{limit} · computador {hostUsed}/{hostLimit} · vagas livres {free}',
          { used, limit: n, hostUsed: usage.hostSessionsInUse, hostLimit: total, free }) : ''
      const points = [[56,56],[264,56],[94,17],[226,99],[94,99],[226,17],[160,12],[160,104],[14,56],[306,56]]
      $('slots').innerHTML = points.slice(0, field.validity.valid ? n : 0).map(([x,y], i) =>
        `<g opacity="${i < limit ? 1 : 0.32}"><path d="M160 58 Q${x} 58 ${x} ${y}" fill="none"/>
        <rect x="${x-11}" y="${y-11}" width="22" height="22" rx="6" fill="var(--panel)"/>
        <path d="M${x-5} ${y-4}l4 4-4 4m6 0h5" fill="none"/></g>`).join('') +
        '<use href="#legion-mark" x="145" y="43" width="30" height="30" stroke="none"/>'
    }
    field.oninput = global.oninput = draw
    team.oninput = () => { feedback.textContent = '' }
    $('less').onclick = () => { field.stepDown(); field.dispatchEvent(new Event('input', { bubbles: true })) }
    $('more').onclick = () => { field.stepUp(); field.dispatchEvent(new Event('input', { bubbles: true })) }
    draw()
    host.refreshCapacity = async () => {
      const next = await refreshUsage()
      if (!team.isConnected) return
      if (stack.inert) return
      usage = next
      if (global.valueAsNumber === hostLimit) global.value = hostLimit = next.hostLimit
      onHost(next.hostLimit)
      draw()
    }
  } else {
    host.refreshCapacity = null
    landing.onchange = () => void send(landing, async () => {
      await onPreferences(values(landing))
      return t('Preferências salvas.')
    })
  }
  const refreshMemory = async () => {
    const rows = await request('memories', { domainId })
    $('memoryRows').innerHTML =
      rows
        .map(
          row => `<section class="lg-entry">
      <small>${esc(row.profile || t('Domínio'))} · ${esc(row.origin)} · ${esc(row.approved ? t('Aprovada') : t('Em revisão'))}</small>
      <p>${esc(row.content)}</p><div class="lg-actions">
      ${row.approved ? '' : `<button class="link" data-memory="approve" data-id="${esc(row.id)}">${esc(t('Aprovar'))}</button>`}
      <button class="link danger" data-memory="remove" data-id="${esc(row.id)}">${esc(t('Remover'))}</button></div></section>`
        )
        .join('') || `<p class="hint">${esc(t('Sem entradas neste domínio.'))}</p>`
  }
  if (d)
    $('memoryPanel').ontoggle = () => {
      if ($('memoryPanel').open)
        refreshMemory().catch(e => {
          feedback.textContent = errorMessage(e)
        })
    }
  const checks = $('checks')
  let checksLoaded = false
  if (d)
    $('checksPanel').ontoggle = () => {
      if (!$('checksPanel').open || checksLoaded) return
      request('checks', { domainId }).then(saved => {
        checksLoaded = true
        for (const repo of d.repos) checks.elements[repo].value ||= (saved[repo] ?? []).join('\n')
      }).catch(e => { feedback.textContent = errorMessage(e) })
    }
  const split = text =>
    text
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)
  host.onsubmit = event => {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.target))
    if (team && [policy, landing].includes(event.target)) return team.requestSubmit($('saveSettings'))
    const submit = event.submitter || (event.target === team ? $('saveSettings') : event.target.querySelector('button:not([type=button])'))
    if (!submit) return
    void send(submit, async () => {
      const requestId = crypto.randomUUID()
      if (event.target.id === 'hostPolicy') {
        await request('hostLimit', { value: Number(data.hostLimit) })
        return
      }
      if (event.target.id === 'checks') {
        await request('saveChecks', { domainId, confirmed: true,
          checks: Object.fromEntries(d.repos.map(repo => [repo, data[repo].split('\n').map(line => line.trim()).filter(Boolean)])) })
        return t('Testes salvos. Valem para as próximas etapas.')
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
      const requiredChecks = [...new Set((data.requiredChecks ?? '').split(',').map(name => name.trim()).filter(Boolean))]
      settings.ciPolicy = {known: requiredChecks.length > 0 || Boolean(data.noChecks),requiredChecks}
      settings.dependenciesComplete = Boolean(data.dependenciesComplete)
      settings.gitHistory = data.linearHistory ? 'linear' : 'preserve'
      settings.gitSignature = Boolean(data.gitSignature)
      for (const key of ['branchNaming', 'setup', 'tokenPeriod', 'context', 'publicationSteps', 'gitPreparation', 'completionPolicy', 'ticketSync', 'checksScope', 'checksCriticality', 'checksEnv']) if (optionalSettings[key].valid(data[key])) settings[key] = data[key]
      if (d.repos.length > 1) {
        const needs = Object.fromEntries(d.repos.map(repo => [repo, [...new Set(String(data['needs-' + repo] ?? '').split(',').map(name => name.trim()).filter(Boolean))]])
          .filter(([, list]) => list.length))
        const unknown = Object.values(needs).flat().find(name => !d.repos.includes(name))
        if (unknown) return t('O projeto {repo} não está nesta equipe. Confira as dependências entre projetos.', { repo: unknown })
        if (!optionalSettings.projectDependencies.valid(needs)) return t('As dependências entre projetos não podem formar um ciclo nem apontar para o próprio projeto.')
        settings.projectDependencies = needs
      }
      const kept = [...new Set(String(data.checksEnvKeep ?? '').split(',').map(name => name.trim()).filter(Boolean))]
      if (!optionalSettings.checksEnvKeep.valid(kept)) return t('Confira os nomes das variáveis mantidas nos testes.')
      settings.checksEnvKeep = kept
      if (optionalSettings.modelRetry.valid(data.modelRetry)) settings.modelRetry = data.modelRetry
      settings.throttleBackoff = Boolean(data.throttleBackoff)
      if (optionalSettings.lightLevel.valid(Number(data.lightLevel))) settings.lightLevel = Number(data.lightLevel)
      // Guarda a alternativa escolhida, não a posição: reordenar o perfil não troca o modelo das rotas simples.
      const lightModels = Object.fromEntries(d.profiles.flatMap(profile => {
        const item = data['light-' + profile.id] === '' || data['light-' + profile.id] === undefined ? null : profile.alternativas?.[Number(data['light-' + profile.id])]
        return item ? [[profile.id, { agente: item.agente, modelo: item.modelo, esforco: item.esforco }]] : []
      }))
      if (optionalSettings.lightModels.valid(lightModels)) settings.lightModels = lightModels
      for (const key of ['tokenLimitStep', 'tokenLimitPeriod', 'tokenAlert']) {
        if (optionalSettings[key].valid(Number(data[key]))) settings[key] = Number(data[key])
      }
      // Só perfis com limite entram: zero é sem limite.
      const perProfile = Object.fromEntries(d.profiles.map(profile => [profile.id, Number(data['profileLimit-' + profile.id])])
        .filter(([, limit]) => Number.isSafeInteger(limit) && limit > 0))
      if (optionalSettings.tokenLimitProfiles.valid(perProfile)) settings.tokenLimitProfiles = perProfile
      for (const key of ['parallel', 'timeout', 'attempts', 'tokenLimit']) settings[key] = Number(data[key])
      for (const key of ['communication', 'write', 'network']) settings[key] = Boolean(data[key])
      const patch = {
        settings: compactSettings(settings),
        name: data.name.trim(),
        ...(!d.targets ? { workspace: data.workspace.trim(), repos: split(data.repos) } : {}),
      }
      if (!policy.reportValidity()) return t('Confira o limite do computador.')
      const saved = []
      const nav = signature(landing)
      const limit = Number(values(policy).hostLimit)
      const revision = signature(team)
      const changed = revision !== baseline
      let scope, label
      stack.inert = true
      try {
        if (nav !== navigation) {
          scope = 'preferências'
          label = t('preferências')
          await onPreferences(values(landing))
          navigation = nav
          saved.push(label)
        }
        if (limit !== hostLimit) {
          scope = 'computador'
          label = t('computador')
          await request('hostLimit', { value: limit, requestId: token(scope, limit) })
          attempts.delete(scope)
          onHost(limit)
          hostLimit = limit
          saved.push(label)
        }
        if (changed) {
          scope = 'equipe'
          label = t('equipe')
          const next = await request('saveDomain', { domainId, revision: d.revision, requestId: token(scope, patch), patch })
          if (!team.isConnected) return
          saved.push(t('equipe · revisão {revision}', { revision: next.revision }))
          await activate(next)
        }
        const message = saved.length ? t('Salvo · {items}', { items: saved.join(', ') }) : t('Nenhuma alteração pendente.')
        host.querySelector('.lg-feedback').textContent = message
        return message
      } catch (error) {
        return (saved.length ? t('Salvo · {items}', { items: saved.join(', ') }) + '. ' : '') +
          t('Sem confirmação de {scope}.', { scope: label }) + ' ' + errorMessage(error) + ' ' + t('Tente salvar novamente.')
      } finally {
        stack.inert = false
      }
    })
  }
  host.onclick = event => {
    const target = event.target.closest('button[data-control],button[data-memory],button[data-backup]')
    if (!target) return
    const { control, memory, id, backup, hash } = target.dataset
    if (control === 'next') return onNext(verified ? null : 'activation')
    if (control === 'profiles') return onProfiles()
    if (control === 'import') return onImport()
    void send(target, async () => {
      if (control === 'suggest-checks') {
        const { repo } = target.dataset, found = await request('suggestChecks', { domainId, repo })
        if (!found.length) return t('Não encontrei testes declarados em {repo}. Escreva o comando que você usa.', { repo })
        checks.elements[repo].value = found.join('\n')
        return t('Confira os comandos de {repo} antes de salvar.', { repo })
      }
      if (control === 'insights') {
        const days = Number(host.querySelector('[name="insightsDays"]').value)
        $('insightsResult').innerHTML = insightsView(await request('insights', { domainId, days }))
        return t('Indicadores calculados.')
      }
      if (control === 'coverage') {
        const data = new FormData($('domainSettings'))
        const names = d.targets ? d.repos : split(data.get('repos'))
        const rows = d.targets ? await request('targetCoverage', { domainId, revision: d.revision })
          : await request('projectCoverage', {
              workspace: data.get('workspace'),
              names,
            })
        $('coverageResult').textContent = rows.map((status, i) => names[i] + ' · ' + status).join(' · ')
        return t('Conferência concluída.')
      }
      if (control === 'repair') {
        repair = undefined
        $('targetRepair').replaceChildren()
        const { targets } = await request('previewTargetRepair', { domainId, revision: d.revision })
        const before = new Map(d.targets.map(target => [target.key, target]))
        const changed = targets.filter(target => {
          const saved = before.get(target.key)
          return saved.root !== target.root || saved.commonDir !== target.commonDir
        })
        if (!changed.length) return t('Os caminhos salvos correspondem aos projetos no Orca.')
        repair = { targets, requestId: crypto.randomUUID() }
        $('targetRepair').innerHTML = `<ul class="lg-stack">${changed.map(target =>
          `<li><b>${esc(target.alias)}</b><small class="hint">${esc(
            before.get(target.key).root !== target.root
              ? before.get(target.key).root + ' → ' + target.root
              : t('Diretório Git atualizado em {path}', { path: target.root })
          )}</small></li>`).join('')}</ul>
          <button type="button" class="lg-secondary" data-control="apply-repair">${esc(t('Salvar caminhos revisados'))}</button>`
        return t('Confira os caminhos antes de salvar a nova revisão.')
      }
      if (control === 'apply-repair' && repair) {
        await activate(await request('saveTargetRepair', { domainId, revision: d.revision, ...repair }))
        return t('Caminhos atualizados na nova revisão.')
      }
      if (memory) {
        if (memory === 'remove' && target.dataset.confirm !== 'true') {
          target.dataset.confirm = 'true'
          target.textContent = t('Confirmar remoção')
          return t('Confirme para retirar a entrada do contexto futuro.')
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
          ? t('Banco do Legion íntegro.')
          : t('Falha na verificação. Preserve o banco e os backups.')
      } else if (control === 'export') {
        const snapshot = domainForExport(d)
        const result = await downloadFile('legion-dominio.json', JSON.stringify(snapshot, null, 2))
        return result?.status === 'saved'
          ? t('Configuração exportada. Guarde o arquivo em local privado.')
          : t('Exportação cancelada.')
      } else if (control === 'versions') {
        const versions = await request('history', { domainId })
        $('backupRows').innerHTML = versions
          .map(
            v => `<div class="lg-entry">
          <b>${esc(t('Revisão {revision}', { revision: v.revision }))}</b> · ${stamp(v.updatedAt)}
          <small>${esc(v.hash.slice(0, 12))}</small>
          ${v.revision === d.revision ? ' · ' + esc(t('atual')) : `<button class="link" data-backup="${v.revision}" data-hash="${v.hash}">${esc(t('Revisar'))}</button>`}</div>`
          )
          .join('')
        return t('A restauração cria uma nova revisão. Os arquivos do bot não são alterados.')
      } else if (backup) {
        const selected = Number(backup)
        if (target.dataset.confirm !== 'true') {
          const prior = await request('domain', { domainId, revision: selected })
          const changes = Object.keys(prior).filter(
            key =>
              !['revision', 'updatedAt'].includes(key) && JSON.stringify(prior[key]) !== JSON.stringify(d[key])
          )
          target.dataset.confirm = 'true'
          target.textContent = t('Restaurar revisão {revision}', { revision: selected })
          return t('Campos diferentes · {fields}', { fields: changes.join(', ') || t('nenhum') })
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
