// Confere a integração entre o chat e o painel em tempo real, com dados simulados e sem o Orca.
// O "chat" roda em outro processo e só grava pelo coordenador, como o bot faz. O painel fica aberto,
// com a consulta periódica no máximo, então só o aviso do worker pode atualizar a tela.
// Passe PLAYWRIGHT_MODULE e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH para usar uma instalação local.
// Passe LEGION_PREVIEWS=<pasta> para salvar as capturas.
import { execFileSync, fork } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { coordinate } from '../plugin/coordinator.mjs'
import { newDomain } from '../plugin/domains.mjs'
import { Store } from '../plugin/store.mjs'

// O modo de referência para antes da autorização e preserva o laboratório para a próxima rodada.
const reference = process.env.LEGION_REFERENCE === '1'
const title = reference ? 'Evitar notificações duplicadas após reconectar' : 'Contar convites pendentes'
const projects = reference ? ['api', 'app'] : ['convites']
const [role, folder, domainId, chatId, botId, workspace] = process.argv.slice(2)
const item = (chat, bot) => ({ number: 7, uid: 'item-tempo-real', owner: { botId: bot }, status: 'in_progress',
  chat: { id: 'orca_session_id:' + chat, gone: false } })
const option = (args, key) => args[args.indexOf(key) + 1]

// Processo do chat: recebe operações e responde com o instante da gravação.
if (role === 'chat') {
  const store = new Store(folder)
  const runs = new Map()
  const dispatches = []
  const results = new Map()
  const call = async args => {
    const line = args.join(' ')
    if (line.startsWith('bot item list')) return { botId, items: [item(chatId, botId)] }
    if (line.startsWith('bot item show')) return { item: item(chatId, botId) }
    if (line === 'bot chats') return { chats: [{ id: 'orca_session_id:' + chatId, self: true, closed: false, home: true, homeOf: 'owner' }] }
    if (line.startsWith('orchestration run-create')) {
      const run = { id: 'run-tempo-real', objective: option(args, '--objective') }
      runs.set(run.id, run)
      return { run }
    }
    if (line.startsWith('orchestration run-show')) return { run: runs.get(option(args, '--id')) }
    if (line.startsWith('orchestration task-create')) return { task: { id: 'task-' + dispatches.length } }
    if (line.startsWith('orchestration task-update')) return { task: { id: option(args, '--id'), status: option(args, '--status') } }
    if (line.startsWith('orchestration worker-start')) {
      const dispatch = { id: 'dispatch-' + dispatches.length, taskId: option(args, '--task'), runId: option(args, '--run'), status: 'working' }
      dispatches.push(dispatch)
      return { dispatchId: dispatch.id, taskId: dispatch.taskId, runId: dispatch.runId, state: 'ready' }
    }
    if (line.startsWith('orchestration worker-show')) {
      return { dispatch: dispatches.find(row => row.id === option(args, '--dispatch')), worker: { agentTerminalHandle: 'worker-1' } }
    }
    throw Error('Comando inesperado do chat: ' + line)
  }
  const options = {
    call,
    revisions: { capture: async at => ({ workspace: at, common: 'x', head: '0a'.repeat(20), fingerprint: 'x' }), verify: async () => {} },
    resolve: async () => workspace,
    prepare: async () => ({ contextDir: 'contexto-' + dispatches.length, transport: 'orca', cleanup: async () => {} }),
    readResult: async dir => results.get(dir),
    cleanup: async () => {},
  }
  process.on('message', async ({ id, operation, input = {} }) => {
    try {
      const job = id === '-' ? null : store.job(domainId, id)
      const step = job?.nodes.find(node => node.id === input.stepId)
      const attempt = step?.attempts.at(-1)
      if (operation === 'observe') {
        dispatches.at(-1).status = 'completed'
        input = { ...input, dispatchId: attempt.dispatchId, outcome: 'passed' }
        results.set(attempt.contextDir, { taskId: attempt.taskId, dispatchId: attempt.dispatchId, summary: 'Plano pronto',
          documents: { spec: reference ? '## R1 · Reconexão\n- **R1.1** API entrega cada evento uma vez\n- **R1.2** App exibe uma única notificação' : '# Escopo', plan: '# Plano do teste' }, usage: { inputTokens: 8, outputTokens: 1, toolCalls: 0 } })
      }
      const data = await coordinate(store, domainId, id, operation, job ? { version: job.version, ...input } : input, options)
      process.send({ data, at: Date.now() })
    } catch (error) {
      process.send({ error: error.message })
    }
  })
  process.on('disconnect', () => process.exit())
} else {
  await panel()
}

