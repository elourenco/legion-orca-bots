// O que cada etapa mudou no checkout, medido pelo Git antes e depois. O relato do agente não entra nesta conta.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { permittedPath } from './launch-workspace.mjs'
import { gitText } from './revisions.mjs'

const maxFiles = 2000

// Sem medir, o Legion não sabe se algo mudou. Isso é um erro com motivo, nunca uma lista vazia de mudanças.
export const unmeasured = (cause, why = 'O Git ou um arquivo do checkout não respondeu à leitura.') => Object.assign(new Error('unmeasured', { cause }), {
  diagnosis: { issues: ['O Legion não conseguiu medir o que mudou no checkout. ' + why + ' Depois, repita a etapa.'] },
})
const allowed = (paths, path) => paths.some(grant => grant === '.' || path === grant || path.startsWith(grant + '/'))

async function fingerprint(workspace, path) {
  let file
  try { file = await open(join(workspace, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) }
  catch (error) { return error.code === 'ENOENT' ? 'removed' : 'unreadable' }
  try {
    const info = await file.stat()
    if (!info.isFile()) return 'unreadable'
    // Um arquivo muito grande é comparado pelo tamanho e pela data.
    if (info.size > 16 * 1024 * 1024) return 'size:' + info.size + ':' + info.mtimeMs
    return createHash('sha256').update(await file.readFile()).digest('hex')
  } finally { await file.close() }
}

// Arquivos que diferem do último commit, com o hash de cada um. Falha com 'unmeasured' quando não dá para medir.
export const captureChanges = workspace => measure(workspace).catch(error => { throw error.message === 'unmeasured' ? error : unmeasured(error) })

async function measure(workspace) {
  // O Git sai com 1 quando a branch ainda não tem commit. Nesse caso, tudo o que está no índice é novo.
  const head = await gitText(workspace, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(error => { if (error.code === 1) return ''; throw error })
  const [tracked, extra] = await Promise.all([
    gitText(workspace, head ? ['diff', '--no-ext-diff', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', 'HEAD', '--'] : ['ls-files', '-z']),
    gitText(workspace, ['ls-files', '--others', '--exclude-standard', '-z']),
  ])
  const names = [...new Set([...tracked.split('\0'), ...extra.split('\0')])].filter(Boolean)
  if (names.length > maxFiles) throw unmeasured(undefined, 'Há mais de 2.000 arquivos pendentes. Versione, remova ou ignore no Git os que não fazem parte da entrega.')
  const files = {}
  for (let i = 0; i < names.length; i += 32) {
    const part = names.slice(i, i + 32)
    const hashes = await Promise.all(part.map(name => fingerprint(workspace, name)))
    part.forEach((name, n) => { files[name] = hashes[n] })
  }
  return { head: head.trim(), files }
}

export function changedPaths(before, after) {
  if (!before || !after) throw unmeasured()
  return [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])]
    .filter(path => before.files[path] !== after.files[path]).sort()
}

// O que saiu do combinado: commit feito pelo especialista, caminho que o perfil não libera ou arquivo que
// a publicação recusaria no fim. null quando está tudo certo.
export function violations({ before, after, paths, write }) {
  const changed = changedPaths(before, after)
  const outside = changed.filter(path => !write || !allowed(paths, path))
  const blocked = changed.filter(path => !outside.includes(path) && after.files[path] !== undefined && !permittedPath(path, { file: true }))
  const committed = before.head !== after.head
  return outside.length || blocked.length || committed ? { outside, blocked, committed } : null
}

const list = names => names.slice(0, 8).join(', ') + (names.length > 8 ? ` e mais ${names.length - 8}` : '')
export const violationText = ({ outside, blocked, committed }) => [
  committed && 'O especialista criou um commit, e só a publicação faz isso.',
  outside.length && `Arquivos alterados fora dos caminhos do perfil: ${list(outside)}. Desfaça essas mudanças ou amplie os caminhos em Equipe.`,
  blocked.length && `Arquivos que a publicação não aceita: ${list(blocked)}. Retire-os da mudança.`,
].filter(Boolean).join(' ')
