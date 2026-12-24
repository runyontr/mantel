import { useQuery, useQueryClient } from '@tanstack/react-query'
import { startOfToday } from 'date-fns'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import {
  useAddToGroceries,
  useRecipe,
  useSetDinner,
  useWallNow,
  type PlannedDinner,
  type Recipe,
} from '../../api/recipes'
import { acquireReloadGuard } from '../../hooks/useVersionPoll'
import { dayKey } from '../dashboard/dinner'
import { unlockAudio } from './beep'
import { isStillOpen, type OpenRecipe } from './castChange'
import { CookBoundary } from './CookBoundary'
import { isHeading, scaleLine } from './scale'
import { getTimers, setTimers, tickId, toggleTick, useSession, useTicks, useTimers } from './store'
import { TimerChip } from './TimerChip'
import {
  allTimers,
  durationLabel,
  findDurations,
  isDone,
  MAX_AWAKE_MINUTES,
  startTimer,
} from './timers'
import { useCooking } from './useCooking'

/** The wall's cooking screen: the ingredients, then one step at a time. */
export function CookPage() {
  // Keyed so that showing another recipe also gets past a broken one.
  const { seq } = useSession()
  return (
    <CookBoundary key={seq}>
      <Current />
    </CookBoundary>
  )
}

function Current() {
  const { data: wall } = useWallNow()
  const { current, other } = useSession()
  const { showAgain, error } = useCooking()
  const navigate = useNavigate()

  if (current) return <Cooking key={current.id} open={current} />
  return (
    <div className="cookempty">
      <p>{error ?? (wall ? 'No recipe on the wall.' : 'Loading…')}</p>
      {wall && isStillOpen(other, Date.now()) && (
        <button className="cookbtn cookbtn--primary" onClick={() => void showAgain(other, null)}>
          Back to {other.title}
        </button>
      )}
      <button className="cookbtn" onClick={() => navigate('/dashboard')}>
        Dashboard
      </button>
    </div>
  )
}