async function panel() {
  const { registerHandlers } = await import('../plugin/worker.mjs')
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-tempo-real-')))
  process.env.HOME = root
  const db = join(root, 'db')
  const base = join(root, '.orca', 'bots')
  const repo = join(root, projects[0])
  let preserve = false
  const bot = { id: 'bot-tempo-real', name: reference ? 'Laboratório Legion' : 'Convites', agent: 'claude' }
  const chat = randomUUID()
  const output = process.env.LEGION_PREVIEWS
  const errors = []
  const delays = []
  const notices = []
  let browser, app, talk, delivery, asking
  try {
    for (const project of projects) execFileSync('git', ['init', '-q', join(root, project)])
    await mkdir(join(base, bot.id), { recursive: true })
    await writeFile(join(base, bot.id, 'bot.json'), JSON.stringify(bot))
    const seed = new Store(db)
    const team = seed.saveDomain(await newDomain({ name: bot.name, workspace: reference ? root : repo, repos: projects }, bot), randomUUID())
    seed.close()

    const handlers = new Map()
    let page
    app = registerHandlers({
      panels: {
        handle: (key, fn) => handlers.set(key, fn),
        post: (name, frame) => page?.evaluate(([name, frame]) => window.events?.[name]?.(frame), [name, frame]),
      },
      host: { call: async (method, input) => {
        if (method === 'project.list') return { projects: [{ id: 'r', path: repo, kind: 'git', hostId: 'local', name: 'convites' }] }
        if (method === 'storage.get') return { value: null }
        if (method === 'storage.set') return { ok: Boolean(input) }
        return null
      } },
    }, {
      folder: db, base,
      read: async args => {
        if (args[0] === 'list') return { bots: [bot] }
        if (args[0] === 'item') return { botId: bot.id, items: [] }
        throw Error('Operação real proibida no teste.')
      },
      local: async args => {
        const line = args.join(' ')
        const address = 'orca_session_id:' + chat
        if (line === 'bot list') return { bots: [{ ...bot, paused: false, chats: { count: 1 } }] }
        if (line.startsWith('bot chats')) return { bot: bot.name, chats: [{ id: address, home: true }] }
        if (line.startsWith('bot item show')) return { item: item(chat, bot.id) }
        if (line === 'agent list') return { truncated: false, agents: [{ orcaSessionId: chat, state: 'done' }] }
        if (line.startsWith('orchestration run-show')) {
          return { run: { id: 'run-tempo-real', objective: 'Legion ' + delivery + ' · ' + title, coordinator_handle: chat } }
        }
        if (line.startsWith('agent show')) return { kind: 'chat', orcaSessionId: chat, places: [{ hostId: 'local', kind: 'chat', orcaSessionId: chat, state: asking ? 'waiting' : 'done' }] }
        if (line.startsWith('agent read')) return { kind: 'chat', source: 'chat', orcaSessionId: chat, limited: false, entries: [] }
        if (args[0] === 'agent' && args[1] === 'send') {
          notices.push({ text: args[3], at: Date.now() })
          const requestId = randomUUID()
          return { status: 'accepted', mutation: { requestId }, receipt: { v: 1, kind: 'chat', orcaSessionId: chat, requestId, delivery: 'admitted_queued',
            chat: { sessionId: chat, epoch: chat, fence: 0, operationId: 'teste', fingerprint: '0'.repeat(64), commandFingerprint: '0'.repeat(64) } } }
        }
        if (args[0] === 'repo') return { repos: [{ id: 'r', path: repo, kind: 'git', hostId: 'local', name: 'convites' }] }
        throw Error('Operação real proibida no teste: ' + line)
      },
    })

    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    page = await browser.newPage({ viewport: { width: 410, height: 820 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => { errors.push(error); console.error(error.message) })
    await page.exposeFunction('invoke', async (key, input) => {
      const result = await handlers.get(key)(input, { signal: AbortSignal.timeout(20000) })
      if (!result.ok) console.error('RPC', key, result.error)
      return result
    })
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1)
      if (!/^[\w-]+(\/[\w-]+)?\.(html|mjs|css|png)$/.test(file)) return route.abort()
      return route.fulfill({ path: fileURLToPath(new URL('../plugin/' + file, import.meta.url)), contentType: file.endsWith('mjs')
        ? 'application/javascript' : file.endsWith('css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' })
    })
    await page.addInitScript(() => {
      window.orca = {
        locale: 'pt-BR',
        plugin: { request: (name, input) => window.invoke(name, input), on: (name, fn) => { (window.events ??= {})[name] = fn } },
        storage: { get: async key => JSON.parse(localStorage.getItem(key) || 'null'),
          set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)) },
        files: { saveAs: async () => ({ status: 'saved' }) },
      }
      document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    })
    await handlers.get('welcomeSeen')({}, { signal: AbortSignal.timeout(5000) })
    await page.goto('http://localhost/index.html')
    // A consulta periódica fica no intervalo máximo: ela não pode ser a causa de uma tela atualizada.
    await page.evaluate(() => {
      const select = document.getElementById('interval')
      select.value = [...select.options].at(-1).value
      select.dispatchEvent(new Event('change'))
    })
    await page.getByText(bot.name, { exact: true }).first().click()

    talk = fork(fileURLToPath(import.meta.url), ['chat', db, team.id, chat, bot.id, repo])
    const say = (id, operation, input) => new Promise((resolve, reject) => {
      talk.once('message', reply => reply.error ? reject(Error(operation + ': ' + reply.error)) : resolve(reply))
      talk.send({ id, operation, input })
    })
    const appears = async (name, at, locator) => {
      await locator.waitFor().catch(async error => {
        console.error(name + ' não apareceu. Tela:\n' + (await page.locator('body').innerText()).slice(0, 900))
        throw error
      })
      const delay = Date.now() - at
      delays.push([name, delay])
      assert.ok(delay < 3000, name + ' levou ' + delay + ' ms')
      if (output) await page.screenshot({ path: join(output, 'tempo-real-' + delays.length + '.png'), fullPage: true })
    }
    if (output) await mkdir(output, { recursive: true })

    // 1 · O pedido feito no chat vira entrega na tela aberta.
    const created = await say('-', 'intake', { number: 7, demand: { stage: 'entrega', title, repos: projects } })
    const id = delivery = created.data.id
    if (reference) {
      const replay = await say('-', 'intake', { number: 7, demand: { stage: 'entrega', title, repos: projects } })
      assert.equal(replay.data.id, id)
      assert.equal(replay.data.runId, created.data.runId)
    }
    // Com uma entrega só, o painel já abre nela.
    await appears('entrega criada', created.at, page.locator('#flow').getByText(title).first())

    // 2 · A pergunta do bot aparece, e some quando a pessoa responde no chat.
    const question = reference ? 'Manter a deduplicação na API e no app?' : 'O resumo deve contar convites sem resposta?'
    const asked = await say(id, 'clarify', { requestId: randomUUID(), question })
    await appears('pergunta de escopo', asked.at, page.locator('#flow').getByText(question).first())
    const waiting = () => page.locator('.ds-stage').getAttribute('data-tone').then(tone => String(tone === 'you'))
    assert.equal(await waiting(), 'true')
    await say(id, 'clarify', { requestId: randomUUID(), answer: reference ? 'Sim, nos dois projetos.' : 'Sim, sem resposta conta como pendente' })

    // 3 · O plano fica pronto e a aprovação aparece no painel.
    await say(id, 'start', { stepId: 'plano', workspace: repo })
    const planned = await say(id, 'observe', { stepId: 'plano' })
    await appears('plano para aprovar', planned.at, page.locator('[data-act=review]').first())

    if (reference) {
      // Cada critério do painel de escudos abre a própria tela, com as ações no topo.
      await page.locator('.sp-top').click()
      const outcomes = page.locator('.sp-row[data-act=outcome]')
      await outcomes.first().waitFor()
      assert.equal(await outcomes.count(), 2)
      await outcomes.first().click()
      await page.locator('.cr .cr-bar [data-act=documents]').waitFor()
      assert.equal(await page.locator('.lg-detail-tabs [aria-pressed=true]').innerText(), await page.locator('.cr-head h2 code').innerText())
      const check = new Store(db)
      try {
        const job = check.job(team.id, id)
        assert.equal(job.state, 'decision')
        assert.equal(job.item.uid, 'item-tempo-real')
        assert.equal(job.runId, 'run-tempo-real')
        assert.deepEqual(job.request.repos, projects)
        assert.deepEqual(errors, [])
        if (output) {
          await page.setViewportSize({ width: 410, height: 1800 })
          await page.locator('.cr .cr-bar').waitFor()
          await page.screenshot({path: join(output, 'referencia.png')})
        }
        await writeFile(join(root, 'referencia.json'), JSON.stringify({
          simulated: true, team: team.id, id, chat, item: job.item, run: job.runId, revision: job.documents.revision,
          state: job.state, projects, delays,
        }, null, 2))
      } finally { check.close() }
      preserve = true
      console.log('Referência simulada em', root)
      return
    }

    // 4 · Cada decisão tomada no painel chega ao chat sem ninguém pedir.
    const decide = async (name, act, message) => {
      const before = notices.length
      if (['pause', 'cancel'].includes(act)) await page.locator('.ds-menu > summary').click()
      // A aprovação passa pela leitura: o documento abre e a barra de decisão leva à confirmação.
      if (act === 'approve') {
        await page.locator('[data-act=review]').first().click()
        await page.locator('#documentDecision').getByRole('button', { name: 'Aprovar' }).click()
        await page.locator('#lg-confirm').waitFor()
      } else await page.locator(`[data-act=${act}]`).first().click()
      const clicked = Date.now()
      await page.locator('#lg-confirm [type=submit]').click()
      while (notices.length === before && Date.now() - clicked < 5000) await new Promise(done => setTimeout(done, 20))
      assert.equal(notices.length, before + 1, name + ' não avisou o chat')
      assert.match(notices.at(-1).text, message)
      delays.push([name, notices.at(-1).at - clicked])
      assert.ok(delays.at(-1)[1] < 3000, name + ' demorou')
    }
    // Depois da aprovação faltam as branches, que também são da pessoa: o chat recebe só o reaviso.
    await decide('aprovação chega ao chat', 'approve', /^Reaviso do painel Legion\./)
    assert.equal((await say(id, 'show')).data.gate, 'branches')
    assert.equal(await waiting(), 'true')
    // Com uma pergunta aberta no chat o aviso fica na fila, e o painel diz o que destrava.
    asking = true
    // Pausar e retomar: ao retomar, o bot recebe o pedido para continuar.
    await decide('pausa chega ao chat', 'pause', /^Reaviso do painel Legion\./)
    await page.locator('[data-act=resume]').waitFor()
    await page.getByText('há uma pergunta aberta na conversa', { exact: false }).waitFor()
    asking = false
    await decide('cancelamento chega ao chat', 'cancel', /^Reaviso do painel Legion\./)
    await page.locator('.lg-title [data-status=cancelled]').waitFor()
    assert.equal((await say(id, 'show')).data.state, 'cancelled')
    assert.deepEqual(errors, [])
    for (const [name, delay] of delays) console.log(name + ': ' + delay + ' ms')
    console.log('OK · chat e painel em tempo real')
  } finally {
    talk?.disconnect()
    app?.dispose()
    await browser?.close()
    if (!preserve) await rm(root, { recursive: true, force: true })
  }
}
