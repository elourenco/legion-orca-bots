import { readFile, readdir, lstat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { root } from './orca.mjs'
import { canonicalWorkspacePath } from './workspace.mjs'
import { repositoryTargets, targetDomainFields } from './targets.mjs'
import { digest, requireState } from './store.mjs'
import {
  defaultProfiles,
  validateProfiles,
  validateDraftProfiles,
  validateSkillMarkdown,
  isProfileId,
  containsCredential,
} from './profiles.mjs'
import { defaultRoutes, maintenanceRoutes, validateRoute } from './routes.mjs'
import { defaultTeamLimit, routeLimits, validTeamLimit } from './capacity.mjs'
import { optionalSettings } from './team-options.mjs'
import { t } from './i18n.mjs'

const safeName = s => typeof s === 'string' && /^[\p{L}\d][\p{L}\d._ -]{0,127}$/u.test(s) && s.trim() === s
export const defaults = {
  prefix: 'feature/',
  strategy: 'isolated',
  resources: [],
  parallel: defaultTeamLimit,
  limits: [...routeLimits],
  attempts: 2,
  timeout: 30,
  retention: 'release',
  communication: true,
  tokenLimit: 0,
  modelFallback: 'ask',
  network: false,
  write: true,
  notifications: ['decision', 'blocked', 'failed', 'done'],
  operator: 'responsável',
  organization: '',
}

export function validSettings(value) {
  const number = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
  return (
    value &&
    Object.keys(value).every(k => Object.hasOwn(defaults, k) || Object.hasOwn(optionalSettings, k)) &&
    Object.entries(optionalSettings).every(([k, rule]) => value[k] === undefined || rule.valid(value[k])) &&
    typeof value.prefix === 'string' &&
    /^[\w/-]{1,80}$/.test(value.prefix) &&
    !value.prefix.startsWith('-') &&
    ['existing', 'isolated'].includes(value.strategy) &&
    ['release', 'keep'].includes(value.retention) &&
    ['never', 'ask'].includes(value.modelFallback) &&
    safeName(value.operator) &&
    (value.organization === '' || safeName(value.organization)) &&
    ['write', 'network', 'communication'].every(k => typeof value[k] === 'boolean') &&
    Array.isArray(value.resources) &&
    value.resources.every(safeName) &&
    validTeamLimit(value.parallel) &&
    number(value.attempts, 1, 2) &&
    number(value.timeout, 1, 30) &&
    number(value.tokenLimit, 0, Number.MAX_SAFE_INTEGER) &&
    Array.isArray(value.limits) &&
    value.limits.length === 5 &&
    value.limits.every((n, i) => number(n, 1, defaults.limits[i])) &&
    Array.isArray(value.notifications) &&
    value.notifications.every(id => ['decision', 'blocked', 'failed', 'review', 'done', 'budget'].includes(id))
  )
}

export function validateDomain(data) {
  requireState(
    typeof data.id === 'string' &&
      Number.isSafeInteger(data.revision) &&
      data.revision >= 0 &&
      safeName(data.name) &&
      typeof data.workspace === 'string' &&
      isAbsolute(data.workspace) &&
      !/[\0\r\n]/.test(data.workspace) &&
      Array.isArray(data.repos) &&
      data.repos.length &&
      data.repos.every(safeName) &&
      new Set(data.repos).size === data.repos.length &&
      typeof data.botId === 'string' &&
      /^[\w.-]*$/.test(data.botId) &&
      validSettings(data.settings),
    'setup'
  )
  if (data.targets !== undefined) {
    const context = targetDomainFields(data.targets, data.projectGroupId)
    requireState(
      data.workspace === context.workspace && data.repos.length === context.repos.length &&
        data.repos.every((alias, index) => alias === context.repos[index]),
      'target'
    )
  } else requireState(data.projectGroupId === undefined, 'target')
  requireState(!containsCredential(JSON.stringify(data)), 'secret')
  requireState(
    !validateProfiles(data.profiles).length && !validateDraftProfiles(data.draftProfiles, data.profiles).length,
    'profile'
  )
  requireState(
    data.skillOverrides &&
      Object.getPrototypeOf(data.skillOverrides) === Object.prototype &&
      Object.entries(data.skillOverrides).every(
        ([name, content]) => isProfileId(name) && !validateSkillMarkdown(content)
      ),
    'skill'
  )
  requireState(
    Array.isArray(data.routes) &&
      data.routes.length &&
      new Set(data.routes.map(r => r.id)).size === data.routes.length &&
      defaultRoutes().every(base => data.routes.some(r => r.id === base.id && r.level === base.level)) &&
      data.routes.every(route => validateRoute(route, { profiles: data.profiles, allowInactive: true }).valid),
    'route'
  )
  return data
}

export function fields(input) {
  requireState(input && safeName(input.name), 'setup')
  if (input.targets !== undefined) {
    return { name: input.name, ...targetDomainFields(input.targets, input.projectGroupId) }
  }
  const workspace = canonicalWorkspacePath(input.workspace)
  requireState(
    workspace &&
      input.projectGroupId === undefined &&
      Array.isArray(input.repos) &&
      input.repos.length &&
      input.repos.every(safeName),
    'setup'
  )
  return { name: input.name, workspace, repos: [...new Set(input.repos)] }
}

export async function templates(spec) {
  const ref = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
  const targets = repositoryTargets(spec)
  const primary = targets.find(target => target.primary)
  const values = {
    ...ref.config,
    grupo: spec.name,
    projeto: spec.name,
    workspace: spec.targets ? 'workspace confirmado para a etapa' : spec.workspace,
    ui: primary.alias,
    automacao: targets.find(target => !target.primary)?.alias ?? primary.alias,
    prefixo: spec.settings.prefix,
    pessoa: spec.settings.operator,
    organizacao: spec.settings.organization || spec.name,
  }
  return Promise.all(
    ref.bots.map(async role => {
      const raw = await readFile(join(root, 'bots', role.chave, 'SOUL.md'), 'utf8')
      const soul = raw.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key])
      const context = spec.targets
        ? '\nProjetos da equipe: ' + targets.map(target => target.alias).join(', ') +
          '. Use o alvo indicado no contexto da etapa e confirme a raiz Git antes de operar.\n'
        : ''
      return { ...role, soul: soul + context }
    })
  )
}

