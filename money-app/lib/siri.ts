/**
 * "Hey Siri, add a task in MoneyApp" / "Hey Siri, add an event in MoneyApp".
 *
 * Siri hands over whatever Chris said ("call the bank tomorrow at 3",
 * "dentist Tuesday 2 to 3 at Main Street Dental"). Claude reads the day, time
 * and side out of it, then:
 *   • a task becomes an ordinary to-do (project_tasks, the "Money App" list),
 *     so it shows on Today, the Calendar, and buzzes the phone when due;
 *   • an event goes on Chris's main Google calendar, which the Calendar page
 *     already reads. No guests: Siri never sends invites to anyone.
 *
 * `say` is the sentence Siri speaks back. Callers: the iPhone app's App
 * Intents (ios/MoneyApp/SiriIntents.swift) and a plain Shortcut, both through
 * app/api/siri/route.ts.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createGoogleEvent } from "@/lib/google-calendar";
import { normalizeDueDate, normalizeDueTime, type ProjectScope } from "@/lib/projects";

export type SiriKind = "task" | "event";
/** "auto": the app's Listen button, where Chris just talks and we work out which. */
export type SiriAsk = SiriKind | "auto";
export type SiriResult = { ok: true; say: string; kind: SiriKind; id: string | null } | { ok: false; say: string };

const MODEL = "claude-opus-5-5";
const PT = "America/Los_Angeles";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today, the weekday and the time right now, in Pacific time. */
export function pacificNow(at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: PT, year: "numeric", month: "2-digit", day: "2-digit", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at).map((p) => [p.type, p.value]),
  );
  return { today: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, time: `${parts.hour}:${parts.minute}` };
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const plusMinutes = (hhmm: string, n: number) => {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.min(h * 60 + m + n, 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/** "Tomorrow at 3:00 PM", "Tue, Nov 18", "today". */
export function spokenWhen(today: string, date: string | null, time: string | null): string {
  if (!date) return "";
  const day = date === today ? "today" : date === addDays(today, 1) ? "tomorrow"
    : new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  if (!time) return day;
  const [h, m] = time.split(":").map(Number);
  const clock = `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
  return `${day} at ${clock}`;
}

const TASK_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "due_date", "due_time", "side"],
  properties: {
    title: { type: "string", description: "The to-do itself, short, first letter capitalized, without the day/time words. E.g. \"Call the bank\"." },
    due_date: { type: "string", description: "YYYY-MM-DD if a day was said (today, tomorrow, Friday, the 20th, next week = next Monday), else empty string." },
    due_time: { type: "string", description: "24-hour HH:MM if a time was said, else empty string. Only with a due_date." },
    side: { type: "string", enum: ["personal", "business"], description: "business only when it is clearly about the gym (BoxingRX, Montier, members, coaches, classes, payroll, the business). Otherwise personal." },
  },
} as const;

const EVENT_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "date", "all_day", "start_time", "end_time", "location"],
  properties: {
    title: { type: "string", description: "What the event is, short, first letter capitalized, without the day/time/place words. E.g. \"Dentist\"." },
    date: { type: "string", description: "YYYY-MM-DD. If no day was said: today when the time is still ahead today, else tomorrow." },
    all_day: { type: "boolean", description: "true only when no time at all was said." },
    start_time: { type: "string", description: "24-hour HH:MM, or empty string when all_day." },
    end_time: { type: "string", description: "24-hour HH:MM. If no end or length was said, one hour after start_time. Empty string when all_day." },
    location: { type: "string", description: "Where, if a place was said, else empty string." },
  },
} as const;

type ParsedTask = { title: string; due_date: string; due_time: string; side: "personal" | "business" };
type ParsedEvent = { title: string; date: string; all_day: boolean; start_time: string; end_time: string; location: string };

async function ask<T>(kind: SiriKind, text: string, now: ReturnType<typeof pacificNow>): Promise<T | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 15_000, maxRetries: 1 });
  try {
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      output_config: { effort: "low", format: { type: "json_schema", schema: kind === "task" ? TASK_SCHEMA : EVENT_SCHEMA } },
      system: `You turn something said to Siri into a ${kind === "task" ? "to-do" : "calendar event"} for Chris's MoneyApp. `
        + `It was dictated, so fix obvious speech-to-text slips but keep his words. `
        + `Right now it is ${now.weekday} ${now.today}, ${now.time} Pacific time. Every day and time you give is Pacific. `
        + `A weekday name means the next one coming (today's weekday means today if the time is still ahead, else a week out).`,
      messages: [{ role: "user", content: text }],
    });
    if ((msg.stop_reason as string) === "refusal") return null;
    const out = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return JSON.parse(out) as T;
  } catch {
    return null;
  }
}

