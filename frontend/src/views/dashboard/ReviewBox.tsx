import { format } from 'date-fns'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useEntityMutation } from '../../api/hooks'
import type { CalendarEvent } from '../../api/types'
import { EventModal } from '../../components/EventModal'
import { reviewDraft, type ReviewItem } from './review'

function when(item: ReviewItem) {
  const [y, m, d] = item.day.split('-').map(Number)
  const day = format(new Date(y, m - 1, d), 'EEE MMM d')
  return item.all_day || !item.start_time ? day : `${day}, ${item.start_time}`
}

/**
 * Things an automation found but wasn't sure of (see /api/review). Shown above the
 * widgets only while something is waiting. Add opens the normal event editor filled in,
 * so it can be corrected before it is saved; Skip dismisses it.
 */
export function ReviewBox() {
  const { data: items = [] } = useQuery({
    queryKey: ['review'],
    queryFn: () => api.get<ReviewItem[]>('/review'),
    refetchInterval: 60_000,
  })
  const skip = useEntityMutation((id: number) => api.post(`/review/${id}/skip`), ['review'])
  const added = useEntityMutation(
    ({ id, event_id }: { id: number; event_id: number }) => api.post(`/review/${id}/added`, { event_id }),
    ['review', 'events'],
  )
  const [open, setOpen] = useState<ReviewItem | null>(null)

  if (items.length === 0) return null

  return (
    <section className="reviewbox">
      <div className="widget__head">
        <h3>To review ({items.length})</h3>
      </div>
      <ul className="reviewbox__list">
        {items.map((item) => (
          <li key={item.id} className="reviewbox__item">
            <div className="reviewbox__main">
              <div className="reviewbox__title">
                <span className="reviewbox__when">{when(item)}</span> {item.title}
              </div>
              {(item.reason || item.source_quote) && (
                <div className="reviewbox__why">
                  {item.reason}
                  {item.reason && item.source_quote ? ' · ' : ''}
                  {item.source_quote && `“${item.source_quote}”`}
                </div>
              )}
            </div>
            <button className="btn btn--primary" onClick={() => setOpen(item)}>
              Add
            </button>
            <button className="btn" onClick={() => skip.mutate(item.id)} disabled={skip.isPending}>
              Skip
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <EventModal
          event={null}
          defaultStart={null}
          draft={reviewDraft(open)}
          onClose={() => setOpen(null)}
          onCreated={(e: CalendarEvent) => added.mutate({ id: open.id, event_id: e.id })}
        />
      )}
    </section>
  )
}
