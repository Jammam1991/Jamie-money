"use server";

import { createClient } from "@/lib/supabase/server";
import { sumDebtInterest } from "@/lib/debt";
import { loadCsvDebtInterest } from "@/lib/debt-csv-interest";
import { getReportCreditLimits } from "@/lib/credit-report-limits";

export type DebtSummaryData = {
  totalInterestPaid: number;
  totalPaid: number;
  lastPayment: { date: string; amount: number } | null;
  creditLimit: number | null;
  availableBalance: number | null;
};

export async function getDebtSummaryData(
  accountId: string,
): Promise<DebtSummaryData> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const empty: DebtSummaryData = {
    totalInterestPaid: 0,
    totalPaid: 0,
    lastPayment: null,
    creditLimit: null,
    availableBalance: null,
  };
  if (!user) return empty;

  const { data: acct } = await supabase
    .from("debt_accounts")
    .select("id, name, type, balance, scope, plaid_account_id")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();
  if (!acct) return empty;

  const [{ data: history }, plaidRes, csvInterest, { data: allDebts }] = await Promise.all([
    supabase
      .from("debt_history")
      .select("date, payment_made, interest_charged, note")
      .eq("account_id", accountId)
      .eq("user_id", user.id)
      .order("date", { ascending: false }),
    acct.plaid_account_id
      ? supabase
          .from("plaid_accounts")
          .select("current_balance, available_balance, credit_limit")
          .eq("plaid_account_id", acct.plaid_account_id)
          .eq("user_id", user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    loadCsvDebtInterest(supabase, user.id, [
      { id: accountId, name: String(acct.name ?? ""), plaid_account_id: acct.plaid_account_id ?? null },
    ]),
    // Every open debt, not just this one: two report lines from the same
    // lender are told apart by which debt's balance each sits closest to.
    supabase
      .from("debt_accounts")
      .select("id, name, type, balance, scope")
      .eq("user_id", user.id)
      .is("closed_at", null),
  ]);

  let totalPaid = 0;
  let lastPayment: { date: string; amount: number } | null = null;
  for (const h of history ?? []) {
    const payment = Number(h.payment_made ?? 0);
    totalPaid += payment;
    if (!lastPayment && payment > 0) {
      lastPayment = { date: String(h.date), amount: payment };
    }
  }

  // The same figure the debt page's "Interest (lifetime)" breakdown shows for
  // this account: a statement's year-to-date row is read with MAX, not added.
  const interest = sumDebtInterest(
    (history ?? []).map((h) => ({
      account_id: accountId,
      date: String(h.date),
      balance: null,
      interest_charged: Number(h.interest_charged ?? 0),
      note: (h.note as string | null) ?? null,
    })),
    csvInterest,
    "",
  );
  const totalInterestPaid = Math.max(0, interest.lifetime);

  // The bank's own limit first. Rebuilding it as balance + available broke on
  // any line reporting a $0 current balance (PenFed: a "$450 limit", 4,343%
  // used) and on pending holds; the credit report fills in where Plaid has none.
  let creditLimit: number | null = null;
  let availableBalance: number | null = null;
  const p = plaidRes?.data as
    | { current_balance: number | null; available_balance: number | null; credit_limit: number | null }
    | null
    | undefined;
  const plaidLimit = p?.credit_limit != null ? Number(p.credit_limit) : null;
  if (plaidLimit != null && plaidLimit > 0) {
    creditLimit = plaidLimit;
  } else {
    const reportLimits = await getReportCreditLimits(
      supabase,
      user.id,
      [...(allDebts ?? []).filter((d) => String(d.id) !== accountId), acct].map((d) => ({
        id: String(d.id),
        name: (d.name as string | null) ?? null,
        type: (d.type as string | null) ?? null,
        balance: d.balance != null ? Number(d.balance) : null,
        scope: (d.scope as string | null) ?? null,
      })),
    );
    creditLimit = reportLimits.get(accountId)?.limit ?? null;
  }
  if (p) {
    const cur = p.current_balance != null ? Math.abs(Number(p.current_balance)) : null;
    const avail = p.available_balance != null ? Number(p.available_balance) : null;
    availableBalance = avail;
    if (creditLimit == null && cur != null && cur > 0 && avail != null) {
      creditLimit = cur + avail;
    }
  }

  return {
    totalInterestPaid,
    totalPaid,
    lastPayment,
    creditLimit,
    availableBalance,
  };
}
