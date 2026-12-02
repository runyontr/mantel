import { useRef, type PointerEvent } from 'react'

const MIN_DISTANCE = 60
const MAX_OFF_AXIS = 80

/** Horizontal swipe to move through dates. Deliberately ignores mostly-vertical drags so
 *  scrolling a day column never changes the date. */
export function useSwipe(onSwipe: (direction: 1 | -1) => void) {
  const origin = useRef<{ x: number; y: number } | null>(null)
  // Fingers currently down. A second finger makes it a pinch, never a swipe.
  const down = useRef(new Set<number>())

  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      down.current.add(e.pointerId)
      origin.current = down.current.size === 1 ? { x: e.clientX, y: e.clientY } : null
    },
    onPointerUp: (e: PointerEvent) => {
      down.current.delete(e.pointerId)
      const from = origin.current
      origin.current = null
      if (!from) return
      const dx = e.clientX - from.x
      const dy = e.clientY - from.y
      if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dy) > MAX_OFF_AXIS) return
      onSwipe(dx < 0 ? 1 : -1)
    },
    onPointerCancel: (e: PointerEvent) => {
      down.current.delete(e.pointerId)
      origin.current = null
    },
  }
}
