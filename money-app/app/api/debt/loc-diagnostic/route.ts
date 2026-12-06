import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { derivedLocOwed, effectiveOwedBalance, isLineOfCredit, zeroIsPayoff } from "@/lib/account-balance";
import { loadLocPaidSinceLastDraw } from "@/lib/loc-payoff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/debt/loc-diagnostic
//
// Read-only. Answers one question the UI can't: for a Plaid-linked debt, is the
// balance on screen the number the bank reported, or a number we derived?
//
// lib/account-balance.ts refuses to believe `current_balance = 0` on a line of
// credit and substitutes (limit - available) instead. That override exists for
// PenFed, which really does report a zero while a draw is outstanding. A line
// of credit you actually paid off reports that same zero; the override now
// believes it when the line's own payments since its last draw cover
// (limit - available) — see lib/account-balance.ts. `paid_since_last_draw`
// below shows the figure that decision was made on.
//
// Neither the debt pages nor Settings -> Accounts show the raw Plaid figures
// (Settings renders the DERIVED number for LOCs), so there is no way in-app to
// see which case you are in. This route prints both, side by side.
//
// Deliberately does NOT call Plaid: /accounts/balance/get bills $0.10 per bank
// per call (see lib/plaid-balances.ts). This reads only what the last sync
// already stored — which is exactly the data the balance on screen was built
// from, so it answers the question without adding a cent to the bill.

type DiagnosticRow = {
  debt: string;
  scope: string | null;
  institution: string | null;
  /** What the Debt / Refinance screens print. */
  stored_balance: number;
  /** What the bank actually reported, untouched. */
  plaid_current_balance: number | null;
  plaid_available_balance: number | null;
  plaid_credit_limit: number | null;
  /** What lib/account-balance.ts turns that into. */
  derived_owed: number | null;
  /** Paid into the line since its last draw (only read when the bank said zero). */
  paid_since_last_draw: number | null;
  balance_source: string;
  /** The tell: bank says zero, we print a balance anyway. */
  suspect_phantom: boolean;
  is_line_of_credit: boolean;
  subtype: string | null;
  stored_matches_derived: boolean | null;
  balance_last_updated: string | null;
  item_status: string | null;
  item_last_synced_at: string | null;
  liabilities_synced_at: string | null;
  is_excluded: boolean;
  closed_at: string | null;
};

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const [{ data: debts }, { data: accounts }, { data: items }] = await Promise.all([
    supabase
      .from("debt_accounts")
      .select("id, name, scope, type, balance, plaid_account_id, closed_at")
      .eq("user_id", user.id)
      .not("plaid_account_id", "is", null),
    supabase
      .from("plaid_accounts")
      .select(
        "id, item_id, plaid_account_id, name, type, subtype, current_balance, available_balance, credit_limit, last_updated, is_excluded",
      )
      .eq("user_id", user.id),
    supabase
      .from("plaid_items")
      .select("id, institution_name, status, is_manual, last_synced_at, liabilities_synced_at")
      .eq("user_id", user.id),
  ]);

  const acctMap = new Map((accounts ?? []).map((a) => [a.plaid_account_id as string, a]));
  const itemMap = new Map((items ?? []).map((i) => [i.id as string, i]));
  const paidSinceDraw = await loadLocPaidSinceLastDraw(supabase, user.id, accounts ?? []);

  const rows: DiagnosticRow[] = (debts ?? []).map((d): DiagnosticRow => {
    const linkId = String(d.plaid_account_id);
    const acct = acctMap.get(linkId);
    const stored = Number(d.balance ?? 0);

    const base = {
      debt: String(d.name ?? ""),
      scope: (d.scope as string | null) ?? null,
      stored_balance: stored,
      closed_at: (d.closed_at as string | null) ?? null,
    };

    // A "manual:<uuid>" link has no plaid_accounts row — its balance comes from
    // the transaction ledger instead (app/personal/transactions/actions.ts).
    if (!acct) {
      return {
        ...base,
        institution: null,
        plaid_current_balance: null,
        plaid_available_balance: null,
        plaid_credit_limit: null,
        derived_owed: null,
        paid_since_last_draw: null,
        balance_source: linkId.startsWith("manual:")
          ? "manual ledger — no Plaid account row"
          : "ORPHAN — plaid_account_id matches no plaid_accounts row",
        suspect_phantom: false,
        is_line_of_credit: false,
        subtype: null,
        stored_matches_derived: null,
        balance_last_updated: null,
        item_status: null,
        item_last_synced_at: null,
        liabilities_synced_at: null,
        is_excluded: false,
      };
    }

    const item = itemMap.get(acct.item_id as string);
    const current = acct.current_balance == null ? null : Number(acct.current_balance);
    const available = acct.available_balance == null ? null : Number(acct.available_balance);
    const limit = acct.credit_limit == null ? null : Number(acct.credit_limit);
    const paid = paidSinceDraw.get(String(acct.id)) ?? null;
    const derived = effectiveOwedBalance(acct, { paidSinceLastDraw: paid });

    // The override fires only on an LOC whose current_balance is 0 (or null)
    // and which has both a limit and an available figure to subtract — unless
    // the payments since the last draw cover it, which makes the zero a payoff.
    const isLoc = isLineOfCredit(acct);
    const gap = derivedLocOwed(acct);
    const payoffConfirmed = gap != null && zeroIsPayoff(gap, paid);
    const overrideFired = gap != null && !payoffConfirmed;

    return {
      ...base,
      institution: (item?.institution_name as string | null) ?? null,
      plaid_current_balance: current,
      plaid_available_balance: available,
      plaid_credit_limit: limit,
      derived_owed: derived,
      paid_since_last_draw: paid,
      balance_source: overrideFired
        ? `DERIVED (limit - available) — bank reported current_balance ${current}, we overrode it`
        : payoffConfirmed
          ? `bank's current_balance — ${paid} paid since the last draw covers limit - available (${gap}), so the zero is a payoff`
          : "bank's current_balance",
      suspect_phantom: overrideFired && derived > 0,
      is_line_of_credit: isLoc,
      subtype: (acct.subtype as string | null) ?? null,
      // Is the stored balance even keeping up with what we'd derive today?
      stored_matches_derived: Math.abs(stored - derived) < 1,
      balance_last_updated: (acct.last_updated as string | null) ?? null,
      item_status: (item?.status as string | null) ?? null,
      item_last_synced_at: (item?.last_synced_at as string | null) ?? null,
      liabilities_synced_at: (item?.liabilities_synced_at as string | null) ?? null,
      is_excluded: acct.is_excluded === true,
    };
  });

  // Phantom-balance suspects first — that is what this route is for.
  rows.sort((a, b) => Number(b.suspect_phantom) - Number(a.suspect_phantom));

  return NextResponse.json({
    checked_at: new Date().toISOString(),
    note: "Read-only. No Plaid API calls were made — these are the values the last sync stored.",
    suspects: rows.filter((r) => r.suspect_phantom).map((r) => r.debt),
    rows,
  });
}
