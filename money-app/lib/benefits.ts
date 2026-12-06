import { parseLocalDate } from "@/lib/date-utils";

export type Cadence = "monthly" | "quarterly" | "semiannual" | "annual" | "once";

export const CADENCE_LABEL: Record<Cadence, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "Twice a year",
  annual: "Once a year",
  once: "One-time",
};

// How many times a benefit resets per calendar year — used to project the
// total annual value of a benefit for the "value available this year" total.
export const CADENCE_PER_YEAR: Record<Cadence, number> = {
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
  once: 1,
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function lastDayOfMonth(year: number, month1to12: number): number {
  return new Date(year, month1to12, 0).getDate();
}

/** The key identifying which period `date` (YYYY-MM-DD) falls into for a given cadence. */
export function periodKeyFor(dateIso: string, cadence: Cadence): string {
  const d = parseLocalDate(dateIso);
  const y = d.getFullYear();
  const m = d.getMonth() + 1; // 1-12
  switch (cadence) {
    case "monthly":
      return `${y}-${pad2(m)}`;
    case "quarterly":
      return `${y}-Q${Math.ceil(m / 3)}`;
    case "semiannual":
      return `${y}-${m <= 6 ? "H1" : "H2"}`;
    case "annual":
      return `${y}`;
    case "once":
      return "once";
  }
}

/** Human label for a period key, e.g. "2026-08" -> "August 2026", "2026-Q3" -> "Q3 2026". */
export function periodLabel(periodKey: string): string {
  if (periodKey === "once") return "One-time";
  const monthMatch = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const [, y, m] = monthMatch;
    const d = new Date(Number(y), Number(m) - 1, 1);
    return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }
  const quarterMatch = periodKey.match(/^(\d{4})-Q(\d)$/);
  if (quarterMatch) return `Q${quarterMatch[2]} ${quarterMatch[1]}`;
  const halfMatch = periodKey.match(/^(\d{4})-H(\d)$/);
  if (halfMatch) return `${halfMatch[2] === "1" ? "Jan–Jun" : "Jul–Dec"} ${halfMatch[1]}`;
  return periodKey; // plain year
}

/** Short chip label for a period key, e.g. "2026-08" -> "Jan", "2026-Q3" -> "Q3". */
export function periodShortLabel(periodKey: string): string {
  if (periodKey === "once") return "Once";
  const monthMatch = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const d = new Date(Number(monthMatch[1]), Number(monthMatch[2]) - 1, 1);
    return d.toLocaleDateString("en-US", { month: "short" });
  }
  const quarterMatch = periodKey.match(/^(\d{4})-Q(\d)$/);
  if (quarterMatch) return `Q${quarterMatch[2]}`;
  const halfMatch = periodKey.match(/^(\d{4})-H(\d)$/);
  if (halfMatch) return `H${halfMatch[2]}`;
  return periodKey;
}

/** Every period a benefit resets through in `year` (Jan 1 - Dec 31). "once" is a single, year-independent period. */
export function periodsInYear(year: number, cadence: Cadence): Array<{ period_key: string; period_end: string | null }> {
  switch (cadence) {
    case "monthly":
      return Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        return { period_key: `${year}-${pad2(m)}`, period_end: `${year}-${pad2(m)}-${pad2(lastDayOfMonth(year, m))}` };
      });
    case "quarterly":
      return [1, 2, 3, 4].map((q) => {
        const endMonth = q * 3;
        return { period_key: `${year}-Q${q}`, period_end: `${year}-${pad2(endMonth)}-${pad2(lastDayOfMonth(year, endMonth))}` };
      });
    case "semiannual":
      return [1, 2].map((h) => {
        const endMonth = h === 1 ? 6 : 12;
        return { period_key: `${year}-H${h}`, period_end: `${year}-${pad2(endMonth)}-${pad2(lastDayOfMonth(year, endMonth))}` };
      });
    case "annual":
      return [{ period_key: `${year}`, period_end: `${year}-12-31` }];
    case "once":
      return [{ period_key: "once", period_end: null }];
  }
}

/** Days remaining until (and including) `endIso`, relative to `todayIso`. Negative if past. */
export function daysUntil(todayIso: string, endIso: string): number {
  const today = parseLocalDate(todayIso);
  const end = parseLocalDate(endIso);
  return Math.round((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}
