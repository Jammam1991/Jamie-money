"use server";

/**
 * Yes / No on the "Bill changes to confirm" card (lib/bill-change-scan.ts).
 *
 * Shared by Personal and Business Bill Pay: every write is scoped to the
 * signed-in user and to a bill id they own, so one action serves both sides.
 * "Add new bill" isn't here — it opens the normal Add bill form, which saves
 * through each side's own createBill, then calls `dismissBillSuggestion` so
 * the suggestion can't come back under a name the user changed.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { BILL_SCAN_DISMISS_PREFIX } from "@/lib/bill-change-scan";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";

export type ApplyBillSuggestion =
  | { kind: "amount"; billId: string; to: number }
  | { kind: "day"; billId: string; to: number }
  | { kind: "account"; billId: string; to: string }
  | { kind: "stopped"; billId: string };

type Result = { ok: true } | { ok: false; message: string };

const KEY_RX = /^(new|amount|day|account|stopped)\|[^\s]/;

function revalidateBillPages() {
  revalidatePath("/bills");
  revalidatePath("/business/bill-pay");
  revalidatePath("/global/bill-pay");
  revalidatePath("/global");
}

function isMissingColumn(err: unknown): boolean {
  return (err as { code?: string })?.code === "42703";
}

function clampDay(year: number, month: number, day: number): number {
  const last = new Date(year, month, 0).getDate();
  return Math.min(Math.max(day, 1), last);
}

/**
 * "No" — remember it so the same suggestion doesn't come back. Stored in
 * `cashflow_instance_overrides` under its own key prefix (no new table), the
 * same trick as Bill Pay's "that wasn't it" marks; Cash Flow only reads that
 * table by real item keys, so it never sees these rows.
 */
export async function dismissBillSuggestion(key: string): Promise<Result> {
  if (typeof key !== "string" || key.length > 400 || !KEY_RX.test(key)) {
    return { ok: false, message: "That suggestion couldn't be read." };
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Please sign in again." };

  const { error } = await supabase
    .from("cashflow_instance_overrides")
    .upsert(
      { user_id: user.id, item_key: `${BILL_SCAN_DISMISS_PREFIX}${key}`, occ_date: todayLocalISO() },
      { onConflict: "user_id,item_key,occ_date" },
    );
  if (error) return { ok: false, message: error.message };
  revalidateBillPages();
  return { ok: true };
}

/** "Yes" — make the one change the suggestion describes, and nothing else. */
export async function applyBillSuggestion(input: ApplyBillSuggestion): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Please sign in again." };
  if (!input || typeof input.billId !== "string" || !input.billId) {
    return { ok: false, message: "That bill couldn't be found." };
  }

  // The bill must be this user's — every write below also filters on it.
  const { data: bill } = await supabase
    .from("recurring_bills")
    .select("id")
    .eq("id", input.billId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!bill) return { ok: false, message: "That bill couldn't be found." };

  // This month's row, when it hasn't been paid yet, follows the bill — the
  // same thing editing the bill does. Pacific, not the server's UTC clock.
  const now = nowPacific();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;

  if (input.kind === "amount") {
    const to = Math.abs(Number(input.to));
    if (!Number.isFinite(to) || to <= 0 || to > 1_000_000) return { ok: false, message: "That amount doesn't look right." };
    const amount = Math.round(to * 100) / 100;
    const { error } = await supabase
      .from("recurring_bills")
      .update({ amount, updated_at: new Date().toISOString() })
      .eq("id", input.billId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
    // A one-month amount note belonged to the old amount — drop it with it,
    // as editing the bill does.
    const { error: payErr } = await supabase
      .from("bill_payments")
      .update({ amount, note: null })
      .eq("user_id", user.id)
      .eq("bill_id", input.billId)
      .eq("year", y)
      .eq("month", m)
      .neq("payment_status", "paid");
    if (payErr && isMissingColumn(payErr)) {
      await supabase
        .from("bill_payments")
        .update({ amount })
        .eq("user_id", user.id)
        .eq("bill_id", input.billId)
        .eq("year", y)
        .eq("month", m)
        .eq("paid", false);
    }
  } else if (input.kind === "day") {
    const day = Math.round(Number(input.to));
    if (!Number.isFinite(day) || day < 1 || day > 31) return { ok: false, message: "That day doesn't look right." };
    const { error } = await supabase
      .from("recurring_bills")
      .update({ due_day_of_month: day, updated_at: new Date().toISOString() })
      .eq("id", input.billId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
    const due = `${y}-${String(m).padStart(2, "0")}-${String(clampDay(y, m, day)).padStart(2, "0")}`;
    const { error: payErr } = await supabase
      .from("bill_payments")
      .update({ due_date: due })
      .eq("user_id", user.id)
      .eq("bill_id", input.billId)
      .eq("year", y)
      .eq("month", m)
      .neq("payment_status", "paid");
    if (payErr && isMissingColumn(payErr)) {
      await supabase
        .from("bill_payments")
        .update({ due_date: due })
        .eq("user_id", user.id)
        .eq("bill_id", input.billId)
        .eq("year", y)
        .eq("month", m)
        .eq("paid", false);
    }
  } else if (input.kind === "account") {
    const to = typeof input.to === "string" ? input.to.trim() : "";
    if (!to || to.length > 200) return { ok: false, message: "That account doesn't look right." };
    const { error } = await supabase
      .from("recurring_bills")
      .update({ pay_from_account: to, updated_at: new Date().toISOString() })
      .eq("id", input.billId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
  } else if (input.kind === "stopped") {
    // Off the list, but its paid months stay on record: only the months still
    // waiting to be paid go, so nothing keeps counting it as owed. The inactive
    // row is the same tombstone Delete leaves, so Recurring can't re-add it.
    const { error } = await supabase
      .from("recurring_bills")
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq("id", input.billId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
    await supabase
      .from("bill_payments")
      .delete()
      .eq("user_id", user.id)
      .eq("bill_id", input.billId)
      .eq("paid", false)
      .or("payment_status.is.null,payment_status.eq.unpaid");
  } else {
    return { ok: false, message: "Unknown change." };
  }

  revalidateBillPages();
  return { ok: true };
}
