import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChargeClass, TxClass } from "./stripe-classify";

// Loads all manual/auto classification overrides keyed by Stripe charge id.
// The table is tiny (only corrected charges), so we fetch it whole and build a
// Map once per request. Fails OPEN: if the table is missing or RLS denies,
// returns an empty map so classification falls back to the computed value.
export async function loadChargeOverrides(
  supabase: SupabaseClient,
): Promise<Map<string, ChargeClass>> {
  const map = new Map<string, ChargeClass>();
  try {
    const { data, error } = await supabase
      .from("stripe_charge_overrides")
      .select("charge_id, classification");
    if (error || !data) return map;
    for (const r of data as { charge_id: string; classification: ChargeClass | null }[]) {
      // Rows may now carry only a deposit-month override (classification null) —
      // skip those here so an empty bucket override doesn't shadow the computed one.
      if (r.classification) map.set(r.charge_id, r.classification);
    }
  } catch {
    // table not migrated yet, or transient error — behave as "no overrides"
  }
  return map;
}

// Loads per-charge DEPOSIT-MONTH overrides keyed by Stripe charge id →
// "YYYY-MM". Forces which calendar month a charge's payout is counted in,
// overriding the ~2-business-day settlement estimate in lib/stripe-mrr.ts.
// Fails OPEN (empty map) if the column isn't migrated yet.
export async function loadDepositMonthOverrides(
  supabase: SupabaseClient,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const { data, error } = await supabase
      .from("stripe_charge_overrides")
      .select("charge_id, deposit_month");
    if (error || !data) return map;
    for (const r of data as { charge_id: string; deposit_month: string | null }[]) {
      if (r.deposit_month) map.set(r.charge_id, r.deposit_month);
    }
  } catch {
    // column not migrated yet, or transient error — behave as "no overrides"
  }
  return map;
}

// Apply an override (if any) on top of a computed classification.
// For refunds, the override on the original charge is reflected as Refund (X).
export function applyChargeOverride(
  base: TxClass,
  chargeId: string | null | undefined,
  isRefund: boolean,
  overrides: Map<string, ChargeClass>,
): TxClass {
  if (!chargeId) return base;
  const ov = overrides.get(chargeId);
  if (!ov) return base;
  if (isRefund) {
    if (ov === "Recurring" || ov === "New Recurring") return "Refund (Recurring)";
    if (ov === "Guest Pass") return "Refund (Guest Pass)";
    return "Refund (One-Time)";
  }
  return ov;
}
