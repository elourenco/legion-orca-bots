import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { diagnose, profileFindings, repair, reportText, repositoryFindings, storageFindings, teamFindings } from '../plugin/doctor.mjs'
import { newDomain, updateDomain } from '../plugin/domains.mjs'
import { setting } from '../plugin/team-options.mjs'
import { Store } from '../plugin/store.mjs'
import { doctorView } from '../plugin/doctor-ui.mjs'
import { contextFindings } from '../plugin/doctor.mjs'
import { checksEnvFindings, environmentFindings, inheritedMcp, inheritedMcpFindings } from '../plugin/doctor-host.mjs'
import { enforcementFindings } from '../plugin/doctor.mjs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const team = async () => ({ ...await newDomain({ name: 'Atlas', workspace: '/srv/atlas', repos: ['api'] }), id: 'atlas' })
const ids = list => list.map(row => row.id)
const pick = (list, id) => list.find(row => row.id === id)
// A correção é o patch que o painel envia para salvar a equipe: precisa passar pela mesma validação.
const apply = (domain, fix) => updateDomain(domain, fix.patch)

test('a equipe padrão não tem erro, e a redistribuição calada vira uma escolha registrada', async () => {
  const domain = await team()
  const found = teamFindings(domain)
  assert.deepEqual(found.filter(row => row.severity === 'error'), [])
  const handover = pick(found, 'route.handover:qa-engineer:tests')
  assert.equal(handover.severity, 'warning')
  assert.deepEqual(ids(handover.fixes), ['grant', 'accept'])
  assert.equal(found.filter(row => row.id.startsWith('route.handover')).length, 1)
  // Manter como está: a decisão fica na equipe e o achado deixa de cobrar.
  const kept = apply(domain, pick(handover.fixes, 'accept'))
  assert.deepEqual(setting(kept, 'accepted'), ['route.handover:qa-engineer:tests'])
  const after = pick(teamFindings(kept), 'route.handover:qa-engineer:tests')
  assert.equal(after.severity, 'info')
  assert.equal(after.accepted, true)
  assert.deepEqual(after.fixes, [])
  // Corrigir: o QA recebe escrita nos caminhos de quem implementa, com a prévia do que muda.
  const grant = pick(handover.fixes, 'grant')
  assert.deepEqual(grant.changes.map(change => change.to), ['.'])
  const granted = apply(domain, grant)
  assert.equal(granted.profiles.find(profile => profile.id === 'qa-engineer').permissions.write, true)
  assert.equal(pick(teamFindings(granted), 'route.handover:qa-engineer:tests'), undefined)
  // Com escrita no repositório inteiro, quem dá o parecer passa a poder alterar o que avalia.
  assert.equal(pick(teamFindings(granted), 'profile.broad:qa-engineer').severity, 'warning')
})

test('perfil fixo desativado trava a rota e a correção o reativa', async () => {
  const domain = await team()
  domain.profiles = domain.profiles.map(profile => profile.id === 'reviewer' ? { ...profile, enabled: false } : profile)
  const blocked = teamFindings(domain).filter(row => row.id.startsWith('route.profile:'))
  assert.ok(blocked.length > 0)
  assert.ok(blocked.every(row => row.severity === 'error' && row.fixes[0].id === 'enable'))
  const fixed = apply(domain, blocked[0].fixes[0])
  assert.deepEqual(teamFindings(fixed).filter(row => row.id.startsWith('route.profile:')), [])
})

test('agente ausente e modelo aposentado viram erro com a troca sugerida pelo que o Orca oferece', async () => {
  const domain = await team()
  const developer = domain.profiles.find(profile => profile.id === 'developer')
  const machine = {
    agents: [developer.agente], servers: [], fallback: developer.agente, unread: [],
    models: { [developer.agente]: [{ id: 'modelo-novo', isDefault: true, efforts: [{ value: 'medium' }] }] },
  }
  const found = teamFindings(domain, { machine })
  const gone = found.filter(row => row.id.startsWith('model.'))
  assert.ok(gone.some(row => row.id === 'model.model:developer'))
  const fix = pick(found, 'model.model:developer').fixes[0]
  assert.equal(fix.id, 'fit')
  assert.equal(apply(domain, fix).profiles.find(profile => profile.id === 'developer').modelo, 'modelo-novo')
  // Perfis de um agente que não está instalado apontam para o que existe neste computador.
  const other = domain.profiles.find(profile => profile.agente !== developer.agente)
  if (other) assert.equal(pick(found, 'model.agent:' + other.id).severity, 'error')
  assert.equal(pick(teamFindings(domain, { machine: { agents: null } }), 'machine.agents').severity, 'warning')
})

