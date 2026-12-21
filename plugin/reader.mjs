import { $, errorMessage, request } from './ui.mjs'
import { renderMarkdown } from './reader-markdown.mjs'
import { mountDiscussion } from './discussion.mjs'
import { mark, t } from './i18n.mjs'

const labels = { spec: mark('Especificação'), plan: mark('Plano') }
const tabs = { spec: 'documentSpec', plan: 'documentPlan' }
const checkpoint = 'reader-view-v1'
const sha = /^[a-f0-9]{64}$/
const positive = n => Number.isSafeInteger(n) && n > 0
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 200
const bound = target => identifier(target?.domainId) && identifier(target?.jobId)
const boundDocument = target => bound(target) && positive(target.revision) && Object.hasOwn(labels, target.kind)
const scopeOf = ({ domainId, jobId }) => ({ domainId, jobId })
const documentOf = (scope, revision, kind) => ({ ...scopeOf(scope), revision, kind })
const keyOf = words => words.map(encodeURIComponent).join('/')
const selectionKey = ({ domainId, jobId }) => 'reader-selection-v1/' + keyOf([domainId, jobId])
const positionKey = ({ domainId, jobId, revision, kind }) =>
  'reader-position-v1/' + keyOf([domainId, jobId, revision, kind])
const storage = () => globalThis.orca.storage

function parseIndex(index, before) {
  if (!Array.isArray(index?.versions) || typeof index.title !== 'string' ||
      (index.nextBefore != null && (!positive(index.nextBefore) || (before && index.nextBefore >= before))))
    throw new Error('integrity')
  const revisions = new Set()
  return { title: index.title, nextBefore: index.nextBefore, versions: index.versions.map(version => {
    if (!version || !positive(version.revision) || version.version !== version.revision ||
        (before && version.revision >= before) || revisions.has(version.revision) ||
        !Array.isArray(version.documents) || !version.documents.length)
      throw new Error('integrity')
    revisions.add(version.revision)
    const kinds = new Set()
    for (const doc of version.documents) {
      if (!doc || !Object.hasOwn(labels, doc.kind) || kinds.has(doc.kind) ||
          typeof doc.title !== 'string' || !sha.test(doc.sha256)) throw new Error('integrity')
      kinds.add(doc.kind)
    }
    return version
  }).sort((a, b) => b.revision - a.revision) }
}

function textNode(tag, text, className) {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}

async function ensureContent(data, target, metadata, signal) {
  if (!data || data.revision !== target.revision || data.kind !== target.kind ||
      (data.jobId !== undefined && data.jobId !== target.jobId) ||
      (data.domainId !== undefined && data.domainId !== target.domainId) ||
      typeof data.body !== 'string' || data.sha256 !== metadata.sha256)
    throw new Error('integrity')
  // The worker verifies stored bytes; verify the assembled browser payload too
  // when Web Crypto is exposed by the host's webview.
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.body))
    signal.throwIfAborted()
    const actual = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('')
    if (actual !== metadata.sha256) throw new Error('integrity')
  }
}

