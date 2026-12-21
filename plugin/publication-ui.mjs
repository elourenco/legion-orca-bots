import { esc, patchView } from './ui.mjs'
import { renderMarkdown } from './reader-markdown.mjs'
import { mark, t, tn } from './i18n.mjs'

const stages = [
  ['review', mark('Revisão de código')],
  ['commit', mark('Commits')],
  ['push', mark('Push')],
  ['pr', mark('Pull requests')],
  ['done', mark('Concluída')],
]
const titles = Object.fromEntries(stages)
const key = (repo, path) => JSON.stringify([repo, path])
const fields = (publication) => publication.repos.flatMap(target => target.files.map(file => ({
  ...file, repo: target.repo, key: key(target.repo, file.path),
})))
const button = (text, action, options = '') =>
  `<button type="button" class="lg-secondary" data-pub="${action}" ${options}>${text}</button>`
const primary = (text, action, disabled = false) =>
  `<button type="button" class="lg-accent" data-pub="${action}" ${disabled ? 'disabled' : ''}>${text}</button>`

export function publicationReady(publication) {
  if (publication?.phase !== 'review') return false
  const witnessed = new Set(publication.seen.map(item => key(item.repo, item.path)))
  const files = fields(publication)
  return files.length > 0 && files.every(file => witnessed.has(file.key))
}

function timeline(phase) {
  const current = stages.findIndex(([id]) => id === phase)
  return `<ol class="lg-pub-timeline" aria-label="${esc(t('Progresso da entrega'))}">${stages.map(([id, label], index) =>
    `<li ${id === phase ? 'aria-current="step"' : ''} data-complete="${index < current || phase === 'done'}"><span>${index < current || phase === 'done' ? '✓' : index + 1}</span>${esc(t(label))}</li>`).join('')}</ol>`
}

function fileList(files, seen, selected) {
  let lastRepo = ''
  return `<div class="lg-pub-files" aria-label="${esc(t('Arquivos alterados'))}">${files.map((file, index) => {
    const heading = lastRepo !== file.repo ? `<strong>${esc(file.repo)}</strong>` : ''
    lastRepo = file.repo
    return heading + button(`<span aria-hidden="true">${seen.has(file.key) ? '✓' : '○'}</span><span>${esc(file.path)}</span>`,
      'file', `data-index="${index}" aria-pressed="${selected === file.key}"`)
  }).join('')}</div>`
}

function diffView(file, comments, nativeDiff, archived) {
  if (!file) return `<p class="hint">${esc(t('Nenhum arquivo alterado na revisão.'))}</p>`
  let nextLine = 0
  const rows = String(file.diff ?? '').split('\n').map(text => {
    const hunk = /^@@ .* \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) nextLine = Number(hunk[1])
    const del = text.startsWith('-') && !text.startsWith('--- ')
    const add = text.startsWith('+') && !text.startsWith('+++ ')
    const displayLine = nextLine && (add || text.startsWith(' ')) ? nextLine++ : 0
    return { text, tone: add ? 'add' : del ? 'del' : hunk ? 'hunk' : '', displayLine }
  })
  const diff = rows.length > 2500
    ? `<pre tabindex="0">${esc(file.diff)}</pre>`
    : rows.map(row => `<div class="lg-pub-row" data-tone="${row.tone}">
        ${row.displayLine && !archived ? button(row.displayLine, 'line', `data-line="${row.displayLine}" aria-label="${esc(t('Comentar na linha {line}', { line: row.displayLine }))}"`) : '<span class="lg-pub-line" aria-hidden="true">'+(row.displayLine || '')+'</span>'}
        <code>${esc(row.text)}</code></div>`).join('')
  const threads = comments.filter(item => item.repo === file.repo && item.path === file.path)
  return `<section class="lg-pub-code" data-key="${esc(file.key)}">
    <div class="lg-pub-filehead"><div><strong>${esc(file.path)}</strong><small>${esc(file.repo)}</small></div>
      ${nativeDiff ? button(esc(t('Diff local no Orca')), 'diff', `title="${esc(t('Abre as alterações locais da worktree. O diff consolidado está nesta revisão.'))}"`) : ''}
    </div>
    <div class="lg-pub-diff" aria-label="${esc(t('Diff da revisão'))}" data-key="diff">${file.diff ? diff : `<p class="hint">${esc(t('Diff textual indisponível.'))}</p>`}</div>
    <div aria-label="${esc(t('Comentários'))}">${threads.map(thread => `<article class="lg-pub-comment">
      <strong>${esc(t('Linha {line}', { line: thread.line }))}</strong><p>${esc(thread.text)}</p></article>`).join('')}</div>
  </section>`
}

