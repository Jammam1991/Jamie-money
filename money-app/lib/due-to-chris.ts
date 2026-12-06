// What the business still owes Chris, read live from the ledger.
//
// This used to be a hardcoded $153,126 in lib/business-debt-split.ts. That
// number was a point-in-time reconstruction that nothing ever refreshed, so it
// drifted every time Chris funded the gym or took money back out — by August
// 2026 it was $2,487 low.
//
// The `Due to Chris / Chris Advances` tree is double-entry and balanced, so the
// net of its credits and debits IS the liability. Credits are money Chris put
// in; debits are money the business paid back to him. The single biggest debit
// run is February 2025, when the $50k AmPac SBA loan landed and $51,418 went
// straight back out to Chris and the cards he had been carrying for the gym —
// which is why that loan never shows up as a cost anywhere in the P&L. Swapping
// personal debt for business debt is a balance-sheet move, not an expense.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "./supabase/fetch-all";

/** Every account under this prefix is Chris funding the business. */
export const DUE_TO_CHRIS_PREFIX = "Due to Chris / Chris Advances";

export type DueToChris = {
  /** Credits — money Chris put into the business, all time. */
  putIn: number;
  /** Debits — money the business has paid back to him. */
  paidBack: number;
  /** What's still owed. This is the number every surface should show. */
  net: number;
};

/**
 * Net owed to Chris, all time.
 *
 * Paged explicitly: PostgREST silently caps a request at 1,000 rows, and this
 * tree is already past 400 lines and only grows. An unpaged read would start
 * quietly understating the balance the moment it crosses the cap. `.range()`
 * also needs a stable ORDER BY or successive pages can return overlapping rows,
 * so the id ordering below is load-bearing, not cosmetic.
 */
export async function loadDueToChris(
  supabase: SupabaseClient,
  userId: string,
): Promise<DueToChris> {
  const { data, error } = await fetchAllRows<{
    debit: number | null;
    credit: number | null;
  }>((from, to) =>
    supabase
      .from("business_transaction_lines")
      .select("debit, credit")
      .eq("user_id", userId)
      .like("account_path", `${DUE_TO_CHRIS_PREFIX}%`)
      .order("id", { ascending: true })
      .range(from, to),
  );

  // A failed page would silently understate the balance, which is worse than
  // showing nothing — hand back zeros so the caller's fallback kicks in
  // rather than rendering a confidently wrong number.
  if (error) return { putIn: 0, paidBack: 0, net: 0 };

  let putIn = 0;
  let paidBack = 0;
  for (const line of data) {
    putIn += Number(line.credit ?? 0);
    paidBack += Number(line.debit ?? 0);
  }

  return { putIn, paidBack, net: putIn - paidBack };
}
