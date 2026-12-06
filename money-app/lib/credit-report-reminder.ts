/**
 * Monthly credit-report reminder: Chris and Jamie each need a fresh credit
 * report imported every calendar month.
 *
 *  • Sidebar badge — the Credit Report row (Personal and Global) shows how many
 *    of the two still have nothing for this month (/api/money-alerts).
 *  • Bell alert — once a month (daily money-alerts cron, dedup per month). It
 *    trims itself to whoever is still missing, and comes down once both are in.
 *  • A note at the top of the Credit Report page naming who is still missing.
 *
 * "Done for this month" = a fico_history row for that person whose report date
 * OR upload time (Pacific) falls in this month. Both, because the date printed
 * in the bureau PDF can lag the day it was pulled (a report imported Jul 4 once
 * parsed as May 11), and an import stamps the row with the PDF's date.
 *
 * A person with no credit report ever logged is never counted as missing.
 *
 * The page note has "Remind me later" (snooze to a picked day) and "Mark done"
 * (quiet for the rest of the month). Either one hides the badge, the bell alert
 * and the note together; the snooze brings them all back that morning, with a
 * fresh bell alert. Saved as an `alert_badge_reviews` row (badge
 * "credit_report"), so no table of its own.
 *
 * Settings → Notifications → "Credit report reminder" (`credit_report_due`)
 * turns off the badge, the bell alert and the page note together.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewNotification } from "@/lib/notifications";
import { fmtLocalDate } from "@/lib/date-utils";

export type CreditReportPerson = "chris" | "jamie";

const PEOPLE: CreditReportPerson[] = ["chris", "jamie"];

export const CREDIT_REPORT_NAME: Record<CreditReportPerson, string> = {
  chris: "Chris",
  jamie: "Jamie",
};

const DEDUP_PREFIX = "personal:credit-report:";

/** The Pacific "YYYY-MM" a timestamp falls in. */
function pacificYm(ts: string): string {
  return new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }).slice(0, 7);
}

/** Whether the reminder is switched off in Settings → Notifications. */
export async function creditReminderOff(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from("notification_preferences")
    .select("enabled")
    .eq("user_id", userId)
    .eq("kind", "credit_report_due")
    .maybeSingle();
  return data?.enabled === false;
}

const HOLD_BADGE = "credit_report";

/** A pause put on the reminder from the Credit Report page. */
export type CreditReminderHold =
  | { kind: "snooze"; until: string } // back on that day
  | { kind: "done"; month: string }; // quiet for that "YYYY-MM"

type HoldRow = { snoozeUntil?: unknown; doneMonth?: unknown };

const isIsoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Everything the badge, the bell and the page note need:
 *  • missing  — who still has no report this month ([] when the reminder is
 *               off in Settings, or both are in)
 *  • hold     — a snooze or "done" that is still in force, or null
 *  • resumed  — the day a snooze ran out, when that was this month: its bell
 *               alert gets a key of its own, because the month's first one was
 *               already used (and taken down) before the snooze
 * Show the reminder only when `missing` has someone and `hold` is null.
 */
export async function creditReminderState(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
): Promise<{ missing: CreditReportPerson[]; hold: CreditReminderHold | null; resumed: string | null }> {
  const [off, holdRes] = await Promise.all([
    creditReminderOff(supabase, userId),
    supabase
      .from("alert_badge_reviews")
      .select("items")
      .eq("user_id", userId)
      .eq("badge", HOLD_BADGE)
      .maybeSingle(),
  ]);
  if (off) return { missing: [], hold: null, resumed: null };
  const missing = await missingCreditReports(supabase, userId, todayIso);

  const row = (holdRes.data?.items ?? null) as HoldRow | null;
  const ym = todayIso.slice(0, 7);
  let hold: CreditReminderHold | null = null;
  let resumed: string | null = null;
  if (isIsoDate(row?.snoozeUntil)) {
    if (row.snoozeUntil > todayIso) hold = { kind: "snooze", until: row.snoozeUntil };
    else if (row.snoozeUntil.slice(0, 7) === ym) resumed = row.snoozeUntil;
  }
  if (!hold && row?.doneMonth === ym) hold = { kind: "done", month: ym };
  return { missing, hold, resumed };
}

