import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { attribute, billable, estimate, readUsage, total, usageFolder } from '../plugin/usage.mjs'

// Tudo aqui é inventado: nenhum teste lê a pasta real do Orca.
const root = resolve('/work')
const repo = join(root, 'repo')
const at = Date.UTC(2026, 0, 10, 12)
const minute = 60 * 1000

async function folder(t, files = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'legion-usage-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(directory, name), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return directory
}

const claudeRow = (extra = {}) => ({
  sessionId: 'claude-1', firstTimestamp: '2026-01-10T12:00:00.000Z', lastTimestamp: '2026-01-10T12:30:00.000Z', model: 'claude-test-1',
  lastCwd: repo + sep, lastGitBranch: 'feature/x', primaryWorktreeId: 'repo-1::' + repo, primaryRepoId: 'repo-1', turnCount: 3,
  totalInputTokens: 100, totalOutputTokens: 40, totalCacheReadTokens: 900, totalCacheWriteTokens: 60, totalCacheWrite1hTokens: 10,
  locationBreakdown: [{ locationKey: 'worktree:repo-1::' + repo, projectLabel: 'repo', repoId: 'repo-1', worktreeId: 'repo-1::' + repo,
    turnCount: 3, inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 60, cacheWrite1hTokens: 10 }],
  ...extra,
})
const codexRow = (extra = {}) => ({
  sessionId: 'codex-1', firstTimestamp: '2026-01-10T13:00:00.000Z', lastTimestamp: '2026-01-10T13:05:00.000Z', primaryModel: 'gpt-test-1',
  hasMixedModels: false, primaryProjectLabel: 'other', hasMixedLocations: false, primaryWorktreeId: null, primaryRepoId: null, eventCount: 4,
  totalInputTokens: 1000, totalCachedInputTokens: 800, totalOutputTokens: 300, totalReasoningOutputTokens: 120, totalTokens: 1300,
  locationBreakdown: [{ locationKey: 'cwd:' + join(root, 'other'), projectLabel: 'other', repoId: null, worktreeId: null,
    eventCount: 4, inputTokens: 1000, cachedInputTokens: 800, outputTokens: 300, reasoningOutputTokens: 120, totalTokens: 1300 }],
  modelBreakdown: [{ modelKey: 'gpt-test-1', modelLabel: 'GPT Test', inputTokens: 1000, cachedInputTokens: 800, outputTokens: 300, totalTokens: 1300 }],
  ...extra,
})
const claudeFile = (sessions, extra = {}) => ({
  schemaVersion: 7, usageIntegrity: 'x', worktreeFingerprint: 'x', sessions, dailyAggregates: [],
  scanState: { enabled: true, lastScanStartedAt: at, lastScanCompletedAt: at + 1000, lastScanError: null }, ...extra,
})
const run = (extra = {}) => ({
  agent: 'claude', id: 'session', start: at, end: at + minute, model: 'claude-test-1', cwd: repo, worktree: '',
  inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 2, reasoningTokens: 0, ...extra,
})
const attempt = (id, extra = {}) => ({ id, agent: 'claude', cwd: repo, start: at - minute, end: at + 10 * minute, ...extra })

test('lê os dois formatos e normaliza, com o cache do Codex fora da entrada', async t => {
  // O arquivo do Codex pode vir sem schemaVersion e sem scanState.
  const directory = await folder(t, { 'orca-claude-usage.json': claudeFile([claudeRow()]), 'orca-codex-usage.json': { sessions: [codexRow()] } })
  const { sessions, sources } = await readUsage({ folder: directory })
  assert.deepEqual(sessions, [
    { agent: 'claude', id: 'claude-1', start: at, end: at + 30 * minute, model: 'claude-test-1', cwd: repo, worktree: repo,
      inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 60, reasoningTokens: 0 },
    { agent: 'codex', id: 'codex-1', start: at + 60 * minute, end: at + 65 * minute, model: 'gpt-test-1', cwd: join(root, 'other'), worktree: '',
      inputTokens: 200, outputTokens: 300, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: 120 },
  ])
  assert.deepEqual(sources.claude, { status: 'ok', updatedAt: at + 1000 })
  assert.equal(sources.codex.status, 'ok')
  // Sem o horário da varredura, vale a data do arquivo.
  assert.ok(Math.abs(Date.now() - sources.codex.updatedAt) < 10 * minute)

  const { byAttempt, unmatched } = attribute(sessions, [attempt('a')])
  assert.deepEqual(byAttempt.get('a'), { inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 60, reasoningTokens: 0, sessions: 1, source: 'orca' })
  assert.equal(unmatched, 1)
})

