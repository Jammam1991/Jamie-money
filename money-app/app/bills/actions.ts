"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, ownersForPerson, sectionPersonsFor, type Person } from "@/lib/person";
import { syncBillMatchIgnore } from "@/lib/bill-auto-match";
import { isOneOffEntry } from "@/lib/one-off-entry";
import { nowPacific } from "@/lib/date-utils";

function clampDay(year: number, month: number, day: number): number {
  const last = new Date(year, month, 0).getDate();
  return Math.min(Math.max(day, 1), last);
}

function isoDate(y: number, m: number, d: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(m)}-${pad(d)}`;
}

function isMissingColumn(err: unknown): boolean {
  return (err as { code?: string })?.code === "42703";
}

export async function ensureMonthGenerated(year: number, month: number, scope: "personal" | "business" = "personal") {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  let billsQuery = supabase
    .from("recurring_bills")
    .select("id, amount, due_day_of_month")
    .eq("user_id", user.id)
    .eq("active", true);
  // Filter by scope if the column exists (graceful fallback for pre-migration)
  const { data: bills, error: billsErr } = await billsQuery.eq("scope", scope);
  if (billsErr?.code === "42703") {
    // scope column not yet added — fall back to unfiltered (personal only)
    if (scope !== "personal") return;
    const { data: fallbackBills } = await supabase
      .from("recurring_bills")
      .select("id, amount, due_day_of_month")
      .eq("user_id", user.id)
      .eq("active", true);
    return _ensureMonthRows(supabase, user.id, year, month, fallbackBills ?? []);
  }
  return _ensureMonthRows(supabase, user.id, year, month, bills ?? []);
}

async function _ensureMonthRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  year: number,
  month: number,
  bills: Array<{ id: string; amount: number; due_day_of_month: number }>,
) {
  if (!bills || bills.length === 0) return;

  const { data: existing } = await supabase
    .from("bill_payments")
    .select("bill_id")
    .eq("user_id", userId)
    .eq("year", year)
    .eq("month", month);

  const have = new Set((existing ?? []).map((r) => r.bill_id));
  const baseRows = bills
    .filter((b) => !have.has(b.id))
    .map((b) => {
      const day = clampDay(year, month, b.due_day_of_month);
      return {
        user_id: userId,
        bill_id: b.id,
        year,
        month,
        due_date: isoDate(year, month, day),
        amount: b.amount,
        paid: false,
      };
    });

  if (baseRows.length === 0) return;

  // Try with payment_status; fall back without it if migration hasn't run.
  const { error } = await supabase.from("bill_payments").insert(
    baseRows.map((r) => ({ ...r, payment_status: "unpaid" })),
  );
  // Any other failure, or the fallback's own, used to pass in silence: the
  // month's bills were simply missing.
  const insertErr = error && isMissingColumn(error)
    ? (await supabase.from("bill_payments").insert(baseRows)).error
    : error;
  if (insertErr) console.error("[bill-pay] couldn't add this month's bills", insertErr.message);
}

export type PaymentStatus = "unpaid" | "submitted" | "paid" | "skipped";

export async function setBillStatus(
  paymentId: string,
  status: PaymentStatus,
  draftDate?: string | null,
  paidDate?: string | null,
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const paid = status === "paid";
  // paid_at is a timestamptz; a user-chosen day is anchored at noon UTC so it
  // round-trips regardless of timezone (see setPaidDate). No date = server "now".
  const paid_at = paid ? (paidDate ? `${paidDate}T12:00:00.000Z` : new Date().toISOString()) : null;

  // Read the row first: un-ticking a bill the ledger matcher ticked is the
  // user overruling it, and syncBillMatchIgnore needs the before-state to tell
  // that apart from any other status change.
  const { data: before } = await supabase
    .from("bill_payments")
    .select("bill_id, due_date, payment_status, paid")
    .eq("id", paymentId)
    .eq("user_id", user.id)
    .maybeSingle();

  // Try full update (post-migration); fall back to legacy paid boolean only.
  const { error } = await supabase
    .from("bill_payments")
    .update({
      payment_status: status,
      paid,
      paid_at,
      draft_date: status === "submitted" ? (draftDate ?? null) : null,
      // The saved real charge belongs to the paid tick; un-ticking drops it,
      // and the ledger match fills it again the next time it's ticked.
      ...(paid ? {} : { paid_amount: null }),
    })
    .eq("id", paymentId)
    .eq("user_id", user.id);

  // Only "column missing" falls back; any other failure (and the fallback's
  // own) is said, instead of the tick showing and being gone on reload.
  const saveErr = error && isMissingColumn(error)
    ? (await supabase
        .from("bill_payments")
        .update({ paid, paid_at })
        .eq("id", paymentId)
        .eq("user_id", user.id)).error
    : error;
  if (saveErr) throw new Error(`Couldn't save the bill's status: ${saveErr.message}`);

  await syncBillMatchIgnore(
    supabase,
    user.id,
    before as { bill_id: string; due_date: string | null; payment_status: string | null; paid: boolean } | null,
    status,
  );

  revalidatePath("/bills");
  revalidatePath("/global");
}

/**
 * Set a bill's status from the Today tab's "Bills due" card — paid (on its
 * due date, today, or a picked day), submitted, or skipped for the month.
 * The Today card works from bill ids and may show a bill whose month row
 * doesn't exist yet (Bill Pay creates rows on first open), so this makes the
 * month's rows first, then updates that one through setBillStatus.
 */
export async function setTodayBillStatus(
  billId: string,
  dueDate: string,
  scope: "personal" | "business",
  status: "paid" | "submitted" | "skipped",
  date?: string | null,
) {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  if (!ISO.test(dueDate)) return { ok: false as const, message: "Bad due date." };
  if (date && !ISO.test(date)) return { ok: false as const, message: "Bad date." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, message: "Not signed in." };

  const row = await todayBillRow(supabase, user.id, billId, dueDate, scope);
  if (!row) return { ok: false as const, message: "Couldn't find this month's bill." };

  await setBillStatus(
    row.id as string,
    status,
    status === "submitted" ? (date ?? null) : null,
    status === "paid" ? (date ?? dueDate) : null,
  );
  revalidatePath("/personal");
  revalidatePath("/business");
  return { ok: true as const };
}

/** This month's bill_payments row for a Today card bill, made first if Bill Pay hasn't been opened yet. */
async function todayBillRow(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  billId: string,
  dueDate: string,
  scope: "personal" | "business",
) {
  const year = Number(dueDate.slice(0, 4));
  const month = Number(dueDate.slice(5, 7));
  await ensureMonthGenerated(year, month, scope);
  const { data: row } = await supabase
    .from("bill_payments")
    .select("id")
    .eq("user_id", userId)
    .eq("bill_id", billId)
    .eq("year", year)
    .eq("month", month)
    .maybeSingle();
  return row as { id: string } | null;
}

/**
 * "Remind me later" from the Today card: snooze this month's bill until
 * `until`. For a bill that isn't really late — the Lennon Court HOA check the
 * trustees cash on their own schedule. Same snooze as Bill Pay's.
 */
export async function snoozeTodayBill(
  billId: string,
  dueDate: string,
  scope: "personal" | "business",
  until: string,
) {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  if (!ISO.test(dueDate) || !ISO.test(until)) return { ok: false as const, message: "Bad date." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, message: "Not signed in." };

  const row = await todayBillRow(supabase, user.id, billId, dueDate, scope);
  if (!row) return { ok: false as const, message: "Couldn't find this month's bill." };

  const r = await setBillSnooze(row.id, until);
  if (!r.ok) return { ok: false as const, message: r.message ?? "Couldn't save the snooze." };
  revalidatePath("/personal");
  revalidatePath("/business");
  revalidatePath("/business/bill-pay");
  return { ok: true as const };
}

/**
 * Override the paid date of an already-paid bill. paid_at is a timestamptz, so
 * anchor the chosen calendar day at noon UTC — that way the day the user picked
 * round-trips regardless of timezone (the UI reads paid_at.slice(0, 10)).
 */
export async function setPaidDate(paymentId: string, date: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  if (!date) return;

  await supabase
    .from("bill_payments")
    .update({ paid_at: `${date}T12:00:00.000Z` })
    .eq("id", paymentId)
    .eq("user_id", user.id);

  revalidatePath("/bills");
  revalidatePath("/global");
}

/**
 * Change what you're paying THIS month without touching the plan.
 *
 * `updateBill` writes the amount to `recurring_bills` (the template) as well as
 * this month's row, so using it to cover a one-off — a doubled payment after a
 * late month, a partial payment, a one-time surcharge — quietly re-based every
 * future month too. This writes only the `bill_payments` row, which the page
 * already prefers over the template amount when rendering.
 *
 * Safe against the auto-sync: `importAllRecurringToBills` only ever *creates*
 * missing bills (it dedups by payee_name) and `_ensureMonthGenerated` only
 * inserts month rows that don't exist, so neither path overwrites an amount.
 *
 * `note` is the reason, shown on the row. Pass `null` for amount to drop the
 * override and fall back to the bill's normal amount.
 */
export async function setBillPaymentAmount(
  paymentId: string,
  amount: number | null,
  note: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // Reverting: put the template amount back on this month's row.
  if (amount === null) {
    const { data: row } = await supabase
      .from("bill_payments")
      .select("bill_id")
      .eq("id", paymentId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!row) return { ok: false, message: "Payment not found." };

    const { data: bill } = await supabase
      .from("recurring_bills")
      .select("amount")
      .eq("id", row.bill_id as string)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!bill) return { ok: false, message: "Bill not found." };

    const { error } = await supabase
      .from("bill_payments")
      .update({ amount: Math.abs(Number(bill.amount)) || 0, note: null })
      .eq("id", paymentId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
  } else {
    if (!Number.isFinite(amount) || amount < 0) return { ok: false, message: "Enter a valid amount." };

    const payload: Record<string, unknown> = { amount: Math.abs(amount), note: note?.trim() || null };
    let { error } = await supabase
      .from("bill_payments")
      .update(payload)
      .eq("id", paymentId)
      .eq("user_id", user.id);
    // `note` is newer than the rest of the table — still save the amount if the
    // migration hasn't reached this database.
    if (error && isMissingColumn(error)) {
      ({ error } = await supabase
        .from("bill_payments")
        .update({ amount: Math.abs(amount) })
        .eq("id", paymentId)
        .eq("user_id", user.id));
    }
    if (error) return { ok: false, message: error.message };
  }

  revalidatePath("/bills");
  revalidatePath("/global");
  return { ok: true };
}

/**
 * Snooze this month's bill until `until` (YYYY-MM-DD), or pass null to wake it.
 *
 * For a bill that isn't really late: an HOA draft the association pulls on its
 * own schedule, say. Until that date it isn't flagged Due/Overdue anywhere. The
 * real due_date is left as is, so the row still says when it was due and the
 * ledger matcher keeps looking for the payment around it.
 *
 * Any bell alert already raised for it is dismissed. Alerts raised after the
 * snooze runs out carry the snooze date in their key, so they still arrive.
 */
export async function setBillSnooze(
  paymentId: string,
  until: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  if (until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return { ok: false, message: "Pick a date." };

  const { error } = await supabase
    .from("bill_payments")
    .update({ snoozed_until: until })
    .eq("id", paymentId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  if (until) {
    await supabase
      .from("notifications")
      .update({ dismissed_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .eq("kind", "bill_due")
      .like("dedup_key", `personal:bill:${paymentId}:%`)
      .is("dismissed_at", null);
  }

  revalidatePath("/bills");
  revalidatePath("/global");
  return { ok: true };
}

export async function reorderBills(orderedIds: string[]) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  // No-op if sort_order column hasn't been added yet (migration not run).
  const results = await Promise.all(
    orderedIds.map((id, idx) =>
      supabase
        .from("recurring_bills")
        .update({ sort_order: (idx + 1) * 10 })
        .eq("id", id)
        .eq("user_id", user.id),
    ),
  );
  if (results.some((r) => r.error && isMissingColumn(r.error))) {
    // Migration not yet applied; reorder is client-side only until then.
    return;
  }

  revalidatePath("/bills");
}

type BillInput = {
  payee_name: string;
  amount: number;
  due_day_of_month: number;
  autopay: boolean;
  affects_credit: boolean;
  notes?: string | null;
  pay_from_account?: string | null;
  category_id?: string | null;
};

export async function createBill(input: BillInput, scope: "personal" | "business" = "personal") {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const payee = input.payee_name.trim();
  if (!payee) throw new Error("Payee name required");

  const day = Math.min(Math.max(Math.round(input.due_day_of_month), 1), 31);
  const amount = Number.isFinite(input.amount) ? Math.abs(input.amount) : 0;

  // Determine sort_order — skip gracefully if column not yet added.
  let sort_order: number | null = null;
  const { data: maxRow, error: sortErr } = await supabase
    .from("recurring_bills")
    .select("sort_order")
    .eq("user_id", user.id)
    .eq("active", true)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!sortErr) {
    sort_order = ((maxRow?.sort_order ?? 0) as number) + 10;
  }

  const insertPayload: Record<string, unknown> = {
    user_id: user.id,
    payee_name: payee,
    amount,
    due_day_of_month: day,
    autopay: !!input.autopay,
    affects_credit: !!input.affects_credit,
    notes: input.notes?.trim() || null,
    pay_from_account: input.pay_from_account?.trim() || null,
    scope,
  };
  if (sort_order !== null) insertPayload.sort_order = sort_order;
  if (input.category_id) insertPayload.category_id = input.category_id;

  let { data: bill, error } = await supabase
    .from("recurring_bills")
    .insert(insertPayload)
    .select("id")
    .single();

  if (error && isMissingColumn(error)) {
    // New columns missing — retry without scope/sort_order/category_id
    const { sort_order: _so, category_id: _ci, scope: _sc, ...base } = insertPayload as Record<string, unknown> & { sort_order?: unknown; category_id?: unknown; scope?: unknown };
    void _so; void _ci; void _sc;
    ({ data: bill, error } = await supabase
      .from("recurring_bills")
      .insert(base)
      .select("id")
      .single());
  }
  if (error) throw error;

  if (bill) {
    // The month on screen is Pacific; the server runs on UTC, so after 4-5pm
    // on the last day of a month `new Date()` is already next month.
    const now = nowPacific();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const d = clampDay(y, m, day);
    const basePayment = {
      user_id: user.id,
      bill_id: bill.id,
      year: y,
      month: m,
      due_date: isoDate(y, m, d),
      amount,
      paid: false,
    };
    const { error: payErr } = await supabase
      .from("bill_payments")
      .insert({ ...basePayment, payment_status: "unpaid" });
    if (payErr && isMissingColumn(payErr)) {
      await supabase.from("bill_payments").insert(basePayment);
    }
  }

  revalidatePath("/bills");
  revalidatePath("/global");
}

export async function updateBill(id: string, input: BillInput) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const payee = input.payee_name.trim();
  if (!payee) throw new Error("Payee name required");

  const day = Math.min(Math.max(Math.round(input.due_day_of_month), 1), 31);
  const amount = Number.isFinite(input.amount) ? Math.abs(input.amount) : 0;

  const billUpdate: Record<string, unknown> = {
    payee_name: payee,
    amount,
    due_day_of_month: day,
    autopay: !!input.autopay,
    affects_credit: !!input.affects_credit,
    notes: input.notes?.trim() || null,
    pay_from_account: input.pay_from_account?.trim() || null,
    category_id: input.category_id ?? null,
    updated_at: new Date().toISOString(),
  };
  const { error: billErr } = await supabase
    .from("recurring_bills")
    .update(billUpdate)
    .eq("id", id)
    .eq("user_id", user.id);
  if (billErr && isMissingColumn(billErr)) {
    // New columns missing — retry with base fields only
    const { pay_from_account: _pfa, category_id: _ci, ...withoutNew } = billUpdate as Record<string, unknown> & { pay_from_account?: unknown; category_id?: unknown };
    void _pfa; void _ci;
    await supabase
      .from("recurring_bills")
      .update(withoutNew)
      .eq("id", id)
      .eq("user_id", user.id);
  }

  // The month on screen is Pacific; the server runs on UTC, so after 4-5pm
  // on the last day of a month `new Date()` is already next month.
  const now = nowPacific();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = clampDay(y, m, day);

  // Try with payment_status filter; fall back to legacy paid=false.
  const { error: upErr } = await supabase
    .from("bill_payments")
    // Editing the bill itself re-bases this month too, so any one-month
    // amount is gone — drop its note with it rather than leaving a stale
    // "paying double, was late" hanging off the restored amount.
    .update({ amount, due_date: isoDate(y, m, d), note: null })
    .eq("user_id", user.id)
    .eq("bill_id", id)
    .eq("year", y)
    .eq("month", m)
    .neq("payment_status", "paid");

  if (upErr && isMissingColumn(upErr)) {
    await supabase
      .from("bill_payments")
      .update({ amount, due_date: isoDate(y, m, d) })
      .eq("user_id", user.id)
      .eq("bill_id", id)
      .eq("year", y)
      .eq("month", m)
      .eq("paid", false);
  }

  revalidatePath("/bills");
  revalidatePath("/global");
}

/**
 * Deleting a bill drops its payment rows (so no tracker, notification or total
 * still counts it) but keeps the recurring_bills row as an inactive tombstone.
 * Bill Pay now re-syncs from Recurring on every visit, and the tombstone is what
 * stops a bill you deliberately deleted from reappearing on the next page load.
 */
export async function deleteBill(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase
    .from("bill_payments")
    .delete()
    .eq("bill_id", id)
    .eq("user_id", user.id);

  const { error } = await supabase
    .from("recurring_bills")
    .update({ active: false })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) {
    await supabase
      .from("recurring_bills")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);
  }

  revalidatePath("/bills");
  revalidatePath("/global");
}

// Called from recurring/actions.ts when a monthly expense is pinned.
export async function syncRecurringToBill(params: {
  payeeRaw: string;
  payeeKey: string;
  amount: number;
}) {
  if (params.amount >= 0) return;
  // A one-time Cash Flow entry is not a monthly bill (see importAllRecurringToBills).
  if (params.payeeKey.replace(/^[a-z]+\|/, "").startsWith("oneoff-")) return;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  // Try checking by source_recurring_key (post-migration).
  const { data: existingByKey, error: keyErr } = await supabase
    .from("recurring_bills")
    .select("id")
    .eq("user_id", user.id)
    .eq("source_recurring_key", params.payeeKey)
    .maybeSingle();

  if (!keyErr && existingByKey) return; // already linked

  // Fall back to matching by payee_name if source_recurring_key column missing.
  if (keyErr && isMissingColumn(keyErr)) {
    const { data: existingByName } = await supabase
      .from("recurring_bills")
      .select("id")
      .eq("user_id", user.id)
      .eq("payee_name", params.payeeRaw.trim())
      .maybeSingle();
    if (existingByName) return;
  }

  await createBill({
    payee_name: params.payeeRaw,
    amount: Math.abs(params.amount),
    due_day_of_month: 1,
    autopay: false,
    affects_credit: false,
    notes: null,
  });

  // Tag with source key so future checks are fast (post-migration only).
  if (!keyErr) {
    const { data: newBill } = await supabase
      .from("recurring_bills")
      .select("id")
      .eq("user_id", user.id)
      .eq("payee_name", params.payeeRaw.trim())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (newBill) {
      await supabase
        .from("recurring_bills")
        .update({ source_recurring_key: params.payeeKey })
        .eq("id", newBill.id)
        .eq("user_id", user.id);
    }
  }
}

// Pull every monthly personal expense from manual_recurring into recurring_bills
// (never one-time Cash Flow entries — those live in Cash Flow only).
// Runs automatically each time the Bill Pay page loads the current month, so it
// must stay cheap and idempotent — it skips anything that already exists by
// payee_name, including inactive (deleted) bills so they stay deleted.
export async function importAllRecurringToBills(): Promise<{ created: number; skipped: number }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: items } = await supabase
    .from("manual_recurring")
    .select("payee_raw, payee_key, cadence, amount, category")
    .eq("user_id", user.id)
    .eq("cadence", "monthly");

  // Remove any business/LC bills previously imported by mistake.
  // source_recurring_key only exists post-migration; skip silently if absent.
  // Scoped to personal so this never reaches across into the business list.
  const { data: wrongBills, error: wrongErr } = await supabase
    .from("recurring_bills")
    .select("id, source_recurring_key")
    .eq("user_id", user.id)
    .eq("active", true)
    .eq("scope", "personal");
  if (!wrongErr) {
    const toDelete = (wrongBills ?? []).filter((b) => {
      const k = b.source_recurring_key as string | null;
      return k && (k.startsWith("biz|") || k.startsWith("lc|"));
    });
    if (toDelete.length > 0) {
      await supabase
        .from("recurring_bills")
        .delete()
        .in("id", toDelete.map((b) => b.id))
        .eq("user_id", user.id);
    }
  }

  if (!items || items.length === 0) return { created: 0, skipped: 0 };

  // Fetch existing bill payee names for dedup check. Inactive rows are counted
  // too — those are deleted bills, and re-creating them is exactly what the
  // auto-sync must not do.
  const { data: existingBills } = await supabase
    .from("recurring_bills")
    .select("payee_name")
    .eq("user_id", user.id);
  const existingNames = new Set(
    (existingBills ?? []).map((b) => (b.payee_name as string).trim().toLowerCase()),
  );

  let created = 0;
  let skipped = 0;

  for (const item of items) {
    if ((item.amount as number) >= 0) { skipped++; continue; } // skip income
    // Skip business and Lennon Court recurring — Bill Pay is personal only.
    const key = item.payee_key as string;
    if (key.startsWith("biz|") || key.startsWith("lc|")) { skipped++; continue; }
    // One-time Cash Flow entries are stored as "monthly" rows too (category
    // "oneoff:YYYY-MM-DD", key "oneoff-…"), so cadence alone lets them through.
    // Copied in, they became a bill due on the 1st of EVERY month, and the
    // ledger matcher looked for the payment around the 1st instead of the day
    // it really left — so it never ticked off (Nexo down payment, 11/2026).
    if (isOneOffEntry(item as { category?: string | null; payee_key?: string | null })) { skipped++; continue; }
    const name = (item.payee_raw as string).trim();
    if (existingNames.has(name.toLowerCase())) { skipped++; continue; }

    try {
      await syncRecurringToBill({
        payeeRaw: name,
        payeeKey: item.payee_key as string,
        amount: item.amount as number,
      });
      existingNames.add(name.toLowerCase());
      created++;
    } catch {
      skipped++;
    }
  }

  revalidatePath("/bills");
  revalidatePath("/global");
  return { created, skipped };
}

// ── Bill categories ───────────────────────────────────────────────────────
// Sections are scoped to Personal vs Business so the two Bill Pay pages keep
// separate section lists. This file is the Personal side.
//
// Within Personal they are scoped again by profile via the `persons` array:
// each section lists the profiles it belongs to, and a tab only shows sections
// that overlap its own profile set. Before that column existed one section list
// was shared by every tab, so deleting a section while in Rental wiped it from
// Chris / Jamie / Joint too. Rows written before the migration have no
// `persons` value and keep the old shared behaviour.
const CATEGORY_SCOPE = "personal" as const;

export type BillCategory = { id: string; name: string; color: string; sort_order: number };

export async function fetchCategories(): Promise<BillCategory[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const persons = sectionPersonsFor(await getSelectedPerson());
  const query = () => supabase
    .from("bill_categories")
    .select("id, name, color, sort_order")
    .eq("user_id", user.id)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  let { data, error } = await query().eq("scope", CATEGORY_SCOPE).overlaps("persons", persons);
  if (error && isMissingColumn(error)) ({ data, error } = await query().eq("scope", CATEGORY_SCOPE)); // pre-persons
  if (error && isMissingColumn(error)) ({ data, error } = await query()); // pre-scope
  if (error) return []; // table may not exist yet
  return (data ?? []) as BillCategory[];
}

/** Insert a section tagged for the current profile, retrying without the
 *  `persons` column if the migration has not run yet. */
async function insertCategory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  row: { name: string; color: string; sort_order: number; persons: string[] },
): Promise<{ id: string; name: string } | null> {
  const base = { user_id: userId, name: row.name, color: row.color, scope: CATEGORY_SCOPE, sort_order: row.sort_order };
  let { data, error } = await supabase
    .from("bill_categories")
    .insert({ ...base, persons: row.persons })
    .select("id, name")
    .single();
  if (error && isMissingColumn(error)) {
    ({ data, error } = await supabase.from("bill_categories").insert(base).select("id, name").single());
  }
  if (error) throw error;
  return (data as { id: string; name: string }) ?? null;
}

async function nextSortOrder(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<number> {
  const { data: max } = await supabase
    .from("bill_categories")
    .select("sort_order")
    .eq("user_id", userId)
    .eq("scope", CATEGORY_SCOPE)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  return ((max?.sort_order ?? 0) as number) + 10;
}

export async function createCategoryAndReturn(name: string, color: string = "slate"): Promise<{ id: string; name: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  const persons = sectionPersonsFor(await getSelectedPerson());
  const created = await insertCategory(supabase, user.id, {
    name: name.trim(), color, sort_order: await nextSortOrder(supabase, user.id), persons,
  });
  if (!created) throw new Error("Failed to create group");
  revalidatePath("/bills");
  return created;
}

export async function createCategory(name: string, color: string = "slate") {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  const persons = sectionPersonsFor(await getSelectedPerson());
  await insertCategory(supabase, user.id, {
    name: name.trim(), color, sort_order: await nextSortOrder(supabase, user.id), persons,
  });
  revalidatePath("/bills");
}

/** Bills of `categoryId` that belong to the profile currently being viewed —
 *  a bill's profile is the owner of the bank it is paid from (default Chris),
 *  same rule the Bill Pay page filters rows by. */
async function billIdsInCurrentProfile(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  categoryId: string,
  person: Person,
): Promise<string[]> {
  const { data: bills } = await supabase
    .from("recurring_bills")
    .select("id, pay_from_account")
    .eq("user_id", userId)
    .eq("category_id", categoryId);
  if (!bills?.length) return [];
  const { data: accts } = await supabase
    .from("plaid_accounts")
    .select("name, custom_name, owner")
    .eq("user_id", userId);
  const nameToOwner = new Map<string, string>();
  for (const a of accts ?? []) {
    if (!a.owner) continue;
    const raw = a.name?.trim();
    const custom = a.custom_name?.trim();
    if (raw) nameToOwner.set(raw, a.owner);
    if (custom) nameToOwner.set(custom, a.owner);
  }
  const owners = new Set(ownersForPerson(person));
  return bills
    .filter((b) => owners.has((b.pay_from_account && nameToOwner.get(b.pay_from_account.trim())) || "chris"))
    .map((b) => b.id as string);
}

export async function updateCategory(id: string, name: string, color: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const person = await getSelectedPerson();
  const mine = sectionPersonsFor(person);
  const { data: row } = await supabase
    .from("bill_categories")
    .select("persons, sort_order")
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("scope", CATEGORY_SCOPE)
    .maybeSingle();
  const current = (row as { persons?: string[] | null } | null)?.persons ?? null;
  const sharedWithOtherProfiles = !!current && current.some((p) => !mine.includes(p));

  if (sharedWithOtherProfiles) {
    // The section is also another profile's. Fork a copy for this profile so
    // the rename/recolour doesn't reach into Chris's or Jamie's list.
    const forked = await insertCategory(supabase, user.id, {
      name: name.trim(),
      color,
      sort_order: (row?.sort_order as number) ?? (await nextSortOrder(supabase, user.id)),
      persons: current!.filter((p) => mine.includes(p)),
    });
    if (forked) {
      const billIds = await billIdsInCurrentProfile(supabase, user.id, id, person);
      if (billIds.length) {
        await supabase.from("recurring_bills").update({ category_id: forked.id }).in("id", billIds).eq("user_id", user.id);
      }
      await supabase
        .from("bill_categories")
        .update({ persons: current!.filter((p) => !mine.includes(p)), updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", user.id);
      revalidatePath("/bills");
      return;
    }
  }

  await supabase
    .from("bill_categories")
    .update({ name: name.trim(), color, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("scope", CATEGORY_SCOPE);
  revalidatePath("/bills");
}

export async function deleteCategory(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const mine = sectionPersonsFor(await getSelectedPerson());
  const { data: row, error } = await supabase
    .from("bill_categories")
    .select("persons")
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("scope", CATEGORY_SCOPE)
    .maybeSingle();
  const current = !error ? ((row as { persons?: string[] | null } | null)?.persons ?? null) : null;

  if (current) {
    const remaining = current.filter((p) => !mine.includes(p));
    if (remaining.length) {
      // Other profiles still use this section — drop it from this one only, and
      // leave their bills categorized.
      await supabase
        .from("bill_categories")
        .update({ persons: remaining, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", user.id);
      revalidatePath("/bills");
      return;
    }
  }

  // No profile still wants it (or pre-migration row): bills in the deleted
  // category become uncategorized (ON DELETE SET NULL)
  await supabase
    .from("bill_categories")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("scope", CATEGORY_SCOPE);
  revalidatePath("/bills");
}

export async function reorderCategories(orderedIds: string[]) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  await Promise.all(
    orderedIds.map((id, idx) =>
      supabase
        .from("bill_categories")
        .update({ sort_order: (idx + 1) * 10 })
        .eq("id", id)
        .eq("user_id", user.id)
        .eq("scope", CATEGORY_SCOPE),
    ),
  );
  revalidatePath("/bills");
}

export async function assignBillCategory(billId: string, categoryId: string | null) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  const { error } = await supabase
    .from("recurring_bills")
    .update({ category_id: categoryId })
    .eq("id", billId)
    .eq("user_id", user.id)
    .eq("scope", CATEGORY_SCOPE);
  if (error && isMissingColumn(error)) return; // migration not run yet
  revalidatePath("/bills");
}
