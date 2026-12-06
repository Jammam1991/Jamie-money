import type Stripe from "stripe";

/**
 * The payout of exactly `amountCents` whose arrival day is closest to the bank
 * deposit's day.
 *
 * Two days in a row can each pay out one $199 membership ($192.93 each). Taking
 * the first same-amount payout Stripe lists (newest first) gave BOTH deposits
 * the newer payout, so one day's charge was booked twice and the other's never.
 * The deposit lands on (or the day after) its own payout's arrival date, so the
 * nearest arrival is the right one. Ties go to the earlier payout.
 */
export function closestSameAmountPayout(
  payouts: readonly Stripe.Payout[],
  amountCents: number,
  depositDateMs: number,
): Stripe.Payout | undefined {
  const depositSec = depositDateMs / 1000;
  return payouts
    .filter((p) => p.amount === amountCents)
    .sort(
      (a, b) =>
        Math.abs(a.arrival_date - depositSec) - Math.abs(b.arrival_date - depositSec) ||
        a.arrival_date - b.arrival_date,
    )[0];
}

/** Another bank deposit of the same amount near this one (its own row id). */
export type SameAmountDeposit = { id: string; date: string };

const DAY_MS = 86_400_000;
// A deposit is never more than a few days from its own payout's arrival.
const MAX_GAP_DAYS = 4;

/**
 * Like closestSameAmountPayout, but no two nearby deposits of the same amount
 * can end up on the same payout.
 *
 * The nearest-day rule alone still doubles up when the bank posts a day after
 * Stripe's arrival date: payouts arriving Mon and Tue, deposits on Tue and
 * Wed. Tue's deposit is nearest the Tue payout, and so is Wed's, so both took
 * it and Monday's money was never used. Deposits and payouts both happen in
 * date order, so this pairs them in that order (first deposit with the first
 * payout, and so on), matching as many as it can and, among those pairings,
 * keeping the dates as close as possible. Ties on the same day go by row id so
 * every deposit's lookup agrees on the same pairing.
 *
 * Falls back to the nearest payout when there is only one candidate, no
 * neighbour, or this deposit is left unpaired.
 */
export function pairedSameAmountPayout(
  payouts: readonly Stripe.Payout[],
  amountCents: number,
  deposit: SameAmountDeposit,
  neighbours: readonly SameAmountDeposit[],
): Stripe.Payout | undefined {
  const depositMs = new Date(deposit.date).getTime();
  const nearest = closestSameAmountPayout(payouts, amountCents, depositMs);
  const same = payouts
    .filter((p) => p.amount === amountCents)
    .sort((a, b) => a.arrival_date - b.arrival_date || a.id.localeCompare(b.id));
  const others = neighbours.filter((n) => {
    if (n.id === deposit.id) return false;
    const gap = Math.abs(new Date(n.date).getTime() - depositMs) / DAY_MS;
    return Number.isFinite(gap) && gap <= MAX_GAP_DAYS;
  });
  if (same.length < 2 || others.length === 0) return nearest;

  const deps = [deposit, ...others]
    .map((d) => ({ id: d.id, day: new Date(d.date).getTime() / DAY_MS }))
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  const arrivals = same.map((p) => p.arrival_date / 86_400);

  // f[i][j]: best (pairs, then -total gap) using the first i deposits and the
  // first j payouts, keeping both in date order.
  const n = deps.length;
  const m = same.length;
  const BIG = 1_000;
  const f: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const gap = Math.abs(deps[i - 1]!.day - arrivals[j - 1]!);
      const pair = gap <= MAX_GAP_DAYS ? f[i - 1]![j - 1]! + BIG - gap : -Infinity;
      f[i]![j] = Math.max(f[i - 1]![j]!, f[i]![j - 1]!, pair);
    }
  }
  // Walk back to see which payout this deposit got.
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const gap = Math.abs(deps[i - 1]!.day - arrivals[j - 1]!);
    if (gap <= MAX_GAP_DAYS && f[i]![j] === f[i - 1]![j - 1]! + BIG - gap) {
      if (deps[i - 1]!.id === deposit.id) return same[j - 1];
      i--; j--;
    } else if (f[i]![j] === f[i - 1]![j]) {
      if (deps[i - 1]!.id === deposit.id) return nearest;
      i--;
    } else {
      j--;
    }
  }
  return nearest;
}
