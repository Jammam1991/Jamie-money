// Surface interest charged on each debt account from Plaid/CSV-imported transactions.
//
// The Debt page reads from `debt_accounts` + `debt_history`. Manual entry and
// the "Import Simplifi" seed populate `debt_accounts` (balance) but leave
// `debt_history.interest_charged = 0`, so YTD / lifetime interest cards render
// as $0 even when Plaid has real interest charges synced.
//
// This helper scans the `transactions` table for interest-like rows (payee or
// category mentions "interest" or "finance charge"), matches them to a
// DebtAccount, and returns synthesized monthly history rows the page merges
// into its totals.
//
// Matching strategy (in priority order):
//   1. UUID match — transactions.plaid_account_id is a UUID (plaid_accounts.id).
//      If a debt account stores the same UUID, it matches directly.
//   2. Plaid-text-ID bridge — many debt accounts store the Plaid text ID
//      (e.g. "z4V1OJrM70H...") instead of the UUID. We load plaid_accounts
//      once and build a UUID → DebtAccount bridge so these still match.
//   3. Name fallback — normalize both sides (strip ®/™, lowercase) and compare
//      the transaction's account name to the debt account name.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtAccount } from "@/lib/debt";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

const INTEREST_REGEX = /\b(interest|finance\s*charge)\b/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CsvInterestRow = {
  account_id: string;
  date: string;
  /**
   * Always null — these rows are synthesized from interest transactions and
   * carry no balance reading. It used to be 0, which the trend builders read
   * as "this account owed nothing this month" and used to wipe out the real
   * running balance. See TrendRow in lib/debt.ts.
   */
  balance: null;
  interest_charged: number;
};

type TxnRow = {
  account: string | null;
  payee: string | null;
  category: string | null;
  amount: number | string | null;
  date: string;
  plaid_account_id?: string | null;
};

/** Strip ®, ™, © and collapse whitespace for looser name matching. */
function normalize(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase().replace(/[®™©]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Is this transaction interest paid? The category is read without its
 * "Debt & Interest" parent — that names the group every debt payment sits in,
 * not the money — so "Debt & Interest:Loan Principal" (principal paid) and a
 * bare "Debt & Interest" payment to some other lender no longer count, while
 * "…:Loan Interest" and "Fees & Charges:Finance Charge" still do.
 */
export function isInterestTxn(t: { payee: string | null; category: string | null }): boolean {
  const category = t.category ?? "";
  if (/\bprincipal\b/i.test(category)) return false;
  return (
    INTEREST_REGEX.test(t.payee ?? "") ||
    INTEREST_REGEX.test(category.replace(/debt\s*&\s*interest/gi, ""))
  );
}

/**
 * "Debt & Interest:Loan Interest:Fathers Loan" names the loan the interest was
 * paid on, whichever account the payment went out of — an Amex Send to Dad is
 * Fathers Loan interest, not Amex interest.
 */
function lenderInCategory(category: string | null): string | null {
  const parts = (category ?? "").split(":").map((p) => p.trim());
  if (parts.length < 3 || !/^debt\s*&\s*interest$/i.test(parts[0]) || !INTEREST_REGEX.test(parts[1])) {
    return null;
  }
  return parts.slice(2).join(":");
}

export async function loadCsvDebtInterest(
  supabase: SupabaseClient,
  userId: string,
  accounts: Array<Pick<DebtAccount, "id" | "name" | "plaid_account_id">>,
): Promise<CsvInterestRow[]> {
  if (accounts.length === 0) return [];

  // ── Build lookup maps ────────────────────────────────────────────────────────

  type Acct = (typeof accounts)[number];
  // Map 1: normalized name → DebtAccount
  const byName = new Map<string, Acct>();
  // Map 2: UUID (as used in transactions.plaid_account_id) → DebtAccount
  const byUuid = new Map<string, Acct>();

  // Plaid text IDs (non-UUID) that need bridging via plaid_accounts table
  const textIds: string[] = [];

  for (const a of accounts) {
    byName.set(normalize(a.name), a);
    if (!a.plaid_account_id) continue;
    if (UUID_RE.test(a.plaid_account_id)) {
      byUuid.set(a.plaid_account_id, a);
    } else {
      textIds.push(a.plaid_account_id);
    }
  }

  // ── Fetch the Plaid bridge and the transactions together ─────────────────────

  const [{ data: plaidAccts }, { data: txns }, { data: trackingAccts }] = await Promise.all([
    // Bridge Plaid text IDs → UUIDs so we can match against transactions
    textIds.length > 0
      ? supabase
          .from("plaid_accounts")
          .select("id, plaid_account_id")
          .in("plaid_account_id", textIds)
      : Promise.resolve({ data: null }),
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("account, payee, category, amount, date, plaid_account_id")
        .eq("user_id", userId)
        .eq("exclusion", false)
        // A loose pre-filter (every row isInterestTxn can accept matches it) so
        // this reads ~1,400 rows instead of the whole transactions table.
        .or("payee.ilike.%interest%,category.ilike.%interest%,payee.ilike.%finance%charge%,category.ilike.%finance%charge%")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    // Interest-tracking accounts (Jamie's Taycan loan) store each interest
    // charge POSITIVE on purpose — see the sign note below.
    supabase
      .from("plaid_accounts")
      .select("id")
      .eq("user_id", userId)
      .eq("type", "other")
      .eq("subtype", "interest_tracking"),
  ]);
  const trackingAcctIds = new Set((trackingAccts ?? []).map((a) => String(a.id)));

  for (const pa of plaidAccts ?? []) {
    const debtAcct = accounts.find((a) => a.plaid_account_id === pa.plaid_account_id);
    if (debtAcct) byUuid.set(String(pa.id), debtAcct);
  }

  const rows = (txns as TxnRow[] | null) ?? [];
  if (rows.length === 0) return [];

  // ── Match and aggregate per (debt account, year-month) ───────────────────────

  const monthly = new Map<string, { date: string; interest_charged: number }>();

  for (const t of rows) {
    if (!isInterestTxn(t)) continue;

    const lender = lenderInCategory(t.category);
    const acct = lender
      ? byName.get(normalize(lender)) ?? null
      : (t.plaid_account_id ? byUuid.get(t.plaid_account_id) : null) ??
        byName.get(normalize(t.account)) ??
        null;

    if (!acct) continue;

    // App convention: the `transactions` table stores NEGATED Plaid amounts —
    // negative = money out (interest charges), positive = money in (refunds).
    // Negating nets the month: a charge adds, a refund/credit subtracts.
    //
    // Interest-tracking accounts are the exception: their rows are stored
    // positive so the account reads as "interest paid to date", and every one
    // is interest paid. Negating them counted each charge as a refund, so they
    // LOWERED the interest tiles. The overview pages flip them the same way.
    const raw = Number(t.amount ?? 0);
    if (!Number.isFinite(raw)) continue;
    const isTracking = t.plaid_account_id != null && trackingAcctIds.has(String(t.plaid_account_id));
    const amt = isTracking ? Math.abs(raw) : -raw;

    const month = t.date.slice(0, 7);
    const key = `${acct.id}|${month}`;
    const prev = monthly.get(key);
    if (prev) {
      prev.interest_charged += amt;
    } else {
      monthly.set(key, { date: `${month}-01`, interest_charged: amt });
    }
  }

  const out: CsvInterestRow[] = [];
  for (const [key, m] of monthly) {
    if (m.interest_charged === 0) continue;
    const accountId = key.split("|")[0];
    out.push({
      account_id: accountId,
      date: m.date,
      balance: null,
      interest_charged: m.interest_charged,
    });
  }
  return out;
}
