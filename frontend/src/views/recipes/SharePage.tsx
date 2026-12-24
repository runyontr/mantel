import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '../../api/client'
import { useRecipe, useSaveRecipe } from '../../api/recipes'
import { RecipeForm } from './RecipeForm'
import { RecipeStatusNote, ShowOnWallButton, useSlow } from './RecipeStatus'
import { draftOf } from './recipeText'
import { hostOf, sharedUrl, type Shared } from './sharedUrl'

/** Where Android's share sheet lands (share_target in manifest.webmanifest). */
export function SharePage() {
  const [params] = useSearchParams()
  const shared = { url: params.get('url'), text: params.get('text'), title: params.get('title') }
  // Keyed, so a second share starts afresh.
  return <Share key={params.toString()} shared={shared} />
}

function Share({ shared }: { shared: Shared }) {
  const navigate = useNavigate()
  const url = sharedUrl(shared)
  const save = useSaveRecipe()
  const saveTyped = useSaveRecipe()
  const [savedId, setSavedId] = useState<number | null>(null)
  const [failure, setFailure] = useState<Error | null>(null)
  const [saving, setSaving] = useState(url !== null)
  const [attempt, setAttempt] = useState(1)
  const [typing, setTyping] = useState(false)
  const { data: recipe } = useRecipe(savedId)

  // Saves without being asked: whoever shared it has already said what they want. The ref
  // is for StrictMode, which runs effects twice.
  const attempted = useRef(0)
  const { mutateAsync } = save
  useEffect(() => {
    if (!url || attempted.current === attempt) return
    attempted.current = attempt
    setSaving(true)
    setFailure(null)
    mutateAsync({ url })
      .then((r) => setSavedId(r.id), setFailure)
      .finally(() => setSaving(false))
  }, [url, attempt, mutateAsync])

  const slow = useSlow(saving || recipe?.status === 'fetching', attempt)
  // Below 500 the server looked at the link and won't have it; anything else may pass.
  const refused = failure instanceof ApiError && failure.status < 500
  const retry = () => setAttempt((n) => n + 1)

  if (typing || !url) {
    const draft = draftOf(recipe)
    return (
      <Page>
        {!url && (
          <p className="recipe__note recipe__note--problem" role="alert">
            There was no link in what you shared. You can add the recipe by hand.
          </p>
        )}
        <RecipeForm
          initial={{ ...draft, title: draft.title || (shared.title ?? '').slice(0, 200) }}
          reference={recipe?.page_text ?? (url ? null : shared.text)}
          saving={saveTyped.isPending}
          error={saveTyped.error}
          // With the link, this completes the recipe the link was saved as.
          onSave={(values) =>
            saveTyped.mutate(
              { ...values, source_url: refused ? null : url },
              { onSuccess: (r) => navigate(`/recipes/${r.id}`, { replace: true }) },
            )
          }
          onCancel={url ? () => setTyping(false) : undefined}
        />
      </Page>
    )
  }

  const byHand = (
    <button className="btn" onClick={() => setTyping(true)}>
      Add by hand
    </button>
  )
  const again = (
    <button className="btn btn--primary" onClick={retry}>
      Try again
    </button>
  )

  if (failure) {
    return (
      <Page>
        <p className="recipe__note recipe__note--problem" role="alert">
          {failure instanceof ApiError
            ? `That link wasn't saved. ${failure.status === 422 ? 'It is too long.' : failure.message}`
            : "That link wasn't saved: this phone can't reach Mantel. Check that Tailscale is on, then try again."}
        </p>
        <div className="recipe__actions">
          {!refused && again}
          {byHand}
        </div>
      </Page>
    )
  }

  if (saving || !recipe) {
    return (
      <Page>
        <p className="recipe__note" role="status">
          {slow
            ? "Still trying to reach Mantel, and the link isn't saved yet. Check that Tailscale is on."
            : `Getting the recipe from ${hostOf(url)}…`}
        </p>
        {slow && <div className="recipe__actions">{byHand}</div>}
      </Page>
    )
  }

  const ready = recipe.status === 'ready'
  return (
    <Page>
      {ready && (
        <>
          {recipe.image_url && <img className="recipe__image" src={recipe.image_url} alt="" />}
          <h2 className="recipe__title">{recipe.title}</h2>
          <ShowOnWallButton recipeId={recipe.id} big />
          <p className="recipe__saved" role="status">
            ✓ Saved to Recipes
          </p>
        </>
      )}
      <RecipeStatusNote recipe={recipe} slow={slow} />
      <div className="recipe__actions">
        {recipe.status === 'failed' && again}
        {(recipe.status === 'failed' || recipe.status === 'needs_parsing' || slow) && byHand}
        {(ready || slow) && (
          <Link className="btn" to={`/recipes/${recipe.id}`} replace>
            Open the recipe
          </Link>
        )}
      </div>
    </Page>
  )
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="lists">
      <header className="lists__bar">
        <h1 className="lists__title">Save a recipe</h1>
        <Link className="btn" to="/recipes" replace>
          Recipes
        </Link>
      </header>
      <div className="lists__body recipe">{children}</div>
    </div>
  )
}
