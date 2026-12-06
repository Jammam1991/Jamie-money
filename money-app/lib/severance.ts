/**
 * The "S" switch on the overviews: take severance pay out of every total so
 * Chris can see what the month would have looked like without it.
 *
 * Severance is a one-off windfall (Nov 2026: $67,248.70 from Comerica, filed
 * under "Personal Income:Bonus:Severance"). Left in, it swamps a month's cash
 * flow — "You're ahead $56k" when the ordinary month was behind. The switch
 * drops those rows at the source, right after each overview fetches its
 * transactions, so every figure downstream (hero, P&L, cash flow, charts,
 * drill-downs) recomputes without them and can't disagree with each other.
 *
 * Balance-measured cards (Net Worth, debt-over-time) are NOT touched: they
 * read real account balances, and there is no honest way to guess what those
 * balances would have been had the money never arrived. Debt Added is the
 * exception: the debt payments the severance itself made are put back on the
 * balances (lib/severance-debt.ts), because a paydown funded by the severance
 * read as good news under "No severance".
 *
 * Pure module — no `next/headers` — so it's safe to import from anywhere. The
 * cookie read/write lives in lib/severance-actions.ts.
 */

export const SEVERANCE_COOKIE = "severance-filter";

const SEVERANCE_RE = /\bseverance\b/i;

/** True for any category path with a "Severance" segment, at any depth. */
export function isSeveranceCategory(category: unknown): boolean {
  return typeof category === "string" && SEVERANCE_RE.test(category);
}

export function isSeveranceRow(row: { category?: unknown }): boolean {
  return isSeveranceCategory(row.category);
}

/** The rows with every severance posting removed. */
export function dropSeverance<T extends { category?: unknown }>(rows: T[]): T[] {
  return rows.filter((r) => !isSeveranceRow(r));
}

/** Signed sum of the severance postings in `rows`. */
export function severanceTotal(rows: Array<{ category?: unknown; amount?: unknown }>): number {
  let sum = 0;
  for (const r of rows) {
    if (isSeveranceRow(r)) sum += Number(r.amount ?? 0) || 0;
  }
  return sum;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * The overview hero's note under "No severance": what was left out, the pay
 * itself and the Large Paydowns it paid for (lib/severance-debt.ts).
 */
export function severanceNote(severanceInPeriod: number, paydownsRemoved: number): string {
  const paydowns = paydownsRemoved > 0.5 ? usd(paydownsRemoved) : null;
  if (severanceInPeriod > 0) {
    return paydowns
      ? `Leaving out the ${usd(severanceInPeriod)} severance pay and the ${paydowns} in loan paydowns it paid for.`
      : `Leaving out the ${usd(severanceInPeriod)} severance pay.`;
  }
  return paydowns
    ? `Leaving out the ${paydowns} in loan paydowns the severance paid for.`
    : "Severance pay is left out (none came in this period).";
}
