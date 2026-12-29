// Mantém o índice do código em dia: espelha os projetos ligados na pasta do Legion e roda o CodeGraph nela.
// O espelho usa o clone de arquivo do sistema (APFS, btrfs, xfs): os dois nomes dividem os mesmos blocos em disco.
// Um link simbólico não serve: o CodeGraph segue o link ao listar, mas perde as rotas e o texto do código.
import { execFile } from 'node:child_process'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { alive, clearGraphState, consultPath, previousPath, enabledProjects, graphHome, graphQueue, graphState, graphStates, graphList, graphVersion, programPath,
  retryAt, runningNow, saveGraphState, teamFolder } from './code-index.mjs'
import { containsCredential } from './profiles.mjs'
import { boundedProcess, findProgram } from './processes.mjs'
import { scrubEnv } from './guard.mjs'
import { digest, requireState } from './store.mjs'
import { verifiedRepositoryTarget } from './targets.mjs'

const exec = promisify(execFile)
const minute = 60 * 1000
const limits = { index: 15 * minute, sync: 10 * minute, status: 2 * minute, install: 10 * minute }
const batch = 200
const lanes = 8
// O CodeGraph lê código e manifestos. Mídia e chaves não têm o que fazer no espelho.
const skipped = /(?:^|\/)(?:\.env(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa)[^/]*)$|\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|psd|sketch|mp[34]|mov|m4[av]|avi|webm|wav|ogg|flac|ttf|otf|woff2?|eot|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|aar|apk|ipa|dmg|so|dylib|dll|exe|a|o|class|wasm|sqlite3?|db|pem|key|p12|pfx|jks|keystore|kdbx|mobileprovision)$/i

const gitEnvironment = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_OPTIONAL_LOCKS: '0' })
const git = async (root, args, signal) => (await exec('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args],
  { signal, timeout: 60000, maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: gitEnvironment() })).stdout

async function pooled(jobs, fn) {
  const queue = [...jobs]
  await Promise.all(Array.from({ length: Math.min(lanes, queue.length) }, async () => { while (queue.length) await fn(queue.shift()) }))
}

const copyArgs = process.platform === 'darwin' ? ['-c', '-p'] : ['--reflink=auto', '-p']
async function cloneFiles(files, folder, signal) {
  const run = args => exec('cp', [...args, '--', ...files, folder + sep], { signal, timeout: limits.status, maxBuffer: 4 * 1024 * 1024 })
  // Um disco sem clone, ou outro volume, recebe uma cópia comum.
  try { await run(copyArgs) } catch (error) {
    signal?.throwIfAborted()
    await run(['-p']).catch(async () => {
      // Um arquivo apagado ou trocado no meio da cópia entra na próxima sincronização.
      if ((await Promise.all(files.map(file => lstat(file).then(info => info.isFile(), () => false)))).every(Boolean)) throw error
    })
  }
}

async function cloneTo(source, target, signal) {
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const run = args => exec('cp', [...args, '--', source, target], { signal, timeout: limits.status })
  await run(copyArgs).catch(() => run(['-p']))
}
const databaseOf = folder => join(folder, '.codegraph', 'codegraph.db')
const present = path => stat(path).then(info => info.isFile(), () => false)
// O arquivo só pode ser trocado sem ninguém com ele aberto, como o servidor do bot. Senão, vale a indexação completa.
async function idle(folder) {
  if (await stat(databaseOf(folder) + '-wal').then(info => info.size > 0, () => false)) return false
  for (const name of ['daemon.pid', 'writer.pid', 'rebuild.pid']) {
    const owner = await readFile(join(folder, '.codegraph', name), 'utf8').then(JSON.parse).catch(() => null)
    if (Number.isSafeInteger(owner?.pid) && alive(owner.pid)) return false
  }
  return true
}

