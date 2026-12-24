import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client'
import {
  getDinner,
  useAddToGroceries,
  useDeleteRecipe,
  useRecipe,
  useSaveRecipe,
  useSetDinner,
  useUpdateRecipe,
  type Recipe,
} from '../../api/recipes'
import { canDelete, isWall } from '../../device'
import { dayKey } from '../dashboard/dinner'
import { RecipeForm } from './RecipeForm'
import { RecipeStatusNote, ShowOnWallButton, useSlow } from './RecipeStatus'
import { asksBeforeReplacing, draftOf, sectionsOf, timeText, yieldText } from './recipeText'

export function RecipePage() {
  const { id: param = '' } = useParams()
  const id = /^\d+$/.test(param) ? Number(param) : null
  const { data: recipe, error } = useRecipe(id)
  const gone = id === null || (error instanceof ApiError && error.status === 404)

  return (
    <div className="lists">
      <header className="lists__bar">
        <Link className="btn" to="/recipes">
          ‹ Recipes
        </Link>
      </header>
      <div className="lists__body recipe">
        {gone ? (
          <p className="hint">This recipe isn't here any more.</p>
        ) : recipe ? (
          // Keyed, so nothing half-done on one recipe carries over to the next.
          <RecipeView key={id} recipe={recipe} />
        ) : (
          <p className="hint">{error ? "Can't load this recipe right now." : 'Loading…'}</p>
        )}
      </div>
    </div>
  )
}

