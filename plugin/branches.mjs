import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { native } from './runtime.mjs'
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

async function inspect(target, call, signal) {
  const selector = 'path:' + target.root
  const [output, inventory, worktrees] = await Promise.all([
    git(target.root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads', 'refs/remotes'], signal),
    call(['worktree', 'list', '--repo', selector, '--limit', '200'], signal),
    git(target.root, ['worktree', 'list', '--porcelain', '-z'], signal),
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
  return { selector, refs, existing, remoteDefault }
}

// De onde veio a base sugerida. Sem pedido e sem padrão declarado, o Legion não escolhe: quem decide é a pessoa.
// Um pedido que não existe no repositório também para aqui, em vez de cair calado em outra branch.
export function suggestBase(refs, { requested = '', remoteDefault = '' } = {}) {
  const has = ref => Object.hasOwn(refs, ref)
  if (requested) {
    const found = [requested, 'refs/heads/' + requested, 'refs/remotes/origin/' + requested].find(has)
    return found ? { suggestedBase: found, baseSource: 'request' } : { suggestedBase: '', baseSource: 'missing', requestedBase: requested }
  }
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
  const prefix = domain.settings.prefix || 'feature/'
  return prefix + (job.item?.number || job.id.slice(0, 8)) + '-' + topic
}

export async function listDeliveryBranches(job, domain, { call = native, load, signal } = {}) {
  const targets = await targetsFor(job, domain, load, signal)
  return mapRepositories(targets, async target => {
    const { refs, existing, remoteDefault } = await inspect(target, call, signal)
    const bases = Object.keys(refs)
    return {
      repo: target.alias, bases, existing: existing.filter(row =>
        domain.settings.strategy !== 'isolated' || row.workspace !== target.root),
      suggestedBranch: suggestion(job, domain),
      ...suggestBase(refs, { requested: String(job.request.base || '').trim(), remoteDefault }),
    }
  })
}

async function checkout(target, workspace, branch, baseCommit, domain, targets, signal) {
  const { workspace: path, workspaceProof } = await resolveRepositoryCheckout(target, workspace, {
    verifiedSource: target, isolated: domain.settings.strategy === 'isolated', sourceRoots: targets.map(t => t.root), signal,
  })
  const [ref, head, status] = await Promise.all([
    git(path, ['symbolic-ref', '--quiet', 'HEAD'], signal),
    git(path, ['rev-parse', '--verify', 'HEAD'], signal),
    git(path, ['status', '--porcelain=v1', '--untracked-files=normal'], signal),
  ])
  check(ref.trim() === 'refs/heads/' + branch && !status, 'changed')
  await git(path, ['merge-base', '--is-ancestor', baseCommit, head.trim()], signal)
  return { workspace: path, workspaceProof, head: head.trim() }
}

export async function prepareDeliveryBranches(job, domain, choices, {
  call = native, load, signal, persist = async () => {}, persistIntent = async () => {}, isOccupied = async () => false,
} = {}) {
  check(domain.settings.write && Array.isArray(choices) && choices.length === job.request.repos.length, 'permission')
  const targets = await targetsFor(job, domain, load, signal)
  // Preflight every repository before any worktree is created.
  const prepared = await mapRepositories(targets, async target => {
    const matches = choices.filter(row => row?.repo === target.alias)
    check(matches.length === 1)
    const { mode, base, branch } = matches[0]
    check(['new', 'existing'].includes(mode) && fullRef(base) && branchName(branch))
    await git(target.root, ['check-ref-format', 'refs/heads/' + branch], signal)
    const { selector, refs, existing } = await inspect(target, call, signal)
    const baseCommit = refs[base]
    check(baseCommit && base.replace(/^refs\/(heads|remotes\/origin)\//, '') !== branch, 'branch')
    const receipt = job.branchBindings?.[target.alias]
    let intent = job.branchIntents?.[target.alias]
    if (intent && !receipt) {
      check(mode === 'new' && intent.baseRef === base && intent.branch === branch && intent.baseCommit === baseCommit, 'changed')
      if (!requestId(intent.requestId)) {
        // Without a request id the create cannot be replayed. Retry only if it left nothing behind.
        check(!Object.hasOwn(refs, 'refs/heads/' + branch) && !existing.some(row => row.branch === branch), 'unknown')
        intent = undefined
      }
    }
    if (receipt) check(receipt.mode === mode && receipt.baseRef === base && receipt.branch === branch &&
      receipt.baseCommit === baseCommit && receipt.workspace, 'changed')
    let verified
    let worktreeId
    if (receipt || mode === 'existing') {
      const candidates = existing.filter(row => row.branch === branch && (!receipt || row.workspace === receipt.workspace))
      check(candidates.length === 1, 'binding')
      worktreeId = candidates[0].worktreeId
      verified = await checkout(target, candidates[0].workspace, branch, baseCommit, domain, targets, signal)
      check(!await isOccupied(target.alias, verified.workspace), 'busy')
      if (receipt) check(receipt.head === verified.head, 'changed')
    } else if (!intent) {
      check(!Object.hasOwn(refs, 'refs/heads/' + branch) && !existing.some(row => row.branch === branch), 'conflict')
    }
    return { target, mode, base, baseCommit, branch, selector, verified, worktreeId, previous: receipt, intent }
  })
  const confirmed = {}
  for (const row of prepared) {
    const { target, mode, base, baseCommit, branch, selector, previous, intent } = row
    let { verified, worktreeId } = row
    if (!verified) {
      const expected = { baseRef: base, baseCommit, branch, ...(intent?.requestId ? { requestId: intent.requestId } : {}) }
      if (!intent) await persistIntent(target.alias, expected)
      let result
      try {
        result = await call(['worktree', 'create', '--repo', selector, '--name', branch,
          '--base-branch', base, '--branch', branch, '--setup', 'skip', '--no-parent',
          ...(intent ? ['--retry-request', intent.requestId] : [])], signal)
      } catch (error) {
        if (!intent && requestId(error.requestId)) {
          await persistIntent(target.alias, { ...expected, requestId: error.requestId })
        }
        throw error
      }
      const candidates = (await inspect(target, call, signal)).existing.filter(item => item.branch === branch)
      check(candidates.length === 1, 'changed')
      const created = result?.worktree || result
      const { workspace } = orcaIdentity(created)
      check(workspace === candidates[0].workspace, 'changed')
      worktreeId = candidates[0].worktreeId
      verified = await checkout(target, workspace, branch, baseCommit, domain, targets, signal)
      check(verified.head === baseCommit && !await isOccupied(target.alias, verified.workspace), 'changed')
    }
    const receipt = { mode, base: base.replace(/^refs\/(heads|remotes\/origin)\//, ''),
      baseRef: base, baseCommit, branch, ...verified, ...(worktreeId ? { worktreeId } : {}) }
    if (!previous) await persist(target.alias, receipt)
    Object.defineProperty(confirmed, target.alias, { value: receipt, enumerable: true })
  }
  return confirmed
}