function review(job, selected, nativeDiff, roundIndex) {
  const { publication } = job
  const rounds = job.reviewRounds ?? []
  const archived = rounds[roundIndex]
  const files = archived ? archived.files.map(file => ({ ...file, key: key(file.repo, file.path) })) : fields(publication)
  const findings = (job.nodes ?? []).filter(node => ['review', 'qa'].includes(node.type) && node.result?.summary)
  const active = files.find(file => file.key === selected) ?? files[0]
  const seen = new Set(publication.seen.map(item => key(item.repo, item.path)))
  const count = files.filter(file => seen.has(file.key)).length
  return `<div class="lg-pub-review">
    <header class="lg-pub-heading"><div><h2>${esc(t('Revisão de código'))}</h2><p>${archived ? esc(t('Rodada arquivada · {revision}', { revision: archived.revision })) : esc(tn(files.length, '{seen} de {n} arquivo visto', '{seen} de {n} arquivos vistos', { seen: count }))}</p></div>
      ${active && !archived ? button(esc(seen.has(active.key) ? t('Desmarcar visto') : t('Marcar como visto')), 'seen') : ''}
    </header>
    ${rounds.length ? `<label>${esc(t('Rodada'))}<select data-round><option value="-1">${esc(t('Revisão atual'))}</option>
      ${rounds.map((round, index) => `<option value="${index}" ${index === roundIndex ? 'selected' : ''}>${esc(t('Rodada {n} · {revision}', { n: index + 1, revision: round.revision }))}</option>`).join('')}
      </select></label>` : ''}
    ${archived?.note ? `<p class="lg-pub-comment">${esc(archived.note)}</p>` : ''}
    ${!archived && findings.length ? `<details class="lg-pub-findings"><summary>${esc(t('Pareceres da revisão independente e QA'))}</summary>
      ${findings.map(node => `<article><strong>${node.type === 'qa' ? 'QA' : esc(t('Reviewer'))}${node.repo ? ' · ' + esc(node.repo) : ''}</strong><p>${esc(node.result.summary)}</p></article>`).join('')}
      </details>` : ''}
    <div class="lg-pub-review-grid">${fileList(files, archived ? new Set() : seen, active?.key)}${diffView(active, archived?.comments ?? publication.comments, !archived && nativeDiff, Boolean(archived))}</div>
    ${archived ? '' : `<footer class="lg-pub-actions">${button(esc(t('Pedir ajustes')), 'adjust')}
      ${primary(esc(t('Aprovar revisão')), 'approve', !publicationReady(publication))}</footer>`}
  </div>`
}

const identity = target => `<div class="lg-pub-identity"><strong>${esc(target.repo)}</strong>
  <code>${esc(target.branch)} → ${esc(target.base)}</code></div>`
const isCommitted = target => Boolean(target.committed)
const isPushed = target => Boolean(target.pushed)

function commit(publication, drafts, mode) {
  return `<h2>${esc(t('Organizar commits'))}</h2>
    <div class="lg-pub-mode" role="group" aria-label="${esc(t('Estratégia de commits'))}">
      ${button(esc(t('Por unidade funcional')), 'grouped', `aria-pressed="${mode === 'grouped'}"`)}
      ${button(esc(t('Um commit por repositório')), 'single', `aria-pressed="${mode === 'single'}"`)}
    </div>
    ${publication.repos.map((target, index) => `<section class="lg-pub-card">${identity(target)}
      ${isCommitted(target) ? `<p class="lg-pub-success">${esc(t('✓ Commit confirmado'))}</p>` :
      (drafts.get(target.repo)?.length ? drafts.get(target.repo) : []).map((group, number) => `<label>${esc(t('Mensagem do commit'))}
        <input data-field="message" data-repo="${index}" data-group="${number}" value="${esc(group.message)}">
        <small>${esc(group.paths.join(' · '))}</small></label>`).join('')}
      ${!isCommitted(target) && !drafts.get(target.repo)?.length ? `<p>${esc(t('As alterações desta branch já estão commitadas.'))}</p>` : ''}
    </section>`).join('')}
    <footer class="lg-pub-actions">${primary(esc(t('Autorizar commits')), 'commit')}</footer>`
}