export async function newDomain(input, bot = null) {
  const settings = { ...structuredClone(defaults), ...input.settings }
  const domain = {
    id: '',
    revision: 0,
    botId: bot?.id || '',
    botName: bot?.name || '',
    ...fields(input),
    settings,
    routes: [...defaultRoutes(), ...maintenanceRoutes()],
    skillOverrides: {},
    draftProfiles: [],
  }
  const roles = await templates(domain)
  domain.profiles = defaultProfiles(roles)
  const lead = domain.profiles.find(p => p.id === 'orchestrator')
  if (bot) {
    if (bot.agent !== lead.agente && !bot.model) {
      const reference = roles.find(p => p.agente === bot.agent)
      if (reference) lead.modelo = reference.modelo
    }
    lead.agente = bot.agent
    if (bot.model) lead.modelo = bot.model
    if (bot.effort) lead.esforco = bot.effort
  }
  return validateDomain(domain)
}

export function updateDomain(current, patch, bot) {
  const allowed = [
    'profiles',
    'draftProfiles',
    'routes',
    'skillOverrides',
    'settings',
    'name',
    'workspace',
    'repos',
    'targets',
    'projectGroupId',
  ]
  requireState(
    Object.keys(patch).every(k => allowed.includes(k)),
    'setup'
  )
  const next = { ...current, ...patch }
  if (Object.hasOwn(patch, 'targets')) requireState(Array.isArray(patch.targets), 'target')
  if (current.targets && !Object.hasOwn(patch, 'targets')) {
    requireState(
      (!Object.hasOwn(patch, 'workspace') || canonicalWorkspacePath(patch.workspace) === current.workspace) &&
        (!Object.hasOwn(patch, 'repos') || JSON.stringify(patch.repos) === JSON.stringify(current.repos)),
      'target'
    )
  }
  if (next.projectGroupId === null) delete next.projectGroupId
  Object.assign(next, fields(next))
  if (bot) {
    requireState(!current.botId || current.botId === bot.id, 'binding')
    next.botId = bot.id
    next.botName = bot.name
  }
  return validateDomain(next)
}

export async function skillRead(name, domain) {
  requireState(isProfileId(name), 'skill')
  if (Object.hasOwn(domain.skillOverrides, name)) return domain.skillOverrides[name]
  const path = join(root, 'skills', name, 'SKILL.md')
  requireState((await realpath(path)) === join(await realpath(root), 'skills', name, 'SKILL.md'), 'skill')
  return readFile(path, 'utf8')
}

