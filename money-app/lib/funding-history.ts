/**
 * "Where did the money come from" — personal cash flow set against what the
 * owner put into the business, month by month.
 *
 * The forecast tabs answer *what's coming*. This answers the opposite question:
 * over a stretch of months, did personal income actually cover personal life,
 * and was the money that went into the business covered by a surplus or by
 * borrowing? Neither side alone can say — personal books know the shortfall,
 * business books know the funding, and nothing joined them.
 *
 * Two rules make the numbers trustworthy, both learned the hard way:
 *
 * 1. Funding is read from the BUSINESS ledger (`Due to Chris / Chris Advances`),
 *    never from the personal `Private Loans:Boxing RX Loans` category. That
 *    category flows both directions and has absorbed several bulk mis-stamps, so
 *    it cannot be summed. The ledger is double-entry and ties to the balance.
 *
 * 2. Split children are skipped. A paycheck is stored as a parent bank deposit
 *    plus component rows (gross, each tax, each deduction). Counting both sides
 *    double-counts, so only real bank rows are summed — which also means income
 *    here is take-home, and deductions are already netted out of it rather than
 *    appearing as expenses. The one exception is a parent with no category of
 *    its own ('NA' — e.g. every Lennon Court mortgage payment, split into
 *    interest + principal): its children are the only place the money is
 *    categorized, so they count and the parent doesn't.
 */

import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";

/** One line inside a month, for the drill-down. */
export type FundingSlice = { label: string; amount: number };
/** One funding movement, named and dated so it can be recognised. */
export type FundingEntry = { date: string; label: string; amount: number };

export type FundingMonth = {
  /** YYYY-MM */
  key: string;
  income: number;
  /** Living costs: spending that is neither an internal transfer nor business funding. */
  expenses: number;
  net: number;
  /** Put into the business this month (Due-to-Chris credits). */
  putIn: number;
  /** Returned by the business this month (Due-to-Chris debits). */
  paidBack: number;
  /** How much of `putIn` a surplus could actually cover. */
  fromSurplus: number;
  /** The rest — covered by savings or new borrowing. */
  fromDebt: number;
  /** What the month is made of, biggest first. Categories rather than every
   *  transaction: a three-year range would otherwise ship tens of thousands of
   *  rows into the page just in case someone expanded one month. The funding
   *  movements ARE listed individually — there are only a handful a month, and
   *  which ones they were is the whole point of opening the row. */
  incomeBy: FundingSlice[];
  expensesBy: FundingSlice[];
  fundingIn: FundingEntry[];
  fundingBack: FundingEntry[];
};

export type FundingHistory = {
  months: FundingMonth[];
  totals: {
    income: number;
    expenses: number;
    net: number;
    putIn: number;
    paidBack: number;
    fromSurplus: number;
    fromDebt: number;
  };
  /** Spending with no category at all — excluded from `expenses`, surfaced so the
   *  page can say so rather than quietly understating the shortfall. */
  uncategorized: number;
};

/** What a personal row counts as. Exported so the drill-down route can bucket a
 *  single month exactly the way the totals were built — two copies of these
 *  rules would drift, and a detail list that doesn't add up to the row above it
 *  is worse than no detail list. */
export type TxKind = "income" | "expense" | "gym" | "transfer" | "uncategorized" | "ignored";

/** Categories that mean "money moved between the owner's own accounts". */
function makeIsTransfer(accountNames: Set<string>) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const normed = new Set([...accountNames].map(norm).filter(Boolean));
  // A category that names one of their own accounts is a transfer or a card
  // payment, not spending — the card's own charges are the expense.
  const namesAnAccount = (c: string) => {
    const n = norm(c.replace(/^Transfer:/, ""));
    if (!n) return false;
    if (normed.has(n)) return true;
    for (const a of normed) if (a.length >= 8 && (n.includes(a) || a.includes(n))) return true;
    return false;
  };
  return (c: string) =>
    /^Transfer/.test(c) || c === "NA" || /^(Credit Card Payment|Payment|Transfer)$/.test(c) || namesAnAccount(c);
}

const INCOME = /^(Personal Income|Rental Income|Disability Income|Income$)/;
/** A paycheck slice landing in a second checking account — real money in. */
const PAY_SLICE = /^Transfer:Paycheck$/;
const GYM = /^(Private Loans:Boxing ?RX|Boxing ?RX:)/i;
/**
 * Money in under these is borrowing or a loan paid back to the owner, not a
 * refund, so it never takes spending down (a $20,000 loan advance is not
 * $20,000 less spent).
 */
