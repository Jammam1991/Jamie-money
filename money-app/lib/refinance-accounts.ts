import type { createClient } from "@/lib/supabase/server";
import {
  isDebtScope,
  isDebtSecuredBy,
  isDebtType,
  type DebtAccount,
  type DebtScope,
  type DebtSecuredBy,
} from "@/lib/debt";

const ALL_SCOPES: DebtScope[] = ["chris", "jamie", "joint", "business", "lennon"];

const COLUMNS =
  "id, scope, name, type, balance, interest_rate, rate_type, intro_rate, intro_rate_expires, min_monthly_payment, opened_date, notes, plaid_account_id, section, credit_report_day, term_months, closed_at";

/**
 * Every household debt account, the way the payoff planner reads them. Shared
 * by /global/refinance and /divorce/stabilize so the two pages can never be
 * working from different lists.
 *
 * `secured_by` arrives with add_secured_by_to_debt_accounts.sql. Until that
 * migration is applied the column doesn't exist and asking for it fails the
 * whole query, so fall back to the columns that have always been there rather
 * than rendering an empty page.
 */
export async function loadPlannerAccounts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<DebtAccount[]> {
  async function load() {
    const withGuarantor = await supabase
      .from("debt_accounts")
      .select(`${COLUMNS}, secured_by`)
      .in("scope", ALL_SCOPES)
      .eq("user_id", userId);
    if (!withGuarantor.error) return withGuarantor.data;

    const fallback = await supabase
      .from("debt_accounts")
      .select(COLUMNS)
      .in("scope", ALL_SCOPES)
      .eq("user_id", userId);
    return fallback.data;
  }

  const data = await load();

  return ((data ?? []) as Array<Record<string, unknown>>)
    .map((r): DebtAccount | null => {
      const scope = String(r.scope ?? "");
      const type = String(r.type ?? "");
      if (!isDebtScope(scope) || !isDebtType(type)) return null;
      return {
        id: String(r.id),
        scope,
        type,
        name: String(r.name ?? ""),
        balance: Number(r.balance ?? 0),
        interest_rate: Number(r.interest_rate ?? 0),
        rate_type: r.rate_type === "variable" ? "variable" : "fixed",
        intro_rate: r.intro_rate != null ? Number(r.intro_rate) : null,
        intro_rate_expires: (r.intro_rate_expires as string | null) ?? null,
        min_monthly_payment: Number(r.min_monthly_payment ?? 0),
        opened_date: (r.opened_date as string | null) ?? null,
        notes: (r.notes as string | null) ?? null,
        plaid_account_id: (r.plaid_account_id as string | null) ?? null,
        section: (r.section as string | null) ?? null,
        credit_report_day: r.credit_report_day != null ? Number(r.credit_report_day) : null,
        term_months: r.term_months != null ? Number(r.term_months) : null,
        closed_at: (r.closed_at as string | null) ?? null,
        secured_by: isDebtSecuredBy(String(r.secured_by ?? ""))
          ? (r.secured_by as DebtSecuredBy)
          : null,
      };
    })
    .filter((a): a is DebtAccount => a !== null);
}