test('projetos: setup pulado, base sumida, remoto ausente e prefixo próprio aparecem com a correção', async () => {
  const domain = await team()
  const hooks = { setupRunPolicy: 'run-by-default', scripts: { setup: 'yarn install' } }
  const found = repositoryFindings(domain, [
    { alias: 'api', root: '/srv/atlas/api', readable: true, orcaRepo: { hookSettings: hooks, gitUsername: 'fulana' }, hasOrigin: false,
      orcaBase: 'origin/apagada', suggestedBase: 'refs/heads/main', baseSource: 'convention' },
    { alias: 'web', root: '/srv/atlas/web', readable: false },
  ])
  assert.deepEqual(ids(found).sort(), ['git.origin:api', 'git.unreadable:web', 'orca.base:api', 'orca.prefix', 'orca.setup:api'])
  assert.equal(setting(apply(domain, pick(pick(found, 'orca.setup:api').fixes, 'inherit')), 'setup'), 'inherit')
  assert.equal(setting(apply(domain, pick(found, 'orca.prefix').fixes[0]), 'branchNaming'), 'orca')
  // Seguindo o Orca, não há mais o que divergir.
  const following = { ...domain, settings: { ...domain.settings, setup: 'inherit', branchNaming: 'orca' } }
  assert.deepEqual(ids(repositoryFindings(following, [{ alias: 'api', root: '/x', readable: true, orcaRepo: { hookSettings: hooks, gitUsername: 'fulana' },
    hasOrigin: true, orcaBase: 'develop', suggestedBase: 'refs/heads/develop', baseSource: 'orca' }])), [])
})

test('MCP vinculado indisponível: a pessoa escolhe bloquear o despacho ou retirar a integração', async () => {
  const domain = await team()
  const developer = { ...domain.profiles.find(profile => profile.id === 'developer'), mcp: ['Sentry', 'Docs'],
    mcpBindings: [{ name: 'Sentry', id: 's1', source: 'orca', host: 'local', transport: 'stdio' }] }
  domain.profiles = domain.profiles.map(profile => profile.id === 'developer' ? developer : profile)
  const diagnosis = { ready: true, issues: [], evidence: { integrations: { issues: ['Sentry · integração Orca indisponível para este agente.'] } } }
  const [finding] = profileFindings(domain, [{ profile: developer, repo: 'api', diagnosis }])
  assert.equal(finding.severity, 'warning')
  assert.deepEqual(ids(finding.fixes), ['strict', 'unbind', 'accept'])
  const strict = apply(domain, pick(finding.fixes, 'strict'))
  assert.equal(setting(strict, 'strictIntegrations'), true)
  const [blocking] = profileFindings(strict, [{ profile: developer, repo: 'api', diagnosis }])
  assert.equal(blocking.severity, 'error')
  assert.deepEqual(ids(blocking.fixes), ['unbind'])
  const unbound = apply(domain, pick(finding.fixes, 'unbind')).profiles.find(profile => profile.id === 'developer')
  assert.deepEqual(unbound.mcp, ['Docs'])
  assert.equal(unbound.mcpBindings, undefined)
  const failing = { ready: false, issues: ['Um caminho autorizado está indisponível neste worktree.'], evidence: { integrations: { issues: [] } } }
  assert.equal(profileFindings(domain, [{ profile: developer, repo: 'api', diagnosis: failing }])[0].id, 'profile.start:developer:api')
})

test('reservas e retratos sem tentativa viva são apontados e só eles são apagados', async t => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const domain = store.saveDomain(await newDomain({ name: 'Atlas', workspace: '/srv/atlas', repos: ['api'] }), randomUUID())
  const live = randomUUID(), done = randomUUID()
  const job = { id: randomUUID(), domainId: domain.id, domainRevision: domain.revision, state: 'running', version: 1, limit: 3, messages: [], request: { title: 'Entrega' },
    nodes: [{ id: 'a', state: 'running', attempts: [{ id: live, state: 'running' }, { id: done, state: 'failed', end: 5 }] }] }
  store.atomic(() => {
    store.put(job)
    assert.equal(store.reserve(job, live, [], 3), true)
    assert.equal(store.reserve(job, done, [], 3), true)
  })
  store.setFlag('scope:' + live, {})
  store.setFlag('scope:' + done, {})
  const found = storageFindings(domain, store)
  assert.deepEqual(ids(found), ['store.claims', 'store.flags'])
  assert.deepEqual(pick(found, 'store.claims').evidence, [done])
  assert.deepEqual(repair(store, domain, 'claims'), { repaired: 1 })
  assert.deepEqual(repair(store, domain, 'flags'), { repaired: 1 })
  assert.deepEqual(storageFindings(domain, store), [])
  assert.equal(store.sessionUsage().used, 1)
  assert.notEqual(store.flag('scope:' + live, null), null)
  assert.throws(() => repair(store, domain, 'tudo'), /setup/)
})