test('no Codex a pasta vem do local da sessão, e cache informado à parte não é subtraído', async t => {
  const worktree = join(root, 'worktree')
  const place = (key, spent, worktreeId = null) => ({ locationKey: key, worktreeId, inputTokens: spent, outputTokens: 0 })
  const directory = await folder(t, { 'orca-codex-usage.json': { schemaVersion: 7, sessions: [
    codexRow({ sessionId: 'managed', primaryWorktreeId: 'repo-2::' + worktree, locationBreakdown: [place('worktree:repo-2::' + worktree, 9, 'repo-2::' + worktree)] }),
    codexRow({ sessionId: 'moved', locationBreakdown: [place('cwd:' + join(root, 'little'), 10), place('cwd:' + join(root, 'most'), 90), place('cwd:relative', 500)] }),
    codexRow({ sessionId: 'apart', totalInputTokens: 200, totalTokens: 1300 }),
    codexRow({ sessionId: 'larger', totalInputTokens: 500, totalTokens: 800 }),
    codexRow({ sessionId: 'nowhere', locationBreakdown: 'x' }),
  ] } })
  const { sessions } = await readUsage({ folder: directory })
  const rows = Object.fromEntries(sessions.map(row => [row.id, row]))
  assert.deepEqual([rows.managed.cwd, rows.managed.worktree], [worktree, worktree])
  assert.deepEqual([rows.moved.cwd, rows.moved.worktree], [join(root, 'most'), ''])
  assert.deepEqual([rows.apart.inputTokens, rows.apart.cacheReadTokens], [200, 800])
  assert.deepEqual([rows.larger.inputTokens, rows.larger.cacheReadTokens], [500, 800])
  assert.deepEqual([rows.nowhere.cwd, rows.nowhere.worktree], ['', ''])
})

test('arquivo ausente vira missing, sem lançar', async t => {
  const directory = await folder(t, { 'orca-codex-usage.json': { sessions: [codexRow()] } })
  const half = await readUsage({ folder: directory })
  assert.deepEqual(half.sources.claude, { status: 'missing', updatedAt: 0 })
  assert.equal(half.sources.codex.status, 'ok')
  assert.equal(half.sessions.length, 1)
  for (const place of [join(directory, 'gone'), join(directory, 'orca-codex-usage.json'), 'relative', '', null]) {
    const none = await readUsage({ folder: place })
    assert.deepEqual(none.sessions, [])
    assert.deepEqual([none.sources.claude.status, none.sources.codex.status], ['missing', 'missing'])
  }
})

test('JSON inválido vira unreadable e não derruba o outro arquivo', async t => {
  const directory = await folder(t, { 'orca-claude-usage.json': '{"schemaVersion": 7, "sessions": [', 'orca-codex-usage.json': { sessions: [codexRow()] } })
  const { sessions, sources } = await readUsage({ folder: directory })
  assert.deepEqual(sources.claude, { status: 'unreadable', updatedAt: 0 })
  assert.deepEqual(sessions.map(row => row.id), ['codex-1'])
})

test('schemaVersion mais nova ou sessions que não é lista vira unsupported', async t => {
  const newer = await folder(t, { 'orca-claude-usage.json': claudeFile([claudeRow()], { schemaVersion: 8 }), 'orca-codex-usage.json': { schemaVersion: 7, sessions: { a: codexRow() } } })
  const first = await readUsage({ folder: newer })
  assert.deepEqual(first.sessions, [])
  assert.deepEqual(first.sources.claude, { status: 'unsupported', updatedAt: at + 1000 })
  assert.equal(first.sources.codex.status, 'unsupported')
  // Versão que não é número também é formato desconhecido. Versão antiga é lida.
  const odd = await folder(t, { 'orca-claude-usage.json': claudeFile([claudeRow()], { schemaVersion: '7' }), 'orca-codex-usage.json': 'null' })
  assert.deepEqual(Object.values((await readUsage({ folder: odd })).sources).map(source => source.status), ['unsupported', 'unsupported'])
  const older = await folder(t, { 'orca-claude-usage.json': claudeFile([claudeRow()], { schemaVersion: 6 }) })
  assert.equal((await readUsage({ folder: older })).sources.claude.status, 'ok')
})

