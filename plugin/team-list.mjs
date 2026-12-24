// Peças da equipe em lista: ícone, etiquetas e trilho.
// Usadas na etapa Equipe do setup e em Perfis e acessos (team-list.css).
import { agentLabel } from './agents.mjs'
import { effortNames } from './model-picker.mjs'
import { EFFORTS } from './profiles.mjs'
import { esc, initials } from './ui.mjs'
import { t } from './i18n.mjs'

// Desenho de cada papel de referência.
const icons = {
  researcher: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  'product-designer': 'M4 4l13 4 3 8-4 4-8-3zm0 0 8 8m4 8-1 2 7-7-2 1',
  planner: 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M4 20h17',
  developer: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  'technical-writer': 'M5 2h9l5 5v15H5zm9 0v6h5M9 13h6m-6 4h5',
  'qa-engineer': 'M9 3h6m-5 0v7L4 20q0 1 2 1h12q2 0 2-1l-6-10V3m-6 11h8',
  reviewer: 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zm-4 10 3 3 5-6',
}

export const chevron = '<svg class="tl-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>'

// O código do mascote do Orca não diz nada à pessoa: valem as iniciais.
const chosen = profile => profile.avatar?.startsWith('mascot:') ? '' : profile.avatar

// Ícone do perfil: o Legion no orquestrador, o desenho do papel de referência,
// o ícone escolhido pela pessoa ou as iniciais.
export function avatarMarkup(profile) {
  if (profile.id === 'orchestrator') return '<img src="./icone.png" alt="">'
  if (Object.hasOwn(icons, profile.id)) return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[profile.id]}"/></svg>`
  return esc(chosen(profile) || initials(profile.nome || profile.id))
}

// Agente, modelo e esforço em etiquetas: a cor marca o agente, e as barras o esforço.
export function profileTags({ agente, modelo, esforco }, model = modelo, extra = '') {
  const level = EFFORTS.indexOf(esforco)
  const effort = effortNames[esforco]
  return `<span class="tl-tags"><span class="tl-tag" data-agent="${esc(agente)}">${esc(agentLabel(agente))}</span>
    ${model ? `<span class="tl-tag" data-tl-model="${esc(agente + ' ' + modelo)}" title="${esc(modelo)}">${esc(model)}</span>` : ''}
    ${effort ? `<span class="tl-tag" title="${esc(t('Esforço'))}"><i class="tl-effort" style="--level:${Math.min(4, Math.max(1, level))}" aria-hidden="true"></i><span class="sv-visually-hidden">${esc(t('Esforço'))} </span>${esc(t(effort))}</span>` : ''}
    ${extra}</span>`
}

// Um trilho só, do centro do primeiro ícone ao centro do último. `stage` é o .tl-stage.
export function placeRail(stage) {
  const list = stage?.querySelector('.tl-list')
  const avatars = list?.querySelectorAll('.st-avatar') ?? []
  if (!list?.offsetHeight || avatars.length < 2) return
  const center = el => el.closest('.tl-item').offsetTop + el.offsetTop + el.offsetHeight / 2
  const first = center(avatars[0])
  const rail = stage.querySelector('.tl-rail')
  rail.style.top = first + 'px'
  rail.style.height = center(avatars[avatars.length - 1]) - first + 'px'
}
