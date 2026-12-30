import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArchiveRestore, Play, Pencil, X, GitFork, MessagesSquare, Rows3, FileText } from 'lucide-react'
import { api } from './api'
import { Dialog, Emblem, Banner, stamp } from './ui'
import {
  engines,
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
  const key = thread ? 'thread:' + thread.id : 'project:' + (project || 'free')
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
export function Queue({
  thread,
  perform,
  busy,
  sending,
  granted,
  canWrite,
  resume,
}: {
  thread: Thread
  perform: Perform
  busy: boolean
  sending: boolean
  granted: boolean
  canWrite: boolean
  resume: (item: Pending, decision?: EditDecision) => void
}) {
  const [edit, setEdit] = useState(''),
    [value, setValue] = useState('')
  const items = thread.queue || []
  if (!items.length) return null
  const id = thread.id
  const top = items[0]
  const needsGrant = top.write && !granted
  const advanceConsent = busy && !thread.paused && needsGrant && canWrite && thread.pairs.at(-1)?.write
  const reason =
    thread.paused &&
    {
      permission: '下条需要编辑权限',
      restart: '工作台已重启',
      failed: '上一条执行失败',
      stopped: '上一条已停止',
      blocked: '下一条未能启动',
    }[thread.paused]
  return (
    <section className="queue" aria-label="消息队列">
      {items.map((item) => (
        <div key={item.id} className="inline">
          {edit === item.id ? (
            <form
              className="inline grow"
              onSubmit={async (e) => {
                e.preventDefault()
                if (await perform('queue', { id, item: item.id, action: 'edit', text: value })) setEdit('')
              }}
            >
              <input
                autoFocus
                aria-label="编辑排队消息"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                maxLength={4000}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEdit('')
                }}
              />
              <button disabled={!value.trim()}>保存</button>
            </form>
          ) : (
            <>
              <span className="clip grow" title={item.text}>
                {item.text}
              </span>
              <button
                className="icon"
                aria-label="编辑排队消息"
                onClick={() => {
                  setValue(item.text)
                  setEdit(item.id)
                }}
              >
                <Pencil />
              </button>
            </>
          )}
          <button
            className="icon"
            aria-label="移出队列"
            onClick={() => perform('queue', { id, item: item.id, action: 'remove' })}
          >
            <X />
          </button>
        </div>
      ))}
      {((!busy && reason) || advanceConsent) && (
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
  const fork = async (side: boolean) => {
    const r = await perform('fork', { id: thread.id, index, side })
    if (r) (side ? beside : open)(r.id)
  }
  return (
    <>
      <button className="icon" title="从这里分叉" aria-label="从这里分叉" onClick={() => fork(false)}>
        <GitFork />
      </button>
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
  projectId,
  pick,
}: {
  text: string
  projectId: string
  pick: (s: string) => void
}) {
  const token = text.match(/(?:^|\s)@([^\s@]{0,90})$/)?.[1]
  const [paths, setPaths] = useState<string[]>([])
  useEffect(() => {
    let active = true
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
    <div className="pickList suggestions">
      {paths.map((p) => (
        <button key={p} onClick={() => pick(text.slice(0, text.length - token.length) + p + ' ')}>
          <FileText />
          {p}
        </button>
      ))}
    </div>
  ) : null
}
