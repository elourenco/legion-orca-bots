import { esc, icon } from './ui.mjs'
import { t } from './i18n.mjs'
import { initials } from './team-cards.mjs'

// Fluxo sem bot em foco: uma barra lateral em miniatura escolhe um bot e o
// fluxo da equipe dele se monta ao lado. Os avatares são os bots das equipes.
function art(names, held) {
  const rows = [0, 1, 2].map(index => {
    const y = 46 + index * 32
    const label = names[index] ? esc(initials(names[index])) : ''
    return `<g class="nb-row">
      <circle class="nb-avatar" data-hue="${index}" cx="30" cy="${y}" r="9.5"/>
      ${label ? `<text class="nb-initials" x="30" y="${y + 3.2}" text-anchor="middle">${label}</text>` : ''}
      <rect class="nb-bar" x="47" y="${y - 6}" width="${index === 1 ? 34 : 42}" height="5" rx="2.5"/>
      <rect class="nb-bar nb-bar-dim" x="47" y="${y + 3}" width="${index === 2 ? 22 : 30}" height="4" rx="2"/>
    </g>`
  }).join('')
  return `<svg class="nb-art${held ? ' nb-held' : ''}" viewBox="0 0 240 156" aria-hidden="true">
    <rect class="nb-side" x="8" y="10" width="94" height="136" rx="13"/>
    <text class="nb-caption" x="20" y="26">Bots</text>
    <rect class="nb-pick" x="13" y="32" width="84" height="28" rx="9"/>
    ${rows}
    <path class="nb-link" d="M106 78 H128"/>
    <path class="nb-tip" d="M124 73 L130 78 L124 83"/>
    <rect class="nb-slot" x="134" y="10" width="98" height="136" rx="13"/>
    <circle class="nb-ping" cx="183" cy="78" r="16"/>
    <circle class="nb-ping nb-ping-late" cx="183" cy="78" r="16"/>
    <g class="nb-cards">
      <rect class="nb-card" x="144" y="26" width="78" height="26" rx="7"/>
      <rect class="nb-card" x="144" y="60" width="78" height="26" rx="7"/>
      <rect class="nb-card" x="144" y="94" width="78" height="26" rx="7"/>
      <circle class="nb-dot" cx="154" cy="39" r="3"/>
      <circle class="nb-dot nb-dot-run" cx="154" cy="73" r="3"/>
      <circle class="nb-dot" cx="154" cy="107" r="3"/>
      <rect class="nb-line" x="163" y="36" width="46" height="5" rx="2.5"/>
      <rect class="nb-line" x="163" y="70" width="36" height="5" rx="2.5"/>
      <rect class="nb-line" x="163" y="104" width="42" height="5" rx="2.5"/>
    </g>
  </svg>`
}

// `bot`: bot do chat em foco sem equipe Legion (null quando nenhum bot está aberto).
export function idleView({ bot: focused = null, domains = [] }) {
  // Bot com equipe só aparece aqui quando a pessoa voltou do fluxo de propósito.
  const owned = focused && domains.some(d => d.botId === focused.id)
  const bot = owned ? null : focused
  const names = [...new Set([bot?.name, ...domains.map(d => d.botName)].filter(Boolean))].slice(0, 3)
  const head = owned
    ? `<h1 id="nb-title">${esc(t('Escolha uma equipe'))}</h1>
      <p>${esc(t('O chat de {name} continua aberto no Orca. Toque numa equipe ou abra o chat de outro bot.', { name: focused.name }))}</p>`
    : bot
    ? `<h1 id="nb-title">${esc(t('{name} ainda não tem equipe', { name: bot.name }))}</h1>
      <p>${esc(t('Configure uma equipe Legion com este bot como orquestrador e o fluxo dela aparece aqui.'))}</p>
      <button type="button" class="lg-accent" data-projects>${esc(t('Configurar equipe'))}</button>`
    : `<h1 id="nb-title">${esc(t('Nenhum bot selecionado'))}</h1>
      <p>${esc(t('Abra o chat de um bot na barra lateral do Orca. O fluxo da equipe dele aparece aqui na hora.'))}</p>`
  const teams = domains.length ? `<div class="nb-teams" role="group" aria-label="${esc(t('Equipes'))}">
      <h2>${esc(bot ? t('Ou abra outra equipe') : t('Ou abra uma equipe'))}</h2>
      ${domains.map((d, index) => `<button type="button" class="nb-team" data-domain="${esc(d.id)}" style="--i:${index}">
        <span class="lg-team-avatar" data-hue="${index % 3}" aria-hidden="true">${esc(initials(d.name))}</span>
        <span><b>${esc(d.name)}</b><small>${esc(d.botName ? t('bot {name}', { name: d.botName }) : t('sem orquestrador'))}</small></span>
        ${icon('next')}
      </button>`).join('')}
    </div>` : ''
  return `<section class="nb-screen" aria-labelledby="nb-title">${art(names, Boolean(bot))}${head}${teams}
    ${bot ? '' : `<button type="button" class="lg-team-new nb-new" data-projects>${icon('plus')}${esc(t('Configurar outra equipe'))}</button>`}</section>`
}
