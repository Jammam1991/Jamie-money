import type { Person } from "@/lib/person";
import { nowPacific } from "./date-utils";

export type DebtScope = "chris" | "jamie" | "joint" | "business" | "lennon";

export type DebtType =
  | "credit_card"
  | "auto_loan"
  | "mortgage"
  | "personal_loan"
  | "student_loan"
  | "line_of_credit"
  | "other";

export const DEBT_TYPES: { value: DebtType; label: string }[] = [
  { value: "credit_card", label: "Credit Card" },
  { value: "auto_loan", label: "Auto Loan" },
  { value: "mortgage", label: "Mortgage" },
  { value: "personal_loan", label: "Personal Loan" },
  { value: "student_loan", label: "Student Loan" },
  { value: "line_of_credit", label: "Line of Credit" },
  { value: "other", label: "Other" },
];

export const DEBT_TYPE_LABEL: Record<DebtType, string> = Object.fromEntries(
  DEBT_TYPES.map((t) => [t.value, t.label]),
) as Record<DebtType, string>;

// Tailwind colour family per type, used for the breakdown bar + small chips.
export const DEBT_TYPE_COLOR: Record<DebtType, string> = {
  credit_card: "bg-rose-500",
  auto_loan: "bg-amber-500",
  mortgage: "bg-indigo-500",
  personal_loan: "bg-violet-500",
  student_loan: "bg-sky-500",
  line_of_credit: "bg-emerald-500",
  other: "bg-slate-400",
};

export function isDebtType(v: string): v is DebtType {
  return DEBT_TYPES.some((t) => t.value === v);
}

export function isDebtScope(v: string): v is DebtScope {
  return v === "chris" || v === "jamie" || v === "joint" || v === "business" || v === "lennon";
}

/**
 * Who personally signed for a debt. Business debt is still business debt when
 * Chris or Jamie guarantees it — `scope` says whose debt it is, this says
 * who's on the hook. `null` means nothing personal is pledged.
 */
export type DebtSecuredBy = "chris" | "jamie" | "joint";

export const DEBT_SECURED_BY: { value: DebtSecuredBy; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "joint", label: "Both" },
];

export function isDebtSecuredBy(v: string): v is DebtSecuredBy {
  return v === "chris" || v === "jamie" || v === "joint";
}

export type DebtSort = "balance-desc" | "apr-desc" | "balance-asc";

export function isDebtSort(v: string | null | undefined): v is DebtSort {
  return v === "balance-desc" || v === "apr-desc" || v === "balance-asc";
}

export const DEBT_SORTS: { value: DebtSort; label: string; hint: string }[] = [
  { value: "balance-desc", label: "Largest balance", hint: "Default" },
  { value: "apr-desc", label: "Highest APR", hint: "Avalanche" },
  { value: "balance-asc", label: "Smallest balance", hint: "Snowball" },
];

/**
 * A debt page URL that carries its view settings. Every control that links
 * back to the page (sort chips, the car-loan switch, the Global scope chips)
 * builds its href through this, so flipping one setting keeps the others
 * instead of quietly resetting them. Empty values are left out.
 */
export function debtPageHref(base: string, params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  return qs ? `${base}?${qs}` : base;
}

/** `?cars=hide` takes every car loan out of a debt page's totals and charts. */
export const HIDE_CARS_PARAM = "cars";
export const HIDE_CARS_VALUE = "hide";

/** `?td=hide` takes the TD Bank loans (Lennon Court mortgage + its deferred
 *  balance) out of a debt page's totals and charts. */
export const HIDE_TD_PARAM = "td";
export const HIDE_TD_VALUE = "hide";

/** A TD Bank loan — not a card. A store card issued through TD
 *  ("NORDSTROM/TD BANK USA") stays in. */
export function isTdBankLoan(a: { name: string; type: DebtType }): boolean {
  return a.type !== "credit_card" && /\btd\s*bank\b/i.test(a.name);
}

/** "Spending debt" — everything left once the house loans (TD Bank) and the
 *  car loans come out. The Beacon HELOC stays in: Chris counts it as borrowed
 *  spending money, not house debt. Same two rules as the ?td / ?cars filters,
 *  so the "Total Spending Debt" card and those filters can't disagree. */
export function isSpendingDebt(a: { name: string; type: DebtType }): boolean {
  return a.type !== "auto_loan" && !isTdBankLoan(a);
}

export const DEBT_SECTIONS = [
  "Lennon Court",
  "Personal Loans (Business Use)",
] as const;

