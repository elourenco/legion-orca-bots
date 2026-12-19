import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const maxTargets = 130
const identifier = value => typeof value === 'string' && /^[^\x00-\x1f\x7f]{1,256}$/.test(value)
const displayName = value => typeof value === 'string' &&
  /^[^\x00-\x1f\x7f]{1,128}$/.test(value) && value.trim() === value
const aliasName = value => typeof value === 'string' && /^[\p{L}\d][\p{L}\d._ -]{0,127}$/u.test(value) &&
  value.trim() === value && !Object.hasOwn(Object.prototype, value)
const absolute = path => typeof path === 'string' && isAbsolute(path) && !/[\0\r\n]/.test(path)
const canonical = path => absolute(path) && resolve(path) === path
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const projectKey = id => 'project-' + hash(['local', id])
const fold = value => value.normalize('NFC').toLowerCase()
const unique = (rows, key) => new Set(rows.map(key)).size === rows.length

function check(condition, code = 'target') {
  if (!condition) throw new Error(code)
}

function validateTargets(targets, complete = true) {
  check(Array.isArray(targets) && targets.length > 0 && targets.length <= maxTargets)
  const fields = ['key', 'hostId', 'projectId', 'root', 'commonDir', 'name', 'alias', 'primary']
  check(targets.every(target => target && Object.getPrototypeOf(target) === Object.prototype &&
    Object.keys(target).length === fields.length && fields.every(key => Object.hasOwn(target, key)) &&
    target.hostId === 'local' && identifier(target.projectId) && target.key === projectKey(target.projectId) &&
    canonical(target.root) && canonical(target.commonDir) && displayName(target.name) && aliasName(target.alias) &&
    typeof target.primary === 'boolean'
  ))
  check((!complete || targets.filter(target => target.primary).length === 1) && unique(targets, target => target.key) &&
    unique(targets, target => target.root) && unique(targets, target => fold(target.alias)))
  return targets
}

export function targetDomainFields(targets, projectGroupId) {
  validateTargets(targets)
  check(projectGroupId === undefined || identifier(projectGroupId))
  const primary = targets.find(target => target.primary)
  const ordered = [primary, ...targets.filter(target => !target.primary)]
  return {
    workspace: primary.root,
    repos: ordered.map(target => target.alias),
    targets: ordered,
    ...(projectGroupId !== undefined ? { projectGroupId } : {}),
  }
}

export function repositoryTargets(domain) {
  if (domain.targets !== undefined) return targetDomainFields(domain.targets, domain.projectGroupId).targets
  check(absolute(domain.workspace) && Array.isArray(domain.repos), 'binding')
  return domain.repos.map((alias, index) => {
    check(typeof alias === 'string' && alias && alias !== '.' && alias !== '..' &&
      !/[\\/\0\r\n]/.test(alias), 'binding')
    const root = resolve(domain.workspace, alias)
    return {
      key: 'legacy-' + hash(['local', root]),
      hostId: 'local',
      projectId: null,
      root,
      commonDir: null,
      name: alias,
      alias,
      primary: index === 0,
    }
  })
}

// The host can have Git variables set for a different checkout. Derive the
// identity only from the selected directory.
const gitEnvironment = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_OPTIONAL_LOCKS: '0',
})

async function verifyWorktreeBackpointer(gitDir, root) {
  const pointer = await open(join(gitDir, 'gitdir'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await pointer.stat()
    check(info.isFile() && info.size > 0 && info.size < 65536, 'binding')
    const buffer = Buffer.alloc(info.size + 1)
    const { bytesRead } = await pointer.read(buffer)
    check(bytesRead === info.size, 'binding')
    const path = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)).replace(/\r?\n$/, '')
    check(path && !/[\0\r\n]/.test(path) && await realpath(resolve(gitDir, path)) === join(root, '.git'), 'binding')
  } finally {
    await pointer.close()
  }
}

export async function repositoryIdentity(path, { signal } = {}) {
  signal?.throwIfAborted()
  check(absolute(path), 'binding')
  try {
    const root = await realpath(path)
    const { stdout } = await run('git', [
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, 'rev-parse',
      '--path-format=absolute', '--is-inside-work-tree', '--show-toplevel', '--git-common-dir', '--absolute-git-dir',
    ], { signal, timeout: 5000, maxBuffer: 65536, windowsHide: true, env: gitEnvironment() })
    const [inside, topLevel, common, checkout, tail, ...extra] = stdout.split('\n')
    check(inside === 'true' && absolute(topLevel) && absolute(common) && absolute(checkout) &&
      tail === '' && !extra.length, 'binding')
    const [confirmedRoot, commonDir, gitDir] = await Promise.all([realpath(topLevel), realpath(common), realpath(checkout)])
    check(confirmedRoot === root && await realpath(path) === root &&
      canonical(root) && canonical(commonDir) && canonical(gitDir), 'binding')
    const directories = await Promise.all([stat(commonDir), stat(gitDir)])
    check(directories.every(directory => directory.isDirectory()), 'binding')
    if (gitDir !== commonDir) await verifyWorktreeBackpointer(gitDir, root)
    signal?.throwIfAborted()
    return { root, commonDir, gitDir }
  } catch {
    signal?.throwIfAborted()
    throw new Error('binding')
  }
}