test('arquivo acima de maxBytes, link ou pasta vira unreadable', async t => {
  const directory = await folder(t, { 'orca-claude-usage.json': claudeFile([claudeRow()]), 'real.json': { sessions: [codexRow()] } })
  await symlink(join(directory, 'real.json'), join(directory, 'orca-codex-usage.json'))
  const small = await readUsage({ folder: directory, maxBytes: 64 })
  assert.deepEqual(small.sessions, [])
  assert.deepEqual(small.sources, { claude: { status: 'unreadable', updatedAt: 0 }, codex: { status: 'unreadable', updatedAt: 0 } })
  const whole = await readUsage({ folder: directory })
  assert.deepEqual([whole.sources.claude.status, whole.sources.codex.status], ['ok', 'unreadable'])

  const other = await folder(t)
  await mkdir(join(other, 'orca-claude-usage.json'))
  assert.equal((await readUsage({ folder: other })).sources.claude.status, 'unreadable')
})

test('número negativo, quebrado ou não finito vale zero, e linha que não é objeto é ignorada', async t => {
  const bad = JSON.stringify(claudeRow({
    sessionId: 7, firstTimestamp: 'ontem', lastTimestamp: null, model: null, lastCwd: 'relative', primaryWorktreeId: 'sem-separador',
    totalInputTokens: -5, totalOutputTokens: 1.5, totalCacheReadTokens: '900', totalCacheWriteTokens: 60, locationBreakdown: null,
  })).replace('"totalCacheWriteTokens":60', '"totalCacheWriteTokens":1e999')
  const directory = await folder(t, { 'orca-claude-usage.json': `{"schemaVersion":7,"sessions":[null,3,"x",${bad}]}` })
  const { sessions, sources } = await readUsage({ folder: directory })
  assert.equal(sources.claude.status, 'ok')
  assert.deepEqual(sessions, [{ agent: 'claude', id: '', start: 0, end: 0, model: '', cwd: '', worktree: '',
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }])
})

test('atribui a sessão à tentativa do mesmo agente, na mesma pasta e dentro da janela', () => {
  const sessions = [
    run({ id: 'inside' }),
    run({ id: 'slack', start: at - minute - 3000 }),
    run({ id: 'early', start: at - minute - 6000 }),
    run({ id: 'late', start: at + 10 * minute + 6000 }),
    run({ id: 'codex', agent: 'codex' }),
  ]
  const { byAttempt, shared, unmatched } = attribute(sessions, [attempt('a', { cwd: repo + sep })])
  assert.deepEqual([...byAttempt], [['a', { inputTokens: 20, outputTokens: 10, cacheReadTokens: 200, cacheWriteTokens: 4, reasoningTokens: 0, sessions: 2, source: 'orca' }]])
  assert.deepEqual(shared, [])
  assert.equal(unmatched, 3)
  assert.equal(attribute(sessions, [attempt('a')], { slack: 10000 }).byAttempt.get('a').sessions, 4)
})

test('sessão em subpasta ou com worktree no checkout conta; pasta vizinha de nome parecido não', () => {
  const [b, bc] = [join(root, 'a', 'b'), join(root, 'a', 'bc')]
  const sessions = [
    run({ id: 'below', cwd: join(b, 'packages', 'app') }),
    run({ id: 'worktree', cwd: join(root, 'elsewhere'), worktree: b }),
    run({ id: 'sibling', cwd: bc, worktree: bc }),
    run({ id: 'parent', cwd: join(root, 'a') }),
    run({ id: 'nowhere', cwd: '', worktree: '' }),
  ]
  const { byAttempt, shared, unmatched } = attribute(sessions, [attempt('a', { cwd: b })])
  assert.equal(byAttempt.get('a').sessions, 2)
  assert.deepEqual(shared, [])
  assert.equal(unmatched, 3)
  // Tentativa sem pasta absoluta não casa com nada.
  assert.equal(attribute(sessions, [attempt('a', { cwd: '' }), attempt('b', { cwd: 'a/b' })]).byAttempt.size, 0)
})

test('duas tentativas paralelas no mesmo checkout deixam a sessão em shared', () => {
  const session = run()
  const parallel = attribute([session], [attempt('a'), attempt('b', { start: at - 2 * minute })])
  assert.equal(parallel.byAttempt.size, 0)
  assert.deepEqual(parallel.shared, [session])
  assert.equal(parallel.unmatched, 0)
  // Uma depois da outra, cada sessão fica com a tentativa que rodava quando ela começou.
  const later = run({ id: 'later', start: at + 30 * minute, inputTokens: 7 })
  const serial = attribute([session, later], [attempt('a'), attempt('b', { start: at + 20 * minute, end: at + 40 * minute })])
  assert.deepEqual([serial.byAttempt.get('a').inputTokens, serial.byAttempt.get('b').inputTokens], [10, 7])
  assert.deepEqual(serial.shared, [])
})

