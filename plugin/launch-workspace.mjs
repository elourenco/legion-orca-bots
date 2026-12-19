import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, posix } from 'node:path'
import { containsCredential } from './profiles.mjs'

const maximumText = 64 * 1024
const maximumPatch = 256 * 1024
const maxEdits = 16
const maximumSearch = 1200
const forbiddenPaths = /^(?:\.|node_modules$|vendor$|target$|coverage$|dist$|build$|secrets?(?:[._-]|$)|credentials?(?:[._-]|$)|passwords?(?:[._-]|$)|tokens?(?:[._-]|$)|keychains?(?:[._-]|$)|id_(?:rsa|ed25519|ecdsa)(?:\.|$))/i
const sourceName = /\.(?:md|mdx|txt|rst|adoc|ts|tsx|js|mjs|cjs|jsx|py|rb|go|rs|swift|kt|kts|java|cs|php|html|css|scss|json|ya?ml|toml|xml|sql|sh|bash|zsh|c|h|cc|cpp|hpp|proto|graphql|gql|svelte|vue)$/i
const specialName = /^(?:README|LICENSE|COPYING|Makefile|Dockerfile|Containerfile|Gemfile|Rakefile|Procfile)$/i
const secretSuffix = /\.(?:pem|key|p12|pfx|kdbx|jks|env|keystore)(?:\.|$)/i
const digest = content => createHash('sha256').update(content).digest('hex')
const scoped = (grants, path) => grants.some(grant => grant === '.' || path === grant || path.startsWith(grant + '/'))

export async function captureWorkspaceProof(workspace) {
  const [info, canonical] = await Promise.all([lstat(workspace, { bigint: true }), realpath(workspace)])
  if (!info.isDirectory() || canonical !== workspace) throw new Error('changed')
  return { device: String(info.dev), inode: String(info.ino) }
}

export async function checkWorkspaceProof(workspace, proof) {
  if (!proof) return
  const actual = await captureWorkspaceProof(workspace).catch(() => { throw new Error('changed') })
  if (proof.device !== actual.device || proof.inode !== actual.inode) throw new Error('changed')
}

export function permittedPath(path, { root = false, file = false } = {}) {
  if (root && path === '.') return true
  if (typeof path !== 'string' || !path || path.length > 240 || path !== path.trim() || isAbsolute(path) ||
      /[\\:*?%<>|\x00-\x1f\x7f]/.test(path)) return false
  const parts = path.split('/')
  if (parts.some(part => !part || forbiddenPaths.test(part) || secretSuffix.test(part))) return false
  return !file || sourceName.test(parts.at(-1)) || specialName.test(parts.at(-1))
}

async function snapshot(project, path, allowMissing = false) {
  const target = join(project, path)
  const parent = posix.dirname(target)
  if (await realpath(parent) !== parent) throw new Error('Caminho de projeto fora do escopo.')
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
    if (allowMissing && error.code === 'ENOENT') return null
    throw error
  })
  if (!handle) return null
  try {
    const first = await handle.stat()
    if (!first.isFile() || first.nlink !== 1 || first.size > maximumText) throw new Error('Arquivo incompatível.')
    const buffer = Buffer.alloc(maximumText + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    const [last, current, canonical] = await Promise.all([handle.stat(), lstat(target), realpath(target)])
    if (offset > maximumText || first.size !== last.size || first.mtimeMs !== last.mtimeMs || first.ctimeMs !== last.ctimeMs ||
        current.ino !== last.ino || current.dev !== last.dev || canonical !== target) throw new Error('Arquivo mudou durante a captura.')
    const source = buffer.subarray(0, offset)
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source)
    if (content.includes('\0') || containsCredential(content)) throw new Error('Arquivo retido pelo filtro de credenciais.')
    return { path, beforeHash: digest(source), content }
  } finally {
    await handle.close()
  }
}

export function readProjectText(project, paths, path, allowMissing = false) {
  if (!permittedPath(path, { file: true }) || !scoped(paths, path)) throw new Error('Caminho de leitura fora da autorização do perfil.')
  return snapshot(project, path, allowMissing)
}

