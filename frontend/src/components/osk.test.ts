import { describe, expect, it } from 'vitest'
import { ROWS, backspace, charFor, shouldCapitalize, typableField, typeText } from './osk'

const width = (row: (typeof ROWS)[number]) => row.reduce((n, k) => n + (k.width ?? 1), 0)

describe('layout', () => {
  it('lines every row up at the same width', () => {
    expect(new Set(ROWS.map(width))).toEqual(new Set([11.5]))
  })
  it('has every letter and digit exactly once', () => {
    const typed = ROWS.flat().flatMap((k) => (k.kind === 'char' ? [k.value] : []))
    for (const c of 'abcdefghijklmnopqrstuvwxyz0123456789') expect(typed.filter((t) => t === c)).toHaveLength(1)
  })
})

describe('typableField', () => {
  const input = (type: string, more = {}) => ({ tag: 'INPUT', type, readOnly: false, disabled: false, ...more })
  it('takes text boxes and textareas', () => {
    expect(typableField(input('text'))).toBe(true)
    expect(typableField(input(''))).toBe(true)
    expect(typableField(input('search'))).toBe(true)
    expect(typableField({ tag: 'textarea', type: 'textarea', readOnly: false, disabled: false })).toBe(true)
  })
  it('leaves pickers, checkboxes and locked fields alone', () => {
    for (const t of ['date', 'time', 'datetime-local', 'checkbox', 'radio', 'color', 'range', 'file'])
      expect(typableField(input(t))).toBe(false)
    expect(typableField(input('text', { readOnly: true }))).toBe(false)
    expect(typableField(input('text', { disabled: true }))).toBe(false)
    expect(typableField(input('text', { inputMode: 'none' }))).toBe(false)
    expect(typableField(input('text', { optOut: true }))).toBe(false)
    expect(typableField({ tag: 'SELECT', type: 'select-one', readOnly: false, disabled: false })).toBe(false)
  })
})

describe('editing', () => {
  it('types at the caret and over a selection', () => {
    expect(typeText({ value: 'Mlk', start: 1, end: 1 }, 'i')).toEqual({ value: 'Milk', start: 2, end: 2 })
    expect(typeText({ value: 'Buy eggs', start: 4, end: 8 }, 'milk')).toEqual({ value: 'Buy milk', start: 8, end: 8 })
  })
  it('survives a caret past the end', () => {
    expect(typeText({ value: 'ab', start: 9, end: 9 }, 'c')).toEqual({ value: 'abc', start: 3, end: 3 })
  })
  it('backspaces a character, a selection, and nothing at the start', () => {
    expect(backspace({ value: 'Milkk', start: 5, end: 5 })).toEqual({ value: 'Milk', start: 4, end: 4 })
    expect(backspace({ value: 'Milk and eggs', start: 4, end: 13 })).toEqual({ value: 'Milk', start: 4, end: 4 })
    expect(backspace({ value: 'Milk', start: 0, end: 0 })).toEqual({ value: 'Milk', start: 0, end: 0 })
  })
  it('never splits an emoji in half', () => {
    expect(backspace({ value: 'Cake 🎂', start: 7, end: 7 })).toEqual({ value: 'Cake ', start: 5, end: 5 })
  })
})

describe('capitals', () => {
  it('starts a field and each sentence with a capital', () => {
    expect(shouldCapitalize({ value: '', start: 0, end: 0 })).toBe(true)
    expect(shouldCapitalize({ value: 'Milk', start: 4, end: 4 })).toBe(false)
    expect(shouldCapitalize({ value: 'Done. ', start: 6, end: 6 })).toBe(true)
    expect(shouldCapitalize({ value: 'Milk ', start: 5, end: 5 })).toBe(false)
  })
  it('upper-cases letters only when asked', () => {
    const q = ROWS[1][0]
    expect(charFor(q, true)).toBe('Q')
    expect(charFor(q, false)).toBe('q')
    expect(charFor({ kind: 'space' }, true)).toBe(' ')
    expect(charFor({ kind: 'enter' }, true)).toBe('')
  })
})
