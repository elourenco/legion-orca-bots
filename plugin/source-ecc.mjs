// Adaptador do ECC (github.com/affaan-m/ECC). Só traduz a organização do repositório para o formato
// comum. Não instala, não executa, não aprova e não conhece equipes. Limites e política ficam em sources.mjs.
const kinds = [
  ['skill', /^skills\/([^/]+)\/SKILL\.md$/],
  ['agent', /^agents\/([^/]+)\.md$/],
  ['command', /^commands\/([^/]+)\.md$/],
  ['rule', /^rules\/([^/]+\/[^/]+)\.md$/],
]

export const ecc = Object.freeze({
  id: 'ecc',
  name: 'ECC',
  version: 1,
  format: 'ecc-2',
  capabilities: Object.freeze({ local: true, remote: true }),
  remote: Object.freeze({ url: 'https://github.com/affaan-m/ECC', ref: 'main' }),
  // Revisões conferidas neste repositório. Um snapshot local de outro commit fica com a procedência pendente.
  references: Object.freeze(['88e768f5966094ce7ee163d205ce61c0a566ae31']),
  licenseFile: 'LICENSE',

  async identify(tree) {
    const entry = tree.entries.find(row => row.path === 'VERSION' && row.type === 'blob')
    const text = entry && (await tree.read([entry.blob])).get(entry.blob)?.toString('utf8').trim()
    const supported = /^2\.\d+\.\d+$/.test(text ?? '') && tree.entries.some(row => kinds[0][1].test(row.path))
    return { supported, version: /^[\w.+-]{1,40}$/.test(text ?? '') ? text : null }
  },

  // Página ordenada por tipo e identificador. `after` é a última chave da página anterior.
  inventory(tree, { after = '', limit = 200 } = {}) {
    const rows = []
    for (const entry of tree.entries) {
      for (const [kind, pattern] of kinds) {
        const id = pattern.exec(entry.path)?.[1]
        if (id) rows.push({ key: kind + '/' + id, kind, id, entry, folder: kind === 'skill' ? `skills/${id}/` : null })
      }
    }
    rows.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    const items = rows.filter(row => row.key > after).slice(0, limit)
    return { items, next: items.length === limit ? items.at(-1).key : null }
  },

  // Modelo, permissões, ferramentas e delegação da origem são descartados e informados à equipe.
  normalize({ meta }) {
    return { description: meta.description ?? '', license: meta.license ?? null,
      dropped: Object.keys(meta).filter(name => !['name', 'description', 'license', 'metadata', 'origin', 'author', 'homepage'].includes(name)) }
  },
})
