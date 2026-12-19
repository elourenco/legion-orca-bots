// The renderer only creates passive elements. URLs, HTML and image destinations
// stay as text; no untrusted element names, attributes or HTML are inserted.
function inline(target, text, element) {
  const tokens = /(`{1,3})([^`\n]{1,4096})\1|(!?)\[([^\[\]\n]{1,1024})\]\(([^()\n]{1,2048})\)|\*\*([^*\n]{1,4096})\*\*|\*([^*\n]{1,4096})\*/g
  let start = 0
  for (const match of text.matchAll(tokens)) {
    if (start < match.index) target.append(text.slice(start, match.index))
    if (match[1]) target.append(element('code', match[2]))
    else if (match[4]) target.append(match[4] + ' (' + match[5] + ')')
    else target.append(element(match[6] ? 'strong' : 'em', match[6] ?? match[7]))
    start = match.index + match[0].length
  }
  if (start < text.length) target.append(text.slice(start))
  return target
}

const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/
const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*(?:[ \t]+#+[ \t]*)?$/
const item = /^( {0,24})([-+*]|\d{1,9}[.)])[ \t]+(.+)$/
const quote = /^ {0,3}>[ \t]?(.*)$/
const separator = /^ {0,3}(?:-{3,}|_{3,}|\*{3,})[ \t]*$/
const setext = /^ {0,3}(=+|-+)[ \t]*$/
const rows = text => text.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
const isDivider = text => rows(text).every(cell => /^:?-{3,}:?$/.test(cell))
const isClosing = (line, marker) => {
  const text = line.trim()
  return text.length >= marker.length && text[0] === marker[0] &&
    (marker[0] === '`' ? /^`+$/.test(text) : /^~+$/.test(text))
}

async function parseMarkdown(markdown, signal, element, content) {
  const headings = []
  const lines = markdown.split(/\r\n?|\n/)
  let i = 0
  const cooperate = async () => {
    signal?.throwIfAborted()
    await new Promise(resolve => setTimeout(resolve, 0))
    signal?.throwIfAborted()
  }
  function addHeading(level, text) {
    const node = inline(element('h' + level), text, element)
    node.tabIndex = -1
    headings.push({ level, node })
    appendBlock(node)
  }
  let hasBlock = false
  function appendBlock(node) {
    if (hasBlock) content.append('\n')
    content.append(node)
    hasBlock = true
  }
  signal?.throwIfAborted()
  while (i < lines.length) {
    if (i && i % 192 === 0) await cooperate()
    const line = lines[i++]
    if (!line.trim()) continue
    const marker = line.match(fence)?.[1]
    if (marker) {
      const start = i
      while (i < lines.length && !isClosing(lines[i], marker)) {
        if (++i % 192 === 0) await cooperate()
      }
      const pre = element('pre')
      pre.append(element('code', lines.slice(start, i).join('\n')))
      appendBlock(pre)
      i++
    } else if (heading.test(line)) {
      const [, level, title] = line.match(heading)
      addHeading(level.length, title)
    } else if (line.includes('|') && isDivider(lines[i] ?? '')) {
      const header = rows(line)
      const wrap = element('div')
      const table = element('table')
      const headGroup = element('thead')
      const head = element('tr')
      headGroup.append(head)
      table.append(headGroup)
      wrap.className = 'readerTable'
      wrap.append(table)
      header.forEach((text, column) => {
        if (column) head.append('\t')
        const th = inline(element('th'), text, element)
        th.scope = 'col'
        head.append(th)
      })
      const body = element('tbody')
      table.append('\n', body)
      i++
      let hasRows = false
      while (i < lines.length && lines[i].includes('|') && !lines[i].match(fence)) {
        const row = element('tr')
        if (hasRows) body.append('\n')
        body.append(row)
        hasRows = true
        for (const [column, text] of rows(lines[i++]).entries()) {
          if (column) row.append('\t')
          row.append(inline(element('td'), text, element))
        }
        if (i % 192 === 0) await cooperate()
      }
      appendBlock(wrap)
    } else if (setext.test(lines[i] ?? '') && !separator.test(line) && !item.test(line) && !quote.test(line)) {
      addHeading(lines[i++].trimStart()[0] === '=' ? 1 : 2, line.trim())
    } else if (separator.test(line)) {
      appendBlock(element('hr'))
    } else if (item.test(line)) {
      const levels = []
      i--
      for (; i < lines.length; i++) {
        const match = lines[i].match(item)
        if (!match) break
        const [, spaces, bullet, text] = match
        const indent = spaces.length
        const ordered = /^\d/.test(bullet)
        while (levels.at(-1)?.indent > indent) levels.pop()
        if (levels.at(-1)?.indent === indent && levels.at(-1).ordered !== ordered) levels.pop()
        if (levels.at(-1)?.indent !== indent) {
          const list = element(ordered ? 'ol' : 'ul')
          if (ordered) list.start = Number.parseInt(bullet, 10)
          const parent = levels.at(-1)?.item
          if (parent) parent.append('\n', list)
          else appendBlock(list)
          levels.push({ indent, ordered, list })
        }
        const level = levels.at(-1)
        if (level.item) level.list.append('\n')
        level.item = inline(element('li'), text, element)
        level.list.append(level.item)
        if (i && i % 192 === 0) await cooperate()
      }
    } else if (quote.test(line)) {
      const container = element('blockquote')
      i--
      let hasRows = false
      for (; i < lines.length; i++) {
        const match = lines[i].match(quote)
        if (!match) break
        if (hasRows) container.append('\n')
        container.append(inline(element('p'), match[1], element))
        hasRows = true
        if (i && i % 192 === 0) await cooperate()
      }
      appendBlock(container)
    } else {
      const start = i - 1
      while (i < lines.length && lines[i].trim() && !fence.test(lines[i]) &&
        !heading.test(lines[i]) && !item.test(lines[i]) && !quote.test(lines[i]) && !separator.test(lines[i]) &&
        !(lines[i].includes('|') && isDivider(lines[i + 1] ?? '')) && !setext.test(lines[i + 1] ?? '')) {
        if (++i % 192 === 0) await cooperate()
      }
      appendBlock(inline(element('p'), lines.slice(start, i).join('\n'), element))
    }
  }
  signal?.throwIfAborted()
  return { content, headings }
}

export function renderMarkdown(markdown, signal) {
  return parseMarkdown(markdown, signal, (tag, text) => {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    return node
  }, document.createDocumentFragment())
}

// Use the same parser on the worker and in the WebView. Offsets are UTF-16
// positions in the contents of the rendered Markdown wrapper.
export async function projectMarkdown(markdown, signal) {
  const node = (_tag, text) => ({
    children: text === undefined ? [] : [text],
    append(...children) { this.children.push(...children) },
  })
  const { content, headings } = await parseMarkdown(markdown, signal, node, node())
  const byNode = new Map(headings.map(({ level, node }) => [node, { level }]))
  const parts = []
  let position = 0
  function walk(item) {
    if (typeof item === 'string') {
      parts.push(item)
      position += item.length
      return
    }
    const heading = byNode.get(item)
    const start = parts.length
    if (heading) heading.offset = position
    for (const child of item.children) walk(child)
    if (heading) heading.section = parts.slice(start).join('')
  }
  walk(content)
  signal?.throwIfAborted()
  return { text: parts.join(''), headings: [...byNode.values()] }
}
