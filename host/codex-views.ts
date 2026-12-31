import type { CodexWriter } from './types'

// Only the two panes of the local desktop can keep an idle native writer.
// This registry never represents a running turn and never cancels one.
export function codexViews(
  attach: (id: string, signal: AbortSignal, retain: (writer: CodexWriter) => boolean) => Promise<void>,
  busy: (id: string) => boolean,
  changed: () => void
) {
  let visible = new Set<string>()
  let expiry: NodeJS.Timeout | undefined
  const idle = new Map<string, CodexWriter>()
  const opening = new Map<string, { ctl: AbortController; done: Promise<void> }>()
  const releasing = new Map<string, Promise<void>>()
  const occupied = new Set<string>()
  const retryAfter = new Map<string, { after: number; delay: number }>()

  function retain(id: string, writer: CodexWriter) {
    if (!visible.has(id) || idle.has(id) || releasing.has(id)) return false
    occupied.delete(id)
    retryAfter.delete(id)
    idle.set(id, writer)
    changed()
    void writer.closed.then(() => {
      if (idle.get(id) !== writer) return
      idle.delete(id)
      changed()
    })
    return true
  }
  // Wait for our own server to exit before resuming with the next turn's
  // model and permission settings. A previous close may still be in flight.
  function release(id: string) {
    retryAfter.delete(id)
    const prior = releasing.get(id)
    if (prior) return prior
    const writer = idle.get(id)
    const pending = opening.get(id)
    if (occupied.delete(id) || writer) changed()
    if (!pending && !writer) return
    idle.delete(id)
    pending?.ctl.abort()
    writer?.release()
    const done = Promise.all([pending?.done, writer?.closed]).then(() => {
      releasing.delete(id)
      // The user may already have returned while the old process was closing.
      connect(id)
    })
    releasing.set(id, done)
    return done
  }
  function connect(id: string) {
    if (!visible.has(id) || busy(id) || opening.has(id) || releasing.has(id) || idle.has(id)) return
    const retry = retryAfter.get(id)
    if (retry && retry.after > Date.now()) return
    const ctl = new AbortController()
    const done = attach(id, ctl.signal, (writer) => !ctl.signal.aborted && !busy(id) && retain(id, writer))
      .catch((error) => {
        if (ctl.signal.aborted) return
        // Keep the desktop light when another client stays on the thread. An
        // explicit send always bypasses this backoff and tries immediately.
        const delay = Math.min(60000, (retry?.delay || 3000) * 2)
        retryAfter.set(id, { after: Date.now() + delay, delay })
        if (error?.code === 'CODEX_WRITER_BUSY') {
          if (!occupied.has(id)) {
            occupied.add(id)
            changed()
          }
        } else if (occupied.delete(id)) changed()
      })
      .finally(() => opening.delete(id))
    opening.set(id, { ctl, done })
  }
  function select(ids: string[]) {
    clearTimeout(expiry)
    const previous = visible
    visible = new Set(ids)
    for (const id of previous) if (!visible.has(id)) release(id)
    if (!visible.size) return
    // A crashed or reloaded renderer must not leave a permanent writer behind.
    expiry = setTimeout(() => select([]), 30000)
    expiry.unref()
    for (const id of visible) connect(id)
  }
  function status() {
    const result: Record<string, 'held' | 'occupied'> = {}
    for (const id of visible) {
      if (idle.has(id)) result[id] = 'held'
      else if (occupied.has(id)) result[id] = 'occupied'
    }
    return result
  }
  return { select, release, retain, status }
}
