// Two-way Google Calendar link. The user signs in once; we keep a refresh token
// (server-side only) and use it to read events, move them, and keep a dedicated
// "Money App – Projects & To-Dos" calendar in step with the page.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { PT, epochToWall, wallToEpoch } from "@/lib/ics-read";
import type { FeedEvent } from "@/lib/ics-read";
import { TIMED_TASK_MINUTES, addMinutes, type ProjectRow, type TaskRow } from "@/lib/projects";

const API = "https://www.googleapis.com/calendar/v3";
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.calendars",
  "openid", "email",
].join(" ");
/** Gmail, asked for only when connecting from the Email page, so a
 *  calendar-only reconnect doesn't ask for mail too. include_granted_scopes
 *  keeps it on later reconnects either way. gmail.modify (since 2026-11-12,
 *  was gmail.readonly) lets the inbox archive, trash, flag, mark read and
 *  (since 2026-11-26) send replies and forwards — never delete for good. */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
/** Gmail filters (2026-11-26): "Block" makes one that sends a sender's new
 *  mail to Trash. Accounts connected before then reconnect once for it. */
export const GMAIL_FILTER_SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";
/** Read-only Google Contacts (2026-11-26): the To / Cc / Bcc boxes suggest
 *  your saved contacts and "Other contacts" (everyone you've emailed, which is
 *  what Gmail's own suggestions use). Accounts connected before then reconnect
 *  once for it; until they do, suggestions come from their Sent mail. */
export const CONTACTS_SCOPES = "https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly";
/** "Headers only": lets an app see an email's From / Subject / Date but never
 *  the email itself, and Google enforces it even when gmail.modify is granted
 *  too. So with it in the sign-in the inbox list loads, but every email
 *  refuses to open ("Metadata scope doesn't allow format FULL"). The app never
 *  asks for it, yet a Google grant that has it keeps it, and
 *  include_granted_scopes carried it into every new sign-in, so Reconnect
 *  never cleared it (cmassenz@gmail.com, 2026-12-04). A sign-in that comes
 *  back with it is revoked (that wipes the whole old grant) and Google is
 *  asked once more from a clean start: see the callback. */
export const GMAIL_METADATA_SCOPE = "https://www.googleapis.com/auth/gmail.metadata";
export const isHeadersOnly = (scope: string | null | undefined) => (scope ?? "").split(" ").includes(GMAIL_METADATA_SCOPE);
/** A new sign-in came back headers-only (above) and was revoked, which wipes
 *  the whole old grant; one more trip through Google's screen starts clean.
 *  main: it was the main sign-in (calendar + mail), not an extra inbox. */
export class GoogleHeadersOnly extends Error {
  constructor(public main: boolean) { super("Google only gave the app email headers."); }
}
/** Still headers-only after the clean start: only the person can clear it. */
export const HEADERS_ONLY_STUCK = "Google still only lets the app see email headers, so emails won't open. Remove this app's access at myaccount.google.com/connections, then reconnect";
const APP_CAL_NAME = "Money App – Projects & To-Dos";
const DAY = 86400000;

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const googleRedirectUri = (origin: string) => `${origin}/api/google/callback`;

/** gmail: the main sign-in plus Gmail (from the Email page).
 *  mailOnly: another Gmail account for the inbox — mail only, no calendar, and
 *  Google asks which account so a different one can be picked.
 *  fresh: only what's asked for here, nothing carried over from earlier
 *  sign-ins (the second try after a headers-only one). */
export function googleAuthUrl(origin: string, state: string, opts: { gmail?: boolean; mailOnly?: boolean; fresh?: boolean } = {}): string {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: googleRedirectUri(origin), response_type: "code",
    scope: opts.mailOnly ? `openid email ${GMAIL_SCOPE} ${GMAIL_FILTER_SCOPE} ${CONTACTS_SCOPES}` : opts.gmail ? `${SCOPES} ${GMAIL_SCOPE} ${GMAIL_FILTER_SCOPE} ${CONTACTS_SCOPES}` : SCOPES,
    access_type: "offline", prompt: opts.mailOnly ? "select_account consent" : "consent", state,
  });
  if (!opts.fresh) q.set("include_granted_scopes", "true");
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

// The sign-in's "state" names who started it and is signed, so the callback
// can trust it without the app's sign-in cookie. That matters on the iPhone:
// Google refuses to sign in inside the app's web view, so the app hands the
// consent screen to Safari, and Safari has none of the app's cookies. Before,
// Google's answer landed in Safari signed out, got bounced to the GitHub
// login, and the new Google sign-in was thrown away.
const STATE_TTL = 15 * 60 * 1000;
const stateSig = (body: string) =>
  createHmac("sha256", process.env.GOOGLE_CLIENT_SECRET!).update(`google-state:${body}`).digest("base64url");

/** Where the sign-in goes back to when it's done: the calendar (default), the
 *  Email page, or the Email page after adding another Gmail account ("mailadd"). */
export type GoogleReturn = "calendar" | "email" | "mailadd";

