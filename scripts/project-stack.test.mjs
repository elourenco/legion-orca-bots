import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { detectStack } from '../plugin/project-stack.mjs'

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-stack-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  async function put(path, content = '') {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, typeof content === 'object' ? JSON.stringify(content) : content)
  }
  return { root, put }
}

test('detects bounded monorepo manifests without running package scripts', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', { private: true, packageManager: 'bun@1.3.0', scripts: { preinstall: 'touch SHOULD_NOT_EXIST' } })
  await put('apps/mobile/package.json', { dependencies: { expo: '*', 'react-native': '*' }, devDependencies: { detox: '*', typescript: '*' } })
  await put('apps/web/package.json', { dependencies: { react: '*', vite: '*' }, devDependencies: { '@playwright/test': '*' } })
  await put('services/api/go.mod', 'module fixture')
  await put('services/worker/package.json', { dependencies: { fastify: '*' } })
  assert.deepEqual(await detectStack(root), {
    tags: ['android', 'backend', 'bun', 'detox', 'expo', 'frontend', 'go', 'ios', 'node', 'playwright', 'react', 'react-native', 'typescript', 'vite', 'web'],
    partial: false,
  })
  await assert.rejects(lstat(join(root, 'SHOULD_NOT_EXIST')), { code: 'ENOENT' })
})

test('ignores symlinks, dependencies, hidden folders and arbitrary source contents', async t => {
  const { root, put } = await fixture(t)
  const external = await fixture(t)
  await external.put('package.json', { dependencies: { expo: '*' } })
  await symlink(join(external.root, 'package.json'), join(root, 'package.json'))
  await symlink(external.root, join(root, 'apps'))
  await put('node_modules/example/package.json', { dependencies: { react: '*' } })
  await put('.cache/package.json', { dependencies: { vite: '*' } })
  await put('README.md', 'expo typescript playwright')
  assert.deepEqual(await detectStack(root), { tags: [], partial: false })
})

test('partial manifests and limits preserve usable hints and disclose no content', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', '{"secret":"do-not-return", invalid')
  await put('backend/pyproject.toml', '[project]')
  await put('oversized/package.json', ' '.repeat(128 * 1024 + 1))
  await put('a/b/c/d/e/go.mod', '')
  const result = await detectStack(root)
  assert.deepEqual(result, { tags: ['python'], partial: true })
  assert.equal(JSON.stringify(result).includes('do-not-return'), false)
})

test('recognizes native and testing manifests without requiring executable configs', async t => {
  const { root, put } = await fixture(t)
  await put('ios/Package.swift', 'invalid but never executed')
  await put('ios/App.xcodeproj/project.pbxproj')
  await put('android/AndroidManifest.xml')
  await put('android/build.gradle.kts')
  await put('playwright.config.ts', 'throw new Error("must not run")')
  await put('.detoxrc.js', 'throw new Error("must not run")')
  assert.deepEqual(await detectStack(root), { tags: ['android', 'detox', 'ios', 'kotlin', 'playwright', 'swift', 'web'], partial: false })
})

test('cancellation and missing roots return partial hints without throwing', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', { dependencies: { react: '*' } })
  const controller = new AbortController()
  controller.abort()
  assert.deepEqual(await detectStack(root, controller.signal), { tags: [], partial: true })
  assert.deepEqual(await detectStack(join(root, 'missing')), { tags: [], partial: true })
})

test('entry budget caps broad directories', async t => {
  const { root } = await fixture(t)
  for (let batch = 0; batch < 257; batch++) {
    await Promise.all(Array.from({ length: 16 }, (_, index) => writeFile(join(root, `entry-${batch}-${index}.txt`), '')))
  }
  assert.equal((await detectStack(root)).partial, true)
})

test('React Native React dependency does not imply a web project', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', { dependencies: { react: '*', 'react-native': '*' } })
  assert.deepEqual(await detectStack(root), {
    tags: ['android', 'frontend', 'ios', 'node', 'react', 'react-native'], partial: false,
  })
})

test('rejects a substituted root symlink and cancels an ongoing scan', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', { dependencies: { react: '*' } })
  const external = await fixture(t)
  await symlink(root, join(external.root, 'linked'))
  assert.deepEqual(await detectStack(join(external.root, 'linked')), { tags: [], partial: true })
  let checks = 0
  const signal = { get aborted() { return ++checks > 4 } }
  assert.deepEqual(await detectStack(root, signal), { tags: [], partial: true })
})

test('reads root manifests before descendants and prioritizes monorepo containers', async t => {
  const { root, put } = await fixture(t)
  await put('package.json', { dependencies: { typescript: '*' } })
  await put('apps/package.json', { dependencies: { expo: '*' } })
  await put('packages/package.json', { dependencies: { vite: '*' } })
  await Promise.all(Array.from({ length: 140 }, (_, index) => put(`aaa-${index}/package.json`, {})))
  const result = await detectStack(root)
  assert.equal(result.partial, true)
  assert(result.tags.includes('typescript'))
  assert(result.tags.includes('expo'))
  assert(result.tags.includes('vite'))
})

test('a plugin installer or library alone does not imply an application backend', async t => {
  const { root, put } = await fixture(t)
  await put('orca-plugin.json', {})
  await put('plugin/setup.py')
  await put('tools/go.mod')
  assert.deepEqual((await detectStack(root)).tags, ['go', 'orca-plugin', 'python'])
})
