/**
 * The monthly "go look at your bills" reminder.
 *
 * Reads one month of Bill Pay the way the Bill Pay page would — both scopes
 * merged, the ledger auto-match run first — and boils it down to the handful of
 * numbers a reminder email needs. See `app/api/cron/bill-reminders/route.ts`
 * for when it fires.
 *
 * Two things it deliberately does NOT do:
 *
 *  • It never creates the month's `bill_payments` rows. The Bill Pay page does
 *    that on first open, which means on the 5th the rows may not exist yet. A
 *    bill with no row is simply read as unpaid, with its due date derived from
 *    `due_day_of_month` — the same answer the page would give, without a cron
 *    writing rows into a month nobody has opened.
 *  • It never decides who gets the mail. That lives in the route, from env.
 */

import { OVERDUE_AFTER_DAYS, daysPastDue, effectiveDueDate } from "./bill-status";
import type { SupabaseClient } from "@supabase/supabase-js";
import { autoMatchBillPayments } from "@/lib/bill-auto-match";
import { paidOffBillIds } from "@/lib/bill-paid-off";

export type BillScope = "personal" | "business";

/** The four states a bill_payments row can be in. Absent row reads as unpaid. */
export type BillStatus = "unpaid" | "submitted" | "paid" | "skipped";

export type ReminderBill = {
  billId: string;
  payee: string;
  amount: number;
  dueDate: string;
  scope: BillScope;
  autopay: boolean;
  affectsCredit: boolean;
  /** The account/card it's paid from — decides which person's Bill Pay it shows on. */
  payFrom: string | null;
  status: BillStatus;
  /** Not done, and its due date has already passed. */
  overdue: boolean;
  /** A bill_payments row exists for this month (Bill Pay was opened on it). */
  hasRow: boolean;
  /** Its card/loan is already at $0 — nothing owed, so it counts as done. */
  paidOff: boolean;
  /** Snoozed on Bill Pay or Today: not flagged until this day. */
  snoozedUntil: string | null;
};