export function mountReader({ onOpen, onClose, onDecision }) {
  const root = $('documentReader')
  const pane = $('documentPane')
  const body = $('documentArticle')
  const versionSelect = $('documentVersion')
  const tablist = root.querySelector('.readerTabs')
  const status = $('documentStatus')
  const next = $('documentNext')
  const summary = $('documentSummary')
  const progress = $('documentProgress')
  let intent, controller, index, loaded, headings, positionTimer, lastSequence = 0, localCount = 0
  let paused, positionWrite = Promise.resolve()
  let historyLoading, versionRefresh
  let starting = true, queued
  let source = false
  let opener
  const discussion = mountDiscussion({
    root, pane, article: body, progress, onVersion: refreshPublishedIndex,
    onMode: comparing => {
      summary.hidden = comparing || source
      $('documentSource').hidden = comparing
      updateProgress()
    },
  })

  function write(key, value) {
    positionWrite = positionWrite.then(() => storage().set(key, value)).catch(() => {})
    return positionWrite
  }
  const stored = key => storage().get(key).catch(() => null)
  const saveView = target => write(checkpoint, { sequence: lastSequence, target })

  function savePosition() {
    clearTimeout(positionTimer)
    if (!loaded || !loaded.ready || root.hidden) return
    const { target } = loaded
    void write(positionKey(target), {
      rendered: source ? loaded.renderedTop : discussion.comparing ? discussion.readingTop : pane.scrollTop,
      source: source ? (discussion.comparing ? discussion.readingTop : pane.scrollTop) : loaded.sourceTop,
    })
  }
  function updateProgress() {
    if (!loaded || !loaded.ready || root.hidden) return
    const range = pane.scrollHeight - pane.clientHeight
    const value = range > 0 ? Math.round(100 * Math.min(range, Math.max(0, pane.scrollTop)) / range) : 100
    progress.value = value
    $('documentPercent').textContent = value + '% · ' + t(labels[loaded.target.kind])
  }
  pane.addEventListener('scroll', () => {
    updateProgress()
    clearTimeout(positionTimer)
    positionTimer = setTimeout(savePosition, 180)
  }, { passive: true })
  if (globalThis.ResizeObserver) new ResizeObserver(updateProgress).observe(pane)

  function optionsFor(revision) {
    versionSelect.replaceChildren(...index.versions.map(v =>
      new Option(v.decisionId ? t('Versão {n} · Decisão', { n: v.version }) : t('Versão {n}', { n: v.version }), String(v.revision))))
    if (index.nextBefore) versionSelect.add(new Option(t('Carregar versões anteriores…'), 'earlier'))
    versionSelect.hidden = false
    versionSelect.value = String(revision)
  }

  async function readIndex(target, signal, before) {
    const input = { ...scopeOf(target), ...(before ? { before } : {}) }
    const page = parseIndex(await request('documentIndex', input, signal), before)
    signal.throwIfAborted()
    return page
  }

  function mergeIndex(page, advance) {
    if (page.title !== index.title) throw new Error('changed')
    const versions = new Map(index.versions.map(v => [v.revision, v]))
    for (const version of page.versions) versions.set(version.revision, version)
    index = { ...index, versions: [...versions.values()].sort((a, b) => b.revision - a.revision),
      nextBefore: advance ? page.nextBefore : index.nextBefore }
  }

  function refreshPublishedIndex(target, revision, signal) {
    if (revision <= index?.versions[0]?.revision || versionRefresh?.signal === signal) return
    const refresh = { signal }
    versionRefresh = refresh
    void readIndex(target, signal).then(page => {
      signal.throwIfAborted()
      mergeIndex(page, false)
      if (intent?.target?.revision) optionsFor(intent.target.revision)
    }).catch(() => {
      // Keep the currently displayed version if refreshing the list fails.
    }).finally(() => {
      if (versionRefresh === refresh) versionRefresh = null
    })
  }

  function chooseControls(target, version) {
    optionsFor(target.revision)
    tablist.hidden = false
    for (const kind of Object.keys(labels)) {
      const tab = $(tabs[kind])
      tab.hidden = !version.documents.some(doc => doc.kind === kind)
      tab.setAttribute('aria-selected', String(target.kind === kind))
      tab.tabIndex = target.kind === kind ? 0 : -1
    }
    pane.setAttribute('role', 'tabpanel')
    pane.setAttribute('aria-labelledby', tabs[target.kind])
    const other = version.documents.find(doc => doc.kind !== target.kind)
    next.hidden = !other
    next.textContent = other ? (other.kind === 'spec' ? t('‹ Especificação') : t('Ver plano ›')) : ''
    next.dataset.kind = other?.kind ?? ''
  }

  function decisionView(decision) {
    if (!decision || !(decision.question || decision.label)) return
    const detail = textNode('details', '', 'readerDecision')
    detail.append(textNode('summary', t('Decisão desta versão')), textNode('p', decision.question || decision.label))
    if (typeof decision.result === 'string') detail.append(textNode('p', decision.result))
    if (typeof decision.origin === 'string') detail.append(textNode('p', t('Origem: {origin}', { origin: decision.origin })))
    body.append(detail)
  }

  async function render(current, signal) {
    const { data, metadata, sourceTop, renderedTop } = current
    let result
    if (source) {
      const raw = textNode('pre', data.body, 'readerSource')
      result = { content: raw, headings: [] }
    } else result = await renderMarkdown(data.body, signal)
    signal.throwIfAborted()
    headings = result.headings
    const hasTitle = result.content.firstElementChild?.tagName === 'H1'
    const content = textNode('div', '', 'readerRendered')
    content.append(result.content)
    body.replaceChildren(...(hasTitle ? [content] : [textNode('h1', metadata.title), content]))
    decisionView(data.decision)
    summary.replaceChildren(new Option(t('Sumário'), ''), new Option(t('Início'), 'top'))
    if (!source) {
      const options = document.createDocumentFragment()
      headings.forEach(({ level, node }, i) => options.append(new Option('  '.repeat(level - 1) + node.textContent, String(i))))
      summary.append(options)
    }
    summary.hidden = source
    $('documentSource').hidden = false
    $('documentSource').setAttribute('aria-pressed', String(source))
    body.hidden = false
    status.textContent = ''
    $('documentControls').hidden = $('documentBottom').hidden = progress.hidden = false
    discussion.display({ target: current.target, content: source ? null : content,
      headings, markdown: data.body, signal })
    pane.scrollTop = source ? sourceTop : renderedTop
    current.ready = true
    updateProgress()
  }

  function clearReading(message) {
    discussion.clear()
    root.setAttribute('aria-busy', 'true')
    loaded = null
    $('documentControls').hidden = $('documentBottom').hidden = progress.hidden = true
    $('documentRetry').hidden = true
    body.hidden = true
    body.replaceChildren()
    status.textContent = message
  }

  function show(focus = false) {
    if (root.hidden) {
      opener = document.activeElement
      root.hidden = false
      document.body.classList.add('reading')
      onOpen?.()
    }
    if (focus) pane.focus({ preventScroll: true })
  }

  async function open(target, { fresh = false, focus = false, remember = true } = {}) {
    if (!bound(target)) return
    savePosition()
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    intent = { target, fresh, focus, remember }
    paused = false
    source = false
    if (fresh) index = null
    show(focus)
    if (!index) {
      versionSelect.hidden = tablist.hidden = true
      $('documentDemand').textContent = t('Documentos')
      pane.removeAttribute('role')
      pane.removeAttribute('aria-labelledby')
    }
    clearReading(t('Carregando documento…'))
    try {
      if (!index) {
        const first = await readIndex(target, signal)
        signal.throwIfAborted()
        index = first
      }
      $('documentDemand').textContent = index.title
      if (!index.versions.length && !target.revision) {
        status.textContent = t('Esta demanda não tem documentos versionados. Consulte o resumo original no Fluxo.')
        void saveView(scopeOf(target))
        return
      }
      const pick = target.revision ? null : await stored(selectionKey(target))
      signal.throwIfAborted()
      const wanted = target.revision ?? pick?.revision
      if (positive(wanted) && wanted < Number.MAX_SAFE_INTEGER && index.nextBefore &&
          !index.versions.some(v => v.revision === wanted)) {
        const page = await readIndex(target, signal, wanted + 1)
        signal.throwIfAborted()
        mergeIndex(page, false)
      }
      const version = target.revision ? index.versions.find(v => v.revision === target.revision) :
        index.versions.find(v => v.revision === pick?.revision) ?? index.versions[0]
      const kind = target.kind ?? (version?.documents.some(doc => doc.kind === pick?.kind) ? pick.kind :
        version?.documents.find(doc => doc.kind === 'spec')?.kind ?? version?.documents[0].kind)
      const doc = version?.documents.find(row => row.kind === kind)
      if (!doc) throw new Error('context')
      target = documentOf(target, version.revision, kind)
      intent = { target, focus, remember }
      chooseControls(target, version)
      await positionWrite
      const [data, top] = await Promise.all([
        request('documentRead', target, signal), stored(positionKey(target)),
      ])
      signal.throwIfAborted()
      await ensureContent(data, target, doc, signal)
      signal.throwIfAborted()
      loaded = { target, data, metadata: doc, renderedTop: validTop(top?.rendered), sourceTop: validTop(top?.source) }
      await render(loaded, signal)
      signal.throwIfAborted()
      if (remember) {
        void write(selectionKey(target), { revision: target.revision, kind })
        void saveView(target)
      }
    } catch (error) {
      if (signal.aborted) return
      status.textContent = errorMessage(error) + ' ' + t('Você também pode abrir Documentos pela demanda no Fluxo.')
      $('documentRetry').hidden = false
    } finally {
      if (!signal.aborted) root.removeAttribute('aria-busy')
    }
  }

  function validTop(value) {
    return Number.isFinite(value) && value >= 0 ? value : 0
  }
  function local(target, focus = false) {
    localCount++
    void open(target, { focus, fresh: !target.revision })
  }
  function switchKind(kind, focus = false) {
    if (!intent?.target?.revision || intent.target.kind === kind || !Object.hasOwn(labels, kind)) return
    local(documentOf(intent.target, intent.target.revision, kind), focus)
  }
  function exit() {
    if (root.hidden) return
    localCount++
    savePosition()
    controller?.abort()
    discussion.clear()
    root.hidden = true
    document.body.classList.remove('reading')
    paused = false
    intent = index = loaded = null
    body.replaceChildren()
    void saveView(null)
    onClose?.()
    ;(opener?.isConnected && !opener.closest('[hidden]') ? opener : $('flowTab')).focus({ preventScroll: true })
  }
  $('documentExit').onclick = exit
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') exit()
  })
  for (const [kind, id] of Object.entries(tabs)) $(id).onclick = () => switchKind(kind)
  tablist.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !intent) return
    const buttons = Object.entries(tabs).filter(([, id]) => !$(id).hidden)
    const current = buttons.findIndex(([kind]) => kind === intent.target.kind)
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const [kind, id] = buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (current + offset + buttons.length) % buttons.length] ?? []
    if (id) {
      event.preventDefault()
      switchKind(kind)
      $(id).focus()
    }
  })
  versionSelect.onchange = () => {
    if (versionSelect.value === 'earlier' && index?.nextBefore && intent?.target?.revision) {
      const { target } = intent
      versionSelect.value = String(target.revision)
      if (historyLoading) return
      const { signal } = controller
      const task = readIndex(target, signal, index.nextBefore)
      historyLoading = task
      void task.then(page => {
        if (signal.aborted) return
        mergeIndex(page, true)
        optionsFor(target.revision)
      }).catch(error => {
        if (!signal.aborted) status.textContent = errorMessage(error)
      }).finally(() => {
        if (historyLoading === task) historyLoading = null
      })
      return
    }
    const version = index?.versions.find(v => v.revision === Number(versionSelect.value))
    if (!version || !intent) return
    const kind = version.documents.find(doc => doc.kind === intent.target.kind)?.kind ??
      version.documents.find(doc => doc.kind === 'spec')?.kind ?? version.documents[0].kind
    local(documentOf(intent.target, version.revision, kind))
  }
  next.onclick = () => switchKind(next.dataset.kind, true)
  summary.onchange = () => {
    const node = headings?.[Number(summary.value)]?.node
    if (summary.value === 'top') pane.scrollTop = 0
    else if (summary.value && node) {
      node.scrollIntoView({ block: 'start' })
      node.focus({ preventScroll: true })
    }
    summary.value = ''
  }
  $('documentSize').onclick = () => {
    const large = root.classList.toggle('readerLarge')
    $('documentSize').setAttribute('aria-pressed', String(large))
    $('documentSize').textContent = large ? 'A−' : 'A+'
    updateProgress()
  }
  $('documentSource').onclick = () => {
    if (!loaded?.ready || !controller || controller.signal.aborted) return
    savePosition()
    const current = loaded
    if (source) current.sourceTop = pane.scrollTop
    else current.renderedTop = pane.scrollTop
    source = !source
    current.ready = false
    void render(current, controller.signal).catch(error => {
      if (error.name !== 'AbortError' && loaded === current) {
        status.textContent = errorMessage(error)
        $('documentRetry').hidden = false
      }
    })
  }
  $('documentRetry').onclick = () => {
    if (intent) void open(intent.target, { ...intent, fresh: true, focus: true })
  }

  function receive(target) {
    if (!boundDocument(target) || !positive(target.sequence)) return
    if (starting) {
      if (!queued || target.sequence > queued.sequence) queued = target
      return
    }
    if (target.sequence <= lastSequence) return
    lastSequence = target.sequence
    if (target.decisionId && onDecision) {
      exit()
      void saveView(null)
      onDecision(target)
      return
    }
    void saveView(documentOf(target, target.revision, target.kind))
    if (document.hidden) {
      savePosition()
      controller?.abort()
      intent = { target, fresh: true, focus: true }
      paused = true
    } else void open(target, { fresh: true, focus: true })
  }
  async function synchronize() {
    const count = localCount
    try {
      const target = await request('documentNavigation')
      if (count === localCount) receive(target)
    } catch {
      // Manual entry from the Flow also works when the host drops navigation.
    }
  }
  function pause() {
    savePosition()
    if (controller && !controller.signal.aborted && intent && !loaded?.ready) {
      paused = true
      controller.abort()
    }
  }
  function resume() {
    if (paused && intent) void open(intent.target, intent)
    if (!starting) void synchronize()
  }
  orca.plugin.on?.('documentNavigate', receive)
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume())
  window.addEventListener('pagehide', pause)
  window.addEventListener('pageshow', event => { if (event.persisted) resume() })
  void Promise.all([stored(checkpoint), request('documentNavigation').catch(() => null)]).then(([saved, navigation]) => {
    receive(navigation)
    starting = false
    if (positive(saved?.sequence)) lastSequence = saved.sequence
    if (queued?.sequence > lastSequence) receive(queued)
    else if (!localCount && bound(saved?.target)) void open(saved.target, { fresh: true })
    queued = null
  })
  return { manual: target => local(scopeOf(target), true), get visible() { return !root.hidden } }
}
