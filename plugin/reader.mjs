import { $, errorMessage, request } from './ui.mjs'
import { renderMarkdown } from './reader-markdown.mjs'
import { mountDiscussion } from './discussion.mjs'
import { mark, t } from './i18n.mjs'
import { contractOf } from './requirements.mjs'
import { askView, decorateSpec, paintSpec, sealView } from './spec-view.mjs'
import { planView, taskNotes } from './plan-view.mjs'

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

// `tab`: o leitor sozinho em uma aba central, sem seguir os avisos de navegação do painel.
export function mountReader({ onOpen, onClose, onDecision, tab = false }) {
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
  // O andamento dos critérios na versão vigente, o critério a mostrar e o que acabou de nascer.
  let proof = null, focusId = '', fresh = '', answering = false
  // As tarefas do plano, com o estado de cada uma, e a decisão que espera a pessoa nesta versão.
  let plan = null, decision = null
  const decide = $('documentDecision')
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
  const saveView = target => tab ? undefined : write(checkpoint, { sequence: lastSequence, target })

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
    const contract = !source && current.target.kind === 'spec' ? contractOf(data.body) : null
    decorateSpec(content, contract)
    current.contract = contract
    current.content = content
    body.replaceChildren(...(hasTitle ? [content] : [textNode('h1', metadata.title), content]))
    showProof()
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
    if (contract) reveal()
    showPlan()
    showDecision()
    void readProof()
    updateProgress()
  }

  // No plano, a lista de tarefas fica acima do texto e cada item numerado ganha o estado. Nada entra no
  // texto do documento: os comentários guardam posições nele.
  function showPlan() {
    const shown = body.querySelector(':scope > .pl-host')
    const current = loaded?.ready !== false && loaded?.target.kind === 'plan' && !source && plan?.revision === loaded.target.revision ? plan : null
    if (!current || !loaded.content?.isConnected) return shown?.remove()
    const html = planView(current)
    const host = shown ?? textNode('div', '', 'pl-host')
    if (host.dataset.html !== html) {
      host.dataset.html = html
      host.innerHTML = html
    }
    if (!shown) {
      host.onclick = event => {
        const row = event.target.closest('[data-task]')
        const item = row && loaded.content.querySelector(`li[data-plan-task="${CSS.escape(row.dataset.task)}"]`)
        if (!item) return
        item.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
        item.dataset.focus = ''
        setTimeout(() => delete item.dataset.focus, 2200)
      }
      loaded.content.before(host)
    }
    // Cada tarefa é o item numerado que começa com o título dela.
    const items = [...loaded.content.querySelectorAll('ol > li')].filter(item => !item.parentElement.closest('li'))
    const key = text => text.replace(/\s+/g, ' ').trim().slice(0, 28).toLocaleLowerCase()
    for (const row of current.rows) {
      const item = items.find(node => !node.dataset.planTask || node.dataset.planTask === row.id ? key(node.textContent).startsWith(key(row.title)) : false)
      if (!item) continue
      item.dataset.planTask = row.id
      item.dataset.state = row.state
      item.dataset.note = t(taskNotes[row.state])
    }
  }

  // A versão que espera a aprovação traz as ações junto da leitura. Quem confirma é o painel.
  function showDecision() {
    const current = loaded?.ready !== false && decision?.revision === loaded?.target.revision ? decision : null
    decide.hidden = !current
    const key = current ? current.id : ''
    if (decide.dataset.key === key) return
    decide.dataset.key = key
    decide.replaceChildren()
    if (!current) return
    const label = textNode('div', '')
    label.append(textNode('small', t('Esperando a sua aprovação')), textNode('b', current.question))
    const adjust = textNode('button', t('Pedir ajustes'), 'lg-secondary'), approve = textNode('button', t('Aprovar'), 'lg-accent')
    const note = textNode('p', '', 'hint')
    note.setAttribute('role', 'status')
    for (const [button, act] of [[adjust, 'adjust'], [approve, 'approve']]) {
      button.type = 'button'
      button.onclick = async () => {
        const target = loaded?.target
        if (!target) return
        if (!tab && onDecision) {
          exit()
          return onDecision({ ...scopeOf(target), decisionId: current.id, act })
        }
        adjust.disabled = approve.disabled = true
        try {
          await request('decide', { ...scopeOf(target), decisionId: current.id, act })
          note.textContent = t('Confirme no painel do Legion, ao lado.')
        } catch (error) {
          note.textContent = errorMessage(error)
        } finally {
          adjust.disabled = approve.disabled = false
        }
      }
    }
    decide.append(label, adjust, approve, note)
  }

  const newest = () => loaded && proof && proof.revision === loaded.target.revision
  // Dúvida e selo ficam fora do texto do documento, para não mexer nas posições dos comentários.
  function showProof() {
    if (!loaded?.contract || source || !loaded.content?.isConnected) return
    const known = newest()
    paintSpec(loaded.content, known ? proof : null)
    const question = known && proof.answerable ? loaded.contract.questions.find(row => row.answer === undefined) : null
    loaded.content.classList.toggle('sp-asking', Boolean(question))
    const wanted = question ? 'ask-' + question.id : known && proof.total && proof.proven === proof.total ? 'seal' : ''
    const shown = body.querySelector(':scope > :is(.sp-ask, .sp-seal)')
    if ((shown?.dataset.key ?? '') === wanted) return
    shown?.remove()
    if (!wanted) return
    const card = textNode('section', '', question ? 'sp-ask' : 'sp-seal')
    card.dataset.key = wanted
    if (question) {
      card.innerHTML = askView(question, loaded.contract.questions.filter(row => row.answer === undefined).length)
      card.onclick = event => {
        const button = event.target.closest('[data-choice]')
        if (button) void answer(question, Number(button.dataset.choice), button)
      }
    } else card.innerHTML = sealView(proof.saved)
    body.prepend(card)
  }
  function reveal() {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (fresh) {
      const item = loaded.content.querySelector(`[data-criterion="${CSS.escape(fresh)}"]`)
      if (item) item.dataset.fresh = ''
      focusId ||= fresh
      fresh = ''
    }
    if (!focusId) return
    const id = focusId
    focusId = ''
    if (id.startsWith('Q')) { pane.scrollTop = 0; return }
    const item = loaded.content.querySelector(`[data-criterion="${CSS.escape(id)}"]`)
    if (!item) return
    item.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
    item.dataset.focus = ''
    setTimeout(() => delete item.dataset.focus, 2200)
  }
  async function readProof() {
    const target = loaded?.target
    if (!target || root.hidden || document.hidden) return
    const next = await request('coverage', scopeOf(target)).catch(() => null)
    if (loaded?.target !== target || !loaded.ready || next?.proof === undefined) return
    const before = proof
    proof = next.proof && { ...next.proof, version: next.version }
    plan = next.plan ?? null
    decision = next.decision ?? null
    showPlan()
    showDecision()
    // Quem lê a versão vigente passa para a nova assim que ela sai.
    if (proof && proof.revision > target.revision && (!before || before.revision === target.revision) && !source && !answering) {
      if (before) return local({ ...scopeOf(target), revision: proof.revision, kind: target.kind }, false, true)
    }
    showProof()
  }
  async function answer(question, choice, button) {
    if (answering || !newest()) return
    const { target } = loaded
    answering = true
    const buttons = [...button.parentElement.children]
    for (const item of buttons) item.disabled = true
    button.dataset.picked = ''
    status.textContent = ''
    try {
      const result = await request('answerSpec', { ...scopeOf(target), version: proof.version, revision: target.revision,
        questionId: question.id, choice, confirmed: true, requestId: crypto.randomUUID() })
      fresh = question.options[choice].criterion?.id ?? ''
      if (loaded?.target === target) local({ ...scopeOf(target), revision: result.revision, kind: 'spec' }, false, true)
    } catch (error) {
      if (loaded?.target !== target) return
      status.textContent = errorMessage(error)
      for (const item of buttons) item.disabled = false
      delete button.dataset.picked
      void readProof()
    } finally {
      answering = false
    }
  }
  // Só consulta enquanto há o que mudar: entrega aberta e versão vigente. Na aba, o aviso de mudança basta para o resto.
  const unsettled = () => (loaded.contract && (!proof || (!proof.done && newest() && (proof.working || !tab)))) ||
    (plan && !plan.closed && plan.revision === loaded.target.revision && (plan.working || !tab)) || (decision && !tab)
  const watching = () => loaded?.ready && !source && !root.hidden && !document.hidden && unsettled()
  const proofTimer = setInterval(() => { if (watching()) void readProof() }, 4000)
  proofTimer.unref?.()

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
    if (loaded && loaded.target.jobId !== target.jobId) proof = plan = decision = null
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
      const pick = target.revision || focusId || target.kind ? null : await stored(selectionKey(target))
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
      const has = kind => version?.documents.some(doc => doc.kind === kind)
      // Um atalho pede o tipo sem fixar a versão: se a vigente não tem plano, abre a especificação.
      const kind = target.kind && (target.revision || has(target.kind)) ? target.kind : has(pick?.kind) ? pick.kind :
        version?.documents.find(doc => doc.kind === 'spec')?.kind ?? version?.documents[0].kind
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
  function local(target, focus = false, fresh = !target.revision) {
    localCount++
    void open(target, { focus, fresh })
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
    intent = index = loaded = proof = plan = decision = null
    showDecision()
    body.replaceChildren()
    void saveView(null)
    onClose?.()
    ;(opener?.isConnected && !opener.closest('[hidden]') ? opener : $('flowTab')).focus({ preventScroll: true })
  }
  $('documentExit').onclick = exit
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !tab) exit()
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
    if (tab || !boundDocument(target) || !positive(target.sequence)) return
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
    if (tab) return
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
  if (tab) starting = false
  else void Promise.all([stored(checkpoint), request('documentNavigation').catch(() => null)]).then(([saved, navigation]) => {
    receive(navigation)
    starting = false
    if (positive(saved?.sequence)) lastSequence = saved.sequence
    if (queued?.sequence > lastSequence) receive(queued)
    else if (!localCount && bound(saved?.target)) void open(saved.target, { fresh: true })
    queued = null
  })
  // No painel, o aviso de mudança já tem dono: ali o leitor confere a cada quatro segundos.
  if (tab) orca.plugin.on?.('changed', () => { if (loaded?.ready && !source) void readProof() })
  return { manual(target) {
    focusId = typeof target.focus === 'string' ? target.focus : ''
    // Com um critério ou um documento pedido, vale a versão vigente, não a última leitura.
    local({ ...scopeOf(target), ...(!focusId && Object.hasOwn(labels, target.kind) ? { kind: target.kind } : {}) }, !tab)
  }, get visible() { return !root.hidden } }
}
