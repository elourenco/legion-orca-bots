import { t } from './i18n.mjs'

// Boas-vindas: aparece uma vez antes do primeiro setup, ou de novo depois que
// o estado do Legion é apagado. A marca de "já vista" fica no banco do Legion.

const mark = `<svg class="wl-mark" viewBox="0 0 184 184" aria-hidden="true">
  <circle class="wl-glow" cx="92" cy="92" r="70"/>
  <circle class="wl-ring" cx="92" cy="92" r="62"/>
  <circle class="wl-ring wl-ring-outer" cx="92" cy="92" r="88"/>
  <g class="wl-orbit"><circle cx="92" cy="30" r="3"/><circle class="wl-dim" cx="146" cy="123" r="2.2"/></g>
  <g class="wl-orbit wl-orbit-back"><circle class="wl-dim" cx="92" cy="180" r="3"/><circle cx="16" cy="48" r="2.2"/><circle cx="168" cy="48" r="2.6"/></g>
  <g class="wl-float"><g transform="translate(56 56) scale(1.125)">
    <path class="wl-guard wl-left" d="M6 31L17 36L19 44L27 50V62L9 49Z"/>
    <path class="wl-guard wl-right" d="M58 31L47 36L45 44L37 50V62L55 49Z"/>
    <path class="wl-helm" d="M5 26Q6 13 17 7L32 24L47 7Q58 13 59 26L37 34V42L32 47L27 42V34Z"/>
    <path class="wl-core" d="M32 1C34 6 36 8 42 10C36 12 34 14 32 19C30 14 28 12 22 10C28 8 30 6 32 1Z"/>
  </g></g>
</svg>`

export function mountWelcome(host, { onStart }) {
  const section = document.createElement('section')
  section.className = 'wl-screen'
  section.setAttribute('aria-labelledby', 'wl-title')
  section.innerHTML = `${mark}
    <h1 id="wl-title" tabindex="-1">${t('Boas-vindas ao Legion')}</h1>
    <p>${t('Um orquestrador recebe seus pedidos, divide o trabalho entre especialistas e mostra aqui no Orca as decisões e entregas.')}</p>
    <button type="button" class="lg-accent" data-welcome-start>${t('Configurar o Legion')}</button>
    <small>${t('Leva menos de um minuto')}</small>`
  section.querySelector('[data-welcome-start]').onclick = onStart
  host.replaceChildren(section)
  return { destroy: () => section.remove() }
}
