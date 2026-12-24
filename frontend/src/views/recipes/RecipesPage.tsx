import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useRecipes, useSaveRecipe, type RecipeSummary } from '../../api/recipes'
import { RecipeForm } from './RecipeForm'
import { statusLabel } from './RecipeStatus'
import { draftOf, timeText, yieldText } from './recipeText'
import { pastedUrl } from './sharedUrl'

export function RecipesPage() {
  const navigate = useNavigate()
  const { data: recipes, isError } = useRecipes()
  const saveLink = useSaveRecipe()
  const saveTyped = useSaveRecipe()
  const [search, setSearch] = useState('')
  const [link, setLink] = useState('')
  const [notALink, setNotALink] = useState(false)
  const [typing, setTyping] = useState(false)

  const open = (r: { id: number }) => navigate(`/recipes/${r.id}`)

  const submitLink = (e: FormEvent) => {
    e.preventDefault()
    if (!link.trim() || saveLink.isPending) return
    const url = pastedUrl(link)
    setNotALink(!url)
    if (url) saveLink.mutate({ url }, { onSuccess: open })
  }

  if (typing) {
    return (
      <div className="lists">
        <header className="lists__bar">
          <h1 className="lists__title">Add a recipe</h1>
        </header>
        <div className="lists__body recipe">
          <RecipeForm
            initial={draftOf(null)}
            saving={saveTyped.isPending}
            error={saveTyped.error}
            onSave={(values) => saveTyped.mutate(values, { onSuccess: open })}
            onCancel={() => {
              saveTyped.reset()
              setTyping(false)
            }}
          />
        </div>
      </div>
    )
  }

  // Searched here, not by the server: the whole list is already loaded, so results keep up
  // with typing.
  const term = search.trim().toLowerCase()
  const shown = recipes?.filter((r) => `${r.title}\n${r.site_name ?? ''}`.toLowerCase().includes(term))

  return (
    <div className="lists">
      <header className="lists__bar">
        <h1 className="lists__title">Recipes</h1>
        <button className="btn" onClick={() => setTyping(true)}>
          Add by hand
        </button>
      </header>

      <div className="lists__body">
        <form className="row recipes__add" onSubmit={submitLink}>
          <input
            className="row__name"
            inputMode="url"
            autoCapitalize="none"
            aria-label="Link to a recipe"
            placeholder="Paste a link to a recipe"
            value={link}
            onChange={(e) => {
              setLink(e.target.value)
              setNotALink(false)
              // Only a failure: resetting a save under way would lose its onSuccess.
              if (saveLink.isError) saveLink.reset()
            }}
          />
          <button type="submit" className="btn btn--primary" disabled={saveLink.isPending}>
            {saveLink.isPending ? 'Saving…' : 'Save'}
          </button>
        </form>
        {(notALink || saveLink.isError) && (
          <p className="modal__error" role="alert">
            {notALink
              ? "That doesn't look like a web link."
              : `That link wasn't saved. ${saveLink.error?.message ?? ''}`}
          </p>
        )}

        {recipes && recipes.length > 0 && (
          <div className="row recipes__add">
            <input
              className="row__name"
              type="search"
              aria-label="Search recipes"
              placeholder="Search recipes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}

        {!recipes && <p className="hint">{isError ? "Can't load the recipes right now." : 'Loading…'}</p>}
        {recipes?.length === 0 && (
          <p className="hint">No recipes yet. Paste a link above, or share one to this app from your phone.</p>
        )}
        {recipes && recipes.length > 0 && shown?.length === 0 && (
          <p className="hint">No recipes match “{search.trim()}”.</p>
        )}
        <ul className="recipes__list">
          {shown?.map((r) => (
            <li key={r.id}>
              <RecipeRow recipe={r} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function RecipeRow({ recipe }: { recipe: RecipeSummary }) {
  const status = statusLabel(recipe.status)
  const about = [recipe.site_name, timeText(recipe.total_minutes), yieldText(recipe)]
  return (
    <Link className="reciperow" to={`/recipes/${recipe.id}`}>
      {recipe.image_url ? (
        <img className="reciperow__image" src={recipe.image_url} alt="" loading="lazy" />
      ) : (
        <span className="reciperow__image" aria-hidden>
          🍲
        </span>
      )}
      <span className="reciperow__main">
        <span className="reciperow__title">{recipe.title}</span>
        <span className="reciperow__about">{about.filter(Boolean).join(' · ')}</span>
        {status && (
          <span className="reciperow__status" data-problem={recipe.status !== 'fetching'}>
            {status}
          </span>
        )}
      </span>
    </Link>
  )
}
