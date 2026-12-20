import { spawn } from 'node:child_process'
import { access, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const maximumOutput = 2 * 1024 * 1024

export async function findProgram(name, path) {
  const candidates = isAbsolute(name) ? [name] : (path || '').split(':')
    .filter(dir => isAbsolute(dir)).map(dir => join(dir, name))
  for (const candidate of candidates) {
    try {
      await access(candidate, 1)
      if ((await stat(candidate)).isFile()) return await realpath(candidate)
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
    }
  }
  return null
}

export function boundedProcess(executable, args, { cwd, env, stdin = '', signal, timeout = 30000, detached = true }) {
  return new Promise(resolve => {
    let bytes = 0
    let reason
    const output = []
    const errors = []
    let killTimer
    const child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached })
    const terminate = (cause) => {
      if (reason) return
      reason = cause
      const kill = (sig) => {
        try { if (child.pid) process.kill(detached ? -child.pid : child.pid, sig) } catch {}
      }
      kill('SIGTERM')
      killTimer = setTimeout(() => kill('SIGKILL'), 1000)
      killTimer.unref()
    }
    const capture = (target, chunk) => {
      bytes += chunk.length
      if (bytes > maximumOutput) terminate('limit')
      else target.push(chunk)
    }
    const timer = setTimeout(() => terminate('timeout'), timeout)
    timer.unref()
    const abort = () => terminate('cancelled')
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    child.stdout.on('data', chunk => capture(output, chunk))
    child.stderr.on('data', chunk => capture(errors, chunk))
    child.on('error', () => { reason ||= 'spawn' })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    child.once('close', (code, childSignal) => {
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      resolve({ code, signal: childSignal, reason, stdout: Buffer.concat(output).toString(), stderr: Buffer.concat(errors).toString() })
    })
  })
}
