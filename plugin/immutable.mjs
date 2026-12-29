import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checkWorkspaceProof, permittedPath, readProjectText } from './launch-workspace.mjs'
import { digest, requireState } from './store.mjs'

const execute = promisify(execFile)
const authorized = (paths, name) => paths.some(p => p === '.' || p === name || name.startsWith(p + '/'))

export function gitReadEnvironment() {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_OPTIONAL_LOCKS: '0',
  }
}

// Commit to the bytes eligible for the local tools. An ignored file or a
// credential rejected at freeze cannot silently appear in a later review.
export async function reviewIndex(workspace, destination, paths = []) {
  const { stdout } = await execute(
    'git',
    [
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      '-C',
      workspace,
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
    ],
    {
      timeout: 10000,
      encoding: 'buffer',
      maxBuffer: 8 * 1024 * 1024,
      env: gitReadEnvironment(),
    }
  )
  const names = [...new Set(new TextDecoder('utf-8', { fatal: true }).decode(stdout).split('\0'))]
    .filter(name => permittedPath(name, { file: true }))
    .sort()
  requireState(names.length <= 20000, 'capacity')
  const manifest = []
  let size = 0
  const read = async name => {
    const file = await readProjectText(workspace, ['.'], name, true).catch(() => null)
    if (!file) return [name, null]
    size += Buffer.byteLength(file.content)
    requireState(size <= 128 * 1024 * 1024, 'capacity')
    if (destination && authorized(paths, name)) {
      const target = join(destination, name)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      requireState((await realpath(dirname(target))) === dirname(target), 'changed')
      await writeFile(target, file.content, { flag: 'wx', mode: 0o400 })
    }
    return [name, file.beforeHash]
  }
  for (let i = 0; i < names.length; i += 12)
    manifest.push(...(await Promise.all(names.slice(i, i + 12).map(read))))
  return digest(manifest)
}

export async function materializeReview(expected, permissions, destination) {
  requireState(expected?.reviewHash && permissions?.write === false, 'permission')
  await checkWorkspaceProof(expected.workspace, expected.checkout)
  await mkdir(destination, { mode: 0o700 })
  requireState((await realpath(destination)) === destination, 'changed')
  // Para quem só lê, lista vazia é ausência de restrição, como no briefing. É o padrão de QA e Reviewer:
  // sem isto, eles recebiam uma pasta vazia e avaliavam a worktree viva.
  const paths = permissions.paths?.length ? permissions.paths : ['.']
  const actual = await reviewIndex(expected.workspace, destination, paths)
  requireState(actual === expected.reviewHash, 'changed')
  await checkWorkspaceProof(expected.workspace, expected.checkout)
  return destination
}
