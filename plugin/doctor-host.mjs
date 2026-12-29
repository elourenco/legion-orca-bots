// Parte do diagnóstico que olha para este computador: as ferramentas de que a publicação depende.
// Fica separada de doctor.mjs, que só raciocina sobre dados e roda igual no teste e no painel.
import { heldByDeliveries } from './ports.mjs'
import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { collector, withSettings } from './doctor.mjs'
import { scrubEnv } from './guard.mjs'
import { mark } from './i18n.mjs'
import { setting } from './team-options.mjs'
import { claudeHome, codexHome } from './transcripts.mjs'

const exec = promisify(execFile)
const present = (command, run = exec) => run(command, ['--version'], { timeout: 5000, windowsHide: true }).then(() => true, () => false)

export async function environmentFindings({ run = exec } = {}) {
  const [git, gh] = await Promise.all([present('git', run), present('gh', run)])
  const found = []
  if (!git) {
    found.push({ id: 'env.git', severity: 'error', area: 'environment', title: [mark('O Git não foi encontrado neste computador')], evidence: [],
      impact: [mark('Nenhuma entrega consegue criar branch, medir alterações ou publicar.')], fixes: [] })
  }
  if (!gh) {
    found.push({ id: 'env.gh', severity: 'warning', area: 'environment', title: [mark('O GitHub CLI não foi encontrado neste computador')], evidence: [],
      impact: [mark('A entrega chega até o push. O PR precisa ser aberto à mão e o link informado ao Legion.')], fixes: [] })
  }
  return found
}

// O consumo é medido nos registros que o Claude Code e o Codex gravam aqui. Sem a pasta, não há o que ler.
export async function usageFindings(domain, { env = process.env } = {}) {
  const agents = domain.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator').map(profile => profile.agente ?? '')
  const folders = { claude: join(claudeHome(env), 'projects'), codex: join(codexHome(env), 'sessions') }
  const found = []
  for (const [family, folder] of Object.entries(folders)) {
    if (!agents.some(agent => agent.toLowerCase().startsWith(family))) continue
    if (await stat(folder).then(info => info.isDirectory(), () => false)) continue
    found.push({ id: 'tokens.logs:' + family, severity: 'warning', area: 'tokens',
      title: [mark('Os registros de sessão de {agente} não foram encontrados'), { agente: family === 'claude' ? 'Claude Code' : 'Codex' }],
      evidence: [folder],
      impact: [mark('O consumo desses perfis não é medido. Os limites contam só o tamanho do briefing.')], fixes: [] })
  }
  return found
}

// Os testes do projeto rodam código recém-escrito por um agente com o ambiente do Orca. Só os nomes saem daqui.
export function checksEnvFindings(domain, { env = process.env, configured = true } = {}) {
  const { found, add } = collector(domain)
  if (!configured || setting(domain, 'checksEnv') === 'scrubbed') return found
  const { removed } = scrubEnv(env, setting(domain, 'checksEnvKeep'))
  if (!removed.length) return found
  add('security.checksEnv', 'warning', 'security', [mark('Os testes do projeto recebem variáveis com nome de segredo: {n}'), { n: removed.length }], {
    evidence: [removed.slice(0, 12).join(', ') + (removed.length > 12 ? ' …' : '')],
    impact: [mark('O código que o agente acabou de escrever roda com essas variáveis ao alcance e pode lê-las ou enviá-las.')],
    acceptable: true,
    fixes: [{
      id: 'scrub', label: [mark('Rodar os testes sem variáveis com nome de segredo')],
      changes: [{ what: [mark('Ambiente dos testes do projeto')], from: [mark('o mesmo do Orca')], to: [mark('sem variáveis com nome de segredo')] }],
      patch: withSettings(domain, { checksEnv: 'scrubbed' }),
    }],
  })
  return found
}

const json = async (file, limit = 32 * 1024 * 1024) => {
  const info = await stat(file).catch(() => null)
  if (!info?.isFile() || info.size > limit) return null
  return readFile(file, 'utf8').then(JSON.parse).catch(() => null)
}
const keysOf = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []

