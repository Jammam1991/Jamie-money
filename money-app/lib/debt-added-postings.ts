// The transactions behind the Debt Added breakdown: every charge, draw and
// payment posted to a debt account's own feed (its plaid_accounts row) inside
// the measured window. The card's numbers come from balances, never from these
// — they're the "here's what actually went on it" half of the explanation.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtAddedPosting } from "@/lib/debt-added";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/**
 * Read the postings for `accounts` between `start` and `end` (inclusive ISO
 * days — use debtAddedRangeDays so the window matches the engine's).
 *
 * Rows hidden from reports (`exclusion`) still count: that flag is a reporting
 * choice, and the card still charged or the payment still landed — Kinecta's
 * $20,000 payment on 11/18/2026 is excluded and is most of why the line went
 * to zero. Split children are skipped instead: the parent is the bank's own
 * record of the posting, and the children only re-divide it.
 *
 * Never throws; any error reads as "no transactions found".
 */
export async function loadDebtPostings(
  supabase: SupabaseClient,
  userId: string,
  accounts: Array<{ id: string; plaid_account_id: string | null }>,
  start: string,
  end: string,
): Promise<DebtAddedPosting[]> {
  try {
    const debtIdByPlaidId = new Map<string, string>();
    for (const a of accounts) if (a.plaid_account_id) debtIdByPlaidId.set(a.plaid_account_id, a.id);
    if (debtIdByPlaidId.size === 0) return [];

    const { data: feeds, error: feedErr } = await supabase
      .from("plaid_accounts")
      .select("id, plaid_account_id")
      .eq("user_id", userId)
      .in("plaid_account_id", [...debtIdByPlaidId.keys()]);
    if (feedErr || !feeds) return [];
    const debtIdByFeed = new Map<string, string>();
    for (const f of feeds as Array<{ id: string; plaid_account_id: string }>) {
      const debtId = debtIdByPlaidId.get(f.plaid_account_id);
      if (debtId) debtIdByFeed.set(String(f.id), debtId);
    }
    if (debtIdByFeed.size === 0) return [];

    const { data, error } = await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("transactions")
        .select("id, date, payee, amount, plaid_account_id, source_hash")
        .eq("user_id", userId)
        .in("plaid_account_id", [...debtIdByFeed.keys()])
        .gte("date", start)
        .lte("date", end)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    );
    if (error) return [];

    const out: DebtAddedPosting[] = [];
    for (const r of data) {
      if (String(r.source_hash ?? "").startsWith("split:")) continue;
      const accountId = debtIdByFeed.get(String(r.plaid_account_id ?? ""));
      const amount = Number(r.amount ?? 0);
      if (!accountId || !amount) continue;
      out.push({
        account_id: accountId,
        id: String(r.id ?? ""),
        date: String(r.date ?? "").slice(0, 10),
        payee: r.payee == null ? null : String(r.payee),
        amount,
      });
    }
    return out;
  } catch {
    return [];
  }
}
