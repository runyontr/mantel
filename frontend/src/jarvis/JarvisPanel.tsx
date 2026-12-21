import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useReducer, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { acquireReloadGuard } from '../hooks/useVersionPoll'
import {
  IDLE,
  commandRoute,
  describeWhen,
  expire,
  reduce,
  type JarvisEvent,
  type JarvisReply,
  type JarvisState,
} from './jarvisState'

/**
 * The voice assistant's half of the wall display: a listening bar, what it heard, its answer,
 * and a card to confirm a proposed change (with a calendar picker) by tap.
 *
 * Only the wall shows it. Open the app once with `?wall=1` on that device (`?wall=0` undoes it);
 * phones never see a stranger's proposal pop up. The voice server is the same host on :8446.
 */

export { isWall } from '../device'

export function jarvisUrl(): string {
  return `${window.location.protocol}//${window.location.hostname}:8446`
}

type Action = { event: JarvisEvent; now: number } | { tick: number }

function step(state: JarvisState, a: Action): JarvisState {
  return 'tick' in a ? expire(state, a.tick) : reduce(state, a.event, a.now)
}

export function JarvisPanel() {
  const [state, dispatch] = useReducer(step, IDLE)
  const navigate = useNavigate()
  const qc = useQueryClient()

  useEffect(() => {
    const source = new EventSource(`${jarvisUrl()}/api/stream`)
    source.onmessage = (msg) => {
      let event: JarvisEvent
      try {
        event = JSON.parse(msg.data)
      } catch {
        return
      }
      dispatch({ event, now: Date.now() })
      act(event)
    }
    const act = (event: JarvisEvent) => {
      // Wake the screensaver the way a tap would: "Hey Jarvis" from across the room should
      // show the calendar, not the photo slideshow.
      if (event.type === 'listening') window.dispatchEvent(new Event('pointerdown'))
      if (event.type !== 'reply') return
      if (event.kind === 'saved') void qc.invalidateQueries({ queryKey: ['events'] })
      // "Add milk to the grocery list" saves straight away and comes back as an answer.
      if (event.kind === 'answer') void qc.invalidateQueries({ queryKey: ['lists'] })
      if (event.kind !== 'command') return
      const route = commandRoute(event)
      if (route) navigate(route)
      else if (event.command === 'navigate')
        window.dispatchEvent(new CustomEvent('jarvis:step', { detail: event.arg === 'previous' ? -1 : 1 }))
      else if (event.command === 'tick')
        window.dispatchEvent(new CustomEvent('jarvis:tick', { detail: event.arg ?? '' }))
    }
    return () => source.close()
  }, [navigate, qc])

  // A new deploy waits until nobody is answering a proposal card.
  useEffect(() => (state.phase === 'proposal' ? acquireReloadGuard() : undefined), [state.phase])

  useEffect(() => {
    if (state.until === null) return
    const t = window.setInterval(() => dispatch({ tick: Date.now() }), 500)
    return () => window.clearInterval(t)
  }, [state.until])

  if (state.phase === 'idle') return null

  return (
    <div className="jarvis" data-phase={state.phase} role="status" aria-live="polite">
      {state.phase === 'listening' && (
        <div className="jarvis__bar">
          <span className="jarvis__pulse" aria-hidden />
          Listening…
        </div>
      )}
      {state.heard && state.phase !== 'listening' && <p className="jarvis__heard">“{state.heard}”</p>}
      {state.phase === 'thinking' && <p className="jarvis__speech jarvis__speech--dim">…</p>}
      {state.phase === 'proposal' && state.reply ? (
        <ProposalCard reply={state.reply} />
      ) : (
        state.speech && <p className="jarvis__speech">{state.speech}</p>
      )}
    </div>
  )
}

function ProposalCard({ reply }: { reply: JarvisReply }) {
  const p = reply.proposal!
  const calendars = reply.calendars ?? []
  const [calendarId, setCalendarId] = useState(reply.default_calendar_id ?? calendars[0]?.id ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async (what: 'confirm' | 'cancel') => {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(`${jarvisUrl()}/api/proposals/${reply.id}/${what}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(what === 'confirm' ? { calendar_id: calendarId } : {}),
      })
      // The stream's "saved"/"cancelled" event replaces this card; only a failure stays here.
      if (r.status === 404) setError('That one expired. Ask again.')
      else if (!r.ok) setError("Couldn't save it.")
    } catch {
      setError("Couldn't reach Jarvis.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="jarvis__card">
      <div className="jarvis__title">
        {p.kind === 'move' && <span className="jarvis__verb">Move </span>}
        {p.title}
      </div>
      <div className="jarvis__when">{describeWhen(p)}</div>
      {p.kind === 'add' && p.location && <div className="jarvis__where">{p.location}</div>}
      {p.kind === 'add' && calendars.length > 1 && (
        <div className="jarvis__calendars" role="radiogroup" aria-label="Calendar">
          {calendars.map((c) => (
            <button
              key={c.id}
              className="chip"
              role="radio"
              aria-checked={c.id === calendarId}
              data-off={c.id !== calendarId}
              style={{ background: c.id === calendarId ? c.color : undefined }}
              onClick={() => setCalendarId(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
      <p className="jarvis__hint">Say “yes”, or tap {p.kind === 'move' ? 'Move' : 'Save'}.</p>
      {error && <p className="jarvis__error">{error}</p>}
      <div className="jarvis__actions">
        <button className="btn" onClick={() => send('cancel')} disabled={busy}>
          Cancel
        </button>
        <button className="btn btn--primary" onClick={() => send('confirm')} disabled={busy}>
          {p.kind === 'move' ? 'Move' : 'Save'}
        </button>
      </div>
    </div>
  )
}