function push(publication) {
  return `<h2>${esc(t('Enviar branches'))}</h2>${publication.repos.map(target => `<section class="lg-pub-card">
    ${identity(target)}
    <p>${esc(isPushed(target) ? t('✓ Push confirmado') : t('Aguardando push'))} · <code>${esc(target.pushed?.head ?? target.committed?.head ?? target.head)}</code></p>
    </section>`).join('')}
    <footer class="lg-pub-actions">${primary(esc(t('Autorizar push')), 'push')}</footer>`
}

function pr(publication, drafts) {
  return `<h2>${esc(t('Criar pull requests'))}</h2>${publication.repos.map((target, index) => {
    if (target.receipt) return receipt(target)
    const draft = drafts.get(target.repo)
    if (target.pendingIntent) return `<section class="lg-pub-card">${identity(target)}
      <strong>${esc(target.pr.title)}</strong><p>${esc(t('Criação sem recibo. A próxima autorização consulta o PR existente e só tenta criá-lo de novo se nenhum for encontrado.'))}</p></section>`
    return `<section class="lg-pub-card">${identity(target)}
      <label>${esc(t('Título'))}<input data-field="title" data-repo="${index}" value="${esc(draft.title)}"></label>
      <div class="lg-pub-template">
        <label>${esc(t('Template'))}${target.variants?.length > 1 ? `<select data-template="${index}">${target.variants.map((item,n)=>
          `<option value="${n}" ${draft.template===item.template?'selected':''}>${esc(item.template)}</option>`).join('')}</select>`
          : `<input readonly value="${esc(draft.template || t('Padrão do Legion'))}">`}</label>
        ${button(esc(t('Visualizar')), 'preview', `data-index="${index}"`)}
      </div>
      <label>${esc(t('Resumo'))}<textarea data-field="summary" data-repo="${index}" rows="3">${esc(draft.summary)}</textarea></label>
      <label class="lg-pub-draft"><input type="checkbox" data-field="draft" data-repo="${index}" ${draft.draft ? 'checked' : ''}> ${esc(t('Criar como Draft'))}</label>
    </section>`
  }).join('')}
  <footer class="lg-pub-actions">${primary(esc(t('Autorizar PRs')), 'pr')}</footer>`
}

function receipt(target) {
  let href = ''
  try {
    const url = new URL(target.receipt?.url)
    if (url.protocol === 'https:' && !url.username && !url.password) href = url.href
  } catch {}
  return `<section class="lg-pub-card">${identity(target)}
    <p class="lg-pub-success">${target.receipt?.number ? esc(t('✓ PR #{number} criado', { number: target.receipt.number })) : esc(t('✓ PR criado'))}
      ${href ? button(esc(t('Abrir PR')), 'link', `data-href="${esc(href)}"`) : ''}</p>
    <small>${esc(href)}</small>
  </section>`
}

function done(publication) {
  return `<h2>${esc(t('Entrega concluída'))}</h2><p>${esc(tn(publication.repos.length, '{n} pull request criado.', '{n} pull requests criados.'))}</p>${publication.repos.map(receipt).join('')}`
}

