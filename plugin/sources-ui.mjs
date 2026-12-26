// Fontes da equipe: catálogo, aprovação, vínculos e aprendizado revisado.
// Todo texto vindo de uma fonte aparece como texto. Nada é renderizado, buscado ou executado.
import { avatarMarkup, chevron } from './team-list.mjs'
import { esc, patchView } from './ui.mjs'
import { localeTag, t, tn } from './i18n.mjs'

const paths = {
  book: 'M5 4.5A2.5 2.5 0 0 1 7.5 2H20v16H7.5A2.5 2.5 0 0 0 5 20.5v-16ZM5 20.5A1.5 1.5 0 0 0 6.5 22H20v-4M9 7h7m-7 4h5',
  shield: 'M12 3l8 3v6q0 6-8 9-8-3-8-9V6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5.5 11h13v9h-13z',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Zm10 2.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z',
  pin: 'M9 3h6l-1 6 4 4H6l4-4-1-6Zm3 10v8',
  bulb: 'M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.8 10.6c.6.6.8 1.3.8 2.4h6c0-1.1.2-1.8.8-2.4A6 6 0 0 0 12 3Z',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  cross: 'M6 6l12 12M18 6 6 18',
  alert: 'M12 7v6m0 3v.3M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0Z',
}
const glyph = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[name] + '"/></svg>'
const reasonText = {
  credential: () => t('parece conter uma credencial'), format: () => t('texto ou identificador em formato não aceito'), size: () => t('passa de 64 KiB ou não pôde ser lido'),
  dynamic: () => t('tem trechos executados na leitura'), install: () => t('manda instalar algo automaticamente'), grant: () => t('pede para ignorar permissões'),
  license: () => t('licença pendente de revisão'), origin: () => t('procedência não confirmada'), link: () => t('contém link ou arquivo especial'),
  reference: () => t('cita um arquivo que não acompanha a skill'), kind: () => t('este tipo ainda não é entregue aos especialistas'), resources: () => t('depende de arquivos auxiliares'),
}
const reasons = list => list.map(code => Object.hasOwn(reasonText, code) ? reasonText[code]() : code).join(' · ')
const kinds = { skill: () => t('Skills'), agent: () => t('Agentes'), rule: () => t('Regras'), command: () => t('Comandos') }
const changeText = { new: () => t('nova'), changed: () => t('alterada'), removed: () => t('removida na origem') }
const statusText = { current: () => t('em dia'), update: () => t('há uma versão nova'), conflict: () => t('mudou na origem e na equipe: compare antes de trocar'), removed: () => t('removida na origem') }
const proposalText = { proposed: () => t('Aguardando revisão'), approved: () => t('Aprovada'), rejected: () => t('Rejeitada'), revoked: () => t('Revogada') }
const stateText = { reviewable: () => t('Pode ser aprovada'), preview: () => t('Só prévia'), blocked: () => t('Bloqueada') }
const filters = () => [['all', t('Todos')], ['reviewable', t('Podem ser aprovadas')], ['approved', t('Aprovadas')], ['changed', t('Novas ou alteradas')], ['preview', t('Só prévia')], ['blocked', t('Bloqueadas')]]
// Impedimentos do texto, que uma adaptação resolve. Os da origem não têm conserto aqui.
const fixable = new Set(['credential', 'dynamic', 'install', 'grant', 'reference', 'format', 'size'])

const hint = text => '<p class="so-hint">' + esc(text) + '</p>'
const field = (title, control) => '<label class="de-field"><span>' + esc(title) + '</span>' + control + '</label>'
const option = (value, label, selected) => '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(label) + '</option>'
const attributes = data => Object.entries(data).map(([key, value]) => ' data-' + key + '="' + esc(value) + '"').join('')
const button = (name, title, data = {}, { kind = '', disabled = false, mark = '' } = {}) => '<button type="button" class="so-button ' + kind + '" data-so="' + name + '"' + attributes(data) +
  (disabled ? ' disabled' : '') + '>' + (mark && glyph(mark)) + '<span>' + esc(title) + '</span></button>'
const toggle = (name, title, checked) => '<label class="so-switch"><input type="checkbox" role="switch" data-so-toggle="' + name + '"' + (checked ? ' checked' : '') + '><span>' + esc(title) + '</span></label>'
const tag = (text, tone = '') => '<span class="so-tag ' + tone + '">' + esc(text) + '</span>'
const pair = (left, a, right, b) => '<div class="de-compare"><div><b>' + esc(left) + '</b><pre>' + esc(a) + '</pre></div><div><b>' + esc(right) + '</b><pre>' + esc(b) + '</pre></div></div>'
const when = at => new Date(at).toLocaleString(localeTag(), { dateStyle: 'short', timeStyle: 'short' })
const number = value => new Intl.NumberFormat(localeTag()).format(value)
const short = value => String(value ?? '').slice(0, 7)

