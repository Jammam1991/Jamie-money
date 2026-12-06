// PeriodValue covers the fixed dropdown options plus a parametrized
// "specific calendar month" value of the form `m:YYYY-MM` (e.g. `m:2026-03`
// for March 2026). The dynamic form lets the filter list include every
// month of the current year up to the previous month.
export type PeriodValue =
  | "this_month"
  | "last_month"
  | "next_month"
  | "this_quarter"
  | "ytd"
  | "last_year"
  | "custom"
  | "all_time"
  | "boxingrx"
  | `m:${string}`;

/**
 * The day the gym became Chris's — where the "BoxingRX" period starts.
 *
 * The books also hold Montier's pre-acquisition history (2023 through Nov 26,
 * 2024: ~$108k of Jamie-era income against almost no cost), which is real
 * ledger data and would wreck any all-time read of how CHRIS's gym has done.
 * That's why it's a named constant rather than a literal: the shared-access
 * feed has to cut 2024 on the same day this period does, and two copies of the
 * date in two places is exactly how the two would drift apart.
 */
export const BOXINGRX_ERA_START = "2024-11-27";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const FIXED_LABELS = {
  this_month: "This Month",
  this_quarter: "QTD",
  ytd: "YTD",
  last_year: "Last Year",
  custom: "Custom",
  all_time: "All Time",
  boxingrx: "BoxingRX",
} as const;

// Kept for the few callers that still index by the fixed keys. `last_month`
// resolves to the literal "Last Month" — for the dropdown / page-header
// label use `formatPeriodLabel(period, today)` instead so it shows the
// actual month name (e.g. "April").
export const PERIOD_SHORT: Record<Exclude<PeriodValue, `m:${string}`>, string> = {
  ...FIXED_LABELS,
  last_month: "Last Month",
  next_month: "Next Month",
};

function parseSpecificMonth(p: string): { year: number; month: number } | null {
  const match = p.match(/^m:(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1]!, 10);
  const month = parseInt(match[2]!, 10); // 1-12
  if (!Number.isFinite(year) || month < 1 || month > 12) return null;
  return { year, month };
}

export function formatPeriodLabel(p: PeriodValue, today: Date = new Date()): string {
  if (p === "this_month") return MONTH_NAMES[today.getMonth()]!;
  if (p === "this_quarter") return FIXED_LABELS.this_quarter;
  if (p === "ytd") return FIXED_LABELS.ytd;
  if (p === "last_year") return FIXED_LABELS.last_year;
  if (p === "custom") return FIXED_LABELS.custom;
  if (p === "all_time") return FIXED_LABELS.all_time;
  if (p === "boxingrx") return FIXED_LABELS.boxingrx;
  if (p === "last_month") {
    const d = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    return MONTH_NAMES[d.getMonth()]!;
  }
  if (p === "next_month") {
    const d = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    return MONTH_NAMES[d.getMonth()]!;
  }
  const parsed = parseSpecificMonth(p);
  if (parsed) {
    const label = MONTH_NAMES[parsed.month - 1]!;
    return parsed.year === today.getFullYear() ? label : `${label} ${parsed.year}`;
  }
  return FIXED_LABELS.this_month;
}

// Transaction LISTS and exports: "All Time" must also show rows dated after
// today (a bill typed in ahead of time). Ending it today made such a row look
// like it never saved. Totals and reports keep getPeriodRange's end (today).
export const ALL_TIME_LIST_END = "2999-12-31";
export function getListPeriodRange(
  p: PeriodValue,
  today: Date,
  customFrom?: string,
  customTo?: string,
): { start: string; end: string } {
  const r = getPeriodRange(p, today, customFrom, customTo);
  return p === "all_time" ? { ...r, end: ALL_TIME_LIST_END } : r;
}

