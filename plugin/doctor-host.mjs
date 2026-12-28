// Parte do diagnóstico que olha para este computador: as ferramentas de que a publicação depende.
// Fica separada de doctor.mjs, que só raciocina sobre dados e roda igual no teste e no painel.
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { mark } from './i18n.mjs'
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
