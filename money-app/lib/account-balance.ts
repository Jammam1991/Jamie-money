// Plaid sometimes reports `current_balance = 0` for line-of-credit accounts
// because the institution exposes only the *available* credit, not the
// outstanding draw. PenFed's "Fixed Rate Personal Line of Credit" is the
// known case: current=0, available=4475.82, limit=20000 → real owed = 15524.18.
//
// When that pattern shows up, derive owed from (limit - available) instead of
// trusting the zero. If we don't have a limit yet (e.g. Plaid hasn't returned
// it on this sync), fall back to current_balance so behavior is unchanged.
//
// A line you actually paid off reports the same zero, and right after a payoff
// its available credit usually lags: the bank holds the credit back until the
// payment clears. KeyBank 3503 on 11/21/2026: current 0 (the bank's own app
// says "Principal Balance $0.00"), limit 14,500, available still 3,052.66 —
// so limit - available put the pre-payoff $11,447.34 back on the Debt page.
// The line's own feed tells the two apart: $12,519.36 had been paid in since
// the last draw. When the payments since the last draw cover what we would
// derive, the zero is a payoff and we believe it (see paidSinceLastDraw).

export type PlaidAccountLike = {
  type?: string | null;
  subtype?: string | null;
  current_balance?: number | null;
  available_balance?: number | null;
  credit_limit?: number | null;
};

export function isLineOfCredit(a: PlaidAccountLike): boolean {
  const subtype = (a.subtype ?? "").toLowerCase();
  return (
    (a.type === "loan" || a.type === "credit") &&
    (subtype === "line of credit" || subtype === "line_of_credit")
  );
}

/** Interest and payments round differently at every bank; a dollar of slack. */
const PAYOFF_TOLERANCE = 1;

export type EffectiveOwedOpts = {
  /**
   * Money paid into this line since its last draw, from paidSinceLastDraw().
   * Omit when the feed wasn't read; the zero is then overridden as before.
   */
  paidSinceLastDraw?: number | null;
};

/** (limit - available) when the bank reported a zero we'd override, else null. */
export function derivedLocOwed(a: PlaidAccountLike): number | null {
  if (!isLineOfCredit(a)) return null;
  if ((a.current_balance ?? 0) > 0) return null;
  const limit = a.credit_limit;
  const available = a.available_balance;
  if (limit == null || available == null) return null;
  return Math.max(0, Number(limit) - Number(available));
}

/** True when the payments since the last draw explain a reported zero. */
export function zeroIsPayoff(derived: number, paid: number | null | undefined): boolean {
  return paid != null && derived > 0 && paid >= derived - PAYOFF_TOLERANCE;
}

export function effectiveOwedBalance(a: PlaidAccountLike, opts: EffectiveOwedOpts = {}): number {
  const current = a.current_balance ?? 0;
  const derived = derivedLocOwed(a);
  if (derived == null) return current;
  if (zeroIsPayoff(derived, opts.paidSinceLastDraw)) return 0;
  return derived;
}

/** One row of a line of credit's own feed. Positive = money into the line. */
export type LocFeedRow = { amount: number | string | null; category: string | null };

// Charges add to what's owed without being a draw. Interest on these lines is
// often booked by hand after the fact, so one dated after a payoff must not
// hide the payment behind it.
const CHARGE_CATEGORY = /^(debt & interest|fees)/i;

/**
 * Money paid into a line of credit since its last draw. Walks the line's own
 * feed from the newest row back and stops at the first draw (money out that
 * isn't an interest charge or fee). Charges on the way are netted out.
 *
 * Stopping at the draw is what keeps a bank that hides its draws (PenFed)
 * honest: pay the line off, draw again, and the old payoff no longer counts.
 */
export function paidSinceLastDraw(rowsNewestFirst: LocFeedRow[]): number {
  let net = 0;
  for (const r of rowsNewestFirst) {
    const amt = Number(r.amount ?? 0);
    if (!Number.isFinite(amt) || amt === 0) continue;
    if (amt < 0 && !CHARGE_CATEGORY.test(r.category ?? "")) break;
    net += amt;
  }
  return Math.max(0, Math.round(net * 100) / 100);
}
