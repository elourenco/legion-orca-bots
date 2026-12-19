import { errorMessage, request } from './ui.mjs'

const labels = { spec: 'Especificação', plan: 'Plano' }
const filters = { all: 'Todos', open: 'Abertos', resolved: 'Resolvidos' }
const actions = { comment: 'Comentou', reply: 'Respondeu', resolve: 'Resolveu', reopen: 'Reabriu' }
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
const pollInterval = 6000

function node(tag, text = '', attrs = {}) {
  const element = document.createElement(tag)
  element.textContent = text
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
  return element
}

const button = (text, attrs = {}) => node('button', text, { type: 'button', ...attrs })
const isInside = (text, index) => index > 0 && index < text.length &&
  text.charCodeAt(index - 1) >= 0xd800 && text.charCodeAt(index - 1) <= 0xdbff &&
  text.charCodeAt(index) >= 0xdc00 && text.charCodeAt(index) <= 0xdfff

function selectedPassage(content, headings, selection) {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  if (!content.contains(range.startContainer) || !content.contains(range.endContainer)) return
  const quote = range.toString()
  if (!quote.trim()) return
  if (quote.length > 2048) return { tooLong: true }
  const prefix = document.createRange()
  prefix.selectNodeContents(content)
  prefix.setEnd(range.startContainer, range.startOffset)
  const offset = prefix.toString().length
  const text = content.textContent
  const end = offset + quote.length
  if (text.slice(offset, end) !== quote || isInside(text, offset) || isInside(text, end)) return
  prefix.collapse(false)
  const sectionOfRange = headings.findLast(({ node: heading }) =>
    prefix.comparePoint(heading, 0) <= 0)?.node.textContent || 'Início'
  const section = sectionOfRange.slice(0, isInside(sectionOfRange, 512) ? 511 : 512)
  let before = Math.max(0, offset - 80), after = Math.min(text.length, end + 80)
  if (isInside(text, before)) before++
  if (isInside(text, after)) after--
  return { quote, offset, section, before: text.slice(before, offset), after: text.slice(end, after) }
}

function formatReference(target, { quote, section }) {
  return labels[target.kind] + ' · ' + section + ' · Versão ' + target.revision + '\n\n' +
    quote.split('\n').map(line => '> ' + line).join('\n')
}

function quoteId() {
  return globalThis.crypto.randomUUID?.() ??
    Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

function locatePassage(content, offset, quote) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !quote || content.textContent.slice(offset, offset + quote.length) !== quote)
    return
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const range = new Range()
  let item, position = 0, started = false
  while ((item = walker.nextNode())) {
    const end = position + item.length
    if (!started && end > offset) {
      range.setStart(item, offset - position)
      started = true
    }
    if (started && end >= offset + quote.length) {
      range.setEnd(item, offset + quote.length - position)
      return range
    }
    position = end
  }
}

function renderComment(comment, locate) {
  const thread = node('article', '', { class: 'discussionThread' })
  const state = comment.resolved ? 'Resolvido' : 'Aberto'
  const meta = ['v' + comment.revision]
  if (comment.batchRevision) meta.push('Revisado na v' + comment.batchRevision)
  thread.append(node('header'), node('p', meta.join(' · '), { class: 'hint' }))
  thread.firstChild.append(node('strong', comment.section || 'Início'), node('span', state, {
    class: 'discussionState', 'data-resolved': String(Boolean(comment.resolved)),
  }))
  thread.append(node('p', comment.text || 'Aguardando comentário no chat', { class: 'discussionMessage' }))
  if (comment.anchorStatus === 'manual') {
    thread.append(node('p', 'O trecho mudou e precisa ser localizado manualmente.', { class: 'hint' }))
  }
  const origin = node('details')
  origin.append(node('summary', 'Comentário de origem'), node('blockquote', comment.quote),
    node('p', 'ID ' + comment.id, { class: 'hint' }))
  if (locate) {
    const link = button('Localizar trecho no documento', { class: 'link' })
    link.onclick = locate
    origin.append(link)
  }
  thread.append(origin)
  const history = Array.isArray(comment.history) ? comment.history : []
  if (history.length) {
    const detail = node('details')
    const entries = node('ol')
    for (const event of history) {
      if (!Object.hasOwn(actions, event?.action)) continue
      const time = new Date(event.at)
      const head = actions[event.action] + (Number.isFinite(time.valueOf()) ? ' · ' + date.format(time) : '')
      const line = node('li', head)
      if (event.text && event.text !== comment.text) line.append(node('p', event.text, { class: 'discussionMessage' }))
      entries.append(line)
    }
    detail.append(node('summary', 'Histórico'), entries)
    thread.append(detail)
  }
  return thread
}

