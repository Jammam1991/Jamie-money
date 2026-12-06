// Saving AI-categorized statement lines: one copy for the single-statement
// screen (components/StatementCategorize.tsx) and the batch screen
// (components/StatementBatchProcessor.tsx). The batch copy had fallen behind:
// it matched a line to a same-amount charge on ANY card (and re-labelled it),
// and dropped a second identical line.
//
// For each line:
//  - Look for an existing row on this card (or with no card at all — old CSV
//    and manual imports) within a day, for the same amount. Each existing row
//    can be claimed by ONE line only, so two $13.00 lines don't both land on
//    the one $13.00 row while the second charge is never added.
//  - Found: set its category. Not found: add the line as a new row, with a
//    ":1", ":2" suffix on repeats so ON CONFLICT doesn't drop a real twin.

import type { SupabaseClient } from "@supabase/supabase-js";
import { statementSourceHash } from "@/lib/dedup";

export type StatementLineToApply = {
  date: string;
  payee: string;
  amount: number;
  category: string;
};

export type StatementAccount = {
  /** Account name new rows are saved under; null means "don't add new rows". */
  name: string | null;
  /** plaid_accounts id new rows are tied to. */
  id: string | null;
  /** Every plaid_accounts id for this card (a card can be linked twice). */
  ids: string[];
};

export type StatementApplyResult = {
  updated: number;
  inserted: number;
  failed: number;
  firstError: string | null;
};

function shiftISO(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export async function applyStatementCategories(
  supabase: SupabaseClient,
  userId: string,
  lines: StatementLineToApply[],
  account: StatementAccount,
): Promise<StatementApplyResult> {
  const out: StatementApplyResult = { updated: 0, inserted: 0, failed: 0, firstError: null };
  const claimed = new Set<string>();
  const occSeen = new Map<string, number>();
  const fail = (msg: string) => {
    out.failed++;
    out.firstError ??= msg;
  };

  for (const r of lines) {
    let matchQ = supabase
      .from("transactions")
      .select("id")
      .eq("user_id", userId)
      .gte("date", shiftISO(r.date, -1))
      .lte("date", shiftISO(r.date, 1))
      .filter("amount", "eq", r.amount);
    if (account.ids.length > 0) {
      // This card's rows, or rows with no card (pre-Plaid imports) — never
      // another card's.
      matchQ = matchQ.or(`plaid_account_id.is.null,plaid_account_id.in.(${account.ids.join(",")})`);
    }
    const { data: candidates, error: findErr } = await matchQ
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .limit(10);
    if (findErr) {
      fail(findErr.message);
      continue;
    }
    const match = (candidates ?? []).find((c) => !claimed.has(String(c.id)));

    if (match) {
      claimed.add(String(match.id));
      const { error } = await supabase
        .from("transactions")
        .update({ category: r.category })
        .eq("id", match.id)
        .eq("user_id", userId);
      if (error) fail(error.message);
      else out.updated++;
      continue;
    }

    if (!account.name) continue;
    const baseHash = statementSourceHash(account.name, r.date, r.amount);
    const occ = occSeen.get(baseHash) ?? 0;
    occSeen.set(baseHash, occ + 1);
    const { error } = await supabase.from("transactions").upsert(
      {
        user_id: userId,
        date: r.date,
        payee: r.payee,
        amount: r.amount,
        category: r.category,
        account: account.name,
        plaid_account_id: account.id,
        status: "Cleared",
        source_hash: occ === 0 ? baseHash : `${baseHash}:${occ}`,
      },
      { onConflict: "user_id,source_hash", ignoreDuplicates: true },
    );
    if (error) fail(error.message);
    else out.inserted++;
  }
  return out;
}
