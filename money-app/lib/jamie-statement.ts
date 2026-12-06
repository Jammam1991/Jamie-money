// The monthly "here's what you borrowed" statement for Jamie.
//
// Two separate pots of money, which are NOT the same thing and must never be
// added together silently:
//
//   1. Gym draws above what he earned. He takes money out of the business
//      through his distribution tree; part of that is pay his work was worth
//      (the gym dashboard owns that calculation) and the rest is money drawn on
//      top. Only the "on top" part is borrowing.
//   2. Private loans from Chris personally — the `Private Loans:Jamie`
//      category in Chris's own ledger. Nothing to do with the business.
//
// A month can come out NEGATIVE on either pot: a refund posted back to the
// distribution tree, or a repayment on a private loan. Those are shown as-is
// rather than floored at zero — hiding a repayment would make the statement
// read as if he never paid anything back.

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeDistLeaf } from "@/lib/business-distributions";
import { fetchJamieDrawLines } from "@/lib/jamie-draws";
import { fetchJamieEarned } from "@/lib/jamie-earned";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/**
 * Every category that is money Chris lent Jamie personally.
 *
 * The joint-account one is a real private loan — it says so in its own name —
 * but it sat outside this until 09/11/2026, because the query matched one exact
 * string and the sibling with the suffix fell through. That quietly kept $2,754
 * of genuine lending out of the running balance.
 *
 * Anything added here must be DEBT. `Gifts:Jamie Gift`, `Jamie & Chris
 * Relationship` and `Jamie Extra` are money Chris spent on him with no
 * expectation of getting it back; billing him for those would be wrong, so they
 * stay out however much they look like they belong.
 */
export const PRIVATE_LOAN_CATEGORIES = [
  "Private Loans:Jamie",
  "Private Loans:Jamie (Joint Account)",
] as const;

export type StatementBucket = { label: string; amount: number };

export type LoanRow = {
  date: string;
  payee: string | null;
  account: string | null;
  /** Already flipped to read as debt: positive = borrowed, negative = paid back. */
  amount: number;
};

export type PeriodFigures = {
  /** Everything drawn out of the business, before any earned credit. */
  tookFromGym: number;
  /** What the gym says his work was worth. `null` when the gym couldn't be reached. */
  earned: number | null;
  /** `tookFromGym - earned`. Null whenever `earned` is null. */
  extraAboveEarned: number | null;
  /** Net new private lending from Chris (negative = he repaid more than he took). */
  privateLoans: number;
  /** `extraAboveEarned + privateLoans`, or null when earned is unavailable. */
  totalBorrowed: number | null;
  /** What the gym draws were made of, biggest first. */
  buckets: StatementBucket[];
};

export type JamieStatement = {
  /** YYYY-MM of the month being reported. */
  month: string;
  monthLabel: string;
  yearLabel: string;
  monthStart: string;
  monthEnd: string;
  yearStart: string;
  /** The month's figures. */
  forMonth: PeriodFigures;
  /** Jan 1 through the end of the reported month. */
  yearToDate: PeriodFigures;
  /** Every private loan ever, netted — what he still owes Chris personally. */
  privateLoanBalanceAllTime: number;
  /**
   * Gross lent all-time, before anything he paid back.
   *
   * Shown alongside the net because the net on its own reads far too low to
   * anyone who remembers writing the cheques: a balance of $63.5k was hiding
   * $89k of lending against $25.8k of repayment. Two true numbers answering
   * different questions, so the statement now prints both rather than picking.
   */
  privateLoanLentAllTime: number;
  /** Gross repaid all-time, as a positive number. */
  privateLoanRepaidAllTime: number;
  /** The month's private-loan rows, newest first, so any line can be traced. */
  loanRows: LoanRow[];
  /** True when the gym dashboard couldn't be reached, so no earned split exists. */
  earnedUnavailable: boolean;
};

/** Last day of a YYYY-MM, as YYYY-MM-DD. */
function endOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** "2026-08" → "August 2026". Built from parts, never from a parsed Date, so a
 *  plain date can't slip a day backwards across the timezone line. */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const names = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return `${names[m - 1] ?? month} ${y}`;
}

/** The month BEFORE the one containing `today` (YYYY-MM-DD) — what a statement
 *  sent early in the month is reporting on. */
export function previousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

type LoanTxRow = {
  date: string;
  payee: string | null;
  account: string | null;
  amount: number | string | null;
};

/**
 * Private loans from Chris to Jamie.
 *
 * Same rules as GET /api/debt/private-loans, deliberately: excluded rows and
 * split parents each double-count against their real children, and the sign is
 * flipped so the figure reads as debt (in the ledger a negative amount is money
 * leaving Chris's account, i.e. money lent).
 *
 * Only the categories in PRIVATE_LOAN_CATEGORIES — NOT the looser `%jamie%`
 * sweep that endpoint also returns as `spending`. That bucket is gifts and the
 * like, which is not debt and must not be presented to him as something he owes.
 */
