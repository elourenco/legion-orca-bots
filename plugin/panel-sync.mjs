// Push messages speed up the usual read. A periodic read recovers when the
// bridge drops a message or the webview was hidden while writes were committed.
export function panelSync({ enabled, interval, read, failed }) {
  let timer
  let active
  let queued = false
  let retry = 0
  let urgent = false
  let paused = true
  const available = () => !paused && enabled()
  const delay = () => Math.min(120000, interval() * 2 ** retry)

  function schedule(ms, soon = false) {
    clearTimeout(timer)
    urgent = soon
    if (available()) timer = setTimeout(run, ms)
  }

  async function run() {
    urgent = false
    if (!available() || active) return
    const controller = new AbortController()
    active = controller
    try {
      await read(controller.signal)
      if (!controller.signal.aborted) retry = 0
    } catch (error) {
      if (!controller.signal.aborted) {
        retry = Math.min(retry + 1, 8)
        failed(error)
      }
    } finally {
      active = null
      const next = queued && retry === 0 ? 40 : delay()
      queued = false
      schedule(next)
    }
  }

  return {
    update() {
      if (!available()) return
      if (active) queued = true
      else if (retry === 0 && !urgent) schedule(40, true)
    },
    resume() {
      paused = false
      if (active) queued = true
      else schedule(retry ? delay() : 40, retry === 0)
    },
    pause() {
      paused = true
      clearTimeout(timer)
      queued = false
      urgent = false
      active?.abort()
    },
  }
}
