import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './orca.mjs'

// O Orca instala cada versão do plugin em plugins/<chave>/<hash>/. A SOUL.md do
// orquestrador cita este caminho fixo, que o worker regrava a cada início para
// apontar à instalação ativa. plugin/setup.py calcula o mesmo caminho.
export const launcherPath = () => join(homedir(), '.orca', 'legion', 'coordinator.mjs')

// Só um import com o caminho absoluto em literal JSON. Sem shell e sem argumentos fixos.
export function launcherSource(target) {
  return '// Gerado pelo Legion. O worker regrava este arquivo ao iniciar para seguir a instalação ativa.\n' +
    'import { main } from ' + JSON.stringify(pathToFileURL(target).href) + '\n' +
    `if (process.argv[2] === '--stdio') {
  if (process.argv.length !== 5 || process.argv[3] !== '--bot' || !/^[a-f0-9-]{36}$/i.test(process.argv[4])) {
    process.exitCode = 1
  } else {
    const { serveStdio } = await import(${JSON.stringify(pathToFileURL(join(dirname(target), 'chat.mjs')).href)})
    await serveStdio(process.stdin, process.stdout, process.argv[4])
  }
} else await main()
`
}

export async function refreshLauncher(base = root) {
  const target = join(base, 'plugin', 'coordinator.mjs')
  if (await realpath(target) !== target || !(await stat(target)).isFile()) throw new Error('bootstrap')
  const path = launcherPath()
  const folder = dirname(path)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const info = await lstat(folder)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('bootstrap')
  const content = launcherSource(target)
  const current = await lstat(path).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error))
  if (current && !current.isFile() && !current.isSymbolicLink()) throw new Error('bootstrap')
  if (current?.isFile() && await readFile(path, 'utf8') === content) return path
  // Escrita atômica: troca a entrada (inclusive um link) sem seguir o destino.
  const temp = join(folder, '.coordinator-' + randomUUID() + '.mjs')
  try {
    await writeFile(temp, content, { mode: 0o600, flag: 'wx' })
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  return path
}
