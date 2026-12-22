/**
 * The wall's on-screen keyboard, the parts that need no browser: which fields get it, the
 * key layout, and what a key does to a field's text. OnScreenKeyboard.tsx puts these on screen.
 *
 * The kitchen touchscreen has no physical keyboard and Chromium in kiosk mode shows no system
 * one, so without this every "Add" box on the wall was dead.
 */

export type Key =
  | { kind: 'char'; value: string; width?: number }
  | { kind: 'backspace' | 'shift' | 'space' | 'enter' | 'hide' | 'mic'; width?: number }

const chars = (s: string): Key[] => [...s].map((value) => ({ kind: 'char', value }))

/** Five rows, each 11.5 units wide so the keys line up. Letters are stored lower-case;
 *  shift (or the automatic capital at the start of a field) upper-cases them. */
export const ROWS: Key[][] = [
  [...chars('1234567890'), { kind: 'backspace', width: 1.5 }],
  [...chars('qwertyuiop'), { kind: 'char', value: '-', width: 1.5 }],
  [...chars("asdfghjkl'"), { kind: 'enter', width: 1.5 }],
  [{ kind: 'shift', width: 1.5 }, ...chars('zxcvbnm,.?')],
  // The mic types by voice (dictation.ts).
  [...chars('@/&'), { kind: 'mic' }, { kind: 'space', width: 4 }, ...chars(':!'), { kind: 'hide', width: 1.5 }],
]

/** Input types that take typed text. Date and time pickers bring their own UI. */
const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number'])

export interface FieldInfo {
  tag: string
  type: string
  readOnly: boolean
  disabled: boolean
  /** inputmode="none" is how a field says it never wants a keyboard. */
  inputMode?: string
  /** data-osk="off" opts a field out explicitly. */
  optOut?: boolean
}

export function typableField(f: FieldInfo): boolean {
  if (f.readOnly || f.disabled || f.optOut || f.inputMode === 'none') return false
  const tag = f.tag.toUpperCase()
  if (tag === 'TEXTAREA') return true
  return tag === 'INPUT' && TEXT_TYPES.has(f.type.toLowerCase())
}

/** A field's text and selection. start === end is a plain caret. */
export interface Edit {
  value: string
  start: number
  end: number
}

function clamp(e: Edit): Edit {
  const n = e.value.length
  const start = Math.max(0, Math.min(e.start, n))
  return { value: e.value, start, end: Math.max(start, Math.min(e.end, n)) }
}

/** Type text over the selection, leaving the caret after it. */
export function typeText(edit: Edit, text: string): Edit {
  const e = clamp(edit)
  const value = e.value.slice(0, e.start) + text + e.value.slice(e.end)
  const caret = e.start + text.length
  return { value, start: caret, end: caret }
}

/** Delete the selection, or the character before the caret. */
export function backspace(edit: Edit): Edit {
  const e = clamp(edit)
  if (e.start !== e.end) return typeText(e, '')
  if (e.start === 0) return e
  // Step back over a whole surrogate pair (an emoji), never half of one.
  const before = [...e.value.slice(0, e.start)]
  before.pop()
  const head = before.join('')
  return { value: head + e.value.slice(e.start), start: head.length, end: head.length }
}

/** Capitalise the first letter of the field and of each new sentence, the way a phone
 *  does: list items and event titles both read "Paper towels", not "paper towels". */
export function shouldCapitalize(edit: Edit): boolean {
  const before = edit.value.slice(0, Math.min(edit.start, edit.end))
  return before.trim() === '' || /[.!?]\s+$/.test(before)
}

/** The character a key types, given the shift state. */
export function charFor(key: Key, upper: boolean): string {
  if (key.kind === 'space') return ' '
  if (key.kind !== 'char') return ''
  return upper ? key.value.toUpperCase() : key.value
}
