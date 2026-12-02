import type { EventDraft } from '../../components/EventModal'

export interface ReviewItem {
  id: number
  status: string
  title: string
  day: string
  end_day: string | null
  all_day: boolean
  start_time: string | null
  end_time: string | null
  location: string | null
  calendar_id: number | null
  reason: string | null
  source_quote: string | null
  source_subject: string | null
  source_link: string | null
}

/** A local Date from YYYY-MM-DD and an optional HH:MM, in this screen's time zone. */
function at(day: string, hm: string | null) {
  const [y, m, d] = day.split('-').map(Number)
  const [h, min] = (hm ?? '00:00').split(':').map(Number)
  return new Date(y, m - 1, d, h, min)
}

/** What the event editor opens with when someone taps Add. All-day ends are the last day,
 *  inclusive, which is how the editor shows them. */
export function reviewDraft(item: ReviewItem): EventDraft {
  const start = at(item.day, item.all_day ? null : item.start_time)
  const end = item.all_day
    ? at(item.end_day ?? item.day, null)
    : item.end_time
      ? at(item.end_day ?? item.day, item.end_time)
      : new Date(start.getTime() + 60 * 60_000)
  const description = [
    item.source_quote ? `“${item.source_quote}”` : '',
    item.source_subject ? `From: ${item.source_subject}` : '',
    item.source_link ?? '',
  ]
    .filter(Boolean)
    .join('\n')
  return {
    title: item.title,
    location: item.location,
    description: description || null,
    allDay: item.all_day,
    start,
    end,
    calendarId: item.calendar_id,
  }
}
