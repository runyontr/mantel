import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** Per-screen zoom of the hour rows in Day, 3 Day and Week. A multiplier on the base
 *  hour height (which already carries the display-size setting), kept in localStorage so
 *  the wall keeps its zoom across reloads while a phone keeps its own. */
const KEY = 'mantel.hourZoom'
export const MAX_ZOOM = 2.5

export function readZoom(): number {
  try {
    const v = Number(localStorage.getItem(KEY))
    return Number.isFinite(v) && v > 0 ? v : 1
  } catch {
    return 1
  }
}

function saveZoom(z: number) {
  try {
    localStorage.setItem(KEY, String(z))
  } catch {
    // Private window or blocked storage: the zoom just doesn't survive a reload.
  }
}

/** The smallest zoom shows every hour of the day in the space available; the largest is
 *  MAX_ZOOM. `fitAll` is the zoom at which the whole day fits, or 0 when unknown. */
export function clampZoom(z: number, fitAll: number): number {
  const min = fitAll > 0 ? Math.min(fitAll, 1) : 0.25
  return Math.min(MAX_ZOOM, Math.max(min, z))
}

/** Where the time under a finger sits, as hours into the grid. `focusY` is pixels from
 *  the scroller's top edge; `gridTop` is where the first hour row starts in the
 *  scroller's content, i.e. the height of the header above it. */
export function hoursAt(scrollTop: number, focusY: number, gridTop: number, hourPx: number): number {
  return (scrollTop + focusY - gridTop) / hourPx
}

/** The scrollTop that puts `hoursIn` back under `focusY` once rows are `hourPx` tall. */
export function scrollTopFor(hoursIn: number, focusY: number, gridTop: number, hourPx: number): number {
  return Math.max(0, gridTop + hoursIn * hourPx - focusY)
}

export function useHourZoom() {
  const [zoom, setZoom] = useState(readZoom)
  useEffect(() => saveZoom(zoom), [zoom])
  return [zoom, setZoom] as const
}

interface PinchOptions {
  /** Off: pinches and Ctrl+wheel are left to the browser. */
  enabled: boolean
  /** Hour height in px at zoom 1. */
  baseHour: number
  /** Number of hour rows drawn. */
  hours: number
  zoom: number
  setZoom: (z: number) => void
}

/**
 * Two-finger pinch (touch) and Ctrl/trackpad-pinch wheel on a time-grid scroller change
 * the zoom, keeping the time between the fingers in place. Touch events rather than
 * pointer events: the scroller's `touch-action: pan-x pan-y` hands two-finger movement to
 * the browser as a pan, which cancels pointer streams, whereas a non-passive touchmove
 * can still claim the gesture with preventDefault.
 */
export function usePinchZoom(scroller: RefObject<HTMLElement | null>, opts: PinchOptions) {
  const o = useRef(opts)
  o.current = opts
  // The scroll position to restore once the new hour height has been laid out.
  const anchor = useRef<{ focusY: number; hoursIn: number } | null>(null)

  /** Pixels from the scroller's content top to the first hour row. */
  const gridTop = (el: HTMLElement) => {
    const gutter = el.querySelector<HTMLElement>('.timegrid__gutter')
    if (!gutter) return 0
    return gutter.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
  }

  /** Zoom at which every hour fits in the visible height below the header. */
  const fitAll = (el: HTMLElement) => {
    const { baseHour, hours } = o.current
    const avail = el.clientHeight - gridTop(el)
    return baseHour > 0 && hours > 0 && avail > 0 ? avail / (hours * baseHour) : 0
  }

  const zoomAround = (el: HTMLElement, next: number, clientY: number) => {
    const { baseHour, zoom } = o.current
    const z = clampZoom(next, fitAll(el))
    if (Math.abs(z - zoom) < 0.001) return
    const focusY = clientY - el.getBoundingClientRect().top
    const top = gridTop(el)
    anchor.current = { focusY, hoursIn: hoursAt(el.scrollTop, focusY, top, baseHour * zoom) }
    o.current.setZoom(z)
  }

  // Apply the anchored scroll after the re-render with the new height, before paint.
  useLayoutEffect(() => {
    const el = scroller.current
    const a = anchor.current
    if (!el || !a) return
    anchor.current = null
    el.scrollTop = scrollTopFor(a.hoursIn, a.focusY, gridTop(el), opts.baseHour * opts.zoom)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.zoom, opts.baseHour])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let start: { dist: number; zoom: number } | null = null
    let frame = 0
    let pending: { zoom: number; y: number } | null = null

    const flush = () => {
      frame = 0
      if (pending) zoomAround(el, pending.zoom, pending.y)
      pending = null
    }
    const schedule = (zoom: number, y: number) => {
      pending = { zoom, y }
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const spread = (t: TouchList) => Math.abs(t[0].clientY - t[1].clientY)
    // Vertical spread only: the hour rows only stretch vertically, so a sideways pinch
    // should not zoom them. A floor keeps two fingers laid side by side from dividing by ~0.
    const dist = (t: TouchList) => Math.max(40, spread(t))

    const onStart = (e: TouchEvent) => {
      if (!o.current.enabled) return
      if (e.touches.length === 2) start = { dist: dist(e.touches), zoom: o.current.zoom }
    }
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return
      if (e.cancelable) e.preventDefault()
      const mid = (e.touches[0].clientY + e.touches[1].clientY) / 2
      schedule((start.zoom * dist(e.touches)) / start.dist, mid)
    }
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null
    }
    // Ctrl + wheel is what a Mac trackpad pinch sends to a page, and what a mouse user
    // would try. Without preventDefault it zooms the whole page.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !o.current.enabled) return
      e.preventDefault()
      const z = pending?.zoom ?? o.current.zoom
      schedule(z * Math.exp(-e.deltaY / 200), e.clientY)
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onEnd, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.removeEventListener('wheel', onWheel)
      if (frame) cancelAnimationFrame(frame)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller])
}
