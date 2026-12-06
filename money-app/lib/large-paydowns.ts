// "Large Paydowns": money put toward a loan or credit line beyond its regular
// monthly payment (e.g. paying a line of credit down by $20,000). The Cash
// Flow charts show these as their own last row, after Left Over, so one big
// paydown doesn't swamp the month's regular numbers. The row only appears
// when there is something in it.
//
// A personal row is a Large Paydown when it pays a loan or credit line (its
// category names one: "Kinecta LOC", "Transfer:KeyBank LOC", "Transfer:SoFi
// Personal Loan"), is not the split leg of a scheduled payment ("[Principal] …"),
// and is at least $500 and more than 1.5x that loan's regular monthly payment.
// Callers pass only rows no other Cash Flow row already counts.

export const LARGE_PAYDOWN_MIN = 500;
const REGULAR_MULTIPLE = 1.5;
const LOAN_RE = /\b(loc|line of credit|credit line|heloc|loan)\b/i;

const compact = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "");

export type PaydownDebtAccount = { name?: string | null; type?: string | null; min_monthly_payment?: number | string | null };

export function makeLargePaydownRules(debtAccounts: PaydownDebtAccount[]) {
  const accts = debtAccounts
    .filter((a) => a.type !== "credit_card")
    .map((a) => ({ key: compact(a.name ?? ""), min: Number(a.min_monthly_payment) || 0 }))
    .filter((a) => a.key.length >= 3);

  /** The regular monthly payment of the loan a name points at ("KeyBank LOC",
   * "AmPac SBA Loan", "SoFi"), matched on its first word; 0 when unknown. */
  const regularPaymentFor = (name: string): number => {
    const first = compact(name.trim().split(/\s+/)[0] ?? "");
    if (first.length < 3) return 0;
    let best = 0;
    for (const a of accts) {
      if (a.key.startsWith(first) || (a.key.length >= 4 && first.startsWith(a.key))) best = Math.max(best, a.min);
    }
    return best;
  };

  /** True when `amount` (positive) is more than a regular payment on that loan. */
  const isBeyondRegular = (loanName: string, amount: number): boolean =>
    amount >= LARGE_PAYDOWN_MIN && amount > REGULAR_MULTIPLE * regularPaymentFor(loanName);

  /** A personal transaction (negative amount = money out) that pays a loan down beyond its regular payment. */
  const isLargePersonalPaydown = (t: { amount: number; payee: string | null; category: string | null }): boolean => {
    const cat = t.category ?? "";
    const payee = t.payee ?? "";
    if (/^\s*private loans\s*:/i.test(cat)) return false;
    if (/\b(principal|interest)\b/i.test(cat) || /^\s*\[(principal|interest)\]/i.test(payee)) return false;
    if (/\bcard\b/i.test(cat)) return false;
    const leaf = cat.replace(/^\s*transfer\s*:\s*/i, "").trim();
    if (!LOAN_RE.test(leaf)) return false;
    return isBeyondRegular(leaf, -t.amount);
  };

  return { regularPaymentFor, isBeyondRegular, isLargePersonalPaydown };
}