export type BillReminderSummary = {
  year: number;
  month: number;
  /** "September 2026" */
  monthLabel: string;
  todayIso: string;
  /** Every active bill for the month, done or not. */
  all: ReminderBill[];
  /** Nothing sent yet. */
  unpaid: ReminderBill[];
  /** Sent, not confirmed against the ledger. */
  submitted: ReminderBill[];
  /** Paid or deliberately skipped — off the list. */
  done: ReminderBill[];
  unpaidTotal: number;
  submittedTotal: number;
  doneTotal: number;
  monthTotal: number;
  /** Unpaid or submitted and past due. */
  overdueCount: number;
  /** Still open AND flagged "affects credit report" — the expensive ones. */
  creditAtRisk: ReminderBill[];
  /** True when every bill is paid or skipped. Gates the last-call reminder. */
  allComplete: boolean;
  /** How many rows the ledger ticked off during this run. */
  autoMatched: number;
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Day-of-month a bill actually falls on — "due on the 31st" in February is the 28th. */
function clampDay(year: number, month: number, day: number): number {
  const last = new Date(year, month, 0).getDate();
  return Math.min(Math.max(day, 1), last);
}

function isoDate(y: number, m: number, d: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Postgres "column does not exist" — a scope column that predates the migration. */
function isMissingColumn(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "42703";
}

function normalizeStatus(row: { payment_status: string | null; paid: boolean | null } | undefined): BillStatus {
  if (!row) return "unpaid";
  const s = (row.payment_status ?? "").toLowerCase();
  if (s === "paid" || s === "submitted" || s === "skipped" || s === "unpaid") return s as BillStatus;
  // Pre-v2 rows only had the boolean.
  return row.paid ? "paid" : "unpaid";
}

type BillDef = {
  id: string;
  payee_name: string;
  amount: number | null;
  due_day_of_month: number;
  autopay: boolean | null;
  affects_credit: boolean | null;
  scope?: string | null;
  pay_from_account?: string | null;
  source_recurring_key?: string | null;
};

/**
 * Build one month's reminder figures for a user.
 *
 * `todayIso` drives "overdue", so pass Pacific today — a UTC one flips bills to
 * overdue a day early every evening after 5pm, which is the bug that made the
 * Bill Pay page itself switch to `todayLocalISO()`.
 */
export async function buildBillReminder(
  supabase: SupabaseClient,
  userId: string,
  year: number,
  month: number,
  todayIso: string,
  opts: { autoMatch?: boolean } = {},
): Promise<BillReminderSummary> {
  // Tick off whatever the ledger can prove first, exactly as opening Bill Pay
  // would. Without this the 29th "you still have bills open" mail would list
  // bills that the next page load is about to mark paid by itself. The sidebar
  // badge skips it (`autoMatch: false`) — it reads on every navigation, and the
  // daily cron plus every Bill Pay page open already do the ticking.
  let autoMatched = 0;
  for (const scope of opts.autoMatch === false ? [] : (["personal", "business"] as const)) {
    try {
      const matches = await autoMatchBillPayments(supabase, userId, scope, year, month, todayIso);
      autoMatched += matches.size;
    } catch {
      // A matching failure must not cost us the reminder — worst case the mail
      // is more pessimistic than the page.
    }
  }

  // ── the active bills ─────────────────────────────────────────────────────
  let bills: BillDef[] = [];
  {
    const withScope = await supabase
      .from("recurring_bills")
      .select("id, payee_name, amount, due_day_of_month, autopay, affects_credit, scope, pay_from_account, source_recurring_key")
      .eq("user_id", userId)
      .eq("active", true);
    if (withScope.error && isMissingColumn(withScope.error)) {
      const { data } = await supabase
        .from("recurring_bills")
        .select("id, payee_name, amount, due_day_of_month, autopay, affects_credit")
        .eq("user_id", userId)
        .eq("active", true);
      bills = (data ?? []) as BillDef[];
    } else if (withScope.error) {
      throw new Error(`read bills: ${withScope.error.message}`);
    } else {
      bills = (withScope.data ?? []) as BillDef[];
    }
  }

  // ── this month's rows, where they exist ──────────────────────────────────
  const { data: payments, error: payErr } = await supabase
    .from("bill_payments")
    .select("bill_id, due_date, amount, paid, paid_amount, payment_status, snoozed_until")
    .eq("user_id", userId)
    .eq("year", year)
    .eq("month", month);
  if (payErr) throw new Error(`read bill payments: ${payErr.message}`);

  const payByBill = new Map(
    (payments ?? []).map((p) => [p.bill_id as string, p as {
      bill_id: string; due_date: string | null; amount: number | null;
      paid: boolean | null; paid_amount: number | null; payment_status: string | null;
      snoozed_until: string | null;
    }]),
  );

  // Cards and loans already at $0 owe nothing this month.
  const paidOff = await paidOffBillIds(supabase, userId, bills);

  const all: ReminderBill[] = bills.map((b) => {
    const pay = payByBill.get(b.id);
    const status = normalizeStatus(pay);
    const isPaidOff = status !== "paid" && status !== "skipped" && paidOff.has(b.id);
    const dueDate =
      pay?.due_date ?? isoDate(year, month, clampDay(year, month, b.due_day_of_month));
    const amount =
      status === "paid" && pay?.paid_amount != null
        ? Number(pay.paid_amount)
        : Number(pay?.amount ?? b.amount ?? 0);
    const done = status === "paid" || status === "skipped" || isPaidOff;
    return {
      billId: b.id,
      payee: b.payee_name,
      amount,
      dueDate,
      scope: (b.scope === "business" ? "business" : "personal") as BillScope,
      autopay: !!b.autopay,
      affectsCredit: !!b.affects_credit,
      payFrom: b.pay_from_account ?? null,
      status,
      // Same grace as the Bill Pay page: not "overdue" until it's a few days late.
      // A snoozed bill's clock runs from its snooze date.
      overdue: !done && daysPastDue(effectiveDueDate(dueDate, pay?.snoozed_until)!, todayIso) >= OVERDUE_AFTER_DAYS,
      hasRow: !!pay,
      paidOff: isPaidOff,
      snoozedUntil: pay?.snoozed_until ?? null,
    };
  });

  // Soonest first, and within a day the ones that cost a credit score first.
  const byUrgency = (a: ReminderBill, b: ReminderBill) =>
    a.dueDate.localeCompare(b.dueDate) ||
    Number(b.affectsCredit) - Number(a.affectsCredit) ||
    a.payee.localeCompare(b.payee);

  const unpaid = all.filter((b) => b.status === "unpaid" && !b.paidOff).sort(byUrgency);
  const submitted = all.filter((b) => b.status === "submitted" && !b.paidOff).sort(byUrgency);
  const done = all.filter((b) => b.status === "paid" || b.status === "skipped" || b.paidOff).sort(byUrgency);
  const sum = (rows: ReminderBill[]) => rows.reduce((t, r) => t + (Number(r.amount) || 0), 0);

  return {
    year,
    month,
    monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
    todayIso,
    all,
    unpaid,
    submitted,
    done,
    unpaidTotal: sum(unpaid),
    submittedTotal: sum(submitted),
    doneTotal: sum(done),
    monthTotal: sum(all),
    overdueCount: all.filter((b) => b.overdue).length,
    creditAtRisk: [...unpaid, ...submitted].filter((b) => b.affectsCredit).sort(byUrgency),
    allComplete: unpaid.length === 0 && submitted.length === 0,
    autoMatched,
  };
}

/**
 * Which user's Bill Pay this cron is about.
 *
 * Resolved from the data, never from the session or a query parameter: this
 * runs as service-role with no session at all, and Chris's browser identity
 * drifts between two Supabase auth users of which only one owns anything. The
 * owner is whoever has the most active bills — a tie-break that only ever comes
 * up if a second account were ever given its own bills.
 */
export async function resolveBillOwner(
  supabase: SupabaseClient,
): Promise<{ userId: string | null; candidates: number }> {
  const { data, error } = await supabase
    .from("recurring_bills")
    .select("user_id")
    .eq("active", true)
    .limit(2000);
  if (error) throw new Error(`resolve bill owner: ${error.message}`);

  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    const id = row.user_id as string | null;
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  if (counts.size === 0) return { userId: null, candidates: 0 };

  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { userId: top[0], candidates: counts.size };
}
