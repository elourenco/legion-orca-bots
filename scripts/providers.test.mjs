import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupWorker, currentSoul, diagnoseProfile, prepareWorker, readNativeResult } from '../plugin/providers.mjs'
import { captureWorkspaceProof, checkWorkspaceProof, permittedPath, readProjectText } from '../plugin/launch-workspace.mjs'

const basicProfile = {
  id: 'reviewer-local', agente: 'codex', modelo: 'gpt-6.2-sol', esforco: 'medium', mcp: [],
  herdar_mcp: false, github_leitura: false, github_toolsets: '', skills: [], tools: [],
  soul: 'Use o contexto de teste.', permissions: { paths: [], write: false, commands: [], network: false },
}
const hash = text => createHash('sha256').update(text).digest('hex')

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'legion-providers-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'docs', 'guide.md'), 'authorized text')
  await writeFile(join(root, 'outside.txt'), 'outside scope')
  await symlink(join(root, 'outside.txt'), join(root, 'docs', 'link.txt'))
  return root
}

test('rejeita caminhos privados e leva rede e comandos do perfil para o briefing', async t => {
  const workspace = await fixture(t)
  const blocked = { ...basicProfile, permissions: { paths: ['../docs', '.env'], write: true, commands: [], network: false } }
  const diagnosis = await diagnoseProfile(blocked, { workspace, env: { PATH: '' } })
  assert.equal(diagnosis.ready, false)
  assert.match(diagnosis.issues.join(' '), /privados/)
  await assert.rejects(prepareWorker({ profile: blocked, workspace, env: { PATH: '' }, task: 'synthetic', runId: 'run_test' }),
    error => error.diagnosis?.ready === false)
  const open = { ...basicProfile, permissions: { paths: ['docs'], write: true, commands: ['npm test'], network: true } }
  const plan = await prepareWorker({ profile: open, workspace, task: 'synthetic', runId: 'run_test' })
  t.after(plan.cleanup)
  const spec = await readFile(plan.specFile, 'utf8')
  assert.match(spec, /alterar arquivos somente em: docs/)
  assert.match(spec, /Comandos que você pode rodar: npm test/)
  assert.match(spec, /pode acessar a rede/)
})

test('o briefing autoriza só os MCPs marcados, em leitura, e proíbe os demais', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, mcp: ['Fixture Local'], github_leitura: true }
  const diagnosis = await diagnoseProfile(profile, { workspace })
  assert.equal(diagnosis.ready, true)
  assert.match(diagnosis.warnings.join(' '), /só os MCPs marcados, em leitura/)
  const launch = await prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_test' })
  t.after(launch.cleanup)
  const spec = await readFile(launch.specFile, 'utf8')
  assert.match(spec, /MCPs autorizados, somente para leitura[^\n]*: Fixture Local\. Não use nenhum outro MCP externo ou herdado/)
  assert.match(spec, /Não acesse a internet, exceto pelos MCPs autorizados abaixo\./)
  const without = await prepareWorker({ profile: { ...profile, mcp: [] }, workspace, task: 'synthetic', runId: 'run_without' })
  t.after(without.cleanup)
  const closed = await readFile(without.specFile, 'utf8')
  assert.match(closed, /Não use MCPs externos ou herdados/)
  assert.match(closed, /Não acesse a internet\./)
  assert.doesNotMatch(closed, /MCPs autorizados/)
  assert.deepEqual(profile.mcp, ['Fixture Local'])
  const inherited = { ...profile, herdar_mcp: true }
  await assert.rejects(prepareWorker({ profile: inherited, workspace, task: 'synthetic', runId: 'run_test' }),
    error => error.diagnosis?.issues.some(issue => /Desative a herança/.test(issue)))
})