function Cooking({ open }: { open: OpenRecipe }) {
  const { data: wall } = useWallNow()
  const { seq, other } = useSession()
  const { data: recipe, isError } = useRecipe(open.id)
  const { change, showAgain, done, error } = useCooking()
  const { timers, now } = useTimers()
  const running = allTimers(timers)

  // Picks up the page being read, or an edit from a phone, within a second of it happening.
  const qc = useQueryClient()
  const updatedAt = wall?.recipe_id === open.id ? wall.recipe_updated_at : null
  useEffect(() => {
    if (updatedAt) void qc.invalidateQueries({ queryKey: ['recipes', 'one', open.id] })
  }, [updatedAt, open.id, qc])

  // Timers survive a reload, but one in the middle of cooking is still a nasty surprise.
  const timing = running.length > 0
  useEffect(() => (timing ? acquireReloadGuard() : undefined), [timing])

  const steps = recipe?.steps ?? []
  const step = Math.max(0, Math.min(open.step, steps.length))
  const go = (direction: 1 | -1) => void change({ step_delta: direction }, steps.length)

  // "Hey Jarvis, next" arrives from the voice panel as a window event.
  const goRef = useRef(go)
  goRef.current = go
  useEffect(() => {
    const onStep = (e: Event) => goRef.current((e as CustomEvent<number>).detail < 0 ? -1 : 1)
    window.addEventListener('jarvis:step', onStep)
    return () => window.removeEventListener('jarvis:step', onStep)
  }, [])

  const start = (seconds: number) => {
    unlockAudio()
    setTimers(startTimer(getTimers(), { recipeId: open.id, title: open.title, step, seconds }, Date.now()))
    const minutes = Math.min(Math.ceil(seconds / 60) + 5, MAX_AWAKE_MINUTES)
    void change({ keep_awake_minutes: minutes }, steps.length)
  }

  // While a new recipe waits for an answer the banner is the way to it, not this button.
  const switchTo = wall?.seq === seq && isStillOpen(other, Date.now()) ? other : null

  return (
    <div className="cook">
      <header className="cook__head">
        <button className="cookbtn" onClick={() => void done()}>
          Done
        </button>
        <h1 className="cook__title">{recipe?.title || open.title}</h1>
        {timing && (
          <div className="cook__timers">
            {running.map((t) => (
              <TimerChip
                key={`${t.recipeId}-${t.step}-${t.seconds}`}
                timer={t}
                now={now}
                showTitle={t.recipeId !== open.id}
              />
            ))}
          </div>
        )}
        {switchTo && (
          <button className="cookbtn cook__switch" onClick={() => void showAgain(switchTo, open)}>
            <span aria-hidden>⇄ </span>
            {switchTo.title}
          </button>
        )}
        {recipe?.status === 'ready' && (
          <Servings
            servings={recipe.servings}
            scale={open.scale}
            onChange={(scale) => void change({ scale }, steps.length)}
          />
        )}
      </header>

      {error && (
        <p className="cook__error" role="alert">
          {error}
        </p>
      )}

      {recipe?.status !== 'ready' ? (
        <NotReady recipe={recipe} failed={isError} />
      ) : step === 0 ? (
        <div className="cook__body cook__body--start">
          <Ingredients recipe={recipe} scale={open.scale} />
          <Start recipe={recipe} scale={open.scale} />
        </div>
      ) : (
        <div className="cook__body">
          <Ingredients recipe={recipe} scale={open.scale} />
          {/* Keyed so a long step starts from its top, not where the last one was scrolled to. */}
          <section className="cook__step" key={step}>
            <p className="cook__count">
              Step {step} of {steps.length}
              {steps[step - 1].section && ` · ${steps[step - 1].section}`}
            </p>
            <p className="cook__text">{steps[step - 1].text}</p>
            <div className="cook__starts">
              {findDurations(steps[step - 1].text).map((seconds) => {
                const on = running.some(
                  (t) =>
                    t.recipeId === open.id &&
                    t.step === step &&
                    t.seconds === seconds &&
                    !isDone(t, now),
                )
                return (
                  <button
                    key={seconds}
                    className="cookbtn cookbtn--timer"
                    disabled={on}
                    onClick={() => start(seconds)}
                  >
                    {on ? `⏱ ${durationLabel(seconds)} started` : `Start ⏱ ${durationLabel(seconds)}`}
                  </button>
                )
              })}
            </div>
            {open.scale !== 1 && <p className="cook__note">Steps keep the original amounts</p>}
            {step < steps.length && <p className="cook__next">Next: {steps[step].text}</p>}
          </section>
        </div>
      )}

      {/* The middle stays empty: the voice panel and the "New recipe" banner sit there. */}
      {recipe?.status === 'ready' && (
        <footer className="cook__foot">
          {step > 0 && (
            <button className="cookbtn cookbtn--big" onClick={() => go(-1)}>
              Back
            </button>
          )}
          <button
            className="cookbtn cookbtn--big cookbtn--primary cook__forward"
            disabled={step === steps.length}
            onClick={() => go(1)}
          >
            {step === 0 ? 'Start cooking' : step === steps.length ? 'Last step' : 'Next'}
          </button>
        </footer>
      )}
    </div>
  )
}

// For a recipe that doesn't say how many it serves.
const MULTIPLES = [0.5, 1, 1.5, 2, 3, 4]

function Servings({
  servings,
  scale,
  onChange,
}: {
  servings: number | null
  scale: number
  onChange: (scale: number) => void
}) {
  let less: number | undefined
  let more: number | undefined
  let label: string
  if (servings) {
    const shown = Math.max(1, Math.round(servings * scale))
    less = shown > 1 ? (shown - 1) / servings : undefined
    more = shown < servings * 20 ? (shown + 1) / servings : undefined
    label = `Serves ${shown}`
  } else {
    less = MULTIPLES.filter((m) => m < scale).at(-1)
    more = MULTIPLES.find((m) => m > scale)
    label = `× ${scale}`
  }
  return (
    <div className="cook__servings" role="group" aria-label="Servings">
      <button
        className="cookbtn"
        aria-label="Fewer servings"
        disabled={less === undefined}
        onClick={() => less !== undefined && onChange(less)}
      >
        −
      </button>
      <span>{label}</span>
      <button
        className="cookbtn"
        aria-label="More servings"
        disabled={more === undefined}
        onClick={() => more !== undefined && onChange(more)}
      >
        +
      </button>
    </div>
  )
}

