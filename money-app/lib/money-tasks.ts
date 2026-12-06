/**
 * Money to-dos: past-due bills and over-budget categories become ordinary
 * to-dos (project_tasks), so they reach the iPhone the way any to-do does — a
 * banner + sound at 9:00 AM (task-push cron) and, once past, the app icon's red
 * number. Bills and budgets no longer put a number on the icon themselves.
 *
 *  • A past-due bill (Bill Pay's "Overdue" — this month or last, not paid,
 *    skipped or sent) → "Pay <payee> — $<amount> past due". One per bill per
 *    month. Chris's personal bills (not Jamie's) plus the business ones. It
 *    checks itself off once Bill Pay shows the bill paid, skipped or sent.
 *  • Personal categories over budget → one "Check the budget" to-do naming the
 *    ones that went over since the last one. Each category at most once a month.
 *
 * push_log (service-role only) remembers what was already made, so a to-do
 * Chris ticks off or deletes is never made again for the same bill and month.
 * The to-do's url points at that bill's Bill Pay month, and is also how a
 * to-do is matched back to its bill to check it off.
 *
 * Settings → Notifications → "Money to-dos" (`money_todo`) turns it off.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { BillScope, ReminderBill } from "@/lib/bill-reminder";
import type { BudgetUse, OpenBillsMonth } from "@/lib/money-alerts";
import { ownersForPerson } from "@/lib/person";
import { nowPacific } from "@/lib/date-utils";

const BILL_PAGE: Record<BillScope, string> = { personal: "/bills", business: "/business/bill-pay" };
const BILL_URL_RE = /^(\/bills|\/business\/bill-pay)\?ym=(\d{4}-\d{2})&todo=([^&]+)$/;

const ymKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const leaf = (cat: string) => cat.split(":").pop()?.trim() || cat;

function billUrl(scope: BillScope, ym: string, billId: string) {
  return `${BILL_PAGE[scope]}?ym=${ym}&todo=${encodeURIComponent(billId)}`;
}

function parseBillUrl(url: string | null): { scope: BillScope; ym: string; billId: string } | null {
  const m = url?.match(BILL_URL_RE);
  if (!m) return null;
  return { scope: m[1] === "/bills" ? "personal" : "business", ym: m[2], billId: decodeURIComponent(m[3]) };
}

/** Still needs paying: past due and not sent (sent-not-cleared is handled). */
const needsPaying = (b: ReminderBill) => b.overdue && b.status !== "submitted";

/**
 * Ticks off money to-dos whose bill Bill Pay now shows paid, skipped or sent.
 * Only judges bills in the months it was handed (and, with `scope`, only that
 * side), so a to-do from an older month, or the other side, is left alone.
 */
export async function closeSettledBillTasks(
  supabase: SupabaseClient,
  userId: string,
  months: OpenBillsMonth[],
  opts: { scope?: BillScope; dryRun?: boolean } = {},
): Promise<string[]> {
  const inWindow = new Set(months.map((m) => ymKey(m.year, m.month)));
  const stillOpen = new Set(months.flatMap((m) =>
    m.open.filter(needsPaying).map((b) => `${b.scope}:${ymKey(m.year, m.month)}:${b.billId}`)));

  const { data, error } = await supabase
    .from("project_tasks")
    .select("id,title,url")
    .eq("user_id", userId)
    .eq("done", false)
    .not("url", "is", null);
  if (error) throw new Error(`read money to-dos: ${error.message}`);

  const settled = (data ?? []).filter((t) => {
    const p = parseBillUrl(t.url as string | null);
    return !!p && (!opts.scope || p.scope === opts.scope) && inWindow.has(p.ym) && !stillOpen.has(`${p.scope}:${p.ym}:${p.billId}`);
  });
  if (!settled.length || opts.dryRun) return settled.map((t) => t.title as string);

  const now = new Date().toISOString();
  const { error: upErr } = await supabase
    .from("project_tasks")
    .update({ done: true, done_at: now, updated_at: now })
    .eq("user_id", userId)
    .in("id", settled.map((t) => t.id as string));
  if (upErr) throw new Error(`check off money to-dos: ${upErr.message}`);
  return settled.map((t) => t.title as string);
}

type NewTask = { key: string; title: string; notes: string; scope: BillScope; important: boolean; url: string };

function billTask(b: ReminderBill, ym: string): NewTask {
  const due = new Date(`${b.dueDate}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  return {
    key: `money-todo:bill:${b.billId}:${ym}`,
    title: b.amount > 0 ? `Pay ${b.payee} — ${money(b.amount)} past due` : `Pay ${b.payee} — past due`,
    notes: [
      `It was due ${due} and Bill Pay doesn't show it paid yet.`,
      b.payFrom ? `Paid from ${b.payFrom}.` : null,
      b.affectsCredit ? "A late payment on this one can hurt your credit." : null,
      "MoneyApp made this to-do and checks it off by itself once Bill Pay shows it paid, sent or skipped.",
    ].filter(Boolean).join(" "),
    scope: b.scope,
    important: b.affectsCredit,
    url: billUrl(b.scope, ym, b.billId),
  };
}