export type DebtSection = (typeof DEBT_SECTIONS)[number];

export type RateType = "fixed" | "variable";

export type RateTier = {
  id: string;
  label: string;      // "Purchases", "Balance Transfer", "Cash Advance"
  apr: number;        // e.g. 0 for promo, 24.99 for regular
  balance: number;    // amount of balance subject to this rate
  is_promo: boolean;
  promo_expires: string | null; // YYYY-MM-DD
};

export type DebtAccount = {
  id: string;
  scope: DebtScope;
  name: string;
  type: DebtType;
  balance: number;
  interest_rate: number; // APR percent (regular / post-intro rate)
  rate_type: RateType;
  intro_rate: number | null;          // promotional APR, e.g. 0 for 0% offers
  intro_rate_expires: string | null;  // YYYY-MM-DD when intro period ends
  min_monthly_payment: number;
  opened_date: string | null;
  notes: string | null;
  plaid_account_id: string | null;
  section: string | null;
  credit_report_day: number | null;
  term_months: number | null;
  closed_at: string | null;           // ISO timestamp when account was archived
  rate_tiers?: { label: string; apr: number; balance: number }[] | null;
  /** Who personally guarantees it. Optional — most views never load it. */
  secured_by?: DebtSecuredBy | null;
  /** True when this account is pulled in only via the "Legal" toggle — it
   *  belongs to another profile's scope but the viewer is secured_by on it. */
  legalOnly?: boolean;
};

export type DebtHistoryEntry = {
  id: string;
  account_id: string;
  date: string; // YYYY-MM-DD
  balance: number;
  payment_made: number;
  interest_charged: number;
  note: string | null;
  missed_payment: boolean;
  /** When the row was written — for a YTD snapshot, when its statement was applied. */
  created_at?: string | null;
};

export type FicoEntry = {
  id: string;
  person: "chris" | "jamie";
  date: string; // YYYY-MM-DD
  score: number;
  note: string | null;
};

export function ficoLabel(score: number): string {
  if (score >= 800) return "Exceptional";
  if (score >= 740) return "Very Good";
  if (score >= 670) return "Good";
  if (score >= 580) return "Fair";
  return "Poor";
}

export function ficoColor(score: number): string {
  if (score >= 800) return "text-emerald-600";
  if (score >= 740) return "text-green-600";
  if (score >= 670) return "text-yellow-600";
  if (score >= 580) return "text-orange-500";
  return "text-rose-600";
}

// ─────────────────────────────────────────
// Scope filtering
// ─────────────────────────────────────────
/**
 * Personal mode: which scopes does a given tab see?
 *
 *   CM       (chris)    → ['chris', 'joint']                      — Chris + shared household
 *   LC       (lennon)   → ['lennon']                              — LC only
 *   P        (combined) → ['chris', 'lennon', 'joint']            — CM + LC
 *   JM       (jamie)    → ['jamie', 'joint']                      — Jamie + shared household
 *   Joint               → ['chris', 'jamie', 'joint']             — CM + JM (no LC)
 *   Combined (all)      → ['chris', 'jamie', 'lennon', 'joint']   — everyone
 *
 * Joint-owner accounts are shared between Chris and Jamie, so they show in
 * both CM and JM (and naturally in P / Joint / Combined). LC is intentionally
 * separate — Lennon Court only appears under LC, P, and Combined.
 *
 * The query layer separately handles `section='Lennon Court'` rows (used
 * as an encoding workaround until the `debt_accounts.scope` CHECK
 * constraint accepts 'lennon' directly), folding them into LC / P / Combined
 * via OR clauses and excluding them from CM / JM / Joint.
 */
export function scopesForPerson(person: Person): DebtScope[] {
  if (person === "all") return ["chris", "jamie", "lennon", "joint"];
  if (person === "joint") return ["chris", "jamie", "joint"];
  if (person === "combined") return ["chris", "lennon", "joint"];
  if (person === "lennon") return ["lennon"];
  return [person, "joint"];
}

/**
 * Real-estate debt: the Lennon Court property loans (carried either as
 * scope='lennon' or section='Lennon Court' — see scopesForPerson above) plus
 * any mortgage or account filed under a Real Estate section.
 *
 * Shared on purpose. The "Total Non Real Estate Debt" card on the debt page
 * and the "Total Personal (No RE)" tile in the summary row both key off this,
 * so the two totals can never drift apart the way two hand-rolled copies of
 * the rule would.
 */