async function renderComparison(parent, changes, current, signal) {
  const types = { add: 'ins', remove: 'del' }
  if (!Array.isArray(changes) || changes.some(part =>
    !part || !['equal', 'add', 'remove'].includes(part.type) || typeof part.text !== 'string'))
    throw new Error('integrity')
  const raw = changes.filter(part => part.type !== 'remove').map(part => part.text).join('')
  if (raw !== current) throw new Error('integrity')
  const fragment = document.createDocumentFragment()
  const sections = []
  let active
  const headings = raw.matchAll(/^ {0,3}#{1,6}[^\S\r\n]+([^\r\n]+)|^([^\r\n]+)\r?\n {0,3}(?:=+|-+)[ \t]*(?=\r?$)|^ {0,3}(`{3,}|~{3,})[^\r\n]*/gm)
  let fence
  function nextHeading() {
    for (const heading of headings) {
      const marker = heading[3]
      if (marker) {
        if (!fence) fence = marker
        else if (marker[0] === fence[0] && marker.length >= fence.length && heading[0].trim() === marker) fence = null
      } else if (!fence) return heading
    }
  }
  let heading = nextHeading(), offset = 0, index = 0
  function start(title) {
    active = node('pre', '', { class: 'discussionDiffText' })
    if (title) {
      active.tabIndex = -1
      active.setAttribute('aria-label', title)
      sections.push(active)
    }
    fragment.append(active)
  }
  const append = (type, text) => {
    if (!text) return
    if (!active) start()
    active.append(types[type] ? node(types[type], text) : document.createTextNode(text))
  }
  for (const { type, text } of changes) {
    if (++index % 160 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    if (type === 'remove') {
      append(type, text)
      continue
    }
    const end = offset + text.length
    let local = 0
    while (heading && heading.index < end && sections.length < 199) {
      const split = heading.index - offset
      append(type, text.slice(local, split))
      start((heading[1] || heading[2]).trim().slice(0, 200))
      local = split
      heading = nextHeading()
      if (sections.length % 48 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0))
        signal.throwIfAborted()
      }
    }
    append(type, text.slice(local))
    offset = end
  }
  signal.throwIfAborted()
  if (sections.length > 1) {
    const nav = node('select', '', { 'aria-label': 'Seções da comparação' })
    nav.append(new Option('Seções da comparação', ''))
    sections.forEach((heading, index) => nav.append(new Option(heading.getAttribute('aria-label'), String(index))))
    nav.onchange = () => {
      const heading = nav.value && sections[Number(nav.value)]
      heading?.scrollIntoView?.({ block: 'start' })
      heading?.focus?.({ preventScroll: true })
      nav.value = ''
    }
    parent.append(nav)
  }
  parent.append(fragment)
}

