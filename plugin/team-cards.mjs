import { esc, icon } from './ui.mjs'

// Cartões de equipe compartilhados pelas abas Fluxo e Equipe.
export const initials = name => (String(name).replace(/^Grupo de\s+/i, '').match(/[\p{L}\p{N}]+/gu) ?? ['?'])
  .slice(0, 2).map(word => word[0]).join('').toUpperCase()

// Estado ao vivo primeiro, depois projetos e bot. `open` é o atributo do botão
// principal; `manage` acrescenta a engrenagem que leva à configuração.
export function teamCard(d, index, { open = 'data-domain', label = 'Abrir', manage = true } = {}) {
  const running = d.counts?.running || 0
  const decisions = d.counts?.decisions || 0
  const repos = d.repos ?? []
  const where = [repos.slice(0, 3).join(' · ') + (repos.length > 3 ? ` +${repos.length - 3}` : ''),
    d.botName ? 'bot ' + d.botName : ''].filter(Boolean).join(' · ')
  const pills = !d.botId
    ? `<span class="lg-pill" data-tone="warn">${icon('alert')}Falta escolher o orquestrador</span>`
    : [running && `<span class="lg-pill" data-tone="run"><i class="lg-live" aria-hidden="true"></i>${running} em execução</span>`,
      decisions && `<span class="lg-pill" data-tone="warn">${decisions} ${decisions === 1 ? 'decisão' : 'decisões'}</span>`]
      .filter(Boolean).join('') || `<span class="lg-pill">${icon('check')}Tudo em dia</span>`
  return `<article class="lg-team" data-key="${esc(d.id)}" style="--i:${index}">
      <button type="button" class="lg-team-open" ${open}="${esc(d.id)}" aria-label="${label} ${esc(d.name)}">
        <span class="lg-team-avatar" data-hue="${index % 3}" aria-hidden="true">${esc(initials(d.name))}</span>
        <span class="lg-team-body"><b>${esc(d.name)}</b>${where ? `<small>${esc(where)}</small>` : ''}
          <span class="lg-team-state">${pills}</span></span>
        <span class="lg-team-go">${icon('next')}</span>
      </button>
      ${manage ? `<button type="button" class="lg-team-gear" data-manage="${esc(d.id)}" title="Gerenciar equipe" aria-label="Gerenciar ${esc(d.name)}">${icon('gear')}</button>` : ''}
    </article>`
}