test('filtro de leitura retém links, escopo externo e material com formato de credencial', async t => {
  const workspace = await fixture(t)
  const read = (path, paths = ['docs']) => (async () => readProjectText(workspace, paths, path))()
  assert.deepEqual(await read('docs/guide.md'), {
    path: 'docs/guide.md', beforeHash: hash('authorized text'), content: 'authorized text',
  })
  await assert.rejects(read('outside.txt'), /autorização/)
  await assert.rejects(read('docs/link.txt'))
  await assert.rejects(read('docs/../outside.txt'), /autorização/)
  assert.equal(permittedPath('docs/.env.local'), false)
  assert.equal(permittedPath('docs/secrets.json'), false)
  await writeFile(join(workspace, 'docs', 'accidental.txt'), 'password="' + 'a'.repeat(16) + '"')
  await assert.rejects(read('docs/accidental.txt'), /credenciais/)
})

test('um diretório recriado no mesmo caminho não vale como o checkout conferido', async t => {
  const workspace = await fixture(t), original = workspace + '-original'
  t.after(() => rm(original, { recursive: true, force: true }))
  const proof = await captureWorkspaceProof(workspace)
  await checkWorkspaceProof(workspace, proof)
  await rename(workspace, original)
  await mkdir(join(workspace, 'docs'), { recursive: true })
  await assert.rejects(checkWorkspaceProof(workspace, proof), /changed/)
})

test('o worker nativo usa a conta do Orca e recebe o briefing completo, sem chave de API', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, skills: ['local-skill'], permissions: { ...basicProfile.permissions, paths: ['docs/guide.md'] } }
  const diagnosis = await diagnoseProfile(profile, { workspace, env: { PATH: '' }, skillOverrides: { 'local-skill': '# Skill da prova' } })
  assert.equal(diagnosis.ready, true)
  assert.equal(diagnosis.evidence.authentication, 'orca_account')
  const plan = await prepareWorker({ profile, workspace, task: 'Revise o guia.', runId: 'run_test', env: { PATH: '' },
    skillOverrides: { 'local-skill': '# Skill da prova', 'not-selected': 'NAO_INCLUIR' } })
  t.after(plan.cleanup)
  assert.equal(plan.transport, 'orca')
  assert.deepEqual([plan.agent, plan.model, plan.effort], ['codex', 'gpt-6.2-sol', 'medium'])
  const spec = await readFile(plan.specFile, 'utf8')
  assert.match(spec, /Revise o guia\./)
  assert.match(spec, /Skill da prova/)
  assert.match(spec, /authorized text/)
  assert.match(spec, /Somente leitura/)
  assert.match(spec, /worker_done/)
  assert.doesNotMatch(spec, /outside scope|NAO_INCLUIR|API_KEY/)
  await assert.rejects(cleanupWorker(workspace), /inválido/)
})

test('o resultado nativo vem do worker_done do despacho e os documentos do contexto', async t => {
  const workspace = await fixture(t)
  const plan = await prepareWorker({ profile: basicProfile, workspace, task: 'Planeje.', runId: 'run_test', planningDocument: true })
  t.after(plan.cleanup)
  assert.match(await readFile(plan.specFile, 'utf8'), /plano\.md/)
  const message = (dispatchId, outcome, body) => ({ type: 'worker_done', body, subject: 'Resultado',
    payload: JSON.stringify({ taskId: 'task_1', dispatchId, outcome }) })
  let messages = [message('ctx_outro', 'succeeded', 'De outro despacho')]
  const call = async args => {
    assert.deepEqual(args.slice(0, 4), ['orchestration', 'inbox', '--terminal', 'run:run_test'])
    return { messages }
  }
  const binding = { call, runId: 'run_test', taskId: 'task_1', dispatchId: 'ctx_1' }
  assert.equal(await readNativeResult(plan.contextDir, binding), null)
  messages = [...messages, message('ctx_1', 'succeeded', 'Plano entregue com evidências')]
  assert.deepEqual(await readNativeResult(plan.contextDir, binding), { taskId: 'task_1', dispatchId: 'ctx_1',
    runId: 'run_test', outcome: 'succeeded', summary: 'Plano entregue com evidências', reportStatus: 'accepted' })
  await writeFile(join(plan.contextDir, 'plano.md'), '# Plano')
  await writeFile(join(plan.contextDir, 'especificacao.md'), '# Escopo')
  assert.deepEqual((await readNativeResult(plan.contextDir, binding)).documents, { plan: '# Plano', spec: '# Escopo' })
  // Conteúdo recusado vira falha registrada, sem travar a observação
  messages = [message('ctx_1', 'succeeded', 'token=' + 'a'.repeat(20))]
  const retained = await readNativeResult(plan.contextDir, binding)
  assert.equal(retained.outcome, 'failed')
  assert.match(retained.summary, /credencial/)
  assert.doesNotMatch(retained.summary, /aaaa/)
  await assert.rejects(readNativeResult(plan.contextDir, { ...binding, runId: 'run_outro' }), /incompatível/)
})

