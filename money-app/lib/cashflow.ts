// Cash flow analytics — pure functions used by both personal and business
// cashflow pages. No I/O here; the page-level server components fetch data
// and pass arrays in.
//
// Two main jobs:
//   1. detectRecurring(): scan transaction history and find payees/categories
//      that recur on a regular cadence with a stable amount.
//   2. projectBalance(): roll a starting cash balance forward 12 months using
//      the recurring schedule, returning a daily and monthly series.
//
// Plus a few helpers (categoryBudgets, summarize, fmt).

// ─────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────

/** A normalized transaction the analytics layer understands. */
export type CashflowTx = {
  /** ISO date "YYYY-MM-DD". */
  date: string;
  /** Display name — payee for personal, vendor/customer for business. */
  payee: string;
  /** Optional category — uses leaf category name. */
  category: string | null;
  /** Signed amount: positive = inflow, negative = outflow. */
  amount: number;
};

/**
 * True when a recurring item is a credit-card interest / finance charge rather
 * than an actual payment. These are hidden from the Recurring lists and the
 * Cash Flow forecast: interest is already baked into each card payment, so
 * showing it as its own line double-counts the cost. We match on the item's
 * NAME, not its category — payment rows like "PENFED PAYMENT" and "CAPITAL ONE
 * AUTOPAY PYMT" carry a "Finance Charge" *category* but are real payments, so a
 * category match would wrongly drop them. Interest names always read either
 * "…Interest" (e.g. "Barclays Interest") or "Finance Charge …" (e.g.
 * "Finance Charge- Business Amex").
 */
export function isInterestCharge(name: string | null | undefined): boolean {
  if (!name) return false;
  return /interest/i.test(name) || /finance charge/i.test(name);
}

export type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";

export const CADENCE_DAYS: Record<Cadence, number> = {
  weekly: 7,
  biweekly: 14,
  monthly: 30.44, // average month length
  quarterly: 91.31,
  yearly: 365.25,
};

