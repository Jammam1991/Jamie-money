// Synthesize DebtAccount + monthly history rows from QuickBooks-imported data.
// The QBO importer writes to `business_accounts` / `business_transactions` /
// `business_transaction_lines`. The Debt UI reads from `debt_accounts` /
// `debt_history`. This module bridges the two so liabilities imported from
// QuickBooks show up on the Business Debt page (balance, interest YTD, etc.)
// without needing a DB migration or duplicate writes.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtAccount, DebtType } from "@/lib/debt";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export const QBO_DEBT_ID_PREFIX = "qbo:";

export type QboHistoryRow = {
  account_id: string;
  date: string;
  balance: number;
  interest_charged: number;
};

type LineJoined = {
  account_path: string;
  classification: string;
  debit: number | string | null;
  credit: number | string | null;
  transaction_id: string;
  business_transactions:
    | { date: string }
    | { date: string }[]
    | null;
};

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function txDate(tx: LineJoined["business_transactions"]): string | null {
  if (!tx) return null;
  if (Array.isArray(tx)) return tx[0]?.date ?? null;
  return tx.date ?? null;
}

// QBO account_path → DebtType. We can only guess from the path string since
// the QBO importer doesn't preserve a fine-grained debt sub-type.
function pickDebtType(path: string): DebtType {
  const p = path.toLowerCase();
  if (/(credit card|amex|visa|mastercard|discover)/.test(p)) return "credit_card";
  if (/(mortgage)/.test(p)) return "mortgage";
  if (/(auto|car loan|vehicle)/.test(p)) return "auto_loan";
  if (/(student)/.test(p)) return "student_loan";
  if (/(line of credit|loc|heloc)/.test(p)) return "line_of_credit";
  if (/(loan|note payable|sba|personal)/.test(p)) return "personal_loan";
  return "other";
}

// Identify an interest-expense line. QuickBooks bills interest with a journal
// entry like { Dr Interest Expense $X / Cr <liability> $X }, so we look at
// expense lines whose path or leaf contains the word "interest".
function isInterestExpenseLine(path: string, classification: string): boolean {
  if (classification !== "expense" && classification !== "cogs" && classification !== "other") {
    return false;
  }
  return /\binterest\b/i.test(path);
}

export async function loadQboBusinessDebt(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ accounts: DebtAccount[]; history: QboHistoryRow[] }> {
  // 1. Liability accounts from the imported chart of accounts.
  // is_active = false means the account has been marked forgiven/excluded.
  const { data: liabRows } = await supabase
    .from("business_accounts")
    .select("name, path")
    .eq("user_id", userId)
    .eq("classification", "liability")
    .eq("is_active", true);

  if (!liabRows || liabRows.length === 0) return { accounts: [], history: [] };

  const liabilityPaths = new Set<string>(liabRows.map((r) => String(r.path)));

  // Only include leaf accounts that actually appear on a transaction line, so
  // we don't render synthetic parent-only nodes ("Credit Cards") that have no
  // movement of their own.
  const { data: linesRaw } = await fetchAllRows((from, to) =>
    supabase
      .from("business_transaction_lines")
      .select(
        "account_path, classification, debit, credit, transaction_id, business_transactions!inner(date)",
      )
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .range(from, to),
  );

  const lines = (linesRaw as unknown as LineJoined[]) ?? [];
  if (lines.length === 0) return { accounts: [], history: [] };

  // Index lines by transaction so we can detect interest-paired entries.
  const byTx = new Map<string, LineJoined[]>();
  for (const l of lines) {
    const arr = byTx.get(l.transaction_id) ?? [];
    arr.push(l);
    byTx.set(l.transaction_id, arr);
  }

  // For each (account_path, year-month), accumulate cumulative balance and
  // interest charged that month. We process in date order so the cumulative
  // running balance is correct.
  type AccountState = {
    name: string;
    path: string;
    cumBalance: number; // running balance after each line
    months: Map<string, { lastBalance: number; interest: number }>;
  };
  const accounts = new Map<string, AccountState>();

  // Seed from chart of accounts so we know the display name even if every
  // transaction reference is a child path.
  for (const r of liabRows) {
    const path = String(r.path);
    accounts.set(path, {
      name: String(r.name ?? path.split(":").pop() ?? path),
      path,
      cumBalance: 0,
      months: new Map(),
    });
  }

  const sortedLines = [...lines].sort((a, b) => {
    const da = txDate(a.business_transactions) ?? "";
    const db = txDate(b.business_transactions) ?? "";
    return da.localeCompare(db);
  });

  for (const l of sortedLines) {
    if (!liabilityPaths.has(l.account_path)) continue;
    const date = txDate(l.business_transactions);
    if (!date) continue;
    const month = date.slice(0, 7);

    const acct = accounts.get(l.account_path);
    if (!acct) continue;

    const debit = num(l.debit);
    const credit = num(l.credit);
    // Liability normal balance is credit. Increase on credit, decrease on debit.
    acct.cumBalance += credit - debit;

    // Was this an interest charge on this liability? Detect by checking if
    // the same transaction has an interest-expense line.
    let interestPortion = 0;
    if (credit > 0) {
      const siblings = byTx.get(l.transaction_id) ?? [];
      const hasInterestSibling = siblings.some((s) =>
        isInterestExpenseLine(s.account_path, s.classification),
      );
      if (hasInterestSibling) interestPortion = credit;
    }

    const ms = acct.months.get(month) ?? { lastBalance: 0, interest: 0 };
    ms.lastBalance = acct.cumBalance;
    ms.interest += interestPortion;
    acct.months.set(month, ms);
  }

  // Build DebtAccount and history outputs. Drop liability accounts that never
  // moved (no lines) — those are typically parent rollups in the COA.
  const outAccounts: DebtAccount[] = [];
  const outHistory: QboHistoryRow[] = [];

  for (const acct of accounts.values()) {
    if (acct.months.size === 0) continue;
    const id = QBO_DEBT_ID_PREFIX + acct.path;
    outAccounts.push({
      id,
      scope: "business",
      type: pickDebtType(acct.path),
      name: acct.name,
      balance: acct.cumBalance,
      interest_rate: 0,
      rate_type: "fixed",
      intro_rate: null,
      intro_rate_expires: null,
      min_monthly_payment: 0,
      opened_date: null,
      notes: "Imported from QuickBooks",
      plaid_account_id: null,
      section: null,
      credit_report_day: null,
      term_months: null,
      closed_at: null,
    });

    for (const [month, m] of acct.months) {
      outHistory.push({
        account_id: id,
        date: `${month}-01`,
        balance: m.lastBalance,
        interest_charged: m.interest,
      });
    }
  }

  return { accounts: outAccounts, history: outHistory };
}