export async function verifiedRepositoryTarget(target, options) {
  check(target?.hostId === 'local', 'binding')
  const identity = await repositoryIdentity(target.root, options)
  if (target.projectId != null) {
    check(identity.root === target.root && identity.commonDir === target.commonDir, 'binding')
  } else {
    // Legacy authorizes a child of its workspace. Keep rejecting a child
    // symlink that would replace this authorization with another repository.
    const workspace = await realpath(resolve(target.root, '..'))
    check(identity.root === join(workspace, target.alias), 'binding')
  }
  return { ...target, ...identity }
}

async function mapTargets(rows, fn) {
  const results = []
  for (let offset = 0; offset < rows.length; offset += 8) {
    results.push(...await Promise.all(rows.slice(offset, offset + 8).map(fn)))
  }
  return results
}

function automaticAlias(name) {
  const plain = name.replace(/[^\p{L}\d._ -]/gu, '-').replace(/^[^\p{L}\d]+/u, '').trim().slice(0, 128).trim()
  return aliasName(plain) ? plain : 'projeto'
}

function fillAliases(rows) {
  const explicit = rows.filter(row => row.alias)
  check(unique(explicit, row => fold(row.alias)))
  const occupied = new Set(explicit.map(row => fold(row.alias)))
  const pending = rows.filter(row => !row.alias)
  const counts = new Map()
  for (const row of pending) {
    const base = fold(automaticAlias(row.name))
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }
  for (const row of pending) {
    const base = automaticAlias(row.name)
    if (counts.get(fold(base)) === 1 && !occupied.has(fold(base))) {
      row.alias = base
      occupied.add(fold(base))
    }
  }
  for (const row of pending.filter(row => !row.alias)) {
    const base = automaticAlias(row.name)
    const suffix = row.key.slice(-12)
    let alias = `${base.slice(0, 115).trim()}-${suffix}`
    for (let counter = 2; occupied.has(fold(alias)); counter++) {
      alias = `${base.slice(0, 108).trim()}-${suffix}-${counter}`
    }
    row.alias = alias
    occupied.add(fold(alias))
  }
}

export async function selectedRepositoryTargets(projects, { primaryProjectId, signal } = {}) {
  check(Array.isArray(projects) && projects.length > 0 && projects.length <= maxTargets &&
    projects.every(p => p?.hostId === 'local' && identifier(p.id) && absolute(p.path) &&
      (p.alias === undefined || aliasName(p.alias))) && unique(projects, project => project.id))
  const primary = primaryProjectId ?? projects[0].id
  check(projects.some(project => project.id === primary))
  const targets = await mapTargets(projects, async project => {
    const { root, commonDir } = await repositoryIdentity(project.path, { signal })
    const proposed = project.name ?? project.displayName
    return {
      key: projectKey(project.id),
      hostId: 'local',
      projectId: project.id,
      root,
      commonDir,
      name: displayName(proposed) ? proposed : 'Projeto Orca',
      alias: project.alias,
      primary: project.id === primary,
    }
  })
  fillAliases(targets)
  return targetDomainFields(targets).targets
}

function inventoryById(projects) {
  check(Array.isArray(projects), 'binding')
  const byId = new Map()
  for (const project of projects) {
    if (project?.hostId !== 'local' || !identifier(project.id)) continue
    byId.set(project.id, byId.has(project.id) ? null : project)
  }
  return byId
}

export async function verifyTargetInventory(targets, projects, { signal } = {}) {
  validateTargets(targets, false)
  const byId = inventoryById(projects)
  return mapTargets(targets, async target => {
    const project = byId.get(target.projectId)
    check(absolute(project?.path), 'binding')
    const verified = await verifiedRepositoryTarget(target, { signal })
    check(await realpath(project.path).catch(() => null) === verified.root, 'binding')
    return verified
  })
}

export async function repairedRepositoryTargets(targets, projects, { signal } = {}) {
  validateTargets(targets)
  const byId = inventoryById(projects)
  const repaired = await mapTargets(targets, async target => {
    const path = byId.get(target.projectId)?.path
    check(absolute(path), 'binding')
    const { root, commonDir } = await repositoryIdentity(path, { signal })
    return { ...target, root, commonDir }
  })
  return targetDomainFields(repaired).targets
}
