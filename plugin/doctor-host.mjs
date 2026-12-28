// Parte do diagnóstico que olha para este computador: as ferramentas de que a publicação depende.
// Fica separada de doctor.mjs, que só raciocina sobre dados e roda igual no teste e no painel.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mark } from './i18n.mjs'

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