export async function fetchPrivateLoans(
  supabase: SupabaseClient,
  userId: string,
  start: string | null,
  end: string,
): Promise<LoanRow[]> {
  // Paged, not a single .limit(): PostgREST caps a response at 1000 rows and
  // says nothing when it truncates. The all-time call is the running balance on
  // the statement — a silent truncation there would print an authoritative
  // number that is simply wrong.
  const { data: rows, error } = await fetchAllRows<LoanTxRow>((from, to) => {
    let q = supabase
      .from("transactions")
      .select("date, payee, account, amount")
      .eq("user_id", userId)
      .in("category", PRIVATE_LOAN_CATEGORIES)
      .eq("exclusion", false)
      .or("is_split_parent.is.null,is_split_parent.eq.false")
      .lte("date", end)
      // Ordered by id, not date: paging over a non-unique key can repeat or
      // skip rows when several share a date.
      .order("id")
      .range(from, to);
    if (start) q = q.gte("date", start);
    return q;
  });
  if (error) throw new Error(`private loans: ${error.message}`);

  return rows
    .map((r) => ({
      date: String(r.date),
      payee: r.payee ?? null,
      account: r.account ?? null,
      amount: -Number(r.amount ?? 0),
    }))
    // Newest first, which is what the statement lists them in. Sorted here
    // rather than in the query because the query has to order by id to page.
    .sort((a, b) => b.date.localeCompare(a.date));
}

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/** Roll the raw draw lines up into the named buckets Chris sees on his screens. */
function toBuckets(
  lines: Awaited<ReturnType<typeof fetchJamieDrawLines>>,
): StatementBucket[] {
  const by = new Map<string, number>();
  for (const l of lines) {
    const leaf = l.accountPath.includes(":")
      ? l.accountPath.split(":").pop()!.trim()
      : l.accountPath.trim();
    const label = normalizeDistLeaf(leaf, l.tx.name);
    by.set(label, (by.get(label) ?? 0) + l.amount);
  }
  return [...by.entries()]
    .map(([label, amount]) => ({ label, amount }))
    .filter((b) => b.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

function figures(
  lines: Awaited<ReturnType<typeof fetchJamieDrawLines>>,
  earned: number | null,
  privateLoans: number,
): PeriodFigures {
  const tookFromGym = sum(lines.map((l) => l.amount));
  const extraAboveEarned = earned === null ? null : tookFromGym - earned;
  return {
    tookFromGym,
    earned,
    extraAboveEarned,
    privateLoans,
    totalBorrowed: extraAboveEarned === null ? null : extraAboveEarned + privateLoans,
    buckets: toBuckets(lines),
  };
}

/**
 * Build the whole statement for one month.
 *
 * @param month YYYY-MM — the month being reported on (normally last month).
 */
export async function buildJamieStatement(
  supabase: SupabaseClient,
  userId: string,
  month: string,
): Promise<JamieStatement> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`month must be YYYY-MM, got "${month}"`);
  }
  const year = month.slice(0, 4);
  const monthStart = `${month}-01`;
  const monthEnd = endOfMonth(month);
  const yearStart = `${year}-01-01`;

  const [
    monthLines,
    ytdLines,
    monthLoans,
    ytdLoans,
    allLoans,
    monthEarned,
    ytdEarned,
  ] = await Promise.all([
    fetchJamieDrawLines(supabase, userId, monthStart, monthEnd),
    fetchJamieDrawLines(supabase, userId, yearStart, monthEnd),
    fetchPrivateLoans(supabase, userId, monthStart, monthEnd),
    fetchPrivateLoans(supabase, userId, yearStart, monthEnd),
    fetchPrivateLoans(supabase, userId, null, monthEnd),
    fetchJamieEarned(monthStart, monthEnd),
    fetchJamieEarned(yearStart, monthEnd),
  ]);

  const monthLoanTotal = sum(monthLoans.map((r) => r.amount));
  const ytdLoanTotal = sum(ytdLoans.map((r) => r.amount));

  return {
    month,
    monthLabel: monthLabel(month),
    yearLabel: year,
    monthStart,
    monthEnd,
    yearStart,
    forMonth: figures(monthLines, monthEarned?.earned ?? null, monthLoanTotal),
    yearToDate: figures(ytdLines, ytdEarned?.earned ?? null, ytdLoanTotal),
    privateLoanBalanceAllTime: sum(allLoans.map((r) => r.amount)),
    // Positive rows are money lent, negative rows money paid back — the sign
    // was already flipped to read as debt in fetchPrivateLoans.
    privateLoanLentAllTime: sum(allLoans.filter((r) => r.amount > 0).map((r) => r.amount)),
    privateLoanRepaidAllTime: -sum(allLoans.filter((r) => r.amount < 0).map((r) => r.amount)),
    loanRows: monthLoans,
    earnedUnavailable: monthEarned === null || ytdEarned === null,
  };
}