test('skill grande vai só como endereço, e o parecer é lido do arquivo do especialista', async t => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'legion-demanda-')))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  const large = '---\nname: grande\ndescription: Desenhe diagramas.\n---\n\n' + 'conteúdo extenso '.repeat(900)
  const launch = await prepareWorker({ profile: { ...basicProfile, skills: ['grande', 'curta'] }, workspace, verdict: true,
    skillOverrides: { grande: large, curta: '# Curta' }, task: 'Revise.', runId: 'run_demanda' })
  t.after(launch.cleanup)
  const spec = await readFile(launch.specFile, 'utf8')
  assert.match(spec, /## Skill curta/)
  assert.doesNotMatch(spec, /conteúdo extenso/)
  assert.match(spec, /- grande: Desenhe diagramas\. Arquivo: .*skill-grande\.md/)
  assert.equal(await readFile(join(launch.contextDir, 'skill-grande.md'), 'utf8'), large)
  assert.match(spec, /parecer\.json/)
  const read = () => readNativeResult(launch.contextDir, { runId: 'run_demanda', taskId: 'task_v', dispatchId: 'ctx_v', call: async () => ({ messages: [
    { type: 'worker_done', body: 'Feito', payload: { taskId: 'task_v', dispatchId: 'ctx_v', outcome: 'succeeded' } }] }) })
  assert.equal((await read()).verdict, undefined)
  await writeFile(join(launch.contextDir, 'parecer.json'), '{"outcome":"talvez"}')
  assert.equal((await read()).verdict, undefined)
  await writeFile(join(launch.contextDir, 'parecer.json'), '{"outcome":"rejected","reason":" Falta teste. "}')
  assert.deepEqual((await read()).verdict, { outcome: 'rejected', reason: 'Falta teste.' })
})

