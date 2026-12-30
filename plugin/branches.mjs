import { graphOf } from './projects.mjs'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { setting } from './team-options.mjs'
import { containsCredential } from './profiles.mjs'
import { environmentDoctor, native } from './runtime.mjs'
import { resolveRepositoryCheckout, validateRepositoryBindings } from './revisions.mjs'
import { repositoryTargets, verifiedRepositoryTarget } from './targets.mjs'

const exec = promisify(execFile)
const fullRef = value => typeof value === 'string' && /^refs\/(heads|remotes\/origin)\/[a-z\d][a-z\d._/-]{0,200}$/i.test(value)
const requestId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:._-]{0,255}$/i.test(value)
const branchName = value => typeof value === 'string' && /^[a-z\d][a-z\d._/-]{0,200}$/i.test(value)

async function git(root, args, signal) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const { stdout } = await exec('git', [
    '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args,
  ], { env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, signal, timeout: 5000, maxBuffer: 1024 * 1024, windowsHide: true })
  return stdout
}

function check(condition, code = 'branch') {
  if (!condition) throw new Error(code)
}

async function mapRepositories(rows, inspectRepository) {
  const results = []
  const parallel = 4
  for (let offset = 0; offset < rows.length; offset += parallel) {
    results.push(...await Promise.all(rows.slice(offset, offset + parallel).map(inspectRepository)))
  }
  return results
}

function orcaIdentity(row) {
  const id = row?.id || row?.worktreeId
  const workspace = row?.path || row?.worktreePath || (typeof id === 'string' ? id.replace(/^[^:]+::/, '') : null)
  return { id, workspace }
}

function orcaPaths(result) {
  check(Array.isArray(result?.worktrees) && !result.truncated, 'binding')
  return result.worktrees.flatMap(row => {
    if (row.hostId && row.hostId !== 'local') return []
    const { id, workspace } = orcaIdentity(row)
    return typeof workspace === 'string' && isAbsolute(workspace) ? [[workspace, id]] : []
  })
}

// O que o Orca guarda para o repositório: a base dos worktrees novos e a política de setup.
// Uma leitura que falha vira null. Nada aqui é adivinhado.
async function orcaRepository(selector, call, signal) {
  try {
    const reply = await call(['repo', 'show', '--repo', selector], signal)
    const repo = reply?.repo ?? reply
    return repo && typeof repo === 'object' && !Array.isArray(repo) ? repo : null
  } catch (error) {
    if (signal?.aborted) throw error
    return null
  }
}

