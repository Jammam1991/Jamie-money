// After inserting new personal transactions, find any still categorized as
// generic "Transfer" and try to pair them with a counterpart on a different
// account (same absolute amount, opposite sign, within ±5 days). When exactly
// one unambiguous match exists, cross-categorize both legs so the UI renders
// the "Transfer ⇄ <Account>" badge automatically.
//
// This handles the case where Plaid's payee string doesn't name the source
// institution — e.g. "ONLINE PYMT FROM NON-WFB ACCOUNT" on a WF credit card
// can't self-identify, but the matching BOA debit ("WELLS FARGO CARD CCPYMT")
// already landed with the WF card as its category, so the pairing resolves it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAccountLabel } from "./account-classify";

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

type PlaidAccount = {
  id: string;
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  scope?: string | null;
  plaid_items?: { institution_name?: string | null; scope?: string | null } | null;
};

// Plaid calls credit cards type="credit"; subtype="credit card" is the more
// specific marker. Either is enough. Lines of credit (type="loan", subtype
// "line of credit") settle the same way a card does — only a depository account
// can pay them, and they can only advance funds into one — so they count here
// too. Leaving LOCs out let a "Funds Advanced" draw pair against a card payment
// of the same amount and assert the LOC paid the card directly.
function isBorrowingAcct(a: PlaidAccount | undefined): boolean {
  return !!a && (a.type === "credit" || a.subtype === "credit card" || a.type === "loan");
}

// Effective business-vs-personal book for an account (account scope, then item
// scope, then personal). Transfer pairing must stay within one book — a
// personal↔business pair is a Distribution/Contribution or a
// `Private Loans:Boxing RX` clearing entry, never a mutual `Transfer:<account>`.
function acctScope(a: PlaidAccount | undefined): "business" | "personal" {
  const s = a?.scope ?? a?.plaid_items?.scope ?? "personal";
  return s === "business" ? "business" : "personal";
}