test('o briefing nativo inclui só skills compartilhadas e do projeto despachado', async t => {
  const workspace = await fixture(t)
  const mobile = { key: 'project-' + 'a'.repeat(64), alias: 'mobile' }
  const api = { key: 'project-' + 'b'.repeat(64), alias: 'api' }
  const profile = { ...basicProfile, skills: ['common'], projectSkills: [
    { targetKey: mobile.key, skills: ['mobile-skill', 'common'] },
    { targetKey: api.key, skills: ['api-skill'] },
  ] }
  const skillOverrides = { common: '# Shared proof', 'mobile-skill': '# Mobile proof', 'api-skill': '# API proof' }
  for (const target of [mobile, api, undefined]) {
    const launch = await prepareWorker({ profile, target, workspace, skillOverrides, task: 'Revise.', runId: 'skills_test' })
    t.after(launch.cleanup)
    const spec = await readFile(launch.specFile, 'utf8')
    assert.match(spec, /Shared proof/)
    assert.equal(spec.includes('Mobile proof'), target === mobile)
    assert.equal(spec.includes('API proof'), target === api)
    assert.equal((spec.match(/## Skill common/g) ?? []).length, 1)
    assert.equal(launch.transport, 'orca')
  }
  assert.deepEqual(profile.skills, ['common'])
})

test('o briefing vincula MCPs Orca por identidade, projeto e ferramentas explícitas', async t => {
  const workspace = await fixture(t)
  const target = { key: 'project-' + 'a'.repeat(64), alias: 'mobile' }
  const binding = { name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id', transport: 'http', access: [
    { targetKey: target.key, repo: target.alias, tools: ['lookup', 'lookup'] },
    { targetKey: 'project-' + 'b'.repeat(64), repo: 'api', tools: ['get_api'] },
  ] }
  const profile = { ...basicProfile, mcp: ['Fixture'], mcpBindings: [binding] }
  const calls = []
  const read = async (args, signal, options) => {
    calls.push(args)
    assert.ok(signal instanceof AbortSignal)
    assert.equal(options.timeout, 5000)
    return { servers: [{ id: binding.id, name: binding.name, transport: binding.transport, agentsOff: ['claude'] }] }
  }
  const launch = await prepareWorker({ profile, target, workspace, read, task: 'Revise.', runId: 'mcp_test' })
  t.after(launch.cleanup)
  const spec = await readFile(launch.specFile, 'utf8')
  assert.match(spec, /Fixture \(ID fixture-id; somente ferramentas: lookup\)/)
  assert.doesNotMatch(spec, /get_api/)
  assert.match(spec, /nem ferramentas não selecionadas/)
  assert.match(spec, /Termine com worker_done no Orca/)
  assert.deepEqual(calls, [['mcp', 'list']])
  assert.deepEqual(launch.diagnosis.evidence.integrations.authorized, ['Fixture'])
  assert.equal(binding.access[0].tools.length, 2, 'a seleção persistida não deve ser mutada')
})

test('MCPs pending, policy, escopo antigo ou de outro projeto não autorizam o worker', async t => {
  const workspace = await fixture(t)
  const target = { key: 'project-' + 'a'.repeat(64), alias: 'mobile' }
  const binding = { name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id', transport: 'http',
    access: [{ targetKey: target.key, repo: target.alias, tools: ['lookup'] }] }
  const variants = [
    { ...binding, source: 'pending' }, { ...binding, source: 'policy', transport: 'stdio' },
    { ...binding, access: [{ repo: target.alias, tools: ['lookup'] }] },
    { ...binding, access: [{ targetKey: target.key, repo: 'api', tools: ['lookup'] }] },
    { ...binding, access: [{ targetKey: 'project-' + 'b'.repeat(64), repo: target.alias, tools: ['lookup'] }] },
    { ...binding, access: undefined }, { ...binding, access: [] },
  ]
  for (const candidate of variants) {
    let reads = 0
    const launch = await prepareWorker({ profile: { ...basicProfile, mcp: ['Fixture'], mcpBindings: [candidate] },
      target, workspace, read: async () => { reads++; return { servers: [] } }, task: 'Revise.', runId: 'mcp_denied' })
    t.after(launch.cleanup)
    const spec = await readFile(launch.specFile, 'utf8')
    assert.match(spec, /Não use MCPs externos ou herdados/)
    assert.match(spec, /Não acesse a internet\./)
    assert.doesNotMatch(spec, /MCPs autorizados|lookup/)
    assert.deepEqual(launch.diagnosis.evidence.integrations.authorized, [])
    assert.equal(reads, 0)
    assert.equal(launch.diagnosis.ready, true, 'preferência indisponível não bloqueia o worker nativo')
  }
})

test('descoberta indisponível, identidade divergente ou agente desativado não autoriza MCP Orca', async t => {
  const workspace = await fixture(t)
  const target = { key: 'project-' + 'a'.repeat(64), alias: 'mobile' }
  const binding = { name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id', transport: 'http',
    access: [{ targetKey: target.key, repo: target.alias, tools: ['lookup'] }] }
  const server = { id: binding.id, name: binding.name, transport: binding.transport }
  const reports = [
    {}, { servers: [{ ...server, id: 'other' }] }, { servers: [{ ...server, name: 'Other' }] },
    { servers: [{ ...server, transport: 'stdio' }] }, { servers: [{ ...server, agentsOff: ['codex'] }] },
    { servers: [{ ...server, pluginKey: 'org.asaas' }] }, { servers: [{ ...server, agentsOff: 'invalid' }] }, { servers: [server, server] },
  ]
  for (const result of [...reports, null]) {
    const diagnosis = await diagnoseProfile({ ...basicProfile, mcp: ['Fixture'], mcpBindings: [binding] },
      { target, workspace, read: async () => { if (!result) throw new Error('unavailable'); return result } })
    assert.equal(diagnosis.ready, true)
    assert.deepEqual(diagnosis.evidence.integrations.authorized, [])
    assert.match(diagnosis.evidence.integrations.issues.join(' '), /indisponível/)
  }
  const controller = new AbortController()
  await assert.rejects(diagnoseProfile({ ...basicProfile, mcp: ['Fixture'], mcpBindings: [binding] }, {
    target, workspace, signal: controller.signal,
    read: async () => { controller.abort(); throw new Error('cancelled') },
  }), { name: 'AbortError' })
})

test('binding Orca stdio preserva o contrato nativo por nome somente após verificar sua identidade', async t => {
  const workspace = await fixture(t)
  const binding = { name: 'Fixture', source: 'orca', host: 'local', id: 'fixture-id', transport: 'stdio' }
  const profile = { ...basicProfile, mcp: ['Fixture'], mcpBindings: [binding] }
  for (const available of [true, false]) {
    const launch = await prepareWorker({ profile, workspace, task: 'Revise.', runId: 'stdio_mcp',
      read: async () => ({ servers: [{ id: available ? binding.id : 'other-id', name: binding.name, transport: 'stdio' }] }) })
    t.after(launch.cleanup)
    const spec = await readFile(launch.specFile, 'utf8')
    assert.equal(spec.includes('MCPs autorizados, somente para leitura'), available)
    assert.deepEqual(launch.diagnosis.evidence.integrations.authorized, available ? ['Fixture'] : [])
    assert.doesNotMatch(spec, /somente ferramentas:/)
  }
})

test('os relatórios seguem o idioma do Orca e a SOUL antiga deixa de fixar o português', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, soul: '# Developer\n\nEm pt-BR, responda a Ana Lima no chat. Para perguntas do grupo, confirme.' }
  const read = async language => {
    const plan = await prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_test', language })
    t.after(plan.cleanup)
    return readFile(plan.specFile, 'utf8')
  }
  const spec = await read('Deutsch')
  assert.match(spec, /Escreva o resumo[^\n]* em Deutsch\. Código, comentários[^\n]* seguem o idioma do projeto\./)
  assert.match(spec, /Responda a Ana Lima no chat, no idioma em que a pessoa escreve\. Para perguntas do grupo/)
  assert.doesNotMatch(spec, /pt-BR/)
  assert.match(await read(), /documentos do plano no mesmo idioma da demanda\./)
  // Só a frase do pacote muda. O que a pessoa escreveu fica como está.
  const own = 'Em pt-BR, escreva os commits. Use pt-BR nas docs.'
  assert.equal(currentSoul(own), own)
})

