// Cash-flow waterfall inputs for the Business P&L (Budget): Business Fees,
// Personal Business Fees and Loan Principal, classified by SOURCE with the
// underlying transactions attached.
//
// Extracted from app/business/budget/page.tsx so the in-app screen AND the
// public API (/api/business/budget → gym dashboard) produce these numbers from
// ONE implementation. They used to exist only on the page, which is why the gym
// dashboard could not render — let alone agree on — the screen's Net Profit.
//
// Finance charges are split by loan OWNER (Chris's model):
//  • Business Fees          = the business's OWN debt cost: credit-card interest
//    + "Business loan interest" lines that are NOT SoFi/Kinecta (AmPac SBA…).
//  • Personal Business Fees = the business-use (§1.163-8T) interest of Chris's
//    PERSONAL loans that funded the biz — SoFi + Kinecta. These are booked into
//    "Business loan interest" tagged by the transaction NAME, so we route them
//    out by matching /sofi|kinecta/ on the name. (The separate 48% "Sofi Loan
//    Interest" equity distribution is Chris's personal share — it stays a
//    distribution and is deliberately NOT in either fee card.)
//  • Loan Principal = term-loan liability paydowns, EXCLUDING credit-card
//    payments and the TM Community Grant forgiveness JE (mirrors the Business
//    Overview page's isLoanPrincipalPath).
//  • Loan Money In  = the OTHER side of the same accounts: liability CREDITS on
//    those same paths — new borrowings (an SBA/PACE drawdown), cash Chris lends
//    the business, and business costs he puts on his personal cards. Without
//    this the waterfall subtracted every dollar of loan money going out and
//    counted none coming in, so Net Cash Flow could never be right: 2025 showed
//    −$175,535 while the business checking account actually rose $4,152 (loans
//    paid out $140,857 vs borrowed in $162,392). Card-charge credits are
//    excluded for the same reason their payments are — the purchase already hit
//    Expenses.

export type CashFlowLine = {
  account_path: string;
  classification: string;
  debit: number;
  credit: number;
};

export type CashFlowTxWithLines = {
  /** Optional — when present it de-duplicates the period/history overlap. */
  id?: string;
  date: string;
  name: string | null;
  business_transaction_lines: CashFlowLine[];
};

export type CashFlowItemTx = { date: string; name: string; amount: number };

export type CashFlowItem = {
  label: string;
  actual: number;
  projected: number;
  txns: CashFlowItemTx[];
};

export type CashFlowAgg = {
  budgeted: number;
  actual: number;
  projected: number;
  items: CashFlowItem[];
};

