import type { SupabaseClient } from "@supabase/supabase-js";

// Records and reads the per-product monthly Plaid call tally
// (supabase/plaid_api_usage.sql). Balance is counted separately by
// plaid_balance_usage; getPlaidUsage merges both for display.

export type PlaidUsage = {
  month: string; // 'YYYY-MM' UTC
  liabilities: number;
  investments: number;
  balance: number;
  /** Billed /transactions/refresh calls — the "go ask the bank now" Sync click. */
  transactionsRefresh: number;
};

function utcMonth(offset = 0): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Increment the current month's counter for a billed product. Best-effort:
// never let a counter write break the sync it's measuring.
export async function bumpPlaidUsage(
  supabase: SupabaseClient,
  product: "liabilities" | "investments" | "transactions_refresh",
): Promise<void> {
  try {
    await supabase.rpc("bump_plaid_usage", { p_product: product });
  } catch {
    // counter is diagnostics only — ignore failures
  }
}

// Read this-month and last-month tallies for the usage panel. Tolerant of the
// tables not existing yet (returns zeros) so the page always renders.
export async function getPlaidUsage(
  supabase: SupabaseClient,
): Promise<{ current: PlaidUsage; previous: PlaidUsage }> {
  const months = [utcMonth(0), utcMonth(-1)];
  const blank = (month: string): PlaidUsage => ({ month, liabilities: 0, investments: 0, balance: 0, transactionsRefresh: 0 });
  const byMonth = new Map<string, PlaidUsage>([
    [months[0], blank(months[0])],
    [months[1], blank(months[1])],
  ]);

  try {
    const { data } = await supabase
      .from("plaid_api_usage")
      .select("month, product, calls")
      .in("month", months);
    for (const r of data ?? []) {
      const bucket = byMonth.get(r.month as string);
      if (!bucket) continue;
      if (r.product === "liabilities") bucket.liabilities = Number(r.calls) || 0;
      else if (r.product === "investments") bucket.investments = Number(r.calls) || 0;
      else if (r.product === "transactions_refresh") bucket.transactionsRefresh = Number(r.calls) || 0;
    }
  } catch {
    // table not migrated yet — leave zeros
  }

  try {
    const { data } = await supabase
      .from("plaid_balance_usage")
      .select("month, calls")
      .in("month", months);
    for (const r of data ?? []) {
      const bucket = byMonth.get(r.month as string);
      if (bucket) bucket.balance = Number(r.calls) || 0;
    }
  } catch {
    // leave zeros
  }

  return { current: byMonth.get(months[0])!, previous: byMonth.get(months[1])! };
}