test('MCP vinculado que sumiu do Orca só segura a etapa quando a equipe pede o bloqueio', async t => {
  const workspace = await fixture(t)
  const target = { key: 'k1', alias: 'api' }
  const profile = { ...basicProfile, mcp: ['Sentry'], github_leitura: false,
    mcpBindings: [{ name: 'Sentry', id: 'sentry-1', source: 'orca', host: 'local', transport: 'stdio' }] }
  // O catálogo do Orca responde sem o servidor vinculado.
  const read = async () => ({ servers: [] })
  const lenient = await prepareWorker({ profile, workspace, target, read, task: 'synthetic', runId: 'run_test' })
  t.after(lenient.cleanup)
  assert.deepEqual(lenient.diagnosis.evidence.integrations.issues, ['Sentry · integração Orca indisponível para este agente.'])
  await assert.rejects(prepareWorker({ profile, workspace, target, read, task: 'synthetic', runId: 'run_test', strictIntegrations: true }),
    error => error.diagnosis?.ready === false && /MCP indisponível: Sentry/.test(error.diagnosis.issues.join(' ')))
  // Com a integração presente, o bloqueio não tem o que segurar.
  const present = async () => ({ servers: [{ id: 'sentry-1', name: 'Sentry', transport: 'stdio' }] })
  const strict = await prepareWorker({ profile, workspace, target, read: present, task: 'synthetic', runId: 'run_test', strictIntegrations: true })
  t.after(strict.cleanup)
  assert.deepEqual(strict.diagnosis.evidence.integrations.authorized, ['Sentry'])
})