export const CADENCE_LABEL: Record<Cadence, string> = {
  weekly: "Weekly",
  biweekly: "Biweekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

// ─────────────────────────────────────────────────────────────────────
// Date stepping
// ─────────────────────────────────────────────────────────────────────

/** Add n days to an ISO "YYYY-MM-DD" string, staying in local time. */
export function addDaysISO(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/**
 * Add n calendar months to an ISO date, preserving the day-of-month and
 * clamping to the target month's last day (Jan 31 + 1mo → Feb 28/29).
 */
export function addMonthsISO(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const monthIdx = (m - 1) + n;                 // 0-based, may be <0 or >11
  const ty = y + Math.floor(monthIdx / 12);
  const tm = ((monthIdx % 12) + 12) % 12;       // 0-based target month
  const lastDay = new Date(ty, tm + 1, 0).getDate();
  const td = Math.min(d, lastDay);
  return `${ty}-${String(tm + 1).padStart(2, "0")}-${String(td).padStart(2, "0")}`;
}

/**
 * Advance a projected date by one cadence period. Monthly/quarterly/yearly
 * step by whole calendar months so occurrences keep a stable day-of-month
 * instead of drifting ~0.44 day/month (which made a "monthly" item land on
 * Aug 31 then Sep 30 instead of the 1st of each month). Weekly/biweekly stay
 * day-based; unknown cadences fall back to the average-days table.
 */
/** Inverse of stepCadence — the previous on-phase occurrence before `iso`. */
export function stepCadenceBack(iso: string, cadence: string): string {
  switch (cadence) {
    case "weekly":    return addDaysISO(iso, -7);
    case "biweekly":  return addDaysISO(iso, -14);
    case "monthly":   return addMonthsISO(iso, -1);
    case "quarterly": return addMonthsISO(iso, -3);
    case "yearly":    return addMonthsISO(iso, -12);
    default:          return addDaysISO(iso, -Math.round(CADENCE_DAYS[cadence as Cadence] ?? 30));
  }
}

/**
 * The first occurrence after `today` on the same phase as `iso` — `iso` itself
 * when nothing of the series falls between. A series' saved "next date" is
 * where the forecast STARTS it, so saving a later occurrence's day as-is drops
 * every occurrence before it.
 */
export function firstUpcomingOnPhase(iso: string, cadence: string, today: string): string {
  let d = iso;
  for (let i = 0; i < 600; i++) {
    const prev = stepCadenceBack(d, cadence);
    if (prev <= today) break;
    d = prev;
  }
  return d;
}

export function stepCadence(iso: string, cadence: string): string {
  switch (cadence) {
    case "weekly":    return addDaysISO(iso, 7);
    case "biweekly":  return addDaysISO(iso, 14);
    case "monthly":   return addMonthsISO(iso, 1);
    case "quarterly": return addMonthsISO(iso, 3);
    case "yearly":    return addMonthsISO(iso, 12);
    default:          return addDaysISO(iso, Math.round(CADENCE_DAYS[cadence as Cadence] ?? 30));
  }
}

/** A detected recurring item — what a recurring rule would look like. */
export type RecurringItem = {
  /** Stable identifier — payee + sign + cadence. Suitable as a React key. */
  id: string;
  payee: string;
  category: string | null;
  cadence: Cadence;
  /** Median observed amount, signed (positive = income, negative = expense). */
  amount: number;
  /** Number of occurrences observed in the lookback window. */
  occurrences: number;
  /** Date of the most recent occurrence (ISO YYYY-MM-DD). */
  lastDate: string;
  /** Estimated next occurrence (ISO YYYY-MM-DD). */
  nextDate: string;
  /**
   * Confidence 0..1 — based on amount stability and cadence regularity.
   * Above 0.6 is a high-confidence recurring item.
   */
  confidence: number;
};

export type ProjectionPoint = {
  /** ISO YYYY-MM-DD. */
  date: string;
  /** Cumulative balance on this day. */
  balance: number;
  /** Net flow on this day. */
  flow: number;
  /** True for points after `today` (i.e. forecast, not history). */
  forecast: boolean;
};

export type MonthlyBucket = {
  /** YYYY-MM */
  key: string;
  /** "Jan", "Feb", … */
  label: string;
  /** Total inflows in the month. */
  income: number;
  /** Total outflows in the month (positive number). */
  expense: number;
  /** income - expense */
  net: number;
  /** End-of-month projected balance. */
  balance: number;
  /** True if this month is in the future. */
  forecast: boolean;
};

export type BudgetRow = {
  category: string;
  /** Auto-budget = trailing 3-month average spending (positive number). */
  budget: number;
  /** Actual spending so far in the current month (positive number). */
  actual: number;
  /** Projected end-of-month based on pace (positive number). */
  projected: number;
  /** Number of transactions in the current month for this category. */
  count: number;
  /** Status flag for color coding. */
  status: "ok" | "watch" | "over";
};

// ─────────────────────────────────────────────────────────────────────
// Date helpers (local-time, no TZ surprises — we treat dates as calendar dates)
// ─────────────────────────────────────────────────────────────────────

function toDate(iso: string): Date {
  // "YYYY-MM-DD" — construct in local time, no Z suffix
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function toIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(iso: string, days: number): string {
  const d = toDate(iso);
  d.setDate(d.getDate() + days);
  return toIso(d);
}

function diffDays(a: string, b: string): number {
  return Math.round((toDate(a).getTime() - toDate(b).getTime()) / 86400000);
}

function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function monthLabel(key: string): string {
  return MONTH_LABELS[Number(key.slice(5, 7)) - 1] ?? key;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function stdev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((s, n) => s + n, 0) / nums.length;
  const v = nums.reduce((s, n) => s + (n - mean) ** 2, 0) / (nums.length - 1);
  return Math.sqrt(v);
}

// ─────────────────────────────────────────────────────────────────────
// Recurring detection
// ─────────────────────────────────────────────────────────────────────

const CADENCE_BUCKETS: { cadence: Cadence; min: number; max: number }[] = [
  { cadence: "weekly",    min: 5,   max: 9   },
  { cadence: "biweekly",  min: 12,  max: 16  },
  { cadence: "monthly",   min: 25,  max: 35  },
  { cadence: "quarterly", min: 80,  max: 100 },
  { cadence: "yearly",    min: 350, max: 380 },
];

// Amount agreement required before a 2-occurrence group counts as a series.
// See the guard in detectRecurring() for why the normal amtCVMax isn't enough.
const TWO_OCCURRENCE_AMT_CV_MAX = 0.15;

function pickCadence(medianGap: number): Cadence | null {
  for (const b of CADENCE_BUCKETS) {
    if (medianGap >= b.min && medianGap <= b.max) return b.cadence;
  }
  return null;
}

/**
 * Find recurring transactions in a window.
 *
 * Heuristic:
 *   - Group transactions by (normalized payee, sign).
 *   - For each group with ≥3 occurrences, look at gaps between consecutive
 *     dates. If the median gap maps to a known cadence and gaps are
 *     consistent (stdev/median ≤ 0.4), classify as recurring.
 *   - Amount = median of the group's amounts.
 *   - Confidence = blend of amount stability and cadence stability.
 *
 * @param txs Transactions, any order. Older transactions are fine.
 * @param opts.minOccurrences Minimum occurrences to qualify. Default 3.
 * @param opts.lookbackDays Only consider transactions from the last N days. Default 365.
 * @param opts.referenceDate "Today" used to compute next-occurrence and
 *   filter the window. Defaults to today.
 */
export function detectRecurring(
  txs: CashflowTx[],
  opts: {
    minOccurrences?: number;
    lookbackDays?: number;
    referenceDate?: string;
    /** Max coefficient of variation for gap timing. Default 0.45. */
    gapCVMax?: number;
    /** Max coefficient of variation for amounts. Default 0.6. */
    amtCVMax?: number;
    /**
     * Merge same-payee same-sign entries that fall within this many days of
     * each other into a single occurrence (earliest date, summed amount).
     * Handles paychecks whose ACH components clear on different days.
     * Default 0 = same-day collapse only (original behaviour).
     */
    mergeWindowDays?: number;
  } = {},
): RecurringItem[] {
  const minOccurrences = opts.minOccurrences ?? 3;
  const lookbackDays = opts.lookbackDays ?? 365;
  const today = opts.referenceDate ?? toIso(new Date());
  const gapCVMax = opts.gapCVMax ?? 0.45;
  const amtCVMax = opts.amtCVMax ?? 0.6;
  const mergeWindowDays = opts.mergeWindowDays ?? 0;
  const cutoff = addDays(today, -lookbackDays);

  // Filter window
  const inWindow = txs.filter((t) => t.date >= cutoff && t.amount !== 0);

  // Group by (normalized payee, sign)
  type Group = {
    payee: string;
    sign: 1 | -1;
    items: CashflowTx[];
  };
  const groups = new Map<string, Group>();
  for (const t of inWindow) {
    const payee = normalizePayee(t.payee);
    if (!payee) continue;
    const sign: 1 | -1 = t.amount >= 0 ? 1 : -1;
    const key = `${payee}|${sign}`;
    let g = groups.get(key);
    if (!g) {
      g = { payee, sign, items: [] };
      groups.set(key, g);
    }
    g.items.push(t);
  }

  const out: RecurringItem[] = [];
  for (const g of groups.values()) {
    if (g.items.length < minOccurrences) continue;

    // Sort ascending by date
    g.items.sort((a, b) => a.date.localeCompare(b.date));

    // Collapse entries within the merge window into the earliest date.
    // mergeWindowDays=0 → same-day only (original behaviour).
    // mergeWindowDays=3 → handles paychecks whose ACH components clear over
    //   2–3 business days (e.g. $1,885 on May 9, $650 on May 11 → one
    //   occurrence on May 9 for $2,535, gaps all become clean ~14-day steps).
    const deduped: { date: string; amount: number; category: string | null }[] = [];
    let win: { date: string; amount: number; category: string | null } | null = null;
    for (const t of g.items) {
      if (!win) {
        win = { date: t.date, amount: t.amount, category: t.category };
      } else if (diffDays(t.date, win.date) <= mergeWindowDays) {
        win.amount += t.amount;
        if (!win.category && t.category) win.category = t.category;
      } else {
        deduped.push(win);
        win = { date: t.date, amount: t.amount, category: t.category };
      }
    }
    if (win) deduped.push(win);
    if (deduped.length < minOccurrences) continue;

    // Gaps between consecutive occurrence dates
    const gaps: number[] = [];
    for (let i = 1; i < deduped.length; i++) {
      gaps.push(diffDays(deduped[i].date, deduped[i - 1].date));
    }
    const medGap = median(gaps);
    const cadence = pickCadence(medGap);
    if (!cadence) continue;

    // Cadence stability: low coefficient of variation on gaps
    const gapStd = stdev(gaps);
    const gapCV = medGap > 0 ? gapStd / medGap : 1;
    if (gapCV > gapCVMax) continue;

    // Amount stability (use per-day totals)
    const amounts = deduped.map((t) => Math.abs(t.amount));
    const medAmt = median(amounts);
    const amtStd = stdev(amounts);
    const amtCV = medAmt > 0 ? amtStd / medAmt : 1;
    if (amtCV > amtCVMax) continue;

    // A 2-occurrence group has exactly ONE gap, so gapCV is vacuously 0 and the
    // cadence check above can't tell a real series from two unrelated one-offs.
    // The only evidence left is that the amounts agree, so hold those groups to
    // a much tighter amount test than the caller's amtCVMax (the business pages
    // pass 1.5 to tolerate variable bills, which accepts almost anything).
    // Without this, two ad-hoc US Bank card payments 9 days apart ($175 on
    // Jul 6, $352 on Jul 15) became a permanent "weekly $263.50" line on the
    // business cash-flow forecast. 0.15 ≈ amounts within ~20% of each other.
    if (deduped.length === 2 && amtCV > TWO_OCCURRENCE_AMT_CV_MAX) continue;

    const lastDate = deduped[deduped.length - 1].date;
    const stepDays = Math.round(CADENCE_DAYS[cadence]);

    // Recency guard: a series whose most recent occurrence is many cycles in
    // the past has stopped (a cancelled bill, or a couple of stale one-offs the
    // grouping mistook for a cadence) — projecting it forward invents money
    // movement that will never happen. Require the last occurrence to be within
    // 3 cadence periods of `today` (with a 45-day floor so short cadences aren't
    // dropped for a single missed cycle). Without this, e.g. two December SoFi
    // charges or a pair of same-day Amex payments resurface as a biweekly bill
    // months later and tank the cash-flow projection.
    const staleAfterDays = Math.max(45, stepDays * 3);
    if (diffDays(today, lastDate) > staleAfterDays) continue;

    let nextDate = addDays(lastDate, stepDays);
    // Advance relative to the caller's referenceDate (`today`), not the system
    // clock — on a UTC server the clock is already "tomorrow" for part of the
    // day, which skipped a whole occurrence out of the projection.
    while (nextDate < today) nextDate = addDays(nextDate, stepDays);

    // Confidence: penalize variability
    const cadenceScore = Math.max(0, 1 - gapCV / gapCVMax);
    const amountScore = Math.max(0, 1 - amtCV / amtCVMax);
    const confidence = Math.min(1, 0.4 + 0.3 * cadenceScore + 0.3 * amountScore);

    // Pick the most common category, if any
    const categoryCounts = new Map<string, number>();
    for (const t of deduped) {
      const c = t.category ?? "";
      if (!c) continue;
      categoryCounts.set(c, (categoryCounts.get(c) ?? 0) + 1);
    }
    const topCategory = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    out.push({
      id: `${g.payee}|${g.sign}|${cadence}`,
      payee: g.payee,
      category: topCategory,
      cadence,
      amount: g.sign * medAmt,
      occurrences: deduped.length,
      lastDate,
      nextDate,
      confidence,
    });
  }

  // Sort by absolute monthly impact (high → low)
  out.sort((a, b) => Math.abs(monthlyImpact(b)) - Math.abs(monthlyImpact(a)));
  return out;
}

/** Approximate monthly impact (signed) of a recurring item. */
export function monthlyImpact(r: RecurringItem): number {
  const perMonth = 30.44 / CADENCE_DAYS[r.cadence];
  return r.amount * perMonth;
}

// Tag each recurring section (group) as income or expense so the Add form can
// suggest only the sections that match the item's Type. A `recurring_key` is
// `<name>|<sign>|<cadence>` where sign is "1" (income) or "-1" (expense); a
// section attached to both kinds of items shows up in both lists.
export function recurringSectionsBySign(
  groupRows: { recurring_key: string; group_name: string }[],
): { name: string; isIncome: boolean }[] {
  const seen = new Set<string>();
  const out: { name: string; isIncome: boolean }[] = [];
  for (const { recurring_key, group_name } of groupRows) {
    const parts = recurring_key.split("|");
    const isIncome = parts[parts.length - 2] === "1";
    const dedupeKey = `${group_name}|${isIncome}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ name: group_name, isIncome });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizePayee(p: string | null | undefined): string {
  if (!p) return "";
  let s = p.trim().toLowerCase();

  // Strip confirmation / reference codes that vary per transaction:
  //   "; Conf# W1h6dcvuo"  "Ref# 12345"  "#ABCD1234"
  s = s.replace(/;?\s*conf(?:irmation)?[\s#:]*\w+/g, "");
  s = s.replace(/;?\s*ref(?:erence)?[\s#:]*\w+/g, "");
  s = s.replace(/;?\s*#[\w\d]{4,}/g, "");

  // Strip ACH addenda fields that vary per transaction. Plaid surfaces ACH
  // deposit descriptions verbatim, including tokens like "DES:DIRECT DEP"
  // (description type — varies across paycheck components like SALARY,
  // BONUS, EXPENSE REIMB on the same employer), "ID:XXXXX99398209UZ"
  // (transaction id), "INDN:DOE JOHN" (individual name, truncated
  // differently across statements), and "CO ID:1234567890" (originator id).
  // Without this, every biweekly paycheck normalizes to a unique payee and
  // detectRecurring() never reaches the 3-occurrence minimum needed to spot
  // the cadence — and a paycheck with multiple ACH lines (base salary +
  // bonus + reimbursement) lands in 3 separate recurring groups instead of
  // collapsing into one $2,385 biweekly entry. Once we see one of these
  // tokens, everything after it is bank-side metadata — strip from the
  // first match to end of string.
  s = s.replace(/\s+(?:co\s+)?(?:des|id|indn|trn|rec):.*$/i, "");

  // Strip quoted memo suffixes banks append:  For "Tesla"  For 'memo'
  s = s.replace(/\s+for\s+["'].*/g, "");

  // Bank "[ACH] Credit COMPANY [Co Payroll] On MM/DD" deposit format. Some
  // Plaid items and bank statement feeds render ACH deposits in this
  // human-friendly form instead of the raw NACHA "COMPANY DES:PAYROLL ID:..."
  // form. When the same paycheck arrives in multiple formats across accounts
  // (or after a Plaid item re-link), they must all normalize to the same
  // payee or biweekly cadence detection splits them into separate groups and
  // misses the pattern — e.g. for one user the same Comerica paycheck arrived
  // as all of:
  //   "COMERICA MGMT CO DES:PAYROLL ID:..."          → "comerica mgmt"
  //   "Credit Comerica Mgmt Co Payroll On 04/24"     → "comerica mgmt"
  //   "ACH CREDIT COMERICA MGMT CO PAYROLL ON 05/22" → "comerica mgmt"
  // The optional "ach " prefix handles the third format. Anchor on the
  // "on MM/DD" suffix so we don't strip legitimate names like "Credit Karma".
  s = s.replace(
    /^(?:ach\s+)?credit\s+(.+?)(?:\s+(?:co\s+)?(?:payroll|deposit|payment|transfer))?\s+on\s+\d{1,2}[\/\-]\d{1,2}$/i,
    "$1",
  );

  // Strip MM/DD or MM-DD date stamps banks embed in payee strings (vary monthly)
  s = s.replace(/\b\d{1,2}[\/\-]\d{2}\b/g, "");

  // Strip trailing standalone numbers:  "Purchase 55"  "Plan 4"  "Account 1234"
  s = s.replace(/\s+\d{1,8}$/, "");

  return s.replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * Display-only cleaner: strips payment-method boilerplate from a raw bank
 * payee string while preserving the original casing of the merchant name.
 * "Zelle Payment To FMK Management" → "FMK Management"
 * "ACH Transfer From Amazon" → "Amazon"
 */
/**
 * Two-letter anchor for a transaction row, taken from the CLEANED payee — so
 * it reads "WF" for Whole Foods rather than picking letters out of a raw NACHA
 * string. Pass the output of cleanPayeeDisplay(), not the stored payee.
 *
 * Measured before the tile was added: at 375px it costs the merchant name real
 * room, and the name is what you scan. A 36px tile left 182px and truncated
 * the longer payees; 32px leaves ~190px, which fits all but the longest
 * ("Kinecta Federal Credit Union") and those cut at the tail where they are
 * still recognisable.
 */
export function payeeInitials(display: string): string {
  const words = display.replace(/[^A-Za-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return (words[0][0] + (words[1]?.[0] ?? "")).toUpperCase();
}

export function cleanPayeeDisplay(p: string | null | undefined): string {
  if (!p) return "—";
  let s = p.trim();

  // Wire transfer format: "WIRE TYPE:WIRE IN DATE:... ORIG:NAME ID:... SND BK:..."
  const wireMatch = s.match(/\bORIG:(.+?)\s+(?:ID:|SND\s+BK:|PMT\s+DET:)/i);
  if (wireMatch) return toTitleCase(wireMatch[1].trim());

  // NACHA/ACH bank format: "PAYEE [MMM] DES:TYPE ID:... INDN:... CO ID:... SEC"
  // Stripe example: "STRIPE DES:TRANSFER ID:ST-XXX INDN:... CO ID:... CCD"
  // General:        "MARIO CASTRO MAR DES:IAT PAYPAL ID:... INDN:..."
  // Nexo style:     "NEXO Insurance S DES:NEXO Insur ID:ST-..."
  // Extract just the company name before DES:
  const nachaMatch = s.match(/^(.+?)\s+(?:[A-Z]{3}\s+)?DES:[A-Z]+(?:\s+[A-Z]+)?\s+ID:/i);
  if (nachaMatch) {
    const name = nachaMatch[1].trim();
    // Capitalise known all-caps names
    return name.length > 0 ? toTitleCase(name) : p.trim();
  }

  // BofA ATM deposit
  if (/^bkofamerica\s+atm\b/i.test(s)) return "BofA ATM";

  // Payment-method prefix stripping
  const PREFIXES = [
    /^zelle\s+payment\s+(?:to|from)\s+/i,
    /^venmo\s+(?:payment\s+)?(?:to|from)\s+/i,
    /^cash\s+app\s+(?:payment\s+)?(?:to|from)\s+/i,
    /^paypal\s+(?:payment\s+|transfer\s+)?(?:to|from)\s+/i,
    /^ach\s+(?:payment|transfer|debit|credit)\s+(?:to|from)\s+/i,
    /^wire\s+transfer\s+(?:to|from)\s+/i,
    /^online\s+(?:payment|transfer|bill\s+pay)\s+(?:to|from)\s+/i,
    /^bank\s+transfer\s+(?:to|from)\s+/i,
    /^external\s+transfer\s+(?:to|from)\s+/i,
    /^mobile\s+(?:payment|deposit)\s+(?:to|from)\s+/i,
    /^direct\s+(?:debit|deposit)\s+/i,
  ];

  for (const prefix of PREFIXES) {
    const m = s.match(prefix);
    if (m) {
      s = s.slice(m[0].length).trim();
      break;
    }
  }

  // Strip 'for "memo"' suffix and everything after (common in Zelle)
  s = s.replace(/\s+for\s+["'][^"']*["'].*$/i, "");

  // Strip trailing confirmation / reference codes
  s = s.replace(/[;,]?\s*conf(?:irmation)?[\s#:]*\w+/gi, "");
  s = s.replace(/[;,]?\s*ref(?:erence)?[\s#:]*\w+/gi, "");
  s = s.replace(/[;,]?\s*#[\w\d]{4,}/gi, "");

  return s.trim() || p.trim();
}

/**
 * Short name for a bill in a reminder, where several sit on one line.
 * cleanPayeeDisplay, then the payment boilerplate a bank tacks on the end:
 * "CITI CARD ONLINE DES:PAYMENT ID:… INDN:…" → "Citi Card",
 * "CAPITAL ONE AUTOPAY PYMT" → "Capital One".
 */
export function cleanBillName(p: string | null | undefined): string {
  let s = cleanPayeeDisplay(p);
  const before = s;
  s = s.replace(/(?:\s+(?:online|autopay|auto\s+pay|pymt|pmt|payment|epay|web|ach|bill\s+pay))+$/i, "").trim();
  if (!s) s = before;
  if (s === s.toUpperCase() && /[A-Z]{4,}/.test(s)) s = toTitleCase(s);
  return s;
}

// Search term for "click the title to find similar transactions". Same as
// cleanPayeeDisplay, but also drops the per-transaction reference codes that
// cleanPayeeDisplay's known patterns don't catch (e.g. Zelle's generated
// suffix "Hbu1d56wd", or a confirmation number), so the click matches every
// row from the same payee instead of only this one exact-coded row.
//
// A "reference code" is a token that's either a letters+digits jumble
// ("Hbu1d56wd") or a long run of pure digits ("0084521993") — things a real
// merchant name almost never contains. We only strip these off the ends of
// the title, never the middle, so the words that remain stay a contiguous
// phrase for the transaction list's substring search.
export function titleFilterTerm(payee: string | null | undefined): string {
  if (!payee) return "";
  // Start from the display-cleaned name, then peel off any leading
  // payment-network preamble that cleanPayeeDisplay leaves in place for the
  // "Zelle Transfer <code>; NAME" family. In that layout the confirmation code
  // sits mid-string ("Zelle Transfer Conf# jo2uaacl0; Hector"), so the network
  // words survive cleaning ("Zelle Transfer; Hector"). Searching for that whole
  // phrase finds nothing — it never appears verbatim in the raw payee, because
  // the raw payee still has the code between "Transfer" and "; Hector". Peeling
  // the preamble leaves just "Hector", which DOES appear (as a word start) in
  // every Hector row, so the click matches them all.
  let cleaned = cleanPayeeDisplay(payee);
  let stripped = cleaned.replace(
    /^(?:zelle|venmo|cash\s*app|paypal|ach|wire|online|bank|external|mobile)\s+(?:transfer|payment|deposit)s?\s*(?:to|from)?\s*[;:,-]?\s*/i,
    "",
  );
  // Leading mobile-wallet prefix ("AplPay STARBUCKS STORE ...", "GPay ..."): the
  // wallet name is per-payment noise, not the merchant, so peel it so the click
  // groups with the non-wallet rows for the same merchant.
  stripped = stripped.replace(/^(?:aplpay|applepay|gpay|googlepay|samsungpay)\s+/i, "");
  if (stripped.trim()) cleaned = stripped;
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  // A token made entirely of punctuation/symbols, e.g. the "⧫" (U+29EB) some
  // card feeds append. Never part of a merchant name — trimmed only at the ends
  // so it can't split a real name like "PLAN FEE - XFINITY MOBILE".
  const isSymbolOnly = (t: string): boolean => !/[A-Za-z0-9]/.test(t);
  const isRefCode = (t: string): boolean => {
    // Any token carrying a 4+ digit run: store/location codes ("M17880-SLOS",
    // "M17235"), card masks ("Xxxx2008"), phone tails ("...-4968"), account
    // numbers. A real merchant word never has one — "7-Eleven"/"76" keep their
    // lone digit — so this is what marks where per-transaction noise begins.
    if (/\d{4,}/.test(t)) return true;
    // Phone numbers and other separated digit runs: "888-936-4968",
    // "xxx-xxx-4968", "800.266.2278". Merchant names don't carry a 7+ digit (or
    // masked-digit) run, and in card feeds the phone always sits AFTER the name.
    if (/^[\dxX().+-]+$/.test(t) && (t.match(/[\dxX]/g) || []).length >= 7) return true;
    if (!/^[A-Za-z0-9]+$/.test(t)) return false; // keep hyphenated names, e.g. "7-Eleven"
    const hasLetter = /[A-Za-z]/.test(t);
    const hasDigit = /\d/.test(t);
    if (hasLetter && hasDigit && t.length >= 5) return true; // e.g. "Hbu1d56wd", "Xxxx2008"
    if (!hasLetter && t.length >= 5) return true; // e.g. "0084521993"
    return false;
  };
  // Trim stray symbol tokens off both ends and leading reference codes so we
  // start (and end) on a real word.
  while (tokens.length > 1 && isSymbolOnly(tokens[tokens.length - 1])) tokens.pop();
  while (tokens.length > 1 && (isRefCode(tokens[0]) || isSymbolOnly(tokens[0]))) tokens.shift();
  // Then keep only the leading run of real words: the first phone/reference code
  // marks where per-transaction noise begins (phone, state, card mask), so we
  // cut the phrase there. "XFINITY MOBILE 888-936-4968 PA ⧫" → "XFINITY MOBILE",
  // which matches every Xfinity Mobile row, not just the one with that phone.
  const cut = tokens.findIndex(isRefCode);
  const kept = cut === -1 ? tokens : tokens.slice(0, Math.max(1, cut));
  return kept.join(" ").trim();
}

// Derives the default payee value to pre-fill when a user saves a rule from a
// bank feed item. Smarter than cleanPayeeDisplay for rule-saving because it:
//   1. Prefers the clean Plaid merchant_name over the raw ACH name when they differ.
//   2. Strips leading 3-5 digit ACH reference numbers (e.g. "8112 NEXO INSURANCE SERV...")
//      so the saved rule matches all future months, not just the one with that prefix.
export function deriveRulePayeeDefault(merchantName: string | null, name: string): string {
  // If Plaid resolved a clean merchant_name (different from the noisy raw name), use it.
  if (merchantName && merchantName !== name) {
    return cleanPayeeDisplay(merchantName);
  }
  const raw = merchantName || name;
  // ACH format: "NNNN PAYEE NAME... URL.COM ST" — strip leading digits and trailing URL+state.
  const achMatch = raw.match(/^\d{3,5}\s+(.+?)\s+\S+\.\S+\s+[A-Z]{2}$/i);
  if (achMatch) return achMatch[1].trim();
  return cleanPayeeDisplay(raw);
}

function toTitleCase(s: string): string {
  return s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

// ─────────────────────────────────────────────────────────────────────
// Forward projection
// ─────────────────────────────────────────────────────────────────────

/**
 * Project balance forward `months` months using the recurring schedule.
 * Returns a daily series and a monthly bucket series.
 *
 * The series begins on `historyStart` (or 6 months ago if not given) and
 * ends `months` months after `today`. Up through `today` it reflects actual
 * transactions; after `today` it's pure forecast.
 */
export function projectBalance(
  startingBalance: number,
  txs: CashflowTx[],
  recurring: RecurringItem[],
  opts: {
    months?: number;
    referenceDate?: string;
    historyMonths?: number;
  } = {},
): { daily: ProjectionPoint[]; monthly: MonthlyBucket[] } {
  const months = opts.months ?? 12;
  const today = opts.referenceDate ?? toIso(new Date());
  const historyMonths = opts.historyMonths ?? 6;

  // Range. setDate(1) before setMonth to avoid month-end overflow.
  const start = (() => {
    const d = toDate(today);
    d.setDate(1);
    d.setMonth(d.getMonth() - historyMonths);
    return toIso(d);
  })();
  const end = (() => {
    const d = toDate(today);
    d.setMonth(d.getMonth() + months);
    return toIso(d);
  })();

  // Bucket actual transactions by date
  const actualByDate = new Map<string, number>();
  for (const t of txs) {
    if (t.date < start || t.date > today) continue;
    actualByDate.set(t.date, (actualByDate.get(t.date) ?? 0) + t.amount);
  }

  // Generate forecast occurrences for each recurring item between today+1 and end
  const forecastByDate = new Map<string, number>();
  for (const r of recurring) {
    const stepDays = Math.round(CADENCE_DAYS[r.cadence]);
    let d = r.nextDate;
    // Catch up if nextDate is in the past relative to today
    while (d < today) d = addDays(d, stepDays);
    let safety = 0;
    while (d <= end && safety++ < 1000) {
      forecastByDate.set(d, (forecastByDate.get(d) ?? 0) + r.amount);
      d = addDays(d, stepDays);
    }
  }

  // Walk day by day from start to end
  // To get the *starting balance* at `start`, we need to back out the actual
  // flow that has occurred between `start` and `today`. The user-supplied
  // startingBalance is "current cash today", so:
  //   balance(start) = startingBalance - sum(actuals between start..today)
  let netActualToToday = 0;
  for (const [d, v] of actualByDate) {
    if (d <= today) netActualToToday += v;
  }
  let balance = startingBalance - netActualToToday;

  const daily: ProjectionPoint[] = [];
  let cursor = start;
  let safety = 0;
  while (cursor <= end && safety++ < 366 * 4) {
    const flow =
      cursor <= today
        ? actualByDate.get(cursor) ?? 0
        : forecastByDate.get(cursor) ?? 0;
    balance += flow;
    daily.push({
      date: cursor,
      balance: Math.round(balance * 100) / 100,
      flow,
      forecast: cursor > today,
    });
    cursor = addDays(cursor, 1);
  }

  // Roll up to monthly buckets
  const monthly: MonthlyBucket[] = [];
  for (const p of daily) {
    const key = monthKey(p.date);
    let bucket = monthly[monthly.length - 1];
    if (!bucket || bucket.key !== key) {
      bucket = {
        key,
        label: monthLabel(key),
        income: 0,
        expense: 0,
        net: 0,
        balance: 0,
        forecast: p.forecast,
      };
      monthly.push(bucket);
    }
    if (p.flow > 0) bucket.income += p.flow;
    else if (p.flow < 0) bucket.expense += -p.flow;
    bucket.net = bucket.income - bucket.expense;
    bucket.balance = p.balance; // ends up as last day's balance for the month
    if (p.forecast) bucket.forecast = true;
  }

  return { daily, monthly };
}

// ─────────────────────────────────────────────────────────────────────
// Budget vs actual
// ─────────────────────────────────────────────────────────────────────

/**
 * For each spending category, compute a trailing 3-month average ("auto-budget")
 * and the current month's actual + projected end-of-month spend.
 *
 * Only outflows count (negative amounts). Income categories are ignored.
 */
export function categoryBudgets(
  txs: CashflowTx[],
  opts: { referenceDate?: string } = {},
): BudgetRow[] {
  const today = opts.referenceDate ?? toIso(new Date());
  const todayDate = toDate(today);
  const currentMonthKey = monthKey(today);

  // Days elapsed in current month (including today)
  const dayOfMonth = todayDate.getDate();
  const daysInMonth = new Date(todayDate.getFullYear(), todayDate.getMonth() + 1, 0).getDate();

  // Trailing 3 months window: inclusive of last 3 *complete* prior months.
  // setDate(1) must come BEFORE setMonth to prevent month-end overflow
  // (e.g. Jan 31 - 3 months would land on Oct 31 → Nov 1 if setMonth fires first).
  const threeMoAgo = (() => {
    const d = new Date(todayDate);
    d.setDate(1);
    d.setMonth(d.getMonth() - 3);
    return toIso(d);
  })();
  const startOfCurrent = (() => {
    const d = new Date(todayDate);
    d.setDate(1);
    return toIso(d);
  })();

  type Acc = { trailing: number; current: number; count: number };
  const byCat = new Map<string, Acc>();

  for (const t of txs) {
    if (t.amount >= 0) continue; // outflows only
    const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
    let a = byCat.get(cat);
    if (!a) {
      a = { trailing: 0, current: 0, count: 0 };
      byCat.set(cat, a);
    }
    if (t.date >= threeMoAgo && t.date < startOfCurrent) {
      a.trailing += -t.amount;
    } else if (monthKey(t.date) === currentMonthKey) {
      a.current += -t.amount;
      a.count += 1;
    }
  }

  const rows: BudgetRow[] = [];
  for (const [cat, a] of byCat) {
    const budget = a.trailing / 3;
    const actual = a.current;
    const projected = dayOfMonth > 0 ? (actual / dayOfMonth) * daysInMonth : actual;
    const ratio = budget > 0 ? actual / budget : 0;
    let status: BudgetRow["status"] = "ok";
    if (ratio > 1) status = "over";
    else if (ratio > 0.8) status = "watch";
    rows.push({
      category: cat,
      budget: Math.round(budget * 100) / 100,
      actual: Math.round(actual * 100) / 100,
      projected: Math.round(projected * 100) / 100,
      count: a.count,
      status,
    });
  }

  // Sort by budget desc — biggest categories first
  rows.sort((a, b) => b.budget - a.budget);
  return rows;
}

// ─────────────────────────────────────────────────────────────────────
// Summary helpers (small, reusable in pages)
// ─────────────────────────────────────────────────────────────────────

export type CashflowSummary = {
  startingBalance: number;
  /** End-of-window projected balance. */
  endingBalance: number;
  /** Lowest projected balance any time after today, with its date. */
  lowest: { date: string; balance: number } | null;
  /** Months of runway (cash / avg monthly burn). null if no burn. */
  runwayMonths: number | null;
  /** Monthly recurring inflow total (signed positive). */
  monthlyIncome: number;
  /** Monthly recurring outflow total (signed positive). */
  monthlyExpense: number;
};

export function summarize(
  startingBalance: number,
  daily: ProjectionPoint[],
  recurring: RecurringItem[],
  opts: { referenceDate?: string } = {},
): CashflowSummary {
  const today = opts.referenceDate ?? toIso(new Date());

  // Future = points strictly after today (today already reflects current balance).
  const future = daily.filter((p) => p.date > today);
  const endingBalance = future.length
    ? future[future.length - 1].balance
    : startingBalance;

  // Scan day-by-day for the actual lowest projected balance.
  let lowest: CashflowSummary["lowest"] = null;
  for (const p of future) {
    if (lowest === null || p.balance < lowest.balance) {
      lowest = { date: p.date, balance: p.balance };
    }
  }

  let monthlyIncome = 0;
  let monthlyExpense = 0;
  for (const r of recurring) {
    const impact = monthlyImpact(r);
    if (impact > 0) monthlyIncome += impact;
    else monthlyExpense += -impact;
  }

  const burn = Math.max(0, monthlyExpense - monthlyIncome);
  const runwayMonths = burn > 0 ? startingBalance / burn : null;

  return {
    startingBalance,
    endingBalance: Math.round(endingBalance * 100) / 100,
    lowest,
    runwayMonths,
    monthlyIncome: Math.round(monthlyIncome * 100) / 100,
    monthlyExpense: Math.round(monthlyExpense * 100) / 100,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Formatting (tiny — pages tend to define their own, but these are handy)
// ─────────────────────────────────────────────────────────────────────

export function fmtMoney(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function fmtMoney2(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtMoneyShort(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function fmtMonthDay(iso: string): string {
  return toDate(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Format an ISO date as "May 7, 2027". */
export function fmtDateLong(iso: string): string {
  return toDate(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}
