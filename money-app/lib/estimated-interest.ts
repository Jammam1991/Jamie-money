// ── Interest we can't read off a feed ──────────────────────────────────────
// Jamie's cards aren't linked to Plaid — the only thing we ever see is a
// balance snapshot lifted off his credit report, weeks or months apart. So no
// interest charge ever lands in the ledger for them, and every "what does this
// debt cost" figure silently read $0.
//
// This estimates it the only way the data allows: last known balance × APR ÷ 12,
// month by month. It is explicitly an ESTIMATE and every caller must label it
// as one — the real statement figure will differ (payment timing, promo rates,
// a balance that moved mid-month).
//
// Deliberately NOT a general "estimate interest everywhere" helper: accounts
// with a live feed already post real interest rows, and back-projecting
// interest onto them would double-count. Callers pass in the specific accounts
// that have no other source.

const YTD_SNAPSHOT_NOTE = "__ytd_snapshot__";

export type InterestEstimateAccount = {
  id: string;
  name: string;
  /** Today's balance — the fallback when no dated reading covers a month. */
  balance: number;
  /** Annual percentage rate, e.g. 26.98. No APR (0/null) → no estimate. */
  interest_rate: number | null;
};

export type BalanceReading = {
  account_id: string;
  date: string;
  balance: number | null;
  note?: string | null;
};

export type InterestEstimate = {
  /** Total estimated interest across every account, for the whole period. */
  total: number;
  /** Per account, biggest first. */
  byAccount: Array<{ id: string; name: string; apr: number; amount: number }>;
  /** Per calendar month (YYYY-MM), oldest first. */
  months: Array<{ month: string; amount: number }>;
};

const EMPTY: InterestEstimate = { total: 0, byAccount: [], months: [] };

const monthKey = (iso: string) => iso.slice(0, 7);
const lastDayOfMonth = (year: number, month1: number) => new Date(year, month1, 0).getDate();

/** Months (YYYY-MM) from `start` through `end`, inclusive. */
function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const endY = Number(end.slice(0, 4));
  const endM = Number(end.slice(5, 7));
  // 600 months = 50 years; a guard, not a real limit.
  for (let i = 0; i < 600 && (y < endY || (y === endY && m <= endM)); i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/**
 * Estimated interest for `accounts` over [start, end], never past `today`.
 *
 * For each month we take the most recent balance reading dated on or before
 * that month's end and charge APR/12 against it. A month before an account's
 * first reading is skipped — we don't know the balance existed, and inventing
 * one would back-project debt that may not have been there. The month that
 * contains `today` is prorated by days elapsed so a mid-month view doesn't
 * bill a full month of interest that hasn't accrued yet.
 */
export function estimateInterestForPeriod(
  accounts: InterestEstimateAccount[],
  readings: BalanceReading[],
  opts: { start: string | null; end: string | null; today: string },
): InterestEstimate {
  const withApr = accounts.filter((a) => Number(a.interest_rate ?? 0) > 0);
  if (withApr.length === 0) return EMPTY;

  const end = (opts.end && opts.end < opts.today ? opts.end : opts.today);
  // No start (All Time) → walk back to the earliest reading we hold.
  const earliestReading = readings
    .filter((r) => r.balance !== null && r.note !== YTD_SNAPSHOT_NOTE)
    .reduce<string | null>((min, r) => (min === null || r.date < min ? r.date : min), null);
  const start = opts.start ?? earliestReading ?? end;
  if (start > end) return EMPTY;

  const byAccountReadings = new Map<string, Array<{ date: string; balance: number }>>();
  for (const r of readings) {
    if (r.balance === null || r.note === YTD_SNAPSHOT_NOTE) continue;
    const list = byAccountReadings.get(r.account_id) ?? [];
    list.push({ date: r.date, balance: Number(r.balance) });
    byAccountReadings.set(r.account_id, list);
  }
  for (const list of byAccountReadings.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const months = monthsBetween(monthKey(start), monthKey(end));
  const todayMonth = monthKey(opts.today);
  const todayDay = Number(opts.today.slice(8, 10));

  const perMonth = new Map<string, number>();
  const perAccount = new Map<string, number>();

  for (const acct of withApr) {
    const apr = Number(acct.interest_rate);
    const list = byAccountReadings.get(acct.id) ?? [];
    for (const month of months) {
      const y = Number(month.slice(0, 4));
      const m = Number(month.slice(5, 7));
      const monthEnd = `${month}-${String(lastDayOfMonth(y, m)).padStart(2, "0")}`;
      // Latest reading at or before this month's end.
      let balance: number | null = null;
      for (const r of list) {
        if (r.date <= monthEnd) balance = r.balance;
        else break;
      }
      // Before the first reading we have nothing to charge interest against.
      // With no readings at all, fall back to today's balance — a manually
      // maintained account still costs money every month.
      if (balance === null) {
        if (list.length > 0) continue;
        balance = Number(acct.balance ?? 0);
      }
      if (balance <= 0) continue;

      let amount = (balance * apr) / 100 / 12;
      if (month === todayMonth) amount *= todayDay / lastDayOfMonth(y, m);
      if (amount <= 0) continue;

      perMonth.set(month, (perMonth.get(month) ?? 0) + amount);
      perAccount.set(acct.id, (perAccount.get(acct.id) ?? 0) + amount);
    }
  }

  const byAccount = withApr
    .map((a) => ({ id: a.id, name: a.name, apr: Number(a.interest_rate), amount: perAccount.get(a.id) ?? 0 }))
    .filter((a) => a.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  return {
    total: byAccount.reduce((s, a) => s + a.amount, 0),
    byAccount,
    months: [...perMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, amount]) => ({ month, amount })),
  };
}