function Ingredients({ recipe, scale }: { recipe: Recipe; scale: number }) {
  const ticks = useTicks(recipe.id)
  return (
    <ul className="cook__ingredients" aria-label="Ingredients">
      {recipe.ingredients.map((line, i) => {
        if (isHeading(line)) {
          return (
            <li key={i} className="cook__section">
              {line}
            </li>
          )
        }
        const tick = tickId(i, line)
        const on = ticks.includes(tick)
        return (
          <li key={i}>
            <button
              className="cook__ingredient"
              aria-pressed={on}
              onClick={() => toggleTick(recipe.id, tick)}
            >
              <span className="cook__tick" aria-hidden>
                {on ? '✓' : ''}
              </span>
              <span>{scaleLine(line, scale)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Beside the ingredients on the first page. */
function Start({ recipe, scale }: { recipe: Recipe; scale: number }) {
  const groceries = useAddToGroceries()
  const add = () =>
    groceries.mutate({
      id: recipe.id,
      items: recipe.ingredients.filter((l) => !isHeading(l)).map((l) => scaleLine(l, scale)),
    })
  const { added, skipped, list_name } = groceries.data ?? {}

  return (
    <aside className="cook__start">
      {recipe.image_url && <img className="cook__image" src={recipe.image_url} alt="" />}
      <button className="cookbtn" disabled={groceries.isPending} onClick={add}>
        Add to Groceries
      </button>
      {groceries.isSuccess && (
        <p className="cook__note" role="status">
          Added {added} to {list_name}
          {skipped ? `, ${skipped} already there` : ''}
        </p>
      )}
      {groceries.isError && <p className="cook__error">That didn't work. Try again.</p>}
      <TonightsDinner recipe={recipe} />
    </aside>
  )
}

function TonightsDinner({ recipe }: { recipe: Recipe }) {
  const day = dayKey(startOfToday())
  const planned = useQuery({
    queryKey: ['dinners', day, 'tonight'],
    queryFn: () => api.get<PlannedDinner[]>(`/dinners?start=${day}&end=${day}`),
  })
  const save = useSetDinner()
  const [replacing, setReplacing] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const set = () => {
    setReplacing(null)
    save.mutate({ day, text: recipe.title, recipe_id: recipe.id })
  }
  const ask = async () => {
    // Asked again now: dinner may have been planned from a phone since this page opened.
    const { data, isError } = await planned.refetch()
    setFailed(isError)
    if (isError) return
    const tonight = data?.[0]
    if (!tonight || tonight.text === recipe.title) set()
    else setReplacing(tonight.text)
  }

  if (planned.data?.[0]?.recipe_id === recipe.id) {
    return <p className="cook__note">✓ Tonight's dinner</p>
  }
  if (replacing !== null) {
    return (
      <div className="cook__confirm" role="alert">
        <p>Tonight is “{replacing}”. Replace it?</p>
        <button className="cookbtn cookbtn--primary" onClick={set}>
          Replace
        </button>
        <button className="cookbtn" onClick={() => setReplacing(null)}>
          Keep
        </button>
      </div>
    )
  }
  return (
    <>
      <button className="cookbtn" disabled={save.isPending} onClick={() => void ask()}>
        Tonight's dinner
      </button>
      {(failed || save.isError) && <p className="cook__error">That didn't work. Try again.</p>}
    </>
  )
}

function NotReady({ recipe, failed }: { recipe: Recipe | undefined; failed: boolean }) {
  if (!recipe) {
    return <p className="cook__wait">{failed ? "Couldn't load this recipe. Trying again…" : 'Loading…'}</p>
  }
  if (recipe.status === 'fetching') return <p className="cook__wait">Getting the recipe…</p>
  return (
    <div className="cook__wait">
      <p>
        {recipe.status === 'failed'
          ? (recipe.error ?? "That page couldn't be opened.")
          : "This page's ingredients and steps couldn't be picked out."}{' '}
        Open it under Recipes on a phone to fill it in.
      </p>
      {recipe.page_text && <p className="cook__page">{recipe.page_text}</p>}
    </div>
  )
}
