import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Ellipsis,
  Layers,
  Calculator,
  Activity,
  Bot,
  ArrowUp,
  LoaderCircle,
  ChevronLeft,
  X,
  ChevronDown,
  ShieldCheck,
} from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import type { MenuAnchor } from './thread-menu'
import type { LucideIcon } from 'lucide-react'
import { engines, isEngine, type Agent, type Engine, type TicketState } from '../shared/contracts'
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const date = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const timestamp = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
export const stamp = (t: number) => timestamp.format(t)
export const when = (t: number) => clock.format(t)
export const shortDate = (t: number) => date.format(t)

type ThreadTitleProps = Pick<
  ComponentProps<'button'>,
  'className' | 'title' | 'aria-current' | 'aria-description' | 'children'
> & {
  name: string
  open?: () => void
  restoreOnRename?: () => void
  rename?: (name: string) => void
  menu?: (anchor: MenuAnchor) => void
  menuOpen?: boolean
}

export function ThreadTitle({
  name,
  open,
  restoreOnRename,
  rename,
  menu,
  menuOpen,
  children,
  ...props
}: ThreadTitleProps) {
  const [editing, setEditing] = useState(false)
  const pending = useRef<number | undefined>(undefined)
  const cancelOpen = () => window.clearTimeout(pending.current)
  useEffect(() => () => window.clearTimeout(pending.current), [])

  const edit = () => {
    cancelOpen()
    if (rename) setEditing(true)
  }
  if (editing) {
    const original = name.replace(/[\r\n]+/g, ' ')
    return (
      <input
        className="threadRename"
        aria-label="会话名称"
        autoFocus
        maxLength={70}
        defaultValue={original}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key !== 'Enter' && e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Escape') e.currentTarget.value = original
          e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim()
          setEditing(false)
          if (value && value !== original.trim()) rename?.(value)
        }}
      />
    )
  }
  const context =
    menu &&
    ((e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault()
      cancelOpen()
      menu({ trigger: e.currentTarget, rename: edit, point: { x: e.clientX, y: e.clientY } })
    })
  return (
    <>
      <button
        {...props}
        type="button"
        aria-haspopup={menu ? 'menu' : undefined}
        onContextMenu={context}
        onClick={(e) => {
          if (!open) {
            if (e.detail === 0) edit()
            return
          }
          if (!rename || e.detail === 0) return open()
          if (e.detail !== 1) return
          // The sidebar can reverse the first click. Opening an archive closes its settings dialog.
          if (restoreOnRename) open()
          else pending.current = window.setTimeout(open, 250)
        }}
        onMouseDown={(e) => {
          if (e.detail === 2) cancelOpen()
        }}
        onBlur={cancelOpen}
        onDoubleClick={() => {
          if (!rename) return
          restoreOnRename?.()
          edit()
        }}
        onKeyDown={(e) => {
          if (menu && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
            e.preventDefault()
            cancelOpen()
            menu({ trigger: e.currentTarget, rename: edit })
          }
          if (rename && e.key === 'F2') {
            e.preventDefault()
            edit()
          }
        }}
      >
        {children ?? name}
      </button>
      {menu && open && (
        <div className="rowActions">
          <button
            type="button"
            className="icon"
            title="更多操作"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onContextMenu={context}
            onClick={(e) => {
              cancelOpen()
              menu({ trigger: e.currentTarget, rename: edit })
            }}
          >
            <Ellipsis />
          </button>
        </div>
      )}
    </>
  )
}

