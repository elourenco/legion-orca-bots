import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')
const roles = [
  'orchestrator', 'researcher', 'planner', 'product-designer',
  'developer', 'technical-writer', 'qa-engineer', 'reviewer',
]

// These are prompt-contract checks, not evidence of model compliance or host access.
test('all eight role templates constrain access and preserve independent work', async () => {
  const directories = await readdir(new URL('bots/', root), { withFileTypes: true })
  assert.deepEqual(directories.filter(item => item.isDirectory()).map(item => item.name).sort(), [...roles].sort())
  for (const role of roles) {
    const soul = await read(`bots/${role}/SOUL.md`)
    assert.match(soul, /somente ferramentas expostas na sessão e autorizadas para o projeto/, role)
    assert.match(soul, /Skill, catálogo, alias e acesso Git não concedem acesso/, role)
    assert.match(soul, /fonte equivalente permitida/, role)
    assert.match(soul, /evidência indispensável.*etapa afetada.*trabalho independente/, role)
    assert.match(soul, /Nunca chame ferramenta ausente/, role)
    assert.ok(soul.includes('{{comunicacao}}'), `${role}: preserve the communication placeholder`)
  }
})

test('reference profiles use packaged skills without mandatory documentation aliases', async () => {
  const folders = await readdir(new URL('skills/', root), { withFileTypes: true })
  const skills = []
  for (const folder of folders.filter(folder => folder.isDirectory())) {
    skills.push(await read(`skills/${folder.name}/SKILL.md`))
  }
  const { bots } = JSON.parse(await read('config.json'))
  for (const profile of bots) {
    assert.deepEqual(profile.mcp, [])
    for (const name of profile.skills) assert.ok(folders.some(folder => folder.name === name))
  }
  for (const skill of skills) {
    assert.match(skill, /^---\n/)
    assert.match(skill, /\nname: /)
    assert.doesNotMatch(skill, /Consulte o Context7 \(`legion-context7`\)/)
  }
  const planner = await read('skills/legion-planner/SKILL.md')
  assert.match(planner, /sem exigir alias fixo/)
  assert.match(planner, /lockfile, contratos locais e documentação oficial disponível/)
})

test('research and incident procedures qualify remote evidence and retain local fallbacks', async () => {
  const researcher = await read('skills/legion-researcher/SKILL.md')
  assert.match(researcher, /de busca de código exposta e autorizada/)
  assert.match(researcher, /`git show`, `git grep`.*`rg`/)
  assert.match(researcher, /métricas de produto apenas com ferramentas expostas e autorizadas/)
  assert.match(researcher, /evidências agregadas fornecidas/)
  const debugging = await read('skills/systematic-debugging/SKILL.md')
  assert.match(debugging, /de observabilidade exposta e autorizada/)
  assert.match(debugging, /logs sanitizados, histórico local e evidências fornecidas/)
  assert.match(debugging, /não afirme ter consultado o incidente remoto/)
  const research = await read('skills/research/SKILL.md')
  assert.match(research, /de documentação exposta e autorizada/)
  assert.match(research, /contratos locais e lockfile como alternativa/)
})

test('implementation and QA distinguish procedures, local runners and connected tools', async () => {
  const developer = await read('skills/legion-developer/SKILL.md')
  assert.match(developer, /skill instalada \(procedimento\), CLI local disponível e MCP exposto/)
  assert.match(developer, /GitHub MCP estiver exposto e autorizado/)
  assert.match(developer, /Firebase.*CLI local ou ferramenta MCP efetivamente disponível/)
  const web = await read('skills/webapp-testing/SKILL.md')
  assert.match(web, /Playwright MCP exposta e autorizada/)
  assert.match(web, /Se faltar o MCP, mantenha a validação pelo runner/)
  const detox = await read('skills/detox-skill/SKILL.md')
  assert.match(detox, /XcodeBuildMCP se exposto e autorizado/)
  assert.match(detox, /não instala nem disponibiliza Detox/)
  assert.match(detox, /casos não executados e seu impacto no aceite/)
})

test('design and review preserve evidence limits without requiring remote connectors', async () => {
  const figma = await read('skills/figma-design-context/SKILL.md')
  assert.match(figma, /exports, screenshots ou especificação autorizada/)
  assert.match(figma, /versão ou data de cada artefato/)
  const designer = await read('skills/legion-product-designer/SKILL.md')
  assert.match(designer, /Sem inspeção interativa, use capturas e exports versionados/)
  const reviewer = await read('bots/reviewer/SOUL.md')
  assert.match(reviewer, /Revise o diff local quando suficiente/)
  assert.match(reviewer, /CI, incidentes ou controles verificados exigem evidência específica/)
  const writer = await read('bots/technical-writer/SOUL.md')
  assert.match(writer, /histórico e checks locais de PR e CI remotos/)
})

test('diagnosis separates bot inventory from specialist sessions and preserves customizations', async () => {
  const diagnosis = await read('skills/legion-orchestrator/diagnostico.md')
  assert.match(diagnosis, /especialistas isolados não exigem cadastro individual/)
  assert.match(diagnosis, /cadastro e o inventário não comprovam conexão/)
  assert.match(diagnosis, /sem probe financeiro automático/)
  assert.match(diagnosis, /comparação por perfil entre versão atual e proposta/)
  assert.match(diagnosis, /nunca a execute automaticamente nem substitua personalizações/)
  const handoff = await read('skills/handoff/SKILL.md')
  assert.match(handoff, /A capacidade do remetente não comprova acesso do destinatário/)
  const communication = await read('skills/legion-communication/SKILL.md')
  assert.match(communication, /Cartões exigem ferramenta compatível exposta/)
  const native = await read('skills/legion-orchestrator/subagentes.md')
  assert.match(native, /Se a ferramenta estiver exposta e autorizada, mostre primeiro o cartão/)
})
