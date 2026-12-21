import { format } from 'date-fns'
import { useState } from 'react'
import { api } from '../../api/client'
import { useCalendars, useEntityMutation } from '../../api/hooks'
import type { CalendarEvent } from '../../api/types'
import { EventModal } from '../../components/EventModal'
import { otherReasons, possibleMatch, reviewDraft, useReviewItems, type ReviewItem } from './review'

function when(item: ReviewItem) {
  const [y, m, d] = item.day.split('-').map(Number)
  const day = format(new Date(y, m - 1, d), 'EEE MMM d')
  return item.all_day || !item.start_time ? day : `${day}, ${item.start_time}`
}

/**
 * Things an automation found but wasn't sure of (see /api/review): low confidence, or
 * possibly the same as something already on the calendar. Add opens the normal event
 * editor filled in, so it can be corrected before it is saved; Skip dismisses it.
 */
export function ReviewPage() {
  const { data: items = [] } = useReviewItems()
  const { data: calendars = [] } = useCalendars()
  const skip = useEntityMutation((id: number) => api.post(`/review/${id}/skip`), ['review'])
  const skipAll = useEntityMutation(async (ids: number[]) => {
    for (const id of ids) await api.post(`/review/${id}/skip`)
  }, ['review'])
  const added = useEntityMutation(
    ({ id, event_id }: { id: number; event_id: number }) => api.post(`/review/${id}/added`, { event_id }),
    ['review', 'events'],
  )
  const [open, setOpen] = useState<ReviewItem | null>(null)
  const calendarName = (id: number | null) => calendars.find((c) => c.id === id)?.name ?? null
  const sorted = [...items].sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title))

  return (
    <div className="lists">
      <header className="lists__bar">
        <h1 className="lists__title">Review</h1>
        {items.length > 1 && (
          <button
            className="btn"
            onClick={() => skipAll.mutate(items.map((i) => i.id))}
            disabled={skipAll.isPending}
          >
            Skip all
          </button>
        )}
      </header>

      <div className="lists__body">
        {items.length === 0 && <p className="widget__empty">Nothing to review.</p>}
        <ul className="reviewbox__list">
          {sorted.map((item) => {
            const match = possibleMatch(item.reason)
            const why = otherReasons(item.reason)
            const cal = calendarName(item.calendar_id)
            return (
              <li key={item.id} className="reviewbox reviewbox__item">
                <div className="reviewbox__main">
                  <div className="reviewbox__title">
                    <span className="reviewbox__when">{when(item)}</span> {item.title}
                  </div>
                  {match && <div className="reviewbox__match">Already there: {match}</div>}
                  <div className="reviewbox__why">
                    {[why, cal && `on ${cal}`, item.source_subject && `from “${item.source_subject}”`]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {item.source_quote && <div className="reviewbox__why">“{item.source_quote}”</div>}
                </div>
                <button className="btn btn--primary" onClick={() => setOpen(item)}>
                  Add
                </button>
                <button className="btn" onClick={() => skip.mutate(item.id)} disabled={skip.isPending}>
                  Skip
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      {open && (
        <EventModal
          event={null}
          defaultStart={null}
          draft={reviewDraft(open)}
          onClose={() => setOpen(null)}
          onCreated={(e: CalendarEvent) => added.mutate({ id: open.id, event_id: e.id })}
        />
      )}
    </div>
  )
}
