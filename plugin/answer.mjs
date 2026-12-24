// Resposta de uma consulta em partes: o resumo responde à pergunta, as seções detalham e a atenção aponta
// o que merece uma entrega. Tudo é opcional: sem as partes, a tela mostra o resumo.
const line = (value, size) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, size) : ''
const some = (value, limit, read) => Array.isArray(value) ? value.slice(0, limit).map(read).filter(Boolean) : []

export function readAnswer(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const sections = some(value.sections, 4, section => {
    const title = line(section?.title, 80)
    const rows = some(section?.rows, 8, row => {
      const label = line(row?.label, 80), text = line(row?.text, 400)
      return label && text ? { label, text } : null
    })
    return title && rows.length ? { title, rows } : null
  })
  const attention = some(value.attention, 3, item => {
    const text = line(item?.text, 400), request = line(item?.request, 160)
    return text ? { text, ...(request ? { request } : {}) } : null
  })
  return sections.length || attention.length ? { sections, attention } : undefined
}

// Todos os textos, como a pessoa os lê.
export const answerParts = ({ sections, attention }) => [
  ...sections.flatMap(section => [section.title, ...section.rows.flatMap(row => [row.label, row.text])]),
  ...attention.flatMap(item => [item.text, item.request ?? '']),
]

// O resultado que responde à consulta: o do orquestrador, ou o último que deixou um resumo.
export function answered(job) {
  const results = job.nodes.filter(node => node.result?.summary)
  return (results.findLast(node => (node.profileId ?? 'orchestrator') === 'orchestrator') ?? results.at(-1))?.result ?? null
}

// Texto simples para colar em qualquer lugar.
export function answerText(job, attentionTitle) {
  const result = answered(job)
  if (!result) return ''
  const { sections = [], attention = [] } = result.answer ?? {}
  return [job.request.title, result.summary,
    ...sections.map(section => [section.title, ...section.rows.map(row => `- ${row.label}: ${row.text}`)].join('\n')),
    ...(attention.length ? [[attentionTitle, ...attention.map(item => '- ' + item.text)].join('\n')] : []),
  ].join('\n\n').replaceAll('`', '')
}
