import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Balance history writer. See supabase/plaid_balance_snapshots.sql for the why.
 * Both places that write Plaid balances call this right after their upsert.
 * Best effort: a failed history write is logged and never breaks a sync.
 */
export async function recordBalanceSnapshots(
  supabase: SupabaseClient,
  userId: string,
  rows: { plaidAccountId: string; current: number | null; available: number | null; feedRows: number }[],
  source: "feed" | "live",
): Promise<void> {
  if (rows.length === 0) return;
  try {
    const { error } = await supabase.from("plaid_balance_snapshots").insert(
      rows.map((r) => ({
        user_id: userId,
        plaid_account_id: r.plaidAccountId,
        current_balance: r.current,
        available_balance: r.available,
        source,
        feed_rows: r.feedRows,
      })),
    );
    if (error) console.error("[balance-snapshots] insert failed:", error.message);
  } catch (e) {
    console.error("[balance-snapshots] insert threw:", e);
  }
}

export type BalanceSnapshotRow = {
  plaid_account_id: string;
  current_balance: number | string | null;
  source: string;
  feed_rows: number;
  recorded_at: string;
};

/**
 * Posted balance as of the last sync that delivered transactions, per Plaid
 * account id. Rows must be newest-first. Accounts with no such sync are absent.
 */
export function feedBaselineByAccount(rows: BalanceSnapshotRow[] | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows ?? []) {
    if (out.has(r.plaid_account_id)) continue;
    if (r.source !== "feed" || r.feed_rows <= 0 || r.current_balance == null) continue;
    out.set(r.plaid_account_id, Number(r.current_balance));
  }
  return out;
}
