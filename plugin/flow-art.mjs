import { esc } from './ui.mjs'

// The flight appears once per panel; kind-scoped paint IDs remain stable on refresh.
const flight = kind => `<svg viewBox="0 0 280 200" class="flow-picture" data-key="flow-art-${kind}" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lg-flight-${kind}-wing" x1=".15" y1=".2" x2=".92" y2=".7">
          <stop stop-color="#90f8d9"/><stop offset=".45" stop-color="#c2ffed"/><stop offset="1" stop-color="#71edcf"/>
        </linearGradient>
        <linearGradient id="lg-flight-${kind}-fold" x1=".23" x2=".75" y1=".05" y2=".94">
          <stop stop-color="#31c8bc"/><stop offset=".52" stop-color="#22afa6"/><stop offset="1" stop-color="#08877e"/>
        </linearGradient>
        <linearGradient id="lg-flight-${kind}-under" x1=".8" x2=".4" y1="0" y2=".98">
          <stop stop-color="#41d8bc"/><stop offset="1" stop-color="#25afa2"/>
        </linearGradient>
        <linearGradient id="lg-flight-${kind}-sail" x1=".3" y1=".12" x2=".67" y2="1">
          <stop stop-color="#aeffe7"/><stop offset=".51" stop-color="#6eebce"/><stop offset="1" stop-color="#39cdb1"/>
        </linearGradient>
        <linearGradient id="lg-flight-${kind}-trace" x1="0" y1=".6" x2=".95" y2=".53">
          <stop stop-color="currentColor" stop-opacity="0"/><stop offset=".43" stop-color="currentColor" stop-opacity=".54"/><stop offset="1" stop-color="currentColor"/>
        </linearGradient>
        <radialGradient id="lg-flight-${kind}-cloud">
          <stop stop-color="#38debd" stop-opacity=".19"/><stop offset="1" stop-color="#38debd" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="lg-flight-${kind}-shade">
          <stop stop-color="#062f32" stop-opacity=".36"/><stop offset="1" stop-color="#062f32" stop-opacity="0"/>
        </radialGradient>
        <path id="lg-flight-${kind}-point" d="M0-9C1.2-2.8 2.8-1.2 9 0 2.8 1.2 1.2 2.8 0 9-1.2 2.8-2.8 1.2-9 0-2.8-1.2-1.2-2.8 0-9Z"/>
      </defs>
      <ellipse cx="169" cy="86" rx="113" ry="92" fill="url(#lg-flight-${kind}-cloud)"/>
      <g stroke="currentColor" stroke-width=".9">
        <path opacity=".12" d="M101 47a77 77 0 0 1 137 80M214 155a77 77 0 0 1-80 6"/>
        <path opacity=".075" d="M78 94A93 93 0 1 1 209 178"/>
      </g>
      <path d="M-13 152C29 180 105 154 88 130C76 113 49 139 75 151C96 161 119 141 138 116" stroke="url(#lg-flight-${kind}-trace)" stroke-width="2.1" stroke-dasharray="2.6 6.7" stroke-linecap="round"/>
      <g fill="currentColor">
        <g transform="translate(93 52) scale(.76)"><use href="#lg-flight-${kind}-point" class="flow-spark"/></g>
        <g transform="translate(222 139) scale(.7)"><use href="#lg-flight-${kind}-point" class="flow-spark" style="--at:-1.5s"/></g>
        <g transform="translate(248 79) scale(.48)"><use href="#lg-flight-${kind}-point" class="flow-spark" style="--at:-3s"/></g>
        <g transform="translate(135 26) scale(.4)"><use href="#lg-flight-${kind}-point" class="flow-spark" style="--at:-2s"/></g>
        <circle cx="110" cy="111" r="2.1" opacity=".75"/><circle cx="182" cy="161" r="1.7" opacity=".55"/>
        <circle cx="56" cy="87" r="1.7" opacity=".53"/><circle cx="237" cy="108" r="1.6" opacity=".56"/>
      </g>
      <ellipse cx="173" cy="155" rx="62" ry="10" fill="url(#lg-flight-${kind}-shade)" opacity=".47"/>
      <g class="flow-flight-motion ${kind === 'opening' ? 'flow-leaving' : ''}">
        <g class="flow-plane" stroke-linejoin="round">
          <path d="M94 78Q92 76 96 74L225 32Q229 31 228 35L202 139Q201 143 198 141L171 119 149 136Q147 137 146 133L140 97Z" fill="url(#lg-flight-${kind}-under)" stroke="#0ea795" stroke-width=".65"/>
          <path d="M95 74 225 32Q228 31 227 33L141 96 95 78Q91 76 95 74Z" fill="url(#lg-flight-${kind}-wing)"/>
          <path d="M141 95 225.5 33.1 157 105.6 148 135.4Z" fill="url(#lg-flight-${kind}-fold)"/>
          <path d="M141.4 94.7 224.5 33.7 150 100.8 148 133Z" fill="#2dbaaa"/>
          <path d="M148 135.4 157 105 175 115.5Z" fill="#157d79"/>
          <path d="M147.8 135.4 156.9 105.2 160.5 107.1Z" fill="#64dcc4"/>
          <path d="M157 105 226 32.4Q229 31.4 228 35L202 139Q201 142 198 140Z" fill="url(#lg-flight-${kind}-sail)"/>
          <path d="M201 139 227 35 188.4 131.6 198.5 140Q200.2 141.7 201 139Z" fill="#22bba6" opacity=".3"/>
          <path d="M141 94.8 225.5 33 157 105" stroke="#e0fff4" stroke-width=".9" opacity=".73"/>
          <path d="M95 74.8 225 32.6Q228 31.6 227.4 35" stroke="#f0fff9" stroke-linecap="round" opacity=".8"/>
          <path d="M197.5 139 157 105.2" stroke="#b3ffe8" stroke-width=".9" opacity=".5"/>
          <g transform="translate(198 82) rotate(28) scale(.64)"><use href="#lg-flight-${kind}-point" fill="#e2fff5" opacity=".92"/></g>
        </g>
      </g>
    </svg>`

