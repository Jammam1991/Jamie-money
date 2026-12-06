/**
 * The "S" switch on the Debt Added card: with severance off, what would debt
 * have done?
 *
 * lib/severance.ts drops the severance deposit from every cash-flow figure,
 * but Debt Added reads real balances, and those balances already have the
 * severance in them. $67,248.70 landed in BOA 5788 on 11/06/2026, and about
 * $44,380 of it went straight to the Kinecta and KeyBank lines, Amex, Barclays
 * and Citi. Left alone, the card read "debt fell $38,864" under "No
 * severance": a paydown the severance paid for. (Chris, 2026-11-23: "Shouldn't
 * this be much less if it's not included the severance".)
 *
 * So with the switch on, those payments go back on the balances as if they
 * never happened (buildDebtAdded's `addBack`). A payment counts as paid by the
 * severance when:
 *   - it left an account a severance deposit landed in, on or after that day;
 *   - its other leg is a credit on a debt account's own Plaid feed: same
 *     amount, within 5 days. Matched by the money, not the category name,
 *     which rarely matches the debt account ("KeyBank LOC" on the bank side,
 *     "Key Bank Preferred LOC" on the debt);
 *   - there is severance left to cover it. Payments are taken oldest first
 *     and stop once they add up to the deposits.
 *
 * It's an estimate: money is fungible, and a routine card payment from that
 * account after the deposit counts against the severance until it runs out.
 * The card says how much it put back, so the figure is never silent about it.
 *
 * Putting the debt payments back is only half of it. Whatever else the
 * severance paid for — rent, the car, a card payment the card's own feed
 * hasn't shown yet — still happened, and without the severance it would have
 * overdrawn the account. So the account the deposit landed in comes back too,
 * as a cash source (DebtAddedCashSource): its balance and postings, from which
 * the engine works out how far it would have run short. In November 2026 that
 * was ~$3,500 on BOA 5788 that the card used to drop, leaving "debt added"
 * $6,448 under a $15,195 shortfall.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtAddedAddBack, DebtAddedCashSource } from "@/lib/debt-added";
import { isSeveranceRow } from "@/lib/severance";

/** Same window resolveTransferPairs / card-payment-source use for a bank↔card pair. */
const PAIR_WINDOW_DAYS = 5;
/** Oldest-first rows per query. Ten months or more of one account's outflows. */
const ROW_LIMIT = 1000;

export type SeveranceDeposit = {
  date: string;
  amount: number;
  account: string | null;
  /** transactions.plaid_account_id, i.e. plaid_accounts.id (a uuid). */
  plaid_account_id: string | null;
};

export type SeveranceOutflow = {
  id: string;
  date: string;
  /** Negative: money leaving the account. */
  amount: number;
  account: string | null;
  plaid_account_id: string | null;
};

export type SeveranceDebtCredit = {
  id: string;
  date: string;
  /** Positive: a payment landing on the debt account. */
  amount: number;
  plaid_account_id: string;
};

const dayNumber = (iso: string) => Math.round(new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime() / 86400000);

/**
 * The severance-funded debt payments, one per matched payment, dated on the
 * debt account's side (the day its balance dropped). Pure, so it can be
 * tested without a database.
 *
 * `debtIdByFeed` maps a plaid_accounts.id to the debt_accounts.id it feeds.
 */
