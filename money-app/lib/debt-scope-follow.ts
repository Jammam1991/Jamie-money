import type { SupabaseClient } from "@supabase/supabase-js";

// Which tab (debt_accounts.scope) a bank-linked debt belongs on, as decided by
// the tags on its bank account.
//
// Priority: the account's business/personal switch ("business" wins), then the
// per-person owner tag, then the bank link's own scope. Only a value
// debt_accounts.scope accepts may come out — the bank link's scope is
// "personal" | "business", and "personal" is not one of them — so null means
// "nothing here names a real owner": leave the debt's scope as it is.

export type DebtScope = "chris" | "jamie" | "joint" | "business" | "lennon";
const DEBT_SCOPES = new Set<DebtScope>(["chris", "jamie", "joint", "business", "lennon"]);

export function debtScopeForAccount(
  accountScope: string | null | undefined,
  owner: string | null | undefined,
  itemScope: string | null | undefined,
): DebtScope | null {
  const acctScope = (accountScope ?? "").toLowerCase();
  const wanted = (acctScope === "business" ? "business" : owner || itemScope || "").toLowerCase();
  return DEBT_SCOPES.has(wanted as DebtScope) ? (wanted as DebtScope) : null;
}

/**
 * Re-tagging an account on the Accounts page (owner, or business/personal)
 * moves its debt to the matching tab right away.
 *
 * This used to happen on the next bank sync, which rewrote the debt's scope
 * from the account tags on every pass — and so also undid any owner change
 * made on the debt page itself within the hour. The sync no longer touches the
 * scope of an existing debt; each page writes its own change, once.
 *
 * Returns an error message, or null. Archived debts are left alone, as the sync
 * leaves them.
 */
export async function followAccountTagsOnDebt(
  supabase: SupabaseClient,
  userId: string,
  accountId: string,
  // Set by the business/personal switch: the account was just put on the
  // personal side, so a debt still on the Business tab must leave it.
  opts: { sideSwitched?: boolean } = {},
): Promise<string | null> {
  const { data: acct, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("plaid_account_id, scope, owner, item_id")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (acctErr) return acctErr.message;
  if (!acct?.plaid_account_id) return null;

  let itemScope: string | null = null;
  if (acct.item_id) {
    const { data: item, error: itemErr } = await supabase
      .from("plaid_items")
      .select("scope")
      .eq("id", acct.item_id)
      .maybeSingle();
    if (itemErr) return itemErr.message;
    itemScope = (item?.scope as string | null) ?? null;
  }

  const scope = debtScopeForAccount(
    acct.scope as string | null,
    acct.owner as string | null,
    itemScope,
  );
  if (!scope) {
    // Switched off Business with no owner tag: nothing names a person, so the
    // debt leaves the Business tab for Chris's — the same default a new debt
    // row gets. Any other debt keeps the owner it has.
    if (!opts.sideSwitched || String(acct.scope ?? "").toLowerCase() === "business") return null;
    const { error } = await supabase
      .from("debt_accounts")
      .update({ scope: "chris" })
      .eq("user_id", userId)
      .eq("plaid_account_id", acct.plaid_account_id)
      .eq("scope", "business")
      .is("closed_at", null);
    return error ? error.message : null;
  }

  const { error } = await supabase
    .from("debt_accounts")
    .update({ scope })
    .eq("user_id", userId)
    .eq("plaid_account_id", acct.plaid_account_id)
    .is("closed_at", null);
  return error ? error.message : null;
}
