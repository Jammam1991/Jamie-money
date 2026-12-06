// Loads the other Stripe deposits of the same amount near a bank-feed deposit,
// for pairedSameAmountPayout (lib/stripe-payout-match.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysISO } from "@/lib/cashflow";
import type { SameAmountDeposit } from "@/lib/stripe-payout-match";

/**
 * Same-amount Stripe deposits in the business bank feed within a few days of
 * this one (this one included; the pairing drops it by id). Any failure gives
 * an empty list, which falls back to the nearest-payout rule.
 */
export async function loadStripeDepositNeighbours(
  supabase: SupabaseClient,
  userId: string,
  deposit: { id: string; date: string; amount: number | string },
): Promise<SameAmountDeposit[]> {
  const day = String(deposit.date).slice(0, 10);
  const { data, error } = await supabase
    .from("business_bank_feed")
    .select("id, date")
    .eq("user_id", userId)
    .eq("amount", Number(deposit.amount))
    .in("status", ["pending", "categorized"])
    .gte("date", addDaysISO(day, -4))
    .lte("date", addDaysISO(day, 4))
    .or("name.ilike.%stripe%,merchant_name.ilike.%stripe%,name.ilike.%pushpress%,merchant_name.ilike.%pushpress%")
    .limit(50);
  if (error || !data) return [];
  return (data as { id: string; date: string }[]).map((r) => ({ id: String(r.id), date: String(r.date) }));
}

/** Group deposits by amount in cents, for the batch runs that already hold the list. */
export function sameAmountGroups<T extends { id: string; date: string; amount: number | string }>(
  rows: readonly T[],
): Map<number, SameAmountDeposit[]> {
  const out = new Map<number, SameAmountDeposit[]>();
  for (const r of rows) {
    const cents = Math.round(Number(r.amount) * 100);
    const list = out.get(cents) ?? [];
    list.push({ id: String(r.id), date: String(r.date) });
    out.set(cents, list);
  }
  return out;
}
