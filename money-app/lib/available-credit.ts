// "How much room is left?" across every revolving account — credit cards and
// lines of credit — plus whatever headroom sits on other limit-bearing loans.
//
// A limit comes from one of two places. Plaid (`plaid_accounts.credit_limit`)
// is preferred because it's live. Where there's no feed — every one of Jamie's
// cards — the ceiling comes off the newest monthly credit report instead, which
// prints one per account; see lib/credit-report-limits.ts. `debt_accounts`
// itself still has no limit column, so a row that appears in neither place has
// a balance and no ceiling and can't contribute headroom. It is NOT silently
// dropped, though: those accounts come back as `noLimit` so the card can say
// what it couldn't measure. Dropping them made whole people look absent from
// the total.
//
// `available` prefers the bank's own reported figure because that already
// nets out pending authorisations. Falling back to limit − balance keeps an
// issuer that reports a limit but no available figure from dropping out
// entirely. Same rule as /api/debt/export, deliberately.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getReportCreditLimits } from "@/lib/credit-report-limits";

export type CreditLineRow = {
  id: string;
  name: string;
  /** debt_accounts.type — 'credit_card', 'line_of_credit', 'mortgage', … */
  type: string;
  limit: number;
  balance: number;
  available: number;
  /** True when the bank didn't report `available_balance` and we derived it. */
  derived: boolean;
  /** Where the ceiling came from — the live feed, or a credit report. */
  source: "plaid" | "report";
  /** Date of the report the limit came off, when `source` is "report". */
  asOf: string | null;
};

export type AvailableCredit = {
  /** Every account that has a limit, richest headroom first. */
  rows: CreditLineRow[];
  cards: CreditLineRow[];
  /** Lines of credit / HELOCs — headroom you can actually draw as cash. */
  lines: CreditLineRow[];
  /** Limit-bearing accounts that are neither a card nor a line. */
  other: CreditLineRow[];
  /** Open revolving accounts with a balance but no limit anyone reported. */
  noLimit: NoLimitRow[];
  /** What's owed on those, so the omission has a size. */
  noLimitBalance: number;
  totalAvailable: number;
  totalLimit: number;
  totalUsed: number;
  cardsAvailable: number;
  cardsLimit: number;
  linesAvailable: number;
  linesLimit: number;
  otherAvailable: number;
  /** Share of the total limit already drawn, 0–100. */
  utilizationPct: number;
  /** How many rows took their ceiling off a credit report rather than Plaid. */
  reportSourced: number;
  /** Newest report date any of those limits came from, for the caption. */
  reportAsOf: string | null;
};

export type NoLimitRow = { id: string; name: string; type: string; balance: number };

type DebtRow = {
  id: string;
  name: string | null;
  type: string | null;
  balance: number | null;
  plaid_account_id: string | null;
  /** Needed so a person's report can only set limits on their own accounts. */
  scope?: string | null;
};

/** Only revolving accounts have "available credit" to speak of. A mortgage
 *  with no limit isn't a gap in the data, it just has no headroom concept. */
const REVOLVING = new Set(["credit_card", "line_of_credit"]);

/** Below this, a card or line is close enough to maxed out to flag. */
export const LOW_AVAILABLE_CREDIT_THRESHOLD = 500;

/** Cards and lines of credit sitting under the low-headroom threshold. */
export function getLowAvailableCreditRows(
  credit: AvailableCredit,
  threshold: number = LOW_AVAILABLE_CREDIT_THRESHOLD,
): CreditLineRow[] {
  return credit.rows.filter((r) => REVOLVING.has(r.type) && r.available < threshold);
}

const EMPTY: AvailableCredit = {
  rows: [],
  cards: [],
  lines: [],
  other: [],
  noLimit: [],
  noLimitBalance: 0,
  totalAvailable: 0,
  totalLimit: 0,
  totalUsed: 0,
  cardsAvailable: 0,
  cardsLimit: 0,
  linesAvailable: 0,
  linesLimit: 0,
  otherAvailable: 0,
  utilizationPct: 0,
  reportSourced: 0,
  reportAsOf: null,
};

function summarize(rows: CreditLineRow[], noLimit: NoLimitRow[] = []): AvailableCredit {
  const sorted = [...rows].sort((a, b) => b.available - a.available);
  const cards = sorted.filter((r) => r.type === "credit_card");
  const lines = sorted.filter((r) => r.type === "line_of_credit");
  const other = sorted.filter(
    (r) => r.type !== "credit_card" && r.type !== "line_of_credit",
  );
  const sum = (xs: CreditLineRow[], k: "available" | "limit" | "balance") =>
    xs.reduce((s, r) => s + r[k], 0);

  const totalLimit = sum(sorted, "limit");
  const totalUsed = sum(sorted, "balance");
  const fromReport = sorted.filter((r) => r.source === "report");
  const noLimitSorted = [...noLimit].sort((a, b) => b.balance - a.balance);
  return {
    rows: sorted,
    cards,
    lines,
    other,
    noLimit: noLimitSorted,
    noLimitBalance: noLimitSorted.reduce((s, r) => s + r.balance, 0),
    totalAvailable: sum(sorted, "available"),
    totalLimit,
    totalUsed,
    cardsAvailable: sum(cards, "available"),
    cardsLimit: sum(cards, "limit"),
    linesAvailable: sum(lines, "available"),
    linesLimit: sum(lines, "limit"),
    otherAvailable: sum(other, "available"),
    utilizationPct: totalLimit > 0 ? (totalUsed / totalLimit) * 100 : 0,
    reportSourced: fromReport.length,
    reportAsOf: fromReport.reduce<string | null>(
      (newest, r) => (r.asOf && (!newest || r.asOf > newest) ? r.asOf : newest),
      null,
    ),
  };
}

