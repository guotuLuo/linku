import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Download,
  FolderSymlink,
  Archive,
  ArchiveRestore,
  Columns2,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  X,
} from 'lucide-react'
import type { Thread, Perform } from '../shared/contracts'

export interface MenuAnchor {
  trigger: HTMLButtonElement
  rename: () => void
  point?: { x: number; y: number }
}

interface MenuProps {
  anchor: MenuAnchor
  thread: Thread
  primary: boolean
  secondary: boolean
  split: boolean
  perform: Perform
  openSplit: () => void
  closeSplit: () => void
  transfer: () => void
  download: () => void
  details: () => void
  remove: () => void
  dismiss: () => void
}

export function SidebarMenu({
  anchor,
  dismiss,
  label,
  children,
}: {
  anchor: Pick<MenuAnchor, 'trigger' | 'point'>
  dismiss: () => void
  label: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    const { trigger, point } = anchor
    const rect = trigger.getBoundingClientRect()
    const edge = 6
    const top = document.documentElement.classList.contains('native') ? 48 : edge
    const x = point?.x ?? rect.right
    const y = point?.y ?? rect.bottom + 3
    const above = (point?.y ?? rect.top) - menu.offsetHeight - 3
    menu.style.left = Math.max(edge, Math.min(x, innerWidth - menu.offsetWidth - edge)) + 'px'
    menu.style.top = Math.max(top, y + menu.offsetHeight + edge > innerHeight ? above : y) + 'px'
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!point && trigger.getAttribute('aria-expanded') === 'true' && trigger.contains(e.target as Node)) return
      if (!menu.contains(e.target as Node)) dismiss()
    }
    // The browser may deliver the scroll that revealed the row after contextmenu.
    const dismissIfMoved = () => {
      const current = trigger.getBoundingClientRect()
      if (!trigger.isConnected || current.top !== rect.top || current.left !== rect.left) dismiss()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', dismissIfMoved, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', dismissIfMoved, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [anchor, dismiss])
  return createPortal(
    <div
      className="threadMenu"
      role="menu"
      aria-label={label}
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          dismiss()
          anchor.trigger.focus({ preventScroll: true })
          return
        }
        const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const i = options.indexOf(document.activeElement as HTMLButtonElement)
        const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: options.length - 1 }[e.key]
        if (options.length && typeof next === 'number') {
          e.preventDefault()
          options[(next + options.length) % options.length].focus()
        }
      }}
    >
      {children}
    </div>,
    document.body
  )
}

export function ThreadMenu({
  anchor,
  thread,
  primary,
  secondary,
  split,
  perform,
  openSplit,
  closeSplit,
  details,
  transfer,
  download,
  remove,
  dismiss,
}: MenuProps) {
  const busy = thread.pairs.at(-1)?.status === 'busy'
  const item = (
    icon: React.ReactNode,
    label: string,
    action: () => void,
    disabled = false,
    shortcut?: string
  ) => (
    <button
      type="button"
      role="menuitem"
      aria-label={label}
      disabled={disabled}
      className={action === remove ? 'danger' : undefined}
      onClick={() => {
        dismiss()
        action()
      }}
    >
      {icon}
      {label}
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
  return (
    <SidebarMenu anchor={anchor} dismiss={dismiss} label={thread.title}>
      {!secondary && !thread.archived && item(<Columns2 />, primary ? '分屏查看' : '在右侧打开', openSplit)}
      {split && (primary || secondary) && item(<X />, '关闭分屏', closeSplit)}
      {item(<PanelRight />, '会话详情', details)}
      {item(
        <FolderSymlink />,
        thread.projectId ? '转为普通会话' : '转为项目会话',
        transfer,
        !thread.pairs.some((p) => p.status === 'done')
      )}
      {item(<Download />, '导出会话', download, !thread.pairs.length)}
      <div role="separator" />
      {item(<Pencil />, '重命名', anchor.rename, false, 'F2')}
      {item(thread.pinned ? <PinOff /> : <Pin />, thread.pinned ? '取消置顶' : '置顶会话', () =>
        perform('update-thread', { id: thread.id, pinned: !thread.pinned })
      )}
      {item(
        thread.archived ? <ArchiveRestore /> : <Archive />,
        thread.archived ? '恢复会话' : '归档会话',
        () => perform('update-thread', { id: thread.id, archived: !thread.archived }),
        busy && !thread.archived
      )}
      <div role="separator" />
      {item(<Trash2 />, '删除会话', remove, busy)}
    </SidebarMenu>
  )
}
