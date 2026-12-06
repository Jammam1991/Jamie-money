// Business loans whose real balance lives in the ledger, not in `debt_accounts`.
//
// Most business debts are Plaid-linked and refresh on their own. Two are not —
// the AmPac SBA loan and PACE — so their `debt_accounts.balance` is only ever
// as fresh as the last time someone typed it in. In August 2026 that meant:
//
//   AmPac  stored $41,739.65  ledger $41,228.50  (stale by one payment)
//   PACE   stored $4,861.00   ledger  $2,433.44  (stale by ~10 payments)
//
// Both loans ARE booked correctly in the double-entry ledger — every monthly
// payment splits principal against the liability — so the ledger is the live
// figure and the stored balance is a stale copy of it.
//
// Rather than patch the forty-odd places that read `debt_accounts`, the sync
// below writes the ledger figure back to the stored balance. Callers that
// render a balance in the same request also apply the override in memory, so
// the page they're building is right even on the very first load.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "./supabase/fetch-all";

/**
 * Manual business loans mapped to the liability account that tracks them.
 *
 * `match` is tested against `debt_accounts.name`, which is typed by hand and
 * has drifted from the ledger's spelling ("Ampac Sba Loan" vs "AmPac SBA
 * Loan"), so the match is deliberately loose while `ledgerPath` is exact.
 * Plaid-linked rows are never touched — their feed is already the live source.
 */
export const LEDGER_BACKED_BUSINESS_DEBTS: {
  match: RegExp;
  ledgerPath: string;
}[] = [
  { match: /ampac/i, ledgerPath: "AmPac SBA Loan" },
  { match: /^pace\b|pacefinance/i, ledgerPath: "PACEFINANCE" },
];

