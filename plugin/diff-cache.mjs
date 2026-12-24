// Diffs no painel: pedidos quando o arquivo aparece, juntos em um só pedido, e lembrados pelo conteúdo.
import { parseDiff } from './review-model.mjs'

export function createDiffs({ load, onReady, extend = value => value }) {
  const parsed = new Map(), waiting = new Set(), missing = new Set()
  let scheduled = false
  async function flush() {
    scheduled = false
    const hashes = [...waiting].slice(0, 400)
    if (!hashes.length) return
    const found = await Promise.resolve(load(hashes)).catch(() => ({}))
    for (const hash of hashes) {
      waiting.delete(hash)
      if (typeof found?.[hash] === 'string') parsed.set(hash, extend(parseDiff(found[hash])))
      else missing.add(hash)
    }
    onReady()
  }
  const empty = file => ({ kind: file.kind ?? 'M', added: file.added ?? 0, removed: file.removed ?? 0, rows: [], ranges: new Map() })
  function parse(file) {
    const key = file.hash ?? file.diff
    if (parsed.has(key)) return parsed.get(key)
    if (file.diff !== undefined) {
      parsed.set(key, extend(parseDiff(file.diff)))
      return parsed.get(key)
    }
    if (!missing.has(key) && load) {
      waiting.add(key)
      if (!scheduled) { scheduled = true; queueMicrotask(() => void flush()) }
      return { ...empty(file), loading: true }
    }
    return empty(file)
  }
  return {
    parse,
    // Para listas e totais, sem buscar o texto.
    stats: file => file.diff !== undefined ? parse(file) : empty(file),
    size: file => file.rows ?? parse(file).rows.length,
    retry() { missing.clear() },
  }
}
