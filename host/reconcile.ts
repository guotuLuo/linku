import type { Thread, Turn } from '../shared/contracts'

const imported = (p: Turn) => !!(p.inherited || p.imported)
const questionKey = (p: Turn) => p.q.slice(0, 4000)
const sameAnswer = (a: string, b: string) =>
  a.trim() === b.trim() || (a.length === 30000 && b.trim().startsWith(a.trim()))

// Map each existing row at most once, in order. Older imports have no source
// IDs, and the old reader clipped both fields, occasionally between surrogates.
// For identical messages prefer the original timestamp, then occurrence order.
function anchors(previous: Turn[], source: Turn[]) {
  const byKey = new Map<string, number[]>()
  const byId = new Map<string, number>()
  for (let i = 0; i < source.length; i++) {
    const p = source[i]
    if (p.sourceTurn) byId.set(p.sourceTurn, i)
    const k = questionKey(p)
    const list = byKey.get(k)
    if (list) list.push(i)
    else byKey.set(k, [i])
  }
  const matches = new Map<number, number>()
  let start = 0
  for (const [idx, p] of previous.entries()) {
    if (p.status !== 'done' || p.context === false) continue
    const identity = p.sourceTurn || (p.nativeTurn && p.nativeTurn + '/0')
    let found = identity ? byId.get(identity) : undefined
    if (found === undefined || found < start) {
      let distance = Infinity
      found = undefined
      for (const j of byKey.get(questionKey(p)) || []) {
        if (j < start) continue
        const n = source[j]
        if (p.sourceTurn && n.sourceTurn && p.sourceTurn !== n.sourceTurn) continue
        if (p.q !== n.q && !(p.q.length === 4000 && n.q.startsWith(p.q))) continue
        if (p.a && !sameAnswer(p.a, n.a) && !(imported(p) && p.a.length < n.a.length && n.a.startsWith(p.a)))
          continue
        const delta = Math.abs(n.at - p.at)
        if (delta < distance) {
          distance = delta
          found = j
          if (!distance) break
        }
      }
      // linku may add project notes and attachment text around a local
      // question. Never use this weaker match without the completed answer.
      if (found === undefined && !imported(p) && p.q.trim() && p.a.trim()) {
        const pos = source.findIndex((n, i) => i >= start && n.q.includes(p.q.trim()) && sameAnswer(p.a, n.a))
        if (pos >= 0) found = pos
      }
    }
    if (found !== undefined) {
      matches.set(idx, found)
      start = found + 1
    }
  }
  return matches
}

// Produce a new sequence before modifying the workspace. A missing source,
// compacted log, locally failed attempt or a new draft must not erase data.
// Only original imports can absorb a missing prefix. A linku-created session
// or branch may deliberately contain a different prefix.
export function reconcileHistory(thread: Thread, source: Turn[]) {
  const previous = thread.pairs
  const matches = anchors(previous, source)
  if (previous.length && !matches.size) return
  const complete = !!(thread.nativeImport || thread.sourceKey)
  const pairs: Turn[] = []
  const positions: number[] = []
  let cursor = 0,
    added = 0,
    updated = 0
  function insert(end: number) {
    for (; cursor < end; cursor++) {
      const p = source[cursor]
      if (!complete && !p.a.trim()) continue
      pairs.push(complete ? p : { ...p, imported: true })
      added++
    }
  }
  for (const [i, p] of previous.entries()) {
    const j = matches.get(i)
    let value = p
    if (j !== undefined) {
      if (complete || cursor) insert(j)
      cursor = j + 1
      const n = source[j]
      if (
        imported(p) &&
        (n.a || !p.a) &&
        (n.q === p.q || n.q.startsWith(p.q)) &&
        (!p.a || n.a.trim().startsWith(p.a.trim()))
      ) {
        // Preserve local timestamps and annotations, including the references
        // used by branches and by the phone's pagination cursor.
        const next = { ...p, ...n, at: p.at }
        if (JSON.stringify(next) !== JSON.stringify(p)) {
          value = next
          updated++
        }
      }
    }
    positions[i] = pairs.length
    pairs.push(value)
  }
  insert(source.length)
  return { pairs, positions, added, updated }
}
