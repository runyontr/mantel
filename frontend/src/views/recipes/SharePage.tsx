import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '../../api/client'
import { useRecipe, useSaveRecipe } from '../../api/recipes'
import { RecipeForm } from './RecipeForm'
import {
  RecipeStatusNote,
  ShareFailure,
  ShowOnWallButton,
  isRefusal,
  useSlow,
  type Failure,
} from './RecipeStatus'
import { draftOf } from './recipeText'
import { hostOf, sharedUrl, type Shared } from './sharedUrl'

/**
 * Where Android's share menu ends up. The share itself is a POST that the server answers
 * (backend/app/routers/share.py): it saves the link and sends the phone here with `?id=`, or
 * `?error=`. Apps installed before that still open this page with the share in the address
 * (`?url=&text=&title=`), and then the page does the saving.
 */
export function SharePage() {
  const [params] = useSearchParams()
  const id = params.get('id') ?? ''
  return (
    // Keyed, so a second share starts afresh.
    <Share
      key={params.toString()}
      id={/^\d+$/.test(id) ? Number(id) : null}
      refused={params.get('error') === 'refused'}
      shared={{ url: params.get('url'), text: params.get('text'), title: params.get('title') }}
    />
  )
}

function Share({ id, refused, shared }: { id: number | null; refused: boolean; shared: Shared }) {
  const navigate = useNavigate()
  const sharedLink = id === null && !refused ? sharedUrl(shared) : null
  const { mutateAsync } = useSaveRecipe()
  const saveTyped = useSaveRecipe()
  const [savedId, setSavedId] = useState(id)
  const [failure, setFailure] = useState<Failure | null>(refused ? 'refused' : null)
  const [saving, setSaving] = useState(sharedLink !== null)
  const [attempt, setAttempt] = useState(1)
  const [typing, setTyping] = useState(false)
  const { data: recipe, error: loadError, refetch } = useRecipe(savedId)
  const url = recipe?.source_url ?? sharedLink

  const save = (link: string) => {
    setSaving(true)
    setFailure(null)
    mutateAsync({ url: link })
      .then((r) => setSavedId(r.id), setFailure)
      .finally(() => setSaving(false))
  }

  // Saves without being asked: whoever shared it has already said what they want. The ref
  // is for StrictMode, which runs effects twice.
  const started = useRef(false)
  useEffect(() => {
    if (!sharedLink || started.current) return
    started.current = true
    save(sharedLink)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const loading = savedId !== null && !recipe && !loadError
  const slow = useSlow(saving || loading || recipe?.status === 'fetching', attempt)
  const retry = () => {
    setAttempt((n) => n + 1)
    if (url) save(url)
  }

  const nothingShared = savedId === null && !sharedLink && !refused
  if (typing || nothingShared) {
    const draft = draftOf(recipe)
    return (
      <Page>
        {nothingShared && (
          <p className="recipe__note recipe__note--problem" role="alert">
            There was no link in what you shared. You can add the recipe by hand.
          </p>
        )}
        <RecipeForm
          initial={{ ...draft, title: draft.title || (shared.title ?? '').slice(0, 200) }}
          reference={recipe?.page_text ?? (nothingShared ? shared.text : null)}
          saving={saveTyped.isPending}
          error={saveTyped.error}
          // With the link, this completes the recipe the link was saved as.
          onSave={(values) =>
            saveTyped.mutate(
              { ...values, source_url: isRefusal(failure) ? null : url },
              { onSuccess: (r) => navigate(`/recipes/${r.id}`, { replace: true }) },
            )
          }
          onCancel={nothingShared ? undefined : () => setTyping(false)}
        />
      </Page>
    )
  }

  if (failure) {
    return (
      <Page>
        <ShareFailure failure={failure} onRetry={retry} onByHand={() => setTyping(true)} />
      </Page>
    )
  }

  if (!recipe && loadError) {
    const gone = loadError instanceof ApiError && loadError.status === 404
    return (
      <Page>
        <p className="recipe__note recipe__note--problem" role="alert">
          {gone
            ? "This recipe isn't here any more."
            : "The link is saved, but this phone can't reach Mantel now. Check that Tailscale is on."}
        </p>
        {!gone && (
          <div className="recipe__actions">
            <button className="btn btn--primary" onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        )}
      </Page>
    )
  }

  const byHand = (
    <button className="btn" onClick={() => setTyping(true)}>
      Add by hand
    </button>
  )

  if (saving || !recipe) {
    const host = hostOf(url)
    return (
      <Page>
        <p className="recipe__note" role="status">
          {!slow
            ? `Getting the recipe${host && ` from ${host}`}…`
            : savedId === null
              ? "Still trying to reach Mantel, and the link isn't saved yet. Check that Tailscale is on."
              : 'Still trying to reach Mantel. The link is saved. Check that Tailscale is on.'}
        </p>
        {/* With an id but no recipe yet, the form couldn't tell which link it completes. */}
        {slow && url && <div className="recipe__actions">{byHand}</div>}
      </Page>
    )
  }

  const ready = recipe.status === 'ready'
  const unread = recipe.status === 'failed' || recipe.status === 'needs_parsing'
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
        {unread && recipe.source_url && (
          <button className="btn btn--primary" onClick={retry}>
            Try again
          </button>
        )}
        {(unread || slow) && byHand}
        {(ready || slow) && (
          <Link className="btn" to={`/recipes/${recipe.id}`} replace>
            Open the recipe
          </Link>
        )}
      </div>
    </Page>
  )
}

function Page({ children }: { children: ReactNode }) {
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
