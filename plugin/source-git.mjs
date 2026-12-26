// Leitura de uma revisão Git como dados. Serve ao snapshot local e à consulta remota autorizada:
// os dois terminam na mesma árvore imutável, lida pelo identificador de cada objeto.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

export const limits = Object.freeze({ transfer: 128 * 1024 * 1024, entries: 20000, listing: 8 * 1024 * 1024,
  text: 64 * 1024, total: 32 * 1024 * 1024, timeout: 90000 })
const commitPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const refPattern = /^(?!-)(?!.*\.\.)[\w./-]{1,200}$/
const fail = (code, cause) => Object.assign(new Error(code), cause ? { cause } : {})

// Sem configuração global, credenciais, hooks, objetos substitutos ou downloads tardios. HOME aponta para
// um caminho sem conteúdo porque o Git também procura credenciais em ~/.netrc.
const nowhere = process.platform === 'win32' ? 'NUL' : '/dev/null'
const environment = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: nowhere, HOME: nowhere, XDG_CONFIG_HOME: nowhere, NETRC: nowhere, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '',
  GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C',
})
// Nenhum transporte por padrão: um clone parcial não busca objetos ausentes, nem em um Git sem GIT_NO_LAZY_FETCH.
const isolated = ['-c', 'protocol.allow=never', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']

function git(args, { input, max = limits.listing, signal, timeout = limits.timeout } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const child = spawn('git', [...isolated, ...args], { env: environment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const parts = []
    let size = 0, error = null, stderr = ''
    const stop = reason => { error ??= reason; child.kill('SIGKILL') }
    const timer = setTimeout(() => stop(fail('timeout')), timeout)
    const abort = () => stop(signal.reason)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.on('data', part => {
      size += part.length
      if (size > max) stop(fail('capacity'))
      else parts.push(part)
    })
    child.stderr.on('data', part => { stderr = (stderr + part).slice(-2000) })
    child.stdin.on('error', () => {})
    child.on('error', cause => { error ??= fail('sourcePath', cause) })
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (error) reject(error)
      else if (code) reject(Object.assign(fail('sourcePath'), { stderr }))
      else resolve(Buffer.concat(parts, size))
    })
    child.stdin.end(input)
  })
}

async function resolveCommit(folder, ref, signal) {
  if (typeof ref !== 'string' || !refPattern.test(ref)) throw fail('sourcePath')
  const commit = (await git(['-C', folder, 'rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'], { signal })).toString().trim()
  if (!commitPattern.test(commit)) throw fail('sourcePath')
  return commit
}