export function getPeriodRange(
  p: PeriodValue,
  today: Date,
  customFrom?: string,
  customTo?: string,
): { start: string; end: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const startOfMonth = (yr: number, mo: number) => iso(new Date(yr, mo, 1));
  const endOfMonth = (yr: number, mo: number) => iso(new Date(yr, mo + 1, 0));
  switch (p) {
    case "this_month":
      return { start: startOfMonth(y, m), end: endOfMonth(y, m) };
    case "last_month":
      return { start: startOfMonth(y, m - 1), end: endOfMonth(y, m - 1) };
    case "next_month":
      return { start: startOfMonth(y, m + 1), end: endOfMonth(y, m + 1) };
    case "this_quarter": {
      const qStart = m - (m % 3);
      return { start: startOfMonth(y, qStart), end: endOfMonth(y, qStart + 2) };
    }
    case "ytd":
      return { start: `${y}-01-01`, end: iso(today) };
    case "last_year":
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    case "custom": {
      // Use `||` not `??` so empty strings (e.g., ?from=&to=) fall through to
      // defaults. Otherwise range.end="" makes `d <= ""` false for every date
      // and every aggregation collapses to $0.
      //
      // Also reject malformed years. A native <input type="date"> left-pads the
      // year while you type (e.g. mid-typing "2026" the value is "0002-07-05"),
      // and that partial value can reach the URL. An end date in year 2 makes
      // `d <= end` false for every real transaction — the same $0 collapse. So
      // only honor a from/to whose year is in a sane window; otherwise default.
      const sane = (d?: string) =>
        d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number(d.slice(0, 4)) >= 2000 ? d : "";
      return {
        start: sane(customFrom) || `${y}-01-01`,
        end: sane(customTo) || iso(today),
      };
    }
    case "all_time":
      return { start: "2000-01-01", end: iso(today) };
    case "boxingrx":
      // Since the gym acquisition (Nov 27, 2024). Pre-acquisition "Chris loan
      // to business" funding transactions are pulled in separately by date
      // (see app/business/page.tsx) rather than by widening this range, so
      // ordinary pre-acquisition activity stays excluded.
      return { start: BOXINGRX_ERA_START, end: iso(today) };
    default: {
      const parsed = parseSpecificMonth(p);
      if (parsed) {
        const moIdx = parsed.month - 1;
        return { start: startOfMonth(parsed.year, moIdx), end: endOfMonth(parsed.year, moIdx) };
      }
      // Unknown period value — fall back to this_month.
      return { start: startOfMonth(y, m), end: endOfMonth(y, m) };
    }
  }
}

// Build the list of period options for the dropdown. Fully date-driven so
// the list rolls forward automatically on the first of each month:
//   • "This Month" always = today's current calendar month
//   • "Last Month" + every earlier month of the current year are labeled
//     by full month name (e.g. "April")
//   • Prior-year months extend the list back ~24 months total, labeled
//     "MMM YY" (e.g. "Dec 25", "Nov 24") so the user can jump straight to
//     historical data without opening the custom-date pickers.
// The 24-month window means we never carry stale hardcoded year blocks.
const HISTORY_MONTHS_BACK = 24;

