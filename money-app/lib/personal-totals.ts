// Shared "Total" (all-people) personal Income/Expenses engine.
//
// A port of the math behind /personal's "Total" tab Expenses
// tile (`totalCashOut`), extracted so /global can compute the SAME number
// instead of a simpler, provably-different one. Only the "Total"/"all" scope
// is covered here — /personal's other five person tabs (Chris/Jamie/Rental/
// Joint/Combined) keep their own separate inline logic untouched.
//
// Every row lands in exactly one Expenses bucket: a BoxingRX refund is netted
// only in the BoxingRX bucket, and a SoFi/Kinecta payment only in its own —
// both used to be counted twice, here and on /personal alike.
//
// Also NOT reproduced (documented gaps, not silent ones):
//   - The `distribution_override='chris'` override query that rescues a few
//     edge-case Joint paycheck legs. No evidence it changes any total for
//     current data (zero usage='Joint' rows as of 2026-08), but a future
//     period could differ slightly.
//   - The same-day/payee/amount positive-deposit dedup /personal applies
//     before anything else runs. No duplicates found in current data.
//   - /personal's page-local, dynamically-seeded account-name transfer
//     matcher; this uses the caller-supplied `transferAccountNamesLower`
//     instead (validated empirically to produce matching Income to the
//     penny for July 2026).

import { isJamieGiftCategory, makeIsIncomeCategory, makeIsPersonalTransfer } from "@/lib/personal-income-transfer";
import { periodInterestByAccount, isPrincipalCategory, isInterestChargeTxn, monthsCoveredByPayment, makeInterestAccountMatcher, type MatchedInterestTx } from "@/lib/period-interest";
import { hasBalanceReading } from "@/lib/debt";
import { issuerKey } from "@/lib/credit-account-match";

export type PersonalTotalsTx = {
  id: string;
  date: string;
  account: string | null;
  payee: string | null;
  usage: string | null;
  category: string | null;
  amount: number;
  distribution_override: string | null;
  /** The plaid_accounts row this transaction posted to. Used to tie an
   * interest charge to its debt account by ID rather than by guessing at
   * names — see `debtAccountIdByPlaidAccountId`. */
  plaid_account_id?: string | null;
};

export type PrivateLoanTx = {
  id: string;
  date: string;
  /** Needed to drop loan-bookkeeping rows (see `loanBookkeepingAccountNamesLower`). */
  account?: string | null;
  payee: string | null;
  category: string | null;
  amount: number;
};

export type PersonalTotalsDebtAccount = {
  id: string;
  name: string;
  balance: number;
  section: string | null;
  type: string | null;
  interest_rate: number;
  scope: string | null;
  opened_date: string | null;
  /** When `balance` was captured. Dates today's balance on the timeline the
   * interest estimate averages over. Optional. */
  updated_at?: string | null;
};

export type PersonalTotalsDebtHistoryRow = {
  account_id: string;
  date: string;
  interest_charged: number;
  /** Lets a YTD snapshot find the statement it came from (see lib/period-interest). */
  balance?: number | null;
  note: string | null;
};

export type PersonalTotalsBreakdownRow = { label: string; amount: number };

/** A single underlying row behind a "Not counted" carve-out, for drilling
 * into `boxingRxNetFunding` / `interestAccrued` instead of just showing the
 * total. `href` is a transaction/debt-account detail link when one exists. */
export type PersonalTotalsFootnoteItem = {
  label: string;
  amount: number;
  date?: string;
  href?: string;
};