export type CashFlowAggregates = {
  businessFees: CashFlowAgg;
  personalBusinessFees: CashFlowAgg;
  loanPrincipal: CashFlowAgg;
  loanMoneyIn: CashFlowAgg;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const leafOf = (path: string) => (path.includes(":") ? path.split(":").pop()!.trim() : path.trim());

const interestRe = /interest|finance charge/i;
const cardLiabilityRe = /card|platinum|amex|visa|mastercard|central|bill account/i;
const grantLiabilityRe = /grant|forgiv/i;
const isLoanPrincipalPath = (path: string) =>
  !cardLiabilityRe.test(path) && !grantLiabilityRe.test(path);
const personalLoanSource = (name: string): string | null =>
  /kinecta/i.test(name) ? "Kinecta" : /sofi/i.test(name) ? "SoFi" : null;

type Bucket = { byItem: Map<string, number>; txByItem: Map<string, CashFlowItemTx[]> };
const emptyBucket = (): Bucket => ({ byItem: new Map(), txByItem: new Map() });
const addTo = (b: Bucket, item: string, amount: number, tx: CashFlowItemTx | null) => {
  b.byItem.set(item, (b.byItem.get(item) ?? 0) + amount);
  if (tx) {
    const a = b.txByItem.get(item) ?? [];
    a.push(tx);
    b.txByItem.set(item, a);
  }
};

// A vendor REFUND books as: expense credited (the charge reversed) + the
// liability that funded it debited. That debit shrinks the loan balance, but no
// cash moved and no debt was serviced — it's an expense reversal, so it must
// not read as a loan payment. Real paydowns always have another leg (a bank
// credit, or an interest/equity split on a journal entry).
// Detected as: no asset leg at all, and the only offset is an expense/COGS credit.
const REVERSIBLE_PL = new Set(["expense", "cogs", "other_expense"]);
function isExpenseReversal(lines: CashFlowLine[]): boolean {
  let sawAsset = false;
  let sawPlCredit = false;
  for (const l of lines) {
    if (l.classification === "asset") sawAsset = true;
    if (REVERSIBLE_PL.has(l.classification) && Number(l.credit) > Number(l.debit)) sawPlCredit = true;
  }
  return !sawAsset && sawPlCredit;
}

function classify(txs: CashFlowTxWithLines[], collectTx: boolean) {
  const bizFees = emptyBucket();
  const persFees = emptyBucket();
  const principal = emptyBucket();
  const moneyIn = emptyBucket();
  for (const tx of txs) {
    const nm = tx.name ?? "";
    const reversal = isExpenseReversal(tx.business_transaction_lines ?? []);
    for (const l of tx.business_transaction_lines ?? []) {
      const net = Number(l.debit) - Number(l.credit);
      const txLite: CashFlowItemTx | null = collectTx ? { date: tx.date, name: nm, amount: r2(net) } : null;
      if (l.classification === "expense" && interestRe.test(l.account_path) && Math.abs(net) > 0.005) {
        const src = /business loan interest/i.test(l.account_path) ? personalLoanSource(nm) : null;
        if (src) addTo(persFees, src, net, txLite);
        else {
          const item = /credit card/i.test(l.account_path) ? "Credit card interest"
            : /business loan interest/i.test(l.account_path) ? "Business loan interest"
            : leafOf(l.account_path);
          addTo(bizFees, item, net, txLite);
        }
      }
      if (l.classification === "liability" && net > 0 && !reversal && isLoanPrincipalPath(l.account_path)) {
        addTo(principal, leafOf(l.account_path), net, txLite);
      }
      // The inflow side of the very same accounts. Stored positive so the row
      // reads as an add. A drawdown lands as (Cr loan / Dr bank); a business
      // cost Chris puts on his own card lands as (Cr Due-to-Chris / Dr expense)
      // — no cash in, but the expense already cut Net Profit without costing
      // the business cash, so adding it back is what makes the total foot.
      if (l.classification === "liability" && net < 0 && !reversal && isLoanPrincipalPath(l.account_path)) {
        const inflow = -net;
        addTo(moneyIn, leafOf(l.account_path), inflow, txLite ? { ...txLite, amount: r2(inflow) } : null);
      }
    }
  }
  return { bizFees, persFees, principal, moneyIn };
}

// Build a card: each item forecasts THIS month's charge. Once the real charge
// has posted we use that exact amount; until then we estimate it from the most
// recent month on record. So a fee/loan reads as its expected next charge, and
// the moment the bank charge lands the number becomes the exact posted figure.
// The card total = the sum of its items, so the drill-down always foots. Each
// item carries the actual transactions from the current period AND the trailing
// 3 months, so callers can label the expected charge with the usual date/payee
// even before it posts.
// `forecast: false` turns the estimate off entirely (projected = actual). Used
// for Loan Money In: a fee or a loan payment recurs, but borrowing does not —
// forecasting a one-off $50,000 SBA drawdown forward as next month's expected
// inflow would invent cash the business is not going to get.
function buildAgg(p: Bucket, h: Bucket, histMonths: number, forecast = true): CashFlowAgg {
  const items = [...new Set([...p.byItem.keys(), ...h.byItem.keys()])]
    .map((label) => {
      const actual = r2(p.byItem.get(label) ?? 0);
      const histTxns = h.txByItem.get(label) ?? [];
      if (!forecast) {
        const txns = [...(p.txByItem.get(label) ?? [])].sort((a, b) => b.date.localeCompare(a.date));
        return { label, actual, projected: actual, txns };
      }
      // Estimate the next charge from the MOST RECENT month on record — a better
      // predictor of the upcoming charge than a 3-month average, which gets
      // skewed by one-off/manual entries. Fall back to the 3-mo average when
      // there are no dated history transactions.
      let estimate = r2((h.byItem.get(label) ?? 0) / histMonths);
      if (histTxns.length) {
        const recentMonth = histTxns.reduce((mk, t) => (t.date.slice(0, 7) > mk ? t.date.slice(0, 7) : mk), "0000-00");
        const recentTotal = r2(histTxns.filter((t) => t.date.slice(0, 7) === recentMonth).reduce((s, t) => s + t.amount, 0));
        if (Math.abs(recentTotal) > 0.005) estimate = recentTotal;
      }
      const txns = [...(p.txByItem.get(label) ?? []), ...histTxns].sort((a, b) => b.date.localeCompare(a.date));
      return {
        label,
        actual,
        // Posted charge replaces the estimate once it lands this month.
        projected: actual > 0.005 ? actual : estimate,
        txns,
      };
    })
    .filter((it) => Math.abs(it.actual) > 0.005 || Math.abs(it.projected) > 0.005)
    .sort((a, b) => Math.max(b.actual, b.projected) - Math.max(a.actual, a.projected));
  const sum = (k: "actual" | "projected") => r2(items.reduce((s, it) => s + it[k], 0));
  return { budgeted: sum("projected"), actual: sum("actual"), projected: sum("projected"), items };
}

/**
 * Compute the three cash-flow waterfall cards for a period.
 *
 * @param periodTxs  Transactions in the viewed period (ALL of them — this
 *                   classifier deliberately does not filter `exclusion`, same
 *                   as the in-app screen).
 * @param histTxs    Transactions in the trailing history window.
 * @param histMonths Months covered by `histTxs` (almost always 3).
 */
export function computeCashFlowAggregates(
  periodTxs: CashFlowTxWithLines[],
  histTxs: CashFlowTxWithLines[],
  histMonths: number,
): CashFlowAggregates {
  // The 3-month history window is relative to TODAY while the period is
  // user-selected, so the two overlap on any recent range. buildAgg concatenates
  // both transaction lists into the drill-down, which printed every overlapping
  // payment twice. Drop the history copy of anything already in the period.
  const periodIds = new Set(periodTxs.map((t) => t.id).filter(Boolean) as string[]);
  const histOnly = periodIds.size > 0 ? histTxs.filter((t) => !t.id || !periodIds.has(t.id)) : histTxs;
  const posted = classify(periodTxs, true);
  const hist = classify(histOnly, true);
  return {
    businessFees: buildAgg(posted.bizFees, hist.bizFees, histMonths),
    personalBusinessFees: buildAgg(posted.persFees, hist.persFees, histMonths),
    loanPrincipal: buildAgg(posted.principal, hist.principal, histMonths),
    loanMoneyIn: buildAgg(posted.moneyIn, hist.moneyIn, histMonths, false),
  };
}

/** True when a budget category is a finance charge (interest). */
export const isFinanceChargeCategory = (cat: string) => /interest|finance charge/i.test(cat);