async function inspect(target, call, signal, { repository = false } = {}) {
  const selector = 'path:' + target.root
  const [output, inventory, worktrees, orcaRepo] = await Promise.all([
    git(target.root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads', 'refs/remotes'], signal),
    call(['worktree', 'list', '--repo', selector, '--limit', '200'], signal),
    git(target.root, ['worktree', 'list', '--porcelain', '-z'], signal),
    repository ? orcaRepository(selector, call, signal) : null,
  ])
  const rows = output.trimEnd().split('\n').map(line => line.split('\0'))
  const refs = Object.fromEntries(rows.filter(([ref, , symref]) => fullRef(ref) && !symref).map(([ref, hash]) => [ref, hash]))
  // origin/HEAD aponta para a branch padrão que o remoto declarou. É a única escolha que não é palpite.
  const head = rows.find(([ref]) => ref === 'refs/remotes/origin/HEAD')?.[2]
  const remoteDefault = head && Object.hasOwn(refs, head) ? head : ''
  const orca = new Map(orcaPaths(inventory))
  const existing = worktrees.split('\0\0').flatMap(block => {
    const [path, , ref] = block.split('\0')
    const workspace = path.slice('worktree '.length)
    if (!path.startsWith('worktree ') || !ref?.startsWith('branch refs/heads/') || !orca.has(workspace)) return []
    return [{ workspace, worktreeId: orca.get(workspace), branch: ref.slice('branch refs/heads/'.length) }]
  })
  return { selector, refs, existing, remoteDefault, orcaRepo }
}

// De onde veio a base sugerida. Sem pedido e sem padrão declarado, o Legion não escolhe: quem decide é a pessoa.
// Um pedido que não existe no repositório também para aqui, em vez de cair calado em outra branch.
// A ordem é de quem falou mais perto da entrega: o pedido, a base que a pessoa fixou para o repositório no Orca,
// a branch padrão do remoto e, por fim, a convenção.
export function suggestBase(refs, { requested = '', orcaBase = '', remoteDefault = '' } = {}) {
  const has = ref => Object.hasOwn(refs, ref)
  const resolve = name => [name, 'refs/heads/' + name, 'refs/remotes/' + name, 'refs/remotes/origin/' + name].find(has)
  if (requested) {
    const found = resolve(requested)
    return found ? { suggestedBase: found, baseSource: 'request' } : { suggestedBase: '', baseSource: 'missing', requestedBase: requested }
  }
  const configured = orcaBase && resolve(orcaBase)
  if (configured) return { suggestedBase: configured, baseSource: 'orca' }
  if (remoteDefault && has(remoteDefault)) return { suggestedBase: remoteDefault, baseSource: 'remote' }
  const usual = ['refs/remotes/origin/main', 'refs/heads/main', 'refs/remotes/origin/master', 'refs/heads/master'].find(has)
  return usual ? { suggestedBase: usual, baseSource: 'convention' } : { suggestedBase: '', baseSource: 'none' }
}

async function targetsFor(job, domain, load, signal) {
  const current = repositoryTargets(domain)
  const bindings = job.repositoryBindings || current
  const selected = job.request.repos.map(repo => bindings.find(item => item.alias === repo))
  check(selected.every(target => target && current.some(item =>
    ['key', 'root', 'hostId', 'commonDir', 'projectId', 'alias'].every(key => target[key] === item[key])
  )), 'binding')
  const verified = await validateRepositoryBindings(selected, { load, signal })
  return mapRepositories(selected, target =>
    verified.find(item => item.alias === target.alias) || verifiedRepositoryTarget(target, { signal })
  )
}

function suggestion(job, domain) {
  const topic = String(job.request.title).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z\d]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'entrega'
  const name = (job.item?.number || job.id.slice(0, 8)) + '-' + topic
  // Seguindo o Orca, o prefixo é o que estiver configurado nele. O Legion propõe só o nome.
  return setting(domain, 'branchNaming') === 'orca' ? name : (domain.settings.prefix || 'feature/') + name
}

const orcaBaseOf = repo => typeof repo?.worktreeBaseRef === 'string' ? repo.worktreeBaseRef.trim() : ''
// true roda, false pula, null quando a política do repositório não pôde ser lida no Orca.
function setupRuns(policy, repo) {
  if (policy !== 'inherit') return policy === 'run'
  return repo ? repo.hookSettings?.setupRunPolicy === 'run-by-default' : null
}