export function matchSeveranceDebtPayments({
  deposits,
  outflows,
  credits,
  debtIdByFeed,
}: {
  deposits: SeveranceDeposit[];
  outflows: SeveranceOutflow[];
  credits: SeveranceDebtCredit[];
  debtIdByFeed: Map<string, string>;
}): DebtAddedAddBack[] {
  if (deposits.length === 0) return [];

  const sameAccount = (o: SeveranceOutflow, d: SeveranceDeposit) =>
    d.plaid_account_id ? o.plaid_account_id === d.plaid_account_id : !!d.account && o.account === d.account;
  // Severance available by a given day: every deposit that had landed by then.
  const poolBy = (date: string) =>
    deposits.reduce((s, d) => (d.date <= date ? s + d.amount : s), 0);

  const ordered = [...outflows].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
  const usedCredits = new Set<string>();
  const out: DebtAddedAddBack[] = [];
  let used = 0;

  for (const o of ordered) {
    if (!(o.amount < 0)) continue;
    if (!deposits.some((d) => sameAccount(o, d) && o.date >= d.date)) continue;
    const available = poolBy(o.date) - used;
    if (available < 0.01) continue;

    const paid = -o.amount;
    const day = dayNumber(o.date);
    let best: SeveranceDebtCredit | null = null;
    let bestGap = Infinity;
    for (const c of credits) {
      if (usedCredits.has(c.id) || !debtIdByFeed.has(c.plaid_account_id)) continue;
      if (Math.abs(c.amount - paid) >= 0.01) continue;
      const gap = Math.abs(dayNumber(c.date) - day);
      if (gap > PAIR_WINDOW_DAYS) continue;
      if (gap < bestGap || (gap === bestGap && best && c.date < best.date)) {
        best = c;
        bestGap = gap;
      }
    }
    if (!best) continue;

    usedCredits.add(best.id);
    const take = Math.min(paid, available);
    used += take;
    out.push({
      account_id: debtIdByFeed.get(best.plaid_account_id)!,
      date: best.date.slice(0, 10),
      amount: take,
      from: o.plaid_account_id,
      paid_on: o.date,
      tx_id: o.id,
    });
  }
  return out;
}

/**
 * How much of each bank-side payment the severance covered, by transaction id.
 *
 * The cash-flow figures use it so "No severance" also leaves out the Large
 * Paydowns the severance paid for: the $20,000 and $15,449 to Kinecta and the
 * $11,519 to KeyBank in November 2026 only happened because it arrived.
 * Dropping the deposit but keeping those left the month reading −$61k when the
 * ordinary month was about −$13k. (Chris, 2026-11-29: "if I turn off
 * severance, should it turn off the large pay down that I did with the
 * severance that would not have happened".) Same matches as Debt Added, so
 * the two cards agree on what the severance paid.
 */
export function severancePaidByTx(addBack: DebtAddedAddBack[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of addBack) {
    if (a.tx_id) out.set(a.tx_id, (out.get(a.tx_id) ?? 0) + a.amount);
  }
  return out;
}

/**
 * Large Paydowns with the severance-funded part taken off, for the "S" switch.
 * A payment the severance fully covered goes; one it only partly covered stays
 * at the rest. `abs` reads a row's paid amount (positive), `withAbs` returns
 * the row at a new one, so it works on either page's row shape.
 */
export function withoutSeverancePaid<T>(
  rows: T[],
  paidByTx: Map<string, number>,
  idOf: (row: T) => string,
  abs: (row: T) => number,
  withAbs: (row: T, abs: number) => T,
): { rows: T[]; removed: number } {
  if (paidByTx.size === 0) return { rows, removed: 0 };
  const out: T[] = [];
  let removed = 0;
  for (const r of rows) {
    const paid = abs(r);
    const covered = Math.min(paid, paidByTx.get(idOf(r)) ?? 0);
    removed += covered;
    const rest = paid - covered;
    if (rest > 0.5) out.push(covered > 0 ? withAbs(r, rest) : r);
    else removed += rest;
  }
  return { rows: out, removed };
}

/** What the "S" switch hands buildDebtAdded: its `addBack` and `cashSources`. */
export type SeveranceDebtEffect = {
  addBack: DebtAddedAddBack[];
  cashSources: DebtAddedCashSource[];
};

const NO_EFFECT: SeveranceDebtEffect = { addBack: [], cashSources: [] };

/** Rows per page when reading a cash source's postings. */
const LEDGER_PAGE = 1000;
/** Pages before giving up: twenty thousand postings is years of one account. */
const LEDGER_MAX_PAGES = 20;

/**
 * Read what matchSeveranceDebtPayments needs and run it, plus the accounts the
 * deposits landed in (see the header). Only the debt accounts passed in can be
 * matched, so hand it the same accounts the card measures. Any error reads as
 * "nothing to put back": the card falls back to the measured figure rather
 * than failing the page. A cash source that can't be read is left out on its
 * own, keeping the debt payments.
 */
