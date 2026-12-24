import { addDays, startOfToday } from 'date-fns'
import { Fragment, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useEntityMutation } from '../../api/hooks'
import { useShowOnWall } from '../../api/recipes'
import { acquireReloadGuard } from '../../hooks/useVersionPoll'
import { dayKey, tonightAndTomorrow, type Dinner } from './dinner'

/** Shows the dinner's recipe on the wall, which opens it by itself (see cook/WallNow). On a
 *  phone nothing else would happen, so it says so. */
function CookButton({ recipeId, dinner }: { recipeId: number; dinner: string }) {
  const { mutate, reset, isPending, isSuccess, isError } = useShowOnWall()
  useEffect(() => {
    if (!isSuccess && !isError) return
    const t = window.setTimeout(reset, 4000)
    return () => window.clearTimeout(t)
  }, [isSuccess, isError, reset])
  return (
    <button
      className="btn dinner__cook"
      aria-label={`Cook ${dinner}`}
      disabled={isPending}
      onClick={() => {
        reset()
        mutate(recipeId)
      }}
    >
      {isSuccess ? 'On the wall' : isError ? 'Try again' : 'Cook'}
    </button>
  )
}

/** Tonight's and tomorrow's dinner along the bottom of the Today widget. Tap a night to
 *  set, change or clear it. Dinners can also arrive by voice, so it polls. */
export function DinnerStrip() {
  const today = startOfToday()
  const { data: dinners = [] } = useQuery({
    queryKey: ['dinners', dayKey(today)],
    queryFn: () =>
      api.get<Dinner[]>(`/dinners?start=${dayKey(today)}&end=${dayKey(addDays(today, 1))}`),
    refetchInterval: 60_000,
  })
  const save = useEntityMutation(
    ({ day, text }: { day: string; text: string }) =>
      text ? api.put(`/dinners/${day}`, { text }) : api.del(`/dinners/${day}`),
    ['dinners'],
  )
  const [editing, setEditing] = useState<{ day: string; label: string; text: string } | null>(null)

  // A half-typed dinner must survive a deploy landing mid-edit (see useVersionPoll).
  useEffect(() => (editing ? acquireReloadGuard() : undefined), [editing !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  const commit = (text: string) => {
    if (editing) save.mutate({ day: editing.day, text: text.trim() })
    setEditing(null)
  }

  if (editing) {
    return (
      <div className="dinner dinner--editing">
        <span className="dinner__label">{editing.label}</span>
        <input
          className="dinner__input"
          autoFocus
          value={editing.text}
          placeholder="What's for dinner?"
          maxLength={200}
          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(editing.text)
            if (e.key === 'Escape') setEditing(null)
          }}
        />
        <button className="btn btn--primary" onClick={() => commit(editing.text)}>
          Save
        </button>
        <button className="btn" onClick={() => commit('')}>
          Clear
        </button>
        <button className="btn" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div className="dinner">
      <span className="dinner__icon" aria-hidden>
        🍽
      </span>
      {tonightAndTomorrow(today, dinners).map((n) => (
        <Fragment key={n.day}>
          <button
            className="dinner__night"
            data-empty={n.text === null}
            onClick={() => setEditing({ day: n.day, label: n.label, text: n.text ?? '' })}
          >
            <span className="dinner__label">{n.label}</span>
            <span className="dinner__text">{n.text ?? 'Not planned'}</span>
          </button>
          {n.recipeId !== null && <CookButton recipeId={n.recipeId} dinner={n.text ?? ''} />}
        </Fragment>
      ))}
    </div>
  )
}
