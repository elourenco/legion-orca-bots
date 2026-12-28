import { AGENTS, isAgentId, requiresModel } from './agents.mjs'
import { t } from './i18n.mjs'

export { AGENTS }
export const EFFORTS = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
// Pareceres só são independentes se não compartilharem o modelo de quem escreveu o que avaliam.
// Erros de modelos da mesma família tendem a coincidir: o verificador repete o ponto cego do autor.
const independencePairs = [
  ['qa-engineer', 'developer', 'code'],
  ['reviewer', 'developer', 'code'],
  ['product-designer', 'developer', 'interface'],
  ['reviewer', 'planner', 'plan'],
]

export function verifierIndependence(profiles = []) {
  const enabled = new Map(profiles.filter(profile => profile?.enabled).map(profile => [profile.id, profile]))
  const name = profile => profile.nome || profile.name || profile.id
  const warnings = []
  for (const [verifier, author, subject] of independencePairs) {
    const a = enabled.get(verifier)
    const b = enabled.get(author)
    if (!a || !b || !a.agente || a.agente !== b.agente) continue
    const values = { verifier: name(a), author: name(b), agent: a.agente }
    warnings.push(subject === 'code'
      ? t('{verifier} e {author} usam o mesmo provedor ({agent}). Quem verifica o código tende a repetir os erros de quem o produziu.', values)
      : subject === 'interface'
        ? t('{verifier} e {author} usam o mesmo provedor ({agent}). Quem verifica a interface tende a repetir os erros de quem a produziu.', values)
        : t('{verifier} e {author} usam o mesmo provedor ({agent}). Quem verifica o plano tende a repetir os erros de quem o produziu.', values))
  }
  const qa = enabled.get('qa-engineer')
  const reviewer = enabled.get('reviewer')
  if (qa && reviewer && qa.agente === reviewer.agente && qa.modelo === reviewer.modelo) {
    // Sem modelo no perfil, os dois usam o padrão do mesmo agente.
    warnings.push(t('{qa} e {reviewer} usam o mesmo modelo ({model}). Os dois pareceres deixam de ser opiniões independentes.',
      { qa: name(qa), reviewer: name(reviewer), model: qa.modelo || qa.agente }))
  }
  return warnings
}

export function profileMcpNotice(profile) {
  return profile.id === 'orchestrator'
    ? t('A seleção registra os MCPs do perfil, mas não os conecta ao bot. O Orca libera o acesso. Salve o perfil e teste em Integrações.')
    : t('O especialista pode consultar só os MCPs marcados, em leitura, quando o Orca os entrega ao agente dele.')
}