const NOT_A_REFUND = /loan|debt|principal|advance|line of credit|\bloc\b/i;
/**
 * Security deposits move the balance sheet, not the P&L.
 *
 * A deposit is money held for someone else. Handing a departing tenant theirs
 * back reduces cash and reduces the liability — it is not a cost of living, and
 * counting it as one made Sep 2024 read $3,044.43 worse than it was. The
 * matching receipt usually predates these books, so there is no income leg to
 * net it against either. Paying a deposit is the mirror image (an asset), so the
 * same rule covers both directions.
 *
 * Note this can't be driven off the `exclusion` flag instead: real rental and
 * disability income carry it for unrelated reasons, so filtering on it would
 * drop about $95k of genuine income.
 */
const BALANCE_SHEET = /security deposit/i;

type TxRow = {
  id: string;
  source_hash: string | null;
  date: string;
  account: string | null;
  category: string | null;
  amount: number | string;
  is_split: boolean | null;
  is_split_parent: boolean | null;
  exclusion: boolean | null;
};

type BizTx = { date: string; name: string | null; memo: string | null };
type FundingLine = {
  debit: number | null;
  credit: number | null;
  business_transactions: BizTx | BizTx[] | null;
};

/**
 * Every distinct `account` the owner has ever used. Read across the whole
 * ledger, not the window: a category naming an account they stopped using in
 * 2024 is still a transfer today.
 */
export async function loadAccountNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<Set<string>> {
  const { data, error } = await fetchAllRows<{ account: string | null }>((from, to) =>
    supabase.from("transactions").select("account").eq("user_id", userId).order("id").range(from, to)
  );
  if (error) throw new Error(`loadAccountNames — ${error.message}`);
  const names = new Set<string>();
  for (const r of data) if (r.account) names.add(r.account);
  return names;
}

type ClassifiableTx = {
  id: string;
  source_hash: string | null;
  category: string | null;
  amount: number | string;
  is_split: boolean | null;
  is_split_parent: boolean | null;
  exclusion: boolean | null;
};

/** Build the bucketing rule used for both the totals and the drill-down.
 *  `rows` is the whole set being bucketed, so an uncategorized split parent
 *  can hand its money to its children (they share its date). */
export function makeClassifier(accountNames: Set<string>, rows: ClassifiableTx[]) {
  const isTransfer = makeIsTransfer(accountNames);
  const naParentIds = new Set(rows.filter((r) => r.is_split_parent && r.category === "NA").map((r) => r.id));
  // Children carry "split:<parentId>:…" in source_hash.
  const parentOf = (t: ClassifiableTx) => (t.source_hash?.startsWith("split:") ? t.source_hash.split(":")[1] : undefined);
  return function classify(t: ClassifiableTx): TxKind {
    if (t.is_split_parent && naParentIds.has(t.id)) return "ignored";
    // A component of a split — the parent bank row is the real one. An excluded
    // child of an NA parent is a bounced payment whose return is never netted here.
    if (t.is_split && !t.is_split_parent && (t.exclusion || !naParentIds.has(parentOf(t) ?? ""))) return "ignored";
    const c = t.category ?? "";
    const amt = Number(t.amount);
    if (BALANCE_SHEET.test(c)) return "transfer"; // both directions — see BALANCE_SHEET
    if (amt > 0) {
      if (INCOME.test(c) || PAY_SLICE.test(c)) return "income";
      // Money back into a spending category is a refund: it takes that
      // category's spending down, as on the Overview. It used to be dropped,
      // so a $300 purchase returned the same month still read $300 spent.
      // Callers net it within the category and month, never below zero.
      if (!c || GYM.test(c) || isTransfer(c) || INCOME.test(c) || NOT_A_REFUND.test(c)) return "ignored";
      return "expense";
    }
    if (amt === 0) return "ignored";
    if (GYM.test(c)) return "gym";
    if (!c) return "uncategorized";
    if (isTransfer(c) || INCOME.test(c)) return "transfer";
    return "expense";
  };
}