export async function catalog(domain) {
  const names = (await readdir(join(root, 'skills'), { withFileTypes: true }))
    .filter(row => row.isDirectory())
    .map(row => row.name)
  return Promise.all(
    [...new Set([...names, ...Object.keys(domain.skillOverrides)])].sort().map(async name => {
      const location = Object.hasOwn(domain.skillOverrides, name) ? t('Domínio') : 'Legion'
      try {
        const content = await skillRead(name, domain)
        const description = content.match(/^description:\s*(.+)$/m)?.[1]?.slice(0, 200) || ''
        return { name, location, description, status: 'available', hash: digest(content) }
      } catch {
        return { name, location, status: 'missing' }
      }
    })
  )
}

async function privateText(folder, relative) {
  const path = join(folder, relative)
  const stat = await lstat(path)
  requireState(
    stat.isFile() &&
      stat.size <= 256 * 1024 &&
      stat.nlink === 1 &&
      (await realpath(path)) === join(await realpath(folder), relative),
    'integrity'
  )
  return readFile(path, 'utf8')
}

// Only known files from a bot independently confirmed in the live local roster.
// Do not walk credentials, account stores or arbitrary subfolders from imported JSON.
export async function legacyPreview(domain, selection, bots, base = join(homedir(), '.orca', 'bots')) {
  requireState(selection && typeof selection === 'object')
  const byId = new Map()
  const chosen = Object.values(selection).filter(Boolean)
  requireState(
    new Set(chosen).size === chosen.length && chosen.every(id => bots.some(b => b.id === id)),
    'binding'
  )
  for (const dir of await readdir(base, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const path = join(base, dir.name)
    let bot
    try {
      bot = JSON.parse(await privateText(path, 'bot.json'))
    } catch {
      continue
    }
    if (!chosen.includes(bot?.id)) continue
    const actual = bots.find(b => b.id === bot.id)
    requireState(!byId.has(bot.id) && actual?.name === bot.name && actual.agent === bot.agent, 'binding')
    byId.set(bot.id, { path, actual })
  }
  const changes = [],
    missingModels = []
  const next = structuredClone(domain)
  for (const profile of next.profiles) {
    const id = selection[profile.id]
    if (!id) continue
    const entry = byId.get(id)
    requireState(entry, 'binding')
    const { actual, path } = entry
    const beforeSoul = profile.soul,
      beforeModel = profile.modelo
    requireState(!actual.role || actual.role === profile.id, 'binding')
    const soul = await privateText(path, 'SOUL.md')
    requireState(!containsCredential(soul), 'secret')
    profile.soul = soul
    profile.agente = actual.agent
    if (actual.model) profile.modelo = actual.model
    else missingModels.push(profile.nome)
    if (actual.effort) profile.esforco = actual.effort
    const imported = []
    const dir = join(path, 'skills')
    if (
      await lstat(dir).then(
        s => s.isDirectory(),
        () => false
      )
    ) {
      for (const row of await readdir(dir, { withFileTypes: true })) {
        if (!row.isDirectory() || !isProfileId(row.name)) continue
        const text = await privateText(path, join('skills', row.name, 'SKILL.md'))
        const original = await skillRead(row.name, domain).catch(() => null)
        if (text !== original) {
          requireState(!validateSkillMarkdown(text), 'secret')
          // Imported changes must not overwrite a shared skill of another role.
          const key = profile.id + '-' + row.name
          requireState(
            isProfileId(key) && (!next.skillOverrides[key] || next.skillOverrides[key] === text),
            'conflict'
          )
          next.skillOverrides[key] = text
          profile.skills = profile.skills.filter(s => s !== row.name)
          profile.skills.push(key)
          imported.push(key)
        } else if (!profile.skills.includes(row.name)) profile.skills.push(row.name)
      }
    }
    changes.push({
      role: profile.id,
      source: actual.name,
      agent: actual.agent,
      skills: imported,
      soulHash: digest(soul),
      beforeSoul,
      afterSoul: soul,
      beforeModel,
      model: profile.modelo,
    })
  }
  requireState(changes.length === chosen.length && changes.length, 'binding')
  return { domain: validateDomain(next), changes, missingModels }
}
