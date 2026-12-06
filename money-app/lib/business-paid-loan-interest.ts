/**
 * Interest on a PERSONAL loan that the business pays (SoFi, see
 * lib/loan-split-config.ts), read back out of the business books.
 *
 * The lender's interest never reaches the personal ledger — the payment leaves
 * Montier ••4192 and is split there into principal + a business share + a
 * personal share. Without this, /personal fell back to a rate × balance
 * estimate for the loan every month even though the real figure was booked.
 *
 * A payment is recognised by having a debit on EVERY interest slice account of
 * its config: "Business loan interest" alone is shared with Kinecta and AMPAC,
 * but the personal-share distribution account is unique to the loan.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { CONFIGURED_LOAN_SPLITS } from "@/lib/loan-split-config";
import type { MatchedInterestTx } from "@/lib/period-interest";

type LineRow = {
  transaction_id: string;
  account_id: string;
  classification: string | null;
  debit: number | string | null;
  business_transactions: { date: string } | { date: string }[] | null;
};

/**
 * One booked payment's interest, tied to the personal debt account.
 * `businessExpense` is the part booked as a business EXPENSE (the deductible
 * share); the rest went to a distribution, which no expense total sees. A view
 * that already counts the business's expenses (/global) adds only the rest.
 */
export type BusinessPaidLoanInterest = MatchedInterestTx & { businessExpense: number };

export async function loadBusinessPaidLoanInterest(
  supabase: SupabaseClient,
  userId: string,
): Promise<BusinessPaidLoanInterest[]> {
  const sliceAccountIds = [...new Set(CONFIGURED_LOAN_SPLITS.flatMap((c) => c.interest.map((s) => s.accountId)))];
  if (sliceAccountIds.length === 0) return [];
  const earliest = CONFIGURED_LOAN_SPLITS.map((c) => c.paymentsSince).sort()[0];

  const { data, error } = await fetchAllRows<LineRow>((from, to) =>
    supabase
      .from("business_transaction_lines")
      .select("transaction_id, account_id, classification, debit, business_transactions!inner(date)")
      .eq("user_id", userId)
      .in("account_id", sliceAccountIds)
      .gt("debit", 0)
      .gte("business_transactions.date", earliest)
      .order("id")
      .range(from, to),
  );
  if (error) return [];

  const byTx = new Map<string, { date: string; debits: Map<string, number>; expensed: Map<string, number> }>();
  for (const r of data) {
    const parent = Array.isArray(r.business_transactions) ? r.business_transactions[0] : r.business_transactions;
    if (!parent?.date) continue;
    const entry = byTx.get(r.transaction_id) ?? { date: parent.date, debits: new Map<string, number>(), expensed: new Map<string, number>() };
    entry.debits.set(r.account_id, (entry.debits.get(r.account_id) ?? 0) + Number(r.debit ?? 0));
    if (r.classification === "expense") entry.expensed.set(r.account_id, (entry.expensed.get(r.account_id) ?? 0) + Number(r.debit ?? 0));
    byTx.set(r.transaction_id, entry);
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const out: BusinessPaidLoanInterest[] = [];
  for (const { date, debits, expensed } of byTx.values()) {
    for (const cfg of CONFIGURED_LOAN_SPLITS) {
      if (date < cfg.paymentsSince) continue;
      if (!cfg.interest.every((s) => debits.has(s.accountId))) continue;
      const amount = round(cfg.interest.reduce((s, sl) => s + (debits.get(sl.accountId) ?? 0), 0));
      const businessExpense = round(cfg.interest.reduce((s, sl) => s + (expensed.get(sl.accountId) ?? 0), 0));
      if (amount > 0) out.push({ accountId: cfg.personalDebtAccountId, date, amount, businessExpense: Math.min(businessExpense, amount) });
      break;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
