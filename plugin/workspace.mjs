import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { focusedProject, projectInventory } from './orca.mjs'
import { repositoryTargets } from './targets.mjs'
import { t } from './i18n.mjs'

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

export async function activeRepository(host, signal) {
  const project = await focusedProject(host, signal)
  return typeof project?.path === 'string' && isAbsolute(project.path) ? join(project.path, '.') : null
}

export function includesRepository(fields, active) {
  if (!active || !fields) return false
  if (fields.targets !== undefined || Array.isArray(fields.repos)) {
    return repositoryTargets(fields).some(target => target.root === active)
  }
  const extra = fields.scope === 'group' ? (fields.repos || '').split(',') : []
  return [fields.ui, fields.automacao, ...extra].some(name =>
    repositoryPath(fields.workspace, name?.trim()) === active)
}

export function matchingDraft(drafts, active) {
  const matches = drafts.filter(draft => includesRepository(draft.fields, active))
  return matches.length === 1 ? matches[0].id : null
}

export async function projectCoverage({ workspace, names }, signal, read) {
  if (!canonicalWorkspacePath(workspace) || !Array.isArray(names) || names.length > 130 ||
      names.some(name => typeof name !== 'string' || name.length > 256)) throw new Error('setup')
  const { repos, projects } = await projectInventory(signal, read)
  return names.map(name => {
    const path = repositoryPath(workspace, name)
    if (!path) return t('Confira o caminho')
    const matches = repos.filter(repo => repo.path && join(repo.path, '.') === path)
    if (!matches.length) return t('Pasta fora do inventário')
    if (matches.length !== 1 || !matches[0].id) return t('Cadastro ambíguo')
    const owners = projects.filter(project => Array.isArray(project.sourceRepoIds) &&
      project.sourceRepoIds.includes(matches[0].id))
    if (!owners.length) return t('Sem projeto identificado')
    if (owners.length !== 1) return t('Vários projetos no Orca')
    return owners[0].displayName ? t('Projeto · {name}', { name: owners[0].displayName }) : t('Projeto sem nome')
  })
}
