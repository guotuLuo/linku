import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Pencil,
  X,
  Quote,
  CornerDownLeft,
} from 'lucide-react'
import { Dialog } from './ui'
import { CopyButton } from './answer'
import type { Thread, Snapshot, Perform } from '../shared/contracts'

// Mount only the recent turns on entry. Indices in the rest of the UI always refer to the full thread.
const pageSize = 10
export function useTurnHistory(
  root: React.RefObject<HTMLDivElement | null>,
  count: number,
  initial?: { query?: string; turn?: number }
) {
  const [offset, setOffset] = useState(() => Math.max(0, count - pageSize))
  const first =
    initial?.query || initial?.turn !== undefined ? 0 : Math.min(offset, Math.max(0, count - pageSize))

  // Measure immediately around a prepend so the first visible line stays in place,
  // even when the browser has already applied its own scroll anchoring.
  const prepend = useCallback(
    (start: number) => {
      const view = root.current
      if (!view || start >= first) return
      const top = view.scrollTop,
        height = view.scrollHeight
      flushSync(() => setOffset(start))
      view.scrollTop = top + (view.scrollHeight - height)
    },
    [first, root]
  )

  useEffect(() => {
    const view = root.current,
      head = view?.querySelector('.exchange')
    if (!view || !head || first === 0) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && head.isConnected && head === view.querySelector('.exchange')) {
          prepend(Math.max(0, first - pageSize))
        }
      },
      { root: view, rootMargin: '480px 0px 0px 0px' }
    )
    observer.observe(head)
    return () => observer.disconnect()
  }, [root, first, prepend])

  // Drop old rendered pages once the reader has returned to the live end.
  // Keep complete text mounted while a search or selection depends on it.
  useEffect(() => {
    const view = root.current
    if (!view || count - first <= pageSize * 3 || initial?.query || initial?.turn !== undefined) return
    const trim = () => {
      if (
        view.scrollHeight - view.clientHeight - view.scrollTop > 32 ||
        view.parentElement?.querySelector('.findTurns') ||
        !window.getSelection()?.isCollapsed
      )
        return
      const next = view.querySelector<HTMLElement>('[data-turn="' + (count - pageSize) + '"]')
      if (!next || next.getBoundingClientRect().top > view.getBoundingClientRect().top - 480) return
      const distance = view.scrollHeight - view.scrollTop
      flushSync(() => setOffset(count - pageSize))
      view.scrollTop = view.scrollHeight - distance
    }
    view.addEventListener('scroll', trim, { passive: true })
    return () => view.removeEventListener('scroll', trim)
  }, [first, count, root, initial])
  const jump = (index: number) => {
    if (index < first) prepend(0)
    root.current
      ?.querySelector<HTMLElement>('[data-turn="' + index + '"]')
      ?.scrollIntoView({ block: 'start' })
  }
  const showAll = useCallback(() => prepend(0), [prepend])
  return { first, jump, showAll }
}

