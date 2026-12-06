// What Jamie EARNED, as opposed to what he took out.
//
// The P&L's "Jamie Pay" row has always been one number: every dollar that left
// the business through his distribution tree. That conflates two different
// things — the pay his work was worth, which is a real cost of running the gym,
// and the money he drew on top of it, which is an owner distribution and not a
// cost at all. Splitting them is what lets Net Profit answer "does this gym make
// money once its manager is paid?" instead of "what was left after Jamie".
//
// MoneyApp cannot compute the earned half. It lives on gym operations MoneyApp
// has never held — PT sessions, classes coached, leads shown, hours in the gym,
// and a promised salary that tops the rest up to a yearly target. The gym
// dashboard owns that engine and already exposes it read-only at
// /api/payroll/jamie-monthly (built for jamie-money; one engine, three readers).
// So we fetch it rather than reimplement it — a second implementation of a pay
// model this fiddly would drift within a month.
//
// EVERY failure here is silent and returns null: no key configured, gym down,
// 401, malformed payload. The caller then renders the single combined "Jamie
// Pay" row exactly as it did before, so a broken cross-app call costs the split,
// never the page.
//
// DELIBERATELY NOT wired into lib/business-budget-data.ts (the /api/business/
// budget the gym dashboard itself reads). The gym derives Jamie's "took out"
// from MoneyApp, so putting this on that endpoint would close a loop —
// gym budget card → MoneyApp budget API → gym payroll → MoneyApp categories.
// The split belongs on the screens Chris reads, not on the feed the gym reads.

import { gymMachineHeaders } from "@/lib/gym-dashboard-auth";

const CANONICAL_GYM_URL = "https://gym-dashboard-v2.vercel.app";

// The gym rebuilds every month from source on a cold cache and calls MoneyApp
// back for each one, so this is one of the slower endpoints either app has. A
// budget page render must never sit on it: bail well before the page's own
// budget, and let the waterfall fall back to the combined row.
const TIMEOUT_MS = 12_000;

// Jamie's earned pay for a closed month doesn't move, and the open month moves
// slowly. Half an hour keeps the page fast without ever showing a figure that's
// meaningfully stale.
const REVALIDATE_SECONDS = 1_800;

// The gym counts back from the current month, and caps at 48. Asking for more
// months than the range needs only costs it work.
const MAX_MONTHS = 48;

/**
 * What made up `earned`, line by line — the same lines as the gym's
 * /staff/my-pay page (PT, NSI showed, classes, commission, management fee,
 * profit share). They sum to `earned`: the gym builds its total from exactly
 * these (gym-dashboard-v2 src/lib/payroll/jamie-monthly.ts, `baseTotal` +
 * `profitShare`). Commission is already net of any intro pay taken back.
 * All zero when the gym didn't send them (an older gym deploy).
 */
export type JamieEarnedParts = {
  pt: number;
  showedLeads: number;
  classes: number;
  commission: number;
  management: number;
  profitShare: number;
};

export const JAMIE_EARNED_PART_KEYS = [
  "pt",
  "showedLeads",
  "classes",
  "commission",
  "management",
  "profitShare",
] as const satisfies readonly (keyof JamieEarnedParts)[];

export type JamieEarnedMonth = {
  /** YYYY-MM-01 */
  month: string;
  earned: number;
  took: number;
  parts: JamieEarnedParts;
};

export type JamieEarnedPeriod = {
  /** Sum of `earned` across the months overlapping the requested range. */
  earned: number;
  /**
   * The gym's own "took out" for the same months. NOT the same as the P&L's
   * Jamie total: the gym reads MoneyApp through the FED lens, which hides the
   * off-books PT journal entries (see project_jamie_pt_offbooks_revenue). Kept
   * so the two screens can be reconciled rather than silently disagreeing.
   */
  took: number;
  /** `earned`, line by line, summed across the same months. */
  parts: JamieEarnedParts;
  months: JamieEarnedMonth[];
  /**
   * True when the range starts or ends mid-month. The gym works in whole months
   * (plus a pro-rated current one), so a partial edge month contributes its
   * WHOLE earned figure — the split is approximate at those edges.
   */
  partialEdges: boolean;
};

