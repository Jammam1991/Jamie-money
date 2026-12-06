// ── Credit-report / hand-entered debts as first-class accounts ─────────────
//
// Most liabilities reach the app twice: once as a `plaid_accounts` row (the
// live feed) and once as a `debt_accounts` row (the Debt page), joined by
// `debt_accounts.plaid_account_id`. Accounts that arrive from a credit report
// have no feed at all, so they only ever existed on the Debt page — Jamie's
// nine cards and loans were invisible on her Accounts page, and their names
// never reached the Bill Pay "paid from" picker or the Recurring account
// dropdown, so there was no way to bill-pay her minimum payments.
//
// These helpers surface those unlinked debts on the surfaces that read
// `plaid_accounts`. They are DISPLAY-ONLY: `debt_accounts` stays the single
// source of truth for the balance, so nothing can drift the way a mirrored
// `plaid_accounts` row would (see the debt-balance sync gaps — every one of
// them was a second copy of a number going stale).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtType } from "@/lib/debt";
import { netWorthOwnersForPerson } from "@/lib/net-worth";

export type UnlinkedDebt = {
  id: string;
  name: string;
  type: DebtType;
  balance: number; // positive = amount owed
  minPayment: number;
  /** Account-owner equivalent: chris | jamie | joint | lennon */
  owner: string;
};

export type DebtRow = {
  id: string;
  scope: string | null;
  section: string | null;
  name: string | null;
  type: string | null;
  balance: number | string | null;
  min_monthly_payment: number | string | null;
  plaid_account_id: string | null;
  closed_at: string | null;
};

/**
 * Which debt scopes belong on a personal profile tab: the same owner rule the
 * Accounts page applies to `plaid_accounts` and the Overview applies to net
 * worth, so a debt, a linked bank account and the net worth figure never
 * disagree about which tab they show on. `null` means "every scope" (Total).
 */
export function debtOwnersForPerson(person: string): Set<string> | null {
  return netWorthOwnersForPerson(person);
}

// Lennon Court debts are tagged either by scope or by the legacy
// section='Lennon Court' label — same dual signal the Debt page routes on.
function ownerOf(r: DebtRow): string {
  if (r.section === "Lennon Court") return "lennon";
  return r.scope ?? "chris";
}

/** One debt_accounts row in the shape the account lists draw. */
export function asUnlinkedDebt(r: DebtRow): UnlinkedDebt {
  return {
    id: r.id,
    name: (r.name ?? "").trim(),
    type: (r.type ?? "other") as DebtType,
    balance: Math.abs(Number(r.balance ?? 0)),
    minPayment: Math.abs(Number(r.min_monthly_payment ?? 0)),
    owner: ownerOf(r),
  };
}

/**
 * Every open personal debt with no Plaid account behind it, filtered to the
 * profile tab. Business-scoped debts are excluded — they belong to the
 * business chart of accounts, not the personal Accounts page.
 *
 * Pass `person = "all"` to get the full cross-profile list (Bill Pay's picker
 * offers every account regardless of the active tab).
 */
export async function fetchUnlinkedDebts(
  supabase: SupabaseClient,
  userId: string,
  person: string,
): Promise<UnlinkedDebt[]> {
  const { data } = (await supabase
    .from("debt_accounts")
    .select("id, scope, section, name, type, balance, min_monthly_payment, plaid_account_id, closed_at")
    .eq("user_id", userId)
    .is("plaid_account_id", null)
    .is("closed_at", null)) as { data: DebtRow[] | null };

  const allowed = debtOwnersForPerson(person);

  return (data ?? [])
    .filter((r) => r.scope !== "business")
    .map(asUnlinkedDebt)
    .filter((d) => d.name !== "" && (allowed === null || allowed.has(d.owner)))
    .sort((a, b) => a.name.localeCompare(b.name));
}
