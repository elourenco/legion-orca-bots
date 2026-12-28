import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { containsCredential, defaultProfiles, isProfileId, newProfile, profileForExport,
  validateDraftProfiles, validateProfiles, validateSkillMarkdown } from '../plugin/profiles.mjs'

const fromRepo = path => readFile(new URL('../' + path, import.meta.url), 'utf8')
const config = JSON.parse(await fromRepo('config.json'))
const roles = await Promise.all(config.bots.map(async role => ({
  ...role,
  soul: await fromRepo('bots/' + role.chave + '/SOUL.md'),
})))

test('o catálogo inicial mantém o orquestrador, os sete especialistas e suas instruções', () => {
  const profiles = defaultProfiles(roles)
  assert.equal(profiles.length, 8)
  assert.deepEqual(validateProfiles(profiles), [])
  for (const [index, profile] of profiles.entries()) {
    assert.equal(profile.id, roles[index].chave)
    assert.equal(profile.soul, roles[index].soul)
    assert.equal(profile.herdar_mcp, false)
    assert.equal(profile.github_leitura, false)
    assert.deepEqual(profile.mcp, [])
    assert.equal(profile.github_toolsets, '')
  }
  assert.deepEqual(profiles.filter(profile => profile.permissions.write).map(({ id, permissions }) =>
    [id, permissions.paths]), [['developer', ['.']], ['technical-writer', ['docs']]])
  assert.notEqual(profiles[0].skills, roles[0].skills)
})

test('perfis a partir de modelo ou cópia preservam as instruções sem herdar concessões', () => {
  const profiles = defaultProfiles(roles)
  const source = profiles.find(profile => profile.id === 'developer')
  const copy = newProfile('desenvolvimento-ios', { ...source, tools: ['write'], memory: true,
    communication: ['orchestrator'], alternativas: [{ agente: 'codex', modelo: 'gpt-6.2-sol', esforco: 'high' }] })
  assert.equal(copy.soul, source.soul)
  assert.equal(copy.modelo, source.modelo)
  assert.equal(copy.alternativas.length, 1)
  assert.deepEqual([copy.skills, copy.mcp, copy.tools, copy.communication], [[], [], [], []])
  assert.equal(copy.memory, false)
  assert.equal(copy.enabled, false)
  assert.equal(copy.github_leitura, false)
  assert.deepEqual(copy.permissions, { write: false, network: false, paths: [], commands: [] })
  assert.deepEqual(validateDraftProfiles([copy, newProfile('rascunho')], profiles), [])
})

test('rejeita IDs inseguros, comunicação inválida e orquestrador ausente ou inativo', () => {
  const profiles = defaultProfiles(roles)
  for (const id of ['__proto__', 'constructor', '../bot', 'aa/aa', 'perfil<script>', 'a'.repeat(49)]) {
    assert.equal(isProfileId(id), false)
  }
  assert.match(validateProfiles(profiles.slice(1)).join(' '), /orquestrador ativo/)
  assert.match(validateProfiles([{ ...profiles[0], enabled: false }]).join(' '), /ativação inválida/)
  assert.match(validateProfiles([profiles[0], profiles[0]]).join(' '), /duplicado/)
  assert.match(validateProfiles([{ ...profiles[0], communication: ['inexistente'] }]).join(' '), /comunicação/)
  assert.deepEqual(validateProfiles(profiles.map(profile => profile.id === 'developer' ?
    { ...profile, communication: ['orchestrator'] } : profile)), [])
})

test('rascunhos de uma revisão podem coexistir com a versão em uso e além do catálogo inicial', () => {
  const profiles = defaultProfiles(roles)
  const drafts = [{ ...profiles[0], nome: '' }, ...Array.from({ length: 40 }, (_, index) => newProfile('perfil-' + index))]
  assert.deepEqual(validateDraftProfiles(drafts, profiles), [])
  assert.deepEqual(validateProfiles([...profiles, ...drafts.slice(1)]), [])
  assert.match(validateProfiles([{ ...profiles[0], nome: '' }]).join(' '), /nome inválido/)
})