function RecipeView({ recipe }: { recipe: Recipe }) {
  const [editing, setEditing] = useState(false)
  const [picking, setPicking] = useState(false)
  const [wall] = useState(isWall)
  const [attempt, setAttempt] = useState(1)
  const update = useUpdateRecipe()
  const again = useSaveRecipe()
  const slow = useSlow(recipe.status === 'fetching', attempt)
  const ready = recipe.status === 'ready'

  if (editing) {
    return (
      <RecipeForm
        initial={draftOf(recipe)}
        originalSteps={recipe.steps}
        reference={recipe.page_text}
        saving={update.isPending}
        error={update.error}
        onSave={(values) => update.mutate({ id: recipe.id, ...values }, { onSuccess: () => setEditing(false) })}
        onCancel={() => {
          update.reset()
          setEditing(false)
        }}
      />
    )
  }

  const about = [recipe.site_name, timeText(recipe.total_minutes), yieldText(recipe)].filter(Boolean)
  // Sharing a link again is how it is retried. The server ignores that once somebody has
  // started typing the recipe in, so don't offer it then.
  const canRetry =
    recipe.source_url !== null &&
    (recipe.status === 'failed' || recipe.status === 'needs_parsing' || slow) &&
    !recipe.ingredients.length &&
    !recipe.steps.length

  return (
    <article>
      {recipe.image_url && <img className="recipe__image" src={recipe.image_url} alt="" />}
      <h1 className="recipe__title">{recipe.title}</h1>
      {about.length > 0 && <p className="recipe__about">{about.join(' · ')}</p>}
      {/* The wall's browser has no tabs and no way back from another site. */}
      {recipe.source_url && !wall && (
        <p className="recipe__about">
          <a href={recipe.source_url} target="_blank" rel="noreferrer">
            Open original
          </a>
        </p>
      )}

      <RecipeStatusNote recipe={recipe} slow={slow} />

      {ready && <ShowOnWallButton recipeId={recipe.id} />}
      <div className="recipe__actions">
        {ready && (
          <button className="btn" onClick={() => setPicking(!picking)} aria-expanded={picking}>
            Add to Groceries
          </button>
        )}
        {ready && <DinnerButton recipe={recipe} />}
        {canRetry && (
          <button
            className="btn btn--primary"
            disabled={again.isPending}
            onClick={() => {
              setAttempt(attempt + 1)
              again.mutate({ url: recipe.source_url! })
            }}
          >
            Try again
          </button>
        )}
        <button className="btn" onClick={() => setEditing(true)}>
          {ready ? 'Edit' : 'Add by hand'}
        </button>
        {canDelete() && <DeleteButton recipe={recipe} />}
      </div>
      {again.isError && (
        <p className="modal__error" role="alert">
          That didn't work. {again.error.message}
        </p>
      )}

      {picking && <GroceryPicker recipe={recipe} onClose={() => setPicking(false)} />}

      {recipe.ingredients.length > 0 && !picking && (
        <section>
          <h2 className="recipe__heading">Ingredients</h2>
          <ul className="recipe__ingredients">
            {recipe.ingredients.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {recipe.steps.length > 0 && (
        <section>
          <h2 className="recipe__heading">Steps</h2>
          {sectionsOf(recipe.steps).map((group) => (
            <div key={group.start}>
              {group.section && <h3 className="recipe__section">{group.section}</h3>}
              <ol className="recipe__steps" start={group.start}>
                {group.steps.map((step, i) => (
                  <li key={i}>{step.text}</li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      )}
    </article>
  )
}

/** Everything starts ticked: it is quicker to leave out the salt than to pick the rest. */
function GroceryPicker({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const add = useAddToGroceries()
  // The lines as they were when this opened, so an edit elsewhere can't shift the ticks.
  const [lines] = useState(recipe.ingredients)
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set())
  const items = lines.filter((_, i) => !skipped.has(i))

  const toggle = (i: number) => {
    const next = new Set(skipped)
    if (!next.delete(i)) next.add(i)
    setSkipped(next)
  }

  if (add.isSuccess) {
    const { added, skipped: already, list_name } = add.data
    return (
      <div className="recipe__panel">
        <p role="status">
          {added > 0 ? `Added ${added} to ${list_name}.` : 'Nothing new to add.'}
          {already > 0 && ` ${already} already on the list.`}
        </p>
        <button className="btn" onClick={onClose}>
          OK
        </button>
      </div>
    )
  }

  return (
    <div className="recipe__panel">
      <h2 className="recipe__heading">What do you need?</h2>
      <ul className="recipe__pick">
        {lines.map((line, i) => (
          <li key={i}>
            <label>
              <input type="checkbox" checked={!skipped.has(i)} onChange={() => toggle(i)} />
              <span>{line}</span>
            </label>
          </li>
        ))}
      </ul>
      {add.isError && (
        <p className="modal__error" role="alert">
          That didn't work. {add.error.message}
        </p>
      )}
      <div className="recipe__actions">
        <button
          className="btn btn--primary"
          disabled={add.isPending || items.length === 0}
          onClick={() => add.mutate({ id: recipe.id, items })}
        >
          Add {items.length} to Groceries
        </button>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function DinnerButton({ recipe }: { recipe: Recipe }) {
  const setDinner = useSetDinner()
  const [asking, setAsking] = useState<{ day: string; text: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = (day: string) => {
    setAsking(null)
    setDinner.mutate(
      { day, text: recipe.title, recipe_id: recipe.id },
      { onError: (e) => setProblem(e.message) },
    )
  }

  const plan = async () => {
    const day = dayKey(new Date())
    setProblem(null)
    setChecking(true)
    try {
      // Two people planning tonight in the same second can still overwrite each other: fine at home.
      const planned = await getDinner(day)
      if (asksBeforeReplacing(planned, recipe)) setAsking({ day, text: planned.text })
      else save(day)
    } catch (e) {
      // Not knowing what is planned is no reason to overwrite it.
      setProblem(e instanceof Error ? e.message : '')
    } finally {
      setChecking(false)
    }
  }

  if (asking) {
    return (
      <div className="recipe__ask" role="alert">
        <span>Tonight is already “{asking.text}”. Replace it?</span>
        <button className="btn btn--primary" onClick={() => save(asking.day)}>
          Replace
        </button>
        <button className="btn" onClick={() => setAsking(null)}>
          Keep it
        </button>
      </div>
    )
  }
  return (
    <>
      <button className="btn" onClick={() => void plan()} disabled={checking || setDinner.isPending}>
        {setDinner.isSuccess ? "✓ Tonight's dinner" : "Tonight's dinner"}
      </button>
      {problem !== null && (
        <span className="modal__error" role="alert">
          Dinner wasn't changed. {problem}
        </span>
      )}
    </>
  )
}

function DeleteButton({ recipe }: { recipe: Recipe }) {
  const navigate = useNavigate()
  const remove = useDeleteRecipe()
  const [asking, setAsking] = useState(false)

  if (!asking) {
    return (
      <button className="btn btn--danger" onClick={() => setAsking(true)}>
        Delete
      </button>
    )
  }
  return (
    <div className="recipe__ask" role="alert">
      <span>Delete this recipe for everyone?</span>
      <button
        className="btn btn--danger"
        disabled={remove.isPending}
        onClick={() => remove.mutate(recipe.id, { onSuccess: () => navigate('/recipes', { replace: true }) })}
      >
        Delete
      </button>
      <button className="btn" onClick={() => setAsking(false)}>
        Keep it
      </button>
      {remove.isError && <span className="modal__error">That didn't work. {remove.error.message}</span>}
    </div>
  )
}