test('o contexto enxuto entrega skills e arquivos por referência e mede o texto fixo do perfil', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, skills: ['legion-communication'],
    permissions: { paths: ['docs/guide.md'], write: false, commands: [], network: false } }
  const full = await prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_test' })
  t.after(full.cleanup)
  const before = await readFile(full.specFile, 'utf8')
  assert.match(before, /## Skill legion-communication/)
  assert.match(before, /## Arquivo autorizado: docs\/guide\.md[\s\S]*authorized text/)
  const lean = await prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_test', lean: true })
  t.after(lean.cleanup)
  const after = await readFile(lean.specFile, 'utf8')
  assert.doesNotMatch(after, /## Skill legion-communication|authorized text/)
  assert.match(after, /## Skills sob demanda[\s\S]*- legion-communication: .+ Arquivo: .+skill-legion-communication\.md/)
  assert.ok(after.includes('## Arquivos autorizados') && after.includes('- ' + join(workspace, 'docs/guide.md') + ' (1 KB)'))
  // O texto integral continua ao alcance da sessão, fora do briefing.
  assert.match(await readFile(join(lean.contextDir, 'skill-legion-communication.md'), 'utf8'), /^---\nname: legion-communication/)
  assert.ok(Buffer.byteLength(after) < Buffer.byteLength(before) / 2)
  const { weight } = lean.diagnosis.evidence
  assert.ok(weight.full > weight.lean && weight.lean > Buffer.byteLength(profile.soul))
  assert.ok(Math.abs((Buffer.byteLength(before) - Buffer.byteLength(after)) - (weight.full - weight.lean)) < 400)
})

test('a Alma gravada nas equipes antigas deixa de mandar listar os projetos do Orca', () => {
  const old = '# Planner\n\nConfirme projeto (`rtk orca project list --json`), remote, organização (Atlas (Testes)) e revisão por repositório. Reavalie o risco.'
  const now = currentSoul(old)
  assert.doesNotMatch(now, /project list/)
  assert.match(now, /`repositories`[\s\S]+Organização: Atlas \(Testes\)\. Confira a revisão por repositório\. Reavalie o risco\.$/)
  // Um texto que a pessoa mudou fica como está.
  assert.equal(currentSoul('Confirme projeto do meu jeito.'), 'Confirme projeto do meu jeito.')
})

test('legacy Git skill and canonical skill load once, preserve old override and reject divergent customization', async t => {
  const workspace = await fixture(t)
  const profile = { ...basicProfile, skills: ['legion-pull-request', 'legion-git-specialist'] }
  const custom = '## Política Git personalizada\nPreserve a convenção privada de commits deste grupo.\n'
  const launch = await prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_alias',
    skillOverrides: { 'legion-pull-request': custom } })
  t.after(launch.cleanup)
  const spec = await readFile(launch.specFile, 'utf8')
  assert.equal(spec.split('Política Git personalizada').length - 1, 1)
  assert.deepEqual(profile.skills, ['legion-pull-request', 'legion-git-specialist'])
  await assert.rejects(prepareWorker({ profile, workspace, task: 'synthetic', runId: 'run_alias_conflict',
    skillOverrides: { 'legion-pull-request': custom, 'legion-git-specialist': 'Outro procedimento personalizado.' } }),
    error => error.diagnosis?.issues.some(issue => /overrides.*divergem/.test(issue)))
  const plain = await prepareWorker({ profile: { ...profile, skills: ['legion-pull-request'] }, workspace,
    task: 'synthetic', runId: 'run_legacy_plain' })
  t.after(plain.cleanup)
  const plainSpec = await readFile(plain.specFile, 'utf8')
  assert.match(plainSpec, /legion-git-specialist/)
})