export function isRealEstateDebt(
  a: Pick<DebtAccount, "scope" | "section" | "type">,
): boolean {
  return (
    a.scope === "lennon" ||
    a.section === "Lennon Court" ||
    a.section === "Real Estate" ||
    a.type === "mortgage"
  );
}

// ─────────────────────────────────────────
// Sorting + summary
// ─────────────────────────────────────────
export function sortAccounts(accounts: DebtAccount[], sort: DebtSort): DebtAccount[] {
  const copy = [...accounts];
  if (sort === "apr-desc") return copy.sort((a, b) => b.interest_rate - a.interest_rate);
  if (sort === "balance-asc") return copy.sort((a, b) => a.balance - b.balance);
  return copy.sort((a, b) => b.balance - a.balance);
}

export type DebtSummary = {
  totalBalance: number;
  weightedApr: number;         // standard rate (interest_rate), weighted by balance
  effectiveWeightedApr: number; // promo-aware: uses intro_rate when active
  hasActivePromos: boolean;    // true if any account has an active intro rate
  totalMinPayment: number;
  byType: { type: DebtType; total: number }[];
};

/** Returns the APR actually accruing right now — intro rate if active, otherwise regular. */
/** "YYYY-MM-DD" from a Date's local parts (no UTC shift). */
function localYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** True while a promo rate is still running. Compares calendar days:
 *  `new Date("YYYY-MM-DD")` is UTC midnight, which in Pacific is 4–5pm the
 *  day BEFORE, so screens that compared Dates dropped the promo a day early.
 *  Every screen and total uses this one rule. */
export function isIntroActive(
  account: Pick<DebtAccount, "intro_rate" | "intro_rate_expires">,
  now: Date = nowPacific(),
): boolean {
  return account.intro_rate != null
    && account.intro_rate_expires != null
    && account.intro_rate_expires.slice(0, 10) > localYmd(now);
}

export function effectiveApr(
  account: Pick<DebtAccount, "intro_rate" | "intro_rate_expires" | "interest_rate">,
  now: Date = nowPacific(),
): number {
  return isIntroActive(account, now) ? account.intro_rate! : account.interest_rate;
}

/**
 * Rate tiers live as a jsonb array on `debt_accounts.rate_tiers` — there is no
 * separate table. Statement imports write `{label, apr, balance}`; a tier typed
 * in by hand or a promo also carries `is_promo` / `promo_expires`. A tier has
 * no id of its own, so its position in the array stands in for one.
 */
export function rateTiersFromJson(raw: unknown): RateTier[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t, i): RateTier[] => {
    if (!t || typeof t !== "object") return [];
    const r = t as Record<string, unknown>;
    const apr = Number(r.apr);
    const balance = Number(r.balance);
    if (!Number.isFinite(apr) || !Number.isFinite(balance)) return [];
    return [{
      id: String(i),
      label: String(r.label ?? "Balance"),
      apr,
      balance,
      is_promo: r.is_promo === true,
      promo_expires: typeof r.promo_expires === "string" && r.promo_expires ? r.promo_expires : null,
    }];
  });
}

/** Promo tiers with money on them whose promo ends between `fromIso` and `toIso` (inclusive). */
export function expiringPromoTiers(tiers: RateTier[], fromIso: string, toIso: string): RateTier[] {
  return tiers.filter(
    (t) => t.is_promo && t.balance > 0 && t.promo_expires != null && t.promo_expires >= fromIso && t.promo_expires <= toIso,
  );
}

export function summarize(accounts: DebtAccount[]): DebtSummary {
  const now = new Date();
  let totalBalance = 0;
  let totalMinPayment = 0;
  let weightedAprNum = 0;
  let effectiveAprNum = 0;
  let hasActivePromos = false;
  const byTypeMap = new Map<DebtType, number>();
  for (const a of accounts) {
    totalBalance += a.balance;
    totalMinPayment += a.min_monthly_payment;
    weightedAprNum += a.balance * a.interest_rate;
    const effRate = effectiveApr(a, now);
    effectiveAprNum += a.balance * effRate;
    if (effRate !== a.interest_rate) hasActivePromos = true;
    byTypeMap.set(a.type, (byTypeMap.get(a.type) ?? 0) + a.balance);
  }
  const weightedApr = totalBalance > 0 ? weightedAprNum / totalBalance : 0;
  const effectiveWeightedApr = totalBalance > 0 ? effectiveAprNum / totalBalance : 0;
  const byType = [...byTypeMap.entries()]
    .map(([type, total]) => ({ type, total }))
    .sort((a, b) => b.total - a.total);
  return { totalBalance, weightedApr, effectiveWeightedApr, hasActivePromos, totalMinPayment, byType };
}

