import type { PlannedDinner, Recipe, RecipeStep } from '../../api/recipes'

/** The recipe form's fields, as typed. */
export interface RecipeDraft {
  title: string
  ingredients: string
  steps: string
  servings: string
}

export interface RecipeValues {
  title: string
  ingredients: string[]
  steps: RecipeStep[]
  servings: number | null
}

const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ')
const linesOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

export function draftOf(recipe: Recipe | null | undefined): RecipeDraft {
  if (!recipe) return { title: '', ingredients: '', steps: '', servings: '' }
  // Until a page has been read, its recipe is named after the site.
  const placeholder = recipe.status !== 'ready' && recipe.title === recipe.site_name
  return {
    title: placeholder ? '' : recipe.title,
    ingredients: recipe.ingredients.map(oneLine).join('\n'),
    steps: recipe.steps.map((s) => oneLine(s.text)).join('\n'),
    servings: recipe.servings === null ? '' : String(recipe.servings),
  }
}

/** The form shows steps without their section names, so work out which each belongs to:
 *  an unchanged step keeps its own, a reworded one keeps its place's, and a new one joins
 *  the step above it. */
function withSections(lines: string[], original: RecipeStep[]): RecipeStep[] {
  const left = original.map((s) => ({ section: s.section, text: oneLine(s.text).trim() }))
  const steps: RecipeStep[] = []
  lines.forEach((text, i) => {
    const same = left.findIndex((s) => s.text === text)
    let section = steps.at(-1)?.section ?? null
    if (same >= 0) section = left.splice(same, 1)[0].section
    else if (lines.length === original.length) section = original[i].section
    steps.push({ section, text })
  })
  return steps
}

export function readDraft(
  draft: RecipeDraft,
  original: RecipeStep[] = [],
): { values: RecipeValues } | { problem: string } {
  const title = draft.title.trim()
  const ingredients = linesOf(draft.ingredients)
  const steps = linesOf(draft.steps)
  const servings = draft.servings.trim()
  if (!title) return { problem: 'Give it a name.' }
  if (!ingredients.length) return { problem: 'Add at least one ingredient.' }
  if (!steps.length) return { problem: 'Add at least one step.' }
  if (servings && !/^([1-9]\d{0,2}|1000)$/.test(servings)) {
    return { problem: 'Servings should be a whole number from 1 to 1000.' }
  }
  return {
    values: {
      title,
      ingredients,
      steps: withSections(steps, original),
      servings: servings ? Number(servings) : null,
    },
  }
}

/** Consecutive steps under the same heading. `start` is the first one's number. */
export function sectionsOf(steps: RecipeStep[]) {
  const groups: { section: string | null; start: number; steps: RecipeStep[] }[] = []
  steps.forEach((step, i) => {
    const last = groups.at(-1)
    if (last && last.section === step.section) last.steps.push(step)
    else groups.push({ section: step.section, start: i + 1, steps: [step] })
  })
  return groups
}

/** The site's own words ("24 cookies") while they still agree with the servings. */
export function yieldText({ yield_text, servings }: Pick<Recipe, 'yield_text' | 'servings'>): string | null {
  const agrees = servings === null || Number(yield_text?.match(/\d+/)?.[0]) === servings
  if (yield_text && agrees && /\p{L}/u.test(yield_text)) return yield_text
  return servings === null ? yield_text : `Serves ${servings}`
}

export function timeText(minutes: number | null): string | null {
  if (!minutes) return null
  const [h, m] = [Math.floor(minutes / 60), minutes % 60]
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ')
}

/** Whether making this recipe tonight's dinner would lose a different plan. */
export function asksBeforeReplacing(
  planned: PlannedDinner | undefined,
  recipe: Pick<Recipe, 'id' | 'title'>,
): planned is PlannedDinner {
  if (!planned || planned.recipe_id === recipe.id) return false
  return planned.text.trim().toLowerCase() !== recipe.title.trim().toLowerCase()
}
