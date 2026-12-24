import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, join, posix } from 'node:path'
import { containsCredential } from './profiles.mjs'

const maximumText = 64 * 1024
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
