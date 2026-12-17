import { homedir } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'
import { readLocal } from './orca.mjs'

function rootPath(folder) {
  if (typeof folder !== 'string' || !folder.trim()) return null
  if (folder.startsWith('~/')) return join(homedir(), folder.slice(2))
  return isAbsolute(folder) ? normalize(folder) : null
}

function repositoryPath(folder, name) {
  const root = rootPath(folder)
  if (!root || typeof name !== 'string' || !name.trim() || isAbsolute(name) ||
      name.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) return null
  return join(root, name)
}

// Resolve the main checkout even when the active worktree is elsewhere.
// Never infer a match from a display name or a branch name.
export async function activeRepository(signal, read = readLocal) {
  const { worktree } = await read(['worktree', 'show', '--worktree', 'active'], signal)
  if (worktree?.hostId !== 'local' || !worktree.repoId) return null
  const { repos } = await read(['repo', 'list'], signal)
  const matches = repos.filter(repo => repo.id === worktree.repoId)
  return matches.length === 1 && matches[0].path ? normalize(matches[0].path) : null
}

export function matchingDraft(drafts, active) {
  if (!active) return null
  const matches = drafts.filter(({ fields }) => {
    const extra = fields.scope === 'group' ? (fields.repos || '').split(',') : []
    return [fields.ui, fields.automacao, ...extra].some(name =>
      repositoryPath(fields.workspace, name?.trim()) === active)
  })
  return matches.length === 1 ? matches[0].id : null
}

export async function projectCoverage({ workspace, names }, signal, read = readLocal) {
  if (!rootPath(workspace) || !Array.isArray(names) || names.length > 130 ||
      names.some(name => typeof name !== 'string' || name.length > 256)) throw new Error('setup')
  const [{ repos }, { projects }] = await Promise.all([
    read(['repo', 'list'], signal), read(['project', 'list'], signal),
  ])
  if (!Array.isArray(repos) || !Array.isArray(projects)) throw new Error('unavailable')
  return names.map(name => {
    const path = repositoryPath(workspace, name)
    if (!path) return 'Confira o caminho'
    const matches = repos.filter(repo => repo.path && normalize(repo.path) === path)
    if (!matches.length) return 'Pasta fora do inventário'
    if (matches.length !== 1 || !matches[0].id) return 'Cadastro ambíguo'
    const owners = projects.filter(project => Array.isArray(project.sourceRepoIds) &&
      project.sourceRepoIds.includes(matches[0].id))
    if (!owners.length) return 'Sem projeto identificado'
    if (owners.length !== 1) return 'Vários projetos no Orca'
    return owners[0].displayName ? 'Projeto · ' + owners[0].displayName : 'Projeto sem nome'
  })
}
