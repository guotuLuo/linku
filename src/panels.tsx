import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { panelLimits, type Perform, type Preferences } from '../shared/contracts'

interface Layout {
  prefs: Preferences
  persist?: Perform
  mode: 'single' | 'panel' | 'split'
}
const LayoutContext = createContext<Layout | null>(null)

export function WorkbenchLayout({ className, children, ...layout }: Layout & {
  className: string
  children: React.ReactNode
}) {
  return (
    <LayoutContext.Provider value={layout}>
      <div className={className}>{children}</div>
    </LayoutContext.Provider>
  )
}

const chatMinimum = 450
const step = 16
type Drag = { id: number; x: number; width: number; before: number | null }

export function Panel({ className, children, left = false }: {
  className: string
  children: React.ReactNode
  left?: boolean
}) {
  const { prefs, persist, mode } = useContext(LayoutContext)!
  const key = left ? 'sidebarWidth' : 'panelWidth'
  const direction = left ? 1 : -1
  const { min, max } = panelLimits[key]
  const saved = prefs[key] ?? null
  const [preferred, setPreferred] = useState(saved)
  const [bounds, setBounds] = useState({ width: min, limit: max })
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<Drag | null>(null)

  useLayoutEffect(() => {
    if (!drag.current) setPreferred(saved)
  }, [saved])

  // A smaller window temporarily limits the width, without changing the saved preference.
  useLayoutEffect(() => {
    const el = panel.current!
    const parent = el.parentElement!
    const measure = () => {
      const room = parent.clientWidth
      const docked = left && mode === 'panel' && room > 1000
      // Allow for the work area's outer margin and border on Windows.
      const reserve = left && mode === 'split' && room > 900
        ? 660
        : chatMinimum + (left ? 6 : 0) + (docked ? panelLimits.panelWidth.min : 0)
      const limit = Math.max(min, Math.min(max, room - reserve))
      const width = Math.max(min, Math.min(limit, el.offsetWidth))
      setBounds(old => old.limit === limit && old.width === width ? old : { width, limit })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    observer.observe(el)
    return () => observer.disconnect()
  }, [left, mode, min, max])

  const clamp = (value: number) => Math.max(min, Math.min(bounds.limit, Math.round(value)))
  const commit = (value: number | null) => {
    setPreferred(value)
    if (persist) void persist('preferences', { [key]: value })
  }
  const cancel = () => {
    if (drag.current) setPreferred(drag.current.before)
    drag.current = null
  }
  const style = {
    '--panel-limit': bounds.limit + 'px',
    '--panel-size': preferred === null ? undefined : clamp(preferred) + 'px',
  } as React.CSSProperties
  return (
    <aside ref={panel} className={className + (preferred === null ? '' : ' panelSized')} style={style}>
      {children}
      <div
        className="panelDivider"
        role="separator"
        aria-label={left ? '调整侧栏宽度' : '调整右栏宽度'}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={bounds.limit}
        aria-valuenow={bounds.width}
        aria-valuetext={bounds.width + ' 像素'}
        title="拖动调整宽度，双击恢复默认"
        tabIndex={0}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary || drag.current) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { id: e.pointerId, x: e.clientX, width: panel.current!.offsetWidth, before: preferred }
        }}
        onPointerMove={e => {
          const d = drag.current
          if (d?.id === e.pointerId) setPreferred(clamp(d.width + direction * (e.clientX - d.x)))
        }}
        onPointerUp={e => {
          const d = drag.current
          if (d?.id !== e.pointerId) return
          drag.current = null
          const value = clamp(d.width + direction * (e.clientX - d.x))
          if (value !== d.width) commit(value)
          else setPreferred(d.before)
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onDoubleClick={() => commit(null)}
        onKeyDown={e => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          const delta = direction * (e.shiftKey ? 1 : step)
          const current = panel.current!.offsetWidth
          if (e.key === 'ArrowLeft') commit(clamp(current - delta))
          else if (e.key === 'ArrowRight') commit(clamp(current + delta))
          else if (e.key === 'Home') commit(min)
          else if (e.key === 'End') commit(bounds.limit)
          else if (e.key === 'Enter') commit(null)
          else return
          e.preventDefault()
        }}
      />
    </aside>
  )
}