// ─────────────────────────────────────────
// Per-account derived values
// ─────────────────────────────────────────
/**
 * Special note value written to debt_history when a statement is applied.
 * Entries with this note store the cumulative YTD interest from the statement
 * and are read back with MAX (not SUM) so monthly applies don't double-count.
 */
export const YTD_SNAPSHOT_NOTE = "__ytd_snapshot__";

/** Note on the debt_history row a statement import writes, dated the statement's close. */
export const STATEMENT_NOTE = "Updated from statement";

/** Date (YYYY-MM-DD) of the newest statement applied to this account, or null. */
export function lastStatementDate(history: Pick<DebtHistoryEntry, "date" | "note">[]): string | null {
  let latest: string | null = null;
  for (const h of history) {
    if (h.note !== STATEMENT_NOTE) continue;
    const d = h.date.slice(0, 10);
    if (latest === null || d > latest) latest = d;
  }
  return latest;
}

export type InterestTotals = {
  lifetime: number;
  thisMonth: number;
  lifetimeByAccount: Map<string, number>;
  thisMonthByAccount: Map<string, number>;
  /** accountId → year → interest; `fromStatement` when a YTD snapshot set the figure. */
  byAccountYear: Map<string, Map<number, { amount: number; fromStatement: boolean }>>;
  /** The transaction rows that survived de-duplication — the ones to chart. */
  txnRows: TrendRow[];
};

/**
 * Interest charged, from the two places it is recorded:
 *   - `debt_history` rows (callers pass only the accounts they show), which
 *     include `__ytd_snapshot__` rows carrying a statement's year-to-date total;
 *   - interest transactions (`loadCsvDebtInterest`), one row per account-month.
 *
 * A transaction month is skipped when that account already has a history row
 * with interest in the same month. A snapshot is a running total, not a charge,
 * and the months it covers are usually in the monthly rows or transactions
 * already — so per account-year it counts only as far as those fall short of
 * it (MAX, never added on top). Adding it cost 27% extra on the lifetime tile,
 * and some statements were applied three times.
 */
export function sumDebtInterest(
  history: TrendRow[],
  txnInterest: TrendRow[],
  thisMonthPrefix: string,
): InterestTotals {
  const monthsWithRealInterest = new Set<string>();
  for (const h of history) {
    if (h.note !== YTD_SNAPSHOT_NOTE && h.interest_charged > 0) {
      monthsWithRealInterest.add(`${h.account_id}|${h.date.slice(0, 7)}`);
    }
  }
  const txnRows = txnInterest.filter(
    (t) => !monthsWithRealInterest.has(`${t.account_id}|${t.date.slice(0, 7)}`),
  );

  const monthly = new Map<string, number>();
  const snapshot = new Map<string, number>();
  const thisMonthByAccount = new Map<string, number>();
  const addMonthly = (r: TrendRow) => {
    const key = `${r.account_id}|${r.date.slice(0, 4)}`;
    monthly.set(key, (monthly.get(key) ?? 0) + r.interest_charged);
    if (r.date.startsWith(thisMonthPrefix)) {
      thisMonthByAccount.set(r.account_id, (thisMonthByAccount.get(r.account_id) ?? 0) + r.interest_charged);
    }
  };
  for (const h of history) {
    if (h.note === YTD_SNAPSHOT_NOTE) {
      const key = `${h.account_id}|${h.date.slice(0, 4)}`;
      snapshot.set(key, Math.max(snapshot.get(key) ?? 0, h.interest_charged));
    } else if (h.interest_charged !== 0) {
      addMonthly(h);
    }
  }
  for (const t of txnRows) addMonthly(t);

  const byAccountYear: InterestTotals["byAccountYear"] = new Map();
  const lifetimeByAccount = new Map<string, number>();
  for (const key of new Set([...monthly.keys(), ...snapshot.keys()])) {
    const [accountId, year] = key.split("|");
    const fromRows = monthly.get(key) ?? 0;
    const fromStatement = snapshot.has(key) && (snapshot.get(key) ?? 0) > fromRows;
    // A year can net below zero only when credits that are not interest (card
    // rewards filed as finance charges — Citi 2016-21) outweigh the charges;
    // that must not cancel real interest from other years.
    const amount = Math.max(0, fromStatement ? (snapshot.get(key) ?? 0) : fromRows);
    const years = byAccountYear.get(accountId) ?? new Map();
    years.set(Number(year), { amount, fromStatement });
    byAccountYear.set(accountId, years);
    lifetimeByAccount.set(accountId, (lifetimeByAccount.get(accountId) ?? 0) + amount);
  }

  const sum = (m: Map<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);
  return {
    lifetime: sum(lifetimeByAccount),
    thisMonth: sum(thisMonthByAccount),
    lifetimeByAccount,
    thisMonthByAccount,
    byAccountYear,
    txnRows,
  };
}