/** Deixa `folder` igual aos arquivos de código do projeto. Só lê o projeto. Devolve quantos mudaram. */
export async function mirrorProject(root, folder, { signal } = {}) {
  const listed = (await git(root, ['ls-files', '-co', '--exclude-standard', '-z'], signal)).split('\0')
    .filter(path => path && !skipped.test(path) && !path.split('/').some(part => part === '..' || part === '.git' || part.startsWith('.codegraph')))
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const present = new Map()
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isDirectory()) present.set(relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'), entry)
  }
  const wanted = new Set(), groups = new Map()
  let changed = 0
  await pooled([...new Set(listed)], async path => {
    const source = join(root, path), target = join(folder, path)
    const info = await lstat(source).catch(() => null)
    if (!info?.isFile()) return
    wanted.add(path)
    if (present.has(path)) {
      const now = await lstat(target).catch(() => null)
      if (now?.isFile() && now.size === info.size && Math.trunc(now.mtimeMs) === Math.trunc(info.mtimeMs)) return
      await unlink(target).catch(() => {})
    }
    const place = dirname(target)
    if (!groups.has(place)) groups.set(place, [])
    groups.get(place).push(source)
    changed++
  })
  for (const path of present.keys()) if (!wanted.has(path)) { await unlink(join(folder, path)); changed++ }
  await prune(folder)
  for (const place of groups.keys()) await mkdir(place, { recursive: true })
  const jobs = [...groups].flatMap(([place, files]) => Array.from({ length: Math.ceil(files.length / batch) }, (_, i) => [files.slice(i * batch, (i + 1) * batch), place]))
  await pooled(jobs, ([files, place]) => cloneFiles(files, place, signal))
  return { changed, files: wanted.size }
}
// Pastas que ficaram vazias saem antes da cópia: um arquivo novo pode ter o nome de uma delas.
async function prune(folder, top = true) {
  let kept = top
  for (const entry of await readdir(folder, { withFileTypes: true })) kept = (entry.isDirectory() ? await prune(join(folder, entry.name), false) : true) || kept
  if (!kept) await rmdir(folder)
  return kept
}

export async function checkoutOf(root, signal) {
  const read = args => git(root, args, signal).then(text => text.trim(), () => '')
  const [branch, commit] = await Promise.all([read(['rev-parse', '--abbrev-ref', 'HEAD']), read(['rev-parse', 'HEAD'])])
  return { branch: branch === 'HEAD' ? '' : branch, commit }
}

// Apagar vale só para o que o Legion criou em teams/. Nada é seguido para fora.
async function removeInside(base, target) {
  const teams = join(base, 'teams')
  const info = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!info) return
  const parent = await realpath(dirname(target)), top = await realpath(teams)
  requireState(!info.isSymbolicLink() && info.isDirectory() && (parent === top || parent.startsWith(top + sep)), 'storage')
  await rm(target, { recursive: true, force: true })
}

const reason = result => {
  if (result.reason === 'timeout') return 'timeout'
  const text = (result.stderr + '\n' + result.stdout).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
  if (/file lock|lock(ed)? by|is locked|rebuild is already in progress|retry when/i.test(text)) return 'busy'
  const line = text.split('\n').map(row => row.trim()).filter(row => /fail|error|refus|cannot|could not|unable/i.test(row)).at(-1) ?? ''
  return line && !containsCredential(line) ? line.slice(0, 200) : 'failed'
}
class GraphError extends Error { constructor(detail) { super('codeIndex'); this.detail = detail } }

/** Conversa com o executável. Trocável nos testes. */
export function codegraph(base, { environment = async () => process.env, program = programPath(base) } = {}) {
  let env
  const settings = async () => env ??= { ...scrubEnv(await environment()).env, CODEGRAPH_TELEMETRY: '0', CODEGRAPH_NO_UPDATE_CHECK: '1', DO_NOT_TRACK: '1', NO_COLOR: '1', CI: '1',
    // Uma pasta pessoal versionada não pode decidir o que o CodeGraph enxerga aqui.
    GIT_CEILING_DIRECTORIES: join(base, 'teams') }
  const run = async (args, timeout, signal) => {
    const result = await boundedProcess(program, args, { cwd: base, env: await settings(), timeout, signal })
    if (result.code !== 0 || result.reason) throw new GraphError(reason(result))
    return result.stdout
  }
  return {
    program,
    installed: () => stat(program).then(info => info.isFile(), () => false),
    init: (folder, signal) => run(['init', folder, '--yes', '--local-only'], limits.index, signal),
    index: (folder, signal) => run(['index', folder, '--quiet'], limits.index, signal),
    sync: (folder, signal) => run(['sync', folder, '--quiet'], limits.sync, signal),
    status: async (folder, signal) => JSON.parse(await run(['status', folder, '--json'], limits.status, signal)),
    async query(folder, text, limit, signal) { return JSON.parse(await run(['query', '-p', folder, '-l', String(limit), '--json', '--', text], 20000, signal)) },
    // Só o pacote do CodeGraph, na versão fixada e na pasta do Legion. `codegraph install` nunca roda:
    // ele mudaria a configuração do Claude e do Codex da pessoa.
    async install(signal) {
      const own = await environment()
      const npm = await findProgram('npm', own.PATH)
      if (!npm) throw new GraphError('npm')
      const app = join(base, 'app')
      await mkdir(app, { recursive: true, mode: 0o700 })
      const result = await boundedProcess(npm, ['install', '--prefix', app, '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error', '@colbymchenry/codegraph@' + graphVersion],
        { cwd: app, env: { ...own }, timeout: limits.install, signal })
      if (result.code !== 0 || result.reason) throw new GraphError(reason(result))
      requireState(await stat(program).then(info => info.isFile(), () => false), 'codeIndex')
    },
  }
}