export const LIMITS = Object.freeze({ skills: 40, mcp: 24, tools: 24, paths: 32,
  commands: 32, alternativas: 5, soul: 65536, skillMarkdown: 65536 })

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const modelPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/
const namePattern = /^[\p{L}\p{N}][\p{L}\p{N}_.:/() +@-]*$/u
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype'])
// Formatos com prefixo próprio de cada serviço. Um token sem prefixo conhecido só é pego pelo nome do campo, mais abaixo.
const credentials = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{18,}|gh[pousr]_[A-Za-z0-9_]{18,}|github_pat_[A-Za-z0-9_]{18,}|gl(?:pat|dt|rt|cbt|ptt|soat)-[A-Za-z0-9_-]{20,}|(?:xox[abeprs]|xapp)-[A-Za-z0-9-]{12,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|pypi-AgE[A-Za-z0-9_-]{30,}|dop_v1_[a-f0-9]{40,}|shp(?:at|ca|pa|ss)_[A-Fa-f0-9]{32}|lin_api_[A-Za-z0-9]{30,}|sntry[su]_[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{30,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b|(?:^|[^\w])authorization\s*:\s*bearer\s+[A-Za-z0-9_+./-]{8,}|(?:^|[^\w-])(?:[\w-]*(?:api[_-]?key|secret|password|[-_]token)|token)["']?\s*[:=]\s*["']?[A-Za-z0-9_+./-]{8,}|(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/[^:/\s@]+:[^/\s@]+@/im

export function containsCredential(value) {
  return typeof value === 'string' && credentials.test(value)
}

function plain(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
}

function string(value, limit, { required = false, pattern, multiline = false } = {}) {
  return typeof value === 'string' && value.length <= limit && (!required || !!value.trim()) &&
    (multiline ? !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) : !/[\x00-\x1f\x7f]/.test(value)) &&
    (!value || !pattern || pattern.test(value)) && !containsCredential(value)
}

export function isProfileId(value) {
  return string(value, 48, { required: true, pattern: idPattern }) && !unsafeKeys.has(value)
}

export function isCatalogName(value) {
  return string(value, 128, { required: true, pattern: namePattern }) &&
    !value.split('/').some(part => part === '..' || part === '.' || unsafeKeys.has(part))
}

function relativePath(value) {
  return string(value, 240, { required: true }) && value === value.trim() &&
    !/^[~/]|[\\:*?%<>|]/.test(value) &&
    (value === '.' || value.split('/').every(part => part && part !== '..' && part !== '.'))
}

function explicitCommand(value) {
  return string(value, 240, { required: true, pattern: /^[\p{L}\p{N}._/@+-][\p{L}\p{N} ._/@=:+,-]*$/u })
}

function safeList(value, limit, predicate) {
  return Array.isArray(value) && value.length <= limit && new Set(value).size === value.length &&
    Array.from(value).every(predicate)
}

function model(value, required) {
  return string(value, 100, { required, pattern: modelPattern })
}

function selection(item, required) {
  return plain(item) && isAgentId(item.agente) && model(item.modelo, required && requiresModel(item.agente)) &&
    EFFORTS.includes(item.esforco)
}

function defaultPermissions() {
  return { write: false, network: false, paths: [], commands: [] }
}

export function defaultProfiles(roles) {
  return roles.map(role => ({
    id: role.chave,
    chave: role.chave,
    nome: role.nome,
    funcao: role.funcao,
    avatar: role.avatar ?? '',
    agente: role.agente,
    modelo: role.modelo,
    esforco: role.esforco,
    alternativas: [],
    skills: [...(role.skills ?? [])],
    mcp: [],
    herdar_mcp: false,
    github_leitura: false,
    github_toolsets: '',
    soul: role.soul ?? '',
    tools: [],
    permissions: role.chave === 'developer' ? { ...defaultPermissions(), write: true, paths: ['.'] } :
      role.chave === 'technical-writer' ? { ...defaultPermissions(), write: true, paths: ['docs'] } : defaultPermissions(),
    communication: [],
    memory: false,
    enabled: true,
  }))
}

export function newProfile(id, template) {
  return {
    id,
    chave: id,
    nome: template ? t('{name} (cópia)', { name: template.nome.slice(0, 63) }) : '',
    funcao: template?.funcao ?? '',
    avatar: template?.avatar ?? '',
    agente: template?.agente ?? 'codex',
    modelo: template?.modelo ?? '',
    esforco: template?.esforco ?? 'medium',
    alternativas: (template?.alternativas ?? []).map(entry => ({ ...entry })),
    soul: template?.soul ?? '',
    skills: [],
    mcp: [],
    herdar_mcp: false,
    github_leitura: false,
    github_toolsets: '',
    tools: [],
    permissions: defaultPermissions(),
    communication: [],
    memory: false,
    enabled: false,
  }
}

const permissionKeys = new Set(['write', 'network', 'paths', 'commands'])
const profileKeys = new Set(Object.keys(newProfile('exemplo')))
profileKeys.add('mcpBindings')
profileKeys.add('projectSkills')
const skillScopeKeys = new Set(['targetKey', 'skills'])

export function skillsForTarget(profile, target) {
  const extra = target?.key && profile.projectSkills?.find(scope => scope.targetKey === target.key)
  return extra ? [...new Set([...profile.skills, ...extra.skills])] : profile.skills
}

const bindingKeys = new Set(['id', 'source', 'host', 'transport', 'name', 'access'])
const scopeKeys = new Set(['repo', 'targetKey', 'tools'])
export const httpTransport = entry => entry.source === 'orca' && ['http', 'streamable-http'].includes(entry.transport)

function validAccess(entry, profile) {
  if (entry.access === undefined) return true
  if (!isCatalogName(entry.name) || !isCatalogName(entry.id) || profile.id === 'orchestrator' ||
      !httpTransport(entry) || /asaas/i.test(entry.name + ' ' + entry.id) ||
      (/^github$/i.test(entry.name) && profile.github_toolsets)) return false
  return (
    safeList(entry.access, 130, scope => plain(scope) && onlyKeys(scope, scopeKeys) &&
      string(scope.repo, 128, { required: true, pattern: /^[\p{L}\d][\p{L}\d._ -]*$/u }) &&
      (scope.targetKey === undefined || string(scope.targetKey, 80, { required: true, pattern: /^(project|legacy)-[a-f0-9]{64}$/ })) &&
      safeList(scope.tools, LIMITS.tools, name => isCatalogName(name) && /^[a-zA-Z][\w-]{0,47}$/.test(name)) &&
      scope.tools.length > 0) && new Set(entry.access.map(row => row.repo)).size === entry.access.length)
}
const selectionKeys = new Set(['agente', 'modelo', 'esforco'])
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.has(key))

function validateEntries(profiles, allowedIds, draft) {
  const issues = []
  const seen = new Set()
  for (const [index, item] of profiles.entries()) {
    if (!plain(item) || !isProfileId(item.id) || item.id !== item.chave) {
      issues.push(t('Perfil {n} com identificador inválido.', { n: index + 1 }))
      continue
    }
    const fail = (valid, field) => {
      if (!valid) issues.push(`${item.id} · ${field}`)
    }
    const required = !draft && item.enabled
    fail(!seen.has(item.id), t('identificador duplicado'))
    seen.add(item.id)
    fail(onlyKeys(item, profileKeys), t('campos desconhecidos'))
    fail(typeof item.enabled === 'boolean' && (draft || item.id !== 'orchestrator' || item.enabled),
      t('ativação inválida'))
    fail(string(item.nome, 80, { required }), t('nome inválido'))
    fail(string(item.funcao, 320), t('função inválida'))
    fail(string(item.avatar ?? '', 32), t('ícone inválido'))
    fail(selection(item, required), t('agente, modelo ou esforço inválido'))
    const alternatives = item.alternativas ?? []
    fail(Array.isArray(alternatives) && alternatives.length <= LIMITS.alternativas &&
      Array.from(alternatives).every(candidate => selection(candidate, true) && onlyKeys(candidate, selectionKeys)),
      t('alternativas inválidas'))
    fail(string(item.soul, LIMITS.soul, { required, multiline: true }), t('instruções inválidas ou com credenciais'))
    for (const field of ['skills', 'mcp', 'tools']) {
      fail(safeList(item[field], LIMITS[field], isCatalogName), t('{field} inválidos ou com credenciais', { field }))
    }
    if (item.projectSkills !== undefined) {
      const scopes = item.projectSkills
      fail(item.id !== 'orchestrator' && Array.isArray(item.skills) &&
        safeList(scopes, 130, scope => plain(scope) && onlyKeys(scope, skillScopeKeys) &&
          typeof scope.targetKey === 'string' && /^(project|legacy)-[a-f0-9]{64}$/.test(scope.targetKey) &&
          safeList(scope.skills, LIMITS.skills, name => isCatalogName(name) && /^[a-z0-9][a-z0-9-]{0,83}$/.test(name)) &&
          scope.skills.length > 0 && new Set([...item.skills, ...scope.skills]).size <= LIMITS.skills) &&
        new Set(scopes.map(scope => scope.targetKey)).size === scopes.length, 'skills por projeto inválidas ou acima do limite')
    }
    if (item.mcpBindings !== undefined) {
      const bindings = item.mcpBindings
      fail(safeList(bindings, LIMITS.mcp, entry => plain(entry) && onlyKeys(entry, bindingKeys) && validAccess(entry, item) &&
        entry.host === 'local' && ['orca', 'policy', 'pending'].includes(entry.source) &&
        (entry.source !== 'policy' || entry.transport === 'stdio') && isCatalogName(entry.transport) &&
        isCatalogName(entry.id) && Array.isArray(item.mcp) && item.mcp.includes(entry.name)) &&
        new Set(bindings.map(entry => entry.name)).size === bindings.length, 'vínculos MCP inválidos')
    }
    fail(item.herdar_mcp === false && typeof item.github_leitura === 'boolean' &&
      (item.github_leitura || !Array.isArray(item.mcp) || !item.mcp.includes('GitHub')),
      t('MCPs devem ser explícitos e o GitHub somente leitura'))
    const toolsets = item.github_toolsets
    fail(string(toolsets, 320, { pattern: /^[a-z_]+(?:,[a-z_]+)*$/ }) &&
      (toolsets === '' || (Array.isArray(item.mcp) && item.mcp.includes('GitHub'))),
      t('toolsets do GitHub exigem o MCP GitHub'))
    const grant = item.permissions
    fail(plain(grant) && onlyKeys(grant, permissionKeys) && typeof grant.write === 'boolean' &&
      typeof grant.network === 'boolean' && safeList(grant.paths, LIMITS.paths, relativePath) &&
      (!grant.write || grant.paths.length > 0) && safeList(grant.commands, LIMITS.commands, explicitCommand),
      t('permissões inválidas. A escrita exige ao menos um caminho relativo ao repositório'))
    fail(safeList(item.communication ?? [], allowedIds.size,
      id => isProfileId(id) && id !== item.id && allowedIds.has(id)), t('comunicação com perfil inválido'))
    fail(typeof (item.memory ?? false) === 'boolean', t('configuração de memória inválida'))
  }
  return issues
}

function idsOf(profiles) {
  return new Set(profiles.map(item => item?.id).filter(isProfileId))
}

export function validateProfiles(profiles) {
  if (!Array.isArray(profiles)) return [t('Lista de perfis inválida.')]
  const ids = idsOf(profiles)
  const issues = validateEntries(profiles, ids, false)
  if (!ids.has('orchestrator')) issues.push(t('O domínio precisa de um orquestrador ativo.'))
  return issues
}

export function validateDraftProfiles(drafts, profiles) {
  if (!Array.isArray(drafts) || !Array.isArray(profiles)) return [t('Lista de rascunhos inválida.')]
  const ids = idsOf([...(profiles ?? []), ...drafts])
  return validateEntries(drafts, ids, true)
}

export function profileForExport(profile) {
  const portable = newProfile(isProfileId(profile.id) ? profile.id : 'novo-perfil')
  if (isAgentId(profile.agente)) portable.agente = profile.agente
  if (model(profile.modelo, true)) portable.modelo = profile.modelo
  if (EFFORTS.includes(profile.esforco)) portable.esforco = profile.esforco
  if (string(profile.nome, 80)) portable.nome = profile.nome
  if (string(profile.funcao, 320)) portable.funcao = profile.funcao
  if (string(profile.avatar, 32)) portable.avatar = profile.avatar
  portable.alternativas = (Array.isArray(profile.alternativas) ? profile.alternativas : [])
    .slice(0, LIMITS.alternativas)
    .filter(candidate => selection(candidate, true))
    .map(({ agente, modelo, esforco }) => ({ agente, modelo, esforco }))
  return { profile: portable }
}

export function validateSkillMarkdown(value) {
  if (!string(value, LIMITS.skillMarkdown, { required: true, multiline: true })) {
    return t('Use Markdown não vazio, com até 64 mil caracteres e sem credenciais.')
  }
  return ''
}

// A seleção de MCPs é livre: ela não altera escrita, rede, caminhos nem comandos.
export function contextualProfile(base, values) {
  if (!plain(values)) throw new Error('profile')
  // `enabled` é opcional: só a montagem da equipe tira ou inclui um perfil.
  const { enabled = base.enabled, ...edited } = values
  if (typeof enabled !== 'boolean' || Object.keys(edited).length !== 5 ||
      !['agente', 'modelo', 'esforco', 'skills', 'mcp'].every(key => Object.hasOwn(edited, key)) ||
      !selection(edited, enabled) || !safeList(values.skills, LIMITS.skills, isCatalogName) ||
      !safeList(values.mcp, LIMITS.mcp, isCatalogName)) throw new Error('profile')
  const { mcpBindings, ...profile } = base
  const retained = mcpBindings?.filter(row => values.mcp.includes(row.name))
  return {
    ...profile, ...edited, enabled,
    ...(retained?.length ? { mcpBindings: retained } : {}),
    github_leitura: values.mcp.includes('GitHub') || (!base.mcp.includes('GitHub') && base.github_leitura),
    github_toolsets: values.mcp.includes('GitHub') ? base.github_toolsets : '',
  }
}

export function contextualValues({ agente, modelo, esforco, skills, mcp }) {
  return { agente, modelo, esforco, skills, mcp }
}
