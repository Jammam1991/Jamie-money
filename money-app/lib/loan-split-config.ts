/**
 * Loan payments whose booking is more than "principal + interest".
 *
 * The generic engine in app/business/bank-feed/actions.ts
 * (`autoSplitLoanBankFeedItem`) handles the ordinary case: a business liability
 * with loan terms configured on its chart account, split into two debits.
 * It cannot express a loan that is PERSONALLY owed but paid by the business,
 * where the principal repays a shareholder advance and the interest has to be
 * traced between a deductible business share and a distribution.
 *
 * That shape lives here, in code rather than in `business_accounts` columns, on
 * purpose: the business/personal interest ratio is an IRS §1.163-8T tracing
 * decision backed by how the loan proceeds were actually spent. It should move
 * with a commit and a reason, not with a form field.
 *
 * Booked by `bookConfiguredLoanSplits` on every full Plaid sync, so a payment
 * never sits in Needs Review waiting for someone to run a script.
 */

export type LoanInterestSlice = {
  /** business_accounts.id receiving this share of the interest. */
  accountId: string;
  /** Share of the interest, 0–100. Slices must total 100. */
  percent: number;
  /** Shown on the ledger line. */
  memo: string;
};

export type ConfiguredLoanSplit = {
  /** Stable id, used in logs and the booked memo. */
  key: string;
  /** Every fragment must appear (lowercased) in the feed payee for a match. */
  match: string[];
  /** business_accounts.id the payment leaves from. */
  cashAccountId: string;
  /** business_accounts.id the PRINCIPAL portion is debited to. */
  principalAccountId: string;
  /** Ledger memo on the principal line. */
  principalMemo: string;
  /** How the interest portion is divided. */
  interest: LoanInterestSlice[];
  /**
   * debt_accounts.id of the same loan on the personal side, so /personal can
   * show the interest the business booked instead of estimating it.
   */
  personalDebtAccountId: string;
  /**
   * Personal category for the PRINCIPAL leg of the same payment as it shows
   * up on the personal loan account (Plaid feeds it as a "Transfer" in). The
   * money came from the business, so its other side is the business↔personal
   * clearing account, never a personal account. Mirrors the principal line
   * above, so the personal Boxing RX loan balance moves with "Due to Chris".
   * See lib/loan-split-personal-mirror.ts.
   */
  personalPrincipalCategory: string;
  /** Balance owed at origination, in dollars. */
  originalBalance: number;
  /** Annual rate as a decimal, e.g. 0.1288 for 12.88%. */
  annualRate: number;
  /**
   * Day-count anchor for the FIRST payment's interest. Later payments count
   * days from the previous booked payment.
   */
  originationDate: string;
  /**
   * Payments dated before this are a different loan and are ignored entirely —
   * both for booking and for the running-balance math. SoFi refinanced in
   * March 2026 and the old loan's final payoff carries the same payee, so
   * without a floor it would be subtracted from the new loan's balance.
   */
  paymentsSince: string;
};

export const CONFIGURED_LOAN_SPLITS: ConfiguredLoanSplit[] = [
  {
    // Chris's PERSONAL SoFi loan (PA-3255428), paid from the business bank
    // account because ~$39k of the $50,643 funded the business. Each payment
    // books as one self-balancing 4-line entry:
    //   principal        → Due to Chris (real capital repayment)
    //   52% of interest  → Business loan interest (deductible)
    //   48% of interest  → Distributions - Chris (business covering a personal
    //                      cost — must never touch Due to Chris)
    //   full payment     → credit Montier ••••4192
    // This mirrors scripts/sofi-fix.mjs exactly — same accounts, same line
    // order, same source_hash — so re-running that script with the real
    // statement numbers cleanly overwrites an estimate booked here.
    key: "sofi-personal-loan",
    match: ["sofi bank pl"],
    cashAccountId: "f8969c1a-d3dc-45c2-964a-7f209112f932", // Montier Martial Arts ••••4192
    principalAccountId: "45769a98-24f0-4af3-b0af-f72a80149e75", // Due to Chris / Chris Advances:Chris Personal Loan to Business
    principalMemo: "Principal — repays Chris's advance",
    interest: [
      {
        accountId: "c2af4220-87ac-4502-bb21-531fdbb666d8", // Interest paid:Business loan interest
        percent: 52,
        memo: "Interest — business share (§1.163-8T tracing)",
      },
      {
        accountId: "e0ab1b0a-ff3d-46b9-8809-f728e7ff1e8e", // Shareholders' equity:Distributions:Distributions - Chris:Sofi Loan Interest
        percent: 48,
        memo: "Interest — personal share (distribution)",
      },
    ],
    personalDebtAccountId: "0b2d7a7d-7c21-40d8-862c-d61276cd1af4", // SoFi Personal Loan
    // Same bucket the hand-booked Apr–Jun 2026 "Principal Reduction" rows use.
    personalPrincipalCategory: "Private Loans:Boxing RX Loans:Sofi",
    originalBalance: 50643.0,
    // 13.13% since June 2026: the 06/30/2026 statement says "Interest rate
    // benefit is no longer available" (it was 12.88% with the discount). The
    // Jun–Nov 2026 statements all bill at 13.13%.
    annualRate: 0.1313,
    originationDate: "2026-03-11",
    paymentsSince: "2026-04-01", // strictly after the old loan's 03/13/2026 payoff
  },
];

/**
 * SoFi charges daily simple interest — rate ÷ 365 × days since the last
 * payment — not a flat monthly twelfth. On real April/May/June statements the
 * daily method lands within a couple of dollars while the monthly method is off
 * by $10–20, and the gap grows as payment dates drift through the month.
 *
 * `days` is the actual gap between payments, so a late payment costs more
 * interest and less principal, exactly as the lender computes it.
 */
export function dailySimpleInterest(
  balance: number,
  annualRate: number,
  days: number,
): number {
  return Math.round(balance * (annualRate / 365) * days * 100) / 100;
}

/**
 * Divide interest across the configured slices. Every slice but the last is
 * rounded from its percentage; the last absorbs the residual, so the pieces
 * always sum back to the interest to the penny and the entry balances.
 */
export function sliceInterest(
  interest: number,
  slices: LoanInterestSlice[],
): number[] {
  const out: number[] = [];
  let assigned = 0;
  for (let i = 0; i < slices.length - 1; i++) {
    const share = Math.round(interest * (slices[i].percent / 100) * 100) / 100;
    out.push(share);
    assigned = Math.round((assigned + share) * 100) / 100;
  }
  out.push(Math.round((interest - assigned) * 100) / 100);
  return out;
}

/** Does this feed payee belong to a configured loan? */
export function matchConfiguredLoan(
  name: string | null,
  merchantName: string | null,
): ConfiguredLoanSplit | null {
  const payee = `${name ?? ""} ${merchantName ?? ""}`.toLowerCase();
  return (
    CONFIGURED_LOAN_SPLITS.find((c) => c.match.every((m) => payee.includes(m))) ??
    null
  );
}
