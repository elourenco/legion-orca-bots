import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { readLocal } from './orca.mjs'

export function canonicalWorkspacePath(folder) {
  if (typeof folder !== 'string') return null
  const path = folder.trim()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2), '.')
  return isAbsolute(path) ? join(path, '.') : null
}

function repositoryPath(folder, name) {
  const root = canonicalWorkspacePath(folder)
  if (!root || typeof name !== 'string' || !name.trim() || isAbsolute(name) ||
      name.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) return null
  return join(root, name)
}

// The CLI selector "active" resolves its working directory, not the focused tab.
// Use the host's workspace identity, then resolve the checkout by local project ID.
export async function activeRepository(host, signal) {
  const context = await host.call('workspace.readContext', {})
  if (!context?.workspaceId) return null
  signal?.throwIfAborted()
  const [{ workspaces }, { projects }] = await Promise.all([
    host.call('workspace.list', {}), host.call('project.list', {}),
  ])
  signal?.throwIfAborted()
  const matches = workspaces.filter(row => row.id === context.workspaceId)
  const current = matches[0]
  if (matches.length !== 1 || current.hostId !== 'local' || !current.projectId) return null
  const owners = projects.filter(row => row.id === current.projectId && row.hostId === 'local')
  if (owners.length !== 1 || typeof owners[0].path !== 'string' || !isAbsolute(owners[0].path)) return null
  return join(owners[0].path, '.')
}

export function includesRepository(fields, active) {
  if (!active || !fields) return false
  const extra = fields.scope === 'group' ? (fields.repos || '').split(',') : []
  return [fields.ui, fields.automacao, ...extra].some(name =>
    repositoryPath(fields.workspace, name?.trim()) === active)
}

export function matchingDraft(drafts, active) {
  const matches = drafts.filter(draft => includesRepository(draft.fields, active))
  return matches.length === 1 ? matches[0].id : null
}

export async function projectCoverage({ workspace, names }, signal, read = readLocal) {
  if (!canonicalWorkspacePath(workspace) || !Array.isArray(names) || names.length > 130 ||
      names.some(name => typeof name !== 'string' || name.length > 256)) throw new Error('setup')
  const [{ repos }, { projects }] = await Promise.all([
    read(['repo', 'list'], signal), read(['project', 'list'], signal),
  ])
  if (!Array.isArray(repos) || !Array.isArray(projects)) throw new Error('unavailable')
  return names.map(name => {
    const path = repositoryPath(workspace, name)
    if (!path) return 'Confira o caminho'
    const matches = repos.filter(repo => repo.path && join(repo.path, '.') === path)
    if (!matches.length) return 'Pasta fora do inventário'
    if (matches.length !== 1 || !matches[0].id) return 'Cadastro ambíguo'
    const owners = projects.filter(project => Array.isArray(project.sourceRepoIds) &&
      project.sourceRepoIds.includes(matches[0].id))
    if (!owners.length) return 'Sem projeto identificado'
    if (owners.length !== 1) return 'Vários projetos no Orca'
    return owners[0].displayName ? 'Projeto · ' + owners[0].displayName : 'Projeto sem nome'
  })
}