// MCPs que as sessões podem carregar sem a equipe ter escolhido: os da configuração local de cada agente e os
// do próprio projeto. Só os nomes são lidos.
export async function inheritedMcp(roots, { env = process.env, home = env.HOME } = {}) {
  const found = new Map()
  const add = (source, names) => { if (names.length) found.set(source, [...new Set([...(found.get(source) ?? []), ...names])].sort()) }
  const user = home ? await json(join(home, '.claude.json')) : null
  add('~/.claude.json', keysOf(user?.mcpServers))
  for (const root of roots) {
    add('~/.claude.json · ' + root, keysOf(user?.projects?.[root]?.mcpServers))
    add(join(root, '.mcp.json'), keysOf((await json(join(root, '.mcp.json')))?.mcpServers))
  }
  const codex = await readFile(join(codexHome(env), 'config.toml'), 'utf8').catch(() => '')
  add('~/.codex/config.toml', [...codex.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]/gm)].map(row => row[1] ?? row[2]))
  return found
}

export async function inheritedMcpFindings(domain, roots, options) {
  const { found, add } = collector(domain)
  const chosen = new Set(domain.profiles.flatMap(profile => profile.mcp ?? []).map(name => name.toLowerCase()))
  const rows = [...await inheritedMcp(roots, options)].map(([source, names]) => [source, names.filter(name => !chosen.has(name.toLowerCase()))])
    .filter(([, names]) => names.length)
  if (!rows.length) return found
  add('mcp.inherited', 'info', 'integrations', [mark('Há MCPs na configuração local dos agentes que a equipe não escolheu')], {
    evidence: rows.map(([source, names]) => source + ': ' + names.slice(0, 12).join(', ') + (names.length > 12 ? ' …' : '')),
    impact: [mark('Se a sessão os carregar, o Legion não consegue desligá-los. O briefing manda não usar, e isso é só instrução.')],
    acceptable: true,
  })
  return found
}

// Portas presas às worktrees das entregas em andamento da equipe. Duas entregas do mesmo projeto disputam a mesma
// porta fixa: a segunda não sobe o servidor, ou o agente derruba o da primeira.
export function portFindings(domain, { reading, deliveries }) {
  const { found, add } = collector(domain)
  if (!reading || reading.unavailable) return found
  const held = heldByDeliveries(reading.ports, deliveries)
  if (!held.length) return found
  add('ports.held', 'info', 'orca', [mark('Portas em uso por worktrees de entregas desta equipe: {n}'), { n: held.length }], {
    evidence: held.slice(0, 12).map(row => [mark('{porta} · {entrega} · {projeto}'), { porta: row.port, entrega: row.title, projeto: row.repo }]),
    impact: [mark('Outra entrega do mesmo projeto que precise da mesma porta não sobe o servidor. Cada sessão de escrita ou de testes é avisada das portas ocupadas e orientada a usar outra, mas nada a impede de tentar.')],
    acceptable: true,
  })
  return found
}

// O índice do código é opcional: sem projeto ligado na aba Graph não há o que conferir.
export function codeIndexFindings(domain, { snapshot, installed, now = Date.now() }) {
  const { found, add } = collector(domain)
  const on = snapshot.projects.filter(row => row.on)
  if (!on.length) return found
  const impact = [mark('Os agentes continuam trabalhando, só que com a busca comum nos arquivos.')]
  if (!installed) {
    add('graph.missing', 'warning', 'environment', [mark('O Graph tem projetos ligados, mas o CodeGraph não está instalado')], { evidence: on.map(row => row.name).slice(0, 12), impact })
    return found
  }
  const failed = on.filter(row => row.state === 'error')
  if (failed.length) add('graph.failed', 'warning', 'environment', [mark('Projetos que o Graph não conseguiu indexar: {n}'), { n: failed.length }], { evidence: failed.map(row => row.name).slice(0, 12), impact })
  if (snapshot.index && !snapshot.running && now - snapshot.index.at > 3 * snapshot.interval * 60000)
    add('graph.stale', 'info', 'environment', [mark('O índice do código está atrasado')], { evidence: [new Date(snapshot.index.at).toISOString().slice(0, 16).replace('T', ' ')], impact })
  return found
}