const EVENT_WORDS = /^(please\s+)?(add|create|make|new|schedule|put|book|set up)\s+(a\s+|an\s+)?(event|calendar (event|invite)|meeting|appointment)\b|\b(on|to) (my|the) calendar\b/i;
const TASK_WORDS = /^(please\s+)?((add|create|make|new|put)\s+(a\s+|an\s+)?(task|to-?do|reminder)\b|remind me\b)|\b(to|on) my (to-?do|task)s?( list)?\b/i;

const KIND_SCHEMA = {
  type: "object", additionalProperties: false, required: ["kind"],
  properties: {
    kind: { type: "string", enum: ["task", "event"], description: "event when it is something happening at a set time that would go on a calendar (appointment, meeting, class, dinner, flight, call booked with someone). task when it is something to get done (call, pay, buy, send, fix), even with a deadline or time." },
  },
} as const;

/** Task or event, for words said to the Listen button. The words he used win; Claude decides the rest; a task if all else fails. */
export async function guessKind(said: string): Promise<SiriKind> {
  if (EVENT_WORDS.test(said)) return "event";
  if (TASK_WORDS.test(said)) return "task";
  if (!process.env.ANTHROPIC_API_KEY) return "task";
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 10_000, maxRetries: 1 });
  try {
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 256,
      output_config: { effort: "low", format: { type: "json_schema", schema: KIND_SCHEMA } },
      system: "Chris said this to his to-do and calendar app. Decide whether it is a to-do or a calendar event.",
      messages: [{ role: "user", content: said.slice(0, 500) }],
    });
    const out = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return (JSON.parse(out) as { kind?: string }).kind === "event" ? "event" : "task";
  } catch {
    return "task";
  }
}

/** Siri sometimes leaves the trigger words in ("add a task to ..."). */
function tidy(text: string): string {
  return text.trim().replace(/\s+/g, " ")
    .replace(/^(please\s+)?(add|create|make|new|schedule|put|book|set up)\s+(a\s+|an\s+)?(task|to-?do|reminder|event|calendar (event|invite)|meeting|appointment)\s*(to|for|called|:)?\s*/i, "")
    .slice(0, 500);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export async function addFromSiri(
  db: SupabaseClient, userId: string, asked: SiriAsk, said: string, at = new Date(),
): Promise<SiriResult> {
  const kind: SiriKind = asked === "auto" ? (said.trim() ? await guessKind(said.trim()) : "task") : asked;
  const text = tidy(said);
  if (!text && asked === "auto") return { ok: false, say: "I didn't catch that. Try again." };
  if (!text) return { ok: false, say: kind === "task" ? "I didn't catch the task. Try again." : "I didn't catch the event. Try again." };
  const now = pacificNow(at);

  if (kind === "task") {
    // If Claude can't be reached, the words still become a to-do — better than losing them.
    const p = await ask<ParsedTask>("task", text, now);
    const title = capital((p?.title?.trim() || text).slice(0, 200));
    const due = p && DATE_RE.test(p.due_date) ? normalizeDueDate(p.due_date) : null;
    const time = due ? normalizeDueTime(p?.due_time) : null;
    const scope: ProjectScope = p?.side === "business" ? "business" : "personal";
    const { data, error } = await db.from("project_tasks")
      .insert({ user_id: userId, title, scope, due_date: due, due_time: time, notes: p ? null : "Added with Siri." })
      .select("id").single();
    if (error) return { ok: false, say: "MoneyApp couldn't save that task. Try again in a minute." };
    const when = spokenWhen(now.today, due, time);
    return { ok: true, kind, id: (data?.id as string) ?? null, say: `Added "${title}"${when ? ` for ${when}` : ""}${scope === "business" ? " to Business" : ""}.` };
  }

  const p = await ask<ParsedEvent>("event", text, now);
  if (!p || !p.title?.trim() || !DATE_RE.test(p.date)) {
    return { ok: false, say: "I couldn't work out when that event is. Try again with a day and time." };
  }
  const timed = !p.all_day && !!normalizeDueTime(p.start_time);
  const start = timed ? normalizeDueTime(p.start_time)! : "";
  let end = timed ? normalizeDueTime(p.end_time) ?? "" : "";
  if (timed && (!end || end <= start)) end = plusMinutes(start, 60);
  if (timed && end <= start) return { ok: false, say: "That event runs past midnight. Add it from the Calendar page instead." };
  const title = capital(p.title.trim().slice(0, 200));
  try {
    // "primary" is the main calendar of the connected Google account.
    const id = await createGoogleEvent(userId, "primary", {
      title, location: p.location?.trim() ?? "", description: "Added with Siri.",
      allDay: !timed, date: p.date, startTime: start, endTime: end,
    });
    return { ok: true, kind, id, say: `Added "${title}" to your calendar for ${spokenWhen(now.today, p.date, timed ? start : null)}.` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    return {
      ok: false,
      say: /isn't connected/i.test(msg)
        ? "Google Calendar isn't connected to MoneyApp. Connect it on the Calendar page first."
        : "Google Calendar wouldn't take that event. Try again in a minute.",
    };
  }
}
