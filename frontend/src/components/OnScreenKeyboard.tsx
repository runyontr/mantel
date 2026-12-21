import { useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ROWS, backspace, charFor, shouldCapitalize, typableField, typeText, type Edit, type Key } from './osk'

/**
 * A keyboard for the kitchen wall. It slides up whenever a text box is focused -- the
 * "Add an item" box on a list, an event's title -- and goes away when focus leaves.
 *
 * Only the wall renders it (see App.tsx). It is portalled to <body> because the app shell
 * carries a burn-in transform, and a transformed ancestor would pin `position: fixed` to
 * the shell instead of the screen (the same reason EventModal is portalled). While it is
 * up, `--osk-height` shrinks the shell and any modal so nothing hides behind it.
 *
 * Keys never take focus: pointerdown is cancelled, so the text box keeps its caret and the
 * keys edit it in place through the same "input" event real typing fires, which is what
 * React's onChange listens to.
 */

type Field = HTMLInputElement | HTMLTextAreaElement

function fieldOf(el: Element | null): Field | null {
  if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) return null
  const ok = typableField({
    tag: el.tagName,
    type: el instanceof HTMLInputElement ? el.type : 'textarea',
    readOnly: el.readOnly,
    disabled: el.disabled,
    inputMode: el.inputMode,
    optOut: el.dataset.osk === 'off',
  })
  return ok ? el : null
}

function readEdit(el: Field): Edit {
  // Number and email inputs have no selection API; treat the caret as being at the end.
  const n = el.value.length
  let start: number | null = null
  let end: number | null = null
  try {
    start = el.selectionStart
    end = el.selectionEnd
  } catch {
    /* no selection on this input type */
  }
  return { value: el.value, start: start ?? n, end: end ?? start ?? n }
}

function writeEdit(el: Field, e: Edit) {
  // React remembers the value it last rendered and ignores a plain `el.value = ...`.
  // Setting it through the prototype's setter, then firing "input", is what typing does.
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, e.value)
  try {
    el.setSelectionRange(e.start, e.end)
  } catch {
    /* no selection on this input type */
  }
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function pressEnter(el: Field) {
  if (el instanceof HTMLTextAreaElement) {
    writeEdit(el, typeText(readEdit(el), '\n'))
    return
  }
  const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
  const unhandled = el.dispatchEvent(new KeyboardEvent('keydown', init))
  el.dispatchEvent(new KeyboardEvent('keyup', init))
  if (unhandled && el.form) el.form.requestSubmit()
}

const LABELS: Record<Exclude<Key['kind'], 'char'>, string> = {
  backspace: '⌫',
  shift: '⇧',
  space: 'space',
  enter: 'Enter',
  hide: '⌄',
}

const NAMES: Record<Exclude<Key['kind'], 'char'>, string> = {
  backspace: 'Backspace',
  shift: 'Shift',
  space: 'Space',
  enter: 'Enter',
  hide: 'Hide keyboard',
}

export function OnScreenKeyboard() {
  const [field, setField] = useState<Field | null>(null)
  const [shift, setShift] = useState(false)
  // Re-render when the field's text changes, so the automatic capital follows the caret.
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const panel = useRef<HTMLDivElement>(null)
  const repeat = useRef<{ delay?: number; every?: number }>({})

  // Follow focus. A field losing focus to another field fires focusout then focusin, so
  // decide on the next tick from whatever ends up focused.
  useEffect(() => {
    let t = 0
    const settle = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => setField(fieldOf(document.activeElement)), 0)
    }
    document.addEventListener('focusin', settle)
    document.addEventListener('focusout', settle)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('focusin', settle)
      document.removeEventListener('focusout', settle)
    }
  }, [])

  // A field can vanish while focused (its modal closed, its widget re-rendered) without a
  // focusout. Don't leave the keyboard up over nothing.
  useEffect(() => {
    if (!field) return
    const onInput = () => bump()
    field.addEventListener('input', onInput)
    field.addEventListener('select', onInput)
    const t = window.setInterval(() => {
      if (!field.isConnected || document.activeElement !== field) setField(fieldOf(document.activeElement))
    }, 500)
    return () => {
      field.removeEventListener('input', onInput)
      field.removeEventListener('select', onInput)
      window.clearInterval(t)
    }
  }, [field])

  // Make room, then bring the field into view above the keys.
  useLayoutEffect(() => {
    const root = document.documentElement
    if (!field || !panel.current) {
      root.style.removeProperty('--osk-height')
      return
    }
    root.style.setProperty('--osk-height', `${panel.current.offsetHeight}px`)
    const raf = requestAnimationFrame(() => field.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
    return () => cancelAnimationFrame(raf)
  }, [field])

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty('--osk-height')
    },
    [],
  )

  // Backspace held down keeps deleting, like a real key.
  function stopRepeat() {
    window.clearTimeout(repeat.current.delay)
    window.clearInterval(repeat.current.every)
    repeat.current = {}
  }

  useEffect(() => () => stopRepeat(), [])

  if (!field) return null

  const edit = readEdit(field)
  const upper = shift || shouldCapitalize(edit)

  const press = (key: Key) => {
    if (!field.isConnected) return
    if (key.kind === 'hide') {
      field.blur()
      setField(null)
      return
    }
    if (key.kind === 'shift') {
      setShift((s) => !s)
      return
    }
    if (key.kind === 'enter') {
      pressEnter(field)
      setShift(false)
      // The box usually empties itself on Enter (the list's Add), after this handler.
      window.setTimeout(bump, 0)
      return
    }
    const current = readEdit(field)
    if (key.kind === 'backspace') writeEdit(field, backspace(current))
    else writeEdit(field, typeText(current, charFor(key, shift || shouldCapitalize(current))))
    if (key.kind === 'char') setShift(false)
    bump()
  }

  const down = (key: Key) => (e: PointerEvent) => {
    // Keep focus (and the caret) in the text box.
    e.preventDefault()
    press(key)
    if (key.kind === 'backspace') {
      stopRepeat()
      repeat.current.delay = window.setTimeout(() => {
        repeat.current.every = window.setInterval(() => press(key), 70)
      }, 450)
    }
  }

  return createPortal(
    <div
      ref={panel}
      className="osk"
      role="group"
      aria-label="On-screen keyboard"
      onMouseDown={(e) => e.preventDefault()}
      onPointerUp={stopRepeat}
      onPointerCancel={stopRepeat}
      onPointerLeave={stopRepeat}
    >
      <div className="osk__rows">
        {ROWS.map((row, r) => (
          <div className="osk__row" key={r}>
            {row.map((key, k) => {
              const label = key.kind === 'char' ? charFor(key, upper) : LABELS[key.kind]
              return (
                <button
                  key={k}
                  type="button"
                  tabIndex={-1}
                  className={`osk__key osk__key--${key.kind}`}
                  data-on={key.kind === 'shift' && upper ? '' : undefined}
                  style={{ flexGrow: key.width ?? 1 }}
                  aria-label={key.kind === 'char' ? label : NAMES[key.kind]}
                  onPointerDown={down(key)}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {label}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
