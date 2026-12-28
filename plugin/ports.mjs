// Portas em escuta na máquina, como o Orca as liga aos workspaces. Lidas quando alguém vai escrever ou testar e no
// diagnóstico: quem sabe que a porta está com outra entrega escolhe outra, em vez de derrubar o processo alheio.
const inside = (path, root) => path === root || path.startsWith(root.replace(/\/+$/, '') + '/')

export async function readPorts(call, signal) {
  const result = await call(['ports', '--all'], signal)
  // Com motivo de indisponibilidade o host não foi lido: isso não quer dizer que nada escuta.
  if (result.unavailableReason) return { unavailable: String(result.unavailableReason).slice(0, 200), ports: [] }
  return { ports: (Array.isArray(result.ports) ? result.ports : []).filter(row => Number.isInteger(row?.port)).map(row => ({
    port: row.port, kind: row.kind, process: typeof row.processName === 'string' ? row.processName.slice(0, 60) : '',
    path: typeof row.owner?.path === 'string' ? row.owner.path : '', name: typeof row.owner?.displayName === 'string' ? row.owner.displayName.slice(0, 80) : '',
  })) }
}

// O que está preso a outro workspace: o agente não ocupa nem encerra. Processos soltos da máquina ficam de fora.
export const busyElsewhere = (ports, own) => ports.filter(row => row.kind === 'workspace' && row.path && !own.some(root => inside(row.path, root)))
  .sort((a, b) => a.port - b.port).slice(0, 24).map(({ port, name }) => ({ port, workspace: name }))

// Cada porta com a entrega em andamento que a segura. `deliveries` traz { title, workspaces: { projeto: caminho } }.
export const heldByDeliveries = (ports, deliveries) => ports.flatMap(row => {
  if (row.kind !== 'workspace' || !row.path) return []
  for (const delivery of deliveries) {
    for (const [repo, root] of Object.entries(delivery.workspaces)) if (root && inside(row.path, root)) return [{ port: row.port, title: delivery.title, repo, process: row.process }]
  }
  return []
}).sort((a, b) => a.port - b.port)