export type InterestTile = { value: number; sub?: string };

/**
 * The Interest YTD and lifetime tiles on a debt's detail page.
 *
 * A statement's YTD figure stops at that statement — SoFi's was applied in May
 * and read as the whole year in September. When a statement figure is part of
 * the year, the months after the last thing on record (the statement, or the
 * latest interest row) are estimated at today's balance and rate, and the label
 * says so. Returns `lifetime: null` when nothing is on record at all; YTD is
 * then an estimate for the whole year.
 */
export function accountInterestTiles(
  account: Pick<DebtAccount, "id" | "balance" | "interest_rate" | "intro_rate" | "intro_rate_expires">,
  history: Array<Pick<DebtHistoryEntry, "date" | "interest_charged" | "note" | "created_at">>,
  txnInterest: TrendRow[],
  now: Date,
): { hasData: boolean; ytd: InterestTile; lifetime: InterestTile | null } {
  const year = now.getFullYear();
  const rows: TrendRow[] = history.map((h) => ({
    account_id: account.id,
    date: h.date,
    balance: null,
    interest_charged: h.interest_charged,
    note: h.note,
  }));
  const t = sumDebtInterest(rows, txnInterest, "");
  const years = t.byAccountYear.get(account.id);
  const apr = effectiveApr(account, now);
  if (!years || years.size === 0) {
    return {
      hasData: false,
      ytd: { value: estimatedYtdInterest(account.balance, apr, now), sub: "est. from balance × APR" },
      lifetime: null,
    };
  }

  let ytd: InterestTile = { value: Math.max(0, years.get(year)?.amount ?? 0) };
  const snap = history
    .filter((h) => h.note === YTD_SNAPSHOT_NOTE && h.date.startsWith(`${year}-`) && h.created_at)
    .sort((a, b) => b.interest_charged - a.interest_charged)[0];
  if (snap?.created_at) {
    const monthLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    const appliedAt = new Date(snap.created_at);
    const appliedMonth = snap.created_at.slice(0, 7);
    const monthly = [...rows.filter((r) => r.note !== YTD_SNAPSHOT_NOTE), ...t.txnRows].filter(
      (r) => r.date.startsWith(`${year}-`) && r.interest_charged !== 0,
    );
    const monthlySum = monthly.reduce((s, r) => s + r.interest_charged, 0);
    const later = monthly.filter((r) => r.date.slice(0, 7) > appliedMonth);
    const fromStatement = snap.interest_charged + later.reduce((s, r) => s + r.interest_charged, 0);
    const statementWins = fromStatement > monthlySum;
    // On record through the end of the latest month with a row, or the day the
    // statement was applied, whichever is later.
    const lastRowMonth = (statementWins ? later : monthly).map((r) => r.date.slice(0, 7)).sort().pop();
    let coveredThrough = statementWins ? appliedAt : new Date(0);
    if (lastRowMonth) {
      const [ly, lm] = lastRowMonth.split("-").map(Number);
      const monthEnd = new Date(ly, lm, 1);
      if (monthEnd > coveredThrough) coveredThrough = monthEnd;
    }
    const estimate = account.balance > 0 && apr > 0 && now > coveredThrough
      ? account.balance * (apr / 100) * ((now.getTime() - coveredThrough.getTime()) / (365 * 86400000))
      : 0;
    const onRecord = Math.max(0, statementWins ? fromStatement : monthlySum);
    const recordLabel = statementWins
      ? `through ${monthLabel(appliedAt)} statement${later.length > 0 ? " + later charges" : ""}`
      : `on record through ${monthLabel(new Date(coveredThrough.getTime() - 86400000))}`;
    ytd = estimate > 0
      ? { value: onRecord + estimate, sub: `${recordLabel} + est. since` }
      : { value: onRecord, sub: statementWins ? recordLabel : undefined };
  }

  let priorYears = 0;
  for (const [y, v] of years) if (y !== year) priorYears += v.amount;
  return {
    hasData: true,
    ytd,
    lifetime: {
      value: priorYears + ytd.value,
      sub: ytd.sub ? `incl. ${year} ${ytd.sub.includes("est.") ? "estimate" : "statement"}` : undefined,
    },
  };
}