test('tentativa sem sessão fica fora do Map, e agente sem medição nunca recebe sessão', () => {
  const sessions = [run(), run({ id: 'codex', agent: 'codex', cwd: join(root, 'codex') })]
  const { byAttempt, shared, unmatched } = attribute(sessions, [
    attempt('empty', { cwd: join(root, 'empty') }),
    attempt('other', { agent: 'antigravity' }),
    attempt('unknown', { agent: 'codex-like', cwd: join(root, 'codex') }),
    attempt('nameless', { agent: undefined }),
    attempt('teams', { agent: 'claude-agent-teams' }),
  ])
  assert.deepEqual([...byAttempt.keys()], ['teams'])
  assert.deepEqual(shared, [])
  assert.equal(unmatched, 1)
})

test('sessão sem horário só casa pela pasta quando há uma única tentativa do agente ali', () => {
  const session = run({ start: 0, end: 0 })
  const alone = attribute([session], [attempt('a'), attempt('codex', { agent: 'codex' }), attempt('far', { cwd: join(root, 'far') })])
  assert.deepEqual([...alone.byAttempt.keys()], ['a'])
  const two = attribute([session], [attempt('a'), attempt('b', { start: at + 20 * minute, end: at + 40 * minute })])
  assert.deepEqual([two.byAttempt.size, two.shared.length, two.unmatched], [0, 0, 1])
  // Tentativa sem início não tem janela: só serve para a sessão sem horário.
  const open = attribute([session, run({ id: 'timed' })], [attempt('a', { start: 0 })])
  assert.deepEqual([open.byAttempt.get('a').sessions, open.unmatched], [1, 1])
})

test('tentativa ainda rodando vale até agora', () => {
  const now = at + 10 * minute
  const sessions = [run({ id: 'running', start: at + 5 * minute }), run({ id: 'after', start: now + 6000 })]
  const { byAttempt, unmatched } = attribute(sessions, [attempt('a', { end: 0 })], { now })
  assert.deepEqual([byAttempt.get('a').sessions, unmatched], [1, 1])
})

test('estimate arredonda bytes para cima em tokens de entrada', () => {
  assert.deepEqual(estimate(9), { inputTokens: 3, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, sessions: 0, source: 'estimate' })
  assert.deepEqual([8, 1, 0, -4, NaN, Infinity, undefined, '40'].map(bytes => estimate(bytes).inputTokens), [2, 1, 0, 0, 0, 0, 0, 0])
})

test('total separa o medido do estimado e conta o que ficou sem medição', () => {
  const measured = { inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 60, reasoningTokens: 5, sessions: 2, source: 'orca' }
  const sum = total([measured, estimate(400), null, undefined, estimate(10), run()])
  assert.deepEqual(sum, { inputTokens: 110, outputTokens: 45, cacheReadTokens: 1000, cacheWriteTokens: 62, reasoningTokens: 5,
    estimatedTokens: 103, measured: 2, estimated: 2, unmeasured: 2 })
  assert.deepEqual(total([]), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
    estimatedTokens: 0, measured: 0, estimated: 0, unmeasured: 0 })
})

test('billable soma entrada, saída e escrita de cache, sem a leitura de cache', () => {
  assert.equal(billable({ inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 60, reasoningTokens: 30 }), 200)
  assert.equal(billable(estimate(400)), 100)
  assert.equal(billable(total([run(), estimate(400)])), 17)
  assert.deepEqual([null, undefined, {}, { inputTokens: -1, outputTokens: 2.5 }].map(billable), [0, 0, 0, 0])
})

test('usageFolder segue a pasta de dados do Orca em cada sistema', () => {
  assert.equal(usageFolder({ HOME: '/home/ana' }, 'darwin'), '/home/ana/Library/Application Support/orca')
  assert.equal(usageFolder({ HOME: '/home/ana' }, 'linux'), '/home/ana/.config/orca')
  assert.equal(usageFolder({ HOME: '/home/ana', XDG_CONFIG_HOME: '/data/config' }, 'linux'), '/data/config/orca')
  assert.equal(usageFolder({ APPDATA: 'C:\\Users\\ana\\AppData\\Roaming' }, 'win32'), 'C:\\Users\\ana\\AppData\\Roaming\\orca')
  assert.equal(usageFolder({ USERPROFILE: 'C:\\Users\\ana' }, 'win32'), 'C:\\Users\\ana\\AppData\\Roaming\\orca')
  assert.equal(usageFolder({ HOME: '/home/ana', ORCA_USER_DATA_PATH: '/data/orca' }, 'darwin'), '/data/orca')
})
