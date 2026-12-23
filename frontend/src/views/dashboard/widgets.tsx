import { eventBackground, eventOwners } from "../../components/eventColor";
import {
  addDays,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import {
  useCalendars,
  useEntityMutation,
  useEvents,
  useUsers,
  useWeather,
} from "../../api/hooks";
import type { SharedList } from "../../api/types";
import type { CalendarEvent } from "../../api/types";
import { overlapsDay } from "../calendar/overlap";
import { DinnerStrip } from "./DinnerStrip";
import { byStart, notOver, whenLabel } from "./when";
import {
  localDateKey,
  matchReminder,
  nextSchoolDay,
  parseSchoolDay,
  reminderIcon,
  splitReminder,
  tickedOn,
  toggleTick,
  type KidDay,
} from "./schoolDay";
import { FACTS, JOKES } from "./rewards";
import {
  itemsFor,
  parseRoutine,
  partOf,
  pickFor,
  routineTickedOn,
  tickKey,
  toggleRoutineTick,
  type Part,
} from "./routines";

export interface WidgetProps {
  config: Record<string, unknown>;
  onConfigChange: (config: Record<string, unknown>) => void;
  onOpenEvent: (event: CalendarEvent) => void;
  onNewEvent: (start: Date) => void;
}

interface WidgetDef {
  component: (props: WidgetProps) => React.ReactNode;
  label: string;
}

function num(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const v = config[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function str(
  config: Record<string, unknown>,
  key: string,
  fallback = "",
): string {
  const v = config[key];
  return typeof v === "string" ? v : fallback;
}

/** `user_ids` has always been advertised in the widget catalog; this is what
 *  finally reads it. An empty or missing list means everyone. */
function people(config: Record<string, unknown>): number[] {
  const v = config.user_ids;
  return Array.isArray(v)
    ? v.filter((n): n is number => typeof n === "number")
    : [];
}

// ------------------------------ Upcoming events ------------------------------

function UpcomingEvents({ config, onOpenEvent, onNewEvent }: WidgetProps) {
  const days = num(config, "days", 7);
  const max = num(config, "max_items", 12);
  // Anchored to midnight so the query key is stable across renders; "upcoming" is then
  // applied client-side against the actual current time.
  const dayStart = startOfToday();
  const { data: events = [] } = useEvents(
    dayStart,
    addDays(dayStart, days),
    people(config),
  );
  const now = new Date();
  const visible = events
    .filter((e) => notOver(e, now))
    .sort(byStart)
    .slice(0, max);

  return (
    <>
      <div className="widget__head">
        <h3>Next {days} days</h3>
        <button
          className="iconbtn iconbtn--primary"
          onClick={() => onNewEvent(nextHour())}
        >
          +
        </button>
      </div>
      {visible.length === 0 && (
        <p className="widget__empty">Nothing coming up.</p>
      )}
      <ul className="agenda">
        {visible.map((e) => (
          <li key={e.id} className="agenda__row">
            <span
              className="agenda__dot"
              style={{ background: eventBackground(e) }}
            />
            <button className="agenda__main" onClick={() => onOpenEvent(e)}>
              <span className="agenda__title">{e.title}</span>
              <span className="agenda__when">{whenLabel(e)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// ------------------------------- Today agenda --------------------------------

function TodayAgenda({ config, onOpenEvent, onNewEvent }: WidgetProps) {
  const { data: users = [] } = useUsers();
  const today = new Date();
  const dayStart = startOfToday();
  const only = people(config);
  const { data: fetched = [] } = useEvents(
    dayStart,
    addDays(dayStart, 1),
    only,
  );
  // The range query is by instant, so it also returns tomorrow's all-day events (stored
  // on UTC midnight, which is this evening here). Keep only what is on today's date.
  const events = fetched.filter((e) => overlapsDay(e, today));

  const shown = only.length ? users.filter((u) => only.includes(u.id)) : users;
  const columns =
    shown.length > 0 ? shown : [{ id: -1, name: "Family", color: "#64748b" }];

  return (
    <>
      <div className="widget__head">
        <h3>{format(today, "EEEE, MMMM d")}</h3>
        <button
          className="iconbtn iconbtn--primary"
          onClick={() => onNewEvent(nextHour())}
        >
          +
        </button>
      </div>
      <div className="people">
        {columns.map((u) => {
          const mine = events.filter((e) =>
            u.id === -1 ? true : eventOwners(e).includes(u.id),
          );
          return (
            <div key={u.id} className="people__col">
              <div className="people__name" style={{ borderColor: u.color }}>
                {u.name}
              </div>
              {mine.length === 0 && <div className="people__free">Free</div>}
              {mine.map((e) => (
                <button
                  key={e.id}
                  className="chip"
                  style={{ background: eventBackground(e) }}
                  onClick={() => onOpenEvent(e)}
                >
                  {e.all_day ? "" : `${format(new Date(e.start_at), "h:mm")} `}
                  {e.title}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <DinnerStrip />
    </>
  );
}

// ---------------------------------- Clock ------------------------------------

function Clock({ config }: WidgetProps) {
  const showSeconds = config.show_seconds === true;
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(
      () => setNow(new Date()),
      showSeconds ? 1000 : 20_000,
    );
    return () => clearInterval(timer);
  }, [showSeconds]);

  return (
    <div className="clock">
      <div className="clock__time">
        {format(now, showSeconds ? "h:mm:ss" : "h:mm")}
      </div>
      <div className="clock__date">{format(now, "EEEE, MMMM d")}</div>
    </div>
  );
}

// ------------------------------- Mini month ----------------------------------

function MiniMonth({ onNewEvent }: WidgetProps) {
  const today = new Date();
  const gridStart = startOfWeek(startOfMonth(today), { weekStartsOn: 0 });
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const { data: events = [] } = useEvents(gridStart, addDays(gridStart, 42));

  return (
    <>
      <div className="widget__head">
        <h3>{format(today, "MMMM yyyy")}</h3>
      </div>
      <div className="minimonth">
        {["S", "M", "T", "W", "T", "F", "S"].map((l, i) => (
          <div key={i} className="minimonth__label">
            {l}
          </div>
        ))}
        {days.map((d) => {
          const has = events.some((e) => overlapsDay(e, d));
          return (
            <button
              key={d.toISOString()}
              className="minimonth__day"
              data-today={isSameDay(d, today)}
              data-outside={!isSameMonth(d, today)}
              onClick={() => onNewEvent(atNoon(d))}
            >
              {format(d, "d")}
              {has && <span className="minimonth__dot" />}
            </button>
          );
        })}
      </div>
    </>
  );
}

// ---------------------------------- Note -------------------------------------

function Note({ config, onConfigChange }: WidgetProps) {
  const [text, setText] = useState(
    typeof config.text === "string" ? config.text : "",
  );
  return (
    <>
      <div className="widget__head">
        <h3>Family note</h3>
      </div>
      <textarea
        className="note"
        value={text}
        placeholder="Anything the house should know…"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onConfigChange({ ...config, text })}
      />
    </>
  );
}

// --------------------------------- List --------------------------------------

function ListWidget({ config }: WidgetProps) {
  const listId = num(config, "list_id", 0);
  const hideChecked = config.hide_checked === true;
  const [text, setText] = useState("");

  const { data: lists = [] } = useQuery({
    queryKey: ["lists"],
    queryFn: () => api.get<SharedList[]>("/lists"),
    refetchInterval: 30_000,
  });

  const list = lists.find((l) => l.id === listId) ?? lists[0];

  const addItem = useEntityMutation(
    (body: { text: string }) => api.post(`/lists/${list?.id}/items`, body),
    ["lists"],
  );
  const toggle = useEntityMutation(
    ({ id, checked }: { id: number; checked: boolean }) =>
      api.patch(`/lists/${list?.id}/items/${id}`, { checked }),
    ["lists"],
  );

  // "Hey Jarvis, cross off vacuum sim" arrives from the voice panel, as it does for the
  // school-day reminders. Only ticks (never unticks), and only when exactly one unticked
  // item matches every word said: "vacuum" alone matches three and ticks nothing.
  const onSpokenTick = useRef<(said: string) => void>(() => {});
  onSpokenTick.current = (said: string) => {
    if (!list) return;
    const open = list.items.filter((i) => !i.checked).map((i) => ({ id: i.id, label: i.text }));
    const id = matchReminder(open, said);
    if (id !== null) toggle.mutate({ id, checked: true });
  };
  useEffect(() => {
    const handler = (e: Event) => onSpokenTick.current((e as CustomEvent<string>).detail);
    window.addEventListener("jarvis:tick", handler);
    return () => window.removeEventListener("jarvis:tick", handler);
  }, []);

  if (!list) {
    return (
      <>
        <div className="widget__head">
          <h3>List</h3>
        </div>
        <p className="widget__empty">Create a list on the Lists page first.</p>
      </>
    );
  }

  const items = hideChecked ? list.items.filter((i) => !i.checked) : list.items;

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    addItem.mutate({ text: value });
    setText("");
  };

  return (
    <>
      <div className="widget__head">
        <h3>
          {list.icon} {list.name}
        </h3>
        <span className="listcard__count">{list.item_count}</span>
      </div>

      <ul className="listcard__items">
        {items.slice(0, 12).map((item) => (
          <li key={item.id} className="listitem" data-checked={item.checked}>
            <button
              className="listitem__check"
              aria-label={
                item.checked ? `Uncheck ${item.text}` : `Check off ${item.text}`
              }
              style={
                item.color && !item.checked
                  ? { borderColor: item.color }
                  : undefined
              }
              onClick={() =>
                toggle.mutate({ id: item.id, checked: !item.checked })
              }
            >
              {item.checked ? "✓" : ""}
            </button>
            <span className="listitem__text">{item.text}</span>
          </li>
        ))}
      </ul>
      {items.length === 0 && (
        <p className="widget__empty">Nothing on this list.</p>
      )}

      <div className="listcard__add">
        <input
          value={text}
          placeholder="Add an item"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        <button className="btn btn--primary" onClick={submit}>
          Add
        </button>
      </div>
    </>
  );
}

// -------------------------------- Weather ------------------------------------

/** Condition text -> emoji. Both providers hand back short English phrases, so one
 *  keyword table covers them. */
function weatherIcon(short: string | null | undefined, daytime = true): string {
  const t = (short ?? "").toLowerCase();
  if (t.includes("thunder")) return "⛈️";
  if (t.includes("snow") || t.includes("flurr")) return "🌨️";
  if (t.includes("sleet") || t.includes("freezing")) return "🧊";
  if (t.includes("rain") || t.includes("shower") || t.includes("drizzle"))
    return "🌧️";
  if (t.includes("fog") || t.includes("haze") || t.includes("mist"))
    return "🌫️";
  if (t.includes("wind")) return "💨";
  if (t.includes("cloud") || t.includes("overcast")) return "☁️";
  if (t.includes("partly") || t.includes("mostly sunny"))
    return daytime ? "⛅" : "☁️";
  if (t.includes("clear") || t.includes("sunny") || t.includes("fair"))
    return daytime ? "☀️" : "🌙";
  return daytime ? "🌤️" : "🌙";
}

function Weather({ config }: WidgetProps) {
  const { data, isLoading } = useWeather();
  const dayCount = num(config, "days", 5);

  if (isLoading) return <p className="widget__empty">Loading…</p>;
  if (!data?.available) {
    return (
      <>
        <div className="widget__head">
          <h3>Weather</h3>
        </div>
        <p className="widget__empty">
          {data?.reason ?? "Weather is unavailable."}
        </p>
      </>
    );
  }

  const c = data.current;
  const unit = data.units === "metric" ? "C" : "F";

  return (
    <>
      <div className="widget__head">
        <h3>{data.place ?? "Weather"}</h3>
        {data.stale && <span className="wx__stale">cached</span>}
      </div>

      {data.alerts?.map((a) => (
        <div key={a.event} className="wx__alert" title={a.headline}>
          ⚠️ {a.event}
        </div>
      ))}

      {c && (
        <div className="wx__now">
          <div className="wx__icon">{weatherIcon(c.short, c.is_daytime)}</div>
          <div className="wx__temp">
            {c.temp}
            <span className="wx__deg">°{unit}</span>
          </div>
          <div className="wx__meta">
            <div className="wx__cond">{c.short}</div>
            <div className="wx__pills">
              {c.feels_like !== null && c.feels_like !== c.temp && (
                <span>Feels {c.feels_like}°</span>
              )}
              {c.pop > 0 && <span>{c.pop}% rain</span>}
              {c.humidity !== null && <span>{c.humidity}% humidity</span>}
              {c.wind && <span>{c.wind}</span>}
            </div>
          </div>
        </div>
      )}

      <div className="wx__days">
        {(data.days ?? []).slice(0, dayCount).map((d, i) => (
          <div key={d.date} className="wx__day">
            <div className="wx__dayname">
              {i === 0 ? "Today" : dayLabel(d.date)}
            </div>
            {/* The daytime hours, not the daily text: "Rain And Snow Likely then Partly
                Sunny" is a sunny day after a little mix before dawn. */}
            <div className="wx__dayicon">{weatherIcon(d.day_short ?? d.short)}</div>
            <div className="wx__dayhigh">{d.high ?? "–"}°</div>
            <div className="wx__daylow">{d.low ?? "–"}°</div>
            {d.pop > 20 && <div className="wx__daypop">{d.pop}%</div>}
          </div>
        ))}
      </div>
    </>
  );
}

/** Dates arrive as plain YYYY-MM-DD; parsing them with new Date() would treat
 *  them as UTC midnight and shift the weekday for anyone west of Greenwich. */
function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return format(new Date(y, m - 1, d), "EEE");
}

// ------------------------------- Countdown -----------------------------------

function Countdown({ config, onConfigChange }: WidgetProps) {
  const label = str(config, "label", "Set a date");
  const emoji = str(config, "emoji");
  const target = str(config, "date");
  // No global widget-config editor exists, so the widget owns its own -- same
  // pattern the note widget uses. Tap the card to edit, blur to save.
  const [editing, setEditing] = useState(!target);

  const days = (() => {
    if (!target) return null;
    const [y, m, d] = target.split("-").map(Number);
    if (!y || !m || !d) return null;
    const then = new Date(y, m - 1, d);
    const today = startOfToday();
    return Math.round((then.getTime() - today.getTime()) / 86_400_000);
  })();

  if (editing) {
    return (
      <div className="countdown countdown--editing">
        <label className="field">
          <span>Counting down to</span>
          <input
            value={label === "Set a date" ? "" : label}
            placeholder="Disney"
            onChange={(e) =>
              onConfigChange({ ...config, label: e.target.value })
            }
          />
        </label>
        <label className="field">
          <span>Date</span>
          <input
            type="date"
            value={target}
            onChange={(e) =>
              onConfigChange({ ...config, date: e.target.value })
            }
          />
        </label>
        <label className="field">
          <span>Emoji (optional)</span>
          <input
            value={emoji}
            placeholder="🎢"
            maxLength={4}
            onChange={(e) =>
              onConfigChange({ ...config, emoji: e.target.value })
            }
          />
        </label>
        <button
          className="btn btn--primary"
          onClick={() => setEditing(false)}
          disabled={!target}
        >
          Done
        </button>
      </div>
    );
  }

  return (
    <button className="countdown" onClick={() => setEditing(true)}>
      {emoji && <div className="countdown__emoji">{emoji}</div>}
      {days === null ? (
        <div className="countdown__none">Tap to set a date</div>
      ) : (
        <>
          <div className="countdown__number">
            {days === 0 ? "Today" : Math.abs(days)}
          </div>
          {days !== 0 && (
            <div className="countdown__unit">
              {Math.abs(days) === 1 ? "day" : "days"}{" "}
              {days > 0 ? "to go" : "ago"}
            </div>
          )}
        </>
      )}
      <div className="countdown__label">{label}</div>
    </button>
  );
}

// ------------------------------- School day ----------------------------------

/** Events from named calendars only. The grid hides these calendars, so a plain
 *  useEvents() would come back without them. */
function useCalendarEvents(calendarIds: number[], start: Date, end: Date) {
  const ids = calendarIds.filter((n) => n > 0).join(",");
  const s = start.toISOString();
  const e = end.toISOString();
  return useQuery({
    queryKey: ["events", s, e, "calendars", ids],
    queryFn: () =>
      api.get<CalendarEvent[]>(
        `/events?${new URLSearchParams({ start: s, end: e, calendar_ids: ids })}`,
      ),
    enabled: ids.length > 0,
    // The automation rewrites the School Day calendar a few times a day; a wall display
    // left alone for a week should still notice a snow day.
    refetchInterval: 5 * 60_000,
  });
}

/** Re-renders at the next local midnight, so the box turns over to the new day on a
 *  screen nobody touches. */
/** The time, to the minute: enough to switch lists at noon without a reload. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const PART_LABEL: Record<Part, string> = {
  morning: "☀️ Morning",
  evening: "🌙 After school",
};

function useToday(): Date {
  const [today, setToday] = useState(startOfToday);
  useEffect(() => {
    const next = addDays(today, 1).getTime() - Date.now();
    const timer = setTimeout(
      () => setToday(startOfToday()),
      Math.max(next, 1000) + 500,
    );
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

function SchoolDayWidget({ config, onConfigChange }: WidgetProps) {
  const { data: users = [] } = useUsers();
  const { data: calendars = [] } = useCalendars();
  const schoolId = num(config, "school_calendar_id", 0);
  const remindersId = num(config, "reminders_calendar_id", 0);
  const kidIds = people(config);
  const [editing, setEditing] = useState(!schoolId);

  const today = useToday();
  const todayKey = localDateKey(today);
  const { data: schoolEvents = [] } = useCalendarEvents(
    [schoolId],
    today,
    addDays(today, 21),
  );
  // Out to the next school day too, for the "Tomorrow" line (a Friday looks at Monday).
  const { data: reminderEvents = [] } = useCalendarEvents(
    [remindersId],
    today,
    addDays(today, 6),
  );

  const kids = users.filter((u) => kidIds.includes(u.id));

  const now = useNow();
  const autoPart = partOf(now);
  // A tap on the other list's tab shows it until the list would switch by itself anyway.
  const [peek, setPeek] = useState<{ part: Part; while: Part } | null>(null);
  const part = peek && peek.while === autoPart ? peek.part : autoPart;

  const todayEvent = schoolEvents.find(
    (e) => overlapsDay(e, today) && parseSchoolDay(e),
  );
  const school = todayEvent ? parseSchoolDay(todayEvent) : null;
  const routines = (config.routines ?? {}) as Partial<Record<Part, string>>;
  const kidNames = kids.map((k) => k.name);
  const itemsForKid = (k: { name: string }, p: Part) =>
    itemsFor(parseRoutine(routines[p], kidNames), {
      kid: k.name,
      weekday: today.getDay(),
      schoolDay: school !== null,
      lessons:
        p === "morning" ? school?.kids[k.name.toLowerCase()]?.lessons : [],
    });

  // "Hey Jarvis, tick off pajamas" arrives from the voice panel. It only ever ticks (never
  // unticks) a reminder that is not ticked yet, and only when exactly one matches.
  const onSpokenTick = useRef<(said: string) => void>(() => {});
  onSpokenTick.current = (said: string) => {
    const todays = reminderEvents.filter((e) => overlapsDay(e, today));
    // Routine items join the search with the child's name in front, so "tick off Oliver
    // make bed" finds exactly one; "make bed" alone matches every child and ticks nothing.
    const routine = kids.flatMap((k) =>
      itemsForKid(k, autoPart).map((i) => ({
        key: tickKey(k.id, autoPart, i.key),
        label: `${k.name} ${i.text}`,
      })),
    );
    const all = [
      ...todays.map((e) => ({ id: e.id, label: e.title })),
      ...routine.map((r, n) => ({ id: -1 - n, label: r.label })),
    ];
    const id = matchReminder(all, said);
    if (id === null) return;
    if (id < 0) {
      const key = routine[-1 - id].key;
      if (!routineTickedOn(config.routine_ticks, todayKey).includes(key))
        onConfigChange({
          ...config,
          routine_ticks: toggleRoutineTick(config.routine_ticks, todayKey, key),
        });
    } else if (!tickedOn(config.ticks, todayKey).includes(id))
      onConfigChange({
        ...config,
        ticks: toggleTick(config.ticks, todayKey, id),
      });
  };
  useEffect(() => {
    const handler = (e: Event) =>
      onSpokenTick.current((e as CustomEvent<string>).detail);
    window.addEventListener("jarvis:tick", handler);
    return () => window.removeEventListener("jarvis:tick", handler);
  }, []);

  if (editing) {
    const toggleKid = (id: number) =>
      onConfigChange({
        ...config,
        user_ids: kidIds.includes(id)
          ? kidIds.filter((k) => k !== id)
          : [...kidIds, id],
      });
    const pick = (key: string, value: string) =>
      onConfigChange({ ...config, [key]: value ? Number(value) : 0 });
    return (
      <div className="schoolday schoolday--editing">
        <label className="field">
          <span>School Day calendar</span>
          <select
            value={schoolId || ""}
            onChange={(e) => pick("school_calendar_id", e.target.value)}
          >
            <option value="">Choose…</option>
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Reminders calendar</span>
          <select
            value={remindersId || ""}
            onChange={(e) => pick("reminders_calendar_id", e.target.value)}
          >
            <option value="">None</option>
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Children (one column each)</span>
          <div className="schoolday__kidpick">
            {users.map((u) => (
              <button
                key={u.id}
                className="chip"
                data-off={!kidIds.includes(u.id)}
                style={{
                  background: kidIds.includes(u.id) ? u.color : undefined,
                }}
                onClick={() => toggleKid(u.id)}
              >
                {u.name}
              </button>
            ))}
          </div>
        </div>
        {(["morning", "evening"] as const).map((p) => (
          <label key={p} className="field">
            <span>{PART_LABEL[p]} list</span>
            <textarea
              className="schoolday__routine-edit"
              rows={6}
              value={routines[p] ?? ""}
              placeholder={
                "One per line, e.g.\nMake bed\nPack a snack (school days)\nVacuum (Mon, Fri)\nPractice violin (Oliver only)"
              }
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  routines: { ...routines, [p]: e.target.value },
                })
              }
            />
          </label>
        ))}
        <p className="schoolday__hint">
          In brackets at the end: “school days”, weekdays, or a child’s name.
          Lesson days add the lesson to that child’s morning list. Finishing the
          morning list shows a joke; finishing after school shows a fun fact.
        </p>
        <button
          className="btn btn--primary"
          onClick={() => setEditing(false)}
          disabled={!schoolId}
        >
          Done
        </button>
      </div>
    );
  }

  const next = school
    ? null
    : schoolEvents
        .filter((e) => utcDay(e) > todayKey && parseSchoolDay(e))
        .sort((a, b) => a.start_at.localeCompare(b.start_at))[0];

  const reminders = reminderEvents
    .filter((e) => overlapsDay(e, today))
    .map((e) => ({
      id: e.id,
      ...splitReminder(
        e.title,
        kids.map((k) => k.name),
      ),
    }));
  const ticked = tickedOn(config.ticks, todayKey);
  const tick = (id: number) =>
    onConfigChange({
      ...config,
      ticks: toggleTick(config.ticks, todayKey, id),
    });
  const routineTicked = routineTickedOn(config.routine_ticks, todayKey);
  const routineTick = (key: string) =>
    onConfigChange({
      ...config,
      routine_ticks: toggleRoutineTick(config.routine_ticks, todayKey, key),
    });

  const ReminderList = ({ items }: { items: typeof reminders }) =>
    items.length === 0 ? null : (
      <ul className="schoolday__reminders">
        {items.map((r) => (
          <li
            key={r.id}
            className="listitem"
            data-checked={ticked.includes(r.id)}
          >
            <button
              className="listitem__check"
              aria-label={
                ticked.includes(r.id)
                  ? `Untick ${r.text}`
                  : `Tick off ${r.text}`
              }
              onClick={() => tick(r.id)}
            >
              {ticked.includes(r.id) ? "✓" : ""}
            </button>
            <span className="listitem__text">{r.text}</span>
          </li>
        ))}
      </ul>
    );

  const everyone = reminders.filter((r) => r.kid === null);

  // The next school day's special, lessons and what to wear, shown all day so the
  // night before (or the weekend) is when the violin and the orange shirt come up.
  const upcoming = nextSchoolDay(schoolEvents, todayKey);
  const upcomingReminders = upcoming
    ? reminderEvents
        .filter((e) => utcDay(e) === upcoming.date)
        .map((e) => splitReminder(e.title, kids.map((k) => k.name)))
    : [];
  const upcomingFor = (kid: string | null) =>
    upcomingReminders.filter((r) => r.kid === kid).map((r) => r.text);

  return (
    <div className="schoolday">
      <div className="schoolday__top">
        <button
          className="widget__head schoolday__head"
          onClick={() => setEditing(true)}
        >
          <h3>
            {school ? (
              <span className="schoolday__day">Day {school.day}</span>
            ) : (
              "No school"
            )}
            <span className="schoolday__date">
              {" "}
              · {format(today, "EEE MMM d")}
            </span>
          </h3>
        </button>
        {(routines.morning || routines.evening) && (
          <div className="schoolday__parts" role="tablist">
            {(["morning", "evening"] as const).map((p) => (
              <button
                key={p}
                role="tab"
                aria-selected={part === p}
                className="chip"
                data-off={part !== p}
                onClick={() =>
                  setPeek(p === autoPart ? null : { part: p, while: autoPart })
                }
              >
                {PART_LABEL[p]}
              </button>
            ))}
          </div>
        )}
      </div>

      {!school && (
        <p className="widget__empty">
          {next
            ? `Next: Day ${parseSchoolDay(next)?.day} on ${dayLabel(utcDay(next))} ${utcDay(next).slice(5).replace("-", "/")}`
            : "Nothing on the School Day calendar in the next three weeks."}
        </p>
      )}

      {kids.length > 0 && (
        <div className="schoolday__kids">
          {kids.map((k) => {
            const info = school?.kids[k.name.toLowerCase()];
            const items = itemsForKid(k, part);
            const done = items.filter((i) =>
              routineTicked.includes(tickKey(k.id, part, i.key)),
            ).length;
            return (
              <div key={k.id} className="schoolday__kid">
                {/* Name, special, lessons and progress share one line: on the wall every
                    row this widget saves is a row of weather or events left on screen. */}
                <div
                  className="people__name schoolday__kidhead"
                  style={{ borderColor: k.color }}
                >
                  <span>{k.name}</span>
                  {info?.special && (
                    <span className="schoolday__special">{info.special}</span>
                  )}
                  {info?.lessons.map((l) => (
                    <span key={l.name + l.time} className="schoolday__lesson">
                      {lessonIcon(l.name)} {l.name}
                      {l.time && (
                        <span className="schoolday__time"> {l.time}</span>
                      )}
                    </span>
                  ))}
                  {items.length > 0 && (
                    <span className="schoolday__progress">
                      {done}/{items.length}
                    </span>
                  )}
                </div>
                {upcoming && (
                  <TomorrowLine
                    label={upcoming.label}
                    info={upcoming.school.kids[k.name.toLowerCase()]}
                    reminders={upcomingFor(k.name)}
                  />
                )}
                <RoutineBlock
                  kidId={k.id}
                  kidIndex={kids.indexOf(k)}
                  kidCount={kids.length}
                  part={part}
                  items={items}
                  dateKey={todayKey}
                  ticked={routineTicked}
                  onTick={routineTick}
                />
                <ReminderList
                  items={reminders.filter((r) => r.kid === k.name)}
                />
              </div>
            );
          })}
        </div>
      )}

      {everyone.length > 0 && (
        <div className="schoolday__everyone">
          <div className="schoolday__label">Everyone</div>
          <ReminderList items={everyone} />
        </div>
      )}

      {upcoming && upcomingFor(null).length > 0 && (
        <TomorrowLine label={`${upcoming.label} · everyone`} reminders={upcomingFor(null)} />
      )}
    </div>
  );
}

/** The next school day for one child: special, lessons with times, and what to wear or
 *  bring. Read-only: the boxes to tick appear on the day itself. */
function TomorrowLine({
  label,
  info,
  reminders,
}: {
  label: string;
  info?: KidDay;
  reminders: string[];
}) {
  if (!info?.special && !info?.lessons.length && reminders.length === 0) return null;
  return (
    <div className="schoolday__tomorrow">
      <span className="schoolday__tomorrowlabel">{label}</span>
      {info?.special && <span className="schoolday__special">{info.special}</span>}
      {info?.lessons.map((l) => (
        <span key={l.name + l.time} className="schoolday__lesson">
          {lessonIcon(l.name)} {l.name}
          {l.time && <span className="schoolday__time"> {l.time}</span>}
        </span>
      ))}
      {reminders.map((r) => (
        <span key={r} className="schoolday__tomorrowreminder">
          {reminderIcon(r)} {r}
        </span>
      ))}
    </div>
  );
}

/** One child's checklist for the current part of the day, or their reward once it's done. */
function RoutineBlock({
  kidId,
  kidIndex,
  kidCount,
  part,
  items,
  dateKey,
  ticked,
  onTick,
}: {
  kidId: number;
  kidIndex: number;
  kidCount: number;
  part: Part;
  items: { key: string; text: string; lesson?: boolean }[];
  dateKey: string;
  ticked: string[];
  onTick: (key: string) => void;
}) {
  const [showList, setShowList] = useState(false);
  const [reveal, setReveal] = useState(false);
  if (items.length === 0) return null;
  const keyOf = (k: string) => tickKey(kidId, part, k);
  const done = items.filter((i) => ticked.includes(keyOf(i.key))).length;

  if (done === items.length && !showList) {
    const joke = pickFor(JOKES, dateKey, kidIndex, kidCount);
    const fact = pickFor(FACTS, dateKey, kidIndex, kidCount);
    return (
      <div className="schoolday__reward" data-part={part}>
        <div className="schoolday__reward-head">
          {part === "morning" ? "🎉 All done!" : "🌟 All done!"}
        </div>
        {part === "morning" ? (
          <button
            className="schoolday__joke"
            onClick={() => setReveal((r) => !r)}
          >
            <span>{joke.q}</span>
            <span className="schoolday__answer">
              {reveal ? joke.a : "Tap for the answer"}
            </span>
          </button>
        ) : (
          <div className="schoolday__fact">
            <span className="schoolday__label">Did you know?</span>
            {fact}
          </div>
        )}
        <button className="schoolday__back" onClick={() => setShowList(true)}>
          See list
        </button>
      </div>
    );
  }

  return (
    <div className="schoolday__routine">
      {done === items.length && (
        <button className="schoolday__back" onClick={() => setShowList(false)}>
          {part === "morning" ? "Show the joke" : "Show the fun fact"}
        </button>
      )}
      <ul className="schoolday__reminders">
        {items.map((i) => {
          const on = ticked.includes(keyOf(i.key));
          return (
            <li key={i.key} className="listitem" data-checked={on}>
              <button
                className="listitem__check"
                aria-label={on ? `Untick ${i.text}` : `Tick off ${i.text}`}
                onClick={() => onTick(keyOf(i.key))}
              >
                {on ? "✓" : ""}
              </button>
              <span className="listitem__text">
                {i.lesson && `${lessonIcon(i.text)} `}
                {i.text}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function lessonIcon(name: string): string {
  const n = name.toLowerCase();
  if (/violin|viola|cello|bass|strings|orchestra/.test(n)) return "🎻";
  if (/band|trumpet|flute|clarinet|sax|trombone/.test(n)) return "🎺";
  if (/piano/.test(n)) return "🎹";
  if (/chorus|choir/.test(n)) return "🎤";
  return "•";
}

/** All-day events are UTC-midnight dates; their date is the first ten characters. */
function utcDay(e: CalendarEvent): string {
  return e.start_at.slice(0, 10);
}

// -------------------------------- registry -----------------------------------

export const WIDGETS: Record<string, WidgetDef> = {
  upcoming_events: { component: UpcomingEvents, label: "Upcoming events" },
  today_agenda: { component: TodayAgenda, label: "Today by person" },
  clock: { component: Clock, label: "Clock and date" },
  mini_month: { component: MiniMonth, label: "Month at a glance" },
  weather: { component: Weather, label: "Weather" },
  list: { component: ListWidget, label: "Shared list" },
  countdown: { component: Countdown, label: "Countdown" },
  note: { component: Note, label: "Family note" },
  school_day: { component: SchoolDayWidget, label: "School day" },
};

/** Midnight today. Used as a query anchor so React Query keys stay stable. */
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function nextHour(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

function atNoon(d: Date): Date {
  const out = new Date(d);
  out.setHours(12, 0, 0, 0);
  return out;
}
