import { getUpcomingStripePayouts } from "./stripe-upcoming-payouts";

export type BucketMember = {
  name: string;   // member name, or a payout-level label when Stripe gives no breakdown
  amount: number; // net dollars
  date: string;   // YYYY-MM-DD — the day the money LANDS in the bank (payout arrival)
  chargeDate?: string; // YYYY-MM-DD — the day the member's card is charged (when known)
};

export type StripeDepositBucket = {
  startDay: number;    // first day-of-month in the window (1, 6, 11, …)
  endDay: number;      // last day-of-month in the window (5, 10, …, 31)
  amount: number;      // projected net deposits for the window, dollars
  dueDate: string;     // YYYY-MM-DD — first projected arrival in the window
  windowStart: string; // YYYY-MM-DD
  windowEnd: string;   // YYYY-MM-DD
  members: BucketMember[]; // what makes up `amount`, chronological by arrival
};

// Day-of-month windows the payouts get grouped into. One row per window keeps
// the Recurring page readable — a daily-payout Stripe account would otherwise
// add ~22 rows a month.
const WINDOWS: [number, number][] = [
  [1, 5],
  [6, 10],
  [11, 15],
  [16, 20],
  [21, 25],
  [26, 31],
];

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Group the Stripe deposit forecast (lib/stripe-upcoming-payouts.ts — the same
 * engine the business cash-flow projection uses) into 5-day day-of-month
 * windows, so the Recurring page can show "Stripe Deposits (Days 1–5)" style
 * income rows instead of one row per daily payout.
 *
 * Each window uses its NEXT COMPLETE occurrence: windows that already started
 * this month roll to next month, so every bucket always covers a full window
 * of projected payouts (a partially-elapsed window would undercount).
 */
export async function getStripeDepositBuckets(now = new Date()): Promise<StripeDepositBucket[]> {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayDay = today.getDate();

  // Furthest window end is ~36 days out (e.g. on the 2nd, "Days 1–5" rolls to
  // next month); 50 days of forecast covers every case with margin.
  const payouts = await getUpcomingStripePayouts(50);
  if (payouts.length === 0) return [];

  const buckets: StripeDepositBucket[] = [];
  for (const [startDay, endDay] of WINDOWS) {
    // Next complete occurrence: this month only if the window starts after today.
    const monthOffset = startDay > todayDay ? 0 : 1;
    const y = today.getFullYear();
    const m = today.getMonth() + monthOffset;
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    if (startDay > daysInMonth) continue; // e.g. no "Days 29–31" in February
    const windowStart = iso(new Date(Date.UTC(y, m, startDay)));
    const windowEnd = iso(new Date(Date.UTC(y, m, Math.min(endDay, daysInMonth))));

    let amount = 0;
    let dueDate = "";
    const members: BucketMember[] = [];
    for (const p of payouts) {
      if (p.arrival_date < windowStart || p.arrival_date > windowEnd) continue;
      if (p.amount <= 0) continue;
      amount += p.amount;
      if (!dueDate || p.arrival_date < dueDate) dueDate = p.arrival_date;
      if (p.members && p.members.length > 0) {
        // Per-member projection — we know exactly whose charges are batched in.
        // `date` is the payout's bank-arrival day (what this bucket groups by);
        // the member's charge day rides along so the UI can show both.
        for (const m of p.members) {
          members.push({ name: m.name, amount: m.amount, date: p.arrival_date, chargeDate: m.date });
        }
      } else {
        // Confirmed/settling payouts carry no member breakdown — show the
        // payout itself so the list still sums to the bucket amount.
        const label = p.status === "pending" || p.status === "in_transit"
          ? "Confirmed payout (already on its way)"
          : p.status === "incoming"
            ? "Charges settling (exact Stripe amount)"
            : "Projected payout";
        members.push({ name: label, amount: p.amount, date: p.arrival_date });
      }
    }
    if (amount <= 0) continue;
    // Chronological by bank-arrival day, biggest first within a day.
    members.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);

    buckets.push({
      startDay,
      endDay,
      amount: Math.round(amount * 100) / 100,
      dueDate: dueDate || windowStart,
      windowStart,
      windowEnd,
      members,
    });
  }
  return buckets;
}
