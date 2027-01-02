import { localeTag, t } from './i18n.mjs'

const icons = {
  refresh: 'M20 7.5A8.5 8.5 0 1 0 20 16M20 3v5h-5',
  synced: 'M6 18a4.7 4.7 0 0 1 .5-9.37 6.3 6.3 0 0 1 12 .9A4.33 4.33 0 0 1 18 18M8.5 14.7l2.6 2.6 4.8-5.1',
  offline: 'M3 3 21 21M6.8 7.2A6 6 0 0 0 6 9a5 5 0 0 0 0 10h10M10 4.5A7 7 0 0 1 19.3 10a4.6 4.6 0 0 1 2 6.4',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.5v15l12-7.5-12-7.5Z',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 10h18',
  sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  panel: 'M3 4h18v16H3zM14 4v16',
  cross: 'M6 6l12 12M18 6 6 18',
  next: 'M9 5l7 7-7 7',
  message: 'M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.3A8 8 0 1 1 21 12Z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  chat: 'M14 3h7v7m0-7L10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  user: 'M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  check: 'M5 12l5 5 9-10',
  branch: 'M6 4v12m0 0a3 3 0 1 0 0 6 3 3 0 1 0 0-6ZM6 15c0-6 12 0 12-8m-3-3a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z',
  alert: 'M12 7v6m0 3v.3M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0Z',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10m-5-17 9 5',
  back: 'M20 12H4m6-6-6 6 6 6',
  plus: 'M12 5v14M5 12h14',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
}
export const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`
export const $ = id => document.getElementById(id)
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char])
export const initials = name => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
export const time = at => new Date(at).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit' })
export const stamp = at => new Date(at).toLocaleDateString(localeTag(), { day: '2-digit', month: '2-digit' }) + ' · ' + time(at)
export function duration(ms) {
  const mins = Math.max(0, Math.floor(ms / 60000))
  if (mins < 1) return t('<1 min')
  if (mins < 60) return t('{m} min', { m: mins })
  if (mins < 1440) return t('{h} h {m} min', { h: Math.floor(mins / 60), m: mins % 60 })
  return t('{d} d {h} h', { d: Math.floor(mins / 1440), h: Math.floor(mins % 1440 / 60) })
}
const messages = {
  branch: 'Confira a base e a branch de cada projeto.',
  projectSetup: 'O setup do projeto não terminou bem na worktree nova. Veja o motivo no repositório, corrija e confirme de novo, ou configure a equipe para pular o setup.',
  setupChanged: 'O setup do projeto deixou arquivos na worktree. Limpe a worktree ou ajuste o script e confirme de novo.',
  provider: 'Não reconheci o endereço do remoto deste projeto. Confira o “origin” no Git.',
  'publication-commit-hooks': 'Há hooks Git ativos. A publicação automática não pode ignorá-los.',
  'publication-separate': 'Esta equipe pede commit, push e PR um de cada vez. Use o passo a passo.',
  'publication-uncertain': 'Operação sem confirmação. Confira o remoto antes de retomar.',
  'publication-pr-failed': 'O GitHub CLI não criou o PR. Confira `gh auth status` e a conexão, depois autorize novamente.',
  'publication-remote': 'O projeto não tem o remoto “origin”, que a revisão final usa para preparar o PR. Adicione o remoto no Git e tente de novo. O trabalho da entrega está salvo na branch.',
  'pull-ahead': 'A branch do PR mudou no remoto. Traga essas mudanças para a worktree da entrega com git pull e tente de novo.',
  'pull-closed': 'O PR foi integrado ou fechado durante a correção. Publique de novo para abrir outro PR com o que falta.',
  'review-link': 'Use o endereço completo do PR, no mesmo site do repositório.',
  'publication-conflict': 'Há um PR diferente para essa branch. Confira o destino e o conteúdo.',
  reviews: 'Reabra a aprovação para conferir os comentários atuais. Para aprovar com pendências, marque a opção de continuar sem resolvê-las.',
  questions: 'Responda às dúvidas da especificação antes de aprovar.',
  permission: 'O perfil não concede o acesso exigido. Confira a política e a revisão.',
  integrity: 'Falha na verificação de integridade. Preserve os dados e confira os backups.',
  unknown: 'O Orca ainda não confirmou a operação. Confira a conversa antes de repetir.',
  binding: 'Confira o vínculo com um único bot local e o chat individual do responsável.',
  profile: 'Perfil inválido ou desativado. Revise os dados e as ferramentas.',
  skill: 'Skill ausente ou inválida. Confira o conteúdo e o identificador.',
  route: 'Rota incompatível com o risco ou os perfis disponíveis. Confira a simulação.',
  secret: 'Remova credenciais e dados de autenticação antes de salvar.',
  migrationBusy: 'Há execuções ou reservas pendentes. Reconcilie as tentativas antes de salvar a primeira seleção.',
  target: 'Confira a identidade, os nomes e as raízes dos projetos selecionados.',
  partial: 'Inventário incompleto. Atualize os projetos antes de confirmar.',
  budget: 'Limite de consumo observado atingido. Confira a execução.',
  budgetStep: 'Limite de consumo da etapa atingido. Aumente o limite da etapa ou siga por outro caminho.',
  budgetProfile: 'Limite de consumo do perfil nesta entrega atingido. Aumente o limite do perfil ou passe a etapa a outro.',
  budgetPeriod: 'Limite de consumo da equipe no período atingido. Aguarde o período ou aumente o limite.',
  limit: 'Limite de tentativas atingido. Revise o bloqueio com o Legion.',
  revoked: 'As permissões mudaram. Confira a revisão e planeje uma nova execução.',
  storage: 'Não foi possível acessar o armazenamento privado do Legion.',
  bootstrap: 'Não foi possível preparar a instalação. Confira o vínculo e os arquivos locais.',
  conflict: 'A versão mudou em outra sessão. Recarregue antes de aplicar.',
  capacity: 'O conteúdo ultrapassa a capacidade disponível. Reduza os dados da operação.',
  context: 'Não foi possível confirmar o bot e o item. Atualize a lista e confira a seleção.',
  history: 'Histórico incompleto ou desatualizado. Confira a conversa antes de usar estes dados.',
  changed: 'O item mudou durante a leitura. Atualize para ver a última versão.',
  timeout: 'A consulta demorou demais. Confira se o Orca está disponível.',
  cli: 'CLI do Orca indisponível. Confira a instalação local.',
  python: 'Instale o Python 3.9 ou superior para usar este recurso.',
  expired: 'O pacote expirou. Prepare um novo instalador.',
  setup: 'Não foi possível preparar os perfis. Confira os campos e o Python 3.9 ou superior.',
  busySessions: 'A capacidade de sessões ou um recurso da entrega está em uso. Tente novamente quando houver uma vaga.',
  busy: 'Já existe um pacote em preparação. Aguarde a conclusão.',
  sourceSetup: 'Ative primeiro o conteúdo fixado por entrega em Fontes, na configuração da equipe.',
  sourceBlocked: 'Este item tem um impedimento e não pode ser aprovado. Confira o motivo na prévia.',
  sourceNetwork: 'Não foi possível consultar a fonte. A última consulta válida foi mantida. Tente mais tarde ou importe um clone local.',
  sourceFormat: 'O Legion não reconhece o formato desta revisão da fonte. A última consulta válida foi mantida.',
  sourcePath: 'Informe o caminho absoluto de um clone Git disponível neste computador.',
  sourceWait: 'A última consulta falhou há pouco. Aguarde um minuto antes de tentar de novo.',
  codeIndex: 'O CodeGraph não concluiu a operação. Veja o motivo na aba Graph e tente de novo.',
  confirmation: 'A confirmação não confere. Confira de novo antes de continuar.',
}
export const errorMessage = error => Object.hasOwn(messages, error?.message) ? t(messages[error.message]) :
  t('Falha na comunicação com o Orca. Confira o acesso do plugin e tente atualizar.')
let refreshTimer
// Aviso com o botão de fechar no canto superior direito. Sem mensagem, o aviso some.
export function showNotice(el, message = '') {
  el.hidden = !message
  if (!message) return el.replaceChildren()
  const text = document.createElement('span')
  text.textContent = message
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'lg-close'
  close.innerHTML = icon('cross')
  close.title = t('Fechar aviso')
  close.setAttribute('aria-label', close.title)
  close.onclick = () => showNotice(el)
  el.replaceChildren(text, close)
}

export function refreshFeedback(state) {
  clearTimeout(refreshTimer)
  const feedback = $('refreshFeedback')
  feedback.textContent = state === 'loading' ? t('Atualizando…') : state === 'success' ? t('Atualizado') : ''
  if (state === 'success') {
    refreshTimer = setTimeout(() => { feedback.textContent = '' }, 2500)
  }
}

// Publicar usa a rede; estes esperam o Orca testar os MCPs do bot.
const patience = { publication: 120000, sourceSync: 120000, probeMcp: 60000, profileDiagnosis: 60000, botIntegrations: 60000, graphSet: 60000 }

export async function request(name, input = {}, signal) {
  const send = (method,params) => {
    signal?.throwIfAborted()
    return orca.plugin.request(method,params,{...(signal ? {signal} : {}), ...(Object.hasOwn(patience, method) ? {timeoutMs:patience[method]} : {})})
  }
  const serialized = JSON.stringify(input)
  let token = null
  try {
    if (new TextEncoder().encode(serialized).length>240*1024) {
      for (let i=0;i<serialized.length;i+=65536) {
        const part=await send('writeChunk',{method:name,token,index:i/65536,text:serialized.slice(i,i+65536),
          complete:i+65536>=serialized.length})
        if (!part.ok) throw new Error(part.error)
        token=part.data
      }
      input={transferId:token}
    }
    const result = await send(name,JSON.parse(JSON.stringify(input)))
    if (!result.ok) throw new Error(result.error)
    token = result.transfer || null
    signal?.throwIfAborted()
    if (token) {
      const parts = []
      for (let index=0;index<result.count;index++) {
        const part=await send('readChunk',{token,index})
        if (!part.ok) throw new Error(part.error)
        signal?.throwIfAborted()
        parts.push(part.data)
      }
      token = null
      return JSON.parse(parts.join(''))
    }
    return result.data
  } finally {
    // Do not use the obsolete signal to cancel the worker reservation.
    if (token) void Promise.resolve().then(() => orca.plugin.request('cancelTransfer',{token})).catch(() => {})
  }
}

// Reconcile only generated, escaped markup. Keep live controls, user-opened
// details and selection in place when a different part of the job changes.
function elementKey(node) {
  const d = node.dataset
  return d?.key || node.id || (d?.act && JSON.stringify([d.act, d.value, d.step, d.decision]))
}

function patchChildren(parent, incoming) {
  const keyed = new Map()
  for (const child of parent.children) {
    const key = elementKey(child)
    if (key) keyed.set(key, child)
  }
  let current = parent.firstChild
  for (const next of [...incoming.childNodes]) {
    const key = elementKey(next)
    const match = key ? keyed.get(key) : current && !elementKey(current) && current
    if (!match || match.nodeName !== next.nodeName) {
      parent.insertBefore(next, current)
      continue
    }
    if (current !== match) parent.insertBefore(match, current)
    if (match.isEqualNode(next)) {
      current = match.nextSibling
      continue
    }
    if (match.nodeType === Node.TEXT_NODE) {
      if (match.data !== next.data) match.data = next.data
    } else {
      for (const attr of [...match.attributes]) {
        if (match.tagName === 'DETAILS' && attr.name === 'open') continue
        if (!next.hasAttribute(attr.name)) match.removeAttribute(attr.name)
      }
      for (const attr of next.attributes) {
        if (match.tagName === 'DETAILS' && attr.name === 'open') continue
        if (match.getAttribute(attr.name) !== attr.value) match.setAttribute(attr.name, attr.value)
      }
      if (!next.hasAttribute('data-owned')) patchChildren(match, next)
    }
    current = match.nextSibling
  }
  while (current) {
    const rest = current.nextSibling
    current.remove()
    current = rest
  }
}

export function patchView(root, html) {
  const template = document.createElement('template')
  template.innerHTML = html
  const top = window.scrollY
  const focused = document.activeElement
  patchChildren(root, template.content)
  if (focused !== document.activeElement && focused.isConnected && root.contains(focused))
    focused.focus({ preventScroll: true })
  if (window.scrollY !== top) window.scrollTo(0, top)
}