export async function resolveTransferPairs(
  supabase: SupabaseClient,
  userId: string,
  newSourceHashes: string[],
): Promise<void> {
  if (!newSourceHashes.length) return;

  // Find newly inserted rows still sitting at the generic "Transfer" category.
  const { data: newTransfers } = await supabase
    .from("transactions")
    .select("id, date, amount, plaid_account_id, category, account")
    .eq("user_id", userId)
    .eq("category", "Transfer")
    .in("source_hash", newSourceHashes);

  if (!newTransfers?.length) return;

  // Pre-fetch account labels for each account referenced by the new rows.
  const newAcctIds = [
    ...new Set(newTransfers.map((t) => t.plaid_account_id as string).filter(Boolean)),
  ];
  const { data: newAccts } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, type, subtype, scope, plaid_items(institution_name, scope)")
    .in("id", newAcctIds);
  const acctById = new Map<string, PlaidAccount>(
    (newAccts ?? []).map((a) => [a.id as string, a as PlaidAccount]),
  );

  // Each counterpart may be claimed by exactly ONE leg per run — without this,
  // two same-amount outflows in the window would both pair against a single
  // real inflow, and the second (a genuine expense) would be excluded from
  // P&L and balances.
  const claimedIds = new Set<string>();

  for (const tx of newTransfers) {
    const myAcct = acctById.get(tx.plaid_account_id as string);
    const myLabel = myAcct
      ? buildAccountLabel(myAcct)
      : (tx.account as string);

    const dateFrom = addDays(tx.date as string, -5);
    const dateTo = addDays(tx.date as string, 5);

    // Match counterpart transfers within ±$1.00 (to account for small fees)
    const targetAmount = -(tx.amount as number);
    const tolerance = 1.0;

    const { data: candidates } = await supabase
      .from("transactions")
      .select("id, date, amount, plaid_account_id, category, account, exclusion")
      .eq("user_id", userId)
      .gte("amount", targetAmount - tolerance)
      .lte("amount", targetAmount + tolerance)
      .gte("date", dateFrom)
      .lte("date", dateTo)
      .neq("id", tx.id as string);

    if (!candidates?.length) continue;

    // Fetch account type/subtype for any candidate account we haven't loaded
    // yet, so the filter below can enforce the credit-card payment rule.
    const missingAcctIds = [
      ...new Set(
        candidates
          .map((c) => c.plaid_account_id as string | null)
          .filter((id): id is string => !!id && !acctById.has(id)),
      ),
    ];
    if (missingAcctIds.length) {
      const { data: fetchedAccts } = await supabase
        .from("plaid_accounts")
        .select("id, name, custom_name, type, subtype, scope, plaid_items(institution_name, scope)")
        .in("id", missingAcctIds);
      for (const a of fetchedAccts ?? []) acctById.set(a.id as string, a as PlaidAccount);
    }

    const myIsBorrowing = isBorrowingAcct(myAcct);

    // Only accept candidates on a different physical account that look like a
    // transfer leg: still generic, or already pointing at this account by label.
    const myScope = acctScope(myAcct);
    const valid = candidates.filter((c) => {
      if (c.plaid_account_id === tx.plaid_account_id) return false;
      if (claimedIds.has(c.id as string)) return false;
      // RULE: never pair across books. A personal↔business movement (e.g.
      // personal checking ↔ Montier ••••4192 business checking) is a
      // Distribution/Contribution or a `Private Loans:Boxing RX` clearing
      // entry — it must never become a mutual `Transfer:<account>` pair that
      // gets excluded from both books' totals.
      if (acctScope(acctById.get(c.plaid_account_id as string)) !== myScope) return false;
      // RULE: a card or line of credit can only be settled BY a bank
      // (checking/savings), never by another borrowing account. Refuse to pair
      // two such legs even when the amounts line up — that would invent a
      // card-to-card or LOC-to-card transfer.
      const candIsBorrowing = isBorrowingAcct(acctById.get(c.plaid_account_id as string));
      if (myIsBorrowing && candIsBorrowing) return false;
      // A row already carrying this account's label AND the exclusion flag was
      // resolved by an earlier run — it's spoken for, don't let another leg
      // pair against it.
      if (c.category === myLabel && c.exclusion === true) return false;
      return (
        c.category === "Transfer" ||
        c.category === "Credit Card Payment" ||
        c.category === myLabel
      );
    });

    if (valid.length !== 1) continue; // ambiguous or none — skip

    const partner = valid[0];
    claimedIds.add(partner.id as string);
    claimedIds.add(tx.id as string);

    // Resolve partner's account display label, fetching from DB if needed.
    let partnerLabel: string = partner.account as string;
    if (partner.plaid_account_id) {
      let partnerAcct = acctById.get(partner.plaid_account_id as string);
      if (!partnerAcct) {
        const { data: fetched } = await supabase
          .from("plaid_accounts")
          .select("id, name, custom_name, type, subtype, scope, plaid_items(institution_name, scope)")
          .eq("id", partner.plaid_account_id as string)
          .single();
        if (fetched) {
          acctById.set(fetched.id as string, fetched as PlaidAccount);
          partnerAcct = fetched as PlaidAccount;
        }
      }
      if (partnerAcct) partnerLabel = buildAccountLabel(partnerAcct);
    }

    // Update the new unresolved row to point at its partner's account and mark it as excluded.
    await supabase
      .from("transactions")
      .update({ category: partnerLabel, category_source: "plaid", exclusion: true })
      .eq("id", tx.id as string)
      .eq("user_id", userId);

    // If the partner is also still generic, resolve it back to this account and mark it as excluded.
    if (
      partner.category === "Transfer" ||
      partner.category === "Credit Card Payment"
    ) {
      await supabase
        .from("transactions")
        .update({ category: myLabel, category_source: "plaid", exclusion: true })
        .eq("id", partner.id as string)
        .eq("user_id", userId);
    }
  }
}
