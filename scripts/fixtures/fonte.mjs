// Fontes sintéticas em repositórios Git descartáveis. Nada aqui copia conteúdo de terceiros.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const mit = 'MIT License\n\nCopyright (c) 2026 Exemplo\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n'
export const skill = (id, extra = '', body = `# ${id}\n\nProcedimento de exemplo.`) => `---\nname: ${id}\ndescription: Exemplo de ${id}\n${extra}---\n\n${body}\n`
export const base = {
  VERSION: '2.9.0\n', LICENSE: mit,
  'skills/contract-first/SKILL.md': skill('contract-first', 'tools: Bash, Write\nmodel: caro\n', '# Contrato\n\nDefina o contrato compartilhado antes de implementar.'),
  'skills/golang-testing/SKILL.md': skill('golang-testing'),
  'skills/com-anexo/SKILL.md': skill('com-anexo', '', 'Veja [guia](guia.md).'), 'skills/com-anexo/guia.md': 'Guia\n',
  'agents/go-reviewer.md': skill('go-reviewer', 'model: caro\ntools: Bash\n'),
  'commands/revisar.md': skill('revisar'), 'rules/comum/estilo.md': 'Prefira nomes claros.\n',
}

export async function repository(t, files = base) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'legion-origem-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  async function commit(change) {
    for (const [path, content] of Object.entries(change)) {
      const file = join(root, path)
      if (content === null) { await rm(file, { recursive: true, force: true }); continue }
      await mkdir(dirname(file), { recursive: true })
      if (typeof content === 'object') await symlink(content.link, file)
      else await writeFile(file, content)
    }
    git('add', '-A')
    git('commit', '-qm', 'Fixture')
    return git('rev-parse', 'HEAD')
  }
  return { root, git, commit, revision: await commit(files) }
}

// Outra organização de pastas, outro cabeçalho e um ID igual ao do ECC.
export const notes = Object.freeze({
  id: 'notas', name: 'Notas', version: 3, format: 'notas-1', capabilities: { local: true, remote: false }, references: [], licenseFile: 'termos.txt',
  async identify(tree) { return { supported: tree.entries.some(row => row.path === 'indice.txt'), version: '1' } },
  inventory(tree, { after = '', limit }) {
    const items = tree.entries.filter(row => /^textos\/[\w-]+\.txt$/.test(row.path)).map(entry => ({ key: 'skill/' + entry.path.slice(7, -4), kind: 'skill', id: entry.path.slice(7, -4), entry, folder: null }))
      .filter(row => row.key > after).sort((a, b) => a.key < b.key ? -1 : 1).slice(0, limit)
    return { items, next: items.length === limit ? items.at(-1).key : null }
  },
  normalize: ({ meta }) => ({ description: meta.resumo ?? '', license: null, dropped: [] }),
})
export const notesFiles = { 'indice.txt': '1', 'termos.txt': mit, 'textos/contract-first.txt': '---\nresumo: Outra origem\n---\nTexto de outra fonte.\n', 'textos/zeta.txt': 'Sem cabeçalho.\n' }
