import type { SupabaseClient } from "@supabase/supabase-js";
import { AUTO_BALANCE_NOTE } from "@/lib/debt-balance-snapshots";

// When a bank reissues a card (lost card, fraud, upgrade) the balance moves to
// a NEW account number. Plaid serves it as a brand-new account on the same
// Item, and the old account keeps answering with a $0 balance. Citi did exactly
// this in Oct 2026 (Double Cash ••4861 → ••5426): the Debt page showed $0 for a
// card carrying $11k because its debt row stayed linked to the dead ••4861.
//
// For each newly linked credit account, find the card it replaced — same Item,
// same name, a different mask, now owing $0, and with a debt row — and move
// that debt row onto the new account, so its history, APR tiers, notes and
// payoff links carry on unbroken. Ambiguous matches (two candidates) are left
// alone: a wrong guess would merge two real cards.
//
// The old account is then marked hidden. Both debt auto-create paths (the Debt
// page and syncLiabilities) skip hidden accounts, so no $0 duplicate row comes
// back for it. Hidden — not excluded — because excluding an account also hides
// its transactions, which would take years of the card's history off the
// transactions page.
export async function carryDebtToReissuedCards(
  supabase: SupabaseClient,
  userId: string,
  itemId: string,
  newCreditIds: string[],
): Promise<void> {
  const { data: cards } = await supabase
    .from("plaid_accounts")
    .select("plaid_account_id, name, mask, current_balance, owner, custom_name")
    .eq("item_id", itemId)
    .eq("type", "credit");
  if (!cards || cards.length < 2) return;

  const newIds = new Set(newCreditIds);
  const oldCards = cards.filter((c) => !newIds.has(c.plaid_account_id as string));
  if (oldCards.length === 0) return;

  const { data: debts } = await supabase
    .from("debt_accounts")
    .select("id, plaid_account_id")
    .eq("user_id", userId)
    .in("plaid_account_id", cards.map((c) => c.plaid_account_id as string));
  const debtByAcct = new Map((debts ?? []).map((d) => [d.plaid_account_id as string, d.id as string]));

  for (const card of cards) {
    const newId = card.plaid_account_id as string;
    if (!newIds.has(newId) || debtByAcct.has(newId)) continue;
    const replaced = oldCards.filter(
      (o) =>
        o.name === card.name &&
        o.mask !== card.mask &&
        Number(o.current_balance ?? 0) === 0 &&
        debtByAcct.has(o.plaid_account_id as string),
    );
    if (replaced.length !== 1) continue;
    const old = replaced[0];
    const oldId = old.plaid_account_id as string;

    const { error } = await supabase
      .from("debt_accounts")
      .update({ plaid_account_id: newId, balance: Math.abs(Number(card.current_balance ?? 0)) })
      .eq("id", debtByAcct.get(oldId)!)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    const debtId = debtByAcct.get(oldId)!;
    debtByAcct.set(newId, debtId);
    debtByAcct.delete(oldId);

    // Between the reissue and this relink, the monthly snapshot job read the
    // dead card's $0 and wrote it into the history — Citi's Oct 2026 row
    // dropped an $11k balance to $0 on the chart and in Payment history. Those
    // readings came from the wrong account, so drop them. Only our own
    // auto-snapshots: a $0 the user entered or a statement applied stays.
    await supabase
      .from("debt_history")
      .delete()
      .eq("account_id", debtId)
      .eq("user_id", userId)
      .eq("note", AUTO_BALANCE_NOTE)
      .eq("balance", 0);

    // The new card belongs to the same person and keeps the same nickname.
    await supabase
      .from("plaid_accounts")
      .update({ owner: old.owner ?? null, custom_name: old.custom_name ?? null })
      .eq("plaid_account_id", newId);
    await supabase.from("plaid_accounts").update({ is_hidden: true }).eq("plaid_account_id", oldId);
  }
}