export async function loadFundingHistory(start: string, end: string): Promise<FundingHistory | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // ── Every read this function needs, issued together ──
  // Personal rows in the window are paginated on purpose — Supabase silently
  // caps a select at 1000, and a truncated read here reads as "a great month".
  const [accountNames, txsRead, linesRead] = await Promise.all([
    loadAccountNames(supabase, user.id),
    fetchAllRows<TxRow>((from, to) =>
      supabase
        .from("transactions")
        .select("id, source_hash, date, account, category, amount, is_split, is_split_parent, exclusion")
        .eq("user_id", user.id)
        .gte("date", start)
        .lte("date", end)
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<FundingLine>((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select("debit, credit, business_transactions!inner(date, name, memo)")
        .eq("user_id", user.id)
        .ilike("account_path", "%Due to Chris%")
        .order("id")
        .range(from, to)
    ),
  ]);

  if (txsRead.error) {
    throw new Error(`loadFundingHistory: transactions — ${txsRead.error.message}`);
  }
  if (linesRead.error) {
    throw new Error(`loadFundingHistory: due-to-owner — ${linesRead.error.message}`);
  }

  const txs = txsRead.data;
  const classify = makeClassifier(accountNames, txs);

  const byMonth = new Map<string, FundingMonth>();
  // Category totals live beside the month rather than on it, so the shipped
  // shape stays a plain sorted array instead of a Map the RSC payload can't hold.
  const incomeCats = new Map<string, Map<string, number>>();
  const expenseCats = new Map<string, Map<string, number>>();
  const bump = (outer: Map<string, Map<string, number>>, key: string, label: string, amt: number) => {
    let inner = outer.get(key);
    if (!inner) {
      inner = new Map();
      outer.set(key, inner);
    }
    inner.set(label, (inner.get(label) ?? 0) + amt);
  };

  const ensure = (key: string): FundingMonth => {
    let m = byMonth.get(key);
    if (!m) {
      m = {
        key,
        income: 0,
        expenses: 0,
        net: 0,
        putIn: 0,
        paidBack: 0,
        fromSurplus: 0,
        fromDebt: 0,
        incomeBy: [],
        expensesBy: [],
        fundingIn: [],
        fundingBack: [],
      };
      byMonth.set(key, m);
    }
    return m;
  };

  let uncategorized = 0;
  for (const t of txs) {
    const kind = classify(t);
    if (kind === "ignored" || kind === "transfer" || kind === "gym") continue;
    const key = t.date.slice(0, 7);
    const c = t.category ?? "";
    const amt = Number(t.amount);
    if (kind === "income") {
      ensure(key).income += amt;
      bump(incomeCats, key, c, amt);
    } else if (kind === "uncategorized") {
      uncategorized += Math.abs(amt);
    } else {
      // Signed: spending adds, a refund (money in) takes away. Summed into the
      // month below, once each category is netted.
      ensure(key);
      bump(expenseCats, key, c, -amt);
    }
  }
  // A category's refunds can cancel its spending, never go past it: a refund
  // for something bought last month is no negative spending this month.
  for (const [key, cats] of expenseCats) {
    let total = 0;
    for (const [label, v] of cats) {
      if (v > 0.005) total += v;
      else cats.delete(label);
    }
    ensure(key).expenses = total;
  }

  // ── Funding, from the business ledger ──
  for (const l of linesRead.data) {
    // PostgREST hands back an object for a to-one embed and an array for
    // to-many; accept both or rows vanish without a trace.
    const rel = l.business_transactions;
    const tx = Array.isArray(rel) ? rel[0] : rel;
    const date = tx?.date;
    if (!date || date < start || date > end) continue;
    const m = ensure(date.slice(0, 7));
    const credit = Number(l.credit ?? 0);
    const debit = Number(l.debit ?? 0);
    m.putIn += credit;
    m.paidBack += debit;
    // Many of these carry no name at all — an untitled journal entry is normal
    // here, so say so rather than rendering a blank cell.
    const label = (tx?.name || tx?.memo || "").trim() || "Untitled entry";
    if (credit > 0) m.fundingIn.push({ date, label, amount: credit });
    if (debit > 0) m.fundingBack.push({ date, label, amount: debit });
  }

  const months = [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key));
  const totals = { income: 0, expenses: 0, net: 0, putIn: 0, paidBack: 0, fromSurplus: 0, fromDebt: 0 };
  const sliced = (outer: Map<string, Map<string, number>>, key: string): FundingSlice[] =>
    [...(outer.get(key) ?? new Map<string, number>()).entries()]
      .map(([label, amount]) => ({ label, amount }))
      .sort((a, b) => b.amount - a.amount);

  for (const m of months) {
    m.incomeBy = sliced(incomeCats, m.key);
    m.expensesBy = sliced(expenseCats, m.key);
    m.fundingIn.sort((a, b) => b.amount - a.amount);
    m.fundingBack.sort((a, b) => b.amount - a.amount);
    m.net = m.income - m.expenses;
    // Only a real surplus can fund anything; the remainder came from savings or
    // new borrowing, whichever account it physically left from.
    m.fromSurplus = Math.max(0, Math.min(m.putIn, m.net));
    m.fromDebt = m.putIn - m.fromSurplus;
    totals.income += m.income;
    totals.expenses += m.expenses;
    totals.putIn += m.putIn;
    totals.paidBack += m.paidBack;
    totals.fromSurplus += m.fromSurplus;
    totals.fromDebt += m.fromDebt;
  }
  totals.net = totals.income - totals.expenses;

  return { months, totals, uncategorized };
}
