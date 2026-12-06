import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchFeedText } from "@/lib/calendar-feed-url";
import { eventsInRange, type FeedEvent } from "@/lib/ics-read";
import { googleEvents, GoogleSignInExpired } from "@/lib/google-calendar";
import { scopeForName, type ProjectScope } from "@/lib/projects";

export type CalendarEvent = FeedEvent & {
  feedId: string;
  // set for Google events: their own colour, calendar name, and whether they can be moved
  color?: string;
  calendar?: string;
  google?: { calendarId: string; eventId: string; writable: boolean };
  /** Whose calendar it's from, read off the calendar's name — decides which side shows it. */
  scope: ProjectScope;
};

export type CalendarError = { feedId: string; name: string; message: string; reconnect?: boolean };

/** One invite often sits on several calendars (yours, a shared one, a linked
 *  copy of the same one). Show it once: same day, time and title = same event.
 *  A copy you can edit in Google wins over a read-only one. */
export function dropRepeats(events: CalendarEvent[]): CalendarEvent[] {
  const seen = new Map<string, number>();
  const out: CalendarEvent[] = [];
  for (const e of events) {
    const key = [e.date, e.allDay ? "all-day" : e.time, e.title.trim().toLowerCase().replace(/\s+/g, " ")].join("|");
    const at = seen.get(key);
    if (at === undefined) { seen.set(key, out.length); out.push(e); continue; }
    if (e.google?.writable && !out[at].google?.writable) out[at] = e;
  }
  return out;
}

/** Every event between two Pacific days from a user's Google calendars and
 *  subscribed calendar links. One bad link never hides the others — it lands
 *  in `errors` instead. `supabase` only reads calendar_feeds, so the signed-in
 *  client (the Calendar page) and the service client (the morning brief) both work. */
export async function loadCalendarEvents(supabase: SupabaseClient, userId: string, from: string, to: string) {
  const { data: feeds } = await supabase.from("calendar_feeds").select("id,name,url").eq("user_id", userId);
  const events: CalendarEvent[] = [];
  const errors: CalendarError[] = [];

  await Promise.all([
    googleEvents(userId, from, to)
      .then(({ events: list, failed }) => {
        events.push(...list.map((e) => ({ ...e, scope: scopeForName(e.calendar) })));
        for (const f of failed) errors.push({ feedId: "google", name: `Google · ${f.calendar}`, message: f.message });
      })
      .catch((e) => { errors.push({ feedId: "google", name: "Google", message: e instanceof Error ? e.message : "Couldn't read Google Calendar.", reconnect: e instanceof GoogleSignInExpired }); }),
    ...(feeds ?? []).map(async (f) => {
      try {
        const text = await fetchFeedText(f.url as string);
        for (const e of eventsInRange(text, from, to)) events.push({ ...e, feedId: f.id as string, scope: scopeForName(f.name as string) });
      } catch (e) {
        errors.push({ feedId: f.id as string, name: f.name as string, message: e instanceof Error ? e.message : "Couldn't read this calendar." });
      }
    }),
  ]);

  return { events: dropRepeats(events), errors };
}