export function buildPeriodOptions(today: Date = new Date()): { value: PeriodValue; label: string }[] {
  const yr = today.getFullYear();
  const moIdx = today.getMonth();

  const monthSlot = (year: number, monthIdx: number): { value: PeriodValue; label: string } => {
    const valueMonth = String(monthIdx + 1).padStart(2, "0");
    const label = year === yr
      ? MONTH_NAMES[monthIdx]!
      : `${MONTH_NAMES[monthIdx]!.slice(0, 3)} ${String(year).slice(2)}`;
    return { value: `m:${year}-${valueMonth}` as PeriodValue, label };
  };

  // Walk backwards from last month for HISTORY_MONTHS_BACK steps. First entry
  // is always last month (rendered as `last_month` so its range hits the
  // dedicated case in getPeriodRange), the rest become `m:YYYY-MM` slots.
  const history: { value: PeriodValue; label: string }[] = [];
  for (let i = 1; i <= HISTORY_MONTHS_BACK; i++) {
    const d = new Date(yr, moIdx - i, 1);
    if (i === 1) {
      history.push({ value: "last_month", label: MONTH_NAMES[d.getMonth()]! });
    } else {
      history.push(monthSlot(d.getFullYear(), d.getMonth()));
    }
  }

  // Split history at the current-year / prior-year boundary so the fixed
  // QTD/YTD/Last Year entries land between them (matching the legacy layout).
  const currentYearHistory = history.filter((opt) => {
    if (opt.value === "last_month") {
      return new Date(yr, moIdx - 1, 1).getFullYear() === yr;
    }
    const match = String(opt.value).match(/^m:(\d{4})-/);
    return match ? parseInt(match[1]!, 10) === yr : false;
  });
  const priorYearHistory = history.filter((opt) => !currentYearHistory.includes(opt));

  // Future months (3 ahead) for budget planning — farthest first so the
  // dropdown reads newest-at-top: Sep → Aug → Jul → Jun (this month) → May …
  const futureMonths: { value: PeriodValue; label: string }[] = [];
  for (let i = 3; i >= 1; i--) {
    const d = new Date(yr, moIdx + i, 1);
    const fy = d.getFullYear();
    const fm = d.getMonth();
    const valueMonth = String(fm + 1).padStart(2, "0");
    const name = fy === yr
      ? MONTH_NAMES[fm]!
      : `${MONTH_NAMES[fm]!.slice(0, 3)} ${String(fy).slice(2)}`;
    futureMonths.push({ value: `m:${fy}-${valueMonth}` as PeriodValue, label: `${name} (Budget)` });
  }

  return [
    ...futureMonths,
    { value: "this_month", label: MONTH_NAMES[moIdx]! },
    ...currentYearHistory,
    { value: "this_quarter", label: FIXED_LABELS.this_quarter },
    { value: "ytd", label: FIXED_LABELS.ytd },
    { value: "last_year", label: FIXED_LABELS.last_year },
    ...priorYearHistory,
    { value: "all_time", label: FIXED_LABELS.all_time },
    { value: "custom", label: FIXED_LABELS.custom },
  ];
}

export function getPreviousPeriodRange(
  p: PeriodValue,
  today: Date,
): { start: string; end: string } | null {
  const y = today.getFullYear();
  const m = today.getMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const startOfMonth = (yr: number, mo: number) => iso(new Date(yr, mo, 1));
  const endOfMonth = (yr: number, mo: number) => iso(new Date(yr, mo + 1, 0));
  switch (p) {
    case "this_month": {
      // Cap prior-month end at the same day-of-month as today so the comparison
      // reflects "where were we at this point last month" rather than the full month.
      const priorMonthLastDay = new Date(y, m, 0).getDate();
      const capDay = Math.min(today.getDate(), priorMonthLastDay);
      return { start: startOfMonth(y, m - 1), end: iso(new Date(y, m - 1, capDay)) };
    }
    case "last_month":
      return { start: startOfMonth(y, m - 2), end: endOfMonth(y, m - 2) };
    case "this_quarter": {
      const qStart = m - (m % 3);
      const prevQ = qStart - 3;
      return { start: startOfMonth(y, prevQ), end: endOfMonth(y, prevQ + 2) };
    }
    case "ytd":
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    case "last_year":
      return { start: `${y - 2}-01-01`, end: `${y - 2}-12-31` };
    case "custom":
    case "all_time":
    case "boxingrx":
      return null;
    default: {
      const parsed = parseSpecificMonth(p);
      if (parsed) {
        const moIdx = parsed.month - 2;
        const yr = moIdx < 0 ? parsed.year - 1 : parsed.year;
        const mo = ((moIdx % 12) + 12) % 12;
        return { start: startOfMonth(yr, mo), end: endOfMonth(yr, mo) };
      }
      return null;
    }
  }
}

// ─── Structured groups for the cascading PeriodPicker UI ───────────────────

