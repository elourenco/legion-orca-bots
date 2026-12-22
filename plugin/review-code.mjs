// Leitura do código na revisão: cores de sintaxe e o trecho exato que mudou em cada linha.
import { esc } from './ui.mjs'

const words = list => new Set(list.split(' '))
const cKeys = words('abstract as async await boolean break case catch class const continue debugger default delete do else enum export extends extern false final finally float fn for from func function get go if implements import in instanceof int interface internal is let long match mod module mut namespace new nil null number of override package private protected public pub readonly return self set static string struct super switch this throw throws trait true try type typeof undefined union unsafe use using val var virtual void when where while with yield')
const hashKeys = words('and as assert async await begin break case class continue def del do done echo elif else end ensure esac except export False fi finally for from function global if import in is lambda local module next nil None nonlocal not or pass raise require rescue return self set source then True true false null try unless until when while with yield')
const sqlKeys = words('add alter and as asc begin between by cascade case check commit constraint create cross default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null on or order outer primary references returning right rollback select set table then transaction union unique update using values view when where with')
const cLike = { comment: '\\/\\/.*|\\/\\*.*?(?:\\*\\/|$)', keys: cKeys, star: true }
const hash = { comment: '#.*', keys: hashKeys }
const families = {
  js: cLike, mjs: cLike, cjs: cLike, jsx: cLike, ts: cLike, tsx: cLike, mts: cLike, java: cLike, kt: cLike, swift: cLike, go: cLike, rs: cLike,
  c: cLike, h: cLike, cc: cLike, cpp: cLike, hpp: cLike, cs: cLike, php: cLike, dart: cLike, scala: cLike, prisma: cLike, vue: cLike, svelte: cLike,
  css: { comment: '\\/\\*.*?(?:\\*\\/|$)', keys: words('important') , star: true }, scss: cLike, json: { keys: words('true false null') }, jsonc: cLike,
  py: hash, rb: hash, sh: hash, bash: hash, zsh: hash, yml: hash, yaml: hash, toml: hash, tf: hash, sql: { comment: '--.*', keys: sqlKeys, fold: true },
}
const patterns = new Map()

export function tokens(text, path) {
  const family = families[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  if (!family || text.length > 2000) return [[text, '']]
  if (family.star && /^\s*\*(?:\s|\/|$)/.test(text)) return [[text, 'comment']]
  if (!patterns.has(family)) {
    patterns.set(family, new RegExp(`(?<comment>${family.comment ?? '(?!)'})|(?<string>"(?:\\\\.|[^"\\\\])*"?|'(?:\\\\.|[^'\\\\])*'?|\`(?:\\\\.|[^\`\\\\])*\`?)|(?<number>\\b(?:0x[\\da-f]+|\\d[\\d_]*(?:\\.\\d+)?)\\b)|(?<word>[A-Za-z_$][\\w$]*)`, 'gi'))
  }
  const parts = []
  let at = 0
  for (const match of text.matchAll(patterns.get(family))) {
    if (match.index > at) parts.push([text.slice(at, match.index), ''])
    at = match.index + match[0].length
    const { comment, string, number, word } = match.groups
    const next = text.slice(at)
    const kind = comment ? 'comment' : string ? (/^\s*:/.test(next) && family === families.json ? 'name' : 'string') : number ? 'number'
      : family.keys.has(family.fold ? word.toLowerCase() : word) ? 'key' : /^\s*\(/.test(next) ? 'call' : /^[A-Z][a-z]/.test(word) ? 'type' : ''
    parts.push([match[0], kind])
  }
  if (at < text.length) parts.push([text.slice(at), ''])
  return parts
}

// Compara a linha removida com a que entrou no lugar. Linhas diferentes demais ficam sem destaque.
export function changedRange(before, after) {
  let start = 0, end = 0
  const shortest = Math.min(before.length, after.length)
  while (start < shortest && before[start] === after[start]) start++
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  // A palavra inteira lê melhor do que a letra que mudou.
  while (start && /\w/.test(before[start - 1])) start--
  while (end && /\w/.test(before[before.length - end])) end--
  const kept = before.slice(0, start).trim().length + before.slice(before.length - end).trim().length
  if (kept < Math.max(before.trim().length, after.trim().length) * .3) return null
  return [[start, before.length - end], [start, after.length - end]]
}

export function markChanges(rows) {
  const ranges = new Map()
  for (let i = 0; i < rows.length;) {
    if (rows[i].tone !== 'del') { i++; continue }
    let middle = i
    while (rows[middle]?.tone === 'del') middle++
    let end = middle
    while (rows[end]?.tone === 'add') end++
    for (let n = 0; n < Math.min(middle - i, end - middle); n++) {
      const found = changedRange(rows[i + n].text, rows[middle + n].text)
      if (found) {
        ranges.set(i + n, found[0])
        ranges.set(middle + n, found[1])
      }
    }
    i = Math.max(end, i + 1)
  }
  return ranges
}

export function codeHtml(text, path, range) {
  const piece = (value, kind, changed) => {
    if (!value) return ''
    const inner = kind ? `<span data-syn="${kind}">${esc(value)}</span>` : esc(value)
    return changed ? `<mark>${inner}</mark>` : inner
  }
  let at = 0
  return tokens(text, path).map(([value, kind]) => {
    const from = at
    at += value.length
    if (!range || range[0] === range[1]) return piece(value, kind)
    const a = Math.min(Math.max(range[0] - from, 0), value.length), b = Math.min(Math.max(range[1] - from, 0), value.length)
    return piece(value.slice(0, a), kind) + piece(value.slice(a, b), kind, true) + piece(value.slice(b), kind)
  }).join('')
}