export function Glyph({ agent, small = false }: { agent?: Agent; small?: boolean }) {
  const icons: Record<string, [LucideIcon, string]> = {
    department: [BookOpen, 'blue'],
    options: [Layers, 'purple'],
    clearing: [Calculator, 'green'],
    quotes: [Activity, 'orange'],
  }
  const [Icon, color]: [LucideIcon, string] =
    icons[agent?.id || ''] || (agent?.category === 'dept' ? [BookOpen, 'blue'] : [Bot, 'orange'])
  return (
    <span className={'glyph ' + color + (small ? ' small' : '')}>
      <Icon />
    </span>
  )
}
export function EngineIcon({ name }: { name: Engine }) {
  if (name === 'Codex')
    return (
      <svg className="engineIcon codex" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path fill="currentColor" opacity=".12" d="M9 2h6q7 0 7 7v6q0 7-7 7H9q-7 0-7-7V9q0-7 7-7Z" />
        <path
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinejoin="round"
          strokeLinecap="round"
          d="M7 19.1a5.2 5.2 0 0 1-2.7-9.6 7.6 7.6 0 0 1 14.5-.7 5.45 5.45 0 0 1-1.9 10.5ZM8.1 9.4l2.9 2.7-2.9 2.6m5.3 0h3.2"
        />
      </svg>
    )
  if (name === 'OpenCode')
    return (
      <svg className="engineIcon opencode" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" fillRule="evenodd" d="M3 2h18v20H3Zm4 4v12h10V6Z" />
        <path opacity=".35" fill="currentColor" d="M7 10h10v8H7z" />
      </svg>
    )
  return (
    <svg className="engineIcon dsh" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M2 7c2.6-3.3 6-3.6 9.8-.5l4 3.6c1.6-2.2 2.4-2.1 3.8-1.6 0-1.5 1.2-2.4 3.5-2.6-.2 2.5-1.1 4.4-3.2 5 .6 2.1-.4 4.7-3 6.3l1.8 2.6c-2.4.1-4.3-.3-5.8-1.5C6.5 19.8 1 15.3 1 10.3c.1-1 .3-2.2 1-3.3ZM3.3 8.4q2.4-1.5 4.8 1.1l4.6 5Q6 15.3 3.3 8.4Z"
      />
    </svg>
  )
}
export function Emblem({ name }: { name: Engine }) {
  return (
    <span className="engine">
      <EngineIcon name={name} />
      {name}
    </span>
  )
}
export function Pick({
  value,
  change,
  list = engines,
  label = '选择引擎',
}: {
  value: Engine
  change: (name: Engine) => void
  list?: readonly Engine[]
  label?: string
}) {
  return (
    <label className="pick">
      <Emblem name={value} />
      <ChevronDown size={14} />
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          if (isEngine(e.target.value)) change(e.target.value)
        }}
      >
        {list.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Switch({
  label,
  detail,
  on,
  set,
}: {
  label: string
  detail: string
  on: boolean
  set: (on: boolean) => void
}) {
  return (
    <div className="spread switchline">
      <div>
        <strong>{label}</strong>
        <small>{detail}</small>
      </div>
      <button type="button" role="switch" aria-label={label} aria-checked={on} onClick={() => set(!on)}>
        <span />
      </button>
    </div>
  )
}
export function Dialog({
  fullPage = false,
  title,
  close,
  children,
}: {
  title: string
  fullPage?: boolean
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  const outside = (e: React.MouseEvent<HTMLDialogElement>) => {
    const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect()
    return (
      e.target === e.currentTarget &&
      (e.clientX < left || e.clientY < top || e.clientX >= right || e.clientY >= bottom)
    )
  }
  useEffect(() => {
    const d = ref.current
    if (!d) return
    const opener = document.activeElement
    d.showModal()
    return () => {
      d.close()
      // Restore focus after the modal has left the DOM. Closing it during
      // removal can leave Chromium's text selection detached from the editor.
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={fullPage ? 'settingsDialog' : undefined}
      aria-label={title}
      onPointerDown={(e) => {
        backdrop.current = e.button === 0 && outside(e)
      }}
      onPointerCancel={() => {
        backdrop.current = false
      }}
      onClick={(e) => {
        const dismiss = backdrop.current && outside(e)
        backdrop.current = false
        if (dismiss) close()
      }}
      onCancel={(e) => {
        // Esc dismisses the top dialog, keeping the parent settings page open.
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      {!fullPage && (
        <header className="spread">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
      )}
      {children}
    </dialog>
  )
}
export function Banner({ error, children }: { error?: string; children?: ReactNode }) {
  return error ? (
    <div className="warning" role="alert">
      {error}
    </div>
  ) : (
    children
  )
}
export function Back({ go, label = '团队 Agent' }: { go: () => void; label?: string }) {
  return (
    <button className="text" onClick={go}>
      <ChevronLeft />
      {label}
    </button>
  )
}
export function Composer({
  send,
  disabled = false,
  placeholder,
  children,
  locked = false,
}: {
  send: (text: string) => Promise<unknown>
  disabled?: boolean
  placeholder: string
  children?: ReactNode
  locked?: boolean
}) {
  const [text, setText] = useState(''),
    [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!text.trim() || disabled || busy || locked) return
    setBusy(true)
    try {
      if (await send(text.trim())) setText('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="composer">
      <textarea
        value={text}
        aria-label="输入问题"
        maxLength={locked ? 0 : 4000}
        placeholder={placeholder}
        disabled={locked}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <div className="spread">
        <div className="meta">{children}</div>
        <button
          className="primary send"
          aria-label="发送"
          disabled={disabled || busy || !text.trim() || locked}
          onClick={submit}
        >
          {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
        </button>
      </div>
    </div>
  )
}
export function Message({
  author,
  time,
  badge,
  question,
  children,
  error,
}: {
  author: string
  time: number
  badge?: ReactNode
  question?: boolean
  children: ReactNode
  error?: boolean
}) {
  return (
    <article className={'message ' + (question ? 'question' : '')}>
      <div className="sender">
        {badge}
        <strong>{author}</strong>
        <small>{stamp(time)}</small>
      </div>
      <div className={'body' + (error ? ' warning' : '')}>{children}</div>
    </article>
  )
}
export const statuses: Record<TicketState, string> = {
  pending: '待确认',
  answered: '已回复',
  manual: '已转人工',
  blocked: '受限问题',
  sample: '示例范围外',
}
export const explanations: Partial<Record<TicketState, string>> = {
  pending: '已提交，等待负责人回复。',
  blocked: '此问题涉及受限查询或个人信息，请通过授权业务系统处理。未调用模型。',
  manual: '已标记为需人工处理，请联系对应业务负责人。',
  sample: '这位同事是示例角色，只能回答上面的示例问题。可新建自己的共享助手处理其他问题。',
}
import { api, corporateLogin } from './api'
export function SignIn({ error, connect }: { error: string; connect: (code: string) => Promise<void> }) {
  const [sso, enable] = useState(false)
  useEffect(() => {
    api('auth-options', {})
      .then((r) => enable(r.sso))
      .catch(() => {})
  }, [])
  const [input, setInput] = useState(''),
    [reason, setReason] = useState('')
  return (
    <main className="center">
      <div className="login">
        <img src="/icon-192.png" width="72" height="72" alt="linku 应用图标" />
        <h1>linku</h1>
        {sso && (
          <button
            className="primary"
            onClick={() =>
              corporateLogin().then(
                () => location.reload(),
                (e) => setReason(e.message)
              )
            }
          >
            企业身份登录
          </button>
        )}
        <p>在桌面端的「设置 → 设备配对」中生成一次性链接。</p>
        <input
          type="password"
          value={input}
          placeholder="一次性配对链接"
          onChange={(e) => setInput(e.target.value)}
        />
        <button
          className="primary"
          disabled={!input.trim()}
          onClick={async () => {
            try {
              const code = new URL(input.trim()).hash.slice(6)
              await connect(code)
              location.reload()
            } catch {
              setReason('配对链接错误或已过期')
            }
          }}
        >
          <ShieldCheck />
          连接工作台
        </button>
        <small>{reason || error}</small>
      </div>
    </main>
  )
}
