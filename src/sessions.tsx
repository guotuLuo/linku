import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArchiveRestore, Play, Pencil, X, GitFork, MessagesSquare, Rows3, FileText } from 'lucide-react'
import { ChevronUp, ChevronDown, GripVertical, CornerDownLeft, ArrowUpToLine } from 'lucide-react'
import { api } from './api'
import { Attachments } from './attachments'
import { Dialog, Emblem, Banner, stamp } from './ui'
import {
  engines,
  draftKey,
  errorMessage,
  type Engine,
  type NativeHistory,
  type Pending,
  type EditDecision,
  type Snapshot,
  type Thread,
  type Perform,
} from '../shared/contracts'

export function useDraft(
  data: Snapshot,
  thread: Thread | undefined,
  project: string | undefined,
  pending: Map<string, string>,
  initial?: string
) {
  const key = draftKey(thread?.id, project)
  const id = thread?.id
  const [text, setText] = useState(() => initial ?? (id && pending.get(id)) ?? data.drafts?.[key] ?? '')
  useLayoutEffect(() => {
    if (!id || data.user.role !== 'host') return
    if (text === (data.drafts?.[key] ?? '')) pending.delete(id)
    else pending.set(id, text)
  }, [id, key, text, pending, data.user.role, data.drafts])
  const current = useRef(text)
  const saved = useRef(data.drafts?.[key] || '')
  current.current = text
  useEffect(() => {
    if (data.user.role !== 'host') return
    const flush = () => {
      const value = current.current
      if (saved.current === value) return
      saved.current = value
      void api('save-draft', { key, text: value }).catch(() => {
        saved.current = ''
      })
    }
    const timer = setInterval(flush, 700)
    window.addEventListener('pagehide', flush)
    return () => {
      clearInterval(timer)
      flush()
      window.removeEventListener('pagehide', flush)
    }
  }, [key, data.user.role])
  const clear = () => {
    current.current = ''
    if (id) pending.set(id, '')
    setText('')
    saved.current = ''
    void api('save-draft', { key, text: '' }).catch(() => {})
  }
  return { text, setText, clear }
}
// Keep the normal composer draft separate. The edit token also protects late saves after navigation.
export function useQueueDraft(item?: Pending) {
  const edit = item?.edit
  const [text, setText] = useState(edit?.text ?? '')
  const current = useRef(text)
  useLayoutEffect(() => {
    current.current = text
  }, [text])
  useLayoutEffect(() => {
    if (!edit) return
    let saved = edit.text
    current.current = saved
    setText(saved)
    const flush = () => {
      if (saved === current.current) return
      saved = current.current
      void api('save-draft', { key: 'queue:' + edit.id, text: saved }).catch(() => {
        saved = edit.text
      })
    }
    const timer = setInterval(flush, 700)
    window.addEventListener('pagehide', flush)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [edit?.id])
  return { text, setText }
}

export function Queue({
  thread,
  perform,
  busy,
  sending,
  granted,
  canWrite,
  canSteer,
  resume,
}: {
  thread: Thread
  perform: Perform
  busy: boolean
  sending: boolean
  granted: boolean
  canWrite: boolean
  canSteer: boolean
  resume: (item: Pending, decision?: EditDecision) => void
}) {
  const [drag, setDrag] = useState<{ from: string; over: string }>()
  const [working, setWorking] = useState('')
  const items = thread.queue || []
  if (!items.length) return null
  const id = thread.id
  const top = items[0]
  const needsGrant = top.write && !granted
  const last = thread.pairs.at(-1)
  const advanceConsent = busy && !thread.paused && needsGrant && canWrite && last?.write
  const locked = sending || !!working
  const editing = items.some((item) => item.edit)
  const change = async (
    item: Pending,
    action: 'move' | 'steer' | 'begin-edit' | 'remove',
    target?: Pending
  ) => {
    if (locked || (action === 'move' && (!target || item === target))) return
    setWorking(item.id)
    try {
      await perform('queue', {
        id,
        item: item.id,
        action,
        target: target?.id,
        text: item.text,
        previousAt: action === 'steer' ? last?.at : undefined,
      })
    } finally {
      setWorking('')
    }
  }
  const dragIndex = items.findIndex((item) => item.id === drag?.from)
  const reason =
    thread.paused &&
    {
      permission: '下条需要编辑权限',
      restart: '工作台已重启',
      failed: '上一条执行失败',
      stopped: '上一条已停止',
      blocked: '下一条未能启动',
      unconfirmed: '引导未确认，请核对本轮回复',
    }[thread.paused]
  return (
    <section className="queue" aria-label="消息队列">
      {top.waiting && !thread.paused && <small>等待项目空闲后自动开始</small>}
      {items.map((item, index) => {
        const guide =
          canSteer &&
          !item.attachments?.length &&
          item.write === !!last?.write &&
          !!item.plan === !!last?.plan &&
          item.context === (last?.context !== false)
        const drop = dragIndex >= 0 && drag?.over === item.id && dragIndex !== index
        return (
          <div
            key={item.id}
            className="inline queueRow"
            data-editing={item.edit ? '' : undefined}
            data-dragging={item.id === drag?.from ? '' : undefined}
            data-drop={drop ? (index > dragIndex ? 'after' : 'before') : undefined}
          >
            {items.length > 1 && (
              <button
                className="icon queueGrip"
                aria-label="调整排队顺序"
                title="拖动排序，或按上下方向键"
                aria-disabled={locked}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  void change(item, 'move', items[index + (e.key === 'ArrowUp' ? -1 : 1)])
                }}
                onPointerDown={(e) => {
                  if (locked || e.button || !e.isPrimary) return
                  e.preventDefault()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setDrag({ from: item.id, over: item.id })
                }}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                  const list = e.currentTarget.closest('.queue')!
                  const rect = list.getBoundingClientRect()
                  if (e.clientY < rect.top + 14) list.scrollTop -= 14
                  if (e.clientY > rect.bottom - 14) list.scrollTop += 14
                  const rows = Array.from(list.querySelectorAll('.queueRow'))
                  const n = rows.findIndex((row) => row.getBoundingClientRect().bottom > e.clientY)
                  setDrag({ from: item.id, over: items[n < 0 ? items.length - 1 : n].id })
                }}
                onPointerUp={() => {
                  if (drag?.from === item.id)
                    void change(
                      item,
                      'move',
                      items.find((i) => i.id === drag.over)
                    )
                  setDrag(undefined)
                }}
                onLostPointerCapture={() => setDrag(undefined)}
              >
                <GripVertical />
              </button>
            )}
            <span className="clip grow" title={item.text}>
              {item.text}
            </span>
            {thread.projectId && (
              <small className="queueMode">
                {item.plan ? '计划' : item.write ? (granted ? '编码' : '待授权') : '只读'}
              </small>
            )}
            <Attachments compact files={item.attachments} />
            {items.length > 1 && (
              <div className="queueArrows">
                <button
                  className="icon"
                  aria-label="上移"
                  title="上移"
                  disabled={locked || index === 0}
                  onClick={() => change(item, 'move', items[index - 1])}
                >
                  <ChevronUp />
                </button>
                <button
                  className="icon"
                  aria-label="下移"
                  title="下移"
                  disabled={locked || index === items.length - 1}
                  onClick={() => change(item, 'move', items[index + 1])}
                >
                  <ChevronDown />
                </button>
              </div>
            )}
            {item.edit ? (
              <small>编辑中</small>
            ) : (
              <>
                {guide ? (
                  <button
                    className="queueGuide"
                    title="引导正在执行的这一轮"
                    disabled={locked}
                    onClick={() => change(item, 'steer')}
                  >
                    <CornerDownLeft />
                    引导
                  </button>
                ) : (
                  index > 0 && (
                    <button
                      className="icon"
                      aria-label="移到队首"
                      title="移到队首"
                      disabled={locked}
                      onClick={() => change(item, 'move', top)}
                    >
                      <ArrowUpToLine />
                    </button>
                  )
                )}
                <button
                  className="icon"
                  aria-label="编辑排队消息"
                  title="在输入框中编辑"
                  disabled={locked || editing}
                  onClick={() => change(item, 'begin-edit')}
                >
                  <Pencil />
                </button>
                <button
                  className="icon"
                  aria-label="移出队列"
                  title="移出队列"
                  disabled={locked}
                  onClick={() => change(item, 'remove')}
                >
                  <X />
                </button>
              </>
            )}
          </div>
        )
      })}
      {!top.edit && ((!busy && reason) || advanceConsent) && (
        <div className="queueActions">
          <span>{advanceConsent ? '下条需要编辑权限' : reason}</span>
          {needsGrant ? (
            <>
              {!busy && (
                <button disabled={sending} className="text" onClick={() => resume(top, 'read')}>
                  只读发送
                </button>
              )}
              {!busy && canWrite && (
                <button disabled={sending} className="outline" onClick={() => resume(top, 'turn')}>
                  仅允许下一条
                </button>
              )}
              {canWrite && (
                <button
                  disabled={sending}
                  className="primary"
                  title="仅授权当前项目和会话，后续排队消息将自动执行"
                  onClick={() => resume(top, 'session')}
                >
                  允许本会话编辑
                </button>
              )}
            </>
          ) : (
            <button disabled={sending} className="text" onClick={() => resume(top)}>
              <Play />
              继续队列
            </button>
          )}
        </div>
      )}
    </section>
  )
}
export function ImportHistory({
  perform,
  projectId,
  engine,
  close,
  open,
}: {
  perform: Perform
  projectId?: string
  engine: Engine
  close: () => void
  open: (id: string) => void
}) {
  const [selected, setSelected] = useState(engine),
    [rows, setRows] = useState<NativeHistory[]>(),
    [error, fail] = useState(''),
    [query, search] = useState('')
  useEffect(() => {
    let active = true
    setRows(undefined)
    fail('')
    api('history', { engine: selected, projectId }).then(
      (r) => {
        if (active) setRows(r.rows)
      },
      (e) => {
        if (active) fail(errorMessage(e))
      }
    )
    return () => {
      active = false
    }
  }, [selected, projectId])
  return (
    <Dialog title="导入本机会话" close={close}>
      <section className="fields">
        <div className="inline choices">
          {engines.map((e) => (
            <button aria-pressed={e === selected} key={e} onClick={() => setSelected(e)}>
              <Emblem name={e} />
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="搜索本机会话"
          placeholder="搜索标题或目录"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <small>导入为本机副本，续聊时使用新会话。{!projectId && '不会绑定原目录。'}</small>
        <Banner error={error} />
        <div className="pickList">
          {!error && !rows ? '正在读取…' : rows?.length === 0 ? '没有匹配的历史记录' : null}
          {rows
            ?.filter((r) => (r.folder + r.title).toLowerCase().includes(query.toLowerCase()))
            .map((r) => (
              <button
                key={r.key}
                onClick={async () => {
                  try {
                    const result = await perform('history', { engine: selected, projectId, key: r.key })
                    if (result?.id) {
                      close()
                      open(result.id)
                    }
                  } catch (e) {
                    fail(errorMessage(e))
                  }
                }}
              >
                <ArchiveRestore />
                <span className="grow clip">
                  {r.title}
                  <small className="clip">{r.folder}</small>
                </span>
                <small>
                  {r.count} 轮 · {stamp(r.at)}
                </small>
              </button>
            ))}
        </div>
      </section>
    </Dialog>
  )
}
export function BranchActions({
  thread,
  index,
  perform,
  open,
  beside,
}: {
  thread: Thread
  index: number
  perform: Perform
  open: (id: string) => void
  beside: (id: string) => void
}) {
  const [pending, set] = useState(false)
  const turn = thread.pairs[index]
  const fork = async (side: boolean, native = false) => {
    set(true)
    const r = await perform('fork', { id: thread.id, index, side, native })
    set(false)
    if (r) (side ? beside : open)(r.id)
  }
  return (
    <>
      <button className="icon" title="从这里分叉" aria-label="从这里分叉" onClick={() => fork(false)}>
        <GitFork />
      </button>
      {thread.codexSession &&
        turn.context !== false &&
        (turn.nativeTurn || (!turn.inherited && index === thread.pairs.length - 1)) && (
          <button
            className="text"
            disabled={pending}
            title="从此轮创建独立 Codex 会话，不回退文件"
            onClick={() => fork(false, true)}
          >
            原生分支
          </button>
        )}
      <button className="icon" title="旁聊" aria-label="旁聊" onClick={() => fork(true)}>
        <MessagesSquare />
      </button>
    </>
  )
}
export function Outline({ thread, jump }: { thread: Thread; jump: (i: number) => void }) {
  const [open, setOpen] = useState(false)
  if (thread.pairs.length < 2) return null
  return (
    <div className="outlineNav">
      <button className="icon" title="消息大纲" aria-label="消息大纲" onClick={() => setOpen(!open)}>
        <Rows3 />
      </button>
      {open && (
        <div className="pickList">
          {thread.pairs.map((p, i) => (
            <button
              key={i}
              onClick={() => {
                jump(i)
                setOpen(false)
              }}
            >
              {i + 1}
              <span className="clip">{p.q}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
export function Mentions({
  text,
  index,
  projectId,
  pick,
}: {
  text: string
  index: number
  projectId: string
  pick: (s: string) => void
}) {
  const token = text.match(/(?:^|\s)@([^\s@]{0,90})$/)?.[1]
  const [paths, setPaths] = useState<string[]>([])
  useEffect(() => {
    let active = true
    setPaths([])
    if (token === undefined) return
    const timer = setTimeout(() => {
      api('find-files', { projectId, query: token }).then(
        (r) => {
          if (active) setPaths(r.files)
        },
        () => setPaths([])
      )
    }, 160)
    return () => {
      clearTimeout(timer)
      active = false
    }
  }, [token, projectId])
  return token !== undefined && paths.length ? (
    <div className="pickList suggestions mentionList">
      {paths.map((p, i) => (
        <button
          key={p}
          aria-pressed={i === index % paths.length}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pick(text.slice(0, text.length - token.length) + p + ' ')}
        >
          <FileText />
          {p}
        </button>
      ))}
    </div>
  ) : null
}
