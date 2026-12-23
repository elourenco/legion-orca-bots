import { createHash } from 'node:crypto'
import { isAgentId } from './agents.mjs'
import { cli, readLocal } from './orca.mjs'
import { httpTransport, containsCredential, isCatalogName, isProfileId } from './profiles.mjs'
import { bindingOf, sameBinding } from './mcp-catalog.mjs'

const refuse = () => { throw new Error('permission') }
const toolName = /^[A-Za-z][\w-]{0,47}$/
const parameter = /^[a-zA-Z_][\w-]{0,63}$/
const sensitive = /^(?:authorization|password|api[_-]?key|access[_-]?token|secret|headers?|endpoint|regionUrl|baseUrl)$/i

export function httpGrant(binding, profile, tools, workspace, stat) {
  if (!httpTransport(binding) || binding.host !== 'local' ||
      !isCatalogName(binding.name) || !isCatalogName(binding.id) || !/^[a-zA-Z0-9][\w.:-]{0,127}$/.test(binding.id) ||
      /asaas/i.test(binding.name + ' ' + binding.id) || !isAgentId(profile.agente) ||
      (/^github$/i.test(binding.name) && profile.github_toolsets) ||
      !isProfileId(profile.id) || profile.id === 'orchestrator') refuse()
  const prefix = createHash('sha256').update(binding.id).digest('hex').slice(0, 10)
  return { id: 'orca' + prefix, name: binding.name, profileId: profile.id,
    workspace, workspaceIdentity: [stat.dev, stat.ino], orca: bindingOf(binding), agent: profile.agente, tools }
}

// Let the host resolve the checkout from cwd. No external URL, headers or
// provider API keys are accepted from the panel or copied into the contract.
export async function httpConnection(grant, signal, read = readLocal) {
  const { servers } = await read(['mcp', 'list'], signal)
  const matches = servers.filter(row => row.id === grant.orca.id)
  const [server] = matches
  if (matches.length !== 1 || !sameBinding(grant.orca, { ...server, source: 'orca', host: 'local' }) ||
      !Array.isArray(server.agentsOff) || server.agentsOff.includes(grant.agent) ||
      /asaas/i.test(server.pluginKey || '')) refuse()
  return { id: grant.id, command: cli, args: ['mcp', 'connect', server.id, '--agent', grant.agent, '--environment', 'local'] }
}

export function bridgeEnvironment(env) {
  const vars = { PATH: '/usr/bin:/bin', LANG: 'C' }
  for (const key of ['HOME', 'TMPDIR', 'ORCA_USER_DATA_PATH', 'ORCA_INSTANCE_ID', 'ORCA_AGENT_SESSION_ID',
    'ORCA_BOT_TOOLS_TOKEN', 'ORCA_TERMINAL_HANDLE', 'ORCA_AGENT_SESSION_SPAWN_TOKEN', 'ORCA_AGENT_SESSION_TOOL_TOKEN']) {
    if (env[key]) vars[key] = env[key]
  }
  return vars
}

// Keep the broker's scalar argument contract. Ignore optional unsupported inputs,
// but never expose an operation whose required arguments cannot be represented.
export function readTool(tool) {
  const schema = tool?.inputSchema
  if (!toolName.test(tool?.name ?? '') || !isCatalogName(tool.name) || /asaas/i.test(tool.name) ||
      tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true ||
      schema?.type !== 'object' || !Array.isArray(schema.required ?? []) ||
      !schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) return
  const properties = {}
  for (const [key, value] of Object.entries(schema.properties)) {
    if (!parameter.test(key) || Object.hasOwn(Object.prototype, key) || sensitive.test(key) ||
        !['string', 'integer', 'number', 'boolean'].includes(value?.type)) continue
    const field = { type: value.type }
    if (Array.isArray(value.enum) && value.enum.length <= 64 && value.enum.every(v =>
      ['string','boolean','number'].includes(typeof v) && String(v).length <= 128 && !containsCredential(String(v)))) field.enum = value.enum
    if (typeof value.description === 'string' && !containsCredential(value.description)) field.description = value.description.slice(0, 200)
    properties[key] = field
  }
  if (Object.keys(properties).length > 48 || (schema.required ?? []).some(k => !Object.hasOwn(properties, k))) return
  const description = typeof tool.description === 'string' && !containsCredential(tool.description) ? tool.description.slice(0, 320) : ''
  return { name: tool.name, description, inputs: Object.keys(properties), fixed: {}, properties }
}