/** Net owed per ledger path: credits (drawn) minus debits (repaid). */
export async function loadLedgerBusinessDebtBalances(
  supabase: SupabaseClient,
  userId: string,
): Promise<Map<string, number>> {
  const balances = new Map<string, number>();

  // Paged for the same reason as due-to-chris: past 1,000 lines PostgREST
  // truncates without erroring, and a truncated loan reads as paid down. Every
  // loan's read goes out at once — they share nothing.
  const reads = await Promise.all(
    LEDGER_BACKED_BUSINESS_DEBTS.map(({ ledgerPath }) =>
      fetchAllRows<{ debit: number | null; credit: number | null }>((from, to) =>
        supabase
          .from("business_transaction_lines")
          .select("debit, credit")
          .eq("user_id", userId)
          .like("account_path", `${ledgerPath}%`)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ),
  );

  for (let i = 0; i < LEDGER_BACKED_BUSINESS_DEBTS.length; i++) {
    const { ledgerPath } = LEDGER_BACKED_BUSINESS_DEBTS[i]!;
    const { data, error } = reads[i]!;
    if (error) continue;

    let owed = 0;
    for (const line of data) {
      owed += Number(line.credit ?? 0) - Number(line.debit ?? 0);
    }

    // Only publish a path the ledger actually knows about. A loan with no lines
    // yet would otherwise read as $0 owed and wipe a real stored balance.
    if (owed > 0) balances.set(ledgerPath, owed);
  }

  return balances;
}

/** The ledger balance for a debt account name, or null if it isn't ledger-backed. */
export function ledgerBalanceFor(
  name: string,
  balances: Map<string, number>,
): number | null {
  for (const { match, ledgerPath } of LEDGER_BACKED_BUSINESS_DEBTS) {
    if (!match.test(name)) continue;
    const owed = balances.get(ledgerPath);
    if (owed != null) return owed;
  }
  return null;
}

/**
 * Swap in ledger balances on already-fetched rows. Returns new objects — the
 * caller's array is often reused for totals and charts, and mutating it in
 * place made the same row read differently depending on call order.
 *
 * Rows carrying a `scope` are only touched when it is `business`. The global
 * debt view mixes every scope into one array, and the name patterns above are
 * loose enough that a personal account could collide with one.
 */
export function applyLedgerBusinessDebtBalances<
  T extends { name: string; balance: number | null; scope?: string },
>(accounts: T[], balances: Map<string, number>): T[] {
  if (!balances.size) return accounts;
  return accounts.map((a) => {
    if (a.scope != null && a.scope !== "business") return a;
    const owed = ledgerBalanceFor(a.name, balances);
    return owed == null ? a : { ...a, balance: owed };
  });
}

/**
 * Write the ledger figure back to `debt_accounts` so the readers that don't
 * apply the override in memory — the sidebar, exports, the refinance analyzer —
 * converge too.
 *
 * Fire-and-forget by design: this is a cache refresh, and a debt page that
 * renders correct numbers should not fail because the write-back did.
 */
export async function syncLedgerBackedBusinessDebts(
  supabase: SupabaseClient,
  userId: string,
  balances: Map<string, number>,
): Promise<void> {
  if (!balances.size) return;

  const { data, error } = await supabase
    .from("debt_accounts")
    .select("id, name, balance, plaid_account_id")
    .eq("user_id", userId)
    .eq("scope", "business")
    // A closed (paid off / forgiven) debt keeps its zero; the ledger can still
    // carry an old figure for it and must not write that back.
    .is("closed_at", null);
  if (error || !data) return;

  for (const row of data) {
    // A row Plaid owns is already live; overwriting it from the ledger would
    // fight the feed on every sync.
    if (row.plaid_account_id && !row.plaid_account_id.startsWith("manual:")) {
      continue;
    }
    const owed = ledgerBalanceFor(row.name, balances);
    if (owed == null) continue;
    // Cents-level churn on every page load would rewrite `updated_at` forever
    // and make the row look freshly edited when nothing changed.
    if (Math.abs(Number(row.balance ?? 0) - owed) < 0.01) continue;

    await supabase
      .from("debt_accounts")
      .update({ balance: owed })
      .eq("id", row.id)
      .eq("user_id", userId);
  }
}

/** A synthetic `debt_history`-shaped row derived from the ledger. */
export type LedgerDebtHistoryRow = {
  account_id: string;
  date: string;
  balance: number;
  interest_charged: number;
  // Kept null rather than tagged: `walkTrendMonths` drops `__ytd_snapshot__`
  // rows by note, and these are ordinary balance readings that belong in the
  // series. Present at all so the row is assignable to the trend-row shape
  // the debt pages build from `debt_history`.
  note: string | null;
};

/**
 * Month-by-month balances for the ledger-backed loans, in `debt_history` shape.
 *
 * AmPac and PACE have never had a single `debt_history` row, so every debt
 * trend chart silently dropped them: the Boxing RX card's headline read
 * $50,795 while its own chart topped out at $25,271, because only the three
 * cards with recorded balances were being summed. The ledger, however, has
 * every draw and every principal payment dated, so the real amortization
 * curve can be replayed from it — this is recorded history, not an estimate,
 * and its final point lands exactly on `loadLedgerBusinessDebtBalances()`.
 *
 * `existing` is the already-fetched `debt_history` set. Any month that has a
 * real row for the same account wins, so a future backfill takes precedence
 * over the replay rather than double-posting alongside it.
 */
export async function loadLedgerBusinessDebtHistory(
  supabase: SupabaseClient,
  userId: string,
  accounts: { id: string; name: string; scope?: string }[],
  existing: { account_id: unknown; date: unknown }[] = [],
): Promise<LedgerDebtHistoryRow[]> {
  if (accounts.length === 0) return [];

  const alreadyRecorded = new Set(
    existing.map((h) => `${String(h.account_id)}|${String(h.date).slice(0, 7)}`),
  );
  const out: LedgerDebtHistoryRow[] = [];

  const matched = LEDGER_BACKED_BUSINESS_DEBTS.map(({ match, ledgerPath }) => ({
    ledgerPath,
    account: accounts.find(
      (a) => (a.scope == null || a.scope === "business") && match.test(a.name),
    ),
  }));

  const reads = await Promise.all(
    matched.map(({ ledgerPath, account }) =>
      account
        ? fetchAllRows<Record<string, unknown>>((from, to) =>
            supabase
              .from("business_transaction_lines")
              .select("debit, credit, business_transactions!inner(date)")
              .eq("user_id", userId)
              .like("account_path", `${ledgerPath}%`)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : Promise.resolve(null),
    ),
  );

  for (let i = 0; i < matched.length; i++) {
    const account = matched[i]!.account;
    const read = reads[i];
    if (!account || !read || read.error) continue;
    const lines = read.data;

    // (month → {delta, lastDate}). Dated off the parent transaction: the lines
    // table has no date of its own, which is exactly the mistake that made the
    // contributions card read $0.
    const byMonth = new Map<string, { delta: number; lastDate: string }>();

    for (const line of lines) {
      const parent = line.business_transactions as
        | { date?: string }
        | { date?: string }[]
        | null;
      const date = String(
        (Array.isArray(parent) ? parent[0]?.date : parent?.date) ?? "",
      );
      if (date.length < 7) continue;
      const month = date.slice(0, 7);
      const prev = byMonth.get(month);
      const delta = Number(line.credit ?? 0) - Number(line.debit ?? 0);
      byMonth.set(month, {
        delta: (prev?.delta ?? 0) + delta,
        lastDate: prev && prev.lastDate > date ? prev.lastDate : date,
      });
    }

    if (byMonth.size === 0) continue;

    let running = 0;
    for (const month of [...byMonth.keys()].sort()) {
      const entry = byMonth.get(month)!;
      running += entry.delta;
      // A loan that replays to zero or below means the mapping is wrong (a
      // repayment booked without its matching draw). Publishing that would
      // wipe real debt off the chart, so drop the whole series instead.
      if (running <= 0) {
        running = NaN;
        break;
      }
      if (alreadyRecorded.has(`${account.id}|${month}`)) continue;
      out.push({
        account_id: account.id,
        date: entry.lastDate,
        balance: running,
        interest_charged: 0,
        note: null,
      });
    }
    if (Number.isNaN(running)) {
      // Discard everything this loan contributed.
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].account_id === account.id) out.splice(i, 1);
      }
    }
  }

  return out;
}
