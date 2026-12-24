// Etapa de PR: um card compacto por repositório, que abre o editor completo no próprio lugar.
import { esc } from './ui.mjs'
import { renderMarkdown } from './reader-markdown.mjs'
import { t } from './i18n.mjs'

const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="${path}"/></svg>`
const icons = {
  pr: icon('M6 9v10M6 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm12 6V9a3 3 0 0 0-3-3h-4m2-2-2 2 2 2m5 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'),
  edit: icon('M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4'),
  remove: icon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5'),
  restore: icon('M4 5v5h5M4.6 10A8 8 0 1 1 4 14'),
  check: icon('m5 12.5 4.5 4.5L19 7.5'),
}
const titleLimit = 240

export function firstParagraph(body) {
  const match = /^(?:[\s\n]*#{1,6}[^\n]*\n)?(\s*)([^#\s][^\n]*(?:\n(?!#|\s*\n)[^\n]+)*)/.exec(body)
  if (!match) return null
  return { start: match[0].length - match[2].length, text: match[2] }
}

// Troca o modelo sem perder o resumo que a pessoa já tem.
export function withSummary({ body, summary: previous }, summary) {
  const text = summary.trim().replace(/\s*\n\s*/g, ' ')
  if (!text) return body
  const paragraph = firstParagraph(body)
  const offset = previous?.trim() ? body.indexOf(previous.trim()) : -1
  const start = offset >= 0 ? offset : paragraph?.start
  if (start === undefined) return '## Resumo\n\n' + text + '\n\n' + body
  return body.slice(0, start) + text + body.slice(start + (offset >= 0 ? previous.trim().length : paragraph.text.length))
}

// O card muda de altura ao abrir, salvar e excluir. Mede antes e depois para a página acompanhar o movimento.
export function smoothCards(body) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
  const cards = () => [...body.querySelectorAll('.lg-pr')]
  const before = new Map(cards().map(card => [card.dataset.key, card.offsetHeight]))
  return () => {
    for (const card of cards()) {
      const from = before.get(card.dataset.key)
      if (from === undefined) continue
      card.getAnimations().forEach(item => item.cancel())
      const to = card.offsetHeight
      if (Math.abs(from - to) > 2) card.animate([{ height: from + 'px', overflow: 'clip' }, { height: to + 'px', overflow: 'clip' }], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' })
    }
  }
}

export function createPRCards({ body, getRepos, draw, execute, command, saved }) {
  let edit = null, preview

  const target = () => getRepos()[edit?.index]
  const card = index => body.querySelector(`.lg-pr[data-key="${CSS.escape('pr-' + getRepos()[index]?.repo)}"]`)
  const changed = () => ['title', 'body', 'template', 'draft'].some(key => edit[key] !== (target().pr[key] ?? ''))
  const act = (action, name, text, options = '') => `<button type="button" class="lg-secondary lg-pr-act" data-pub="${action}" ${options}>${icons[name]}${esc(text)}</button>`
  const route = row => `<p class="lg-pr-route"><b>${esc(row.repo)}</b><span title="${esc(row.branch + ' → ' + row.base)}"><code>${esc(row.branch)}</code><i aria-hidden="true">→</i><code>${esc(row.base)}</code></span></p>`
  const head = (title, detail, extra = '') => `<header><span class="lg-pr-mark">${icons.pr}</span><div><h3>${esc(title)}</h3>${detail}</div>${extra}</header>`

  function compact(row, index, authorize) {
    const { title, summary, draft } = row.pr
    return `<div class="lg-pr-face" data-key="view">${head(title || t('Sem título'), route(row), `<span class="lg-pr-chip" data-draft="${draft}">${esc(draft ? t('Draft') : t('Pronto para revisão'))}</span>`)}
      <p class="lg-pr-summary" ${summary?.trim() ? '' : 'data-empty'}>${esc(summary?.trim() || t('Sem resumo. Edite antes de autorizar.'))}</p>
      <footer>${act('pr-remove', 'remove', t('Excluir'), `data-index="${index}"`)}${act('pr-edit', 'edit', t('Editar'), `data-index="${index}"`)}${authorize}</footer></div>`
  }

  const removed = (row, index) => `<div class="lg-pr-face" data-key="removed">${head(row.pr.title || t('Sem título'),
    `<p class="lg-pr-route">${esc(t('Este PR não será criado. A branch continua no remoto.'))}</p>`, act('pr-restore', 'restore', t('Restaurar'), `data-index="${index}"`))}</div>`

  function editor(row) {
    const { title, body: source, template, draft, writing, alert, saving } = edit
    const tab = (value, text) => `<button type="button" role="tab" id="lg-pr-tab-${value}" data-pub="pr-tab" data-writing="${value === 'write'}" aria-controls="lg-pr-body" aria-selected="${writing === (value === 'write')}" tabindex="${writing === (value === 'write') ? 0 : -1}">${esc(text)}</button>`
    return `<form class="lg-pr-face lg-pr-editor" data-key="edit" ${saving ? 'inert' : ''}>${head(t('Editar pull request'), route(row))}
      <label class="lg-pub-field"><span>${esc(t('Título'))}<small data-count>${title.length}/${titleLimit}</small></span><input data-pr="title" maxlength="${titleLimit}" value="${esc(title)}"></label>
      <div class="lg-pr-doc"><div class="lg-pr-bar"><div role="tablist" aria-label="${esc(t('Corpo do PR'))}">${tab('write', t('Escrever'))}${tab('preview', t('Visualizar'))}</div>
          ${row.variants?.length > 1 ? `<select data-pr="template" aria-label="${esc(t('Template'))}">${row.variants.map(item =>
            `<option value="${esc(item.template)}" ${item.template === template ? 'selected' : ''}>${esc(item.template)}</option>`).join('')}</select>` : ''}</div>
        <div id="lg-pr-body" role="tabpanel" aria-labelledby="lg-pr-tab-${writing ? 'write' : 'preview'}">${writing
          ? `<textarea data-key="body-${esc(template)}" data-pr="body" spellcheck="false" aria-label="${esc(t('Conteúdo completo em Markdown'))}">\n${esc(source)}</textarea>`
          : '<div class="lg-pub-markdown" data-key="preview" data-pr-preview data-owned tabindex="0"></div>'}</div></div>
      <label class="lg-pr-switch"><input type="checkbox" role="switch" data-pr="draft" ${draft ? 'checked' : ''}><i aria-hidden="true"></i><span>${esc(t('Criar como Draft'))}<small>${esc(t('Fica como rascunho até você marcar como pronto na página do PR.'))}</small></span></label>
      <p class="lg-pr-alert" role="alert" ${alert ? '' : 'hidden'}>${esc(alert)}</p>
      <footer><button type="button" class="lg-secondary" data-pub="pr-cancel">${esc(t('Cancelar'))}</button>
        <button type="submit" class="lg-accent" data-save ${changed() ? '' : 'disabled'}>${esc(t('Salvar alterações'))}</button></footer></form>`
  }

  async function fillPreview() {
    preview?.abort()
    const place = body.querySelector('[data-pr-preview]')
    if (!place) return
    const { signal } = (preview = new AbortController())
    try {
      const { content } = await renderMarkdown(edit.body, signal)
      if (!signal.aborted) place.replaceChildren(content)
    } catch {
      if (!signal.aborted) place.textContent = t('Não foi possível renderizar a prévia.')
    }
  }

  function open(index) {
    const { title, body: source, template = '', draft } = getRepos()[index].pr
    edit = { index, title, body: source, template, draft, writing: true, bodies: {}, alert: '', saving: false }
    draw()
    card(index).querySelector('[data-pr=title]').focus({ preventScroll: true })
    card(index).scrollIntoView({ block: 'nearest' })
  }

  function close() {
    const { index } = edit
    preview?.abort()
    edit = null
    draw()
    card(index)?.querySelector('[data-pub=pr-edit]')?.focus({ preventScroll: true })
  }

  // O resumo do card é sempre o primeiro parágrafo do texto publicado.
  async function save() {
    const row = target(), editing = edit, title = edit.title.trim()
    if (editing.saving || !changed()) return
    const paragraph = firstParagraph(edit.body)
    const rendered = paragraph ? (await renderMarkdown(paragraph.text)).content.textContent.trim().replace(/\s+/g, ' ') : ''
    if (edit !== editing) return
    edit.alert = title && rendered ? '' : t('Preencha o título e o parágrafo inicial do PR.')
    if (edit.alert) return draw()
    edit.saving = true
    draw()
    try {
      const next = await command('draft', { repo: row.repo, pr: { ...row.pr, title, summary: rendered.slice(0, 4000), body: edit.body, draft: edit.draft, template: edit.template || row.pr.template } })
      if (edit !== editing) return
      saved(next)
      if (edit === editing) close()
    } catch (failure) {
      if (edit !== editing) return
      edit.saving = false
      edit.alert = failure.message
      draw()
    }
  }

  function chooseTemplate(name) {
    const option = target().variants.find(item => item.template === name), { pr } = target()
    edit.bodies[edit.template] = edit.body
    const summary = edit.body === pr.body ? pr.summary : firstParagraph(edit.body)?.text ?? ''
    // O resumo acompanha a troca. O resto do texto volta como a pessoa deixou em cada modelo.
    const kept = edit.bodies[name]
    edit.body = withSummary(kept === undefined ? option : { body: kept, summary: firstParagraph(kept)?.text }, summary)
    edit.template = name
    draw()
    void fillPreview()
  }

  function showBody(writing, focus = false) {
    edit.writing = writing
    draw()
    void fillPreview()
    if (focus) body.querySelector('.lg-pr-bar [aria-selected=true]').focus({ preventScroll: true })
  }

  return {
    get editing() { return Boolean(edit) },
    get active() { return getRepos().filter(row => !row.receipt && !row.skipped) },
    reset() { preview?.abort(); edit = null },
    open,
    // Com um só repositório, autorizar fica no próprio card. Com vários, uma autorização vale para todos.
    view(row, index, authorize) {
      const mode = edit?.index === index ? 'edit' : row.skipped ? 'removed' : 'view'
      return `<section class="lg-pub-card lg-pr" data-key="pr-${esc(row.repo)}" data-mode="${mode}" style="--n:${index}" aria-label="${esc('Pull request · ' + row.repo)}">
        ${mode === 'edit' ? editor(row) : mode === 'removed' ? removed(row, index) : compact(row, index, authorize)}</section>`
    },
    click(action, control) {
      const index = Number(control.dataset.index)
      if (action === 'pr-edit') open(index)
      else if (action === 'pr-cancel') close()
      else if (action === 'pr-tab') showBody(control.dataset.writing === 'true')
      else if (action === 'pr-remove' || action === 'pr-restore') {
        void execute('skip', { repo: getRepos()[index].repo, skipped: action === 'pr-remove' }).then(() =>
          card(index)?.querySelector('[data-pub=pr-restore], [data-pub=pr-remove]')?.focus({ preventScroll: true }))
      } else return false
      return true
    },
    input(field) {
      if (!edit || !field.dataset.pr) return
      const name = field.dataset.pr
      if (name === 'template') return field.value === edit.template ? undefined : chooseTemplate(field.value)
      edit[name] = name === 'draft' ? field.checked : field.value
      const form = field.form
      form.querySelector('[data-save]').disabled = !changed()
      form.querySelector('[data-count]').textContent = edit.title.length + '/' + titleLimit
      form.querySelector('[role=alert]').hidden = true
      edit.alert = ''
    },
    submit: () => void save(),
    key(event) {
      if (!edit || edit.saving) return
      if (event.target.role === 'tab' && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault()
        showBody(!edit.writing, true)
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void save()
      } else if (event.key === 'Escape' && !changed()) close()
    },
  }
}