export function mountSources(host, { getDomain, request, problem, operationId, onCopy, onChange = () => {} }) {
  let view = null, listing = null, shown = null, notice = '', warning = false, disposed = false, running = '', searching = false
  let area = 'catalog', sourceId = '', flipping = null, jobs = null, editing = null, composing = false, browsing = 0, typing
  let query = { kind: 'skill', filter: 'all', query: '' }
  // Uma adaptação em andamento sobrevive a fechar o painel, trocar de item ou redesenhar a aba.
  const drafts = new Map()
  const scope = new AbortController()
  const domainId = getDomain().id
  const receipts = new Map()
  const live = () => !disposed && getDomain()?.id === domainId
  host.innerHTML = '<div class="so-root" data-so-main></div><dialog class="so-sheet" aria-labelledby="so-title"><div class="so-sheet-in"></div></dialog>'
  const main = host.querySelector('[data-so-main]')
  const sheet = host.querySelector('dialog')
  const sheetBody = sheet.firstElementChild

  // Uma resposta perdida é repetida com o mesmo identificador, então o efeito não duplica.
  async function send(name, input = {}) {
    const signature = JSON.stringify([name, input])
    if (!receipts.has(signature)) receipts.set(signature, operationId())
    const result = await request(name, { domainId, ...input, requestId: receipts.get(signature) }, scope.signal)
    receipts.delete(signature)
    onChange()
    return result
  }
  async function run(name, fn, message = '') {
    if (running) return false
    running = name
    notice = ''; warning = false
    draw()
    try {
      await fn()
      notice = message
      return true
    } catch (error) {
      if (scope.signal.aborted) return false
      notice = error.reasons ? reasons(error.reasons) : problem(error); warning = true
      return false
    } finally {
      running = ''
      if (live()) draw()
    }
  }
  const source = () => view.sources.find(row => row.id === sourceId)
  async function load() {
    view = await request('sources', { domainId }, scope.signal)
    sourceId ||= (view.sources.find(row => row.enabled) ?? view.sources[0]).id
    if (source().enabled && source().current && !listing) await browse()
  }
  // A busca não trava a tela: só a resposta do último pedido é usada.
  async function browse(patch = {}, more = false) {
    const token = ++browsing
    query = { ...query, ...patch }
    searching = true
    draw()
    try {
      const next = await request('sourceItems', { domainId, sourceId, ...query, offset: more ? listing.items.length : 0 }, scope.signal)
      if (token === browsing) listing = more ? { ...next, items: [...listing.items, ...next.items] } : next
    } finally {
      if (token === browsing) { searching = false; if (live()) draw() }
    }
  }
  const explore = (patch, more) => browse(patch, more).catch(error => { if (!scope.signal.aborted) { notice = problem(error); warning = true; draw() } })
  async function inspect(from, key) {
    try {
      return { sourceId: from, key, ...await request('sourceItem', { domainId, sourceId: from, key }, scope.signal) }
    } catch (error) {
      // O item saiu da origem ou o índice foi refeito: a aprovação continua administrável.
      if (!view.approvals.some(row => row.source === from && row.item === key && !row.revoked)) throw error
      return { sourceId: from, key, item: null }
    }
  }
  const revision = () => getDomain().revision
  const profileOf = id => getDomain().profiles.find(row => row.id === id) ?? { id, nome: id }
  const profileName = id => view.profiles.find(row => row.id === id)?.name ?? profileOf(id).nome ?? id
  const targetName = key => key === null ? t('Todos os projetos') : view.targets.find(row => row.key === key)?.alias ?? t('projeto fora da equipe')
  const sourceName = id => view.sources.find(row => row.id === id)?.name ?? id
  const active = () => view.approvals.filter(row => !row.revoked)
  const bindingsOf = id => view.selection?.bindings.filter(row => row.approvalId === id) ?? []
  const avatar = id => '<span class="so-avatar" title="' + esc(profileName(id)) + '" aria-hidden="true">' + avatarMarkup(profileOf(id)) + '</span>'
  const linked = () => [...new Set(view.selection?.bindings.map(row => row.profileId) ?? [])]
  // A chave fica onde a pessoa a deixou enquanto o pedido é gravado.
  const flip = (name, title, checked) => toggle(name, title, flipping?.name === name ? flipping.checked : checked)
  const status = () => '<p class="so-notice' + (warning ? ' warn' : '') + '" role="status"' + (notice ? ' data-key="' + esc(notice) + '"' : '') + '>' + esc(notice) + '</p>'

  // O caminho da skill, da fonte ao especialista. Cada trecho só se move quando algo de fato passa por ele.
  function journey() {
    const { enabled, current } = source()
    const reading = ['sync', 'import'].includes(running)
    const approved = active().filter(row => row.source === sourceId).length
    const team = linked()
    const ready = current?.skills?.reviewable ?? 0
    const count = (value, label) => '<b data-key="' + label + value + '">' + number(value) + '</b><small>' + esc(label) + '</small>'
    const title = !enabled ? t('Traga novas skills para a equipe') : reading ? t('Lendo a fonte…') : !current ? t('Pronta para a primeira consulta')
      : team.length ? tn(team.length, '{n} especialista usa skills da fonte', '{n} especialistas usam skills da fonte')
      : approved ? t('Falta escolher quem vai usar') : t('Escolha o que a equipe pode usar')
    const text = !enabled ? t('Uma fonte só é lida quando você pede. Nada dela chega a um especialista sem a sua aprovação.')
      : reading ? t('Os arquivos são lidos como texto. Nada é executado.')
      : !current ? t('A consulta lê o repositório oficial e guarda uma prévia neste computador.')
      : t('Versão {release} · revisão {revision} · consultada em {at}', { release: current.release ?? '?', revision: short(current.revision), at: when(current.at) })
    const wire = (name, on) => '<span class="so-wire' + (on ? ' on' : '') + '" data-key="' + name + '" aria-hidden="true"><i></i><i></i><i></i></span>'
    return '<section class="so-hero" data-so-source="' + esc(sourceId) + '" data-state="' + (!enabled ? 'off' : reading ? 'reading' : current ? 'ready' : 'idle') + '">' +
      '<div class="so-path"><div class="so-stop so-stop-source"><span class="so-tile">' + glyph('book') + '</span>' + (current ? count(ready, t('Disponíveis')) : '<small>' + esc(source().name) + '</small>') + '</div>' +
      wire('in', enabled && (reading || approved > 0)) +
      '<div class="so-stop so-stop-gate' + (approved ? ' on' : '') + '"><span class="so-tile">' + glyph('shield') + '<svg class="so-tick" aria-hidden="true" viewBox="0 0 24 24"><path pathLength="1" d="M8.5 12l2.5 2.5 4.5-5"/></svg></span>' + (current ? count(approved, t('Aprovadas')) : '<small>' + esc(t('Aprovação')) + '</small>') + '</div>' +
      wire('out', team.length > 0) +
      '<div class="so-stop so-stop-team' + (team.length ? ' on' : '') + '"><span class="so-crew">' + (team.length ? team.slice(0, 3).map(avatar).join('') + (team.length > 3 ? '<span class="so-avatar so-more">+' + (team.length - 3) + '</span>' : '') : '<span class="so-avatar"></span><span class="so-avatar"></span><span class="so-avatar"></span>') + '</span>' +
      (current ? count(view.selection?.bindings.length ?? 0, t('Vínculos')) : '<small>' + esc(t('Especialistas')) + '</small>') + '</div></div>' +
      '<div class="so-lead"><h2 data-key="' + esc(title) + '">' + esc(title) + '</h2><p>' + esc(text) + '</p></div>' +
      (current && !current.trusted ? '<p class="so-callout">' + glyph('alert') + '<span>' + esc(t('O clone é íntegro, mas esta revisão ainda não foi vista no endereço oficial. Consulte as atualizações para confirmar a procedência.')) + '</span></p>' : '') +
      (current?.stale ? '<p class="so-callout">' + glyph('alert') + '<span>' + esc(t('A leitura desta fonte mudou no Legion. Consulte de novo.')) + '</span></p>' : '') +
      '<div class="so-hero-actions">' + (!enabled ? button('enable', t('Usar {name}', { name: source().name }), {}, { kind: 'go large', disabled: Boolean(running) }) :
        (source().capabilities.remote ? button('sync', t('Consultar atualizações'), {}, { kind: current ? '' : 'go large', disabled: Boolean(running), mark: 'refresh' }) : '') +
        '<details class="so-import"><summary>' + glyph('folder') + '<span>' + esc(t('Importar de um clone local')) + '</span></summary><div class="so-import-in">' +
        field(t('Pasta do clone'), '<input name="so-path" placeholder="/caminho/' + esc(source().name) + '">') + hint(t('O Legion lê o commit atual do clone, sem rede e sem executar nada dele.')) + button('import', t('Importar'), {}, { disabled: Boolean(running) }) + '</div></details>') + '</div>' + (shown ? '' : status()) + '</section>'
  }

  const row = (item, index) => {
    const approved = Boolean(item.approved)
    const state = approved ? 'approved' : item.state
    // A procedência é da revisão inteira e já aparece no topo. Aqui ela só conta quando é o único motivo.
    const why = item.reasons.length > 1 || approved ? item.reasons.filter(code => code !== 'origin') : item.reasons
    return '<li style="--i:' + index % 24 + '" data-key="' + esc(item.key) + '"><button type="button" class="so-row" data-so="open" data-source="' + esc(sourceId) + '" data-key="' + esc(item.key) + '" data-state="' + state + '">' +
      '<span class="so-tile">' + glyph(approved ? 'check' : { reviewable: 'book', preview: 'eye', blocked: 'lock' }[item.state]) + '</span>' +
      '<span class="so-text"><strong>' + esc(item.id) + chevron + '</strong><small>' + esc(item.description) + '</small><span class="so-tags">' +
      tag(approved ? t('Aprovada') : stateText[item.state](), state) + (['new', 'changed'].includes(item.change) ? tag(changeText[item.change](), 'fresh') : '') +
      (why.length ? '<em>' + esc(reasons(why)) + '</em>' : '') + '</span></span></button></li>'
  }
  function catalogView() {
    if (!source().enabled || !source().current) return ''
    const { new: added = 0, changed = 0, removed = 0 } = listing?.changes ?? {}
    return '<div class="so-find"><label class="so-search">' + glyph('search') + '<input type="search" name="so-query" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search" placeholder="' + esc(t('Buscar por nome ou descrição')) + '" aria-label="' + esc(t('Buscar por nome ou descrição')) + '"></label>' +
      '<select name="so-kind" aria-label="' + esc(t('Tipo')) + '">' + Object.entries(kinds).map(([id, label]) => option(id, label(), query.kind)).join('') + '</select></div>' +
      '<div class="so-pills" role="group" aria-label="' + esc(t('Mostrar')) + '">' + filters().map(([id, label]) => '<button type="button" data-so="filter" data-filter="' + id + '" aria-pressed="' + (query.filter === id) + '">' + esc(label) + '</button>').join('') + '</div>' +
      (!listing ? '<div class="so-ghosts" aria-hidden="true"><i></i><i></i><i></i></div>' :
        '<p class="so-count">' + esc(tn(listing.total, '{n} item', '{n} itens')) + (added + changed + removed ? ' <span>' + esc(t('Desde a consulta anterior · novas: {added} · alteradas: {changed} · removidas: {removed}', { added, changed, removed })) + '</span>' : '') + '</p>' +
        (listing.items.length ? '<ul class="so-rows' + (searching ? ' busy' : '') + '">' + listing.items.map(row).join('') + '</ul>' : '<p class="so-empty">' + esc(t('Nenhum item com este filtro.')) + '</p>') +
        (listing.items.length < listing.total ? button('more', t('Mostrar mais'), {}, { kind: 'wide', disabled: searching }) : ''))
  }

  function teamView() {
    if (!view.selection) return '<section class="so-adopt"><span class="so-tile">' + glyph('pin') + '</span><h3>' + esc(t('Conteúdo fixado por entrega')) + '</h3>' +
      '<p>' + esc(t('Cada entrega nova desta equipe passa a guardar a versão exata das skills. Uma retomada usa os mesmos textos, mesmo sem rede ou depois de uma atualização.')) + '</p>' +
      (view.ready ? '' : '<p class="so-callout">' + glyph('alert') + '<span>' + esc(t('A primeira ativação muda o banco deste computador para todas as equipes. Versões anteriores do Legion deixam de abri-lo. O Legion salva e confere um backup antes. Feche as conversas dos orquestradores e conclua as entregas em execução.')) + '</span></p>' +
        '<label class="so-confirm"><input type="checkbox" name="so-adopt"><span>' + esc(t('Entendi e quero ativar')) + '</span></label>') +
      button('adopt', t('Ativar nesta equipe'), {}, { kind: 'go large', disabled: Boolean(running) }) + '</section>'
    const rows = active()
    return (rows.length ? '<ul class="so-rows so-shelf">' + rows.map((item, index) => {
      const bindings = bindingsOf(item.id)
      return '<li style="--i:' + index + '" data-key="' + esc(item.id) + '"><button type="button" class="so-row" data-so="open" data-source="' + esc(item.source) + '" data-key="' + esc(item.item) + '" data-state="' + (bindings.length ? 'approved' : 'idle') + '"><span class="so-tile">' + glyph(bindings.length ? 'check' : 'book') + '</span>' +
        '<span class="so-text"><strong>' + esc(item.name) + chevron + '</strong><small>' + esc(bindings.length ? [...new Set(bindings.map(row => profileName(row.profileId) + ' · ' + targetName(row.targetKey)))].join(', ') : t('Sem vínculo: nenhum especialista recebe este conteúdo.')) + '</small><span class="so-tags">' +
        tag(sourceName(item.source) + ' ' + short(item.revision)) + tag(statusText[item.status](), { current: 'approved', update: 'fresh' }[item.status] ?? 'blocked') + (item.edited ? tag(t('adaptada pela equipe')) : '') + '</span></span>' +
        (bindings.length ? '<span class="so-crew">' + [...new Set(bindings.map(row => row.profileId))].slice(0, 3).map(avatar).join('') + '</span>' : '') + '</button></li>'
    }).join('') + '</ul>' : '<div class="so-empty"><span class="so-tile">' + glyph('shield') + '</span><b>' + esc(t('Nada aprovado ainda')) + '</b><span>' + esc(t('Abra uma skill do catálogo, leia o conteúdo e aprove a versão.')) + '</span></div>') +
      (view.history.length > 1 ? '<details class="so-fold"><summary>' + esc(t('Seleções anteriores')) + '</summary><ol class="so-history">' + view.history.map(item => '<li' + (item.version === view.selection.version ? ' class="on"' : '') + '><span>' + esc(t('Seleção {n} · {at}', { n: item.version, at: when(item.at) })) + '<small>' + esc(tn(item.bindings, '{n} vínculo', '{n} vínculos')) + '</small></span>' +
        (item.version < view.selection.version ? button('revert', t('Voltar a esta'), { version: item.version }, { disabled: Boolean(running) }) : '') + '</li>').join('') + '</ol></details>' : '')
  }

  function learningView() {
    if (!view.selection) return '<div class="so-empty"><span class="so-tile">' + glyph('bulb') + '</span><b>' + esc(t('Aprendizado revisado')) + '</b><span>' + esc(t('Ative primeiro o conteúdo fixado por entrega em Fontes, na configuração da equipe.')) + '</span>' + button('area', t('Na equipe'), { area: 'team' }) + '</div>'
    const act = (item, name, operation, kind = '') => button('learn', name, { id: item.id, version: item.revision, operation }, { kind, disabled: Boolean(running) })
    return '<div class="so-setting">' + flip('learning', t('Usar aprendizados aprovados nesta equipe'), view.learning) + hint(t('Registre uma correção que valeu a pena. Ela só chega ao perfil e ao projeto escolhidos depois da sua aprovação. Conversas não são lidas e nada sai deste computador.')) + '</div>' +
      (!view.learning ? '' : !composing ? button('compose', t('Propor um aprendizado'), {}, { kind: 'dashed', mark: 'bulb' }) : '<section class="so-compose" data-key="compose">' +
        (!jobs?.length ? hint(t('Nenhuma entrega para usar como evidência.')) : field(t('O que fazer da próxima vez'), '<textarea name="so-summary" rows="3" maxlength="1000"></textarea>') + '<div class="de-grid">' +
          field(t('Perfil'), '<select name="so-learn-profile">' + view.profiles.map(item => option(item.id, item.name)).join('') + '</select>') + field(t('Projeto'), '<select name="so-learn-target">' + view.targets.map(item => option(item.key, item.alias)).join('') + '</select>') +
          field(t('Entrega'), '<select name="so-job">' + jobs.map(item => option(item.id, item.title)).join('') + '</select>') + field(t('Módulo (opcional)'), '<input name="so-module" placeholder="apps/web">') + '</div>' +
          hint(t('Com um módulo, a proposta fica só para consulta: as etapas ainda não informam em qual módulo trabalham.'))) +
        '<div class="so-actions">' + button('compose-cancel', t('Cancelar')) + (jobs?.length ? button('propose', t('Enviar para revisão'), {}, { kind: 'go', disabled: Boolean(running) }) : '') + '</div></section>') +
      '<ul class="so-notes">' + view.proposals.map((item, index) => '<li style="--i:' + index + '" data-key="' + esc(item.id) + '" data-state="' + item.state + '">' + (editing?.id === item.id ?
        '<div data-key="edit">' + field(t('O que fazer da próxima vez'), '<textarea name="so-edit" rows="3" maxlength="1000">' + esc(editing.summary) + '</textarea>') + hint(t('A edição volta para revisão antes de ser usada.')) + '<div class="so-actions">' + button('edit-cancel', t('Cancelar')) + button('edit-save', t('Salvar'), {}, { kind: 'go', disabled: Boolean(running) }) + '</div></div>' :
        '<div data-key="read"><blockquote>' + esc(item.summary) + '</blockquote><div class="so-tags">' + avatar(item.profileId) + tag(proposalText[item.state](), { approved: 'approved', proposed: 'fresh' }[item.state] ?? '') + '<em>' + esc([profileName(item.profileId), targetName(item.targetKey), item.module].filter(Boolean).join(' · ')) + '</em></div><div class="so-actions" data-so-learn>' +
        (item.state === 'proposed' ? act(item, t('Aprovar'), 'approve', 'tinted') + act(item, t('Rejeitar'), 'reject') : '') + (item.state === 'approved' ? act(item, t('Revogar'), 'revoke') : '') +
        (['proposed', 'approved'].includes(item.state) ? button('edit', t('Editar'), { id: item.id }) : '') + act(item, t('Excluir'), 'remove', 'quiet') + '</div></div>') + '</li>').join('') + '</ul>'
  }

  // Quem usa a versão aprovada: os especialistas são escolhidos pelo rosto, no mesmo lugar da leitura.
  function usage(approval) {
    const bindings = bindingsOf(approval.id)
    return '<section class="so-usage" data-key="usage-' + esc(approval.id) + '"><h3>' + esc(t('Quem vai usar')) + '</h3>' +
      (bindings.length ? '<ul class="so-links">' + bindings.map(item => '<li data-key="' + esc(item.profileId + item.targetKey) + '">' + avatar(item.profileId) + '<span><b>' + esc(profileName(item.profileId)) + '</b><small>' + esc(targetName(item.targetKey)) + '</small></span>' +
        button('unbind', t('Desvincular'), { approval: approval.id, profile: item.profileId, target: item.targetKey ?? '' }, { kind: 'quiet', disabled: Boolean(running) }) + '</li>').join('') + '</ul>' : '') +
      '<fieldset class="so-people"><legend>' + esc(t('Perfil')) + '</legend>' + view.profiles.map(item => '<label><input type="radio" name="so-profile" value="' + esc(item.id) + '">' + avatar(item.id) + '<span>' + esc(item.name) + '</span></label>').join('') + '</fieldset>' +
      '<div class="so-bind"><select name="so-target" aria-label="' + esc(t('Projeto')) + '">' + option('', t('Todos os projetos')) + view.targets.map(item => option(item.key, item.alias)).join('') + '</select>' + button('bind', t('Vincular'), { approval: approval.id }, { kind: 'go', disabled: Boolean(running) }) + '</div>' +
      hint(t('O vínculo vale para entregas novas. Em um monorepo, ele alcança todos os módulos do projeto.')) +
      '<details class="so-fold"><summary>' + esc(t('Revogar')) + '</summary><p>' + esc(t('Revogar também impede etapas de entregas que já fixaram esta versão.')) + '</p>' + field(t('Motivo da revogação'), '<input name="so-reason" maxlength="300">') +
      button('revoke', t('Revogar'), { approval: approval.id }, { kind: 'danger', disabled: Boolean(running) }) + '</details></section>'
  }
  function sheetView() {
    // O painel abre no toque; o conteúdo chega em seguida.
    if (shown.loading) return '<div data-key="loading" class="so-sheet-page"><header><span class="so-tile">' + glyph('book') + '</span><div><h2 id="so-title" tabindex="-1" autofocus>' + esc(shown.key.slice(shown.key.indexOf('/') + 1)) + '</h2></div>' +
      '<button type="button" class="so-close" data-so="close-item" aria-label="' + esc(t('Fechar')) + '">' + glyph('cross') + '</button></header><div class="so-scroll"><div class="so-ghosts" aria-hidden="true"><i></i><i></i><i></i></div></div></div>'
    const { item, text, previous, approved } = shown
    const approval = active().find(entry => entry.source === shown.sourceId && entry.item === shown.key)
    const draft = drafts.get(shown.key)
    const usable = item && item.kind === 'skill' && !item.resourceCount && item.reasons.every(code => fixable.has(code)) && Boolean(item.hash)
    // A versão em uso igual à da consulta não precisa de outra aprovação.
    const settled = approval && approved?.status === 'current' && draft === undefined
    const state = settled || !item ? 'approved' : item.state
    const facts = item ? [[t('Origem'), sourceName(shown.sourceId) + ' · ' + short(shown.revision)], [t('Arquivo'), item.path], [t('Licença'), (item.license.id ?? t('não informada')) + (item.license.basis === 'repository' ? ' · ' + t('licença geral do repositório') : '')],
      [t('Tamanho'), number(item.bytes ?? 0) + ' bytes'], ...(item.resourceCount ? [[t('Arquivos auxiliares'), item.resources.map(entry => entry.path).join(', ')]] : []), ...(item.dropped.length ? [[t('Ignorado da origem'), item.dropped.join(', ')]] : [])] : []
    const content = !item ? '' : text === null ? '<p class="so-empty">' + esc(t('O conteúdo não é exibido porque parece conter uma credencial ou não pôde ser lido.')) + '</p>' :
      approved && approved.text !== text ? pair(t('Versão aprovada'), approved.text, t('Versão desta consulta'), text) : previous ? pair(t('Consulta anterior'), previous, t('Versão desta consulta'), text) : '<pre class="so-code" tabindex="0">' + esc(text) + '</pre>'
    return '<div data-key="' + esc(shown.sourceId + '/' + shown.key + '/' + (shown.generation ?? '')) + '" class="so-sheet-page" data-so-item><header><span class="so-tile" data-state="' + state + '">' + glyph(state === 'approved' ? 'check' : { reviewable: 'book', preview: 'eye', blocked: 'lock' }[state]) + '</span><div><h2 id="so-title" tabindex="-1" autofocus>' + esc(item?.id ?? approval?.name ?? shown.key) + '</h2><p>' + esc(item?.description ?? approval?.description ?? '') + '</p></div>' +
      '<button type="button" class="so-close" data-so="close-item" aria-label="' + esc(t('Fechar')) + '">' + glyph('cross') + '</button></header><div class="so-scroll">' +
      status() + (item?.reasons.length ? '<p class="so-callout">' + glyph('alert') + '<span>' + esc(reasons(item.reasons)) + '</span></p>' : '') +
      (approval ? (approval.status !== 'current' ? '<p class="so-callout">' + glyph('alert') + '<span>' + esc(t('Situação da versão aprovada: {status}.', { status: statusText[approval.status]() })) + '</span></p>' : '') + usage(approval) : '') +
      (facts.length ? '<dl class="so-facts">' + facts.map(([name, value]) => '<div><dt>' + esc(name) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>' : '') + content +
      (draft !== undefined ? '<div data-key="draft">' + field(t('Texto que será usado'), '<textarea name="so-draft" rows="12">' + esc(draft) + '</textarea>') + '</div>' : '') +
      '<div class="so-actions">' + (usable && draft === undefined && (item.state === 'reviewable' || !view.selection) ? button('adapt', t('Adaptar o texto')) : '') + (draft !== undefined ? button('drop', t('Descartar adaptação'), {}, { kind: 'quiet' }) : '') + (item && text !== null && item.state === 'reviewable' ? button('copy', t('Copiar para as skills da equipe'), {}, { disabled: Boolean(running) }) : '') + '</div></div>' +
      (!usable || settled ? '' : !view.selection ? '<div class="so-foot"><p>' + esc(t('Para aprovar, ative antes o conteúdo fixado por entrega.')) + '</p>' + button('area', t('Continuar'), { area: 'team' }, { kind: 'go large' }) + '</div>' :
        // Com impedimento no texto, o próximo passo é reescrever. Aprovar só aparece quando pode dar certo.
        item.state !== 'reviewable' && draft === undefined ? '<div class="so-foot"><p>' + esc(t('Reescreva o trecho com impedimento para poder aprovar.')) + '</p>' + button('adapt', t('Adaptar o texto'), {}, { kind: 'go large' }) + '</div>' : '<div class="so-foot"><label class="so-confirm"><input type="checkbox" name="so-confirm"><span>' + esc(t('Li o conteúdo e a licença e quero permitir o uso desta versão na equipe')) + '</span></label>' + button('approve', t('Aprovar esta versão'), {}, { kind: 'go large', disabled: Boolean(running), mark: 'shield' }) + '</div>') + '</div>'
  }

  function draw() {
    if (!live()) return
    if (!view) {
      patchView(main, warning ? status() + button('retry', t('Tentar novamente')) : '<div class="so-ghosts" aria-hidden="true"><i></i><i></i><i></i></div>')
      return
    }
    const areas = [['catalog', t('Catálogo'), null], ['team', t('Na equipe'), active().length], ['learning', t('Aprendizado'), view.proposals.filter(row => row.state === 'proposed').length]]
    patchView(main, journey() + '<div class="so-areas" role="group" aria-label="' + esc(t('Fontes')) + '">' + areas.map(([id, label, count]) => '<button type="button" data-so="area" data-area="' + id + '" aria-pressed="' + (area === id) + '">' + esc(label) + (count ? '<i data-key="' + id + count + '">' + count + '</i>' : '') + '</button>').join('') + '</div>' +
      '<div class="so-area" data-key="area-' + area + '">' + (area === 'catalog' ? catalogView() + '<div class="so-setting">' + (source().enabled ? flip('source:' + sourceId, t('Usar esta fonte na equipe'), true) : '') + flip('evidence', t('Sugerir skills por evidência do projeto'), view.evidence) +
        hint(t('Em Perfis e acessos, cada sugestão passa a mostrar o arquivo que a justifica. Desligado, as sugestões seguem como antes. Nada é marcado sozinho.')) + '</div>' : area === 'team' ? teamView() : learningView()) + '</div>')
    main.toggleAttribute('aria-busy', Boolean(running))
    // A chave volta ao valor guardado quando a mudança é recusada.
    for (const input of main.querySelectorAll('[data-so-toggle]')) input.checked = input.hasAttribute('checked')
    if (shown) {
      patchView(sheetBody, sheetView())
      if (!sheet.open) sheet.showModal()
      else if (!sheet.contains(document.activeElement)) sheet.querySelector('#so-title').focus({ preventScroll: true })
    } else if (sheet.open) sheet.close()
  }

  const value = (name, root = host) => (root.querySelector(`[name="${name}"]:checked`) ?? root.querySelector(`[name="${name}"]:not([type=radio])`))?.value ?? ''
  const confirmed = name => host.querySelector(`[name="${name}"]`)?.checked === true
  function refuse(text, name) {
    notice = text; warning = true
    draw()
    const node = host.querySelector(`[name="${name}"]`)?.closest('label, fieldset')
    node?.animate?.([{ transform: 'none' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240 })
  }
  const close = () => { sheet.close(); shown = null; notice = ''; warning = false; draw() }
  const read = (name, input, message) => run(name, async () => {
    await request('sourceSync', { domainId, sourceId, ...input }, scope.signal)
    listing = null
    area = 'catalog'
    const box = main.querySelector('.so-import')
    if (box) box.open = false
    await load()
  }, message)
  const save = (name, input, message) => run(name, async () => { view = await send(name, input) }, message)
  const actions = {
    retry: () => run('load', load),
    enable: () => save('sourcePreference', { sourceId, enabled: true }),
    sync: () => read('sync', { mode: 'remote' }, t('Consulta concluída. Nada mudou para os especialistas.')),
    import: () => read('import', { mode: 'local', path: value('so-path').trim() }, t('Clone lido. Nada mudou para os especialistas.')),
    area: ({ area: next }) => { area = next; shown = null; notice = ''; warning = false; draw() },
    filter: ({ filter }) => explore({ filter }),
    more: () => explore({}, true),
    open: async ({ source: from, key }) => {
      if (running) return
      const opening = shown = { sourceId: from, key, loading: true }
      notice = ''; warning = false
      draw()
      try {
        const next = await inspect(from, key)
        // Quem fechou ou trocou de item antes da resposta não vê o painel voltar.
        if (shown === opening) shown = next
      } catch (error) {
        if (scope.signal.aborted || shown !== opening) return
        shown = null; notice = problem(error); warning = true
      }
      draw()
    },
    'close-item': close,
    // Sem texto exibível, o campo abre vazio para a versão reescrita pela equipe.
    adapt: () => { drafts.set(shown.key, shown.text ?? ''); draw(); host.querySelector('[name=so-draft]')?.focus() },
    drop: () => { drafts.delete(shown.key); draw() },
    copy: () => run('copy', () => onCopy(shown.item.id, shown.text), t('Cópia criada nas skills da equipe. Ela não recebe mais atualizações desta fonte.')),
    approve: () => {
      if (!confirmed('so-confirm')) return refuse(t('Confirme a leitura do conteúdo e da licença.'), 'so-confirm')
      const { sourceId: from, generation, item, key } = shown
      const content = drafts.get(key)
      return run('approve', async () => {
        if (content !== undefined) {
          const found = await request('sourceCheck', { domainId, sourceId: from, key, content }, scope.signal)
          if (found.reasons.length) throw Object.assign(new Error('sourceBlocked'), { reasons: found.reasons })
        }
        view = await send('sourceApprove', { sourceId: from, key, generation, hash: item.hash, content, confirmed: true })
        drafts.delete(key)
        const next = await inspect(from, key)
        if (shown?.key === key) shown = next
        await browse()
      }, t('Versão aprovada. Escolha quem vai usar em entregas novas.'))
    },
    adopt: () => {
      if (!view.ready && !confirmed('so-adopt')) return refuse(t('Confirme que entendeu o efeito da ativação.'), 'so-adopt')
      return save('sourceAdopt', { revision: revision(), confirmed: true }, t('Conteúdo fixado ativo para entregas novas. O backup fica em ~/.orca/legion/backups.'))
    },
    bind: ({ approval }) => {
      const profileId = value('so-profile', sheet)
      if (!profileId) return refuse(t('Escolha um especialista.'), 'so-profile')
      return save('sourceBind', { revision: revision(), version: view.selection.version, approvalId: approval, profileId, targetKey: value('so-target', sheet) || null, enabled: true }, t('Vínculo salvo para entregas novas.'))
    },
    unbind: ({ approval, profile, target }) => save('sourceBind', { revision: revision(), version: view.selection.version, approvalId: approval, profileId: profile, targetKey: target || null, enabled: false }, t('Vínculo retirado. Entregas em andamento mantêm a versão fixada.')),
    revoke: async ({ approval }) => {
      const reason = value('so-reason', sheet).trim()
      if (!reason) return refuse(t('Informe o motivo da revogação.'), 'so-reason')
      if (await save('sourceRevoke', { approvalId: approval, reason, confirmed: true }, t('Versão revogada.'))) { shown = null; draw(); if (listing) void explore() }
    },
    revert: ({ version }) => save('sourceRevert', { revision: revision(), version: view.selection.version, selected: Number(version), confirmed: true }, t('Seleção restaurada. Versões revogadas não voltam.')),
    compose: () => run('jobs', async () => {
      const [open, closed] = await Promise.all([request('deliveries', { domainId }, scope.signal), request('deliveries', { domainId, closed: true }, scope.signal)])
      jobs = [...open.items, ...closed.items].slice(0, 60).map(({ id, title }) => ({ id, title }))
      composing = true
    }),
    'compose-cancel': () => { composing = false; draw() },
    propose: async () => {
      if (await save('learningPropose', { revision: revision(), jobId: value('so-job'), profileId: value('so-learn-profile'), targetKey: value('so-learn-target'), module: value('so-module').trim(), summary: value('so-summary') }, t('Proposta registrada. Ela não é usada antes da sua aprovação.'))) { composing = false; draw() }
    },
    edit: ({ id }) => { const { summary, revision: version } = view.proposals.find(item => item.id === id); editing = { id, version, summary }; draw() },
    'edit-cancel': () => { editing = null; draw() },
    'edit-save': async () => { if (await save('learningReview', { ...editing, operation: 'edit' })) { editing = null; draw() } },
    learn: ({ id, version, operation }) => save('learningReview', { id, version: Number(version), operation }),
  }
  const click = event => {
    if (event.target === sheet) { close(); return }
    const node = event.target.closest('[data-so]')
    if (node && !node.disabled && host.contains(node)) void actions[node.dataset.so]?.(node.dataset, node)
  }
  const input = event => {
    const { name, value: next } = event.target
    if (name === 'so-draft') drafts.set(shown.key, next)
    if (name === 'so-edit') editing.summary = next
    if (name === 'so-query') { clearTimeout(typing); typing = setTimeout(() => explore({ query: next }), 180) }
  }
  const change = event => {
    const { name, value: next, checked } = event.target
    const toggled = event.target.dataset.soToggle
    if (toggled) {
      const [kind, id] = toggled.split(':')
      if (running) { draw(); return }
      flipping = { name: toggled, checked }
      void save('sourcePreference', kind === 'source' ? { sourceId: id, enabled: checked } : { [kind]: checked }).then(() => { flipping = null; if (live()) draw() })
    } else if (name === 'so-kind') void explore({ kind: next })
    // O pedido foi atendido: o aviso sai junto.
    else if (warning && ['so-profile', 'so-confirm', 'so-adopt'].includes(name)) { notice = ''; warning = false; draw() }
  }
  const cancel = event => { if (event.target === sheet) { event.preventDefault(); close() } }
  // Só o texto do painel rola. No cabeçalho, no rodapé ou no fim do texto, o gesto moveria a página atrás.
  const hold = event => {
    if (!sheet.open || !sheet.contains(event.target)) return
    const area = event.target.closest('.so-scroll, textarea')
    if (event.touches?.length > 1 || (area && area.scrollHeight > area.clientHeight)) return
    if (event.cancelable) event.preventDefault()
  }
  for (const name of ['touchmove', 'wheel']) sheet.addEventListener(name, hold, { passive: false })
  const listeners = { click, change, input, cancel }
  for (const [name, listener] of Object.entries(listeners)) host.addEventListener(name, listener, name === 'cancel')
  draw()
  void run('load', load)
  return {
    // Voltar à aba confere o estado sem apagar o que está sendo lido ou digitado.
    refresh() { if (!running && view) void load().then(draw, () => {}) },
    destroy() {
      disposed = true
      clearTimeout(typing)
      scope.abort()
      for (const [name, listener] of Object.entries(listeners)) host.removeEventListener(name, listener, name === 'cancel')
      host.replaceChildren()
    },
  }
}