const shell = value => "'" + value.replaceAll("'", "'\\''") + "'"
export const consultations = ['explore', 'query', 'callers', 'callees', 'impact', 'node', 'files']
/** O agente consulta, e só. Reindexar, apagar, instalar ou trocar de índice o próprio comando recusa. */
export const consultSource = (base, program, folder) => `#!/bin/sh
# Gerado pelo Legion. Consulta o índice do código desta equipe, sem alterar nada.
export CODEGRAPH_TELEMETRY=0 CODEGRAPH_NO_UPDATE_CHECK=1 DO_NOT_TRACK=1 GIT_CEILING_DIRECTORIES=${shell(join(base, 'teams'))}
case "$1" in
  ${consultations.join('|')}) ;;
  *) echo "Use: ${consultations.join(', ')}. O Legion cuida do índice." >&2; exit 64 ;;
esac
for value in "$@"; do
  case "$value" in -p*|--path*) echo "Este comando já aponta para o índice da equipe." >&2; exit 64 ;; esac
done
consulta=$1
shift
exec ${shell(program)} "$consulta" -p ${shell(folder)} "$@"
`
async function writeConsult(base, domainId, program, folder) {
  const path = consultPath(base, domainId), source = consultSource(base, program, folder)
  if (await readFile(path, 'utf8').catch(() => '') === source) return
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path + '.novo', source, { mode: 0o700 })
  await rename(path + '.novo', path)
}

// Fora do WAL, o índice abre também numa sessão que não pode gravar nada, como a leitura restrita do Codex.
// Com o servidor do bot aberto a troca não acontece, e os arquivos de apoio já existem.
export function settleDatabase(folder) {
  const counts = {}
  try {
    const db = new DatabaseSync(join(folder, '.codegraph', 'codegraph.db'))
    try {
      db.exec('PRAGMA busy_timeout=500')
      for (const row of db.prepare("SELECT substr(path,1,instr(path,'/')-1) AS folder, count(*) AS n FROM files GROUP BY 1").all()) counts[row.folder] = row.n
      db.prepare('PRAGMA journal_mode=DELETE').get()
    } finally { db.close() }
  } catch {}
  return counts
}

