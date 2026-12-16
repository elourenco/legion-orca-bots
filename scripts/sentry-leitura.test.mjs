import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

async function fixture(t, service, scope) {
  const dir = await mkdtemp(join(tmpdir(), 'legion-mcp-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const server = join(dir, 'mock.mjs')
  await writeFile(server, `#!/usr/bin/env node
    import { createInterface } from 'node:readline'
    import assert from 'node:assert/strict'
    if (process.argv[2] === 'mcp') assert.deepEqual(process.argv.slice(2), ['mcp','--org','example','--skills','inspect'])
    const tools = [
      { name: 'find_projects', annotations: { readOnlyHint: true } },
      { name: 'find_releases', annotations: { readOnlyHint: false } },
      { name: 'get_issue_activity' },
      { name: 'get_event_stacktrace', annotations: { readOnlyHint: true } },
      { name: 'codegraph_search', inputSchema: { properties: {} }, annotations: { readOnlyHint: true } },
      { name: 'run_report', annotations: { readOnlyHint: true } },
      { name: 'get_account_summaries', annotations: { readOnlyHint: true } },
      { name: 'unlisted', annotations: { readOnlyHint: true } },
      { name: 'submit_feedback_to_sentry_team' },
      { name: 'onboarding_status_update' },
    ]
    for await (const line of createInterface({input: process.stdin})) {
      const {id,method} = JSON.parse(line)
      const result = method === 'tools/list' ? {tools} : {forwarded: true}
      console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
    }
  `, { mode: 0o700 })
  const sentry = service === 'sentry'
  const filter = fileURLToPath(new URL(sentry ? 'sentry-leitura.mjs' : 'researcher-leitura.mjs', import.meta.url))
  const args = sentry ? ['example', server, ...scope] : [service, server, ...scope]
  const proc = spawn(process.execPath, [filter, ...args], { stdio: ['pipe','pipe','inherit'] })
  t.after(() => proc.kill())
  const exit = once(proc, 'exit')
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  let id = 0
  async function request(method, name, args) {
    const params = name ? { name, arguments: args } : {}
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const response = JSON.parse((await lines.next()).value)
    assert.equal(response.id, id)
    return response
  }
  async function close() {
    proc.stdin.end()
    assert.deepEqual(await exit, [0, null])
  }
  return { request, close }
}

test('Sentry defaults to the Orchestrator scope', { timeout: 5000 }, async t => {
  const { request, close } = await fixture(t, 'sentry', [])
  assert.equal((await request('tools/call', 'find_projects')).error.code, -32601)
  assert.equal((await request('initialize')).result.forwarded, true)
  assert.deepEqual((await request('tools/list')).result.tools.map(t => t.name), ['find_projects'])
  assert.equal((await request('tools/call', 'find_projects', { organizationSlug: 'example' })).result.forwarded, true)
  for (const name of ['find_releases', 'get_issue_activity', 'unlisted', 'submit_feedback_to_sentry_team', 'onboarding_status_update']) {
    assert.equal((await request('tools/call', name)).error.code, -32601)
  }
  assert.equal((await request('tools/call', 'find_projects', { organizationSlug: 'other' })).error.code, -32601)
  assert.equal((await request('resources/read')).error.code, -32601)

  await close()
})

test('Researcher can read Sentry stack traces without granting feedback', { timeout: 5000 }, async t => {
  const { request, close } = await fixture(t, 'sentry', ['researcher'])
  assert.deepEqual((await request('tools/list')).result.tools.map(t => t.name), ['find_projects', 'get_event_stacktrace'])
  assert.equal((await request('tools/call', 'get_event_stacktrace', { organizationSlug: 'other' })).error.code, -32601)
  assert.equal((await request('tools/call', 'get_event_stacktrace', { issueId: '123' })).result.forwarded, true)
  assert.equal((await request('tools/call', 'submit_feedback_to_sentry_team')).error.code, -32601)
  await close()
})

test('CodeGraph requires a listed project and rejects paths outside it', { timeout: 5000 }, async t => {
  const root = process.cwd()
  const { request, close } = await fixture(t, 'codegraph', [root])
  const tools = (await request('tools/list')).result.tools
  assert.deepEqual(tools.map(t => t.name), ['codegraph_search'])
  assert.deepEqual(tools[0].inputSchema.properties.projectPath.enum, [root])
  for (const args of [{}, {projectPath:'/'}, {projectPath:root, path:'../other'}, {projectPath:root, file:'/outside'}]) {
    assert.equal((await request('tools/call', 'codegraph_search', args)).error.code, -32601)
  }
  assert.equal((await request('tools/call', 'codegraph_search', { projectPath: root })).result.forwarded, true)
  await close()
})

test('GA4 only offers reports for the configured property', { timeout: 5000 }, async t => {
  const { request, close } = await fixture(t, 'ga4', ['123'])
  assert.deepEqual((await request('tools/list')).result.tools.map(t => t.name), ['run_report'])
  assert.equal((await request('tools/call', 'get_account_summaries')).error.code, -32601)
  for (const id of [undefined, 456, '456', ['123']]) {
    assert.equal((await request('tools/call', 'run_report', { property_id: id })).error.code, -32601)
  }
  assert.equal((await request('tools/call', 'run_report', { property_id: 123 })).result.forwarded, true)
  await close()
})
