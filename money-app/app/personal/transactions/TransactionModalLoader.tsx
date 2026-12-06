// Server-component wrapper that loads everything <TransactionDetailModal>
// needs for a given txId and renders the modal. Pages other than
// /personal/transactions (e.g. /personal/cash, future per-account drilldowns)
// can drop this in to get an in-place detail modal without duplicating
// the loader logic — close + back navigation still flows through the
// modal's existing close-href machinery.
//
// Returns null when the txId is absent, isn't owned by the user, or any
// supporting lookup fails — callers can render this unconditionally.

import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { buildAccountLabel, dedupeAccountNames, toTransferTarget } from "@/lib/account-classify";
import { loadAllPersonalCategories, isBoxingRxTagCategory } from "@/lib/categories";
import { normalizePayee } from "@/lib/cashflow";
import { payeeKey } from "@/lib/payee-key";
import { TransactionDetailModal, type ModalTx } from "./TransactionDetailModal";
import type { Tag } from "./actions";
import { SEND_TO_BUSINESS_CLASSES } from "./send-to-business-classes";

type PlaidAcctRow = {
  id: string;
  name: string;
  custom_name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  scope?: string | null;
  owner?: string | null;
  is_excluded?: boolean | null;
  plaid_items?: { institution_name?: string | null } | null;
};

