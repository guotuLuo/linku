import { useEffect, useRef, useState, type KeyboardEvent as Key, type RefObject } from 'react'

const vertical = ['ArrowUp', 'ArrowDown', 'Home', 'End']
const plain = (e: Key) =>
  !e.defaultPrevented &&
  !e.ctrlKey &&
  !e.metaKey &&
  !e.shiftKey &&
  !e.altKey &&
  !e.nativeEvent.isComposing &&
  e.keyCode !== 229

function focus(item: HTMLElement) {
  item.focus({ preventScroll: true })
  item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// Move keyboard focus without triggering actions. Enter / Space retain the
// native button behavior, and Tab can still leave a flyout.
export function moveFocus(e: Key, root: HTMLElement, selector: string, wrap = false, horizontal = false) {
  const key = horizontal
    ? { ArrowLeft: 'ArrowUp', ArrowRight: 'ArrowDown', Home: 'Home', End: 'End' }[e.key]
    : e.key
  if (!plain(e) || !key || !vertical.includes(key)) return
  if (e.target instanceof HTMLInputElement && (key === 'Home' || key === 'End')) return
  const items = [...root.querySelectorAll<HTMLElement>(selector)].filter(
    (el) => !el.matches(':disabled') && el.getClientRects().length
  )
  if (!items.length) return
  const index = items.indexOf(e.target as HTMLElement)
  const last = items.length - 1
  let next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? last
        : key === 'ArrowUp'
          ? index === -1
            ? last
            : index - 1
          : index + 1
  next = wrap ? (next + items.length) % items.length : Math.max(0, Math.min(last, next))
  e.preventDefault()
  e.stopPropagation()
  focus(items[next])
}

export function sidebarKeys(e: Key<HTMLDivElement>) {
  if (!plain(e) || !(e.target instanceof HTMLButtonElement)) return
  const item = e.target
  const row = item.closest<HTMLElement>('.projectGroup')
  const toggle = row?.querySelector<HTMLButtonElement>('.folderFold[aria-expanded]')
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const open = e.key === 'ArrowRight'
    const folder = item.matches('.folderName,.folderFold')
    const control = folder ? toggle : item.matches('.sectionToggle') ? item : null
    if (control || row) {
      e.preventDefault()
      if (control && control.getAttribute('aria-expanded') !== String(open)) control.click()
      else if (!open && row && !folder) row.querySelector<HTMLButtonElement>('.folderName')?.focus()
      else if (open && row && folder) row.querySelector<HTMLButtonElement>('.thread')?.focus()
    }
    return
  }
  moveFocus(e, e.currentTarget, '.sectionToggle,.folderName,.navitem')
}

const layer = '.popupBase,.recentAccess,.modePicker'
const buttons = '.miniMenu button,.scopePicker button'
export function composerKeys(e: Key<HTMLDivElement>) {
  if (!plain(e) || !(e.target instanceof HTMLButtonElement)) return
  const root = e.target.closest<HTMLElement>(layer)
  if (!root) return
  if (e.target.matches('[aria-expanded=false]') && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
    // Only open actual menus. The "编码" button can also be a mode switch.
    if (root.matches('.modePicker') && e.target.getAttribute('aria-pressed') !== 'true') return
    e.preventDefault()
    const up = e.key === 'ArrowUp'
    e.target.click()
    requestAnimationFrame(() => {
      const items = root.querySelectorAll<HTMLButtonElement>(
        '.miniMenu button:not(:disabled),.scopePicker button:not(:disabled)'
      )
      const target = items[up ? items.length - 1 : 0]
      if (target && root.contains(document.activeElement)) focus(target)
    })
  } else moveFocus(e, root, buttons, true)
}

export function useDismissLayer<T extends HTMLElement>(
  ref: RefObject<T | null>,
  active: boolean,
  dismiss: () => void,
  selector?: string
) {
  const close = useRef(dismiss)
  close.current = dismiss
  useEffect(() => {
    if (!active) return
    const content = ref.current
    const root = selector ? content?.querySelector<HTMLElement>(selector)?.parentElement : content
    if (!root) return
    function outside(e: Event) {
      if (e.target instanceof Node && !root?.contains(e.target)) close.current()
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      const trigger = root?.querySelector<HTMLButtonElement>('button[aria-expanded=true]')
      close.current()
      trigger?.focus({ preventScroll: true })
    }
    const blur = () => close.current()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', blur)
    }
  }, [active, ref, selector])
}

// Browsing sent text is transient. Do not save it as a draft unless the user
// actually edits it. Preserve the current draft, selection and IME behavior.
export function useRecall(scope: string) {
  const [preview, show] = useState<{ scope: string; items: string[]; at: number } | null>(null)
  useEffect(() => show(null), [scope])
  const current = preview?.scope === scope ? preview : null
  const reset = () => show(null)
  function navigate(e: Key<HTMLTextAreaElement | HTMLInputElement>, history: () => string[]) {
    if (!plain(e)) return false
    const el = e.currentTarget
    if (current && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      reset()
      return true
    }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key) || el.selectionStart !== el.selectionEnd) return false
    if (!current && (el.value !== '' || e.key !== 'ArrowUp')) return false
    if (current && el.value.includes('\n')) {
      const pos = el.selectionStart ?? 0
      if ((e.key === 'ArrowUp' ? el.value.slice(0, pos) : el.value.slice(pos)).includes('\n')) return false
    }
    const items = current?.items ?? history()
    if (!items.length) return false
    const at = Math.min(items.length - 1, (current?.at ?? -1) + (e.key === 'ArrowUp' ? 1 : -1))
    e.preventDefault()
    e.stopPropagation()
    show(at < 0 ? null : { items, scope, at })
    requestAnimationFrame(() => {
      if (document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length)
    })
    return true
  }
  return { value: current?.items[current.at], reset, navigate }
}