export type PeriodMonthOption = { value: PeriodValue; label: string; isBudget?: boolean }
export type PeriodYearGroup = {
  key: string        // unique key: "budget" | "2026" | "2025" etc.
  label: string      // display label
  months: PeriodMonthOption[]
  isBudget?: boolean
}
export type PeriodStructure = {
  /** Shown at the top — always-visible quick picks */
  quickOptions: { value: PeriodValue; label: string }[]
  /** Year rows; each expands to show individual months */
  yearGroups: PeriodYearGroup[]
  /** Shown at the bottom — aggregate / utility options */
  bottomOptions: { value: PeriodValue; label: string }[]
}

export function buildPeriodStructure(today: Date = new Date()): PeriodStructure {
  const yr = today.getFullYear();
  const moIdx = today.getMonth(); // 0-based

  const pad = (n: number) => String(n).padStart(2, "0");

  // Future (budget) months — 3 ahead, farthest first
  const budgetMonths: PeriodMonthOption[] = [];
  for (let i = 3; i >= 1; i--) {
    const d = new Date(yr, moIdx + i, 1);
    const fy = d.getFullYear();
    const fm = d.getMonth();
    budgetMonths.push({
      value: `m:${fy}-${pad(fm + 1)}` as PeriodValue,
      label: MONTH_NAMES[fm]!,
      isBudget: true,
    });
  }

  // Build a map of year → months (past + present, most-recent first)
  // Walk back HISTORY_MONTHS_BACK months from the current month
  const yearMap = new Map<number, PeriodMonthOption[]>();
  for (let i = 0; i <= HISTORY_MONTHS_BACK; i++) {
    const d = new Date(yr, moIdx - i, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    const value = i === 0
      ? "this_month"
      : i === 1
        ? "last_month"
        : (`m:${y}-${pad(m + 1)}` as PeriodValue);
    const label = MONTH_NAMES[m]!;
    if (!yearMap.has(y)) yearMap.set(y, []);
    yearMap.get(y)!.push({ value, label });
  }

  // Sort years descending
  const sortedYears = Array.from(yearMap.keys()).sort((a, b) => b - a);

  const yearGroups: PeriodYearGroup[] = [];

  // Budget group (if any future months exist)
  if (budgetMonths.length > 0) {
    yearGroups.push({
      key: "budget",
      label: "Budget",
      months: budgetMonths,
      isBudget: true,
    });
  }

  for (const y of sortedYears) {
    yearGroups.push({
      key: String(y),
      label: String(y),
      months: yearMap.get(y)!,
    });
  }

  return {
    quickOptions: [
      { value: "this_month", label: "Current Month" },
      { value: "last_month", label: "Last Month" },
      { value: "all_time", label: "All Time" },
    ],
    yearGroups,
    bottomOptions: [
      { value: "this_quarter", label: "QTD" },
      { value: "ytd", label: "YTD" },
      { value: "last_year", label: "Last Year" },
      { value: "custom", label: "Custom…" },
    ],
  };
}

// Return a human-readable label for any PeriodValue (used by PeriodPicker button).
export function labelForPeriod(p: PeriodValue, today: Date = new Date()): string {
  const labels: Partial<Record<string, string>> = {
    this_month: MONTH_NAMES[today.getMonth()]!,
    last_month: MONTH_NAMES[new Date(today.getFullYear(), today.getMonth() - 1, 1).getMonth()]!,
    this_quarter: "QTD",
    ytd: "YTD",
    last_year: "Last Year",
    all_time: "All Time",
    custom: "Custom",
    boxingrx: "BoxingRX",
  };
  if (labels[p]) return labels[p]!;
  const parsed = parseSpecificMonth(p);
  if (parsed) {
    const mn = MONTH_NAMES[parsed.month - 1]!;
    return parsed.year === today.getFullYear() ? mn : `${mn.slice(0, 3)} '${String(parsed.year).slice(2)}`;
  }
  return "Period";
}

export function monthsBetween(start: string, end: string): string[] {
  const result: string[] = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    result.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return result;
}
