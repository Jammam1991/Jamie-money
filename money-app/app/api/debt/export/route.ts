import { NextRequest, NextResponse } from "next/server";
import type { createClient } from "@/lib/supabase/server";
import { authenticateRequest } from "@/lib/api-auth";
import { jsonError, resolveUserId } from "@/lib/api-helpers";
import { scopesForPerson, type DebtScope } from "@/lib/debt";
import { isPerson } from "@/lib/person";
import { getReportCreditLimits, type LimitDebtRow } from "@/lib/credit-report-limits";
import { loadRolledInCarDebt } from "@/lib/rolled-in-car-debt";
import type {
  CreditInquiry,
  CreditSummary,
  NegativeItem,
  ReportAccount,
  ScoreReasons,
} from "@/lib/credit-score-factors";

// One parsed credit report, exactly as the Credit Report page reads it.
type CreditReportExport = {
  date: string;
  score: number | null;
  reasons: ScoreReasons | null;
  negatives: NegativeItem[];
  summary: CreditSummary | null;
  inquiries: CreditInquiry[];
  accounts: ReportAccount[];
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// How many balance snapshots to send back. Roughly two years of monthly
// credit-report updates across a dozen accounts, with room to spare.
const HISTORY_LIMIT = 500;

// How many parsed credit reports to send back. Each one carries its whole
// account snapshot, so this is the field that decides the payload size.
const REPORT_LIMIT = 12;

// GET /api/debt/export?person=jamie
// GET /api/debt/export?person=all
// GET /api/debt/export?scope=business
//
// Read-only export of one person's debt accounts + credit score, for external
// apps (jamie-money) to sync from via API key. Mirrors the session/api-key
// dual auth used by app/api/pl/accounts.
//
// `person=all` returns every personal scope at once (chris, jamie, lennon,
// joint) — the same set /global/debt totals. Paired with `scope=business` it
// reproduces that page's headline in two calls instead of four. It carries no
// credit-score fields, because those are per-person and "all" is nobody.
//
// The business accounts are asked for by scope rather than by person, because
// they aren't anyone's personally — they're the gym's, and `person` has no
// value that would reach them. Everything credit-score shaped is per-person and
// has no business equivalent, so a business export returns accounts and their
// balance history and leaves those fields empty.
//
// Returns:
//   debts         — open accounts with balance, APR, minimum payment, who
//                   signed for it (`securedBy`), and, where
//                   any ceiling is on record, the credit limit and how much of
//                   it is still available to draw. `creditLimitSource` says
//                   which: "plaid" is live, "report" is off the newest credit
//                   report and is only as fresh as `creditLimitAsOf`.
//                   `balanceAsOf` is when the balance was last refreshed.
//                   `rolledInDebt` is the old-car debt (negative equity)
//                   folded into a car loan at trade-in — the slice the Total
//                   Spending Debt card's "Include Neg Equity" switch adds back.
//                   0 on every other account.
//   fico          — the newest score (kept for callers written before the
//                   history fields existed)
//   ficoHistory   — every score on record, oldest first
//   history       — recent per-account balance snapshots, newest first. Each
//                   credit-report import writes one row per account on the
//                   report date, so grouping these by date reconstructs the
//                   report history.
//   creditReports — the parsed credit reports themselves, newest first: score
//                   factors, negative items, the at-a-glance summary, hard
//                   inquiries and the bureau's own account list. This is what
//                   the Credit Report page renders, so an external app can show
//                   the same screen instead of a thinner summary of it.
type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

type AccountRow = {
  id: unknown;
  balance: unknown;
  plaid_account_id?: unknown;
  // Read only by the credit-report fallback, which matches a report line to an
  // account by lender name and can only speak for that person's own scopes.
  name?: unknown;
  type?: unknown;
  scope?: unknown;
};

type ExportedLimit = {
  limit: number;
  available: number;
  source: "plaid" | "report";
  /** Report date the limit came off; null when it came from the live feed. */
  asOf: string | null;
};

/**
 * The account's real owner, with the legacy Lennon Court encoding folded in.
 *
 * `scope` couldn't hold 'lennon' until debt_accounts_scope_lennon.sql, so LC
 * rows were written as scope='joint' + section='Lennon Court' instead. Every
 * reader inside the app folds both signals (see the note on scopesForPerson);
 * this route was the one that didn't, so the TD Bank mortgage and the deferred
 * balance exported as joint household debt and landed in the wrong bucket in
 * jamie-money.
 *
 * Once no row carries the old encoding this can go back to reading `scope`.
 */
function lennonFolded(a: { scope: unknown; section?: unknown }): string {
  return a.section === "Lennon Court" ? "lennon" : String(a.scope);
}

/**
 * How big the ceiling is on each account, and how much of it is still there to
 * draw, keyed by debt account id.
 *
 * Two sources, in priority order — the same rule the Available Credit card
 * applies in lib/available-credit.ts, deliberately, so the export and the
 * screen can't disagree about the same card:
 *
 *   1. Plaid, where the account is linked and the bank reports a limit. Live,
 *      so it always wins. A "manual:<uuid>" link matches no plaid_accounts row
 *      and counts as unlinked.
 *   2. The newest monthly credit report, for everything else. `debt_accounts`
 *      has no limit column, so before this every credit-report card exported a
 *      null ceiling — which is all of Jamie's, meaning an external app could
 *      never show her headroom at all. `creditLimitSource` marks these so a
 *      caller can tell a month-old snapshot from a live figure.
 *
 * `available` prefers what the bank itself reported, because that's the figure
 * that already accounts for pending draws. Falling back to limit minus the
 * stored balance keeps a bank that reports a limit but no available figure from
 * dropping out of the answer entirely, and is the only way to size a report
 * limit, which never comes with an available figure of its own.
 */
async function creditLimits(
  supabase: SupabaseClient,
  userId: string,
  accounts: AccountRow[],
): Promise<Map<string, ExportedLimit>> {
  const out = new Map<string, ExportedLimit>();
  if (accounts.length === 0) return out;

  const linkIds = accounts
    .map((a) => (a.plaid_account_id == null ? null : String(a.plaid_account_id)))
    .filter((id): id is string => id !== null && !id.startsWith("manual:"));

  const { data } = linkIds.length
    ? await supabase
        .from("plaid_accounts")
        .select("plaid_account_id, available_balance, credit_limit")
        .eq("user_id", userId)
        .in("plaid_account_id", linkIds)
    : { data: [] as Array<Record<string, unknown>> };

  const byLink = new Map((data ?? []).map((r) => [String(r.plaid_account_id), r]));

  const rows: LimitDebtRow[] = accounts.map((a) => ({
    id: String(a.id),
    name: a.name == null ? null : String(a.name),
    type: a.type == null ? null : String(a.type),
    balance: a.balance == null ? null : Number(a.balance),
    scope: a.scope == null ? null : String(a.scope),
  }));
  const reported = await getReportCreditLimits(supabase, userId, rows);

  for (const a of accounts) {
    const id = String(a.id);
    const balance = Math.max(0, Number(a.balance ?? 0));
    const linkId = a.plaid_account_id == null ? null : String(a.plaid_account_id);
    const row = linkId ? byLink.get(linkId) : undefined;
    const plaidLimit = row?.credit_limit == null ? null : Number(row.credit_limit);

    if (plaidLimit != null && plaidLimit > 0) {
      const available =
        row?.available_balance != null
          ? Number(row.available_balance)
          : Math.max(0, plaidLimit - balance);
      out.set(id, {
        limit: plaidLimit,
        available: Math.max(0, available),
        source: "plaid",
        asOf: null,
      });
      continue;
    }

    const fromReport = reported.get(id);
    if (!fromReport) continue;
    out.set(id, {
      limit: fromReport.limit,
      available: Math.max(0, fromReport.limit - balance),
      source: "report",
      asOf: fromReport.asOf,
    });
  }
  return out;
}

type BalanceFeed = {
  /** When the bank feed (or a hand edit, for a manual account) last set it. */
  asOf: string | null;
  /** The bank's own product name, e.g. "Triple Cash Rewards Visa". */
  officialName: string | null;
  mask: string | null;
};

/**
 * How fresh each linked account's balance is, keyed by debt account id.
 *
 * The balance on the debt row is copied from `plaid_accounts`, which only
 * refreshes about weekly to keep Plaid's per-call bill down — so a reader
 * showing a balance needs the date beside it or "$5,585" reads as today's.
 * Unlike creditLimits, manual ("manual:<uuid>") rows count here: they live in
 * the same table and their `last_updated` is the last hand edit. An account
 * linked to neither is simply absent.
 */
async function balanceFeeds(
  supabase: SupabaseClient,
  userId: string,
  accounts: AccountRow[],
): Promise<Map<string, BalanceFeed>> {
  const out = new Map<string, BalanceFeed>();
  const linkIds = accounts
    .map((a) => (a.plaid_account_id == null ? null : String(a.plaid_account_id)))
    .filter((id): id is string => id !== null);
  if (linkIds.length === 0) return out;

  const { data } = await supabase
    .from("plaid_accounts")
    .select("plaid_account_id, last_updated, official_name, mask")
    .eq("user_id", userId)
    .in("plaid_account_id", linkIds);
  const byLink = new Map((data ?? []).map((r) => [String(r.plaid_account_id), r]));

  for (const a of accounts) {
    const row = a.plaid_account_id == null ? undefined : byLink.get(String(a.plaid_account_id));
    if (!row) continue;
    out.set(String(a.id), {
      asOf: row.last_updated == null ? null : String(row.last_updated),
      officialName: row.official_name == null ? null : String(row.official_name),
      mask: row.mask == null ? null : String(row.mask),
    });
  }
  return out;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  const userId = await resolveUserId(auth, req);
  if (userId instanceof NextResponse) return userId;

  // `scope` is the business door and takes precedence; `person` is ignored when
  // it's set, rather than quietly mixing someone's personal accounts in.
  const scopeParam = req.nextUrl.searchParams.get("scope");
  const business = scopeParam === "business";
  if (scopeParam !== null && !business) {
    return jsonError("scope must be business", 400);
  }

  const personParam = req.nextUrl.searchParams.get("person") ?? "jamie";
  let scopes: DebtScope[];
  if (business) {
    scopes = ["business"];
  } else {
    if (!isPerson(personParam)) {
      return jsonError("person must be one of chris, jamie, joint, lennon, combined, all", 400);
    }
    scopes = scopesForPerson(personParam);
  }

  const { data: accounts, error: accountsError } = await auth.supabase
    .from("debt_accounts")
    .select(
      "id, scope, name, type, balance, interest_rate, min_monthly_payment, opened_date, credit_report_day, notes, closed_at, plaid_account_id, section, secured_by",
    )
    .eq("user_id", userId)
    .in("scope", scopes)
    .is("closed_at", null)
    .order("balance", { ascending: false });

  if (accountsError) return jsonError(accountsError.message, 500);

  // The ceiling lives on the Plaid account or on the newest credit report —
  // never on the debt row. An account in neither exports with both fields null
  // rather than a guessed limit, which would read as headroom that doesn't
  // exist.
  const [limits, feeds, rolledIn] = await Promise.all([
    creditLimits(auth.supabase, userId, accounts ?? []),
    balanceFeeds(auth.supabase, userId, accounts ?? []),
    loadRolledInCarDebt(auth.supabase, userId),
  ]);
  // Old-car debt riding inside a car loan, keyed by that loan's id.
  const rolledInByLoan = new Map<string, number>();
  for (const r of rolledIn) {
    rolledInByLoan.set(r.debtAccountId, (rolledInByLoan.get(r.debtAccountId) ?? 0) + r.amount);
  }

  let ficoHistory: { date: string; score: number; note: string | null }[] = [];
  let creditReports: CreditReportExport[] = [];
  if (!business && (personParam === "chris" || personParam === "jamie")) {
    const { data, error } = await auth.supabase
      .from("fico_history")
      .select("date, score, note, reasons, negatives, summary, inquiries, accounts_snapshot")
      .eq("user_id", userId)
      .eq("person", personParam)
      .order("date", { ascending: true });
    if (error) return jsonError(error.message, 500);
    ficoHistory = (data ?? []).map((r) => ({
      date: r.date,
      score: Number(r.score),
      note: r.note ?? null,
    }));

    // Score-only rows (hand-logged, or imported before the parser existed)
    // carry none of these fields — those aren't reports, so they're skipped.
    creditReports = (data ?? [])
      .filter(
        (r) => r.reasons != null || r.negatives != null || r.accounts_snapshot != null,
      )
      .map((r) => ({
        date: String(r.date),
        score: r.score != null ? Number(r.score) : null,
        reasons: (r.reasons as ScoreReasons | null) ?? null,
        negatives: (r.negatives as NegativeItem[] | null) ?? [],
        summary: (r.summary as CreditSummary | null) ?? null,
        inquiries: (r.inquiries as CreditInquiry[] | null) ?? [],
        accounts: (r.accounts_snapshot as ReportAccount[] | null) ?? [],
      }))
      .reverse() // newest first
      .slice(0, REPORT_LIMIT);
  }
  // The newest score, for callers that only want the current number.
  const fico =
    ficoHistory.length > 0
      ? {
          date: ficoHistory[ficoHistory.length - 1].date,
          score: ficoHistory[ficoHistory.length - 1].score,
        }
      : null;

  // Balance snapshots for the accounts we're exporting. Scoped by account id
  // rather than user id so another person's accounts can't leak in.
  const accountIds = (accounts ?? []).map((a) => a.id);
  let history: {
    debtId: string;
    date: string;
    balance: number;
    missedPayment: boolean;
    note: string | null;
  }[] = [];
  if (accountIds.length > 0) {
    const { data, error } = await auth.supabase
      .from("debt_history")
      .select("account_id, date, balance, missed_payment, note")
      .eq("user_id", userId)
      .in("account_id", accountIds)
      .order("date", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (error) return jsonError(error.message, 500);
    history = (data ?? []).map((r) => ({
      debtId: String(r.account_id),
      date: r.date,
      balance: Number(r.balance),
      missedPayment: Boolean(r.missed_payment),
      note: r.note ?? null,
    }));
  }

  return NextResponse.json({
    debts: (accounts ?? []).map((a) => ({
      id: a.id,
      // Who signed for it. Sent so a caller pulling more than one scope doesn't
      // have to remember which request each account came back from.
      scope: lennonFolded(a),
      // Who personally signed for it: "chris", "jamie", "joint", or null when
      // nobody is on record. Set on the gym's accounts, where "the business
      // owes it" and "whose name is on it" are different facts.
      securedBy: a.secured_by ?? null,
      name: a.name,
      type: a.type,
      balance: Number(a.balance),
      apr: Number(a.interest_rate),
      minPayment: Number(a.min_monthly_payment),
      openedDate: a.opened_date ?? null,
      creditReportDay: a.credit_report_day != null ? Number(a.credit_report_day) : null,
      notes: a.notes ?? null,
      // All four null unless a ceiling is on record, from the bank or from the
      // newest credit report. Never derived from the balance alone.
      creditLimit: limits.get(String(a.id))?.limit ?? null,
      availableCredit: limits.get(String(a.id))?.available ?? null,
      creditLimitSource: limits.get(String(a.id))?.source ?? null,
      creditLimitAsOf: limits.get(String(a.id))?.asOf ?? null,
      // When the balance itself was last refreshed (ISO timestamp), and the
      // bank's own name/last four for the account. Null when not linked.
      balanceAsOf: feeds.get(String(a.id))?.asOf ?? null,
      officialName: feeds.get(String(a.id))?.officialName ?? null,
      mask: feeds.get(String(a.id))?.mask ?? null,
      // Negative equity rolled into this car loan, capped at what's still
      // owed — the same figure the Total Spending Debt card adds back.
      rolledInDebt: Math.max(0, Math.min(rolledInByLoan.get(String(a.id)) ?? 0, Number(a.balance))),
    })),
    fico,
    ficoHistory,
    history,
    creditReports,
  });
}