export type PersonalTotalsResult = {
  /** Same income figure /global already computes independently — returned
   * here too so a caller building a single card off this result doesn't need
   * a second source. */
  periodIncome: number;
  /** Positive rows that aren't a recognized income category — netted against
   * Expenses rather than added to Income, matching /personal. */
  periodRefunds: number;
  /** The number that should equal /personal's "Expenses" tile for Total. */
  totalCashOut: number;
  /** The named components totalCashOut is built from, for a drill-down UI. */
  breakdown: PersonalTotalsBreakdownRow[];
  /** Net cash Chris moved into Boxing RX this period (draws − repayments),
   * already included in `totalCashOut`. Broken out because it is NOT spending
   * on a consolidated Personal+Business view — the business books the same
   * dollars as a "Due to Chris" liability and then spends them again as its
   * own expenses. A caller showing both sides must subtract this to avoid
   * counting one dollar twice; /personal alone must not. */
  boxingRxNetFunding: number;
  /** The individual draw/repayment rows netting to `boxingRxNetFunding`,
   * newest first. */
  boxingRxNetFundingItems: PersonalTotalsFootnoteItem[];
  /** The ESTIMATED, non-cash interest accrual folded into `totalCashOut`
   * (rate × average daily balance, only for the days of accounts with no
   * recorded interest). Nothing left an account for this. Broken out so
   * a caller can show a cash-only Expenses figure. */
  interestAccrued: number;
  /** The per-account estimates behind `interestAccrued`, largest first. */
  interestAccruedItems: PersonalTotalsFootnoteItem[];
  /** Interest that sits inside a mortgage/auto payment (no row of its own);
   * already part of that payment's cash but added to `totalCashOut` again. */
  interestAddBack: number;
  /** The part of `interestAddBack` on accounts that took a mortgage/auto/
   * student payment this period — the only interest that can be inside a
   * fixed-loan payment. Card and line-of-credit statement interest is not. */
  interestInLoanPayments: number;
  /** Transaction ids behind each named slice of `totalCashOut`, so a caller
   * holding its own per-transaction lists can carve them into cash flow rows
   * (Jamie, BoxingRX, interest, principal) without re-deriving the rules. */
  txIds: {
    jamieGifts: Set<string>;
    boxingRxExpense: Set<string>;
    boxingRxPersonalLoans: Set<string>;
    fixedLoanPayments: Set<string>;
    interestCharges: Set<string>;
  };
};

const isBoxingRxCategory = (category: string | null) =>
  !!category && /boxing[\s_-]*rx|boxingrx/i.test(category);
/**
 * A mortgage / auto / student loan payment, or the principal leg of a split
 * loan payment. Shared with /personal so both pages bucket loan payments alike.
 *
 * Principal is tested before interest: a split payment's principal leg is filed
 * "Debt & Interest:Loan Principal", and the parent's "Interest" used to
 * disqualify it — the Lennon Court HELOC's principal landed in Normal Spending
 * and Principal Loan Payments read $0. "Car Payment" is Plaid's name for an
 * auto loan payment. "Auto Loan Interest" is still interest, not a payment.
 * Callers apply the transfer filter separately, so "Private Loans:…:Principal"
 * stays a transfer.
 */
export const isFixedLoanCategory = (category: string | null): boolean => {
  if (!category) return false;
  if (/\bprincipal\b/i.test(category)) return true;
  if (/\binterest\b/i.test(category)) return false;
  return /mortgage|auto[\s_-]*loan|vehicle[\s_-]*loan|student[\s_-]*loan|car[\s_-]*payment/i.test(category);
};
const isHelocAccountName = (name: string) => /\bheloc\b|home\s*equity/i.test(name);

