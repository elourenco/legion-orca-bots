// Uma leitura em andamento serve a todos que pediram a mesma identidade e revisão.
// Quem desiste sai sozinho; a leitura só é cancelada quando ninguém mais espera por ela.
export function sharedReads() {
  const active = new Map()
  return {
    size: () => active.size,
    has: key => active.has(key),
    async run(key, signal, read) {
      signal?.throwIfAborted()
      let row = active.get(key)
      if (!row) {
        const controller = new AbortController()
        row = { controller, waiting: 0 }
        row.promise = Promise.resolve().then(() => read(controller.signal)).finally(() => { if (active.get(key) === row) active.delete(key) })
        row.promise.catch(() => {})
        active.set(key, row)
      }
      row.waiting++
      let leave
      try {
        if (!signal) return await row.promise
        const gone = new Promise((_, reject) => { leave = () => reject(signal.reason) })
        signal.addEventListener('abort', leave, { once: true })
        return await Promise.race([row.promise, gone])
      } finally {
        if (leave) signal.removeEventListener('abort', leave)
        if (--row.waiting === 0 && active.get(key) === row) {
          active.delete(key)
          row.controller.abort()
        }
      }
    },
  }
}
