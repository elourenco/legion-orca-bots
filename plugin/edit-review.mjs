import { esc } from './ui.mjs'
import { t, tn } from './i18n.mjs'

// Only style tokens. Never interpret a proposal as HTML or executable code.
const tokens = /(?<comment>\/\/.*)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(?<keyword>\b(?:as|async|await|break|case|catch|class|const|continue|default|else|export|extends|finally|for|from|function|if|import|in|instanceof|let|new|of|return|switch|throw|try|typeof|var|void|while|yield)\b)|(?<literal>\b(?:true|false|null|undefined|NaN|\d+(?:\.\d+)?)\b)|(?<call>\b[A-Za-z_$][\w$]*(?=\())/g

function highlight(line) {
  let html = '', start = 0
  for (const match of line.matchAll(tokens)) {
    const kind = Object.keys(match.groups).find(key => match.groups[key] !== undefined)
    html += esc(line.slice(start, match.index)) + `<span class="lg-${kind}">${esc(match[0])}</span>`
    start = match.index + match[0].length
  }
  return html + esc(line.slice(start))
}

export function sourceView({ path, content }) {
  const lines = content.match(/[^\r\n]*(?:\r\n?|\n|$)/g)
  lines.pop() // Empty match at EOF, not a source line.
  const count = lines.length
  const js = /\.(?:[cm]?[jt]sx?|json)$/i.test(path)
  // Bound DOM cost for minified files or thousands of short lines.
  if (count > 2000) return { count, html: esc(content).replaceAll('\r', '&#13;') }
  const html = lines.map((line, index) => {
    const body = js && line.length <= 2000 ? highlight(line) : esc(line)
    return `<span class="lg-source-line" data-line="${index + 1}">${body}</span>`
  }).join('').replaceAll('\r', '&#13;')
  return { count, html }
}

export function showEditReview(dialog, job, step, edits) {
  const repo = step?.attempts?.at(-1)?.repo || step?.repo || job.request.repos.join(', ')
  const tabs = edits.map((edit, index) => `<button type="button" data-file="${index}" title="${esc(edit.path)}"
    aria-pressed="${index === 0}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H5v20h14V7zM14 2v6h5M10 12l-2 2 2 2m4-4 2 2-2 2"/></svg>
    <span>${esc(edit.path)}</span></button>`).join('')
  dialog.innerHTML = `<form class="lg-edit-review" id="lg-confirm" aria-label="${esc(t('Revisar arquivos'))}">
    <div class="lg-review-head">
      <div class="lg-heading"><h2 tabindex="-1" autofocus>${esc(t('Revisar arquivos'))}</h2><small>v${job.version}</small></div>
      <p>${esc(job.request.title)} · <strong>${esc(repo)}</strong></p>
    </div>
    <div class="lg-file-list" role="group" aria-label="${esc(t('Arquivos da proposta'))}">${tabs}</div>
    <div class="lg-code-tools">
      <div aria-live="polite"></div>
      <button type="button" aria-pressed="true" data-wrap><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M3 11h14a4 4 0 0 1 0 8h-4m3-3-3 3 3 3M3 18h5"/></svg>${esc(t('Quebrar linhas'))}</button>
    </div>
    <pre tabindex="0" class="lg-source"><code></code></pre>
    <div class="lg-review-end">
      <p>${tn(edits.length, 'A confirmação vale para este arquivo em <strong>{repo}</strong>.', 'A confirmação vale para os {n} arquivos em <strong>{repo}</strong>.', { repo: esc(repo) })}</p>
      <div class="lg-actions"><button type="button" class="lg-secondary" data-act="dismiss">${esc(t('Voltar'))}</button>
        <button type="submit" class="lg-accent">${esc(tn(edits.length, 'Confirmar {n} arquivo', 'Confirmar {n} arquivos'))}</button></div>
    </div>
  </form>`
  const buttons = [...dialog.querySelectorAll('[data-file]')]
  const pre = dialog.querySelector('pre')
  const code = pre.querySelector('code')
  const wrap = dialog.querySelector('[data-wrap]')
  const positions = new Map()
  let current
  function select(index) {
    if (current === index) return
    if (current !== undefined) {
      positions.set(current, [pre.scrollLeft, pre.scrollTop])
      buttons[current].setAttribute('aria-pressed', 'false')
    }
    current = index
    const edit = edits[index]
    const { html, count } = sourceView(edit)
    buttons[index].setAttribute('aria-pressed', 'true')
    const newFile = edit.beforeHash === null
    dialog.querySelector('[aria-live]').innerHTML =
      `<b class="${newFile ? 'is-new' : ''}">${esc(newFile ? t('Novo arquivo') : t('Alteração'))}</b>
       <span>${tn(count, '{n} linha', '{n} linhas')}</span>`
    const label = buttons[index].querySelector('span')
    if (label.scrollWidth > label.clientWidth || edit.path.length > 24) {
      const path = document.createElement('span')
      path.className = 'lg-file-path'
      path.textContent = edit.path
      dialog.querySelector('[aria-live]').prepend(path)
    }
    pre.setAttribute('aria-label', edit.path)
    code.innerHTML = html
    pre.scrollTo(...(positions.get(index) || [0, 0]))
  }
  buttons.forEach((button, index) => { button.onclick = () => select(index) })
  wrap.onclick = () => {
    const nowrap = pre.classList.toggle('lg-nowrap')
    wrap.setAttribute('aria-pressed', String(!nowrap))
  }
  dialog.showModal()
  select(0)
}