function budgetTask(over: BudgetUse[]): Omit<NewTask, "key"> {
  const title = over.length === 1
    ? `Check the budget — ${leaf(over[0].category)} is ${money(over[0].spent - over[0].limit)} over`
    : `Check the budget — ${over.length} categories over`;
  const lines = over.map((u) => `• ${leaf(u.category)}: ${money(u.spent)} of ${money(u.limit)} (${money(u.spent - u.limit)} over)`);
  return {
    title,
    notes: `Over budget this month:\n${lines.join("\n")}\n\nMoneyApp made this to-do — tick it off once you've looked.`,
    scope: "personal",
    important: false,
    url: "/personal/budget",
  };
}

/**
 * Due today. All-day (alert at 9:00 AM) when made before then; otherwise a few
 * minutes from now, so the alert still goes off instead of falling before the
 * task existed.
 */
function dueNow(today: string): { due_date: string; due_time: string | null } {
  const p = nowPacific();
  const mins = p.getHours() * 60 + p.getMinutes();
  if (mins < 8 * 60 + 55) return { due_date: today, due_time: null };
  const at = Math.min(mins + 5, 23 * 60 + 59);
  return { due_date: today, due_time: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}` };
}

/**
 * Makes the money to-dos that are due and ticks off the ones that are settled.
 * Takes what the daily money-alerts cron already read, so nothing is read twice.
 */
export async function syncMoneyTasks(
  supabase: SupabaseClient,
  userId: string,
  today: string,
  input: { months: OpenBillsMonth[]; uses: BudgetUse[]; ownerOf: (payFrom: string | null) => string },
  opts: { dryRun?: boolean } = {},
): Promise<{ created: string[]; checkedOff: string[] }> {
  const checkedOff = await closeSettledBillTasks(supabase, userId, input.months, { dryRun: opts.dryRun });

  const chris = new Set(ownersForPerson("chris"));
  const candidates: NewTask[] = input.months.flatMap((m) =>
    m.open
      .filter((b) => needsPaying(b) && (b.scope === "business" || chris.has(input.ownerOf(b.payFrom))))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .map((b) => billTask(b, ymKey(m.year, m.month))));

  const [ty, tm] = today.split("-").map(Number);
  const ym = ymKey(ty, tm);
  const overKeys = new Map(input.uses.filter((u) => u.spent > u.limit).map((u) => [`money-todo:budget:${ym}:${u.category}`, u]));

  const keys = [...candidates.map((c) => c.key), ...overKeys.keys()];
  if (!keys.length) return { created: [], checkedOff };

  // Claim each key; one that's already in push_log was made before.
  let fresh: Set<string>;
  if (opts.dryRun) {
    const { data } = await supabase.from("push_log").select("dedup_key").in("dedup_key", keys);
    const made = new Set((data ?? []).map((r) => r.dedup_key as string));
    fresh = new Set(keys.filter((k) => !made.has(k)));
  } else {
    const { data, error } = await supabase.from("push_log")
      .upsert(keys.map((k) => ({ dedup_key: k, user_id: userId })), { onConflict: "dedup_key", ignoreDuplicates: true })
      .select("dedup_key");
    if (error) throw new Error(`claim money to-dos: ${error.message}`);
    fresh = new Set((data ?? []).map((r) => r.dedup_key as string));
  }

  const tasks: { keys: string[]; task: Omit<NewTask, "key"> }[] = candidates
    .filter((c) => fresh.has(c.key))
    .map(({ key, ...task }) => ({ keys: [key], task }));
  const newlyOver = [...overKeys].filter(([k]) => fresh.has(k));
  if (newlyOver.length) {
    tasks.push({ keys: newlyOver.map(([k]) => k), task: budgetTask(newlyOver.map(([, u]) => u).sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit))) });
  }
  if (!tasks.length || opts.dryRun) return { created: tasks.map((t) => t.task.title), checkedOff };

  const { error } = await supabase.from("project_tasks").insert(
    tasks.map(({ task }) => ({ user_id: userId, ...task, ...dueNow(today) })),
  );
  if (error) {
    // Let tomorrow's run try again rather than never making them.
    await supabase.from("push_log").delete().in("dedup_key", tasks.flatMap((t) => t.keys));
    throw new Error(`make money to-dos: ${error.message}`);
  }
  return { created: tasks.map((t) => t.task.title), checkedOff };
}