export function buildPersonalTotalsAll({
  txs,
  loanTxs,
  debtAccounts,
  debtHistory,
  explicitIncomeCategoryNames,
  sentToBusinessTxIds,
  bizScopedAccountNamesLower,
  transferAccountNamesLower,
  helocExcluded,
  dateRange,
  debtAccountIdByPlaidAccountId,
  creditCardPlaidAccountIds,
  interestPool,
  loanBookkeepingAccountNamesLower,
  businessPaidInterest,
  businessLoanPayments,
  businessOwnDebtNames,
}: {
  txs: PersonalTotalsTx[];
  loanTxs: PrivateLoanTx[];
  debtAccounts: PersonalTotalsDebtAccount[];
  debtHistory: PersonalTotalsDebtHistoryRow[];
  explicitIncomeCategoryNames: Set<string>;
  sentToBusinessTxIds: Set<string>;
  bizScopedAccountNamesLower: Set<string>;
  transferAccountNamesLower: Set<string>;
  helocExcluded: boolean;
  dateRange: { start: string | null; end: string | null };
  /** `transactions.plaid_account_id` → `debt_accounts.id`, for the accounts
   * that are linked. Lets an interest charge be tied to its debt account by
   * ID instead of by name-guessing; the caller owns the plumbing because it
   * already holds both tables. Optional — omitting it just drops priority 2
   * of the match and falls back to the name tests. */
  debtAccountIdByPlaidAccountId?: Map<string, string>;
  /** Plaid ids of credit-card accounts: a positive "income" row there is a
   * card payment, never income (same rule as /personal). Optional. */
  creditCardPlaidAccountIds?: Set<string>;
  /** Transactions to match interest charges from, loaded over [from, to]
   * (null = unbounded) — e.g. Jan 1 of the range's first year through today,
   * so a YTD statement snapshot can be checked against every month it covers
   * and a payment made after the range still covers it. Optional — defaults
   * to `txs` over the range. */
  interestPool?: { txs: PersonalTotalsTx[]; from: string | null; to: string | null };
  /** Lower-cased names of installment-loan accounts (debt_accounts personal/
   * auto loans and mortgages, Plaid "loan" accounts other than lines of
   * credit). A positive Private Loans row there is the loan balance going
   * down — e.g. the $50,122 SoFi refinance payoff — not the gym repaying
   * Chris. Optional; needs `account` on each `loanTxs` row. */
  loanBookkeepingAccountNamesLower?: Set<string>;
  /** Interest the business paid on a personal loan (SoFi), from
   * lib/business-paid-loan-interest. It stops that loan being estimated; it
   * is never added to cash out — the business books already carry it.
   * Optional. */
  businessPaidInterest?: MatchedInterestTx[];
  /** Money out of the business books (payee + date). A month the gym paid a
   * personal loan's lender gets no estimate — the same rule /personal's
   * bizPaidMonthsByAcc applies. The Tesla is the case: Chris pays the gym,
   * the gym pays "Jpmorgan Chase", and no personal row names Chase Auto, so
   * the loan read as unpaid and its interest was estimated on top of the
   * payment already counted. Optional. */
  businessLoanPayments?: Array<{ date: string; name: string | null }>;
  /** Names of the business's OWN debts. Their lenders never mark a personal
   * loan paid — the gym paying its Amex is not Chris's Amex. */
  businessOwnDebtNames?: string[];
}): PersonalTotalsResult {
  // Income and transfer tests are shared with Reports (lib/personal-income-transfer.ts).
  const isIncomeCategory = makeIsIncomeCategory(explicitIncomeCategoryNames);
  const isAccountNameCategory = (category: string | null): boolean => {
    if (!category) return false;
    const cl = category.toLowerCase().trim();
    if (transferAccountNamesLower.has(cl)) return true;
    for (const name of transferAccountNamesLower) {
      if (name.length >= 6 && cl.includes(name)) return true;
    }
    return false;
  };
  // Interest stays a cost even when its category names the loan it paid; a
  // positive amount on a card is a payment, never income. See
  // lib/personal-income-transfer.ts for the full rule.
  const isAnyTransfer = makeIsPersonalTransfer({
    isIncomeCategory,
    isAccountNameCategory,
    creditCardPlaidAccountIds,
  });
  const isBoxingRxTx = (t: PersonalTotalsTx) => isBoxingRxCategory(t.category) || sentToBusinessTxIds.has(t.id);
  const isLcIncomeTx = (t: PersonalTotalsTx) => t.usage === "Lennon Court";
  const baseFilter = (t: PersonalTotalsTx) => !isAnyTransfer(t) && t.distribution_override !== "exclude";

  // ── Income / refunds ────────────────────────────────────────────────────
  let periodIncome = 0;
  let periodRefunds = 0;
  for (const t of txs) {
    if (t.amount <= 0 || !baseFilter(t)) continue;
    if (isIncomeCategory(t.category) || isLcIncomeTx(t)) periodIncome += t.amount;
    else periodRefunds += t.amount;
  }

  // ── periodSpending (real cash, refunds netted out) ──────────────────────
  const grossSpending = txs
    .filter((t) => t.amount < 0 && baseFilter(t))
    .reduce((s, t) => s + -t.amount, 0);
  const periodSpending = Math.max(0, grossSpending - periodRefunds);

  // ── periodFixedLoanPayments (mortgage/auto/vehicle/student loan) ───────
  const periodFixedLoanPayments = txs
    .filter((t) => t.amount < 0 && isFixedLoanCategory(t.category) && baseFilter(t))
    .reduce((s, t) => s + -t.amount, 0);

  // ── Interest: debt-history + interest-tagged transactions ──────────────
  const interestDebtAccounts = debtAccounts.filter((acc) => {
    if (acc.scope === "jamie") return false;
    if (acc.scope === "lennon" || acc.section === "Lennon Court") {
      if (helocExcluded && isHelocAccountName(acc.name)) return false;
      return true;
    }
    if (acc.type === "mortgage") return false;
    if (acc.section === "Real Estate") return false;
    return true;
  });
  const interestDebtIds = new Set(interestDebtAccounts.map((a) => a.id));

  // Recorded interest, decided month by month (see lib/period-interest).
  const matchedInterestTxs: MatchedInterestTx[] = [];
  const paidMonthsByAcc = new Map<string, Set<string>>();
  // Debt accounts a mortgage/auto/student payment went to — the only places
  // history-only interest can be "inside" a fixed-loan payment.
  const fixedLoanAccIds = new Set<string>();
  {

    const matchDebtAccount = makeInterestAccountMatcher(interestDebtAccounts, debtAccountIdByPlaidAccountId);

    for (const t of interestPool?.txs ?? txs) {
      if (t.amount >= 0) continue;
      // "Debt & Interest:Loan Principal" matches /\binterest\b/ on its parent
      // segment; principal is the balance going down, never a cost.
      if (isPrincipalCategory(t.category)) continue;
      if (!isInterestChargeTxn(t)) continue;
      const matchedId = matchDebtAccount(t);
      if (matchedId) matchedInterestTxs.push({ accountId: matchedId, date: t.date, amount: Math.abs(t.amount) });
    }
    for (const r of businessPaidInterest ?? []) if (interestDebtIds.has(r.accountId)) matchedInterestTxs.push(r);

    // Months a real payment covers never get an estimate (same rule as
    // /personal): an interest charge paid in arrears, or a fixed-loan payment.
    const graceEnd = dateRange.end
      ? new Date(Date.parse(dateRange.end + "T00:00:00Z") + 35 * 86400000).toISOString().slice(0, 10)
      : null;
    const inGrace = (d: string) => (!dateRange.start || d >= dateRange.start) && (!graceEnd || d <= graceEnd);
    const markPaid = (accId: string, date: string) => {
      const set = paidMonthsByAcc.get(accId) ?? new Set<string>();
      for (const m of monthsCoveredByPayment(date)) set.add(m);
      paidMonthsByAcc.set(accId, set);
    };
    for (const t of matchedInterestTxs) if (inGrace(t.date)) markPaid(t.accountId, t.date);
    // Paid out of the business checking (see `businessLoanPayments`): matched
    // by full account name or lender alias, as /personal does.
    if (businessLoanPayments?.length) {
      const norm = (s: string) =>
        s.toLowerCase().replace(/[®™]/g, "").replace(/\s*[•·*]+\d{4}\s*$/g, "").replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
      const bizOwnKeys = new Set((businessOwnDebtNames ?? []).map(issuerKey).filter(Boolean));
      for (const p of businessLoanPayments) {
        if (!inGrace(p.date)) continue;
        const payeeKey = p.name ? issuerKey(p.name) : null;
        if (payeeKey && bizOwnKeys.has(payeeKey)) continue;
        const payeeNorm = norm(p.name ?? "");
        for (const acc of interestDebtAccounts) {
          const accNorm = norm(acc.name);
          const accKey = issuerKey(acc.name);
          if ((accNorm.length >= 4 && payeeNorm.includes(accNorm)) || (accKey && accKey === payeeKey)) markPaid(acc.id, p.date);
        }
      }
    }
    for (const t of interestPool?.txs ?? txs) {
      if (t.amount >= 0 || !inGrace(t.date) || !isFixedLoanCategory(t.category) || !baseFilter(t)) continue;
      const accId = matchDebtAccount(t);
      if (accId) {
        markPaid(accId, t.date);
        fixedLoanAccIds.add(accId);
      }
    }
  }
  const periodInterestPerAcc = periodInterestByAccount({
    accountIds: interestDebtIds,
    history: debtHistory,
    matchedTxs: matchedInterestTxs,
    start: dateRange.start,
    end: dateRange.end,
    matchedLoadedFrom: interestPool ? interestPool.from : dateRange.start,
    matchedLoadedTo: interestPool ? interestPool.to : dateRange.end,
  });
  let periodInterestAddBack = 0;
  let periodInterestInLoanPayments = 0;
  for (const [accId, r] of periodInterestPerAcc) {
    periodInterestAddBack += r.historyOnly;
    if (fixedLoanAccIds.has(accId)) periodInterestInLoanPayments += r.historyOnly;
  }

  // Each account's balance over time, for the estimate below: its debt_history
  // readings, with today's balance added at the date it was captured. Same
  // timeline /personal builds.
  const balanceTimeline = new Map<string, Array<{ date: string; balance: number }>>();
  for (const h of debtHistory) {
    const row = { account_id: h.account_id, date: h.date, balance: h.balance ?? null, interest_charged: h.interest_charged, note: h.note };
    if (!row.date || !hasBalanceReading(row)) continue;
    const arr = balanceTimeline.get(row.account_id) ?? [];
    arr.push({ date: row.date, balance: row.balance });
    balanceTimeline.set(row.account_id, arr);
  }
  for (const arr of balanceTimeline.values()) arr.sort((a, b) => a.date.localeCompare(b.date));
  for (const acc of interestDebtAccounts) {
    if (!acc.updated_at) continue;
    const stamp = acc.updated_at.slice(0, 10);
    const arr = balanceTimeline.get(acc.id) ?? [];
    if (arr.length === 0 || arr[arr.length - 1].date < stamp) balanceTimeline.set(acc.id, [...arr, { date: stamp, balance: acc.balance }]);
  }
  // Day-weighted balance summed over [from, to]: a balance holds until the next
  // reading, days before the first reading use that reading, and an account
  // with no readings uses today's balance.
  const balanceDaysSum = (accId: string, from: string, to: string, fallback: number): number => {
    const readings = balanceTimeline.get(accId) ?? [];
    let total = 0, idx = 0;
    let current = readings.length > 0 ? readings[0].balance : fallback;
    for (let t = Date.parse(from + "T00:00:00Z"), end = Date.parse(to + "T00:00:00Z"); t <= end; t += 86400000) {
      const day = new Date(t).toISOString().slice(0, 10);
      while (idx < readings.length && readings[idx].date <= day) current = readings[idx++].balance;
      total += current;
    }
    return total;
  };

  // periodInterestAccrued: an ESTIMATE for the days of months with nothing
  // recorded or paid, so a year equals the sum of its months: rate × the
  // account's average daily balance over those days, as /personal estimates it.
  // Today's balance alone under-counted a loan paid off during the period (a
  // credit line owed $35k most of the month and $14 today), so Global's
  // interest came out lower than /personal's. Zero whenever the range is
  // open-ended (no start/end, e.g. "All Time").
  let periodInterestAccrued = 0;
  const interestAccruedItems: PersonalTotalsFootnoteItem[] = [];
  for (const acc of interestDebtAccounts) {
    if (acc.balance <= 0 || acc.interest_rate <= 0) continue;
    let balanceDays = 0;
    for (const span of periodInterestPerAcc.get(acc.id)?.unrecordedSpans ?? []) {
      if (paidMonthsByAcc.get(acc.id)?.has(span.start.slice(0, 7))) continue;
      const from = acc.opened_date && acc.opened_date > span.start ? acc.opened_date : span.start;
      if (from > span.end) continue;
      balanceDays += balanceDaysSum(acc.id, from, span.end, acc.balance);
    }
    const est = (acc.interest_rate / 100) * (balanceDays / 365);
    if (est < 0.5) continue;
    periodInterestAccrued += est;
    interestAccruedItems.push({ label: acc.name, amount: est, href: `/personal/debt/${acc.id}` });
  }
  interestAccruedItems.sort((a, b) => b.amount - a.amount);

  const trueSpending = Math.max(0, periodSpending - periodFixedLoanPayments + periodInterestAddBack);

  // ── Jamie gifts / BoxingRX / SoFi-Kinecta carve-outs (real cash) ───────
  // Net of refunds, which periodRefunds already took out of trueSpending.
  const periodJamieGifts = txs
    .filter((t) => baseFilter(t) && isJamieGiftCategory(t.category))
    .reduce((s, t) => s + -t.amount, 0);
  const periodBoxingRxExpenseAmt = txs
    .filter((t) => t.amount < 0 && baseFilter(t) && isBoxingRxTx(t))
    .reduce((s, t) => s + -t.amount, 0);
  const periodBoxingRxRefundAmt = txs
    .filter((t) => t.amount > 0 && baseFilter(t) && isBoxingRxTx(t) && !isIncomeCategory(t.category) && !isLcIncomeTx(t))
    .reduce((s, t) => s + t.amount, 0);
  const brxPersonalLoanTxs = txs
    .filter((t) =>
      t.amount < 0 &&
      t.distribution_override !== "exclude" &&
      !isAnyTransfer(t) &&
      /sofi|kinecta/i.test(t.payee ?? "") &&
      !bizScopedAccountNamesLower.has((t.account ?? "").toLowerCase().trim()) &&
      // Already counted in its own bucket.
      !isBoxingRxTx(t) &&
      !isJamieGiftCategory(t.category) &&
      !isFixedLoanCategory(t.category),
    );
  const periodBrxPersonalLoansAmt = brxPersonalLoanTxs.reduce((s, t) => s + -t.amount, 0);

  // ── Private Loans:* (unscoped, own query) ───────────────────────────────
  const loanTxsInRange = loanTxs.filter((r) => {
    if (dateRange.start && r.date < dateRange.start) return false;
    if (dateRange.end && r.date > dateRange.end) return false;
    if (r.amount > 0 && loanBookkeepingAccountNamesLower?.has((r.account ?? "").toLowerCase().trim())) return false;
    return true;
  });
  const isBoxingRxParty = (name: string) => /boxing[\s_-]*rx|boxingrx/i.test(name);
  const privateLoanOutflowByParty = new Map<string, number>();
  const privateLoanInflowByParty = new Map<string, number>();
  for (const r of loanTxsInRange) {
    const name = (r.category ?? "").slice("Private Loans:".length).trim() || "Unknown";
    const byParty = r.amount < 0 ? privateLoanOutflowByParty : privateLoanInflowByParty;
    byParty.set(name, (byParty.get(name) ?? 0) + Math.abs(r.amount));
  }
  // Money back from a party nets against what went out to it (as /personal
  // does). BoxingRX stays gross: its repayments are subtracted on their own.
  for (const [name, inAmt] of privateLoanInflowByParty) {
    if (isBoxingRxParty(name)) continue;
    privateLoanOutflowByParty.set(name, Math.max(0, (privateLoanOutflowByParty.get(name) ?? 0) - inAmt));
  }
  const periodPrivateLoanOutflows = [...privateLoanOutflowByParty.values()].reduce((s, v) => s + v, 0);
  // Both Jamie categories: "Jamie" and "Jamie (Joint Account)".
  const periodJamieLoans = [...privateLoanOutflowByParty.entries()]
    .filter(([name]) => name === "Jamie" || name === "Jamie (Joint Account)")
    .reduce((s, [, amt]) => s + amt, 0);
  const periodBoxingRxLoanAmt = [...privateLoanOutflowByParty.entries()]
    .filter(([name]) => isBoxingRxParty(name))
    .reduce((s, [, amt]) => s + amt, 0);
  const periodBoxingRxRepayAmt = loanTxsInRange
    .filter((r) => r.amount > 0 && isBoxingRxParty((r.category ?? "").slice("Private Loans:".length).trim()))
    .reduce((s, r) => s + r.amount, 0);
  // Signed like the source transaction (negative = draw, cash out; positive =
  // repayment, cash back) — callers derive their own display sign/color from
  // that, same convention as every other raw-amount item in this file.
  const boxingRxNetFundingItems: PersonalTotalsFootnoteItem[] = loanTxsInRange
    .filter((r) => isBoxingRxParty((r.category ?? "").slice("Private Loans:".length).trim()))
    .map((r) => ({
      label: r.payee ?? (r.amount < 0 ? "BoxingRX loan draw" : "BoxingRX loan repayment"),
      amount: r.amount,
      date: r.date,
      href: `/personal/transactions?txId=${r.id}`,
    }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const periodJamieTotal = periodJamieGifts + periodJamieLoans;
  const periodPersonalLoansAmount = Math.max(0, periodPrivateLoanOutflows - periodJamieLoans - periodBoxingRxLoanAmt);

  // BoxingRX refunds and SoFi/Kinecta payments sit in trueSpending but are
  // counted in their own buckets below, so they come out here.
  const periodPersonalSpendingAmount = Math.max(
    0,
    trueSpending - periodJamieGifts - (periodBoxingRxExpenseAmt - periodBoxingRxRefundAmt) - periodBrxPersonalLoansAmt,
  );

  const totalCashOut =
    periodPersonalSpendingAmount +
    periodPersonalLoansAmount +
    periodJamieTotal +
    periodBoxingRxExpenseAmt +
    periodBoxingRxLoanAmt +
    periodBrxPersonalLoansAmt -
    periodBoxingRxRepayAmt -
    periodBoxingRxRefundAmt +
    periodFixedLoanPayments +
    periodInterestAccrued;

  const breakdown: PersonalTotalsBreakdownRow[] = [
    { label: "Personal spending", amount: Math.round(periodPersonalSpendingAmount) },
    { label: "Loans to others", amount: Math.round(periodPersonalLoansAmount) },
    { label: "Jamie (gifts + loans)", amount: Math.round(periodJamieTotal) },
    { label: "BoxingRX spending", amount: Math.round(periodBoxingRxExpenseAmt) },
    { label: "BoxingRX loan draws", amount: Math.round(periodBoxingRxLoanAmt) },
    { label: "SoFi/Kinecta funding BoxingRX", amount: Math.round(periodBrxPersonalLoansAmt) },
    { label: "BoxingRX loan repayments", amount: -Math.round(periodBoxingRxRepayAmt) },
    { label: "BoxingRX refunds", amount: -Math.round(periodBoxingRxRefundAmt) },
    { label: "Fixed loan payments (mortgage/auto/student)", amount: Math.round(periodFixedLoanPayments) },
    { label: "Interest (accrued, est.)", amount: Math.round(periodInterestAccrued) },
  ].filter((r) => r.amount !== 0);

  return {
    periodIncome,
    periodRefunds,
    totalCashOut,
    breakdown,
    boxingRxNetFunding: periodBoxingRxLoanAmt - periodBoxingRxRepayAmt,
    boxingRxNetFundingItems,
    interestAccrued: periodInterestAccrued,
    interestAccruedItems,
    interestAddBack: periodInterestAddBack,
    interestInLoanPayments: periodInterestInLoanPayments,
    txIds: {
      jamieGifts: new Set(txs.filter((t) => t.amount < 0 && baseFilter(t) && isJamieGiftCategory(t.category)).map((t) => t.id)),
      boxingRxExpense: new Set(txs.filter((t) => t.amount < 0 && baseFilter(t) && isBoxingRxTx(t)).map((t) => t.id)),
      boxingRxPersonalLoans: new Set(brxPersonalLoanTxs.map((t) => t.id)),
      fixedLoanPayments: new Set(txs.filter((t) => t.amount < 0 && isFixedLoanCategory(t.category) && baseFilter(t)).map((t) => t.id)),
      // Same test /personal and the interest matcher use: the generic
      // "Debt & Interest" parent alone (a plain loan payment) is not interest.
      interestCharges: new Set(
        txs.filter((t) => t.amount < 0 && baseFilter(t) && isInterestChargeTxn(t)).map((t) => t.id),
      ),
    },
  };
}
