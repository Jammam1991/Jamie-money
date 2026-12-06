// Server-side backstop for isTransferToOwnAccount: the pickers hide a row's own
// account, but a stale page, the bulk bar (rows from several accounts at once)
// or a typed category can still send one. Every personal category save runs
// through this before writing.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAccountLabel, isTransferToOwnAccount, normalizeAccountRow, splitTransferCategory } from "./account-classify";
import { CATEGORY_CATALOG } from "./plaid-category";

const CATALOG = new Set(CATEGORY_CATALOG);

// The rows among `ids` that `category` would file as a transfer to their own
// account, with that account's label. Empty for any ordinary category.
export async function findSelfTransferRows(
  supabase: SupabaseClient,
  userId: string,
  ids: string[],
  category: string | null | undefined,
): Promise<{ id: string; account: string }[]> {
  if (!category || !ids.length) return [];
  // A real category that happens to share an account's name ("Cash") is a
  // category, unless it carries the transfer prefix.
  if (CATALOG.has(category) && !splitTransferCategory(category).isTransfer) return [];

  // 200 ids at a time: a long id list makes the request address too long.
  const rows: { id: string; account: string | null; plaid_account_id: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase
      .from("transactions")
      .select("id, account, plaid_account_id")
      .eq("user_id", userId)
      .in("id", ids.slice(i, i + 200));
    rows.push(...((data ?? []) as typeof rows));
  }
  if (!rows.length) return [];

  const acctIds = [...new Set(rows.map((r) => r.plaid_account_id as string | null).filter((x): x is string => !!x))];
  const labelById = new Map<string, string>();
  if (acctIds.length) {
    const { data: accts } = await supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, plaid_items(institution_name)")
      .eq("user_id", userId)
      .in("id", acctIds);
    for (const a of accts ?? []) {
      labelById.set(a.id as string, buildAccountLabel(normalizeAccountRow(a)));
    }
  }

  const hits: { id: string; account: string }[] = [];
  for (const r of rows) {
    const label = r.plaid_account_id ? labelById.get(r.plaid_account_id as string) : undefined;
    if (isTransferToOwnAccount(category, [label, r.account as string | null])) {
      hits.push({ id: r.id as string, account: label || (r.account as string) });
    }
  }
  return hits;
}

export function selfTransferMessage(hits: { account: string }[], total: number): string {
  const account = hits[0]?.account ?? "this account";
  if (total <= 1) {
    return `That's this transaction's own account (${account}). A transfer names the OTHER account, the one the money went to or came from.`;
  }
  return `${hits.length} of the selected transactions are on ${account} itself, and money can't transfer to its own account. Unselect them and try again.`;
}

// Same check for a row that is MOVING to another account in the same save:
// test the category against the account it will be on, not the one it is on.
export async function isSelfTransferOnAccount(
  supabase: SupabaseClient,
  userId: string,
  category: string | null | undefined,
  target: { plaidAccountId: string | null; accountName: string | null },
): Promise<string | null> {
  if (!category) return null;
  if (CATALOG.has(category) && !splitTransferCategory(category).isTransfer) return null;
  let label: string | undefined;
  if (target.plaidAccountId) {
    const { data: a } = await supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, plaid_items(institution_name)")
      .eq("user_id", userId)
      .eq("id", target.plaidAccountId)
      .maybeSingle();
    if (a) label = buildAccountLabel(normalizeAccountRow(a));
  }
  return isTransferToOwnAccount(category, [label, target.accountName])
    ? label || target.accountName || "this account"
    : null;
}
