import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Discovery is advisory: no scripts, glob expansion, subprocesses or network access.
const limits = { depth: 4, directories: 128, entries: 4096, manifests: 96, bytes: 128 * 1024 }
const ignored = /^(?:\.|node_modules$|vendor$|target$|coverage$|dist$|build$|Pods$|DerivedData$|__pycache__$|venv$)/i
const packages = new Map([
  ['react', ['react', 'frontend']],
  ['react-dom', ['react', 'frontend', 'web']],
  ['react-native', ['react-native', 'frontend', 'ios', 'android']],
  ['expo', ['expo', 'react-native', 'frontend', 'ios', 'android']],
  ['detox', ['detox']],
  ['@playwright/test', ['playwright', 'web']], ['playwright', ['playwright', 'web']],
  ['typescript', ['typescript']], ['vite', ['vite', 'frontend', 'web']],
  ['next', ['nextjs', 'react', 'frontend', 'web']],
  ['vue', ['vue', 'frontend', 'web']], ['@angular/core', ['angular', 'frontend', 'web']],
  ['svelte', ['svelte', 'frontend', 'web']],
  ['express', ['backend']], ['fastify', ['backend']], ['@nestjs/core', ['backend']],
  ['hono', ['backend']], ['elysia', ['backend', 'bun']],
])

function fileTags(name) {
  if (/^bun\.lockb?$/.test(name)) return ['bun']
  if (/^tsconfig(?:\.[\w-]+)?\.json$/.test(name)) return ['typescript']
  if (/^playwright\.config\.[cm]?[jt]s$/.test(name)) return ['playwright', 'web']
  if (/^(?:\.detoxrc(?:\.(?:json|[cm]?js))?|detox\.config\.[cm]?js)$/.test(name)) return ['detox']
  if (/^vite\.config\.[cm]?[jt]s$/.test(name)) return ['vite', 'frontend', 'web']
  if (name === 'Package.swift') return ['swift']
  if (name === 'project.pbxproj' || name === 'Podfile') return ['ios']
  if (name === 'AndroidManifest.xml') return ['android']
  if (/^(?:build|settings)\.gradle(?:\.kts)?$/.test(name)) return name.endsWith('.kts') ? ['kotlin'] : ['java']
  if (name === 'orca-plugin.json') return ['orca-plugin']
  if (name === 'go.mod') return ['go']
  if (/^(?:pyproject\.toml|requirements(?:[-.][\w-]+)?\.txt|Pipfile|setup\.py)$/.test(name)) return ['python']
  if (name === 'Cargo.toml') return ['rust']
  if (/\.(?:csproj|fsproj)$/.test(name)) return ['dotnet']
  if (name === 'Gemfile') return ['ruby']
  if (name === 'composer.json') return ['php']
  if (/^(?:Dockerfile|Containerfile)(?:\.[\w-]+)?$/.test(name)) return ['docker']
  return []
}

function packageTags(value) {
  const tags = new Set(['node'])
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = value[field]
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) continue
    for (const dependency of Object.keys(deps)) for (const tag of packages.get(dependency) || []) tags.add(tag)
  }
  if (typeof value.packageManager === 'string' && value.packageManager.startsWith('bun@')) tags.add('bun')
  if (value.engines && typeof value.engines === 'object' && typeof value.engines.bun === 'string') tags.add('bun')
  return [...tags]
}

/** Inspect a previously verified canonical root; return only bounded, local stack hints. */
export async function detectStack(workspace, signal) {
  const tags = new Set()
  let partial = false
  let directories = 0
  let entries = 0
  let manifests = 0
  const stopped = () => {
    if (signal?.aborted) partial = true
    return Boolean(signal?.aborted)
  }
  async function inspect(path, name) {
    const hints = fileTags(name)
    if (name !== 'package.json' && !hints.length) return
    if (manifests >= limits.manifests) { partial = true; return }
    manifests++
    let handle
    try {
      if (stopped()) return
      if (await realpath(dirname(path)) !== dirname(path)) { partial = true; return }
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const before = await handle.stat()
      if (!before.isFile() || before.nlink !== 1) { partial = true; return }
      let found = hints
      if (name === 'package.json') {
        if (before.size > limits.bytes) { partial = true; return }
        const buffer = Buffer.alloc(limits.bytes + 1)
        let offset = 0
        while (offset < buffer.length && !stopped()) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
          if (!bytesRead) break
          offset += bytesRead
        }
        if (stopped()) return
        if (offset > limits.bytes) { partial = true; return }
        const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset)))
        if (!value || typeof value !== 'object' || Array.isArray(value)) { partial = true; return }
        found = packageTags(value)
      }
      const after = await handle.stat()
      const current = await lstat(path)
      if (stopped()) return
      if (current.isSymbolicLink() || current.ino !== after.ino || current.dev !== after.dev ||
          before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs ||
          await realpath(path) !== path) { partial = true; return }
      for (const tag of found) tags.add(tag)
    } catch { partial = true } finally { await handle?.close().catch(() => {}) }
  }
  const queue = [{ path: workspace, depth: 0 }]
  const priority = name => name === 'apps' || name === 'packages' ? 0 : 1
  async function visit(path, depth) {
    if (stopped()) return
    if (directories >= limits.directories) { partial = true; return }
    directories++
    try {
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(path) !== path) { partial = true; return }
      const directory = await opendir(path)
      const children = []
      for await (const entry of directory) {
        if (stopped()) break
        if (entries >= limits.entries) { partial = true; break }
        entries++
        if (entry.isSymbolicLink()) continue
        const child = join(path, entry.name)
        if (entry.isFile()) await inspect(child, entry.name)
        else if (entry.isDirectory() && !ignored.test(entry.name)) {
          if (depth >= limits.depth) partial = true
          else {
            children.push({ path: child, name: entry.name, depth: depth + 1 })
          }
        }
      }
      children.sort((a, b) => priority(a.name) - priority(b.name) || a.name.localeCompare(b.name))
      for (const child of children) {
        if (directories + queue.length >= limits.directories) { partial = true; break }
        queue.push(child)
      }
    } catch { partial = true }
  }
  while (queue.length && entries < limits.entries && !stopped()) {
    const { path, depth } = queue.shift()
    await visit(path, depth)
  }
  return { tags: [...tags].sort(), partial: partial || queue.length > 0 }
}