export function ConversationTools({
  root,
  showAll,
  thread,
  initial,
  quote,
}: {
  root: React.RefObject<HTMLDivElement | null>
  showAll: () => void
  thread: Thread
  initial?: { query?: string; turn?: number }
  quote: (v: string) => void
}) {
  const [show, setShow] = useState(!!initial?.query)
  const [q, query] = useState(initial?.query || '')
  const [at, move] = useState(0),
    [ranges, set] = useState<Range[]>([])
  const [pick, select] = useState<{ x: number; y: number; text: string }>()
  const input = useRef<HTMLInputElement>(null)

  const key = 'bb' + thread.id.replace(/[^a-z0-9]/gi, '')
  const close = () => {
    setShow(false)
    root.current?.parentElement?.querySelector('textarea')?.focus()
  }
  useEffect(() => {
    if (initial?.query) {
      query(initial.query)
      setShow(true)
      const id = requestAnimationFrame(() => {
        if (!document.activeElement?.matches('.threadRename')) input.current?.focus()
      })
      return () => cancelAnimationFrame(id)
    }
  }, [initial])
  useEffect(() => {
    const el = root.current!
    const shortcut = (e: KeyboardEvent) => {
      if (
        !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') ||
        document.querySelector('dialog[open]')
      )
        return
      const parent = el.closest('.chatBody')
      const target = document.activeElement?.closest('.chatBody')
      if (target ? target !== parent : parent !== document.querySelector('.chatBody')) return
      e.preventDefault()
      showAll()
      setShow(true)
      requestAnimationFrame(() => input.current?.select())
    }
    const hide = () => select(undefined)
    const up = () => {
      const selection = window.getSelection()
      if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return hide()
      const range = selection.getRangeAt(0)
      const node = range.commonAncestorContainer
      const inside = node instanceof Element ? node : node.parentElement
      if (!el.contains(node) || !inside?.closest('.prose,.personalQuestion,.answerBlock pre')) return hide()
      const r = range.getBoundingClientRect()
      select({
        text: selection.toString().trim(),
        x: Math.max(8, Math.min(innerWidth - 210, r.left + r.width / 2 - 96)),
        y: r.top < 52 ? r.bottom + 5 : r.top - 44,
      })
    }
    const click = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('.selectionActions'))) hide()
    }
    document.addEventListener('keydown', shortcut)
    document.addEventListener('pointerdown', click)
    el.addEventListener('mouseup', up)
    el.addEventListener('keyup', up)
    el.addEventListener('scroll', hide)
    return () => {
      document.removeEventListener('keydown', shortcut)
      document.removeEventListener('pointerdown', click)
      el.removeEventListener('mouseup', up)
      el.removeEventListener('keyup', up)
      el.removeEventListener('scroll', hide)
    }
  }, [root, showAll])
  const last = thread.pairs.at(-1)
  useEffect(() => {
    if (!show || !root.current || !q) {
      set((old) => (old.length ? [] : old))
      return
    }
    const needle = q.toLowerCase(),
      results: Range[] = []
    let first = -1
    const exchanges = root.current.querySelectorAll('.exchange')
    for (let i = 0; i < exchanges.length && results.length < 2500; i++) {
      for (const group of exchanges[i].querySelectorAll('.personalQuestion,.prose,.failedTurn')) {
        const walk = document.createTreeWalker(group, NodeFilter.SHOW_TEXT)
        let node
        while ((node = walk.nextNode()) && results.length < 2500) {
          if (node.parentElement?.closest('time,button:not(.fileOpen)')) continue
          const body = node.nodeValue?.toLowerCase() || ''
          for (
            let j = body.indexOf(needle);
            j !== -1 && results.length < 2500;
            j = body.indexOf(needle, j + needle.length)
          ) {
            if (j + needle.length > (node.nodeValue?.length || 0)) break
            const r = new Range()
            r.setStart(node, j)
            r.setEnd(node, j + needle.length)
            if (first < 0 && i === initial?.turn) first = results.length
            results.push(r)
          }
        }
      }
    }
    set(results)
    move(first < 0 ? 0 : first)
  }, [q, show, thread.pairs.length, last?.status, initial, root])
  useEffect(() => {
    if (!show || !root.current || !ranges.length) return
    const active = ranges[at]
    const name = root.current.closest('.secondary') ? 'bbside' : 'bbmain'
    if (typeof Highlight !== 'undefined') {
      CSS.highlights.set(name, new Highlight(...ranges))
      if (active) CSS.highlights.set(name + 'focus', new Highlight(active))
    }
    const view = root.current
    if (active) {
      const rect = active.getBoundingClientRect(),
        pane = view.getBoundingClientRect()
      view.scrollTop += rect.top - pane.top - pane.height * 0.35
    }
    return () => {
      CSS.highlights?.delete(name)
      CSS.highlights?.delete(name + 'focus')
    }
  }, [ranges, at, show, key, root])
  const step = (n: number) => ranges.length && move((at + n + ranges.length) % ranges.length)
  return (
    <>
      {show && (
        <div className="findTurns">
          <Search />
          <input
            ref={input}
            autoFocus
            placeholder="在会话中查找"
            aria-label="在会话中查找"
            value={q}
            onChange={(e) => query(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                close()
              } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                step(e.shiftKey ? -1 : 1)
              }
            }}
          />
          <small>
            {ranges.length ? at + 1 : 0}/{ranges.length}
            {ranges.length === 2500 ? '+' : ''}
          </small>
          <button className="icon" aria-label="上一个匹配" onClick={() => step(-1)}>
            <ChevronUp />
          </button>
          <button className="icon" aria-label="下一个匹配" onClick={() => step(1)}>
            <ChevronDown />
          </button>
          <button className="icon" aria-label="关闭查找" onClick={close}>
            <X />
          </button>
        </div>
      )}
      {pick && (
        <div
          className="selectionActions"
          style={{ left: pick.x, top: pick.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            onClick={() => {
              quote(
                pick.text
                  .split('\n')
                  .map((l) => '> ' + l)
                  .join('\n') + '\n'
              )
              select(undefined)
            }}
          >
            <Quote />
            引用
          </button>
          <button
            onClick={() => {
              quote('关于「' + pick.text + '」，')
              select(undefined)
            }}
          >
            <CornerDownLeft />
            追问
          </button>
          <CopyButton text={pick.text} label="复制选中内容" caption />
        </div>
      )}
    </>
  )
}