/** Turn debt rows + their Plaid balances into the headroom summary. */
async function build(
  supabase: SupabaseClient,
  userId: string,
  debts: DebtRow[],
): Promise<AvailableCredit> {
  // 'manual:'-prefixed ids are placeholders for hand-entered accounts — they
  // have no Plaid row, so asking for them just widens the IN() for nothing.
  const linkIds = debts
    .map((d) => d.plaid_account_id)
    .filter((id): id is string => !!id && !id.startsWith("manual:"));

  const { data } = linkIds.length
    ? await supabase
        .from("plaid_accounts")
        .select("plaid_account_id, available_balance, credit_limit")
        .eq("user_id", userId)
        .in("plaid_account_id", linkIds)
    : { data: [] as Array<Record<string, unknown>> };

  const byLink = new Map(
    (data ?? []).map((r) => [String(r.plaid_account_id), r]),
  );

  // Fallback ceilings for the accounts Plaid can't speak for — Jamie's cards
  // are all credit-report imports, so without this her whole tile reads $0.
  const reported = await getReportCreditLimits(supabase, userId, debts);

  const rows: CreditLineRow[] = [];
  const noLimit: NoLimitRow[] = [];
  for (const d of debts) {
    const type = d.type ?? "other";
    const linkId = d.plaid_account_id;
    const plaid = linkId ? byLink.get(String(linkId)) : undefined;
    const plaidLimit = plaid?.credit_limit == null ? null : Number(plaid.credit_limit);
    // The live feed wins; the bureau lags by weeks and only fills its holes.
    const fromReport = plaidLimit != null && plaidLimit > 0 ? undefined : reported.get(String(d.id));
    const limit = plaidLimit != null && plaidLimit > 0 ? plaidLimit : (fromReport?.limit ?? null);
    if (limit == null || !(limit > 0)) {
      // No ceiling anywhere. Surface it rather than dropping it — a card that
      // quietly omits half the accounts reads as "these don't exist".
      const owed = Math.max(0, Number(d.balance ?? 0));
      if (REVOLVING.has(type) && owed > 0) {
        noLimit.push({ id: String(d.id), name: d.name ?? "Account", type, balance: owed });
      }
      continue;
    }
    const balance = Math.max(0, Number(d.balance ?? 0));
    const available_balance = plaid?.available_balance;
    const derived = available_balance == null;
    const available = derived
      ? Math.max(0, limit - balance)
      : Math.max(0, Number(available_balance));
    rows.push({
      id: String(d.id),
      name: d.name ?? "Account",
      type,
      limit,
      balance,
      available,
      derived,
      source: fromReport ? "report" : "plaid",
      asOf: fromReport?.asOf ?? null,
    });
  }
  return summarize(rows, noLimit);
}

/**
 * Personal side. `scopes` comes from `scopesForPerson(person)`; Lennon Court
 * rows are encoded as `section='Lennon Court'` rather than `scope='lennon'`,
 * so the LC-inclusive tabs have to OR that in — same shape as the debt page.
 */
export async function getPersonalAvailableCredit(
  supabase: SupabaseClient,
  userId: string,
  scopes: string[],
  includeLennonSection: boolean,
): Promise<AvailableCredit> {
  const base = supabase
    .from("debt_accounts")
    .select("id, name, type, balance, plaid_account_id, scope, section")
    .eq("user_id", userId)
    .is("closed_at", null);

  const { data, error } = includeLennonSection
    ? await base.or(`scope.in.(${scopes.join(",")}),section.eq.Lennon Court`)
    : await base.in("scope", scopes);
  if (error || !data) return EMPTY;
  return build(supabase, userId, data as DebtRow[]);
}

/** Business side — everything under `scope='business'`. */
export async function getBusinessAvailableCredit(
  supabase: SupabaseClient,
  userId: string,
): Promise<AvailableCredit> {
  const { data, error } = await supabase
    .from("debt_accounts")
    .select("id, name, type, balance, plaid_account_id, scope")
    .eq("user_id", userId)
    .eq("scope", "business")
    .is("closed_at", null);
  if (error || !data) return EMPTY;
  return build(supabase, userId, data as DebtRow[]);
}

/**
 * Global — personal + business together. `scopes` still narrows it, because the
 * Chris Only / Jamie Only sub-tabs must not show each other's cards.
 */
export async function getAllAvailableCredit(
  supabase: SupabaseClient,
  userId: string,
  scopes: readonly string[],
  includeLennonSection: boolean,
): Promise<AvailableCredit> {
  const base = supabase
    .from("debt_accounts")
    .select("id, name, type, balance, plaid_account_id, scope, section")
    .eq("user_id", userId)
    .is("closed_at", null);

  const { data, error } = includeLennonSection
    ? await base.or(`scope.in.(${scopes.join(",")}),section.eq.Lennon Court`)
    : await base.in("scope", [...scopes]);
  if (error || !data) return EMPTY;
  return build(supabase, userId, data as DebtRow[]);
}
