// Reads an iCalendar feed (for example a Google Calendar "secret address"), including repeating events.
import ICAL from "npm:ical.js@2.1.0";

export type CalendarEvent = { uid: string; title: string; starts_at: string; ends_at: string; all_day: boolean };

export function parseCalendar(source: string, from: Date, to: Date, max = 50): CalendarEvent[] {
  const root = new ICAL.Component(ICAL.parse(source));
  ICAL.TimezoneService.reset();
  for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  const all = root.getAllSubcomponents("vevent").map((c) => new ICAL.Event(c));
  const events = new Map(all.filter((e) => !e.isRecurrenceException()).map((e) => [e.uid, e]));
  for (const e of all) if (e.isRecurrenceException()) events.get(e.uid)?.relateException(e);
  const out: CalendarEvent[] = [];
  const add = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    const s = start.toJSDate(), f = end.toJSDate();
    if (f <= from || s >= to || String(event.component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED") return;
    out.push({ uid: `${event.uid}:${s.toISOString()}`, title: String(event.summary || "(no title)").replace(/[<>]/g, "").slice(0, 200), starts_at: s.toISOString(), ends_at: f.toISOString(), all_day: start.isDate });
  };
  for (const event of events.values()) {
    if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
    const iterator = event.iterator();
    // Bounded: a daily event started many years ago is still only a few thousand steps.
    for (let i = 0; i < 10000; i++) {
      const next = iterator.next();
      if (!next || next.toJSDate() >= to) break;
      const found = event.getOccurrenceDetails(next);
      add(found.item, found.startDate, found.endDate);
    }
  }
  return out.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, max);
}
