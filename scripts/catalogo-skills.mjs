// Gera plugin/legion-index.mjs com os metadados das skills do pacote.
// Uso: node scripts/catalogo-skills.mjs            grava
//      node scripts/catalogo-skills.mjs --conferir  falha se estiver desatualizado
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, relative } from 'node:path'
import { digest } from '../plugin/store.mjs'
import { roleExtras, surfaces } from '../plugin/skill-suggestions.mjs'
import { roleOperations } from '../plugin/applicability.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const target = join(root, 'plugin/legion-index.mjs')
// Ferramentas citadas pelo procedimento. Opcional: sem ela, o método geral da skill continua valendo.
const tools = { 'figma-design-context': [{ kind: 'mcp', name: 'Figma', required: false }] }

export async function skillIndex() {
  const { bots } = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
  const names = (await readdir(join(root, 'skills'), { withFileTypes: true })).filter(row => row.isDirectory()).map(row => row.name).sort()
  const skills = {}
  for (const name of names) {
    const folder = join(root, 'skills', name)
    const files = (await readdir(folder, { withFileTypes: true, recursive: true })).filter(row => row.isFile())
      .map(row => relative(folder, join(row.parentPath ?? row.path, row.name))).filter(path => path !== 'SKILL.md' && !/(?:^|\/)(?:__pycache__|\.)/.test(path)).sort()
    const text = await readFile(join(folder, 'SKILL.md'), 'utf8')
    const roles = Object.keys(roleOperations).filter(role => bots.find(bot => bot.chave === role)?.skills.includes(name) || roleExtras[role]?.includes(name))
    skills[name] = {
      hash: digest(text), bytes: Buffer.byteLength(text),
      applies: { roles, ...(Object.hasOwn(surfaces, name) ? { anyOf: surfaces[name] } : {}), ...(tools[name] ? { tools: tools[name] } : {}) },
      resources: await Promise.all(files.map(async path => {
        const bytes = await readFile(join(folder, path))
        return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
      })),
    }
  }
  return '// Gerado por scripts/catalogo-skills.mjs. Não edite.\nexport default ' + JSON.stringify({ format: 1, skills }, null, 1) + '\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = await skillIndex()
  if (process.argv[2] === '--conferir') {
    if (await readFile(target, 'utf8').catch(() => '') !== text) {
      console.error('Execute node scripts/catalogo-skills.mjs para atualizar plugin/legion-index.mjs.')
      process.exitCode = 1
    }
  } else await writeFile(target, text)
}
