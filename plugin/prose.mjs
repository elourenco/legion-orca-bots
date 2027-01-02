// Texto livre de quem trabalhou numa etapa. Ele costuma chegar em um bloco só: aqui vira parágrafos e
// listas, com destaque para o que é código (arquivo, caminho, revisão) e para os critérios citados.
// Não é Markdown inteiro e nada é interpretado como HTML: o texto é escapado antes de qualquer marca.
import { esc } from './ui.mjs'

// Nome de pasta ou de arquivo. O texto já chega escapado: <ID> é um marcador de quem escreveu o caminho.
const part = '(?:[\\w@.-]|&lt;[^&\\s/]{1,40}&gt;)'
const extensions = 'md|json|ya?ml|m?js|cjs|jsx|tsx?|s?css|html?|py|sh|txt|lock|toml|sql|go|rs|rb|java|kt|swift|php|cs|vue|svelte|xml|csv|png|svg'
const tokens = new RegExp([
  'https?:\\/\\/[^\\s<)]+',                                   // 1. endereço: fica como está
  '`([^`\\n]+)`',                                             // 2. código marcado por quem escreveu
  '\\*\\*([^*\\n]+)\\*\\*',                                   // 3. negrito
  '\\bR\\d+(?:\\.\\d+)+\\b',                                  // 4. critério da especificação
  `(?:\\.{0,2}\\/)?(?:${part}+\\/)+(?:${part}*(?:\\w|&gt;))?`,    // 5. caminho ou pasta
  `\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:${extensions})\\b`,         // 6. arquivo
  '\\b(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\\b',   // 7. revisão
].map(source => `(${source})`).join('|'), 'g')

// Um caminho tem extensão, começa por ponto, tem mais de uma barra ou é uma pasta ("docs/"); "e/ou" continua sendo texto.
const looksLikePath = text => /\.\w{1,6}$/.test(text) || /^\.{0,2}\//.test(text) || text.startsWith('.') || text.split('/').length > 2 || /^[\w@.-]{2,}\/$/.test(text)

// Uma linha de texto com os mesmos destaques, para títulos e itens de lista.
export const rich = text => inline(String(text ?? ''))

function inline(text) {
  return esc(text).replace(tokens, (match, url, _marked, code, _strong, bold, criterion, path, file, revision) => {
    if (url) return match
    if (code) return `<code>${code}</code>`
    if (bold) return `<b>${bold}</b>`
    if (criterion) return `<code data-ref>${match}</code>`
    if (path) return looksLikePath(match) ? `<code>${match}</code>` : match
    // Node.js e Next.js são nomes, não arquivos.
    if (file) return /^[A-Z][a-z]+\.js$/.test(match) ? match : `<code>${match}</code>`
    return revision ? `<code>${match}</code>` : match
  })
}

// Sem quebra de linha e longo demais: separa por frase e junta as curtas, para não virar uma lista de pedaços.
function sentences(text) {
  const parts = text.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý"“(\[])/u)
  const blocks = []
  for (const part of parts) {
    const last = blocks.at(-1)
    // "ex. Algo" e "n. 5" não terminam frase.
    if (last !== undefined && (last.length < 180 || /(?:^|\s)\p{L}{1,2}\.$/u.test(last))) blocks[blocks.length - 1] = last + ' ' + part
    else blocks.push(part)
  }
  return blocks
}

const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/
const heading = /^\s*#{1,4}\s+/

export function prose(value) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return ''
  const lines = !text.includes('\n') && text.length > 320 ? sentences(text).flatMap(block => [block, '']) : text.split('\n')
  const html = []
  let paragraph = [], list = null
  const flush = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`)
    if (list) html.push(`<${list.tag}>${list.items.map(item => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`)
    paragraph = []
    list = null
  }
  for (const line of lines) {
    if (!line.trim()) flush()
    else if (bullet.test(line)) {
      const tag = /^\s*\d/.test(line) ? 'ol' : 'ul'
      if (paragraph.length || list && list.tag !== tag) flush()
      list ??= { tag, items: [] }
      list.items.push(line.replace(bullet, ''))
    } else if (heading.test(line)) {
      flush()
      html.push(`<p><b>${inline(line.replace(heading, ''))}</b></p>`)
    } else if (list) list.items[list.items.length - 1] += ' ' + line.trim() // continuação do item
    else paragraph.push(line.trim())
  }
  flush()
  return `<div class="lg-prose">${html.join('')}</div>`
}
