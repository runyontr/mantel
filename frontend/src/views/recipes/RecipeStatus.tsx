import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'
import { useShowOnWall, type Recipe, type RecipeSummary } from '../../api/recipes'
import { isWall } from '../../device'
import { hostOf } from './sharedUrl'

const SLOW_MS = 15_000

/** True once `waiting` has lasted long enough to say so. A new `attempt` starts over. */
export function useSlow(waiting: boolean, attempt = 0): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [waiting, attempt])
  return waiting && slow
}

/** For a row in the list; null when there is nothing to say. */
export function statusLabel(status: RecipeSummary['status']): string | null {
  if (status === 'fetching') return 'Getting the recipe…'
  return status === 'ready' ? null : "Couldn't read this one"
}

/** What happened to a link that isn't a recipe (yet), in plain words. */
export function RecipeStatusNote({ recipe, slow }: { recipe: Recipe; slow: boolean }) {
  const from = hostOf(recipe.source_url) || 'the page'
  if (recipe.status === 'ready') return null
  if (recipe.status === 'fetching') {
    return (
      <p className="recipe__note" role="status">
        {slow
          ? `${from} is taking longer than usual. The link is saved, so you can come back to it in Recipes.`
          : `Getting the recipe from ${from}…`}
      </p>
    )
  }
  if (!recipe.source_url) {
    return (
      <p className="recipe__note recipe__note--problem" role="alert">
        There was no link in what you shared. Its text is saved, and you can add the recipe by hand from it.
      </p>
    )
  }
  return (
    <p className="recipe__note recipe__note--problem" role="alert">
      {recipe.status === 'failed'
        ? `Couldn't read this one. ${recipe.error ?? ''}`.trim()
        : `Couldn't read this one. The page from ${from} opened, but we couldn't find a recipe on it.`}{' '}
      The link is saved, and you can add the recipe by hand.
    </p>
  )
}

/** 'refused' is a link the server wouldn't open; an Error is what a request ended in. */
export type Failure = Error | 'refused'

/** Below 500 the server looked at the link and won't have it; anything else may pass. */
export const isRefusal = (failure: Failure | null): boolean =>
  failure === 'refused' || (failure instanceof ApiError && failure.status < 500)

/** A shared link that never became a recipe. */
export function ShareFailure({
  failure,
  onRetry,
  onByHand,
}: {
  failure: Failure
  onRetry: () => void
  onByHand: () => void
}) {
  let why = "this phone can't reach Mantel. Check that Tailscale is on, then try again."
  if (failure === 'refused') why = 'Mantel only opens ordinary links to public web pages.'
  else if (failure instanceof ApiError) why = failure.status === 422 ? 'it is too long.' : failure.message
  return (
    <>
      <p className="recipe__note recipe__note--problem" role="alert">
        That link wasn't saved: {why}
      </p>
      <div className="recipe__actions">
        {!isRefusal(failure) && (
          <button className="btn btn--primary" onClick={onRetry}>
            Try again
          </button>
        )}
        <button className="btn" onClick={onByHand}>
          Add by hand
        </button>
      </div>
    </>
  )
}

export function ShowOnWallButton({ recipeId, big = false }: { recipeId: number; big?: boolean }) {
  const show = useShowOnWall()
  const [wall] = useState(isWall)
  return (
    <div className={big ? 'recipe__show recipe__show--big' : 'recipe__show'}>
      <button className="btn btn--primary" onClick={() => show.mutate(recipeId)} disabled={show.isPending}>
        {wall ? 'Start cooking' : 'Show on the wall'}
      </button>
      {show.isSuccess && !wall && <span role="status">It's on the wall.</span>}
      {show.isError && (
        <span className="modal__error" role="alert">
          That didn't work. {show.error.message}
        </span>
      )}
    </div>
  )
}