export function createCodeIndexer(getStore, { onChange = () => {}, connect = async () => null, disconnect = async () => {}, tool, environment, mirror = mirrorProject,
  settle = settleDatabase, interval = minute, now = Date.now } = {}) {
  let busy = null, again = false, disposed = false, tools
  const controller = new AbortController(), { signal } = controller
  const open = store => tools ??= tool ?? codegraph(graphHome(store), { environment })

  const mark = (store, id, running) => { saveGraphState(store, id, { running: running && { ...running, pid: process.pid, at: Date.now() } }); onChange() }
  const project = (store, id, key, values) => {
    const { projects } = graphState(store, id)
    saveGraphState(store, id, { projects: { ...projects, [key]: { ...projects[key], ...values } } })
  }
  const failed = (row, detail) => ({ failures: (row?.failures ?? 0) + 1, failedAt: now(), error: detail })
  const detailOf = error => error instanceof GraphError ? error.detail : /^[\w-]{1,40}$/.test(error?.message ?? '') ? error.message : 'failed'

  // Confere o índice depois de cada operação. O CodeGraph procura nas pastas de cima: o caminho tem de ser este.
  async function confirm(store, id, folder) {
    let status = await open(store).status(folder, signal)
    requireState(status.initialized && await realpath(status.projectPath) === await realpath(folder), 'binding')
    const { index = {} } = status
    const stamp = JSON.stringify([status.version, index.frameworksChangedSinceIndex ?? null])
    if ((index.state !== 'complete' || index.reindexRecommended) && graphState(store, id).rebuilt !== stamp) {
      saveGraphState(store, id, { rebuilt: stamp })
      await open(store).index(folder, signal)
      status = await open(store).status(folder, signal)
    }
    requireState(status.index?.state === 'complete', 'partial')
    const counts = settle(folder)
    const { projects } = graphState(store, id)
    saveGraphState(store, id, { at: now(), bytes: status.dbSizeBytes ?? 0, files: status.fileCount ?? 0, version: status.version, error: null, failures: 0, broken: false,
      projects: Object.fromEntries(Object.entries(projects).map(([key, row]) => [key, row.at ? { ...row, files: counts[row.folder] ?? row.files } : row])) })
    return counts
  }
  // Indexar tudo é mais rápido do que sincronizar um projeto inteiro que entrou ou saiu, e já lê os frameworks novos.
  async function rebuild(store, id, folder) {
    const ready = await present(databaseOf(folder))
    const set = digest((await readdir(folder, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name !== '.codegraph').map(entry => entry.name).sort())
    if (ready && await swap(store, id, folder, set)) {
      try {
        saveGraphState(store, id, { running: { ...graphState(store, id).running, step: 'syncing' } })
        onChange()
        await open(store).sync(folder, signal)
        return await confirm(store, id, folder)
      } catch (error) { if (signal.aborted || ['busy', 'timeout'].includes(detailOf(error))) throw error }
    }
    try { await open(store)[ready ? 'index' : 'init'](folder, signal) } catch (error) {
      // Só um banco que nem abre é refeito do zero. Nas outras falhas, o índice anterior continua valendo.
      if (!ready || signal.aborted || !/malformed|corrupt|not a database|schema/i.test(detailOf(error))) throw error
      await removeInside(graphHome(store), join(folder, '.codegraph'))
      await open(store).init(folder, signal)
    }
    const counts = await confirm(store, id, folder)
    saveGraphState(store, id, { set })
    return counts
  }
  // Guarda o índice atual e, se a lista voltou a ser a anterior, põe o dela no lugar. Sem espaço extra onde há clone.
  async function swap(store, id, folder, set) {
    const { set: current, previous } = graphState(store, id)
    if (!current || current === set || !await idle(folder)) return false
    const shelf = previousPath(graphHome(store), id), database = databaseOf(folder)
    try {
      await cloneTo(database, shelf + '.novo', signal)
      const back = previous === set && await present(shelf)
      if (back) {
        await cloneTo(shelf, database + '.novo', signal)
        for (const suffix of ['-wal', '-shm']) await rm(database + suffix, { force: true })
        await rename(database + '.novo', database)
      }
      await rename(shelf + '.novo', shelf)
      saveGraphState(store, id, { previous: current, ...(back ? { set } : {}) })
      return back
    } catch {
      signal.throwIfAborted()
      return false
    }
  }

  async function verified(entry) {
    try { return await verifiedRepositoryTarget(entry.target, { signal }) } catch { signal.throwIfAborted(); throw new GraphError('binding') }
  }
  async function drop(store, domainId) {
    const state = graphState(store, domainId)
    if (state.bot?.owned) await disconnect(state.bot, signal).catch(() => {})
    await removeInside(graphHome(store), teamFolder(graphHome(store), domainId))
    await rm(consultPath(graphHome(store), domainId), { force: true })
    await rm(previousPath(graphHome(store), domainId), { force: true })
    clearGraphState(store, domainId)
    onChange()
  }

  async function team(store, domain) {
    const { id } = domain
    const wanted = enabledProjects(store, domain)
    const folder = teamFolder(graphHome(store), id)
    if (!wanted.length) {
      if (graphStates(store).includes(id)) await drop(store, id)
      return
    }
    if (runningNow(graphState(store, id)) && graphState(store, id).running.pid !== process.pid) return
    if (!await open(store).installed()) return
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeConsult(graphHome(store), id, open(store).program, folder)

    // Quem saiu da lista sai do espelho antes de qualquer outra coisa.
    const folders = new Set(wanted.map(row => row.folder))
    const before = graphState(store, id)
    const stale = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.name !== '.codegraph' && !folders.has(entry.name))
    const keys = new Set(wanted.map(row => row.key))
    if (stale.length || Object.keys(before.projects).some(key => !keys.has(key))) {
      for (const entry of stale) if (entry.isDirectory()) await removeInside(graphHome(store), join(folder, entry.name))
      saveGraphState(store, id, { projects: Object.fromEntries(Object.entries(before.projects).filter(([key]) => keys.has(key))), ...(stale.length ? { dirty: true } : {}) })
    }

    for (const entry of graphQueue(store, domain)) {
      if (disposed) return
      const row = graphState(store, id).projects[entry.key]
      if (retryAt(row) > now()) continue
      // A chave pode ter sido desligada enquanto o anterior rodava.
      if (!enabledProjects(store, store.domain(id)).some(item => item.key === entry.key)) { again = true; continue }
      try {
        mark(store, id, { key: entry.key, step: 'reading' })
        await verified(entry)
        const place = join(folder, entry.folder)
        if (row?.root && row.root !== entry.root) await removeInside(graphHome(store), place)
        await mirror(entry.root, place, { signal })
        const checkout = await checkoutOf(entry.root, signal)
        mark(store, id, { key: entry.key, step: 'indexing' })
        const counts = await rebuild(store, id, folder)
        saveGraphState(store, id, { dirty: false })
        project(store, id, entry.key, { ...checkout, folder: entry.folder, root: entry.root, at: now(), error: null, failures: 0, files: counts[entry.folder] ?? 0 })
      } catch (error) {
        if (disposed) return
        const detail = detailOf(error)
        // Outro processo segura o índice por alguns segundos: não é falha do projeto.
        if (detail === 'busy') return
        // O que falhou sai do espelho, para não derrubar também os próximos da fila.
        await removeInside(graphHome(store), join(folder, entry.folder)).catch(() => {})
        project(store, id, entry.key, failed(row, detail))
      } finally { if (!disposed) mark(store, id, null) }
    }
    await refresh(store, domain, folder)
    await bot(store, domain, folder)
  }

  async function refresh(store, domain, folder) {
    const state = graphState(store, domain.id)
    const ready = enabledProjects(store, domain).filter(row => state.projects[row.key]?.at)
    const { interval: minutes } = graphList(store, domain)
    const due = state.force || state.dirty || now() - (state.at ?? 0) >= minutes * minute
    if (!ready.length || !due || (!state.force && retryAt(state) > now())) return
    let changed = Boolean(state.dirty)
    try {
      mark(store, domain.id, { key: '*', step: 'syncing' })
      for (const entry of ready) {
        try {
          await verified(entry)
          const result = await mirror(entry.root, join(folder, entry.folder), { signal })
          changed ||= result.changed > 0
          project(store, domain.id, entry.key, { ...await checkoutOf(entry.root, signal), error: null, failures: 0 })
        } catch (error) {
          signal.throwIfAborted()
          project(store, domain.id, entry.key, { error: detailOf(error), failedAt: now(), failures: 1 })
        }
      }
      if (state.dirty) await rebuild(store, domain.id, folder)
      else if (changed || state.failures) { await open(store).sync(folder, signal); await confirm(store, domain.id, folder) }
      saveGraphState(store, domain.id, { at: now(), checkedAt: now(), dirty: false, force: false, error: null, failures: 0 })
    } catch (error) {
      if (disposed) return
      const detail = detailOf(error)
      if (detail !== 'busy') saveGraphState(store, domain.id, { ...failed(state, detail), force: false, ...(state.dirty ? { broken: true } : {}) })
    } finally { if (!disposed) mark(store, domain.id, null) }
  }

  // O bot ganha a ferramenta quando há o que consultar. Uma falha aqui não atrapalha o índice.
  async function bot(store, domain, folder) {
    const state = graphState(store, domain.id)
    if (!domain.botId || !state.at || (state.bot?.id === domain.botId && (state.bot.state === 'connected' || now() - state.bot.at < 60 * minute))) return
    const result = await connect(domain, { program: open(store).program, folder }, signal).catch(() => ({ state: 'failed' }))
    if (result && !disposed) { saveGraphState(store, domain.id, { bot: { id: domain.botId, at: now(), ...result } }); onChange() }
  }

  async function sweep() {
    do {
      again = false
      const store = getStore()
      const domains = store.list()
      for (const row of domains) {
        if (disposed) return
        // O que impede a equipe inteira, como uma pasta trocada, aparece na aba em vez de deixar a fila parada sem motivo.
        await team(store, store.domain(row.id)).catch(error => { if (!disposed) { saveGraphState(store, row.id, failed(graphState(store, row.id), detailOf(error))); onChange() } })
      }
      // Uma equipe excluída leva o índice dela junto.
      const live = new Set(domains.map(row => row.id))
      for (const id of graphStates(store)) if (!disposed && !live.has(id)) await drop(store, id).catch(() => {})
    } while (again && !disposed)
  }
  const tick = () => { if (busy) again = true; return busy ??= sweep().catch(() => {}).finally(() => { busy = null }) }
  const timer = setInterval(tick, interval)
  timer.unref?.()
  return {
    tick,
    tool: () => open(getStore()),
    /** Sincroniza já e tenta de novo o que falhou, sem esperar o intervalo. */
    force(domainId) {
      const store = getStore(), { projects } = graphState(store, domainId)
      saveGraphState(store, domainId, { force: true, failures: 0, projects: Object.fromEntries(Object.entries(projects).map(([key, row]) => [key, { ...row, failures: 0, error: null }])) })
      return tick()
    },
    dispose() { disposed = true; clearInterval(timer); controller.abort() },
  }
}