const glyphs = {
  queued: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-9-5v5l3.5 2',
  decision: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4.5 20c0-6.8 15-6.8 15 0',
  paused: 'M8 5v14M16 5v14',
  blocked: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 8v5m0 3v.1',
  unknown: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9a2.6 2.6 0 1 1 4.2 2.2q-1.7.9-1.7 2.3m0 3v.1',
  cancelling: 'M5 3h14M5 21h14M7 3v3q0 2 5 6 5-4 5-6V3M7 21v-3q0-2 5-6 5 4 5 6v3',
  cancelled: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M6 6l12 12',
  done: 'm5 12 4.6 4.6L19 7',
  pr: 'M7 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M7 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0M5 7v10m16 2a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 17V9q0-4-4-4h-3m3-3-3 3 3 3',
}
const round = (radius, attributes) => `<circle cx="140" cy="104" r="${radius}" ${attributes}/>`
const spark = (x, y, size, delay) => `<g transform="translate(${x} ${y}) scale(${size})"><path class="flow-spark" style="--at:${delay}s" fill="currentColor" d="M0-9Q1-1 9 0Q1 1 0 9Q-1 1-9 0Q-1-1 0-9"/></g>`
const helmet = `<g transform="translate(108 71)">
  <path fill="#30bfb0" d="M6 31 17 36 19 44 27 50V62L9 49ZM58 31 47 36 45 44 37 50V62L55 49Z"/>
  <path fill="#79edcf" d="M5 26Q6 13 17 7L32 24 47 7Q58 13 59 26L37 34V42L32 47 27 42V34Z"/>
  <path fill="var(--sea)" d="M32 1C34 6 36 8 42 10C36 12 34 14 32 19C30 14 28 12 22 10C28 8 30 6 32 1Z"/>
</g>`
const bubble = answered => `<g transform="rotate(-6 140 104)"><path d="M88 94Q88 64 118 64H164Q192 64 192 94V109Q192 136 164 136H125L102 152 105 133Q88 127 88 108Z" fill="var(--flow-tint)" stroke="currentColor" stroke-width="2"/>${answered
  ? '<path d="M117 94h47m-47 14h30" stroke="currentColor" stroke-linecap="round" stroke-width="5"/>'
  : [121, 140, 159].map((x, i) => `<circle class="flow-typing" style="--at:${i * .15}s" cx="${x}" cy="102" r="5" fill="currentColor"/>`).join('')}</g>`

/** Decorative, deterministic markup. Only active profile initials are displayed. */
export function flowArt(kind, marks = []) {
  if (kind === 'idle' || kind === 'opening') return flight(kind)
  if (!Object.hasOwn(glyphs, kind) && !['reading', 'answered', 'running'].includes(kind)) kind = 'unknown'
  const live = kind === 'running'
  const finished = kind === 'done'
  const satellites = live && Array.isArray(marks) ? marks.filter(mark => typeof mark === 'string' && mark.trim()).slice(0, 2).map((mark, i) =>
    `<g class="flow-satellite" transform="translate(${i ? 205 : 75} ${i ? 76 : 132})"><circle r="20" fill="var(--panel)" stroke="var(--panel)" stroke-width="5"/><circle r="19" fill="var(--flow-tint)" stroke="currentColor" stroke-opacity=".66"/><text fill="currentColor" text-anchor="middle" y="4.6">${esc(mark)}</text></g>`).join('') : ''
  const emblem = live ? helmet : kind === 'reading' || kind === 'answered' ? bubble(kind === 'answered')
    : `<g transform="translate(111 75) scale(2.4167)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"><path ${finished ? 'class="flow-tick" pathLength="1" ' : ''}d="${glyphs[kind]}"/></g>`
  const motion = live ? `<g class="flow-orbit">${round(70, 'stroke="currentColor" stroke-width="2.6" pathLength="100" stroke-dasharray="13 87" stroke-linecap="round"')}<circle cx="188" cy="155" r="4.6" fill="currentColor"/></g>` : ''
  const flash = finished ? `<g class="flow-burst">${Array.from({ length: 12 }, (_, n) => `<path d="M140 46v-15" stroke="currentColor" stroke-linecap="round" stroke-width="3" transform="rotate(${n * 30} 140 104)"/>`).join('')}</g>` : ''
  return `<svg viewBox="0 0 280 208" class="flow-picture" data-key="flow-art-${kind}" fill="none" aria-hidden="true">
    ${round(90, 'fill="currentColor" fill-opacity=".04" stroke="currentColor" stroke-opacity=".13" stroke-dasharray="2 7" stroke-width="1.8"')}
    ${round(70, 'stroke="currentColor" stroke-opacity=".23" stroke-width="1.35"')}
    ${round(49, 'fill="var(--flow-tint)" stroke="currentColor" stroke-opacity=".3"')}
    ${live ? round(78, 'class="flow-wave" stroke="currentColor" stroke-width="1.4"') : ''}
    ${motion}${flash}${emblem}${satellites}
    ${spark(77, 48, .8, -1.2)}${spark(211, 153, .86, -3.7)}${spark(230, 99, .39, 0)}${spark(96, 176, .43, -2.7)}
  </svg>`
}