/** again: the second try after a headers-only sign-in was revoked, so the
 *  callback doesn't revoke and ask yet again (no loop). */
export function makeGoogleState(userId: string, back: GoogleReturn = "calendar", again = false): string {
  const tail = again ? `.${back}.again` : back === "calendar" ? "" : `.${back}`;
  const body = `${userId}.${Date.now() + STATE_TTL}.${randomBytes(8).toString("hex")}${tail}`;
  return `${body}.${stateSig(body)}`;
}

/** The user who started this Google sign-in, or null if the state is forged or stale. */
export function readGoogleState(state: string | null): string | null {
  return readGoogleStateFull(state)?.userId ?? null;
}

/** As readGoogleState, plus which page the sign-in started from. */
export function readGoogleStateFull(state: string | null): { userId: string; back: GoogleReturn; again: boolean } | null {
  if (!state) return null;
  const cut = state.lastIndexOf(".");
  if (cut < 0) return null;
  const body = state.slice(0, cut);
  const sig = Buffer.from(state.slice(cut + 1));
  const want = Buffer.from(stateSig(body));
  if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
  const [userId, exp, , back, again] = body.split(".");
  return userId && Number(exp) > Date.now() ? { userId, back: back === "email" || back === "mailadd" ? back : "calendar", again: again === "again" } : null;
}

/** Google no longer accepts the saved sign-in (it answers "invalid_grant",
 *  worded as a bare "Bad Request"): it expired or was revoked. Only signing
 *  in again fixes it, so the page offers a Reconnect button for this one. */
export class GoogleSignInExpired extends Error {}

async function tokenCall(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...body }),
    signal: AbortSignal.timeout(10000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === "invalid_grant" && body.grant_type === "refresh_token") {
      throw new GoogleSignInExpired("Your Google sign-in ran out. Reconnect Google to bring your calendars back.");
    }
    throw new Error(j.error_description || j.error || `Google answered ${res.status}`);
  }
  return j as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string };
}

const NO_REFRESH = "Google didn't hand back a long-lasting sign-in. Remove the app at myaccount.google.com/permissions and try again.";
function idTokenEmail(idToken: string | undefined): string | null {
  try { return JSON.parse(Buffer.from(idToken!.split(".")[1], "base64url").toString()).email ?? null; } catch { return null; }
}

/** Take a sign-in back from Google. Revoking one sign-in drops every
 *  permission that Google account gave the app (the saved one too), so the
 *  next trip through Google's screen starts from nothing. Waited for, so
 *  that trip can't race it. */
async function revokeGrant(token: string) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(10000),
  }).catch(() => null);
}

/** The main sign-in (calendar, and Gmail when it came from the Email page).
 *  headersOnly: saved, but Google still gave only email headers (again = this
 *  was already the clean second try); emails won't open until it's cleared. */
export async function connectWithCode(userId: string, origin: string, code: string, again = false): Promise<{ headersOnly: boolean }> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: googleRedirectUri(origin) });
  if (!t.refresh_token) throw new Error(NO_REFRESH);
  const headersOnly = isHeadersOnly(t.scope);
  if (headersOnly && !again) {
    await revokeGrant(t.refresh_token);
    tokens.delete(userId);
    throw new GoogleHeadersOnly(true);
  }
  const email = idTokenEmail(t.id_token);
  // Keep app_calendar_id: reconnecting used to clear it, so every reconnect
  // made a brand-new "Money App" calendar and left the old one (with all its
  // to-dos) on the phone, which showed each to-do two, three times.
  // ensureAppCalendar checks the saved id is still there (a different Google
  // account won't have it) and finds or makes the right one if not.
  const { error } = await createServiceClient().from("google_accounts")
    .upsert({ user_id: userId, email, refresh_token: t.refresh_token });
  if (error) throw new Error(error.message);
  tokens.delete(userId);
  return { headersOnly };
}

/** Another Gmail account for the inbox (mail_accounts), beside the main sign-in.
 *  Saving the same address again just renews its sign-in. "main" = it's the
 *  main sign-in's own address, which is already in the inbox. headersOnly: as
 *  for connectWithCode. */