export async function TransactionModalLoader({ txId }: { txId: string }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: found } = await supabase
    .from("transactions")
    .select(
      "id,date,account,payee,usage,category,exclusion,amount,status,reviewed,flagged,is_split,is_split_parent,notes,plaid_account_id,created_via,distribution_override,source_hash",
    )
    .eq("id", txId)
    .eq("user_id", user.id)
    .single();
  if (!found) return null;

  let selectedTx = { ...found, amount: Number(found.amount) } as ModalTx;

  const [
    { data: tagRows },
    { data: allTagsRaw },
    { data: acctList },
    { data: acctOwnerRows },
    { data: payeeHistory },
    acctLabelResult,
    { data: manualRows },
  ] = await Promise.all([
    supabase.from("transaction_tags").select("tag_id").eq("transaction_id", txId),
    supabase.from("tags").select("id,name,color").eq("user_id", user.id).eq("side", "personal").order("name"),
    fetchAllRows((from, to) =>
      supabase.from("transactions").select("account").eq("user_id", user.id).order("id", { ascending: true }).range(from, to),
    ),
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, mask, type, subtype, scope, plaid_items(institution_name)")
      .eq("user_id", user.id),
    selectedTx.payee
      ? (() => {
          const key = payeeKey(selectedTx.payee);
          const q = supabase
            .from("transactions")
            .select("category")
            .eq("user_id", user.id)
            .neq("id", selectedTx.id)
            .not("category", "is", null)
            .neq("category", "NA")
            .limit(30);
          // Zelle/Venmo-style payees carry a unique confirmation code, so an
          // exact match never repeats — match on the extracted recipient
          // name instead so past categorizations for the same person surface.
          return key ? q.ilike("payee", `%${key}%`) : q.eq("payee", selectedTx.payee);
        })()
      : Promise.resolve({ data: [] }),
    selectedTx.plaid_account_id
      ? supabase
          .from("plaid_accounts")
          .select("custom_name, name, scope, plaid_items(institution_name)")
          .eq("id", selectedTx.plaid_account_id)
          .single()
      : Promise.resolve({ data: null }),
    supabase.from("manual_recurring").select("payee_key").eq("user_id", user.id),
  ]);

  const allTags = (allTagsRaw ?? []) as Tag[];
  const byId = new Map(allTags.map((t) => [t.id, t]));
  const txTags = (tagRows ?? [])
    .map((r: { tag_id: string }) => byId.get(r.tag_id))
    .filter((t): t is Tag => !!t);

  const acctOwnerList = (acctOwnerRows ?? []) as PlaidAcctRow[];
  const accountNames = dedupeAccountNames([
    ...(acctList ?? []).map((r) => r.account as string),
    ...acctOwnerList.map(buildAccountLabel),
  ]);
  // Structured transfer targets (real Plaid type + last-4 mask) so the picker
  // can hide cards/loans and rank the "transfer to CHK 6138" account first.
  const transferTargets = acctOwnerList.map(toTransferTarget);

  const categories = await loadAllPersonalCategories(supabase, user.id);

  // Suggested category — most common past category for this payee.
  // Skip the suggestion if the transaction is already a Transfer.
  let suggestedCategory: string | undefined;
  const isCurrentlyTransfer = selectedTx.category && (
    selectedTx.category.startsWith("Transfer") ||
    selectedTx.category.startsWith("Transfer:") ||
    accountNames.includes(selectedTx.category)
  );
  if (!isCurrentlyTransfer && payeeHistory && Array.isArray(payeeHistory) && payeeHistory.length > 0) {
    const counts = new Map<string, number>();
    for (const r of payeeHistory as Array<{ category: string | null }>) {
      if (r.category) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) suggestedCategory = top[0];
  }

  // Friendly account label (e.g. "Chase Checking ••1234") and scope
  const acctRow = acctLabelResult.data as PlaidAcctRow | null;
  if (acctRow) {
    selectedTx = { ...selectedTx, account_label: buildAccountLabel(acctRow), account_scope: acctRow.scope ?? null };
  }

  // Recurring flag — manual_recurring keys are normalized payee strings.
  const pinnedKeys = new Set((manualRows ?? []).map((r) => r.payee_key as string));
  const key = normalizePayee(selectedTx.payee);
  if (key && pinnedKeys.has(key)) {
    selectedTx = { ...selectedTx, is_recurring: true, recurring_cadence: "monthly" };
  } else {
    selectedTx = { ...selectedTx, is_recurring: false, recurring_cadence: null };
  }

  // Refund tracker (cheap maybeSingle, so worth attaching when present).
  const { data: refundTrackerRow } = await supabase
    .from("refund_trackers")
    .select("*")
    .eq("transaction_id", txId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (refundTrackerRow) {
    selectedTx = { ...selectedTx, refund_tracker: refundTrackerRow };
  }

  // Fetch split portions so the modal can show the full breakdown.
  // Strategy: prefer source_hash prefix (precise, new splits) then fall back to
  // matching by payee/date/account (handles old splits and CSV-imported splits).
  let splitParts: { id: string; amount: number; category: string | null }[] = [];
  if (found.is_split || found.is_split_parent) {
    let fetched: typeof splitParts = [];

    // Path 1 — new in-app splits: source_hash encodes the parent id.
    const sourceHash = found.source_hash as string | null;
    if (found.is_split && sourceHash?.startsWith("split:")) {
      const parentId = sourceHash.split(":")[1];
      if (parentId) {
        const { data } = await supabase
          .from("transactions")
          .select("id,amount,category")
          .eq("user_id", user.id)
          .like("source_hash", `split:${parentId}:%`)
          .order("amount");
        fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
      }
    } else if (found.is_split_parent && txId) {
      const { data } = await supabase
        .from("transactions")
        .select("id,amount,category")
        .eq("user_id", user.id)
        .like("source_hash", `split:${txId}:%`)
        .order("amount");
      fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
    }

    // Path 2 — old/CSV splits: no source_hash prefix, find by payee+date+account.
    if (fetched.length === 0) {
      let q = supabase
        .from("transactions")
        .select("id,amount,category")
        .eq("user_id", user.id)
        .eq("is_split", true)
        .eq("date", found.date)
        .eq("account", found.account)
        .order("amount");
      if (found.payee) {
        q = q.eq("payee", found.payee);
      } else {
        q = q.is("payee", null);
      }
      const { data } = await q;
      fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
    }

    splitParts = fetched;
  }

  // "Send to Business" support: business expense categories for the picker, and
  // whether this personal row was already mirrored into the business books.
  const [{ data: bizCatRows }, { data: alreadySentRow }] = await Promise.all([
    supabase
      .from("business_accounts")
      .select("id, path, classification")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .in("classification", SEND_TO_BUSINESS_CLASSES as unknown as string[])
      .order("path"),
    supabase
      .from("business_transactions")
      .select("id")
      .eq("user_id", user.id)
      .eq("source_hash", `personal-to-biz:${txId}`)
      .maybeSingle(),
  ]);
  const businessCategories = (bizCatRows ?? []) as { id: string; path: string; classification: string }[];
  const alreadySentToBusiness = !!alreadySentRow;

  // Which business category it actually landed in — mirrors the "Moved from
  // Personal — <account>" banner on the business detail page, but in reverse.
  let sentToBusinessCategory: string | null = null;
  if (alreadySentRow) {
    const { data: bizLineRows } = await supabase
      .from("business_transaction_lines")
      .select("account_path, classification")
      .eq("transaction_id", alreadySentRow.id as string)
      .in("classification", ["income", "other_income", "cogs", "expense", "other_expense"]);
    sentToBusinessCategory = (bizLineRows?.[0]?.account_path as string | undefined) ?? null;
  }

  // Business chart-of-accounts paths can bleed into custom_categories (no scope column).
  // Strip them so the personal picker never shows business categories.
  const bizPathSet = new Set(businessCategories.map((b) => b.path));
  const personalCategories = categories.filter((c) => !bizPathSet.has(c) && !isBoxingRxTagCategory(c));

  // Build plaidAccountOptions for the account dropdown, showing real card names.
  const plaidAccountOptions = acctOwnerList
    .filter(acct => !acct.is_excluded)
    .map(acct => ({
      id: acct.id,
      name: acct.name,
      label: buildAccountLabel(acct),
    }));

  return (
    <TransactionDetailModal
      tx={selectedTx}
      categories={personalCategories}
      allTags={allTags}
      txTags={txTags}
      suggestedCategory={suggestedCategory}
      accountNames={accountNames}
      transferTargets={transferTargets}
      plaidAccountOptions={plaidAccountOptions}
      splitParts={splitParts}
      businessCategories={businessCategories}
      alreadySentToBusiness={alreadySentToBusiness}
      sentToBusinessCategory={sentToBusinessCategory}
    />
  );
}
