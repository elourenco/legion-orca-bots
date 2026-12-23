import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingOf, changedBindings, discovery, eligible, sameBinding } from '../plugin/mcp-catalog.mjs'
import { contextualProfile, contextualValues, validateProfiles } from '../plugin/profiles.mjs'
import { newDomain } from '../plugin/domains.mjs'

const server = { id: 'host-1', name: 'Sentry', transport: 'http', agentsOff: ['codex'],
  pluginKey: 'org.tools', enabledWorkspaceCount: 3, url: 'https://private.invalid', env: ['PRIVATE'] }
const empty = async () => []

test('descoberta concorrente compartilha a CLI, expira e mantém o último catálogo sem reautorizar', async () => {
  let time = 0, calls = 0, mode = 'ok'
  const list = discovery(async args => {
    assert.deepEqual(args, ['mcp', 'list'])
    calls++
    if (mode === 'timeout') throw new Error('timeout')
    if (mode === 'unsupported') return {}
    return { servers: mode === 'empty' ? [] : [server] }
  }, empty, () => time)
  const control = new AbortController()
  const aborted = list(false, control.signal)
  const current = list()
  control.abort()
  await assert.rejects(aborted, { name: 'AbortError' })
  const [row] = (await current).integrations
  assert.equal(row.url, undefined)
  assert.equal(row.env, undefined)
  assert.equal(row.enabledWorkspaceCount, 3)
  assert.equal(eligible(row, { agente: 'codex' }), false)
  assert.equal(eligible(row, { agente: 'claude' }), true)
  await list()
  assert.equal(calls, 1)
  time += 30001
  mode = 'timeout'
  const failed = await list()
  assert.equal(calls, 2)
  assert.equal(failed.discoveryStatus, 'timeout')
  assert.equal(failed.integrations[0].status, 'stale')
  assert.equal(eligible(failed.integrations[0], { agente: 'claude' }), false)
  mode = 'unsupported'
  assert.equal((await list()).discoveryStatus, 'unsupported')
  mode = 'empty'
  assert.deepEqual(await list(true), { discoveryStatus: 'ready', integrations: [] })
})

test('origens homônimas exigem identidade e política explícitas, IDs duplicados ficam indisponíveis', async () => {
  const policy = { id: 'policy', name: server.name, profiles: ['developer'], command: '/private' }
  const list = discovery(async () => ({ servers: [server, { ...server, id: 'other' }] }), async () => [policy])
  const { integrations: [a, b, c] } = await list()
  assert.equal(sameBinding(a, b), false)
  assert.equal(sameBinding(a, c), false)
  assert.equal(sameBinding(a, { ...a, host: 'different' }), false)
  assert.equal(c.command, undefined)
  assert.equal(eligible(c, { id: 'developer' }), true)
  assert.equal(eligible(c, { id: 'reviewer' }), false)
  assert.deepEqual(bindingOf(c), { host: 'local', source: 'policy', name: 'Sentry', id: 'policy', transport: 'stdio' })
  const duplicate = discovery(async () => ({ servers: [server, server] }), empty)
  assert.ok((await duplicate()).integrations.every(row => row.status === 'invalid'))
})

test('edição independente preserva legado, restringir MCP remove vínculo e toolsets juntos', async () => {
  const domain = await newDomain({ name: 'Atlas', workspace: '~/Workspace', repos: ['api', 'app'] })
  const profile = domain.profiles[0]
  Object.assign(profile, { github_leitura: true, github_toolsets: 'repos', mcp: ['GitHub', 'Sentry'],
    mcpBindings: [{ name: 'Sentry', source: 'policy', id: 'local', transport: 'stdio', host: 'local' }] })
  const next = structuredClone(domain)
  next.profiles[0].soul = 'Texto personalizado'
  assert.deepEqual(changedBindings(domain, next), [])
  const narrowed = contextualProfile(profile, { ...contextualValues(profile), mcp: [] })
  assert.equal(narrowed.github_leitura, false)
  assert.equal(narrowed.github_toolsets, '')
  assert.equal(narrowed.mcpBindings, undefined)
  assert.deepEqual(validateProfiles([narrowed]), [])
  const manual = contextualProfile(narrowed, contextualValues(profile))
  assert.deepEqual(manual.mcp, profile.mcp)
  assert.equal(manual.mcpBindings, undefined)
  assert.equal(manual.github_toolsets, '')
  assert.deepEqual(manual.permissions, profile.permissions)
  next.profiles[0].mcpBindings[0].command = 'invalid'
  assert.match(validateProfiles(next.profiles).join(' '), /vínculos MCP/)
})

test('servidor sem identidade completa é visível e não pode ser vinculado', async () => {
  const list = discovery(async () => ({ servers: [{ name: 'Incomplete' }] }), empty)
  const snapshot = await list()
  assert.equal(snapshot.discoveryStatus, 'partial')
  assert.equal(snapshot.integrations[0].status, 'unverified')
  assert.equal(eligible(snapshot.integrations[0], { agente: 'codex' }), false)
})
