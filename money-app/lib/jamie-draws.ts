// The ONE rule for "is this ledger line a Jamie draw".
//
// There have historically been four near-identical copies of this test spread
// across the app (the Budget page's own loop, lib/business-budget-data.ts,
// lib/pnl-bridge.ts and lib/tax-actuals-server.ts), and they drifted — one of
// them read LOW against the Budget page for months because it matched only the
// exact `Distributions - Jamie` path prefix. Anything new that needs Jamie's
// draws must come through here rather than growing a fifth copy.
//
// The rule, matching the live Budget page's equity branch exactly: an
// equity-classified line is a Jamie draw when its account path sits under the
// Distributions - Jamie tree OR otherwise names Jamie/Taycan, and does not
// name an "advance" (those are Chris fronting money, not Jamie taking it).

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isJamieDistPath,
  jamieExcludeRegex,
  jamieQboRegex,
} from "@/lib/business-distributions";
import { fetchSellerOnlyTxIds } from "@/lib/pnl-lens-scales";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export function isJamieDrawPath(accountPath: string): boolean {
  const p = (accountPath ?? "").trim();
  if (jamieExcludeRegex.test(p)) return false;
  return isJamieDistPath(p) || jamieQboRegex.test(p);
}

export type JamieDrawLine = {
  accountPath: string;
  /** `debit - credit`. Positive = money drawn out; negative = money put back. */
  amount: number;
  tx: {
    id: string;
    date: string;
    name: string | null;
    memo: string | null;
  };
};

type RawLine = {
  account_path: string;
  debit: number | string | null;
  credit: number | string | null;
  business_transactions:
    | { id: string; date: string; name: string | null; memo: string | null; exclusion: boolean | null }
    | { id: string; date: string; name: string | null; memo: string | null; exclusion: boolean | null }[]
    | null;
};

/**
 * Every line Jamie drew in one date range, already filtered and sign-corrected.
 *
 * A separate query rather than folded into a P&L fetch, because those filter to
 * `classification in (income, cogs, expense, ...)` — equity lines, which is what
 * a distribution is, never match.
 *
 * `debit - credit` is the draw direction: a distribution DECREASES equity, and a
 * decrease to equity is a debit. Excluded transactions are dropped, same as
 * every other screen, and so are "Seller Only" ones unless the caller is
 * showing the Seller cut — the Overview, Global and Budget hide them too.
 *
 * @param start inclusive, YYYY-MM-DD
 * @param end   inclusive, YYYY-MM-DD
 */
export async function fetchJamieDrawLines(
  supabase: SupabaseClient,
  userId: string,
  start: string,
  end: string,
  opts: { revealSellerOnly?: boolean } = {},
): Promise<JamieDrawLine[]> {
  const [{ data: rows }, sellerOnlyIds] = await Promise.all([
    fetchAllRows<RawLine>((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select(
          "account_path, debit, credit, business_transactions!inner(id, date, name, memo, exclusion)",
        )
        .eq("user_id", userId)
        .eq("classification", "equity")
        .gte("business_transactions.date", start)
        .lte("business_transactions.date", end)
        .order("id")
        .range(from, to),
    ),
    opts.revealSellerOnly ? Promise.resolve(null) : fetchSellerOnlyTxIds(supabase, userId),
  ]);

  const out: JamieDrawLine[] = [];
  for (const r of rows) {
    const accountPath = r.account_path ?? "";
    if (!isJamieDrawPath(accountPath)) continue;
    const tx = Array.isArray(r.business_transactions)
      ? r.business_transactions[0]
      : r.business_transactions;
    if (!tx || tx.exclusion === true || sellerOnlyIds?.has(tx.id)) continue;
    out.push({
      accountPath,
      amount: (Number(r.debit) || 0) - (Number(r.credit) || 0),
      tx: { id: tx.id, date: tx.date, name: tx.name, memo: tx.memo },
    });
  }
  return out;
}