// O que diverge entre a equipe e o Orca neste repositório. Serve à prévia e ao diagnóstico: informa, não bloqueia.
export function orcaDivergence(domain, repo, { base = '', baseSource = '' } = {}) {
  const found = []
  const orcaBase = orcaBaseOf(repo)
  const short = ref => ref.replace(/^refs\/(heads|remotes\/origin|remotes)\//, '')
  if (orcaBase && base && baseSource !== 'orca' && short(base) !== short(orcaBase)) found.push({ kind: 'base', orca: orcaBase, legion: short(base) })
  if (setting(domain, 'setup') === 'skip' && repo?.hookSettings?.setupRunPolicy === 'run-by-default' &&
      String(repo.hookSettings.scripts?.setup || '').trim()) found.push({ kind: 'setup' })
  return found
}

// O que o diagnóstico da equipe precisa saber de cada projeto, lido de uma vez: cadastro e política no Orca,
// base sugerida e se há remoto para o PR.
export async function repositoryFacts(target, { call = native, signal } = {}) {
  const [inspected, remotes] = await Promise.all([
    inspect(target, call, signal, { repository: true }).catch(error => {
      if (signal?.aborted) throw error
      return null
    }),
    git(target.root, ['remote'], signal).catch(() => null),
  ])
  if (!inspected) return { alias: target.alias, root: target.root, readable: false }
  const { refs, remoteDefault, orcaRepo } = inspected
  return {
    alias: target.alias, root: target.root, readable: true, orcaRepo,
    hasOrigin: remotes === null ? null : remotes.split('\n').includes('origin'),
    orcaBase: orcaBaseOf(orcaRepo), ...suggestBase(refs, { orcaBase: orcaBaseOf(orcaRepo), remoteDefault }),
  }
}

export async function listDeliveryBranches(job, domain, { call = native, load, signal } = {}) {
  const targets = await targetsFor(job, domain, load, signal)
  const naming = setting(domain, 'branchNaming'), policy = setting(domain, 'setup')
  return mapRepositories(targets, async target => {
    const { refs, existing, remoteDefault, orcaRepo } = await inspect(target, call, signal, { repository: true })
    const pull = job.request.pull
    if (pull) {
      const base = ['refs/remotes/origin/', 'refs/heads/'].map(prefix => prefix + pull.baseRef).find(ref => refs[ref] === pull.base)
      const matches = existing.filter(row => row.branch === pull.headRef && row.workspace !== target.root)
      const local = refs['refs/heads/' + pull.headRef]
      const create = !local && !matches.length && refs['refs/remotes/origin/' + pull.headRef] === pull.head
      check(base && (create || (matches.length === 1 && local === pull.head)), 'binding')
      return { repo: target.alias, bases: [base], existing: matches, suggestedBranch: pull.headRef,
        suggestedBase: base, baseSource: 'pull', pinnedPull: true, pullMode:create ? 'new' : 'existing', naming, setup: policy, setupRuns: false }
    }
    const bases = Object.keys(refs)
    const base = suggestBase(refs, { requested: String(job.request.base || '').trim(), orcaBase: orcaBaseOf(orcaRepo), remoteDefault })
    return {
      repo: target.alias, bases, existing: existing.filter(row =>
        domain.settings.strategy !== 'isolated' || row.workspace !== target.root),
      suggestedBranch: suggestion(job, domain),
      ...base,
      naming, setup: policy, setupRuns: setupRuns(policy, orcaRepo),
      // Projetos de que este depende nesta entrega: a escrita nele espera a deles.
      after: graphOf(job.request)[target.alias] ?? [],
      divergences: orcaDivergence(domain, orcaRepo, { base: base.suggestedBase, baseSource: base.baseSource }),
    }
  })
}

const setupWindow = 15 * 60 * 1000
function setupProblem(code, detail = '') {
  const text = String(detail).replace(/\s+/g, ' ').trim().slice(-600)
  return Object.assign(new Error(code), { detail: containsCredential(text) ? '' : text })
}

// Script que a pessoa cadastrou para o repositório no Orca, com as mesmas variáveis que o Orca entrega a ele.
async function localSetup(script, { root, workspace, signal }) {
  const folder = await mkdtemp(join(tmpdir(), 'legion-setup-'))
  try {
    const file = join(folder, 'setup.sh')
    await writeFile(file, script, { mode: 0o700 })
    await exec('bash', [file], { cwd: workspace, signal, timeout: setupWindow, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, ORCA_ROOT_PATH: root, ORCA_WORKTREE_PATH: workspace } })
  } catch (error) {
    if (signal?.aborted) throw error
    throw setupProblem('projectSetup', [error.code != null ? 'código ' + error.code : '', error.stderr || error.stdout || ''].join(' '))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

// O Orca roda o setup num terminal que não avisa quando termina nem com que código saiu. Aqui ele roda até o fim,
// antes de qualquer agente entrar na worktree: primeiro o do orca.yaml, pelo próprio Orca; sem ele, o script local.
async function projectSetup(target, workspace, repo, { doctor, shell, signal }) {
  let checks
  try { checks = await doctor(workspace, { setup: true, signal, timeout: setupWindow }) } catch (error) {
    if (signal?.aborted) throw error
    throw setupProblem('projectSetup', 'O Orca não respondeu ao pedido de setup.')
  }
  const ran = checks.find(row => row.id === 'setup.run')
  if (ran) {
    if (ran.status !== 'pass') throw setupProblem('projectSetup', [ran.message, ran.remediation].filter(Boolean).join(' '))
    return 'orca'
  }
  const script = repo?.hookSettings?.scripts?.setup
  if (typeof script !== 'string' || !script.trim()) return 'none'
  await shell(script, { root: target.root, workspace, signal })
  return 'local'
}

async function checkout(target, workspace, branch, baseCommit, domain, targets, signal, dirty = 'changed') {
  const { workspace: path, workspaceProof } = await resolveRepositoryCheckout(target, workspace, {
    verifiedSource: target, isolated: domain.settings.strategy === 'isolated', sourceRoots: targets.map(t => t.root), signal,
  })
  const [ref, head, status] = await Promise.all([
    git(path, ['symbolic-ref', '--quiet', 'HEAD'], signal),
    git(path, ['rev-parse', '--verify', 'HEAD'], signal),
    git(path, ['status', '--porcelain=v1', '--untracked-files=normal'], signal),
  ])
  check(ref.trim() === 'refs/heads/' + branch, 'changed')
  if (status) throw dirty === 'changed' ? new Error('changed') : setupProblem(dirty, leftovers(status))
  await git(path, ['merge-base', '--is-ancestor', baseCommit, head.trim()], signal)
  return { workspace: path, workspaceProof, head: head.trim() }
}

const leftovers = status => status.split('\n').filter(Boolean).slice(0, 5).map(line => line.slice(3)).join(', ')
// Nome que o Orca pode ter prefixado: 'pessoa/48-tema' é o pedido '48-tema'.
const named = (actual, name, loose) => actual === name || (loose && actual.endsWith('/' + name))

export async function prepareDeliveryBranches(job, domain, choices, {
  call = native, load, signal, persist = async () => {}, persistIntent = async () => {}, isOccupied = async () => false,
  readPull, report = async () => {}, doctor = environmentDoctor, shell = localSetup,
} = {}) {
  check(domain.settings.write && Array.isArray(choices) && choices.length === job.request.repos.length, 'permission')
  const targets = await targetsFor(job, domain, load, signal)
  const naming = setting(domain, 'branchNaming'), policy = setting(domain, 'setup')
  // Preflight every repository before any worktree is created.
  const prepared = await mapRepositories(targets, async target => {
    const matches = choices.filter(row => row?.repo === target.alias)
    check(matches.length === 1)
    const { mode, base, branch } = matches[0]
    check(['new', 'existing'].includes(mode) && fullRef(base) && branchName(branch))
    await git(target.root, ['check-ref-format', 'refs/heads/' + branch], signal)
    const { selector, refs, existing, orcaRepo } = await inspect(target, call, signal, { repository: policy !== 'skip' })
    const baseCommit = refs[base]
    const pull = job.request.pull
    if (pull) {
      check(pull.repo === target.alias && branch === pull.headRef &&
        baseCommit === pull.base && base.replace(/^refs\/(heads|remotes\/origin)\//, '') === pull.baseRef, 'changed')
      const { verifyPullTarget } = await import('./pull-intake.mjs')
      if (mode === 'new' && !job.branchBindings?.[target.alias]) {
        check(refs['refs/remotes/origin/' + branch] === pull.head && !refs['refs/heads/' + branch], 'changed')
      }
      await verifyPullTarget(pull, readPull, { review: pull.mode === 'address' })
      const { reviewLink } = await import('./hosts.mjs')
      for (const remote of [['origin'], ['--push', 'origin']]) {
        const value = (await git(target.root, ['remote','get-url','--all',...remote], signal)).trim()
        check(!value.includes('\n') && reviewLink(pull.url, value), 'binding')
      }
    }
    check(baseCommit && base.replace(/^refs\/(heads|remotes\/origin)\//, '') !== branch, 'branch')
    const receipt = job.branchBindings?.[target.alias]
    // Seguindo o Orca, o pedido é só o nome: o prefixo e o desempate vêm do recibo da criação.
    const orcaNamed = !pull && mode === 'new' && (receipt ? receipt.requested !== undefined : naming === 'orca')
    const taken = () => Object.keys(refs).some(ref => ref.startsWith('refs/heads/') && named(ref.slice(11), branch, orcaNamed)) ||
      existing.some(row => named(row.branch, branch, orcaNamed))
    let intent = job.branchIntents?.[target.alias]
    if (intent && !receipt) {
      check(mode === 'new' && intent.baseRef === base && intent.branch === branch && intent.baseCommit === baseCommit, 'changed')
      if (!requestId(intent.requestId)) {
        // Without a request id the create cannot be replayed. Retry only if it left nothing behind.
        check(!taken(), 'unknown')
        intent = undefined
      }
    }
    if (receipt) check(receipt.mode === mode && receipt.baseRef === base && (receipt.requested ?? receipt.branch) === branch &&
      receipt.baseCommit === baseCommit && receipt.workspace, 'changed')
    const actual = receipt?.branch ?? branch
    let verified
    let worktreeId
    if (receipt || mode === 'existing') {
      const candidates = existing.filter(row => row.branch === actual && (!receipt || row.workspace === receipt.workspace))
      check(candidates.length === 1, 'binding')
      worktreeId = candidates[0].worktreeId
      verified = await checkout(target, candidates[0].workspace, actual, pull?.ancestor ?? baseCommit, domain, targets, signal,
        receipt?.setup === 'pending' ? 'setupChanged' : 'changed').catch(async error => {
        if (error.message === 'setupChanged') await report(target.alias, { setup: 'changed', detail: error.detail })
        throw error
      })
      if (pull) check(verified.head === pull.head && verified.workspace !== target.root && worktreeId, 'changed')
      check(!await isOccupied(target.alias, verified.workspace), 'busy')
      if (receipt) check(receipt.head === verified.head, 'changed')
    } else if (!intent && !orcaNamed) {
      check(!taken(), 'conflict')
    }
    // Só uma worktree nova recebe setup. A que já existia fica como a pessoa deixou.
    const runs = mode === 'new' && (receipt ? receipt.setup === 'pending' : setupRuns(policy, orcaRepo))
    if (runs === null) {
      await report(target.alias, { setup: 'unread' })
      throw setupProblem('projectSetup')
    }
    return { target, mode, base, baseCommit, branch, selector, verified, worktreeId, previous: receipt, intent, orcaNamed, orcaRepo, runs }
  })
  const confirmed = {}
  for (const row of prepared) {
    const { target, mode, base, baseCommit, branch, selector, previous, intent, orcaNamed, orcaRepo, runs } = row
    let { verified, worktreeId } = row
    let actual = previous?.branch ?? branch
    if (!verified) {
      const expected = { baseRef: base, baseCommit, branch, ...(intent?.requestId ? { requestId: intent.requestId } : {}) }
      if (!intent) await persistIntent(target.alias, expected)
      let result
      try {
        // O setup fica sempre fora da criação: o Legion o roda depois, até o fim, quando a equipe pede.
        result = await call(['worktree', 'create', '--repo', selector, '--name', branch,
          '--base-branch', job.request.pull ? 'refs/remotes/origin/' + branch : base, ...(orcaNamed ? [] : ['--branch', branch]), '--setup', 'skip', '--no-parent',
          ...(intent ? ['--retry-request', intent.requestId] : [])], signal)
      } catch (error) {
        if (!intent && requestId(error.requestId)) {
          await persistIntent(target.alias, { ...expected, requestId: error.requestId })
        }
        throw error
      }
      const created = result?.worktree || result
      if (orcaNamed) actual = String(created?.branch || '').replace(/^refs\/heads\//, '')
      check(branchName(actual), 'changed')
      const candidates = (await inspect(target, call, signal)).existing.filter(item => item.branch === actual)
      check(candidates.length === 1, 'changed')
      const { workspace } = orcaIdentity(created)
      check(workspace === candidates[0].workspace, 'changed')
      worktreeId = candidates[0].worktreeId
      const expectedHead = job.request.pull?.head ?? baseCommit
      verified = await checkout(target, workspace, actual, expectedHead, domain, targets, signal)
      check(verified.head === expectedHead && !await isOccupied(target.alias, verified.workspace), 'changed')
    }
    let receipt = { mode, base: base.replace(/^refs\/(heads|remotes\/origin)\//, ''),
      baseRef: base, baseCommit, branch: actual, ...(orcaNamed ? { requested: branch } : {}),
      ...verified, ...(worktreeId ? { worktreeId } : {}),
      ...(runs ? { setup: 'pending' } : previous?.setup ? { setup: previous.setup } : {}) }
    // O recibo é gravado antes do setup: se ele falhar, a nova tentativa reencontra a worktree em vez de criar outra.
    if (!previous) await persist(target.alias, receipt)
    if (runs) {
      try {
        const ran = await projectSetup(target, verified.workspace, orcaRepo, { doctor, shell, signal })
        const status = await git(verified.workspace, ['status', '--porcelain=v1', '--untracked-files=normal'], signal)
        // Setup instala dependências. O que ele deixa versionável entraria na entrega sem ninguém ter escrito.
        if (status) throw setupProblem('setupChanged', leftovers(status))
        receipt = { ...receipt, setup: ran }
      } catch (error) {
        if (['projectSetup', 'setupChanged'].includes(error.message)) {
          await report(target.alias, { setup: error.message === 'setupChanged' ? 'changed' : 'failed', detail: error.detail })
        }
        throw error
      }
      await persist(target.alias, receipt)
    }
    Object.defineProperty(confirmed, target.alias, { value: receipt, enumerable: true })
  }
  return confirmed
}
