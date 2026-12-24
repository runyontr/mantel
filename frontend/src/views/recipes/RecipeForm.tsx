import { useEffect, useState, type FormEvent } from 'react'
import type { RecipeStep } from '../../api/recipes'
import { acquireReloadGuard } from '../../hooks/useVersionPoll'
import { readDraft, type RecipeDraft, type RecipeValues } from './recipeText'

/** Typing a recipe in, or changing one. `initial` is read once, so a recipe that refreshes
 *  in the background never replaces what is being typed. */
export function RecipeForm({
  initial,
  originalSteps,
  reference,
  saving,
  error,
  onSave,
  onCancel,
}: {
  initial: RecipeDraft
  /** The steps being edited, for the section names the form doesn't show. */
  originalSteps?: RecipeStep[]
  /** Text to copy from: the page we couldn't read, or what was shared. */
  reference?: string | null
  saving: boolean
  error: Error | null
  onSave: (values: RecipeValues) => void
  onCancel?: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)

  // A half-typed recipe must survive a deploy landing mid-edit (see useVersionPoll).
  useEffect(() => acquireReloadGuard(), [])

  const set = (changes: Partial<RecipeDraft>) => {
    setDraft({ ...draft, ...changes })
    setProblem(null)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const result = readDraft(draft, originalSteps)
    if ('problem' in result) setProblem(result.problem)
    else onSave(result.values)
  }

  const message = problem ?? (error && `That didn't save. ${error.message}`)
  return (
    <form className="recipeform" onSubmit={submit}>
      <label className="field">
        Name
        <input value={draft.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      </label>
      {reference && (
        <details className="recipeform__reference">
          <summary>Text to copy from</summary>
          <div className="recipeform__text">{reference}</div>
        </details>
      )}
      <label className="field">
        Ingredients, one per line
        <textarea
          rows={8}
          value={draft.ingredients}
          placeholder={'2 onions\n500 g minced beef'}
          onChange={(e) => set({ ingredients: e.target.value })}
        />
      </label>
      <label className="field">
        Steps, one per line
        <textarea
          rows={10}
          value={draft.steps}
          placeholder={'Chop the onions.\nBrown the beef for 10 minutes.'}
          onChange={(e) => set({ steps: e.target.value })}
        />
      </label>
      <label className="field recipeform__servings">
        Servings (optional)
        <input inputMode="numeric" value={draft.servings} onChange={(e) => set({ servings: e.target.value })} />
      </label>
      {message && (
        <p className="modal__error" role="alert">
          {message}
        </p>
      )}
      <div className="recipe__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
