import { serve } from './mcp-leitura.mjs'

const [org, server, role = 'orchestrator'] = process.argv.slice(2)
if (!/^[a-z0-9][a-z0-9-]*$/.test(org ?? '') || !server || !['orchestrator', 'researcher'].includes(role)) {
  throw new Error('Usage: node sentry-leitura.mjs <org> <sentry-mcp.cjs> [orchestrator|researcher]')
}

const allowed = new Set(['find_projects', 'find_releases', 'search_issues', 'get_issue_details', 'get_issue_activity'])
if (role === 'researcher') {
  for (const tool of ['get_event_stacktrace', 'get_trace_details', 'search_issue_events', 'get_release_details']) {
    allowed.add(tool)
  }
}

await serve({
  command: process.execPath,
  args: [server, 'mcp', '--org', org, '--skills', 'inspect'],
  allowed,
  inScope: ({ organizationSlug }) => organizationSlug === undefined || organizationSlug === org,
})
