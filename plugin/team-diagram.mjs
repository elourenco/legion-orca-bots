// Diagrama da equipe: o orquestrador no centro e os especialistas em volta.
// Usado na montagem (Equipe sugerida) e na edição (Perfis e acessos), para que
// as duas telas mostrem a mesma equipe do mesmo jeito.
import { esc, initials } from './ui.mjs'
import { t } from './i18n.mjs'

// Posições simétricas em volta do orquestrador (x, y em % do diagrama). Os rótulos
// de cima ficam acima do ícone e os de baixo abaixo, longe das linhas.
export const center = [50, 50]
export const points = {
  orchestrator: [...center, ''],
  researcher: [14, 36, 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6'],
  'product-designer': [32, 17, 'M4 4l13 4 3 8-4 4-8-3zm0 0 8 8m4 8-1 2 7-7-2 1'],
  planner: [68, 17, 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M4 20h17'],
  developer: [86, 36, 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18'],
  'technical-writer': [18, 72, 'M5 2h9l5 5v15H5zm9 0v6h5M9 13h6m-6 4h5'],
  'qa-engineer': [50, 83, 'M9 3h6m-5 0v7L4 20q0 1 2 1h12q2 0 2-1l-6-10V3m-6 11h8'],
  reviewer: [82, 72, 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zm-4 10 3 3 5-6'],
}
export const wire = ([x, y]) => `M${center[0]} ${center[1]} C${center[0]} ${center[1]} ${x} ${center[1] + (y - center[1]) * .25} ${x} ${y}`

const mascot = profile => profile.avatar?.startsWith('mascot:') ? profile.avatar.slice(7) : profile.avatar

// Ícone do perfil: o Legion no orquestrador, o desenho do papel de referência,
// o ícone escolhido pela pessoa ou as iniciais.
export function avatarMarkup(profile) {
  const point = points[profile.id]
  if (profile.id === 'orchestrator') return '<img src="./icone.png" alt="">'
  if (point) return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${point[2]}"/></svg>`
  return esc(mascot(profile) || initials(profile.nome || profile.id))
}

export function roleButton(profile, point, index = 0) {
  const { id, nome, enabled } = profile
  const side = point && id !== 'orchestrator' && point[1] < center[1] ? ' st-up' : ''
  return `<button type="button" class="st-role${side}" data-st-role="${esc(id)}" aria-pressed="false"
    ${point ? `style="--x:${point[0]}%;--y:${point[1]}%;--i:${index}"` : `style="--i:${index}"`}>
    <span class="st-avatar" aria-hidden="true">${avatarMarkup(profile)}</span>
    <span class="st-label"><b>${esc(nome || id)}</b><small data-st-mark></small>${enabled ? '' : '<small>' + esc(t('Desativado')) + '</small>'}</span></button>`
}

// Só os perfis de referência entram no círculo; os demais ficam abaixo, em `extra`.
export function diagramMarkup(profiles) {
  const reference = profiles.filter(profile => Object.hasOwn(points, profile.id))
  const specialists = reference.filter(({ id }) => id !== 'orchestrator')
  return `<div class="st-diagram" role="group" aria-label="${esc(t('Perfis de referência'))}">
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">${specialists.map(({ id }, i) =>
      `<g data-st-wire="${esc(id)}" style="--i:${i}"><path class="st-wire" d="${wire(points[id])}" pathLength="1"/>
        <path class="st-spark" d="${wire(points[id])}" pathLength="1"/></g>`).join('')}</svg>
    ${reference.map(profile => roleButton(profile, points[profile.id],
      Math.max(0, specialists.findIndex(({ id }) => id === profile.id)))).join('')}
  </div>`
}

export function extraProfiles(profiles) {
  return profiles.filter(profile => !Object.hasOwn(points, profile.id))
}