async function listProjectText(project, paths, prefix, limit, signal) {
  if (!permittedPath(prefix, { root: true })) throw new Error('Prefixo de busca inválido.')
  const roots = new Set(paths.flatMap(path => {
    if (prefix === '.') return [path]
    if (scoped([path], prefix)) return [prefix]
    return scoped([prefix], path) ? [path] : []
  }))
  const files = []
  let visited = 0
  async function visit(path) {
    if (files.length >= limit || visited >= maximumSearch) return
    visited++
    signal?.throwIfAborted()
    const target = join(project, path)
    const stat = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!stat || await realpath(target) !== target) return
    if (!stat.isDirectory()) {
      if (stat.isFile() && stat.nlink === 1 && stat.size <= maximumText && permittedPath(path, { file: true })) files.push(path)
      return
    }
    const directory = await opendir(target)
    for await (const entry of directory) {
      if (files.length >= limit || visited >= maximumSearch) break
      const child = posix.join(path, entry.name)
      if (permittedPath(child) && !entry.isSymbolicLink()) await visit(child)
      else visited++
    }
  }
  for (const path of roots) await visit(path)
  return { files, limited: files.length === limit || visited === maximumSearch }
}

export function editInScope(permissions, edit) {
  if (permissions?.write !== true || !Array.isArray(permissions.paths) || typeof edit?.content !== 'string' ||
      Buffer.byteLength(edit.content) > maximumText || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(edit.content) || containsCredential(edit.content) ||
      (edit.beforeHash !== null && (typeof edit.beforeHash !== 'string' || !/^[a-f0-9]{64}$/.test(edit.beforeHash)))) {
    throw new Error('Alteração fora da autorização ou do contrato de revisão.')
  }
  if (!permittedPath(edit.path, { file: true }) || !scoped(permissions.paths, edit.path)) throw new Error('Caminho de alteração fora da autorização do perfil.')
  return { path: edit.path, beforeHash: edit.beforeHash, content: edit.content }
}

export async function verifyEdit(project, permissions, edit) {
  edit = editInScope(permissions, edit)
  const before = await readProjectText(project, permissions.paths, edit.path, true)
  if ((before?.beforeHash || null) !== edit.beforeHash) throw new Error('O arquivo mudou desde a revisão da alteração.')
  return edit
}

export async function verifyEdits(project, permissions, proposed) {
  if (!Array.isArray(proposed) || !proposed.length || proposed.length > maxEdits) throw new Error('Selecione de 1 a 16 alterações.')
  const checked = await Promise.all(proposed.map(edit => verifyEdit(project, permissions, edit)))
  if (new Set(checked.map(edit => edit.path)).size !== checked.length ||
      checked.reduce((size, edit) => size + Buffer.byteLength(edit.content), 0) > maximumPatch) {
    throw new Error('A proposta repete arquivos ou ultrapassa o limite de conteúdo.')
  }
  return checked
}

const inputSchema = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const string = { type: 'string' }

export function workspaceTools(project, permissions, proof) {
  const grants = permissions.paths
  const tools = []
  const edits = new Map()
  if (grants.length) tools.push(
    { name: 'list_project_text', description: 'Lista arquivos de texto nos caminhos autorizados do projeto. Informe um prefixo específico.',
      inputSchema: inputSchema({ prefix: string, limit: { type: 'integer', minimum: 1, maximum: 40 } }, ['prefix']) },
    { name: 'read_project_text', description: 'Lê um arquivo de texto autorizado e retorna o hash SHA-256 da revisão lida.',
      inputSchema: inputSchema({ path: string }, ['path']) },
  )
  if (permissions.write && grants.length) tools.push(
    { name: 'propose_edit', description: 'Registra o conteúdo completo para revisão. Informe o hash lido ou null para um arquivo novo.',
      inputSchema: inputSchema({ path: string, beforeHash: { type: ['string', 'null'] }, content: string }, ['path', 'beforeHash', 'content']) },
  )
  async function call(name, args, { signal } = {}) {
    signal?.throwIfAborted()
    if (!tools.some(tool => tool.name === name) || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Ferramenta fora do perfil.')
    await checkWorkspaceProof(project, proof)
    let result
    if (name === 'list_project_text') {
      const limit = args.limit ?? 25
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 40) throw new Error('Limite inválido.')
      result = await listProjectText(project, grants, args.prefix, limit, signal)
    } else if (name === 'read_project_text') {
      result = await readProjectText(project, grants, args.path)
    } else {
      const edit = await verifyEdit(project, permissions, args)
      const next = new Map(edits).set(edit.path, edit)
      if (next.size > maxEdits || [...next.values()].reduce((size, item) => size + Buffer.byteLength(item.content), 0) > maximumPatch) {
        throw new Error('Proposta acima do limite.')
      }
      edits.set(edit.path, edit)
      result = { path: edit.path, beforeHash: edit.beforeHash, proposedHash: digest(edit.content), status: 'pending_approval' }
    }
    await checkWorkspaceProof(project, proof)
    return { content: [{ type: 'text', text: JSON.stringify(result) }] }
  }
  return { tools, call, proposedEdits: () => [...edits.values()] }
}