export function mountDiscussion({ root, pane, article, progress, onVersion, onMode }) {
  const toolbar = node('div', '', { class: 'readerDiscussionBar', hidden: '' })
  const controls = node('div', '', { class: 'discussionControls' })
  const comments = button('Comentários', { 'aria-expanded': 'false', 'aria-controls': 'readerComments' })
  const compare = button('Comparar versões', { 'aria-pressed': 'false', 'aria-controls': 'readerComparison' })
  const cite = button('Comentar no chat', { 'aria-describedby': 'readerCitationHelp' })
  const messages = node('div', '', { class: 'discussionMessages' })
  const help = node('small', '', { class: 'hint', id: 'readerCitationHelp' })
  const feedback = node('p', '', { class: 'hint', role: 'status' })
  const fallback = node('div', '', { class: 'discussionFallback', hidden: '' })
  const reference = node('textarea', '', { rows: '3', readonly: '', 'aria-label': 'Referência para o chat' })
  const copy = button('Copiar referência')
  fallback.append(reference, copy)
  controls.append(comments, compare, cite)
  messages.append(help, feedback)
  toolbar.append(controls, messages, fallback)
  progress.before(toolbar)
  const panel = node('section', '', { id: 'readerComments', 'aria-labelledby': 'readerCommentTitle', hidden: '' })
  const listTitle = node('h2', 'Comentários do documento', { id: 'readerCommentTitle' })
  const guide = node('p', 'Peça a revisão no chat quando terminar de comentar. Resolva ou reabra cada comentário por lá.',
    { class: 'hint' })
  const filterGroup = node('div', '', { class: 'discussionControls', role: 'group', 'aria-label': 'Filtrar comentários' })
  const filterButtons = new Map()
  const threads = node('div', '', { class: 'discussionThreads' })
  const listNote = node('p', '', { class: 'hint', role: 'status' })
  const refresh = button('Atualizar comentários', { class: 'link', hidden: '' })
  const diff = node('section', '', { id: 'readerComparison', 'aria-labelledby': 'readerComparisonTitle', hidden: '' })
  const diffTitle = node('h2', 'Comparação de versões', { id: 'readerComparisonTitle' })
  const diffNote = node('p', '', { role: 'status', class: 'hint' })
  const diffBody = node('div')
  diff.append(diffTitle, diffNote, diffBody)
  panel.append(listTitle, guide, filterGroup, listNote, refresh, threads)
  article.before(panel, diff)

  let view, timer, filter = 'all', passage, previousTop, updateSelection
  let listOpen = false, comparing = false
  const commentNodes = new Map()

  for (const [value, label] of Object.entries(filters)) {
    const control = button(label, { 'aria-pressed': String(value === filter) })
    control.onclick = () => {
      filter = value
      updateList(view?.rows ?? [])
    }
    filterGroup.append(control)
    filterButtons.set(value, control)
  }

  function updateList(rows) {
    const open = rows.filter(row => !row.resolved).length
    const counts = { all: rows.length, open, resolved: rows.length - open }
    for (const [value, control] of filterButtons) {
      control.setAttribute('aria-pressed', String(value === filter))
      const label = filters[value] + ' ' + counts[value]
      if (control.textContent !== label) control.textContent = label
    }
    if (!listOpen) return
    const visible = rows.filter(row => filter === 'all' || row.resolved === (filter === 'resolved'))
    const note = visible.length ? '' : filter === 'all' ? 'Nenhum comentário registrado.' : 'Nenhum comentário neste filtro.'
    if (listNote.textContent !== note) listNote.textContent = note
    const currentRows = new Set(rows.map(row => row.id))
    for (const id of commentNodes.keys()) if (!currentRows.has(id)) commentNodes.delete(id)
    let cursor = threads.firstChild
    for (const row of visible) {
      const signature = JSON.stringify(row)
      let item = commentNodes.get(row.id)
      if (item?.signature !== signature) {
        const offset = row.revision === view?.target.revision ? row.offset : row.currentOffset
        const locate = Number.isSafeInteger(offset) && view?.content ? () => reveal(row, offset) : undefined
        const parent = renderComment(row, locate)
        if (item) {
          const oldDetails = item.parent.querySelectorAll('details')
          parent.querySelectorAll('details').forEach((detail, index) => { detail.open = oldDetails[index]?.open ?? false })
          if (item.parent === cursor) cursor = cursor.nextSibling
          item.parent.remove()
        }
        item = { signature, parent }
        commentNodes.set(row.id, item)
      }
      if (item.parent === cursor) cursor = cursor.nextSibling
      else threads.insertBefore(item.parent, cursor)
    }
    while (cursor) {
      const next = cursor.nextSibling
      cursor.remove()
      cursor = next
    }
  }

  function reveal(row, offset) {
    if (!view?.content) return
    if (comparing) compare.click()
    const range = locatePassage(view.content, offset, row.quote)
    if (!range) {
      feedback.textContent = 'O trecho precisa ser localizado manualmente.'
      return
    }
    if (globalThis.CSS?.highlights && globalThis.Highlight)
      CSS.highlights.set('legion-comment', new Highlight(range))
    const node = range.startContainer.parentElement
    const block = node.closest('p, h1, h2, h3, h4, h5, h6, li, td, th, pre') ?? node
    block.scrollIntoView({ block: 'center' })
    feedback.textContent = 'Trecho de origem do comentário ' + row.id + '.'
  }

  function setTabCounts(counts) {
    for (const tab of root.querySelectorAll('.readerTabs [role=tab]')) {
      const kind = tab.id === 'documentSpec' ? 'spec' : 'plan'
      const count = counts?.[kind]?.open
      const label = labels[kind]
      if (Number.isSafeInteger(count) && count > 0) {
        tab.setAttribute('aria-label', label + ' · ' + count + (count === 1 ? ' comentário aberto' : ' comentários abertos'))
        let badge = tab.querySelector('.discussionBadge')
        if (!badge) {
          badge = node('span', '', { class: 'discussionBadge', 'aria-hidden': 'true' })
          tab.append(badge)
        }
        if (badge.textContent !== String(count)) badge.textContent = count
      } else {
        tab.removeAttribute('aria-label')
        tab.querySelector('.discussionBadge')?.remove()
      }
    }
  }

  function schedule(context, delay = pollInterval) {
    clearTimeout(timer)
    if (view === context && !document.hidden) timer = setTimeout(() => void load(context), delay)
  }

  async function load(context) {
    if (!context || view !== context || context.polling || document.hidden) return
    clearTimeout(timer)
    context.polling = true
    try {
      const data = await request('review.list', context.target, context.signal)
      if (view !== context || context.signal.aborted) return
      if (!Array.isArray(data?.comments) || data.comments.some(row =>
        typeof row?.id !== 'string' || row.kind !== context.target.kind || row.revision > context.target.revision))
        throw new Error('integrity')
      context.rows = data.comments
      setTabCounts(data.counts)
      const open = data.counts?.[context.target.kind]?.open
      const label = open > 0 ? 'Comentários · ' + open : 'Comentários'
      if (comments.textContent !== label) comments.textContent = label
      updateList(context.rows)
      refresh.hidden = true
      if (Number.isSafeInteger(data.latestRevision) && data.latestRevision > context.target.revision)
        onVersion?.(context.target, data.latestRevision, context.signal)
    } catch {
      if (view === context && !context.signal.aborted) {
        listNote.textContent = 'Não foi possível atualizar os comentários.'
        refresh.hidden = false
      }
    } finally {
      context.polling = false
      schedule(context)
    }
  }

  function setPassage(value) {
    if (value && passage && value.quote === passage.quote && value.offset === passage.offset && value.tooLong === passage.tooLong) return
    if (value) {
      feedback.textContent = ''
      reference.value = ''
      fallback.hidden = true
      globalThis.CSS?.highlights?.delete('legion-comment')
    }
    passage = value
    updateHelp()
  }

  function updateHelp() {
    cite.disabled = !passage?.quote || comparing || !view?.content || Boolean(view?.sending)
    if (comparing || !view?.content) help.textContent = 'Use a leitura do documento para selecionar um trecho.'
    else if (passage?.tooLong) help.textContent = 'Selecione um trecho com até 2.048 caracteres.'
    else if (passage?.quote) help.textContent = 'Ao clicar, a referência será enviada ao chat para você comentar.'
    else help.textContent = 'Selecione um trecho para comentar no chat.'
  }

  document.addEventListener('selectionchange', () => {
    if (!view?.content || comparing || view.sending) return
    cancelAnimationFrame(updateSelection)
    updateSelection = requestAnimationFrame(() => {
      if (!view?.content || comparing || view.sending) return
      setPassage(selectedPassage(view.content, view.headings, window.getSelection()))
    })
  })
  // Keep the selected DOM range when clicking the action with a pointer.
  cite.onmousedown = event => event.preventDefault()
  cite.onclick = async event => {
    const context = view, anchor = passage
    if (!event.isTrusted || !context || !anchor?.quote || cite.disabled) return
    context.sending = true
    fallback.hidden = true
    feedback.textContent = 'Enviando a referência…'
    updateHelp()
    let sent = false
    try {
      const data = await request('review.quote', { ...context.target, ...anchor, requestId: quoteId() }, context.signal)
      if (view !== context || context.signal.aborted) return
      sent = data?.sent === true
      if (!sent && typeof data?.reference === 'string' && data.reference) reference.value = data.reference
      else reference.value = formatReference(context.target, anchor)
      feedback.textContent = sent ? 'Referência enviada. Escreva o comentário na conversa.' :
        ['unknown', 'pending'].includes(data?.delivery) ?
          'Envio sem confirmação. Confira a conversa antes de colar a referência novamente.' :
          'Envio indisponível. Copie a referência e cole no chat com o comentário.'
    } catch (error) {
      if (view !== context || context.signal.aborted) return
      reference.value = formatReference(context.target, anchor)
      feedback.textContent = error.message === 'unknown' ?
        'Envio sem confirmação. Confira a conversa antes de colar a referência novamente.' :
        'Não foi possível enviar. Copie a referência e cole no chat com o comentário.'
    } finally {
      if (view === context) {
        fallback.hidden = sent
        const selection = window.getSelection()
        const current = selectedPassage(context.content, context.headings, selection)
        if (current?.quote === anchor.quote && current.offset === anchor.offset) selection.removeAllRanges()
        context.sending = false
        if (sent) void load(context)
        setPassage(undefined)
      }
    }
  }
  copy.onclick = async event => {
    if (!event.isTrusted || fallback.hidden) return
    const context = view
    try {
      await navigator.clipboard.writeText(reference.value)
      if (view === context) feedback.textContent = 'Referência copiada. Cole no chat com o comentário.'
    } catch {
      if (view !== context) return
      reference.focus()
      reference.select()
      feedback.textContent = 'Selecione e copie a referência com o atalho do seu sistema.'
    }
  }

  comments.onclick = () => {
    listOpen = !listOpen
    panel.hidden = !listOpen
    comments.setAttribute('aria-expanded', String(listOpen))
    if (listOpen) {
      updateList(view?.rows ?? [])
      if (view && !view.rows) {
        listNote.textContent = 'Carregando comentários…'
        void load(view)
      }
      const top = pane.scrollTop
      if (top > 0) pane.scrollTop = 0
    }
  }
  refresh.onclick = () => void load(view)

  compare.onclick = async () => {
    const context = view
    if (!context) return
    comparing = !comparing
    setPassage(undefined)
    updateHelp()
    if (comparing) previousTop = pane.scrollTop
    article.hidden = comparing
    diff.hidden = !comparing
    compare.setAttribute('aria-pressed', String(comparing))
    pane.scrollTop = comparing ? 0 : previousTop
    onMode?.(comparing, previousTop)
    if (!comparing) {
      context.comparison?.abort()
      return
    }
    diffBody.replaceChildren()
    diffNote.textContent = 'Carregando comparação…'
    context.comparison?.abort()
    const generation = context.comparison = new AbortController()
    const signal = AbortSignal.any([context.signal, generation.signal])
    try {
      const result = await request('review.diff', context.target, signal)
      if (view !== context || !comparing || signal.aborted) return
      if (result?.changes == null) {
        diffNote.textContent = 'Não há versão anterior deste documento para comparar.'
        return
      }
      const candidate = document.createDocumentFragment()
      await renderComparison(candidate, result.changes, context.markdown, signal)
      if (view !== context || !comparing || signal.aborted) return
      const previous = Number.isSafeInteger(result.previousRevision) ? 'v' + result.previousRevision + ' → ' : 'Versão anterior → '
      const changed = result.changes.some(({ type }) => type !== 'equal')
      diffNote.textContent = previous + 'v' + context.target.revision +
        (changed ? ' · Adições sublinhadas. Remoções tachadas.' : ' · Nenhuma mudança neste documento.')
      diffBody.replaceChildren(candidate)
    } catch (error) {
      if (view === context && comparing && !signal.aborted) diffNote.textContent = errorMessage(error)
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer)
    else if (view && !view.signal.aborted) void load(view)
  })

  function clear() {
    if (view) view.comparison?.abort()
    clearTimeout(timer)
    cancelAnimationFrame(updateSelection)
    globalThis.CSS?.highlights?.delete('legion-comment')
    view = undefined
    toolbar.hidden = panel.hidden = diff.hidden = fallback.hidden = true
    comparing = false
    passage = undefined
    feedback.textContent = listNote.textContent = ''
    refresh.hidden = true
    reference.value = ''
    diffBody.replaceChildren()
    threads.replaceChildren()
    commentNodes.clear()
    compare.setAttribute('aria-pressed', 'false')
    comments.textContent = 'Comentários'
    setTabCounts()
  }

  return {
    clear,
    display({ target, content, headings, markdown, signal }) {
      clear()
      view = { target, content, headings, markdown, signal }
      toolbar.hidden = false
      panel.hidden = !listOpen
      comments.setAttribute('aria-expanded', String(listOpen))
      listNote.textContent = 'Carregando comentários…'
      updateHelp()
      void load(view)
    },
    get comparing() { return comparing },
    get readingTop() { return previousTop },
  }
}
