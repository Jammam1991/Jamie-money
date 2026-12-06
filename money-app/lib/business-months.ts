// Shared helpers for business API endpoints that work with month ranges.
// Keeps the URL-param parsing and date-window math in one place so the
// single-month (summary) and multi-month (months, categories) endpoints
// stay aligned.

import { todayLocalISO } from "./date-utils";

export type MonthRange = {
  from: string; // "YYYY-MM"
  to: string;   // "YYYY-MM" (inclusive)
  start: string; // "YYYY-MM-DD" — first day of `from`
  end: string;   // "YYYY-MM-DD" — last day of `to`
  months: string[]; // every month in [from..to], e.g. ["2026-01", "2026-02", ...]
};

export type ParseError = { error: string };

const MONTH_RE = /^\d{4}-\d{2}$/;

// Accepts `?month=YYYY-MM` (single) OR `?from=YYYY-MM&to=YYYY-MM` (range).
// If only one of from/to is set, the other defaults to it (single month).
// If nothing is set, defaults to the current UTC month.
export function parseMonthRange(url: URL): MonthRange | ParseError {
  const monthParam = url.searchParams.get("month");
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");

  // Single month overrides range params if both are set.
  const from = monthParam ?? fromParam ?? toParam ?? currentMonth();
  const to = monthParam ?? toParam ?? fromParam ?? from;

  if (!MONTH_RE.test(from)) return { error: `from/month must be YYYY-MM (got "${from}")` };
  if (!MONTH_RE.test(to)) return { error: `to must be YYYY-MM (got "${to}")` };
  if (from > to) return { error: `from (${from}) must be <= to (${to})` };

  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  const start = `${from}-01`;
  const end = new Date(Date.UTC(ty, tm, 0)).toISOString().slice(0, 10);

  // Enumerate every month between from and to (inclusive). Capped so a
  // misuse like ?from=2020-01&to=2090-12 can't sweep 70 years of data.
  const months: string[] = [];
  let y = fy;
  let m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (months.length > 60) return { error: "range too large (max 60 months)" };
  }

  return { from, to, start, end, months };
}

function currentMonth(): string {
  return todayLocalISO().slice(0, 7);
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
