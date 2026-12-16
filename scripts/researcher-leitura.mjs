import { isAbsolute } from 'node:path'
import { realpathSync } from 'node:fs'
import { serve } from './mcp-leitura.mjs'

const [service, command, ...scope] = process.argv.slice(2)
if (!command || !scope.length) throw new Error('Expected a service, executable and explicit scope')

if (service === 'codegraph') {
  const roots = new Set(scope.map(root => {
    if (!isAbsolute(root) || realpathSync(root) !== root) throw new Error('Use canonical absolute checkout paths')
    return root
  }))
  const tools = ['explore', 'search', 'files', 'status', 'impact', 'callers', 'callees']
  Object.assign(process.env, {
    CODEGRAPH_TELEMETRY: '0', CODEGRAPH_NO_DAEMON: '1', CODEGRAPH_NO_DOWNLOAD: '1',
    CODEGRAPH_MCP_TOOLS: tools.join(','),
  })
  await serve({
    command,
    args: ['serve', '--mcp', '--no-watch', '--path', scope[0]],
    allowed: new Set(tools.map(name => 'codegraph_' + name)),
    inScope: ({ projectPath, file, path }) => roots.has(projectPath) &&
      [file, path].every(p => p === undefined || (typeof p === 'string' && !isAbsolute(p) && !p.split('/').includes('..'))),
    describe: ({ inputSchema }) => {
      inputSchema.properties.projectPath = { type: 'string', enum: [...roots] }
      inputSchema.required = [...new Set([...(inputSchema.required ?? []), 'projectPath'])]
    },
  })
} else if (service === 'ga4' && scope.length === 1 && /^\d+$/.test(scope[0])) {
  await serve({
    command,
    args: ['--from', 'analytics-mcp==0.8.0', 'analytics-mcp'],
    allowed: new Set(['get_property_details', 'get_custom_dimensions_and_metrics', 'run_report', 'run_realtime_report', 'run_funnel_report']),
    inScope: ({ property_id: id }) => id === scope[0] || id === Number(scope[0]),
    describe: tool => { tool.description += ' Use property_id ' + scope[0] + '.' },
  })
} else {
  throw new Error('Unknown service or invalid scope')
}