test('uma fonte que falha fica como não conferida, sem esconder o resto nem virar aprovação', async () => {
  const domain = await team()
  const report = await diagnose(domain, {
    repositories: async () => { throw new Error('unknown') },
    profiles: async () => [],
    extra: { ambiente: async () => [{ id: 'env.gh', severity: 'error', area: 'environment', title: ['GitHub CLI ausente'], evidence: [], impact: null, fixes: [] }] },
  })
  assert.deepEqual(report.skipped, ['repositories'])
  assert.equal(report.findings[0].id, 'env.gh')
  assert.deepEqual(report.summary, { error: 1, warning: 1, info: 4 })
  assert.deepEqual(report.findings.filter(row => row.severity === 'info').map(row => row.id),
    ['enforcement.matrix', 'security.publication', 'budget.none', 'tokens.unmeasured'])
  const text = reportText(report)
  assert.match(text, /^ERRO · GitHub CLI ausente/)
  assert.match(text, /ATENÇÃO · .*automatizar testes pede escrita e .+ não tem\n {2}evidência: Automação de testes pelo QA\n {2}evidência: Rotas: Simples, /)
  assert.match(text, /Não conferido: repositories$/)
})

test('a tela mostra a prévia da correção antes de aplicar e escapa o que vem do projeto', async () => {
  const domain = await team()
  const report = await diagnose(domain, { repositories: async () => { throw new Error('unknown') } })
  report.findings.push({ id: 'x', severity: 'error', area: 'git', title: ['Não foi possível ler o projeto {repo}', { repo: '<img src=x>' }],
    evidence: ['</li><script>'], impact: null, fixes: [] })
  const closed = doctorView(report)
  assert.match(closed, /data-de-action="doctor-fix" data-finding="route.handover:qa-engineer:tests" data-fix="grant"/)
  assert.doesNotMatch(closed, /doctor-apply|<img|<script>/)
  assert.match(closed, /&lt;img src=x&gt;/)
  assert.match(closed, /Não conferido: projetos\. Isso não é aprovação/)
  const open = doctorView(report, { pending: { finding: 'route.handover:qa-engineer:tests', fix: 'grant' }, undo: { applied: 4 } })
  assert.match(open, /<td>Escrita de QA Engineer<\/td><td>não<\/td><td>\.<\/td>/)
  assert.match(open, /data-de-action="doctor-apply"/)
  assert.match(open, /Correção aplicada na revisão 4\./)
  assert.equal(doctorView(null), '')
})

test('ferramentas ausentes no computador viram achado, com o que deixa de funcionar', async () => {
  const run = async command => { if (command === 'gh') throw new Error('ENOENT') }
  assert.deepEqual((await environmentFindings({ run })).map(row => [row.id, row.severity]), [['env.gh', 'warning']])
  assert.deepEqual(await environmentFindings({ run: async () => {} }), [])
})

test('briefing fixo pesado vira achado com a economia do contexto enxuto, e agente sem medição é dito', async () => {
  const domain = await team()
  const [heavy, light] = domain.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator')
  const checks = [
    { profile: heavy, repo: 'api', diagnosis: { ready: true, evidence: { weight: { full: 40 * 1024, lean: 9 * 1024 } } } },
    { profile: light, repo: 'api', diagnosis: { ready: true, evidence: { weight: { full: 6 * 1024, lean: 3 * 1024 } } } },
  ]
  const [finding, ...rest] = contextFindings(domain, checks)
  assert.deepEqual([finding.id, finding.severity, rest.length], ['context.weight', 'info', 0])
  assert.deepEqual(finding.evidence.map(row => row[1]), [{ perfil: heavy.nome, atual: '40 KB', enxuto: '9 KB' }])
  assert.deepEqual(finding.fixes.map(fix => fix.id), ['lean', 'accept'])
  assert.equal(finding.fixes[0].patch.settings.context, 'lean')
  const lean = { ...domain, settings: { ...domain.settings, context: 'lean' } }
  assert.deepEqual(contextFindings(lean, checks), [])
  const report = await diagnose(domain, { profiles: async () => checks })
  assert.ok(report.findings.some(row => row.id === 'context.weight'))
  // A equipe padrão usa um agente cujos registros o Legion não sabe ler: isso é dito, não escondido.
  const unread = domain.profiles.filter(profile => profile.id !== 'orchestrator' && !/^(claude|codex)/.test(profile.agente))
  assert.ok(unread.length)
  assert.deepEqual(pick(report.findings, 'tokens.unmeasured').evidence, unread.map(profile => profile.nome + ' · ' + profile.agente))
  for (const profile of unread) profile.agente = 'claude'
  assert.equal(pick((await diagnose(domain)).findings, 'tokens.unmeasured'), undefined)
})

