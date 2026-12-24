import { describe, expect, it } from 'vitest'
import type { Recipe } from '../../api/recipes'
import { asksBeforeReplacing, draftOf, readDraft, sectionsOf, timeText, yieldText } from './recipeText'

const steps = [
  { section: null, text: 'Heat the oven' },
  { section: 'Sauce', text: 'Chop' },
  { section: 'Sauce', text: 'Simmer' },
  { section: 'Pasta', text: 'Boil' },
]
const recipe = {
  id: 1,
  status: 'ready',
  title: 'Pasta',
  site_name: 'example.com',
  ingredients: ['1 onion', '200 g pasta'],
  steps,
  servings: 4,
} as Recipe

function read(changes: Partial<ReturnType<typeof draftOf>>, original?: Recipe) {
  const result = readDraft({ ...draftOf(original ?? null), ...changes }, original?.steps)
  if ('problem' in result) throw new Error(result.problem)
  return result.values
}

describe('readDraft', () => {
  it('gives back what it was opened with', () => {
    expect(read({}, recipe)).toEqual({
      title: 'Pasta',
      ingredients: ['1 onion', '200 g pasta'],
      steps,
      servings: 4,
    })
  })

  it('reads one ingredient and one step per line, skipping blank ones', () => {
    const values = read({ title: ' Tea ', ingredients: 'tea\n\n water \n', steps: 'Boil\r\n\r\nPour' })
    expect(values).toEqual({
      title: 'Tea',
      ingredients: ['tea', 'water'],
      steps: [
        { section: null, text: 'Boil' },
        { section: null, text: 'Pour' },
      ],
      servings: null,
    })
  })

  // The form shows no section names, so losing them would go unnoticed until cooking.
  it('keeps the section of a reworded step', () => {
    const { steps: out } = read({ steps: 'Heat the oven\nChop\nSimmer\nBoil well' }, recipe)
    expect(out.map((s) => s.section)).toEqual([null, 'Sauce', 'Sauce', 'Pasta'])
  })

  it('puts an added step in the section it was added to', () => {
    const { steps: out } = read({ steps: 'Heat the oven\nChop\nStir\nSimmer\nBoil' }, recipe)
    expect(out.map((s) => s.section)).toEqual([null, 'Sauce', 'Sauce', 'Sauce', 'Pasta'])
  })

  it('keeps the other sections when a step is removed', () => {
    const { steps: out } = read({ steps: 'Chop\nSimmer\nBoil' }, recipe)
    expect(out.map((s) => s.section)).toEqual(['Sauce', 'Sauce', 'Pasta'])
  })

  it('says what is missing', () => {
    const problem = (changes: object) => readDraft({ ...draftOf(recipe), ...changes }, steps)
    expect(problem({ title: ' ' })).toEqual({ problem: 'Give it a name.' })
    expect(problem({ ingredients: '\n' })).toEqual({ problem: 'Add at least one ingredient.' })
    expect(problem({ steps: '' })).toEqual({ problem: 'Add at least one step.' })
    expect(problem({ servings: '4-6' })).toEqual({
      problem: 'Servings should be a whole number from 1 to 1000.',
    })
  })

  it('takes the same servings as the server, 1 to 1000', () => {
    expect(read({ servings: '1' }, recipe).servings).toBe(1)
    expect(read({ servings: '1000' }, recipe).servings).toBe(1000)
    for (const servings of ['0', '1001', '10000']) {
      expect(readDraft({ ...draftOf(recipe), servings })).toHaveProperty('problem')
    }
  })
})

describe('draftOf', () => {
  it('leaves the title empty when it is only the name of the site', () => {
    expect(draftOf({ ...recipe, status: 'failed', title: 'example.com' }).title).toBe('')
    expect(draftOf({ ...recipe, status: 'needs_parsing', title: 'Pasta' }).title).toBe('Pasta')
  })
})

describe('sectionsOf', () => {
  it('groups steps and keeps counting across sections', () => {
    expect(sectionsOf(steps).map((g) => [g.section, g.start, g.steps.length])).toEqual([
      [null, 1, 1],
      ['Sauce', 2, 2],
      ['Pasta', 4, 1],
    ])
  })
})

describe('yieldText', () => {
  it('uses the site’s words unless the servings were changed since', () => {
    expect(yieldText({ yield_text: '24 cookies', servings: 24 })).toBe('24 cookies')
    expect(yieldText({ yield_text: '4', servings: 4 })).toBe('Serves 4')
    expect(yieldText({ yield_text: '6 servings', servings: 4 })).toBe('Serves 4')
    expect(yieldText({ yield_text: 'one loaf', servings: null })).toBe('one loaf')
    expect(yieldText({ yield_text: null, servings: null })).toBeNull()
  })
})

describe('timeText', () => {
  it('is hours and minutes', () => {
    expect([null, 45, 60, 75].map(timeText)).toEqual([null, '45 min', '1 h', '1 h 15 min'])
  })
})

describe('asksBeforeReplacing', () => {
  const planned = { day: '2026-12-24', text: 'Pizza', recipe_id: null }
  it('asks only when another dinner would be lost', () => {
    expect(asksBeforeReplacing(planned, recipe)).toBe(true)
    expect(asksBeforeReplacing(undefined, recipe)).toBe(false)
    expect(asksBeforeReplacing({ ...planned, text: 'pasta ' }, recipe)).toBe(false)
    expect(asksBeforeReplacing({ ...planned, recipe_id: 1 }, recipe)).toBe(false)
  })
})