test('valida caminhos, comandos, tipo das listas, herança e leitura do GitHub', () => {
  const lead = defaultProfiles(roles)[0]
  for (const paths of [['../secrets'], ['/tmp'], ['~/repo'], ['docs/../../private'], ['docs\\..\\x'], ['docs/**']]) {
    assert.match(validateProfiles([{ ...lead, permissions: { ...lead.permissions, write: true, paths } }]).join(' '),
      /permissões inválidas/)
  }
  const payload = { ...lead, permissions: { ...lead.permissions, write: true, paths: ['docs/README.md'],
    commands: ['npm run check'] } }
  assert.deepEqual(validateProfiles([payload]), [])
  assert.match(validateProfiles([{ ...payload, permissions: { ...payload.permissions, commands: ['cat docs | wc'] } }])
    .join(' '), /permissões inválidas/)
  assert.match(validateProfiles([{ ...lead, mcp: { includes: true } }]).join(' '), /mcp inválidos/)
  assert.match(validateProfiles([{ ...lead, mcp: ['GitHub'], github_leitura: false }]).join(' '), /somente leitura/)
  assert.match(validateProfiles([{ ...lead, herdar_mcp: true }]).join(' '), /explícitos/)
})

test('recusa credenciais reconhecíveis em Markdown, nomes, modelos e estrutura de perfil', () => {
  const token = 'ghp_' + 'a'.repeat(36)
  assert.equal(containsCredential(token), true)
  assert.equal(containsCredential('TOKEN=' + 'a'.repeat(20)), true)
  assert.equal(containsCredential('Confira as variáveis de ambiente no provedor.'), false)
  // Tokens de outros provedores, montados aqui para não parecerem segredos reais ao leitor do repositório.
  for (const sample of ['glpat-' + 'a1B2'.repeat(5), 'sk_' + 'live_' + 'a1B2'.repeat(6), 'rk_' + 'test_' + 'a1B2'.repeat(6),
    'npm_' + 'a1B2'.repeat(9), 'hf_' + 'a1B2'.repeat(8), 'xapp-' + '1-A1B2C3D4E5F6', 'xoxe-' + '1-A1B2C3D4E5F6',
    'SG.' + 'a1B2'.repeat(5) + '.' + 'c3D4'.repeat(8), 'lin_api_' + 'a1B2'.repeat(10), 'ya29.' + 'a1B2'.repeat(10),
    'dop_v1_' + 'a1b2'.repeat(16), 'shpat_' + 'a1b2'.repeat(8)]) {
    assert.equal(containsCredential('veja ' + sample + ' no log'), true, sample)
  }
  for (const text of ['glpat-curto', 'a branch sk_live_test falhou', 'npm_config_registry aponta para o espelho', 'hf_hub']) {
    assert.equal(containsCredential(text), false, text)
  }
  assert.match(validateSkillMarkdown('Authorization: Bearer ' + token), /credenciais/)
  assert.match(validateSkillMarkdown('x'.repeat(65537)), /caracteres/)
  assert.equal(validateSkillMarkdown('# Skill\n\nInstruções Markdown.'), '')
  const lead = defaultProfiles(roles)[0]
  assert.match(validateProfiles([{ ...lead, soul: token }]).join(' '), /credenciais/)
  assert.match(validateProfiles([{ ...lead, mcp: [token] }]).join(' '), /credenciais/)
  assert.match(validateProfiles([{ ...lead, alternativas: [{ agente: 'codex', modelo: token, esforco: 'high' }] }])
    .join(' '), /alternativas inválidas/)
  assert.match(validateProfiles([{ ...lead, secrets: { token } }]).join(' '), /campos desconhecidos/)
})

test('exportação sanitizada omite identidade local do workspace, instruções e concessões', () => {
  const lead = defaultProfiles(roles)[0]
  const token = 'github_pat_' + 'a'.repeat(36)
  const { profile } = profileForExport({ ...lead, soul: '# workspace-local', nome: token, token, memory: true,
    communication: ['outro-perfil'], enabled: true, permissions: { write: true, paths: ['diretorio-privado'] } })
  assert.equal(profile.id, lead.id)
  assert.equal(profile.agente, lead.agente)
  assert.equal(profile.modelo, lead.modelo)
  assert.equal(profile.nome, '')
  assert.equal(profile.enabled, false)
  assert.equal(profile.memory, false)
  const serialized = JSON.stringify(profile)
  for (const prohibited of [token, 'workspace-local', 'diretorio-privado', 'outro-perfil', 'GitHub']) {
    assert.equal(serialized.includes(prohibited), false)
  }
})