test('o diagnóstico diz o que é aplicado e o que é só instrução, com os perfis da equipe', async () => {
  const domain = await team()
  const [matrix, publication] = enforcementFindings(domain)
  assert.deepEqual([matrix.id, matrix.severity, matrix.area, matrix.fixes.length], ['enforcement.matrix', 'info', 'enforcement', 0])
  const lines = matrix.evidence.map(row => row[0])
  assert.ok(lines.some(line => /^Aplicado: commit, push e PR/.test(line)))
  assert.ok(lines.some(line => /^Conferido depois da sessão/.test(line)))
  const offline = matrix.evidence.find(row => /^Só instrução: sem rede/.test(row[0]))
  // Quem está sem rede é dito pelo nome: a restrição existe, mas quem a cumpre é o agente.
  assert.ok(offline[1].perfis.split(', ').length >= 1)
  assert.equal(publication.id, 'security.publication')
  const separate = apply(domain, pick(publication.fixes, 'separate'))
  assert.equal(separate.settings.publicationSteps, 'separate')
  assert.deepEqual(ids(enforcementFindings(separate)), ['enforcement.matrix'])
})

test('variáveis com nome de segredo e MCPs herdados aparecem só pelo nome', async t => {
  const domain = await team()
  const env = { PATH: '/usr/bin', HOME: '/home/x', GH_TOKEN: 'valor-que-nao-pode-sair', STRIPE_API_KEY: 'outro-valor', AWS_REGION: 'us-east-1', NPM_TOKEN: 'npm-valor', EDITOR: 'vi' }
  const [finding] = checksEnvFindings(domain, { env })
  assert.deepEqual([finding.id, finding.severity], ['security.checksEnv', 'warning'])
  assert.deepEqual(finding.evidence, ['GH_TOKEN, NPM_TOKEN, STRIPE_API_KEY'])
  assert.doesNotMatch(JSON.stringify(finding), /valor/)
  const scrubbed = apply(domain, pick(finding.fixes, 'scrub'))
  assert.deepEqual(checksEnvFindings(scrubbed, { env }), [])
  // O que a equipe mantém pelo nome sai da lista, e sem testes configurados não há o que avisar.
  const kept = { ...domain, settings: { ...domain.settings, checksEnvKeep: ['NPM_TOKEN'] } }
  assert.deepEqual(checksEnvFindings(kept, { env })[0].evidence, ['GH_TOKEN, STRIPE_API_KEY'])
  assert.deepEqual(checksEnvFindings(domain, { env, configured: false }), [])
  assert.deepEqual(checksEnvFindings(domain, { env: { PATH: '/usr/bin' } }), [])

  const home = await mkdtemp(join(tmpdir(), 'legion-mcp-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'projeto')
  await mkdir(join(home, '.codex'), { recursive: true })
  await mkdir(root)
  await writeFile(join(home, '.claude.json'), JSON.stringify({ mcpServers: { linear: { env: { LINEAR_API_KEY: 'segredo' } } }, projects: { [root]: { mcpServers: { figma: {} } } } }))
  await writeFile(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { postgres: { command: 'pg' }, Sentry: {} } }))
  await writeFile(join(home, '.codex', 'config.toml'), 'model = "x"\n[mcp_servers.playwright]\ncommand = "npx"\n[mcp_servers."docs-search"]\n')
  const options = { env: { HOME: home, CODEX_HOME: join(home, '.codex') } }
  assert.deepEqual([...await inheritedMcp([root], options)], [
    ['~/.claude.json', ['linear']], ['~/.claude.json · ' + root, ['figma']], [join(root, '.mcp.json'), ['Sentry', 'postgres']],
    ['~/.codex/config.toml', ['docs-search', 'playwright']],
  ])
  // O que a equipe já escolheu para um perfil não é herança.
  domain.profiles[1].mcp = ['Sentry']
  const [inherited] = await inheritedMcpFindings(domain, [root], options)
  assert.equal(inherited.id, 'mcp.inherited')
  assert.ok(inherited.evidence.includes(join(root, '.mcp.json') + ': postgres'))
  assert.doesNotMatch(JSON.stringify(inherited), /segredo|npx/)
  // Sem configuração local do agente, sobra só o que o próprio projeto declara.
  const bare = { env: { HOME: join(home, 'vazio'), CODEX_HOME: join(home, 'vazio') } }
  assert.deepEqual((await inheritedMcpFindings(domain, [root], bare))[0].evidence, [join(root, '.mcp.json') + ': postgres'])
  assert.deepEqual(await inheritedMcpFindings(domain, [join(home, 'outro')], bare), [])
})