/**
 * Saves (or lifts) the pause. `snoozeUntil` set to today means "back on now":
 * that is how Undo works, so the bell alert can come back too.
 */
export async function saveCreditReminderHold(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  hold: { snoozeUntil: string } | { doneMonth: string },
): Promise<void> {
  const { error } = await supabase.from("alert_badge_reviews").upsert(
    {
      user_id: userId,
      badge: HOLD_BADGE,
      reviewed_on: todayIso,
      items: hold,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,badge" },
  );
  if (error) throw new Error(`save credit report reminder: ${error.message}`);
}

/** Who still needs this month's credit report, Chris first. */
export async function missingCreditReports(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
): Promise<CreditReportPerson[]> {
  const ym = todayIso.slice(0, 7);
  const { data, error } = await supabase
    .from("fico_history")
    .select("person, date, created_at")
    .eq("user_id", userId)
    .in("person", PEOPLE);
  if (error) throw new Error(`read credit reports: ${error.message}`);

  const tracked = new Set<string>();
  const done = new Set<string>();
  for (const r of (data ?? []) as Array<{ person: string; date: string | null; created_at: string | null }>) {
    tracked.add(r.person);
    if (String(r.date ?? "").slice(0, 7) === ym || (r.created_at && pacificYm(r.created_at) === ym)) {
      done.add(r.person);
    }
  }
  return PEOPLE.filter((p) => tracked.has(p) && !done.has(p));
}

/** "Chris and Jamie" / "Jamie". */
export function creditReportNames(missing: CreditReportPerson[]): string {
  return missing.map((p) => CREDIT_REPORT_NAME[p]).join(" and ");
}

/** This month's bell alert, or null when nobody is missing. `resumed` is the
 *  day a snooze ran out this month (creditReminderState) — a new key, so the
 *  bell rings again after a snooze. */
export function creditReportAlert(
  missing: CreditReportPerson[],
  todayIso: string,
  resumed: string | null = null,
): NewNotification | null {
  if (!missing.length) return null;
  const ym = todayIso.slice(0, 7);
  const month = fmtLocalDate(`${ym}-01`, { month: "long", year: "numeric" });
  const who = creditReportNames(missing);
  return {
    scope: "personal",
    kind: "credit_report_due",
    severity: "info",
    title: missing.length > 1 ? "Upload this month's credit reports" : `Upload ${who}'s credit report`,
    body:
      `Still needed for ${month}: ${who}. ` +
      "Download the report from Experian, then use Import CR on the Credit Report page (one person at a time).",
    link_url: "/personal/fico",
    dedup_key: resumed ? `${DEDUP_PREFIX}${ym}@${resumed}` : `${DEDUP_PREFIX}${ym}`,
    meta: { month: ym, missing },
  };
}

/**
 * Keeps the bell alert in step with the uploads: trims it to whoever is still
 * missing, and takes it down once both are in, while the reminder is snoozed
 * or marked done (pass missing = []), or once its month is over — the new
 * month gets its own. Returns true when it changed anything, so the
 * sidebar can tell the bell to re-read.
 */
export async function syncCreditReportAlert(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  missing: CreditReportPerson[],
  resumed: string | null = null,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("notifications")
    .select("id, dedup_key, title, body")
    .eq("user_id", userId)
    .like("dedup_key", `${DEDUP_PREFIX}%`)
    .is("dismissed_at", null);
  if (error) throw new Error(`read credit report alerts: ${error.message}`);
  if (!data?.length) return false;

  const current = creditReportAlert(missing, todayIso, resumed);
  let changed = false;
  for (const a of data as Array<{ id: string; dedup_key: string; title: string; body: string | null }>) {
    const patch =
      !current || a.dedup_key !== current.dedup_key
        ? { dismissed_at: new Date().toISOString() }
        : a.title !== current.title || a.body !== current.body
          ? { title: current.title, body: current.body, meta: current.meta }
          : null;
    if (!patch) continue;
    const { error: upErr } = await supabase.from("notifications").update(patch).eq("id", a.id);
    if (upErr) throw new Error(`update credit report alert: ${upErr.message}`);
    changed = true;
  }
  return changed;
}
