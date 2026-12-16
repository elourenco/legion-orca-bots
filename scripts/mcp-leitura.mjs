import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

// Only forward allowlisted tools explicitly marked read-only by the upstream server.
export async function serve({ command, args, allowed, inScope, describe = () => {} }) {
  const methods = new Set(['initialize', 'notifications/initialized', 'notifications/cancelled', 'ping', 'tools/list'])
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
  const listed = new Set()
  async function write(stream, message) {
    if (!stream.write(JSON.stringify(message) + '\n')) await once(stream, 'drain')
  }

  async function requests() {
    for await (const line of createInterface({ input: process.stdin })) {
      const msg = JSON.parse(line)
      if (msg.method === 'tools/call' && listed.has(msg.params?.name) &&
          inScope(msg.params.arguments ?? {})) {
        await write(child.stdin, msg)
      } else if (methods.has(msg.method)) {
        await write(child.stdin, msg)
      } else if (msg.id != null) {
        await write(process.stdout, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Outside read-only scope' } })
      }
    }
    child.stdin.end()
  }

  async function responses() {
    for await (const line of createInterface({ input: child.stdout })) {
      const msg = JSON.parse(line)
      if (Array.isArray(msg.result?.tools)) {
        msg.result.tools = msg.result.tools.filter(t => allowed.has(t.name) && t.annotations?.readOnlyHint === true)
        for (const tool of msg.result.tools) {
          listed.add(tool.name)
          describe(tool)
        }
      }
      await write(process.stdout, msg)
    }
    process.stdin.destroy()
  }

  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    process.stdin.destroy()
    child.kill(signal)
  })
  try {
    await Promise.all([requests(), responses()])
    process.exitCode = child.exitCode ?? 0
  } finally {
    child.kill()
  }
}
