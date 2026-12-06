// "In transit from Stripe" for the current month's Stripe-fed income rows
// (Recurring Memberships, One-Time, Guest Passes, Products) — money Stripe has
// already charged whose payout hasn't been booked to the bank yet.
//
// Each row used to project as max(posted, that bucket's Stripe gross) on its
// own. That is only right when the payout auto-split files every dollar in the
// same row Stripe classifies it in. It often doesn't: in Oct 2026 the split
// filed $2,340 + $2,070 of challenge sales under Recurring Memberships while
// Stripe called them One-Time. Recurring then sat ABOVE its Stripe gross (so
// max() kept the posted figure, misfiled dollars and all) while One-Time sat
// far BELOW its Stripe gross (so max() added the same dollars back as "in
// transit") — about $3,600 of income counted twice.
//
// The money the bank hasn't seen yet is a property of the whole group, not of
// each row: Σ Stripe gross − Σ posted. So each row's own shortfall still says
// WHERE the in-transit money belongs, but the rows' shortfalls are scaled down
// together until they add up to no more than the group's. When every row is
// filed correctly the two agree and nothing changes.
//
// Shared by the API (lib/business-budget-data.ts), the P&L (Budget) screen
// (components/BusinessBudgetGrouped.tsx) and the Overview projection
// (app/business/components/ProjectionContext.tsx) so the three can't drift.

export type StripeInTransitBucket = {
  key: string;
  /** What the books have posted to this row so far this month. */
  posted: number;
  /** Stripe gross for this bucket's charges that deposit this month. */
  gross: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Per-bucket in-transit amount, capped so the group never exceeds Σ gross − Σ posted. */
export function capStripeInTransit(buckets: StripeInTransitBucket[]): Map<string, number> {
  const shortfalls = buckets.map((b) => Math.max(0, b.gross - b.posted));
  const shortfallSum = shortfalls.reduce((s, v) => s + v, 0);
  const groupInTransit = Math.max(
    0,
    buckets.reduce((s, b) => s + b.gross, 0) - buckets.reduce((s, b) => s + b.posted, 0),
  );
  const factor = shortfallSum > 0 ? Math.min(1, groupInTransit / shortfallSum) : 0;
  return new Map(buckets.map((b, i) => [b.key, round2(shortfalls[i] * factor)]));
}