export async function connectMailAccount(userId: string, origin: string, code: string, again = false): Promise<{ email: string; main: boolean; renewed?: boolean; headersOnly?: boolean }> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: googleRedirectUri(origin) });
  const email = idTokenEmail(t.id_token)?.toLowerCase();
  if (!email) throw new Error("Google didn't say which account that was. Try again.");
  const db = createServiceClient();
  const main = await getAccount(userId);
  const isMain = main?.email?.toLowerCase() === email;
  const headersOnly = isHeadersOnly(t.scope);
  if (headersOnly && !again) {
    // Whichever account it is, the grant is wiped and asked for again clean.
    await revokeGrant(t.refresh_token ?? t.access_token);
    if (isMain) tokens.delete(userId);
    throw new GoogleHeadersOnly(isMain);
  }
  if (isMain) {
    // The main address picked here: renew the main sign-in with this new one
    // instead of throwing it away (it used to say "already here" and leave the
    // expired sign-in in place). Only when it still carries the calendar's
    // permissions; otherwise renewed:false sends it through the full reconnect.
    const granted = new Set((t.scope ?? "").split(" "));
    const hasCalendar = SCOPES.split(" ").filter((s) => s.startsWith("https://")).every((s) => granted.has(s));
    if (!t.refresh_token || !hasCalendar) return { email, main: true, renewed: false };
    const { error } = await db.from("google_accounts").update({ refresh_token: t.refresh_token }).eq("user_id", userId);
    if (error) throw new Error(error.message);
    tokens.delete(userId);
    return { email, main: true, renewed: true, headersOnly };
  }
  if (!t.refresh_token) throw new Error(NO_REFRESH);
  const { data, error } = await db.from("mail_accounts")
    .upsert({ user_id: userId, email, refresh_token: t.refresh_token }, { onConflict: "user_id,email" }).select("id").single();
  if (error) throw new Error(/mail_accounts/.test(error.message) ? "Extra email accounts need a one-time database update first (supabase/mail_accounts.sql)." : error.message);
  tokens.delete(`mail:${data.id}`);
  return { email, main: false, headersOnly };
}

type Account = { email: string | null; refresh_token: string; app_calendar_id: string | null };
export async function getAccount(userId: string): Promise<Account | null> {
  const { data } = await createServiceClient().from("google_accounts")
    .select("email,refresh_token,app_calendar_id").eq("user_id", userId).maybeSingle();
  return (data as Account | null) ?? null;
}

export async function disconnectGoogle(userId: string) {
  const acc = await getAccount(userId);
  // Take the to-do mirror away with the connection; left behind, it would sit
  // on the phone forever with to-dos that no longer change.
  if (acc?.app_calendar_id) await g(userId, acc, `/calendars/${encodeURIComponent(acc.app_calendar_id)}`, { method: "DELETE" }).catch(() => null);
  if (acc) fetch(`https://oauth2.googleapis.com/revoke?token=${acc.refresh_token}`, { method: "POST" }).catch(() => {});
  await createServiceClient().from("google_accounts").delete().eq("user_id", userId);
  tokens.delete(userId);
}

// Each server copy keeps its own access tokens. A reconnect clears only the
// copy that handled it, so a token is also tied to the saved sign-in it came
// from: once the sign-in changes (new permissions, like Gmail), every copy
// fetches a fresh token instead of using its old one for up to an hour.
const tokens = new Map<string, { token: string; exp: number; from: string; scope: string | null }>();
// Keyed by user id for the main sign-in, "mail:<id>" for an extra Gmail account.
async function accessToken(key: string, acc: { refresh_token: string }): Promise<string> {
  const hit = tokens.get(key);
  if (hit && hit.from === acc.refresh_token && hit.exp > Date.now() + 60000) return hit.token;
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: acc.refresh_token });
  tokens.set(key, { token: t.access_token, exp: Date.now() + t.expires_in * 1000, from: acc.refresh_token, scope: t.scope ?? null });
  return t.access_token;
}

/** The permissions the saved Google sign-in carries (space-separated), or
 *  null if Google didn't say or there's no sign-in. */
export async function googleGrantedScopes(userId: string): Promise<string | null> {
  const acc = await getAccount(userId);
  if (!acc) return null;
  await accessToken(userId, acc);
  return tokens.get(userId)?.scope ?? null;
}

async function g(userId: string, acc: Account, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(userId, acc)}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 204) return null;
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Google answered ${res.status}`);
  return j;
}

/** A Google API answer that wasn't OK, with Google's status and reason kept
 *  so callers can tell "no permission for this" from other failures. */
export class GoogleApiError extends Error {
  constructor(message: string, public status: number, public reason: string | null) { super(message); }
}

/** One call to any Google API with the saved sign-in (Gmail uses this). */
export async function googleApi<T = unknown>(userId: string, url: string, init: RequestInit = {}): Promise<T> {
  const acc = await getAccount(userId);
  if (!acc) throw new GoogleApiError("Google isn't connected.", 401, "notConnected");
  return googleApiAs<T>({ key: userId, refresh_token: acc.refresh_token }, url, init);
}

/** As googleApi, with a given sign-in: the main one (key = user id) or an
 *  extra Gmail account (key = "mail:<id>"). */
export async function googleApiAs<T = unknown>(cred: { key: string; refresh_token: string }, url: string, init: RequestInit = {}, retried = false): Promise<T> {
  // A caller may name its own content type (Gmail's upload of a big email) and a longer wait.
  const res = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(cred.key, cred)}`, "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) },
    signal: init.signal ?? AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => ({}));
  // "Not enough permission" can be a token from before the latest sign-in:
  // drop it and ask once more with a fresh one.
  if (!res.ok && !retried && (res.status === 401 || /insufficient/i.test(j?.error?.message ?? ""))) {
    tokens.delete(cred.key);
    return googleApiAs<T>(cred, url, init, true);
  }
  if (!res.ok) {
    const reason = j?.error?.errors?.[0]?.reason ?? j?.error?.details?.[0]?.reason ?? j?.error?.status ?? null;
    throw new GoogleApiError(j?.error?.message || `Google answered ${res.status}`, res.status, reason);
  }
  return j as T;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export type GoogleEvent = FeedEvent & { feedId: string; google: { calendarId: string; eventId: string; writable: boolean }; color: string; calendar: string };