export async function loadSeveranceDebtEffect(
  supabase: SupabaseClient,
  userId: string,
  debtAccounts: Array<{ id: string; plaid_account_id: string | null }>,
  /** cashSources: false skips the bank ledgers, for a caller that only needs the payments. */
  opts?: { cashSources?: boolean },
): Promise<SeveranceDebtEffect> {
  const addBack = await loadSeveranceDebtPayments(supabase, userId, debtAccounts);
  if (addBack === null) return NO_EFFECT;
  const cashSources = opts?.cashSources === false ? [] : await loadCashSources(supabase, userId, addBack.deposits);
  return { addBack: addBack.payments, cashSources };
}

/**
 * The accounts the deposits landed in, with their live balance and every
 * posting since the first of the first deposit's month. Only deposits with a
 * feed (plaid_account_id) count: without one there's no balance to start from.
 */
async function loadCashSources(
  supabase: SupabaseClient,
  userId: string,
  deposits: SeveranceDeposit[],
): Promise<DebtAddedCashSource[]> {
  try {
    const feeds = [...new Set(deposits.map((d) => d.plaid_account_id).filter((x): x is string => !!x))];
    if (feeds.length === 0) return [];
    const { data: accRows, error: accErr } = await supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, current_balance")
      .eq("user_id", userId)
      .in("id", feeds);
    if (accErr || !accRows) return [];

    const out: DebtAddedCashSource[] = [];
    for (const acc of accRows as Array<Record<string, unknown>>) {
      const id = String(acc.id ?? "");
      const balance = Number(acc.current_balance);
      if (!id || !Number.isFinite(balance)) continue;
      const own = deposits.filter((d) => d.plaid_account_id === id);
      const first = own.reduce((m, d) => (d.date < m ? d.date : m), own[0].date);
      const ledger: Array<{ date: string; amount: number }> = [];
      let complete = false;
      for (let page = 0; page < LEDGER_MAX_PAGES; page++) {
        // Split children are left out: the parent row is the real bank
        // movement, and the children only re-label it.
        const { data, error } = await supabase
          .from("transactions")
          .select("id, date, amount")
          .eq("user_id", userId)
          .eq("plaid_account_id", id)
          .gte("date", `${first.slice(0, 7)}-01`)
          .not("is_split", "is", true)
          .order("date", { ascending: true })
          .order("id", { ascending: true })
          .range(page * LEDGER_PAGE, page * LEDGER_PAGE + LEDGER_PAGE - 1);
        if (error || !data) break;
        for (const r of data as Array<Record<string, unknown>>) {
          ledger.push({ date: String(r.date ?? "").slice(0, 10), amount: Number(r.amount ?? 0) });
        }
        if (data.length < LEDGER_PAGE) {
          complete = true;
          break;
        }
      }
      // A partial ledger would rebuild the wrong balance, so skip the account.
      if (!complete) continue;
      out.push({
        id,
        name: String(acc.custom_name ?? acc.name ?? "Bank account"),
        href: `/personal/transactions?acct=${encodeURIComponent(id)}`,
        balance,
        ledger,
        deposits: own.map((d) => ({ date: d.date, amount: d.amount })),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * The debt-payment half: deposits found, payments matched. Null when there's
 * nothing to work from or a read failed.
 */
async function loadSeveranceDebtPayments(
  supabase: SupabaseClient,
  userId: string,
  debtAccounts: Array<{ id: string; plaid_account_id: string | null }>,
): Promise<{ payments: DebtAddedAddBack[]; deposits: SeveranceDeposit[] } | null> {
  try {
    const { data: sevData, error: sevErr } = await supabase
      .from("transactions")
      .select("date, amount, account, plaid_account_id, category")
      .eq("user_id", userId)
      .ilike("category", "%severance%")
      .gt("amount", 0);
    if (sevErr || !sevData) return null;
    // One deposit per day and amount: a second copy of the same paycheck
    // (an old CSV import next to the Plaid row) must not double the pool.
    const seen = new Set<string>();
    const deposits: SeveranceDeposit[] = [];
    for (const r of sevData as Array<Record<string, unknown>>) {
      if (!isSeveranceRow(r)) continue;
      const date = String(r.date ?? "").slice(0, 10);
      const amount = Number(r.amount ?? 0);
      const key = `${date}|${Math.round(amount * 100)}`;
      if (!date || !(amount > 0) || seen.has(key)) continue;
      seen.add(key);
      deposits.push({
        date,
        amount,
        account: r.account == null ? null : String(r.account),
        plaid_account_id: r.plaid_account_id == null ? null : String(r.plaid_account_id),
      });
    }
    if (deposits.length === 0) return null;

    // Debt accounts with a feed of their own. "manual:…" ones count too: they
    // have a plaid_accounts row, and payments entered there match the same way.
    const debtIdByPlaidId = new Map<string, string>();
    for (const a of debtAccounts) {
      if (a.plaid_account_id) debtIdByPlaidId.set(a.plaid_account_id, a.id);
    }
    // No debt account to match against: every severance dollar went elsewhere.
    if (debtIdByPlaidId.size === 0) return { payments: [], deposits };
    const { data: feedRows, error: feedErr } = await supabase
      .from("plaid_accounts")
      .select("id, plaid_account_id")
      .eq("user_id", userId)
      .in("plaid_account_id", [...debtIdByPlaidId.keys()]);
    if (feedErr || !feedRows) return null;
    const debtIdByFeed = new Map<string, string>();
    for (const r of feedRows as Array<{ id: string; plaid_account_id: string }>) {
      const debtId = debtIdByPlaidId.get(r.plaid_account_id);
      if (debtId) debtIdByFeed.set(String(r.id), debtId);
    }
    if (debtIdByFeed.size === 0) return { payments: [], deposits };

    const firstDeposit = deposits.reduce((m, d) => (d.date < m ? d.date : m), deposits[0].date);
    const creditsFrom = new Date(`${firstDeposit}T00:00:00Z`);
    creditsFrom.setUTCDate(creditsFrom.getUTCDate() - PAIR_WINDOW_DAYS);
    const sourceFeeds = [...new Set(deposits.map((d) => d.plaid_account_id).filter((x): x is string => !!x))];
    const sourceNames = [...new Set(deposits.filter((d) => !d.plaid_account_id && d.account).map((d) => d.account as string))];

    const outflowCols = "id, date, amount, account, plaid_account_id";
    const outflowQuery = (col: "plaid_account_id" | "account", values: string[]) =>
      supabase
        .from("transactions")
        .select(outflowCols)
        .eq("user_id", userId)
        .lt("amount", 0)
        .gte("date", firstDeposit)
        .in(col, values)
        .order("date", { ascending: true })
        .limit(ROW_LIMIT);

    const [byFeed, byName, creditRes] = await Promise.all([
      sourceFeeds.length ? outflowQuery("plaid_account_id", sourceFeeds) : Promise.resolve({ data: [], error: null }),
      sourceNames.length ? outflowQuery("account", sourceNames) : Promise.resolve({ data: [], error: null }),
      supabase
        .from("transactions")
        .select("id, date, amount, plaid_account_id")
        .eq("user_id", userId)
        .gt("amount", 0)
        .gte("date", creditsFrom.toISOString().slice(0, 10))
        .in("plaid_account_id", [...debtIdByFeed.keys()])
        .order("date", { ascending: true })
        .limit(ROW_LIMIT),
    ]);
    if (byFeed.error || byName.error || creditRes.error) return null;

    const outflowsById = new Map<string, SeveranceOutflow>();
    for (const r of [...(byFeed.data ?? []), ...(byName.data ?? [])] as Array<Record<string, unknown>>) {
      const id = String(r.id ?? "");
      if (!id || outflowsById.has(id)) continue;
      outflowsById.set(id, {
        id,
        date: String(r.date ?? "").slice(0, 10),
        amount: Number(r.amount ?? 0),
        account: r.account == null ? null : String(r.account),
        plaid_account_id: r.plaid_account_id == null ? null : String(r.plaid_account_id),
      });
    }
    const credits: SeveranceDebtCredit[] = ((creditRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id ?? ""),
      date: String(r.date ?? "").slice(0, 10),
      amount: Number(r.amount ?? 0),
      plaid_account_id: String(r.plaid_account_id ?? ""),
    }));

    return {
      payments: matchSeveranceDebtPayments({ deposits, outflows: [...outflowsById.values()], credits, debtIdByFeed }),
      deposits,
    };
  } catch {
    return null;
  }
}
