// Statement windows for reconciling, shared by Personal and Business.
//
// A statement closes on the same day every month (the 4th, the 30th, the last
// day). The next one starts the day after the last one closed and ends on that
// closing day in the following month — clamped when the month is shorter.
//
// Copying the last window's LENGTH (or adding a month to the end date) drifts:
// after Oct 1–31 it gave Nov 1 → Dec 1, after Jan 1–31 Feb 1 → Mar 3, after
// Feb 1–28 Mar 1 → Mar 28. Rows on the overlap day then landed in the wrong
// statement or in none.
//
// All math is on the plain "YYYY-MM-DD" string in UTC, so it never slips a day
// across time zones.

type YMD = { y: number; m: number; d: number }; // m is 1-12

function parse(iso: string): YMD {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return { y, m, d };
}

function fmt(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function shiftMonth(y: number, m: number, by: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + by;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

export function addDaysISO(iso: string, days: number): string {
  const { y, m, d } = parse(iso);
  return fmt(y, m, d + days);
}

/** `closeDay` in that month, or the month's last day when it's shorter (31 = last day). */
function onCloseDay(y: number, m: number, closeDay: number): string {
  return fmt(y, m, Math.min(closeDay, daysInMonth(y, m)));
}

/**
 * The day of the month a statement closes on, from one window. 31 means "the
 * last day of the month".
 *
 * The end date is the bank's closing date, but a short month clamps it: a card
 * closing on the 30th ends Jan 31–Feb 28. The start date (the day after the
 * previous close) tells the two apart, so Feb 28 after a Feb 1 start means
 * "month end", and Feb 28 after a Jan 31 start means "the 30th".
 */
export function closingDay(start: string | null, end: string): number {
  const e = parse(end);
  const lastDay = e.d === daysInMonth(e.y, e.m);
  if (!start) return lastDay ? 31 : e.d;
  const s = parse(start).d;
  const fromStart = s === 1 ? 31 : s - 1;
  return lastDay && fromStart > e.d ? fromStart : e.d;
}

/** The window right after the last one. Null when there is no last one. */
export function nextStatementWindow(
  lastStart: string | null,
  lastEnd: string | null,
): { start: string; end: string } | null {
  if (!lastEnd) return null;
  const close = closingDay(lastStart, lastEnd);
  const e = parse(lastEnd);
  const next = shiftMonth(e.y, e.m, 1);
  return { start: addDaysISO(lastEnd, 1), end: onCloseDay(next.y, next.m, close) };
}

/** The window right before the given one — for filling history backward. */
export function prevStatementWindow(
  firstStart: string | null,
  firstEnd: string | null,
): { start: string; end: string } | null {
  if (!firstStart) return null;
  const end = addDaysISO(firstStart, -1);
  const close = firstEnd ? closingDay(firstStart, firstEnd) : closingDay(null, end);
  const e = parse(end);
  const before = shiftMonth(e.y, e.m, -1);
  return { start: addDaysISO(onCloseDay(before.y, before.m, close), 1), end };
}

/**
 * The natural end for a statement starting on `start`: the day before the same
 * date next month, clamped (May 1 → May 31, May 5 → Jun 4, Jan 31 → Feb 28).
 */
export function statementEndForStart(start: string): string {
  const s = parse(start);
  if (s.d === 1) return fmt(s.y, s.m, daysInMonth(s.y, s.m));
  const next = shiftMonth(s.y, s.m, 1);
  return onCloseDay(next.y, next.m, s.d - 1);
}