/** Árvore de um commit: entradas, tamanhos e leitura conferida por identificador. */
export async function readTree(folder, commit, signal) {
  const listing = new TextDecoder('utf-8', { fatal: true })
  let text
  try { text = listing.decode(await git(['-C', folder, 'ls-tree', '-r', '-z', '--full-tree', commit], { signal })) } catch (error) {
    throw error instanceof TypeError ? fail('sourceFormat', error) : error
  }
  if (text && !text.endsWith('\0')) throw fail('partial')
  const entries = text.split('\0').slice(0, -1).map(line => {
    const match = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(line)
    if (!match) throw fail('partial')
    return { mode: match[1], type: match[2], blob: match[3], path: match[4] }
  })
  if (entries.length > limits.entries) throw fail('capacity')

  async function sizes(blobs) {
    const wanted = [...new Set(blobs)]
    if (!wanted.length) return new Map()
    const rows = (await git(['-C', folder, 'cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
      { input: wanted.join('\n') + '\n', signal })).toString().trimEnd().split('\n')
    if (rows.length !== wanted.length) throw fail('partial')
    return new Map(rows.map((row, index) => {
      const [, type, size] = row.split(' ')
      return [wanted[index], type === 'blob' && /^\d+$/.test(size) ? Number(size) : null]
    }))
  }

  /** Conteúdo dos objetos até o limite por arquivo. Ausente ou grande demais volta como null. */
  async function read(blobs, { max = limits.text } = {}) {
    const known = await sizes(blobs)
    const wanted = [...known].filter(([, size]) => size !== null && size <= max)
    const total = wanted.reduce((sum, [, size]) => sum + size, 0)
    if (total > limits.total) throw fail('capacity')
    const found = new Map([...known].map(([blob]) => [blob, null]))
    if (!wanted.length) return found
    const data = await git(['-C', folder, 'cat-file', '--batch'], { input: wanted.map(([blob]) => blob).join('\n') + '\n',
      max: total + wanted.length * 100, signal })
    let offset = 0
    for (const [blob, size] of wanted) {
      const end = data.indexOf(10, offset)
      if (data.subarray(offset, end).toString() !== `${blob} blob ${size}` || end + 1 + size >= data.length + 1) throw fail('partial')
      const bytes = data.subarray(end + 1, end + 1 + size)
      const check = createHash(blob.length === 64 ? 'sha256' : 'sha1').update(`blob ${size}\0`).update(bytes).digest('hex')
      if (check !== blob) throw fail('integrity')
      found.set(blob, bytes)
      offset = end + 1 + size + 1
    }
    return found
  }
  return { revision: commit, entries, sizes, read }
}

/** Snapshot local: um clone que a pessoa já tem. Lê o commit, nunca os arquivos soltos da pasta. */
export async function openLocal(path, { ref = 'HEAD', signal } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\0\r\n]/.test(path)) throw fail('sourcePath')
  let folder
  try {
    folder = await realpath(path)
    if (!(await lstat(folder)).isDirectory()) throw new Error('folder')
  } catch (error) { throw fail('sourcePath', error) }
  const commit = await resolveCommit(folder, ref || 'HEAD', signal)
  return { tree: await readTree(folder, commit, signal), dispose: async () => {} }
}

async function folderSize(path) {
  const rows = await readdir(path, { withFileTypes: true, recursive: true }).catch(() => [])
  const sizes = await Promise.all(rows.filter(row => row.isFile()).map(row => lstat(join(row.parentPath ?? row.path, row.name)).then(info => info.size, () => 0)))
  return sizes.reduce((sum, size) => sum + size, 0)
}

/** Consulta remota ao repositório oficial. A branch vira um commit exato uma única vez. */
export async function openRemote({ url, ref }, { signal, protocol = 'https' } = {}) {
  if (!refPattern.test(ref ?? '')) throw fail('sourcePath')
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'legion-fonte-'))
  const dispose = () => rm(folder, { recursive: true, force: true })
  // Redirecionamento fica desligado: a resposta só pode vir do endereço registrado no adaptador.
  const network = ['-c', `protocol.${protocol}.allow=always`, '-c', 'http.followRedirects=false',
    '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=20', '-c', 'transfer.fsckObjects=true']
  const stop = new AbortController()
  const bounded = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal
  const watch = setInterval(async () => { if (await folderSize(folder) > limits.transfer) stop.abort(fail('capacity')) }, 500)
  try {
    let commit = ref
    if (!commitPattern.test(ref)) {
      const rows = (await git([...network, 'ls-remote', '--exit-code', url, 'refs/heads/' + ref, 'refs/tags/' + ref, `refs/tags/${ref}^{}`],
        { signal: bounded })).toString().trim().split('\n').map(line => line.split('\t'))
      commit = (rows.find(([, name]) => name.endsWith('^{}')) ?? rows[0])?.[0]
      if (!commitPattern.test(commit ?? '')) throw fail('sourceNetwork')
    }
    await git(['init', '-q', '--bare', folder], { signal: bounded })
    await git([...network, '-C', folder, 'fetch', '-q', '--depth', '1', '--no-tags', url, commit], { signal: bounded })
    if (await folderSize(folder) > limits.transfer) throw fail('capacity')
    return { tree: await readTree(folder, await resolveCommit(folder, commit, bounded), bounded), dispose }
  } catch (error) {
    await dispose()
    // Falha de rede é transitória e não apaga nada do que já está guardado.
    if (error.message === 'sourcePath') throw fail('sourceNetwork', error)
    throw error
  } finally {
    clearInterval(watch)
  }
}