export function Revision({
  data,
  thread,
  index,
  perform,
  open,
}: {
  data: Snapshot
  thread: Thread
  index: number
  perform: Perform
  open: (id: string) => void
}) {
  const [text, edit] = useState<string>(),
    [busy, wait] = useState(false)
  const p = thread.pairs[index]
  const link = thread.revisionOf
  const first = thread.pairs.findIndex((t) => !t.inherited)
  const group = link && first === index ? link : { root: thread.id, index }
  const versions = data.threads
    .filter(
      (t) => t.id === group.root || (t.revisionOf?.root === group.root && t.revisionOf.index === group.index)
    )
    .sort((a, b) =>
      a.id === group.root
        ? -1
        : b.id === group.root
          ? 1
          : (a.pairs.find((p) => !p.inherited)?.at || a.at) - (b.pairs.find((p) => !p.inherited)?.at || b.at)
    )
  const n = versions.findIndex((t) => t.id === thread.id)
  if (p.inherited || p.status === 'busy') return null
  return (
    <div className="revision">
      {versions.length > 1 && (
        <>
          <button
            className="icon"
            aria-label="上个版本"
            disabled={n <= 0}
            onClick={() => open(versions[n - 1].id)}
          >
            <ChevronLeft />
          </button>
          <small>
            {n + 1}/{versions.length}
          </small>
          <button
            className="icon"
            aria-label="下个版本"
            disabled={n + 1 >= versions.length}
            onClick={() => open(versions[n + 1].id)}
          >
            <ChevronRight />
          </button>
        </>
      )}
      <button
        className="icon revise"
        aria-label="编辑提问"
        title="编辑并生成新版本"
        onClick={() => edit(p.q)}
      >
        <Pencil />
      </button>
      {text !== undefined && (
        <Dialog title="编辑提问" close={() => !busy && edit(undefined)}>
          <section className="fields">
            <textarea
              className="composeEdit"
              autoFocus
              rows={6}
              value={text}
              maxLength={4000}
              onChange={(e) => edit(e.target.value)}
            />
            <small>
              保留原对话和已保存的附件。新版本单独续聊{thread.projectId ? '，本轮只读，不回滚项目文件' : ''}。
            </small>
            {!!p.imageCount && !p.attachments?.length && <small>旧图片不可用，请在新草稿中重新添加。</small>}
          </section>
          <footer>
            <button disabled={busy} onClick={() => edit(undefined)}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy || !text.trim()}
              onClick={async () => {
                wait(true)
                const next = await perform('revise', { id: thread.id, index, previousAt: p.at, text })
                if (next) {
                  if (!p.imageCount || p.attachments?.length)
                    await perform('private', {
                      id: next.id,
                      engine: thread.engine,
                      configId: thread.configId,
                      model: p.model,
                      serviceTier: p.serviceTier,
                      effort: p.effort,
                      question: text,
                      context: p.context,
                      plan: p.plan,
                      fileIds: p.attachments?.map((f) => f.id),
                    })
                  edit(undefined)
                  open(next.id)
                }
                wait(false)
              }}
            >
              {p.imageCount && !p.attachments?.length ? '创建新草稿' : '发送新版本'}
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  )
}