function firstParagraph(body) {
  const match = /^(?:[\s\n]*#{1,6}[^\n]*\n)?(\s*)([^#\s][^\n]*(?:\n(?!#|\s*\n)[^\n]+)*)/.exec(body)
  if (!match) return null
  return { start: match[0].length - match[2].length, text: match[2] }
}

function updateSummary(draft, summary) {
  const previous = draft.summary?.trim()
  if (!summary.trim()) { draft.summary = ''; return }
  const paragraph = firstParagraph(draft.body ?? '')
  const offset = previous ? draft.body?.indexOf(previous) : -1
  const start = offset >= 0 ? offset : paragraph?.start
  const length = offset >= 0 ? previous.length : paragraph?.text.length
  const text = summary.trim().replace(/\s*\n\s*/g, ' ')
  if (start !== undefined) draft.body = draft.body.slice(0, start) + text + draft.body.slice(start + length)
  else draft.body = '## Resumo\n\n' + text + '\n\n' + (draft.body ?? '')
  draft.summary = summary
}

export function mountPublication(element, { getJob, command, nativeDiff = false }) {
  let job = getJob()
  let disposed = false, busy = false, selected = '', mode = 'grouped'
  let error = '', approvalKey = '', previewController, roundIndex = -1
  const commitDrafts = new Map(), prDrafts = new Map()
  const body = document.createElement('section')
  const dialog = document.createElement('dialog')
  body.className = 'lg-publication'
  dialog.className = 'lg-dialog lg-pub-dialog'
  element.replaceChildren(body, dialog)

  function initialize(publication) {
    for (const target of publication.repos) {
      if (!commitDrafts.has(target.repo)) {
        commitDrafts.set(target.repo, (target.groups ?? []).map(group => ({ ...group, paths: [...group.paths] })))
      }
      if ((!prDrafts.has(target.repo) || target.pendingIntent) && target.pr) prDrafts.set(target.repo, { ...target.pr })
    }
  }

  function draw() {
    if (disposed) return
    const publication = job?.publication
    if (!publication) {
      body.textContent = t('A publicação ficará disponível após a revisão independente.')
      return
    }
    initialize(publication)
    const panel = {
      review: () => review(job, selected, nativeDiff, roundIndex),
      commit: () => commit(publication, commitDrafts, mode),
      push: () => push(publication),
      pr: () => pr(publication, prDrafts),
      done: () => done(publication),
    }[publication.phase]
    if (!panel) return
    const message = busy ? t('Aguardando confirmação da operação…') : error || publication.error || ''
    patchView(body, `${timeline(publication.phase)}
      <p class="lg-pub-feedback" role="status" ${message ? '' : 'hidden'}>${esc(message)}</p>
      <div class="lg-pub-page" data-key="${publication.phase}" aria-label="${esc(t(titles[publication.phase]))}" ${busy ? 'inert' : ''}>${panel()}</div>`)
  }

  function update(next = getJob()) {
    const identity = JSON.stringify([next?.id, next?.revision, next?.publication?.repos.map(repo => [repo.repo, repo.tree])])
    if (approvalKey !== identity) {
      approvalKey = identity
      selected = ''
      roundIndex = -1
      commitDrafts.clear()
      prDrafts.clear()
      if (dialog.open) dialog.close()
    } else if (next?.publication?.phase !== job?.publication?.phase && dialog.open) dialog.close()
    job = next
    draw()
  }

  async function execute(action, input, { refresh = true } = {}) {
    if (busy || disposed) return
    busy = true
    error = ''
    draw()
    try {
      const next = await command(action, input)
      if (!disposed && refresh) update(next?.publication ? next : getJob())
    } catch (failure) {
      if (!disposed) {
        error = failure?.message || t('Não foi possível confirmar a operação.')
        if (refresh) update(getJob())
      }
    } finally {
      busy = false
      draw()
    }
  }

  function confirm(title, details, action, input, placeholder = '', required = true) {
    dialog.setAttribute('aria-label', title)
    dialog.innerHTML = `<form><h2>${esc(title)}</h2><p>${esc(details)}</p>${placeholder ?
      `<label>${esc(placeholder)}<textarea name="note" maxlength="2000" rows="5" ${required ? 'required' : ''}></textarea></label>` : ''}
      <footer class="lg-pub-actions">${button(esc(t('Cancelar')), 'close')}<button type="submit" class="lg-accent">${esc(t('Confirmar'))}</button></footer></form>`
    dialog.querySelector('[data-pub=close]').onclick = () => dialog.close()
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault()
      const form = event.currentTarget
      const value = placeholder ? form.elements.note.value.trim() : ''
      if (required && placeholder && !value) return
      dialog.close()
      void execute(action, typeof input === 'function' ? input(value) : input)
    }
    dialog.showModal()
  }

  function showPR(index) {
    const target = job.publication.repos[index]
    const draft = prDrafts.get(target.repo)
    dialog.setAttribute('aria-label','Pull request · '+target.repo)
    dialog.innerHTML = `<article class="lg-pub-preview">
      ${identity(target)}
      <h2></h2>
      <div class="lg-pub-tabs" role="tablist" aria-label="${esc(t('Corpo do PR'))}">
        <button type="button" id="lg-pub-edit-tab" role="tab" aria-controls="lg-pub-edit">${esc(t('Editar'))}</button>
        <button type="button" id="lg-pub-preview-tab" role="tab" aria-controls="lg-pub-preview">${esc(t('Visualizar'))}</button>
      </div>
      <div class="lg-pub-entry" id="lg-pub-edit" role="tabpanel" aria-labelledby="lg-pub-edit-tab" hidden>
        <label>${esc(t('Título do PR'))}<input name="title"></label>
        <label>${esc(t('Conteúdo completo em Markdown'))}<textarea name="body" rows="14" spellcheck="false"></textarea></label>
      </div>
      <section class="lg-pub-markdown" id="lg-pub-preview" role="tabpanel" aria-labelledby="lg-pub-preview-tab" tabindex="0"></section>
      <p role="alert" hidden></p>
      <footer class="lg-pub-actions"><button type="button" class="lg-secondary" data-close>${esc(t('Fechar'))}</button><button type="button" class="lg-accent" data-save disabled>${esc(t('Salvar alterações'))}</button></footer></article>`
    const title = dialog.querySelector('[name=title]'), source = dialog.querySelector('[name=body]')
    const close = dialog.querySelector('[data-close]'), save = dialog.querySelector('[data-save]')
    const edit = dialog.querySelector('#lg-pub-edit'), preview = dialog.querySelector('#lg-pub-preview')
    const tabs = [...dialog.querySelectorAll('[role=tab]')]
    const alert = dialog.querySelector('[role=alert]')
    const heading = dialog.querySelector('h2')
    dialog.setAttribute('aria-label', t('Proposta de pull request'))
    title.value = draft.title
    source.value = draft.body
    const switchTab = async index => {
      previewController?.abort()
      tabs.forEach((tab, i) => {
        tab.setAttribute('aria-selected', String(i === index))
        tab.tabIndex = i === index ? 0 : -1
      })
      heading.textContent = title.value || t('Sem título')
      heading.hidden = index === 0
      edit.hidden = index === 1
      preview.hidden = index === 0
      if (index !== 1) return
      const signal = (previewController = new AbortController()).signal
      try {
        const { content } = await renderMarkdown(source.value, signal)
        if (!signal.aborted) preview.replaceChildren(content)
      } catch {
        if (!signal.aborted) preview.textContent = t('Não foi possível renderizar a prévia.')
      }
    }
    tabs.forEach((tab, index) => {
      tab.onclick = () => void switchTab(index)
      tab.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const other = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index
        void switchTab(other)
        tabs[other].focus()
      }
    })
    title.oninput = source.oninput = () => {
      save.disabled = title.value === draft.title && source.value === draft.body
      close.textContent = save.disabled ? t('Fechar') : t('Cancelar')
      alert.hidden = true
    }
    close.onclick = () => dialog.close()
    save.onclick = async () => {
      save.disabled = true
      const body = source.value, newTitle = title.value.trim()
      const changedBody = body !== draft.body
      const paragraph = changedBody ? firstParagraph(body) : null
      let summary = draft.summary
      if (paragraph) {
        const { content } = await renderMarkdown(paragraph.text)
        summary = content.textContent.trim().replace(/\s+/g, ' ')
      }
      if (!dialog.open || title.value.trim() !== newTitle || source.value !== body) return
      if (!newTitle || !summary?.trim() || (changedBody && !paragraph)) {
        alert.hidden = false
        alert.textContent = t('Preencha o título e o parágrafo inicial do PR.')
        save.disabled = false
        return
      }
      const updated = {...draft,title:newTitle,summary,body}
      source.disabled = title.disabled = close.disabled = true
      try {
        const next = await command('draft',{repo:target.repo,pr:updated})
        if (disposed) return
        Object.assign(draft,updated)
        dialog.close()
        update(next?.publication ? next : getJob())
      } catch (failure) {
        alert.hidden = false
        alert.textContent = failure.message
        save.disabled = false
      } finally {
        source.disabled = title.disabled = close.disabled = false
      }
    }
    dialog.showModal()
    void switchTab(1)
    tabs[1].focus()
  }

  function reviewFiles() {
    const archived = job.reviewRounds?.[roundIndex]
    return archived ? archived.files.map(file => ({ ...file, key: key(file.repo, file.path) })) : fields(job.publication)
  }

  function activeFile() {
    const files = reviewFiles()
    return files.find(file => file.key === selected) ?? files[0]
  }

  body.onclick = event => {
    const control = event.target.closest('[data-pub]')
    if (!control || !body.contains(control) || busy) return
    const action = control.dataset.pub
    const publication = job.publication
    if (action === 'file') {
      selected = reviewFiles()[Number(control.dataset.index)]?.key ?? ''
      draw()
    } else if (action === 'seen' || action === 'line' || action === 'diff') {
      const { repo, path } = activeFile()
      if (action === 'seen') {
        const seen = publication.seen.some(item => item.repo === repo && item.path === path)
        void execute(action, { repo, path, seen: !seen })
      } else if (action === 'diff') void execute(action, { repo, path }, { refresh: false })
      else {
        const line = Number(control.dataset.line)
        confirm(t('Comentar linha {line}', { line }), path, 'comment', text => ({ repo, path, line, text }), t('Comentário'))
      }
    } else if (action === 'adjust') {
      confirm(t('Pedir ajustes'), t('A próxima revisão exige novas marcações de leitura.'), action, note => ({ note }), t('Orientação para os ajustes'), !publication.comments.length)
    } else if (action === 'approve' && publicationReady(publication)) {
      confirm(t('Aprovar revisão'), t('A aprovação vale para esta revisão dos arquivos.'), action, {})
    } else if (action === 'grouped' || action === 'single') {
      mode = action
      for (const target of publication.repos) {
        const groups = target.groups ?? []
        commitDrafts.set(target.repo, mode === 'single' && groups.length ?
          [{ message: groups[0].message, paths: groups.flatMap(group => group.paths) }] :
          groups.map(group => ({ ...group, paths: [...group.paths] })))
      }
      draw()
    } else if (action === 'commit') {
      const repos = publication.repos.filter(target => !isCommitted(target)).map(target => ({
        repo: target.repo, groups: commitDrafts.get(target.repo),
      }))
      if (repos.some(target => target.groups.some(group => !group.message.trim()))) {
        error = t('Preencha a mensagem de cada commit.')
        return draw()
      }
      confirm(t('Autorizar commits'), repos.map(target => target.repo + ' · ' + tn(target.groups.length, '{n} commit', '{n} commits')).join('\n'), 'commit', { repos })
    } else if (action === 'push') {
      confirm(t('Autorizar push'), publication.repos.filter(target => !isPushed(target))
        .map(target => target.repo + ' · ' + target.branch).join('\n'), 'push', {})
    } else if (action === 'preview') showPR(Number(control.dataset.index))
    else if (action === 'pr') {
      const repos = publication.repos.filter(target => !target.receipt).map(target => ({ repo: target.repo, pr: prDrafts.get(target.repo) }))
      if (repos.some(target => !target.pr.title.trim() || !target.pr.summary.trim())) {
        error = t('Preencha o título e o resumo de cada PR.')
        return draw()
      }
      confirm(t('Autorizar abertura dos PRs'),
        repos.map(target => {
          const config = publication.repos.find(repo => repo.repo === target.repo)
          return config.repo + ' · ' + config.branch + ' → ' + config.base + (target.pr.draft ? ' · ' + t('Draft') : '')
        }).join('\n') + '\n' + t('A entrega termina após a confirmação de todos os PRs.'), 'pr', { repos })
    } else if (action === 'link') void execute(action, { url: control.dataset.href }, { refresh: false })
  }
  body.onchange = event => {
    if (event.target.matches('[data-template]')) {
      const field = event.target
      const target = job.publication.repos[Number(field.dataset.template)]
      const draft = prDrafts.get(target.repo)
      const option = target.variants[Number(field.value)]
      field.value = String(target.variants.findIndex(row=>row.template===draft.template))
      dialog.innerHTML = `<form><h2>${esc(t('Trocar template?'))}</h2><p>${esc(t('O título e o resumo serão preservados. As outras seções serão substituídas.'))}</p>
        <footer class="lg-pub-actions">${button(esc(t('Cancelar')),'close')}<button class="lg-accent" type="submit">${esc(t('Trocar template'))}</button></footer></form>`
      dialog.querySelector('[data-pub=close]').onclick=()=>dialog.close()
      dialog.querySelector('form').onsubmit=e=>{
        e.preventDefault()
        const summary = draft.summary
        Object.assign(draft,option)
        updateSummary(draft,summary)
        field.value = String(target.variants.indexOf(option))
        dialog.close()
      }
      dialog.showModal()
      return
    }
    if (!event.target.matches('[data-round]')) return
    roundIndex = Number(event.target.value)
    selected = ''
    draw()
  }
  body.oninput = event => {
    const field = event.target
    const target = job.publication.repos[Number(field.dataset.repo)]
    if (!target) return
    if (field.dataset.field === 'message') commitDrafts.get(target.repo)[Number(field.dataset.group)].message = field.value
    const pr = prDrafts.get(target.repo)
    if (!pr) return
    if (field.dataset.field === 'summary') updateSummary(pr, field.value)
    if (field.dataset.field === 'title') pr.title = field.value
    if (field.dataset.field === 'draft') pr.draft = field.checked
  }
  dialog.onclose = () => previewController?.abort()

  update(job)
  return {
    update,
    destroy() {
      disposed = true
      previewController?.abort()
      if (dialog.open) dialog.close()
      element.replaceChildren()
    },
  }
}