/** "2026-08-30" → "2026-08" */
function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

/** Whole months from `startMonth` (YYYY-MM) through the current month, inclusive. */
function monthsBack(startMonth: string, nowMonth: string): number {
  const [sy, sm] = startMonth.split("-").map(Number);
  const [ny, nm] = nowMonth.split("-").map(Number);
  if (!sy || !sm || !ny || !nm) return 12;
  return (ny - sy) * 12 + (nm - sm) + 1;
}

/** Current month in the gym's operating timezone, so the two ends agree on "now". */
function currentMonthPacific(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  return `${y}-${m}`;
}

/** Last day of a YYYY-MM, as YYYY-MM-DD. */
function endOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}

type GymMonthRow = {
  month?: unknown;
  earned?: unknown;
  took?: unknown;
  earnedParts?: unknown;
};

type GymPayload = {
  configured?: unknown;
  months?: unknown;
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function readParts(raw: unknown): JamieEarnedParts {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const parts = {} as JamieEarnedParts;
  for (const k of JAMIE_EARNED_PART_KEYS) parts[k] = num(o[k]);
  return parts;
}

function sumParts(list: JamieEarnedParts[]): JamieEarnedParts {
  const total = readParts(null);
  for (const p of list) for (const k of JAMIE_EARNED_PART_KEYS) total[k] += p[k];
  return total;
}

/**
 * Jamie's earned pay for a date range, from the gym dashboard.
 *
 * @param start inclusive, YYYY-MM-DD
 * @param end   inclusive, YYYY-MM-DD
 * @returns null whenever the figure can't be had — never throws.
 */
export async function fetchJamieEarned(
  start: string,
  end: string,
): Promise<JamieEarnedPeriod | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;

  const startMonth = monthKey(start);
  const endMonth = monthKey(end);
  const nowMonth = currentMonthPacific();

  // The endpoint only counts backwards from the current month, so a range that
  // ends in the future (or starts after today) has nothing to ask for.
  if (startMonth > nowMonth) return null;

  const months = Math.min(MAX_MONTHS, Math.max(1, monthsBack(startMonth, nowMonth)));
  const base = (process.env.GYM_DASHBOARD_URL || CANONICAL_GYM_URL).replace(/\/+$/, "");
  const headers = gymMachineHeaders();

  // No credential at all means a guaranteed 401 — skip the round trip.
  if (!headers["x-api-key"]) {
    console.warn("[jamie-earned] GYM_DASHBOARD_API_KEY is not set; skipping");
    return null;
  }

  let payload: GymPayload;
  try {
    const res = await fetch(`${base}/api/payroll/jamie-monthly?months=${months}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!res.ok) {
      // The gym answers 401 with a fingerprint of the key it expects, which is
      // the whole diagnosis when the two apps hold different secrets. Log it —
      // this call degrades silently, so the log line is the only trace.
      const detail = await res.text().catch(() => "");
      console.warn(`[jamie-earned] gym returned ${res.status}: ${detail.slice(0, 300)}`);
      return null;
    }
    payload = (await res.json()) as GymPayload;
  } catch (err) {
    console.warn(
      "[jamie-earned] gym fetch failed",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }

  // `configured: false` is the gym saying there is no pay model yet — a real
  // answer, not a failure, but there's nothing to split by.
  if (payload.configured === false) return null;
  if (!Array.isArray(payload.months)) return null;

  const rows: JamieEarnedMonth[] = [];
  for (const raw of payload.months as GymMonthRow[]) {
    if (!raw || typeof raw.month !== "string") continue;
    const m = monthKey(raw.month);
    if (m < startMonth || m > endMonth) continue;
    rows.push({
      month: raw.month,
      earned: num(raw.earned),
      took: num(raw.took),
      parts: readParts(raw.earnedParts),
    });
  }
  if (rows.length === 0) return null;

  rows.sort((a, b) => a.month.localeCompare(b.month));

  return {
    earned: rows.reduce((sum, r) => sum + r.earned, 0),
    took: rows.reduce((sum, r) => sum + r.took, 0),
    parts: sumParts(rows.map((r) => r.parts)),
    months: rows,
    partialEdges: start > `${startMonth}-01` || end < endOfMonth(endMonth),
  };
}
