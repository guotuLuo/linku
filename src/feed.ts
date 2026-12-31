import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { Snapshot, Thread, Feed } from '../shared/contracts'

export function mergeFeed(base: Snapshot, msg: Feed): Snapshot {
  if (msg.base) {
    if (JSON.stringify(msg.base.accounts) === JSON.stringify(base.accounts)) msg.base.accounts = base.accounts
    if (JSON.stringify(msg.base.presets) === JSON.stringify(base.presets)) msg.base.presets = base.presets
    return msg.base
  }
  if (msg.seq === base.seq) return base
  const changed = new Map(msg.tails?.map((x) => [x.id, x.turn]))
  return {
    ...base,
    seq: msg.seq,
    running: msg.running,
    activity: msg.activity,
    threads: base.threads.map((t) => {
      const p = changed.get(t.id)
      return p ? { ...t, pairs: [p] } : t
    }),
  }
}
const key = (t: Thread) =>
  [t.count ?? t.pairs.length, t.revision, t.pairs.at(-1)?.at, t.pairs.at(-1)?.status].join('/')

// Full histories are fetched only for open panes, exports, search and statistics.
// Keep a few recent histories hot without retaining an entire search result.
export function useHistories(snapshot: Snapshot, ids: (string | null | undefined)[], all: boolean) {
  const cache = useRef(new Map<string, Thread>()).current
  const [retry, paint] = useState(0)
  const [failed, setFailed] = useState(false)
  const wanted = snapshot.threads.filter((t) => t.count && (all || ids.includes(t.id)))
  const missing = wanted.filter((t) => !cache.has(t.id) || key(cache.get(t.id)!) !== key(t))
  const request = JSON.stringify(missing.map((t) => [t.id, key(t)]))
  useEffect(() => {
    const live = new Set(snapshot.threads.map((t) => t.id))
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id)
    for (const t of wanted) {
      const entry = cache.get(t.id)
      if (entry) {
        cache.delete(t.id)
        cache.set(t.id, entry)
      }
    }
    if (!all) while (cache.size > 10) cache.delete(cache.keys().next().value!)
    if (!missing.length) {
      setFailed(false)
      return
    }
    let disposed = false,
      timer = 0
    const load = () =>
      api('turns', all && missing.length > 200 ? {} : { ids: missing.map((t) => t.id) }).then(
        ({ threads }) => {
          if (disposed) return
          for (const t of threads) cache.set(t.id, t)
          setFailed(false)
          // A concurrent commit can win the race against a detail read. Wait for
          // the feed before retrying if that revision didn't match.
          if (threads.some((t) => missing.some((s) => s.id === t.id && key(s) !== key(t))) || !threads.length)
            timer = window.setTimeout(() => paint((i) => i + 1), 240)
          else paint((i) => i + 1)
        },
        () => {
          if (!disposed) {
            setFailed(true)
            timer = window.setTimeout(load, 1300)
          }
        }
      )
    void load()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [request, all, ids.join(','), retry])
  const data = {
    ...snapshot,
    threads: snapshot.threads.map((t) => {
      const hit = cache.get(t.id)
      if (!t.count || !hit || (!all && !ids.includes(t.id))) return t
      const last = t.pairs.at(-1)
      const pairs =
        last?.status === 'busy' && t.count === hit.pairs.length && last.at === hit.pairs.at(-1)?.at
          ? [...hit.pairs.slice(0, -1), last]
          : hit.pairs
      return { ...t, pairs }
    }),
  }
  return { data, failed, waiting: (id: string) => missing.some((t) => t.id === id) && !cache.has(id) }
}
