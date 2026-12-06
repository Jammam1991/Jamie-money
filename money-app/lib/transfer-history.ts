// Last-resort routing for transfers that sync couldn't place.
//
// A Plaid row tagged generic "Transfer" / "Credit Card Payment" gets its
// destination account from, in order: the payee naming a card or bank account
// (transfer-detect), the CC-side "payment thank you" pattern, pairing with the
// other leg (resolve-transfer-pairs) and the LOC/mortgage splits. When none of
// those fire — usually because the other leg lives on an account Plaid doesn't
// feed, or hasn't posted yet — the row used to stay plain "Transfer", even
// though the modal's "Suggested" chip already knew where it goes.
//
// This pass uses that same knowledge: if the SAME payee on the SAME account has
// consistently been filed as a transfer to one account, file the new row there
// too. It only moves money between accounts the user still has, in the same
// book, and never card-to-card — the same guards the other matchers use.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAccountLabel } from "./account-classify";
import { parseBankTransferHint } from "./transfer-detect";

type Acct = {
  id: string;
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  mask?: string | null;
  scope?: string | null;
  is_excluded?: boolean | null;
  plaid_items?: { institution_name?: string | null; scope?: string | null } | null;
};

// How far back to look, and how sure the history must be. A payee filed to one
// account 2 of the last 2 times, or 7 of the last 10, is a pattern; one past
// row, or a payee that's split between accounts or real spending, is not.
// The most recent filing must also point at the winner (see below).
const HISTORY_LIMIT = 10;
const MIN_MATCHES = 2;
const MIN_SHARE = 2 / 3;

function scopeOf(a: Acct): "business" | "personal" {
  const s = a.scope ?? a.plaid_items?.scope ?? "personal";
  return s === "business" ? "business" : "personal";
}

// Cards and lines of credit are only ever settled by a bank account.
function isBorrowing(a: Acct): boolean {
  return a.type === "credit" || a.subtype === "credit card" || a.type === "loan";
}

function isGeneric(c: string | null | undefined): boolean {
  return c === "Transfer" || c === "Credit Card Payment";
}

export async function resolveTransfersFromHistory(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes: string[],
): Promise<void> {
  if (!sourceHashes.length) return;

  const { data: pending } = await supabase
    .from("transactions")
    .select("id, payee, plaid_account_id, category")
    .eq("user_id", userId)
    .in("category", ["Transfer", "Credit Card Payment"])
    .in("source_hash", sourceHashes);
  const rows = (pending ?? []).filter((r) => r.payee && r.plaid_account_id);
  if (!rows.length) return;

  const { data: acctRows } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, type, subtype, mask, scope, is_excluded, plaid_items(institution_name, scope)")
    .eq("user_id", userId);
  const accts = (acctRows ?? []) as unknown as Acct[];
  const acctById = new Map(accts.map((a) => [a.id, a]));
  // Label → account, only for labels that name exactly one live account. A
  // stale label from before a rename ("Personal - 5788") won't resolve, so it
  // can't be copied forward.
  const byLabel = new Map<string, Acct | null>();
  for (const a of accts) {
    if (a.is_excluded) continue;
    const label = buildAccountLabel(a);
    byLabel.set(label, byLabel.has(label) ? null : a);
  }
  const accountFor = (category: string): Acct | null => {
    const label = category.startsWith("Transfer:") ? category.slice("Transfer:".length) : category;
    return byLabel.get(label) ?? null;
  };

  const pendingIds = rows.map((r) => r.id as string);
  // One history lookup per payee+account, however many new rows share it.
  const decided = new Map<string, string | null>();

  for (const row of rows) {
    const payee = row.payee as string;
    const acctId = row.plaid_account_id as string;
    const key = `${acctId}\u0000${payee}`;

    if (!decided.has(key)) {
      decided.set(key, null);
      const own = acctById.get(acctId);
      if (!own) continue;

      const { data: history } = await supabase
        .from("transactions")
        .select("category")
        .eq("user_id", userId)
        .eq("plaid_account_id", acctId)
        .eq("payee", payee)
        .not("id", "in", `(${pendingIds.join(",")})`)
        .not("category", "is", null)
        .neq("category", "NA")
        .order("date", { ascending: false })
        .limit(HISTORY_LIMIT);
      const past = (history ?? [])
        .map((h) => h.category as string)
        .filter((c) => !isGeneric(c));
      if (past.length < MIN_MATCHES) continue;

      // Tally by destination account, so "BOA Personal 5788" and
      // "Transfer:BOA Personal 5788" count as the same place. Anything that
      // isn't a transfer to a live account still counts against the share.
      const tally = new Map<string, { n: number; category: string; acct: Acct }>();
      for (const c of past) {
        const target = accountFor(c);
        if (!target) continue;
        const t = tally.get(target.id);
        // History is newest-first: keep the most recent spelling.
        if (t) t.n += 1;
        else tally.set(target.id, { n: 1, category: c, acct: target });
      }
      const best = [...tally.values()].sort((a, b) => b.n - a.n)[0];
      if (!best || best.n < MIN_MATCHES || best.n / past.length < MIN_SHARE) continue;
      // The newest filing must agree. A majority built from older rows can't
      // overrule the user's latest correction: Quicksilver's "CAPITAL ONE
      // MOBILE PYMT" was filed to BOA 5788 four times, then twice by hand to
      // the business loan (the business started paying it) — 4 of 6 still
      // cleared MIN_SHARE and the next payment was stamped "from 5788".
      if (accountFor(past[0])?.id !== best.acct.id) continue;

      const target = best.acct;
      if (target.id === own.id) continue;
      if (scopeOf(target) !== scopeOf(own)) continue;
      if (isBorrowing(target) && isBorrowing(own)) continue;
      // The payee names the other account outright ("Transfer From Chk 7459"):
      // history can't overrule it. Past rows filed by mistake to an account
      // with a different last-4 — or the other account isn't linked at all,
      // like a family member's checking — must not be copied forward.
      const hint = parseBankTransferHint(payee);
      if (hint && target.mask !== hint.last4) continue;

      decided.set(key, best.category);
    }

    const category = decided.get(key);
    if (!category) continue;
    await supabase
      .from("transactions")
      .update({ category, category_source: "plaid" })
      .eq("id", row.id as string)
      .eq("user_id", userId)
      // Only if nothing else claimed it since the select above.
      .in("category", ["Transfer", "Credit Card Payment"]);
  }
}
