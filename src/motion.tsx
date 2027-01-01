import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from 'react'

type Choice = string | number | boolean | null | undefined

// Move only the selected background. Text, hit targets, focus and scroll anchors
// must be in their final positions on the first frame, including on rapid input.
export function useSelectionMotion(group: RefObject<HTMLElement | null>, value: Choice, selector: string) {
  const previous = useRef<HTMLElement | null>(null)
  const running = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const before = previous.current
    const after = group.current?.querySelector<HTMLElement>(selector) ?? null
    previous.current = after
    if (before === after) return
    const moving = running.current
    running.current = null
    if (
      !before?.isConnected ||
      !after ||
      !group.current?.contains(before) ||
      matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches ||
      typeof KeyframeEffect === 'undefined' ||
      !('pseudoElement' in KeyframeEffect.prototype)
    ) {
      moving?.cancel()
      return
    }

    const start = before.getBoundingClientRect()
    const end = after.getBoundingClientRect()
    // Retarget a moving highlight from its actual position, not its last goal.
    const matrix = moving?.playState === 'running' && getComputedStyle(before, '::before').transform
    const current = matrix && matrix !== 'none' ? new DOMMatrixReadOnly(matrix) : null
    moving?.cancel()
    if (!start.width || !end.width || !start.height || !end.height) return
    const x = start.left + (current?.e ?? 0) - end.left
    const y = start.top + (current?.f ?? 0) - end.top
    const scale = (start.width * (current?.a ?? 1)) / end.width
    // Long jumps across sections are easier to follow as a local fade.
    const far = Math.abs(y) > 165 || Math.abs(x) > 360
    running.current = after.animate(
      far
        ? [{ opacity: 0.3 }, { opacity: 1 }]
        : [{ transform: `translate(${x}px, ${y}px) scaleX(${scale})` }, { transform: 'none' }],
      {
        pseudoElement: '::before',
        duration: far ? 120 : 195,
        easing: 'cubic-bezier(.2,.8,.2,1)',
      }
    )
  }, [group, value, selector])
}

export function ChoiceGroup({ value, ...props }: ComponentPropsWithoutRef<'div'> & { value: Choice }) {
  const ref = useRef<HTMLDivElement>(null)
  useSelectionMotion(ref, value, ':scope > button[aria-pressed=true]')
  return <div ref={ref} {...props} />
}