/**
 * Total interest that will be paid over the full amortization (projected).
 * `Infinity` when the payment never clears the balance (it doesn't cover the
 * interest, or it would take more than 40 years) — a running total cut off
 * there read as "costs $0" or as a made-up finite figure.
 */
/**
 * An intro (promo) rate still running: its APR and how many monthly cycles it
 * still covers, counting the current one. Undefined once it has ended, or when
 * the account has none. Same calendar-day rule as effectiveApr.
 */
export type IntroTerms = { apr: number; months: number };
export function introTerms(
  account: Pick<DebtAccount, "intro_rate" | "intro_rate_expires" | "interest_rate">,
  now: Date = nowPacific(),
): IntroTerms | undefined {
  if (account.intro_rate == null || account.intro_rate_expires == null) return undefined;
  const expires = account.intro_rate_expires.slice(0, 10);
  const today = localYmd(now);
  if (expires <= today) return undefined;
  const days = (Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return { apr: account.intro_rate, months: Math.max(1, Math.ceil(days / 30.4375)) };
}

export function projectedTotalInterest(
  balance: number,
  aprPercent: number,
  payment: number,
  // A promo rate covering the first `months` cycles, then `aprPercent`.
  intro?: IntroTerms,
): number {
  if (balance <= 0) return 0;
  if (payment <= 0) return aprPercent > 0 || (intro?.apr ?? 0) > 0 ? Infinity : 0;
  let total = 0;
  for (let i = 0; i < 480 && balance > 0.005; i++) {
    const apr = intro && i < intro.months ? intro.apr : aprPercent;
    const monthlyRate = apr / 100 / 12;
    const interest = monthlyRate > 0 ? balance * monthlyRate : 0;
    if (payment <= interest) return Infinity;
    const principal = Math.min(payment, balance + interest) - interest;
    balance = Math.max(0, balance - principal);
    total += interest;
  }
  return balance > 0.005 ? Infinity : total;
}

/**
 * Interest from Jan 1 to `now` at today's balance and rate — the stand-in for
 * an account that has no interest on record at all. An estimate, and labelled
 * as one wherever it is shown.
 */
export function estimatedYtdInterest(balance: number, aprPercent: number, now: Date): number {
  if (balance <= 0 || aprPercent <= 0) return 0;
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const daysElapsed = Math.floor((now.getTime() - yearStart.getTime()) / 86400000) + 1;
  return balance * (aprPercent / 100) * (daysElapsed / 365);
}

/**
 * Months until paid off if the user keeps paying min_monthly_payment.
 * Returns null if the minimum doesn't even cover monthly interest (never pays off).
 * For zero-interest debt, returns balance / payment.
 */
export function projectedPayoffMonths(
  balance: number,
  aprPercent: number,
  minPayment: number,
  // A promo rate covering the first `months` cycles, then `aprPercent`.
  intro?: IntroTerms,
): number | null {
  if (balance <= 0) return 0;
  if (minPayment <= 0) return null;
  if (intro && intro.months > 0) {
    const introRate = intro.apr / 100 / 12;
    let b = balance;
    for (let m = 1; m <= intro.months; m++) {
      b = b * (1 + introRate) - minPayment;
      if (b <= 0.005) return m;
    }
    const rest = projectedPayoffMonths(b, aprPercent, minPayment);
    return rest === null ? null : intro.months + rest;
  }
  const monthlyRate = aprPercent / 100 / 12;
  if (monthlyRate <= 0) return Math.ceil(balance / minPayment);
  // Interest accrued in month 1 — if min payment doesn't beat it, never pays off.
  if (minPayment <= balance * monthlyRate) return null;
  const n = -Math.log(1 - (balance * monthlyRate) / minPayment) / Math.log(1 + monthlyRate);
  return Math.ceil(n);
}

/** Convert "months from now" to a YYYY-MM-DD payoff date. */
export function payoffDateString(months: number, from: Date = new Date()): string {
  // Use day=1 to avoid month-end overflow (Jan 31 + 1 month → Mar 3).
  // The payoff date is displayed as ~YYYY-MM so the day value doesn't matter.
  const d = new Date(from.getFullYear(), from.getMonth() + months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

// ─────────────────────────────────────────
// Formatting helpers
// ─────────────────────────────────────────
export function fmtMoney(n: number, opts?: { decimals?: number }): string {
  const decimals = opts?.decimals ?? 2;
  return `$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function fmtApr(n: number): string {
  return `${n.toFixed(n < 10 ? 2 : 1)}%`;
}

export function fmtPayoff(months: number | null): string {
  if (months === null) return "Never (min < interest)";
  if (months === 0) return "Paid off";
  if (months < 12) return `${months} mo`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  if (rem === 0) return `${years} yr`;
  return `${years} yr ${rem} mo`;
}

// ─────────────────────────────────────────
// Interest accrual (APR × balance)
// ─────────────────────────────────────────

/** Monthly interest accruing right now based on current balances × APR.
 *  This is an estimate — not the same as interest logged in payment history. */
export function calcMonthlyAccruingInterest(accounts: DebtAccount[]): number {
  let total = 0;
  for (const a of accounts) {
    const rate = effectiveApr(a); // same promo rule as every debt screen
    total += (a.balance * (rate / 100)) / 12;
  }
  return total;
}

// ─────────────────────────────────────────
// Monthly trend aggregation
// ─────────────────────────────────────────
export type MonthPoint = {
  month: string;    // "2026-05"
  label: string;    // "May '26"
  balance: number;  // total debt this month
  interest: number; // total interest charged this month
  delta: number;    // balance change vs prior month (negative = debt reduced)
  // How many accounts had a balance on record by this month. A trend chart
  // only sums the accounts it has data for, so a month where this number
  // grows shows a jump that is composition, not borrowing — charts use it to
  // say so instead of letting the step read as new debt. Optional because
  // buildScopedMonthlyTrend shares this type and doesn't track it.
  accounts?: number;
};

const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} '${String(y).slice(2)}`;
}

function nextMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 12
    ? `${y + 1}-01`
    : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/**
 * A `debt_history` row as the trend builders see it.
 *
 * `balance: null` means "this row carries no balance reading". The interest
 * rows `loadCsvDebtInterest` synthesizes from transactions used to arrive as
 * `balance: 0`, which reset the account's running balance to zero for that
 * month — that is what flat-lined the whole pre-2023 span of the debt trend
 * chart and put the sawtooth crashes through 2024-2026.
 */
export type TrendRow = {
  account_id: string;
  date: string;
  balance: number | null;
  interest_charged: number;
  note?: string | null;
};

/**
 * True when a row carries a real balance reading — i.e. it is safe to read
 * `row.balance` as "what was owed on this date". Interest-only rows and
 * `__ytd_snapshot__` rows are not.
 */
export function hasBalanceReading(row: TrendRow): row is TrendRow & { balance: number } {
  return row.balance !== null && row.note !== YTD_SNAPSHOT_NOTE;
}

type MonthSlice = {
  month: string;
  /** Every row dated in this month — interest sums across all of them. */
  entries: TrendRow[];
  /** accountId -> last *known* balance, rolled forward from earlier months. */
  balances: Map<string, number>;
};

/**
 * Walk first month → current month, carrying each account's last known balance
 * forward. Rows that carry no real reading never overwrite a balance:
 *
 *   - `balance: null` — interest-only rows synthesized from transactions.
 *   - `note === YTD_SNAPSHOT_NOTE` — the Jan-1 rows apply-statement writes,
 *     whose `balance` is the balance as of the *statement*, not January's, and
 *     whose `interest_charged` is a cumulative YTD figure rather than one
 *     month's charge. Neither belongs in a monthly series, so they're dropped.
 *
 * Note this only ever sums accounts that already have a balance on record, so
 * the series covers whatever MoneyApp happened to be tracking that month.
 */
function walkTrendMonths(rows: TrendRow[], accountIds: Set<string>): MonthSlice[] {
  const relevant = rows
    .filter((r) => accountIds.has(r.account_id) && r.note !== YTD_SNAPSHOT_NOTE)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (relevant.length === 0) return [];

  const byMonth = new Map<string, TrendRow[]>();
  for (const r of relevant) {
    const m = r.date.slice(0, 7);
    const list = byMonth.get(m);
    if (list) list.push(r);
    else byMonth.set(m, [r]);
  }

  // Pacific: on the last evening of a month the server's UTC date is already
  // next month, which added a phantom month to every debt trend chart.
  const now = nowPacific();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const balances = new Map<string, number>();
  const slices: MonthSlice[] = [];

  for (let m = relevant[0].date.slice(0, 7); m <= currentMonth; m = nextMonth(m)) {
    const entries = byMonth.get(m) ?? [];

    // Latest row *that carries a balance* wins, per account, per month.
    const latest = new Map<string, TrendRow>();
    for (const e of entries) {
      if (e.balance === null) continue;
      const prev = latest.get(e.account_id);
      if (!prev || e.date > prev.date) latest.set(e.account_id, e);
    }
    for (const [id, e] of latest) balances.set(id, e.balance as number);

    if (balances.size === 0) continue;
    slices.push({ month: m, entries, balances: new Map(balances) });
  }

  return slices;
}

// Per-scope breakdown — one balance + interest column per scope.
export type ScopedMonthPoint = MonthPoint & {
  byScope: Partial<Record<DebtScope, number>>;
  interestByScope: Partial<Record<DebtScope, number>>;
};

export function buildScopedMonthlyTrend(
  rows: TrendRow[],
  accountScopeMap: Map<string, DebtScope>, // accountId -> scope
): ScopedMonthPoint[] {
  const accountIds = new Set(accountScopeMap.keys());
  const result: ScopedMonthPoint[] = [];
  let prevTotal: number | null = null;

  for (const { month, entries, balances } of walkTrendMonths(rows, accountIds)) {
    const byScope: Partial<Record<DebtScope, number>> = {};
    const interestByScope: Partial<Record<DebtScope, number>> = {};

    for (const [id, bal] of balances) {
      const scope = accountScopeMap.get(id);
      if (!scope) continue;
      byScope[scope] = (byScope[scope] ?? 0) + bal;
    }
    for (const e of entries) {
      const scope = accountScopeMap.get(e.account_id);
      if (!scope) continue;
      interestByScope[scope] = (interestByScope[scope] ?? 0) + e.interest_charged;
    }

    const totalBalance = Object.values(byScope).reduce((s, v) => s + (v ?? 0), 0);
    const totalInterest = entries.reduce((s, e) => s + (e.interest_charged || 0), 0);
    const delta = prevTotal !== null ? totalBalance - prevTotal : 0;

    result.push({
      month,
      label: monthLabel(month),
      balance: totalBalance,
      interest: totalInterest,
      delta,
      byScope,
      interestByScope,
    });
    prevTotal = totalBalance;
  }

  return result;
}

// Per-account breakdown — for business/joint pages with multiple accounts.
export type AccountMonthPoint = {
  month: string;
  label: string;
  byAccount: Record<string, number>; // accountId -> balance
  interestByAccount: Record<string, number>;
  totalBalance: number;
  totalInterest: number;
  delta: number;
};

export function buildAccountMonthlyTrend(
  rows: TrendRow[],
  accounts: DebtAccount[],
): AccountMonthPoint[] {
  const accountIds = new Set(accounts.map((a) => a.id));
  const result: AccountMonthPoint[] = [];
  let prevTotal: number | null = null;

  for (const { month, entries, balances } of walkTrendMonths(rows, accountIds)) {
    const byAccount: Record<string, number> = {};
    const interestByAccount: Record<string, number> = {};

    for (const [id, bal] of balances) byAccount[id] = bal;
    for (const e of entries) {
      interestByAccount[e.account_id] =
        (interestByAccount[e.account_id] ?? 0) + e.interest_charged;
    }

    const totalBalance = Object.values(byAccount).reduce((s, v) => s + v, 0);
    const totalInterest = entries.reduce((s, e) => s + (e.interest_charged || 0), 0);
    const delta = prevTotal !== null ? totalBalance - prevTotal : 0;

    result.push({ month, label: monthLabel(month), byAccount, interestByAccount, totalBalance, totalInterest, delta });
    prevTotal = totalBalance;
  }

  return result;
}

export function buildMonthlyTrend(
  rows: TrendRow[],
  accountIds: Set<string>,
): MonthPoint[] {
  const result: MonthPoint[] = [];
  let prevTotal: number | null = null;

  for (const { month, entries, balances } of walkTrendMonths(rows, accountIds)) {
    const totalBalance = [...balances.values()].reduce((s, v) => s + v, 0);
    const totalInterest = entries.reduce((s, e) => s + (e.interest_charged || 0), 0);
    const delta = prevTotal !== null ? totalBalance - prevTotal : 0;

    result.push({ month, label: monthLabel(month), balance: totalBalance, interest: totalInterest, delta, accounts: balances.size });
    prevTotal = totalBalance;
  }

  return result;
}