type CalItem = { id: string; summary: string; summaryOverride?: string; backgroundColor?: string; accessRole: string; selected?: boolean; primary?: boolean };
/** The app's own to-do mirror, or a leftover copy of it from an older connection. */
const isAppCal = (c: CalItem, acc: Account) => c.id === acc.app_calendar_id || (c.accessRole === "owner" && !c.primary && c.summary === APP_CAL_NAME);

export type WritableCalendar = { id: string; name: string; color: string; primary: boolean };
/** Calendars a new event can go in: ones you own or can edit, primary first.
 *  The app's own to-do mirror calendar is left out (the sync would delete it). */
export async function googleWritableCalendars(userId: string): Promise<WritableCalendar[]> {
  const acc = await getAccount(userId);
  if (!acc) return [];
  const items: CalItem[] = (await g(userId, acc, "/users/me/calendarList?minAccessRole=writer")).items ?? [];
  return items
    .filter((c) => !isAppCal(c, acc))
    .map((c) => ({ id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor ?? "#3b82f6", primary: !!c.primary }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

export type ShownCalendar = { id: string; name: string; color: string; writable: boolean };
/** The calendars whose events the app shows: every one ticked in Google
 *  Calendar for this account, except the app's own to-do mirror. */
export async function googleShownCalendars(userId: string): Promise<ShownCalendar[]> {
  const acc = await getAccount(userId);
  if (!acc) return [];
  const items: CalItem[] = (await g(userId, acc, "/users/me/calendarList?minAccessRole=reader")).items ?? [];
  return items
    .filter((c) => c.selected && !isAppCal(c, acc))
    .map((c) => ({ id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor ?? "#3b82f6", writable: c.accessRole === "owner" || c.accessRole === "writer" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Events from every calendar shown in Google. Each calendar is read on its
 *  own, so one that Google refuses (it has answered a bare "Bad Request" for
 *  some) is reported by name in `failed` instead of hiding all the others. */
export async function googleEvents(userId: string, from: string, to: string): Promise<{ events: GoogleEvent[]; failed: { calendar: string; message: string }[] }> {
  const acc = await getAccount(userId);
  if (!acc) return { events: [], failed: [] };
  const cals: CalItem[] = ((await g(userId, acc, "/users/me/calendarList?minAccessRole=reader")).items ?? [])
    .filter((c: CalItem) => c.selected && !isAppCal(c, acc));
  const timeMin = new Date(Date.parse(`${from}T00:00:00Z`) - DAY).toISOString();
  const timeMax = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY).toISOString();
  const out: GoogleEvent[] = [];
  const failed: { calendar: string; message: string }[] = [];
  await Promise.all(cals.map(async (c) => {
    // No orderBy: the page sorts by day and time itself.
    const q = new URLSearchParams({ singleEvents: "true", maxResults: "2500", timeMin, timeMax });
    let list;
    try {
      list = await g(userId, acc, `/calendars/${encodeURIComponent(c.id)}/events?${q}`);
    } catch (e) {
      failed.push({ calendar: c.summaryOverride || c.summary || c.id, message: e instanceof Error ? e.message : "Couldn't read it." });
      return;
    }
    for (const e of list.items ?? []) {
      if (e.status === "cancelled" || !e.start) continue;
      const base = {
        feedId: `google:${c.id}`, title: e.summary || "(no title)", location: e.location ?? null,
        google: { calendarId: c.id, eventId: e.id as string, writable: c.accessRole === "owner" || c.accessRole === "writer" },
        color: c.backgroundColor ?? "#3b82f6", calendar: c.summaryOverride || c.summary,
      };
      if (e.start.date) {
        const span = Math.min(31, Math.max(1, dayDiff(e.start.date, e.end?.date ?? addDays(e.start.date, 1))));
        for (let i = 0; i < span; i++) {
          const date = addDays(e.start.date, i);
          if (date >= from && date <= to) out.push({ ...base, id: `${e.id}|${date}`, date, allDay: true, time: null });
        }
      } else if (e.start.dateTime) {
        const pw = epochToWall(Date.parse(e.start.dateTime), PT);
        const date = new Date(pw).toISOString().slice(0, 10);
        if (date >= from && date <= to) {
          const d = new Date(pw);
          const h = d.getUTCHours(), m = d.getUTCMinutes();
          out.push({ ...base, id: `${e.id}|${date}`, date, allDay: false, time: `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}` });
        }
      }
    }
  }));
  // day, then all-day first, then by the clock — the order Google used to give
  const mins = (e: GoogleEvent) => {
    if (e.allDay || !e.time) return -1;
    const m = /^(\d+)(?::(\d+))? (AM|PM)$/.exec(e.time);
    return m ? ((Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0)) * 60 + Number(m[2] ?? 0) : 0;
  };
  out.sort((a, b) => a.date.localeCompare(b.date) || mins(a) - mins(b));
  return { events: out, failed };
}

/** Move one event to another day, keeping its time of day and length. */
export async function moveGoogleEvent(userId: string, calendarId: string, eventId: string, fromDate: string, toDate: string) {
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Google isn't connected.");
  const path = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const e = await g(userId, acc, path);
  const delta = dayDiff(fromDate, toDate);
  let patch: Record<string, unknown>;
  if (e.start?.date) {
    const first = e.start.date as string;
    // the chip the person dragged may be day 2 of a multi-day event: shift the whole event by the same distance
    patch = { start: { date: addDays(first, delta) }, end: { date: addDays(e.end?.date ?? addDays(first, 1), delta) } };
  } else {
    const shift = (iso: string) => {
      const w = epochToWall(Date.parse(iso), PT);
      return new Date(wallToEpoch(w + delta * DAY, PT)).toISOString();
    };
    patch = {
      start: { dateTime: shift(e.start.dateTime), timeZone: e.start.timeZone ?? PT },
      end: { dateTime: shift(e.end.dateTime), timeZone: e.end?.timeZone ?? e.start.timeZone ?? PT },
    };
  }
  await g(userId, acc, `${path}?sendUpdates=none`, { method: "PATCH", body: JSON.stringify(patch) });
}

export type EventRepeat = "none" | "daily" | "weekdays" | "weekly" | "biweekly" | "monthly" | "yearly";
export type GoogleEventDetail = {
  title: string; location: string; description: string; allDay: boolean;
  date: string; startTime: string; endTime: string; // Pacific, HH:MM (blank when all-day)
  /** How often it repeats, from the event's start day. Blank/"none" = once. */
  repeat?: EventRepeat;
  /** Last day of a repeating event (blank = keeps going). */
  repeatUntil?: string;
  /** Read-only, on an event that already belongs to a repeating series. */
  inSeries?: boolean;
  /** Minutes before the start for a phone/pop-up alert; null = no alert.
   *  Left out = keep whatever alert the event already has. */
  alert?: number | null;
  /** Other people invited (email addresses). Google emails each one an
   *  invite. Left out = keep the event's guest list as it is. */
  guests?: string[];
};

type Attendee = { email?: string; self?: boolean; resource?: boolean; organizer?: boolean; responseStatus?: string };
/** The people invited, minus you and any rooms. */
const guestsOf = (list: Attendee[] | undefined) =>
  (list ?? []).filter((a) => a.email && !a.self && !a.resource).map((a) => a.email!.toLowerCase());
/** Tidy a typed guest list: trimmed, lower-case, one of each. */
const cleanGuests = (list: string[] | undefined) =>
  [...new Set((list ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean))];

/** Google's longest allowed alert: 4 weeks before. */
export const MAX_ALERT_MINUTES = 40320;

type Reminders = { useDefault?: boolean; overrides?: { method?: string; minutes?: number }[] };
/** The event's first alert in minutes, or null for none. An event on the
 *  calendar's default alert reads that default (one extra call to Google). */
async function alertOf(userId: string, acc: Account, calendarId: string, r: Reminders | undefined): Promise<number | null> {
  const first = (list?: { minutes?: number }[]) => (list ?? []).map((o) => o.minutes).filter((m): m is number => typeof m === "number").sort((a, b) => a - b)[0] ?? null;
  if (r && r.useDefault === false) return first(r.overrides);
  const cal = await g(userId, acc, `/users/me/calendarList/${encodeURIComponent(calendarId)}`).catch(() => null);
  return first(cal?.defaultReminders);
}
/** Google's reminders for the chosen alert, or undefined to leave them alone. */
const remindersOf = (v: GoogleEventDetail) =>
  v.alert === undefined ? undefined : { useDefault: false, overrides: v.alert === null ? [] : [{ method: "popup", minutes: v.alert }] };

const RULES: Record<Exclude<EventRepeat, "none">, string> = {
  daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY",
  biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY", yearly: "FREQ=YEARLY",
};
/** Google's recurrence list for the chosen repeat, or undefined for a one-off. */
function recurrenceOf(v: GoogleEventDetail): string[] | undefined {
  if (!v.repeat || v.repeat === "none" || !RULES[v.repeat]) return undefined;
  let rule = RULES[v.repeat];
  if (v.repeatUntil && /^\d{4}-\d{2}-\d{2}$/.test(v.repeatUntil)) {
    if (v.repeatUntil < v.date) throw new Error("The last day can't be before the first one.");
    // all-day wants a plain date; timed wants the end of that Pacific day in UTC
    rule += ";UNTIL=" + (v.allDay
      ? v.repeatUntil.replace(/-/g, "")
      : new Date(wallToEpoch(Date.parse(`${v.repeatUntil}T23:59:00Z`), PT)).toISOString().replace(/[-:]|\.\d{3}/g, ""));
  }
  return [`RRULE:${rule}`];
}
const eventPath = (calendarId: string, eventId: string) => `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
const wallParts = (iso: string) => new Date(epochToWall(Date.parse(iso), PT)).toISOString();

export async function getGoogleEvent(userId: string, calendarId: string, eventId: string): Promise<GoogleEventDetail> {
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Google isn't connected.");
  const e = await g(userId, acc, eventPath(calendarId, eventId));
  const alert = await alertOf(userId, acc, calendarId, e.reminders);
  const base = { title: e.summary ?? "", location: e.location ?? "", description: e.description ?? "", inSeries: !!e.recurringEventId, alert, guests: guestsOf(e.attendees) };
  if (e.start?.date) return { ...base, allDay: true, date: e.start.date, startTime: "", endTime: "" };
  const s = wallParts(e.start.dateTime);
  const en = wallParts(e.end?.dateTime ?? e.start.dateTime);
  return { ...base, allDay: false, date: s.slice(0, 10), startTime: s.slice(11, 16), endTime: en.slice(11, 16) };
}

/** Start and end in Google's shape: all-day is one day; timed is Pacific. */
function whenBody(v: GoogleEventDetail) {
  if (v.allDay) return { start: { date: v.date }, end: { date: addDays(v.date, 1) } };
  if (Date.parse(`${v.date}T${v.endTime}:00Z`) <= Date.parse(`${v.date}T${v.startTime}:00Z`)) throw new Error("The end time has to be after the start time.");
  const at = (t: string) => new Date(wallToEpoch(Date.parse(`${v.date}T${t}:00Z`), PT)).toISOString();
  return { start: { dateTime: at(v.startTime), timeZone: PT }, end: { dateTime: at(v.endTime), timeZone: PT } };
}

/** Add a new event to one of your Google calendars. Anyone in `guests` gets
 *  an invite email from Google; with no guests, nothing is sent. */
export async function createGoogleEvent(userId: string, calendarId: string, v: GoogleEventDetail): Promise<string | null> {
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Google isn't connected.");
  if (calendarId === acc.app_calendar_id) throw new Error("Pick one of your own calendars.");
  const guests = cleanGuests(v.guests);
  const body = {
    summary: v.title, location: v.location || undefined, description: v.description || undefined, ...whenBody(v),
    recurrence: recurrenceOf(v), reminders: remindersOf(v),
    attendees: guests.length ? guests.map((email) => ({ email })) : undefined,
  };
  const made = await g(userId, acc, `/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=${guests.length ? "all" : "none"}`, { method: "POST", body: JSON.stringify(body) });
  return (made as { id?: string } | null)?.id ?? null;
}

/** Change an event's title, place, notes, day and times. All-day events keep their length. */
export async function updateGoogleEvent(userId: string, calendarId: string, eventId: string, v: GoogleEventDetail) {
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Google isn't connected.");
  const path = eventPath(calendarId, eventId);
  const patch: Record<string, unknown> = { summary: v.title, location: v.location, description: v.description };
  const cur = v.allDay || v.guests !== undefined ? await g(userId, acc, path) : null;
  if (v.allDay) {
    const span = cur.start?.date ? Math.max(1, dayDiff(cur.start.date, cur.end?.date ?? addDays(cur.start.date, 1))) : 1;
    // A PATCH merges: clear the clock time, or Google refuses an event that
    // has both (ticking "All day" on a timed event never saved).
    patch.start = { date: v.date, dateTime: null };
    patch.end = { date: addDays(v.date, span), dateTime: null };
  } else {
    const at = (t: string) => new Date(wallToEpoch(Date.parse(`${v.date}T${t}:00Z`), PT)).toISOString();
    if (Date.parse(`${v.date}T${v.endTime}:00Z`) <= Date.parse(`${v.date}T${v.startTime}:00Z`)) throw new Error("The end time has to be after the start time.");
    patch.start = { dateTime: at(v.startTime), timeZone: PT, date: null };
    patch.end = { dateTime: at(v.endTime), timeZone: PT, date: null };
  }
  // Make a one-off repeat. An event already in a series keeps its series: Google
  // changes only this one occurrence when an instance is saved.
  const rec = recurrenceOf(v);
  if (rec && !v.inSeries) patch.recurrence = rec;
  const reminders = remindersOf(v);
  if (reminders) patch.reminders = reminders;
  // Guests: keep the ones still listed as Google has them (so their yes/no
  // answers stay), add the new ones, drop the removed ones. New guests get the
  // invite and removed ones a cancellation; when the title, place or time
  // moves, everyone invited is told. Notes and alert changes stay quiet.
  let notify = false;
  if (cur && v.guests !== undefined) {
    const had: Attendee[] = cur.attendees ?? [];
    const want = cleanGuests(v.guests);
    const before = guestsOf(had);
    const changed = want.length !== before.length || want.some((e) => !before.includes(e));
    if (changed) {
      const keep = had.filter((a) => !a.email || a.self || a.resource || want.includes(a.email.toLowerCase()));
      const added = want.filter((e) => !before.includes(e)).map((email) => ({ email }));
      patch.attendees = [...keep, ...added];
    }
    const sameWhen = (a?: { date?: string; dateTime?: string }, b?: { date?: string; dateTime?: string }) =>
      (a?.date ?? null) === (b?.date ?? null) && (a?.dateTime ? Date.parse(a.dateTime) : null) === (b?.dateTime ? Date.parse(b.dateTime) : null);
    const moved = (cur.summary ?? "") !== v.title || (cur.location ?? "") !== v.location
      || !sameWhen(cur.start, patch.start as object) || !sameWhen(cur.end, patch.end as object);
    notify = changed || (want.length > 0 && moved);
  }
  await g(userId, acc, `${path}?sendUpdates=${notify ? "all" : "none"}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export async function deleteGoogleEvent(userId: string, calendarId: string, eventId: string) {
  const acc = await getAccount(userId);
  if (!acc) throw new Error("Google isn't connected.");
  await g(userId, acc, `${eventPath(calendarId, eventId)}?sendUpdates=none`, { method: "DELETE" });
}

/** True when every event in the calendar was put there by this app's sync
 *  (or it's empty) — the proof a "Money App" calendar is ours to delete. */
async function onlyAppEvents(userId: string, acc: Account, calId: string): Promise<boolean> {
  let pageToken: string | undefined;
  do {
    const q = new URLSearchParams({ maxResults: "2500", showDeleted: "false" });
    if (pageToken) q.set("pageToken", pageToken);
    const r = await g(userId, acc, `/calendars/${encodeURIComponent(calId)}/events?${q}`);
    if ((r.items ?? []).some((e: { extendedProperties?: { private?: { moneyapp?: string } } }) => !e.extendedProperties?.private?.moneyapp)) return false;
    pageToken = r.nextPageToken;
  } while (pageToken);
  return true;
}

/** The one "Money App" calendar the to-dos go in. Reuses the saved one when it
 *  still exists, else adopts a leftover copy, else makes a new one — and
 *  deletes any other copies (only ones holding nothing but the app's own
 *  to-dos), so each to-do shows up on the phone once. */
async function ensureAppCalendar(userId: string, acc: Account): Promise<string> {
  const items: CalItem[] = (await g(userId, acc, "/users/me/calendarList?minAccessRole=owner&showHidden=true")).items ?? [];
  const copies = items.filter((c) => c.id === acc.app_calendar_id || (!c.primary && c.summary === APP_CAL_NAME));
  let keep = copies.find((c) => c.id === acc.app_calendar_id)?.id ?? copies[0]?.id ?? null;
  if (!keep) {
    const c = await g(userId, acc, "/calendars", { method: "POST", body: JSON.stringify({ summary: APP_CAL_NAME, timeZone: PT }) });
    keep = c.id as string;
  }
  if (keep !== acc.app_calendar_id) {
    await createServiceClient().from("google_accounts").update({ app_calendar_id: keep }).eq("user_id", userId);
    acc.app_calendar_id = keep;
  }
  for (const c of copies) {
    if (c.id === keep) continue;
    try {
      if (await onlyAppEvents(userId, acc, c.id)) await g(userId, acc, `/calendars/${encodeURIComponent(c.id)}`, { method: "DELETE" });
    } catch { /* leave it; the next check tries again */ }
  }
  return keep;
}

/** Keep the "Money App" Google calendar equal to the open due dates, and pull in
 *  any date the person changed in Google more recently than in the app.
 *  Returns how many rows in the app changed (so the page can refresh). */
export async function syncTasksWithGoogle(userId: string): Promise<{ changed: number }> {
  const acc = await getAccount(userId);
  if (!acc) return { changed: 0 };
  const db = createServiceClient();
  const calId = await ensureAppCalendar(userId, acc);
  // early_reminder_minutes needs projects_reminder_fields.sql; without it, no alerts.
  const TASK_COLS = "id,title,notes,done,due_date,due_time,updated_at,important";
  // Open to-dos only, every page of them. One read of all to-dos (finished
  // ones too) stopped at 1,000 rows, and the open ones past that lost their
  // Google copy, a different set each run.
  const readTasks = async () => {
    const page = (cols: string) => fetchAllRows<Record<string, unknown>>((from, to) =>
      db.from("project_tasks").select(cols).eq("user_id", userId).eq("done", false).order("id").range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>);
    const full = await page(`${TASK_COLS},early_reminder_minutes`);
    return full.error ? page(TASK_COLS) : full;
  };
  const [{ data: ps, error: pErr }, { data: ts, error: tErr }] = await Promise.all([
    db.from("projects").select("id,name,notes,status,due_date,due_time,updated_at").eq("user_id", userId),
    readTasks(),
  ]);
  // A failed read would look like "nothing is due" and delete every copy on
  // the "Money App" calendar (then make them all again next time, alerts and all).
  if (pErr || tErr) return { changed: 0 };
  /** alert = minutes before a timed to-do to pop up (its Early Reminder); null = none. */
  type Want = { key: string; title: string; notes: string | null; date: string | null; time: string | null; updated: string; table: "projects" | "project_tasks"; id: string; alert: number | null };
  const wants = new Map<string, Want>();
  for (const p of (ps ?? []) as (Pick<ProjectRow, "id" | "name" | "notes" | "status" | "due_date" | "due_time"> & { updated_at: string })[]) {
    if (p.status !== "done") wants.set(`project-${p.id}`, { key: `project-${p.id}`, title: `Project due: ${p.name}`, notes: p.notes, date: p.due_date, time: p.due_date ? p.due_time : null, updated: p.updated_at, table: "projects", id: p.id, alert: null });
  }
  for (const t of (ts ?? []) as unknown as (Pick<TaskRow, "id" | "title" | "notes" | "done" | "due_date" | "due_time" | "early_reminder_minutes" | "important"> & { updated_at: string })[]) {
    const time = t.due_date ? t.due_time : null;
    // Only starred to-dos pop up anywhere (lib/task-push.ts), so the Google copy
    // of an unstarred one carries no alert either.
    if (!t.done) wants.set(`task-${t.id}`, { key: `task-${t.id}`, title: t.title, notes: t.notes, date: t.due_date, time, updated: t.updated_at, table: "project_tasks", id: t.id, alert: time && t.important ? t.early_reminder_minutes ?? null : null });
  }

  // An event's Pacific day and "HH:MM" (null time = all day).
  const whenOf = (start: { date?: string; dateTime?: string } | undefined): { date: string | null; time: string | null } => {
    if (start?.date) return { date: start.date, time: null };
    if (!start?.dateTime) return { date: null, time: null };
    const w = new Date(epochToWall(Date.parse(start.dateTime), PT)).toISOString();
    return { date: w.slice(0, 10), time: w.slice(11, 16) };
  };
  const existing = new Map<string, { id: string; date: string | null; time: string | null; summary: string; updated: string; alert: number | null }>();
  let pageToken: string | undefined;
  do {
    const q = new URLSearchParams({ maxResults: "2500", showDeleted: "false", singleEvents: "false" });
    if (pageToken) q.set("pageToken", pageToken);
    const r = await g(userId, acc, `/calendars/${encodeURIComponent(calId)}/events?${q}`);
    for (const e of r.items ?? []) {
      const key = e.extendedProperties?.private?.moneyapp as string | undefined;
      const own = e.reminders && !e.reminders.useDefault ? e.reminders.overrides?.[0]?.minutes : undefined;
      if (key) existing.set(key, { id: e.id, ...whenOf(e.start), summary: e.summary ?? "", updated: e.updated, alert: typeof own === "number" ? own : null });
    }
    pageToken = r.nextPageToken;
  } while (pageToken);

  let changed = 0;
  const jobs: (() => Promise<unknown>)[] = [];
  const base = `/calendars/${encodeURIComponent(calId)}/events`;
  for (const w of wants.values()) {
    const ev = existing.get(w.key);
    // Google edit newer than the app edit wins: pull the day and time back into the app
    if (ev?.date && w.date && (ev.date !== w.date || ev.time !== w.time) && Date.parse(ev.updated) > Date.parse(w.updated)) {
      const now = new Date().toISOString();
      jobs.push(async () => { await db.from(w.table).update({ due_date: ev.date, due_time: ev.time, updated_at: now }).eq("id", w.id).eq("user_id", userId); });
      changed++;
      continue;
    }
    if (!w.date) { if (ev) jobs.push(() => g(userId, acc, `${base}/${ev.id}`, { method: "DELETE" })); continue; }
    // A PATCH merges, so the unused one of date/dateTime is cleared explicitly
    // when an event switches between all-day and timed.
    const at = (t: string) => new Date(wallToEpoch(Date.parse(`${w.date}T${t}:00Z`), PT)).toISOString();
    const body = {
      summary: w.title, description: w.notes ?? "", transparency: "transparent",
      ...(w.time
        ? {
            start: { dateTime: at(w.time), timeZone: PT, date: null },
            end: { dateTime: at(addMinutes(w.time, TIMED_TASK_MINUTES)), timeZone: PT, date: null },
          }
        : { start: { date: w.date, dateTime: null }, end: { date: addDays(w.date, 1), dateTime: null } }),
      extendedProperties: { private: { moneyapp: w.key } },
      // No Early Reminder = no alert (a fresh "Money App" calendar has no default alerts anyway).
      reminders: { useDefault: false, overrides: w.alert !== null ? [{ method: "popup", minutes: w.alert }] : [] },
    };
    if (!ev) jobs.push(() => g(userId, acc, base, { method: "POST", body: JSON.stringify(body) }));
    else if (ev.date !== w.date || ev.time !== w.time || ev.summary !== w.title || ev.alert !== w.alert) jobs.push(() => g(userId, acc, `${base}/${ev.id}`, { method: "PATCH", body: JSON.stringify(body) }));
  }
  for (const [key, ev] of existing) if (!wants.has(key)) jobs.push(() => g(userId, acc, `${base}/${ev.id}`, { method: "DELETE" }).catch(() => null));

  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map((j) => j()));
  return { changed };
}
