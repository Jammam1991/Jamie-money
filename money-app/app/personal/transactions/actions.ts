"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { isOwnerUser } from "@/lib/owner-access";
import { addDaysISO, normalizePayee, type Cadence } from "@/lib/cashflow";
import { payeeKey } from "@/lib/payee-key";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { recomputeManualAccountBalance } from "@/lib/manual-account-balance";
import { matchesRule, type TransactionRule, type TxForRule } from "@/lib/transaction-rules";
import { autoMatchAccounts } from "@/app/personal/upload/actions";
import { SPLIT_ERR_ALREADY_PARENT, SPLIT_ERR_ALREADY_CHILD } from "./split-errors";
import { loadBusinessCategories } from "@/lib/business-categories";
import { STALE_ROW_MESSAGE } from "@/lib/action-error";
import { findSelfTransferRows, isSelfTransferOnAccount, selfTransferMessage } from "@/lib/self-transfer-guard";
import { autoSplitFamilyLoanPayments, removeLoanMirror, rememberNoLoanSplit } from "@/lib/family-loan-autosplit";
import { applyRetirementLoanPayments } from "@/lib/retirement-loan-paydown";

export type PersonalAccountOpt = {
  id: string;
  name: string;
  type: string;
  subtype: string | null;
};

export async function getPersonalAccountsForScan(): Promise<PersonalAccountOpt[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  // Reads every account with the service key below, so the owner only.
  if (!(await isOwnerUser(user))) return [];
  // Use service client to bypass RLS — Plaid accounts are written via service
  // key and carry a different user_id, so the anon client's RLS policy hides them.
  const svc = createServiceClient();
  const { data } = await svc
    .from("plaid_accounts")
    .select("id, name, custom_name, type, subtype, scope")
    .eq("is_hidden", false)
    .or("scope.is.null,scope.eq.personal")
    .order("name");
  return (data ?? [])
    .filter((a) => (a.scope as string | null) !== "business")
    .map((a) => ({
      id: a.id as string,
      name: ((a.custom_name || a.name) as string),
      type: a.type as string,
      subtype: a.subtype as string | null,
    }));
}

export async function createPersonalTransaction(data: {
  date: string;
  account: string;
  plaid_account_id?: string | null;
  payee: string;
  category: string | null;
  amount: number;
  receipt_url?: string | null;
  usage?: string | null;
  source?: "manual" | "cash" | "receipt";
}): Promise<{ error: string | null; id?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: "Not signed in." };

    const source = data.source ?? "manual";
    const source_hash = `${source}:${randomUUID()}`;

    // Save the account's own (bank) name, the one bank sync puts on its rows
    // and reconcile looks rows up by. Screens pass the nickname they show
    // ("Kinecta LOC" for "PERSONAL LOC"), and a row saved under the nickname
    // never showed up in that account's reconcile, so the month couldn't
    // balance.
    let accountName = data.account;
    if (data.plaid_account_id) {
      const { data: acct } = await supabase
        .from("plaid_accounts")
        .select("name")
        .eq("id", data.plaid_account_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (acct?.name) accountName = acct.name as string;
    }

    const insertPayload: Record<string, unknown> = {
      user_id: user.id,
      date: data.date,
      account: accountName,
      payee: data.payee,
      category: data.category,
      category_source: data.category ? "human" : null,
      amount: data.amount,
      source_hash,
      usage: data.usage ?? "Personal",
      reviewed: true,
      reviewed_at: new Date().toISOString(),
      created_via: source,
    };
    if (data.plaid_account_id) insertPayload.plaid_account_id = data.plaid_account_id;
    if (data.receipt_url) insertPayload.receipt_url = data.receipt_url;

    const { data: tx, error } = await supabase
      .from("transactions")
      .insert(insertPayload)
      .select("id")
      .single();

    if (error) {
      // Visible in Vercel function logs so we can diagnose silent UI failures.
      console.error("[createPersonalTransaction] insert error", {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
      return { error: error.message || "Could not save transaction." };
    }
    if (!tx?.id) {
      console.error("[createPersonalTransaction] insert returned no row", { insertPayload });
      return { error: "Save returned no row — please try again." };
    }
    // Opportunistic backfill: claim any unattached CSV-imported rows whose
    // `account` string matches an existing plaid_accounts row. Cheap (a few
    // bulk UPDATEs), and it lets Simplifi "Cash" rows merge into the user's
    // Cash account the first time they log a manual cash transaction. Failure
    // here is non-fatal — the insert already succeeded.
    try {
      await autoMatchAccounts(user.id);
    } catch (matchErr) {
      console.error("[createPersonalTransaction] autoMatchAccounts failed", matchErr);
    }
    // For manual accounts, no external sync ever touches the balance, so the
    // user expects logging a $5 expense to drop the balance by $5. Plaid-linked
    // accounts skip this — the next sync overwrites whatever we'd write.
    //
    // The cash dialog only sends `account` as a text string (e.g. "Cash") and
    // omits `plaid_account_id`. autoMatchAccounts() above back-fills that link,
    // so re-read the row to pick up the freshly-assigned account before
    // recomputing.
    let targetAccountId = data.plaid_account_id ?? null;
    if (!targetAccountId) {
      const { data: linked } = await supabase
        .from("transactions")
        .select("plaid_account_id")
        .eq("id", tx.id)
        .eq("user_id", user.id)
        .single();
      targetAccountId = (linked?.plaid_account_id as string | null) ?? null;
    }
    if (targetAccountId) {
      try {
        await recomputeManualAccountBalance(supabase, user.id, targetAccountId);
      } catch (balErr) {
        console.error("[createPersonalTransaction] balance recompute failed", balErr);
      }
    }
    revalidatePath("/personal/transactions");
    revalidatePath("/personal");
    revalidatePath("/personal/accounts");
    return { error: null, id: tx.id };
  } catch (err) {
    console.error("[createPersonalTransaction] unexpected error", err);
    const msg = err instanceof Error ? err.message : "Unexpected error.";
    return { error: msg };
  }
}

// Create a user-entered pending transaction. It will be auto-excluded when
// Plaid posts the real cleared version — the existing findSameAccountDuplicate
// dedup in plaid-sync.ts recognises the status="Pending" row and swaps it out.
export async function createPendingTransaction(data: {
  date: string;
  plaid_account_id: string;
  account: string;
  payee: string;
  category: string | null;
  amount: number;
  usage?: string | null;
}): Promise<{ error: string | null; id?: string }> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { error: "Not signed in." };

    if (!data.plaid_account_id) return { error: "Select an account so Plaid can match this when it posts." };

    const { data: tx, error } = await supabase
      .from("transactions")
      .insert({
        user_id: user.id,
        date: data.date,
        account: data.account,
        plaid_account_id: data.plaid_account_id,
        payee: data.payee,
        category: data.category,
        category_source: data.category ? "human" : null,
        amount: data.amount,
        source_hash: `user_pending:${randomUUID()}`,
        usage: data.usage ?? "Personal",
        status: "Pending",
        reviewed: false,
        created_via: "user_pending",
      })
      .select("id")
      .single();

    if (error) {
      console.error("[createPendingTransaction] insert error", error);
      return { error: error.message || "Could not save transaction." };
    }
    if (!tx?.id) return { error: "Save returned no row — please try again." };

    revalidatePath("/personal/transactions");
    revalidatePath("/personal");
    revalidatePath("/personal/cashflow");
    return { error: null, id: tx.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected error.";
    return { error: msg };
  }
}

// Recompute current_balance for a manual plaid_accounts row from the sum of
// linked transactions. No-op for Plaid-linked accounts (sync owns the
// balance). Credit/loan flips the sign because those accounts store balance
// as debt-owed (positive number) rather than cash-on-hand. Recomputing from
// the sum (rather than bumping by a delta) keeps the balance honest even when
// existing transactions are linked late via autoMatchAccounts or edited
// elsewhere.

export async function toggleReviewed(id: string, currentValue: boolean | null): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const next = !currentValue;
  const { error } = await supabase
    .from("transactions")
    .update({ reviewed: next, reviewed_at: next ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message || "Could not update reviewed status" };
  revalidatePath("/personal/transactions");
  return { error: null };
}

// Swipe-to-review entry point used by the iOS-style swipeable row.
// Keeps the existing `reviewed` boolean in sync with `reviewed_at`.
export async function setFlagged(id: string, flagged: boolean): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("transactions")
    .update({ flagged })
    .eq("id", id)
    .eq("user_id", user.id);
  // No revalidatePath — client owns optimistic state
  return { error: error?.message ?? null };
}

export async function setConfidence(id: string, confidence: "high" | "medium" | "low" | null): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("transactions")
    .update({ confidence })
    .eq("id", id)
    .eq("user_id", user.id);
  // No revalidatePath — client owns optimistic state
  return { error: error?.message ?? null };
}

export async function setExcluded(id: string, excluded: boolean): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("transactions")
    .update({ exclusion: excluded })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  return { error: null };
}

// Quick triage marker for the "is this a business expense?" pass. Set by the
// "B" swipe button on the personal list. It does NOT book anything on the
// business side — it's a bookmark so the row can be filtered up later for a
// deep dive (and then actually sent to Business, or left alone).
// No revalidatePath: the client owns the optimistic badge, and re-fetching
// would shuffle same-date rows out from under a fast scroll-and-tap pass.
export async function setBusinessRelated(id: string, next: boolean): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("transactions")
    .update({ business_related: next })
    .eq("id", id)
    .eq("user_id", user.id);
  return { error: error?.message ?? null };
}

export async function setTaxFlagged(id: string, taxFlagged: boolean): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("transactions")
    .update({ tax_flagged: taxFlagged })
    .eq("id", id)
    .eq("user_id", user.id);
  return { error: error?.message ?? null };
}

export async function setReviewedAt(id: string, reviewed: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("transactions")
    .update({ reviewed, reviewed_at: reviewed ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message || "Could not update reviewed status" };
  // Intentionally NOT calling revalidatePath here: re-fetching shuffles
  // same-date rows (no stable sort tiebreaker), so swiped rows visibly
  // jump. The client owns the optimistic tint; DB state surfaces on the
  // next navigation/refresh.
  return { error: null };
}

export type TxUpdate = {
  payee?: string;
  category?: string | null;
  // Provenance of the category (see add_category_source_to_transactions.sql).
  // Callers don't normally set this — updateTransaction stamps it 'human'
  // automatically whenever `category` is part of the update. Undo restores
  // pass it explicitly so provenance isn't overwritten on a revert.
  category_source?: string | null;
  status?: string | null;
  exclusion?: boolean;
  excluded_business?: boolean;
  reviewed?: boolean;
  // Normally derived from `reviewed`; only Undo restores pass it explicitly
  // so the two columns can't drift apart after an undo.
  reviewed_at?: string | null;
  flagged?: boolean;
  business_related?: boolean;
  date?: string;
  notes?: string | null;
  usage?: string | null;
  confidence?: "high" | "medium" | "low" | null;
  distribution_override?: "chris" | "jamie" | "lennon" | "exclude" | null;
  amount?: number;
  account?: string;
  plaid_account_id?: string | null;
};

export async function updateTransaction(id: string, updates: TxUpdate) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const locked = await reconciledEditBlocker(supabase, user.id, id, updates);
  if (locked) return { error: locked };

  // If the account or the amount is changing, capture the old account so we
  // can recompute a manual (cash) account's balance afterwards. An amount fix
  // ($50 cash typed, really $5) moves that balance just as a move does.
  const movesAccount = "account" in updates || "plaid_account_id" in updates;
  let oldPlaidAccountId: string | null = null;
  let oldAccountName: string | null = null;
  if (movesAccount || "amount" in updates) {
    const { data: prior } = await supabase
      .from("transactions")
      .select("plaid_account_id, account, amount, is_split")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();
    oldPlaidAccountId = (prior?.plaid_account_id as string | null) ?? null;
    oldAccountName = (prior?.account as string | null) ?? null;
    // One piece of a split must keep adding up with its siblings to the bank
    // charge; a free edit here makes $60 + $45 for a $100 charge.
    if (
      prior?.is_split &&
      typeof updates.amount === "number" &&
      Math.round(updates.amount * 100) !== Math.round(Number(prior.amount) * 100)
    ) {
      return { error: "This is one piece of a split. Use \"Edit split\" to change the amounts, so the pieces still add up to the charge." };
    }
  }

  // A transfer can't name the row's own account ("Transfer:BOA Personal 5788"
  // on a BOA 5788 row). Checked against the account the row will be on.
  if (updates.category && !movesAccount) {
    const self = await findSelfTransferRows(supabase, user.id, [id], updates.category);
    if (self.length) return { error: selfTransferMessage(self, 1) };
  } else if (updates.category && movesAccount) {
    const own = await isSelfTransferOnAccount(supabase, user.id, updates.category, {
      plaidAccountId: "plaid_account_id" in updates ? (updates.plaid_account_id ?? null) : oldPlaidAccountId,
      accountName: "account" in updates ? (updates.account ?? null) : oldAccountName,
    });
    if (own) return { error: selfTransferMessage([{ account: own }], 1) };
  }

  const finalUpdates: TxUpdate = { ...updates };
  if ("reviewed" in updates && !("reviewed_at" in updates)) {
    finalUpdates.reviewed_at = updates.reviewed ? new Date().toISOString() : null;
  }
  // A person editing the category through the UI is a human categorization.
  // Stamp provenance unless the caller already set it (undo restores do).
  if ("category" in updates && !("category_source" in updates)) {
    finalUpdates.category_source = updates.category ? "human" : null;
  }

  // Parity with the business bank feed: Plaid deletes a personal row too when a
  // pending charge posts (lib/plaid-sync.ts drops it by source_hash and inserts
  // the posted one fresh), so an open list can hold ids that are already gone.
  // Without .select() that UPDATE matched zero rows, returned no error, and the
  // modal closed on an edit that was never written anywhere.
  const { data: saved, error } = await supabase
    .from("transactions")
    .update(finalUpdates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");

  if (error) return { error: error.message };
  if (!saved?.length) return { error: STALE_ROW_MESSAGE };

  // Recompute balances for manual accounts affected by the account or amount
  // change (recompute does nothing for a bank-linked account).
  if (oldPlaidAccountId) {
    await recomputeManualAccountBalance(supabase, user.id, oldPlaidAccountId);
  }
  if (updates.plaid_account_id && updates.plaid_account_id !== oldPlaidAccountId) {
    await recomputeManualAccountBalance(supabase, user.id, updates.plaid_account_id);
  }

  // Labeled as a payment to a family loan (the monthly Venmo to Dad)? Split it
  // into that month's interest + the extra that lowers the loan, right away.
  // A failure leaves the edit saved and the payment whole for the hourly pass.
  if (updates.category) {
    try {
      await autoSplitFamilyLoanPayments(supabase, user.id, { ids: [id] });
    } catch (e) {
      console.error("[updateTransaction] family-loan split failed", e);
    }
    // Labeled as a 401k loan payment? Lower the loans right away.
    try {
      await applyRetirementLoanPayments(supabase, user.id, { ids: [id] });
    } catch (e) {
      console.error("[updateTransaction] 401k loan paydown failed", e);
    }
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal/categories");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null };
}

// Mark a transaction as recurring by upserting a row into manual_recurring
// keyed on the normalized payee. Removing the flag deletes that row. The
// transaction's `is_recurring` column is kept in sync as a denormalized hint.
// The recurring item then flows into /personal/recurring + monthly projections.
export async function setTransactionRecurring(params: {
  txId: string;
  isRecurring: boolean;
  cadence: Cadence;
}): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: tx, error: fetchErr } = await supabase
    .from("transactions")
    .select("payee, amount, category")
    .eq("id", params.txId)
    .eq("user_id", user.id)
    .single();
  if (fetchErr || !tx) return { error: "Transaction not found." };

  const payeeRaw = (tx.payee as string | null) ?? "";
  const payeeKey = normalizePayee(payeeRaw);
  if (!payeeKey) return { error: "Cannot mark recurring — transaction has no payee." };

  if (params.isRecurring) {
    const rawCategory = (tx.category as string | null) ?? null;
    const category = rawCategory && rawCategory !== "NA" ? rawCategory : null;
    const { error: upErr } = await supabase.from("manual_recurring").upsert(
      {
        user_id: user.id,
        payee_raw: payeeRaw,
        payee_key: payeeKey,
        cadence: params.cadence,
        amount: Number(tx.amount),
        category,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,payee_key" },
    );
    if (upErr) return { error: upErr.message };
    await supabase
      .from("transactions")
      .update({ is_recurring: true })
      .eq("id", params.txId)
      .eq("user_id", user.id);
  } else {
    await supabase
      .from("manual_recurring")
      .delete()
      .eq("user_id", user.id)
      .eq("payee_key", payeeKey);
    await supabase
      .from("transactions")
      .update({ is_recurring: false })
      .eq("id", params.txId)
      .eq("user_id", user.id);
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal/recurring");
  revalidatePath("/personal");
  revalidatePath("/business");
  revalidatePath("/business/recurring");
  revalidatePath("/business/cashflow");
  revalidatePath("/global");
  revalidatePath("/global/recurring");
  return { error: null };
}

// Look up whether a payee is currently in manual_recurring (personal scope).
// Used by client callers (e.g. AccountTxTable) that don't have the data
// pre-loaded server-side.
export async function getTxRecurringState(
  payee: string | null,
): Promise<{ isRecurring: boolean; cadence: Cadence }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { isRecurring: false, cadence: "monthly" };
  const key = normalizePayee(payee);
  if (!key) return { isRecurring: false, cadence: "monthly" };
  const { data } = await supabase
    .from("manual_recurring")
    .select("cadence")
    .eq("user_id", user.id)
    .eq("payee_key", key)
    .maybeSingle();
  if (!data) return { isRecurring: false, cadence: "monthly" };
  const c = (data.cadence as string) ?? "monthly";
  const cadence: Cadence =
    c === "weekly" || c === "biweekly" || c === "monthly" || c === "quarterly" || c === "yearly"
      ? c
      : "monthly";
  return { isRecurring: true, cadence };
}

export async function getTxTags(transactionId: string): Promise<Tag[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from("transaction_tags")
    .select("tags(id,name,color)")
    .eq("transaction_id", transactionId);
  return ((data ?? []).map((r: { tags: unknown }) => r.tags).filter(Boolean) as Tag[]);
}

function reconciledDeleteMessage(lockedCount: number, total: number): string {
  if (total === 1) {
    return "That transaction is part of a finished reconciliation, so it can't be deleted — the month was matched to the bank statement with it in. If it really has to go, delete that reconciliation first.";
  }
  return `${lockedCount} of those transactions are part of a finished reconciliation, so nothing was deleted. Leave them out, or delete that reconciliation first.`;
}

// A row inside a finished reconciliation keeps its amount, date and account:
// those are what was matched to the bank statement. Category, notes, payee and
// the review/exclude flags stay editable. The edit form sends every field on
// each save, so only an actual CHANGE to one of the three is refused.
async function reconciledEditBlocker(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  id: string,
  updates: TxUpdate,
): Promise<string | null> {
  const touches =
    "amount" in updates || "date" in updates || "account" in updates || "plaid_account_id" in updates;
  if (!touches) return null;
  const { data: row, error } = await supabase
    .from("transactions")
    .select("amount, date, account, plaid_account_id, reconciliation_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return error.message;
  if (!row?.reconciliation_id) return null;
  const changed: string[] = [];
  if ("amount" in updates && updates.amount !== undefined && Math.abs(Number(updates.amount) - Number(row.amount)) > 0.005) {
    changed.push("amount");
  }
  if ("date" in updates && updates.date !== undefined && String(updates.date).slice(0, 10) !== String(row.date).slice(0, 10)) {
    changed.push("date");
  }
  if (
    ("account" in updates && updates.account !== undefined && updates.account !== row.account) ||
    ("plaid_account_id" in updates && (updates.plaid_account_id ?? null) !== (row.plaid_account_id ?? null))
  ) {
    changed.push("account");
  }
  if (!changed.length) return null;
  const what = changed.length === 1 ? changed[0] : `${changed.slice(0, -1).join(", ")} and ${changed[changed.length - 1]}`;
  return `That transaction is part of a finished reconciliation, so its ${what} can't be changed — the month was matched to the bank statement that way. You can still change its category or notes. To change the ${what}, delete that reconciliation first.`;
}

// Deleting one leg of a split leaves the parent excluded while the remaining
// legs no longer sum to it, so that leg's amount silently drops out of every
// total. Deleting the parent orphans its legs the same way. Both are blocked —
// unsplit first, which restores the parent, then delete.
//
// A row inside a finished reconciliation is blocked too: the month was tied
// out to the bank statement with it in, so deleting it breaks that month and
// the next month's starting balance. Deleting the reconciliation unlocks it.
//
// The unsplit/re-split machinery deletes children directly and deliberately
// bypasses this; only the user-facing delete entry points call it.
async function deleteBlocker(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  ids: string[],
): Promise<string | null> {
  if (!ids.length) return null;
  const CHUNK = 200;
  let child = false;
  let parent = false;
  let reconciled = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("transactions")
      .select("is_split, is_split_parent, reconciliation_id")
      .eq("user_id", userId)
      .in("id", ids.slice(i, i + CHUNK));
    if (error) return error.message;
    for (const r of data ?? []) {
      if (r.is_split === true) child = true;
      if (r.is_split_parent === true) parent = true;
      if (r.reconciliation_id) reconciled++;
    }
  }
  if (reconciled) return reconciledDeleteMessage(reconciled, ids.length);
  // A row sent to Business has a copy on the business books (an expense plus
  // a "Due to Chris" credit) that points back at it. Deleting the row here
  // left that copy behind with nothing pointing at it, and a later send of
  // the real charge was refused as "already in the business books".
  let sent = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("business_transactions")
      .select("id")
      .eq("user_id", userId)
      .in("source_hash", ids.slice(i, i + CHUNK).map((id) => `personal-to-biz:${id}`));
    if (error) return error.message;
    sent += data?.length ?? 0;
  }
  if (sent) {
    return ids.length === 1
      ? "That transaction was sent to Business. Take it back first (swipe the row and tap Undo send), then delete it. Otherwise its copy stays on the business books."
      : `${sent} of those transactions were sent to Business, so nothing was deleted. Take them back first (Undo send), or leave them out.`;
  }
  if (child) {
    return "That's one leg of a split. Unsplit the transaction first, then delete it — removing a single leg would drop its amount from your totals.";
  }
  if (parent) {
    return "That's a split transaction. Unsplit it first, then delete it — deleting it now would leave its legs behind.";
  }
  return null;
}

export async function deleteTransaction(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await deleteBlocker(supabase, user.id, [id]);
  if (blocked) return { error: blocked };

  // Capture the row first so we can recompute the manual account balance
  // from the surviving rows after the delete lands.
  const { data: prior } = await supabase
    .from("transactions")
    .select("plaid_account_id")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  if (prior?.plaid_account_id) {
    await recomputeManualAccountBalance(supabase, user.id, prior.plaid_account_id as string);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  return { error: null };
}

// A full transaction row snapshot, captured before a delete so an undo can
// re-insert it exactly as it was. Kept loosely typed — it's an opaque blob
// that only ever round-trips back into `restoreTransactions`.
export type TxSnapshot = Record<string, unknown>;

// Delete a transaction but first capture the whole row, so the caller can
// offer an Undo that restores it. The personal `transactions` table has no
// generated columns, so a full-row re-insert brings back the exact state
// (id, source_hash, created_at, reconciliation lock, everything).
export async function deleteTransactionWithUndo(
  id: string,
): Promise<{ error: string | null; snapshot?: TxSnapshot }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await deleteBlocker(supabase, user.id, [id]);
  if (blocked) return { error: blocked };

  const { data: row } = await supabase
    .from("transactions")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  if (row?.plaid_account_id) {
    await recomputeManualAccountBalance(supabase, user.id, row.plaid_account_id as string);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null, snapshot: (row ?? undefined) as TxSnapshot | undefined };
}

// Re-insert previously-deleted transaction rows (the Undo for a delete). We
// force user_id to the signed-in user so a stale snapshot can never write to
// another account, and let RLS enforce ownership on top of that.
export async function restoreTransactions(
  rows: TxSnapshot[],
): Promise<{ error: string | null }> {
  if (!rows.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const payload = rows.map((r) => ({ ...r, user_id: user.id }));
  const { error } = await supabase.from("transactions").insert(payload);
  if (error) return { error: error.message };

  const acctIds = [
    ...new Set(
      rows
        .map((r) => r.plaid_account_id as string | null)
        .filter((v): v is string => !!v),
    ),
  ];
  for (const acctId of acctIds) {
    await recomputeManualAccountBalance(supabase, user.id, acctId);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null };
}

// Restore a set of per-row field values (the Undo for a bulk edit). Each item
// carries the id and the exact prior values to write back. Runs the same
// balance-recompute as a normal update when accounts are involved.
export async function restoreTxFields(
  items: { id: string; fields: TxUpdate }[],
): Promise<{ error: string | null }> {
  if (!items.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // Undo of an amount or account edit moves a manual (cash) account's
  // balance too: recompute every account touched, before and after.
  const touchedAccounts = new Set<string>();
  for (const item of items) {
    const movesMoney =
      "amount" in item.fields || "account" in item.fields || "plaid_account_id" in item.fields;
    if (movesMoney) {
      const { data: prior } = await supabase
        .from("transactions")
        .select("plaid_account_id")
        .eq("id", item.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (prior?.plaid_account_id) touchedAccounts.add(prior.plaid_account_id as string);
      if (item.fields.plaid_account_id) touchedAccounts.add(item.fields.plaid_account_id);
    }
    const { error } = await supabase
      .from("transactions")
      .update(item.fields)
      .eq("id", item.id)
      .eq("user_id", user.id);
    if (error) return { error: error.message };
  }
  for (const acct of touchedAccounts) {
    await recomputeManualAccountBalance(supabase, user.id, acct);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  return { error: null };
}

// ── Tag types ──────────────────────────────────────────────────────────

export type Tag = {
  id: string;
  name: string;
  color: string;
};

// ── Tag management ─────────────────────────────────────────────────────

export async function getUserTags(): Promise<Tag[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from("tags")
    .select("id,name,color")
    .eq("user_id", user.id)
    .eq("side", "personal")
    .order("name");
  return (data ?? []) as Tag[];
}

export async function createTag(
  name: string,
  color: string
): Promise<{ error: string | null; tag: Tag | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in.", tag: null };
  if (!name.trim()) return { error: "Tag name cannot be empty.", tag: null };

  const { data, error } = await supabase
    .from("tags")
    .insert({ user_id: user.id, name: name.trim(), color, side: "personal" })
    .select("id,name,color")
    .single();

  if (error) return { error: error.message, tag: null };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  return { error: null, tag: data as Tag };
}

export async function addTagToTransaction(
  transactionId: string,
  tagId: string
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // Verify the tag is the user's own AND a personal-side tag (this action
  // serves the personal transactions page only), and that the transaction
  // belongs to the user, before linking. Independent checks, so run together
  // instead of waiting on one before starting the other.
  const [{ data: tag }, { data: tx }] = await Promise.all([
    supabase
      .from("tags")
      .select("id")
      .eq("id", tagId)
      .eq("user_id", user.id)
      .eq("side", "personal")
      .single(),
    supabase
      .from("transactions")
      .select("id")
      .eq("id", transactionId)
      .eq("user_id", user.id)
      .single(),
  ]);
  if (!tag) return { error: "Tag not found." };
  if (!tx) return { error: "Transaction not found." };

  const { error } = await supabase
    .from("transaction_tags")
    .insert({ transaction_id: transactionId, tag_id: tagId });

  if (error && error.code !== "23505") return { error: error.message };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  return { error: null };
}

export async function removeTagFromTransaction(
  transactionId: string,
  tagId: string
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("transaction_tags")
    .delete()
    .eq("transaction_id", transactionId)
    .eq("tag_id", tagId);

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  return { error: null };
}

export async function deleteTag(tagId: string): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("tags")
    .delete()
    .eq("id", tagId)
    .eq("user_id", user.id);

  if (error) return { error: error.message };

  // "Always tag" rules that listed it would otherwise keep a dead id and fail
  // to add their other tags on the next sync.
  const { data: rules, error: rulesErr } = await supabase
    .from("transaction_rules")
    .select("id, set_tag_ids")
    .eq("user_id", user.id)
    .contains("set_tag_ids", [tagId]);
  let ruleProblem: string | null = null;
  if (rulesErr) {
    if (!isMissingTagColumn(rulesErr.message)) ruleProblem = rulesErr.message;
  } else {
    for (const r of rules ?? []) {
      const left = ((r.set_tag_ids as string[] | null) ?? []).filter((id) => id !== tagId);
      const { error: upErr } = await supabase
        .from("transaction_rules")
        .update({ set_tag_ids: left.length ? left : null })
        .eq("id", r.id as string)
        .eq("user_id", user.id);
      if (upErr) ruleProblem ??= upErr.message;
    }
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  revalidatePath("/settings/rules");
  if (ruleProblem) {
    return { error: `Tag deleted, but a rule that adds it could not be updated: ${ruleProblem}` };
  }
  return { error: null };
}

export async function updateTag(
  tagId: string,
  name: string,
  color: string
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!name.trim()) return { error: "Tag name cannot be empty." };

  const { error } = await supabase
    .from("tags")
    .update({ name: name.trim(), color })
    .eq("id", tagId)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  revalidatePath("/settings/tags");
  return { error: null };
}

// ── Category management (used by /settings/categories) ────────────────

export async function renameCategory(oldName: string, newName: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!newName.trim()) return { error: "Name cannot be empty." };
  const to = newName.trim();
  if (to === oldName) return { error: null };

  const [txResult, customResult] = await Promise.all([
    supabase.from("transactions").update({ category: to }).eq("user_id", user.id).eq("category", oldName),
    supabase.from("custom_categories").update({ name: to }).eq("user_id", user.id).eq("name", oldName),
  ]);

  if (txResult.error) return { error: txResult.error.message };
  if (customResult.error) return { error: customResult.error.message };

  // Everything else that stores a personal category's name as text follows
  // the rename. Left behind, a rule keeps stamping the OLD name on every new
  // import (so the old category comes back), the budget row is orphaned, and
  // an "Income" mark is lost. Business budgets use business accounts, never
  // these names, so their rows are left alone.
  const follow = [
    { label: "rules", run: supabase.from("transaction_rules").update({ set_category: to }).eq("user_id", user.id).eq("set_category", oldName) },
    { label: "budget", run: supabase.from("budgets").update({ category: to }).eq("user_id", user.id).neq("scope", "business").eq("category", oldName) },
    { label: "budget order", run: supabase.from("budget_sort").update({ category: to }).eq("user_id", user.id).neq("scope", "business").eq("category", oldName) },
    { label: "income mark", run: supabase.from("income_categories").update({ name: to }).eq("user_id", user.id).eq("name", oldName) },
    { label: "merchant guesses", run: supabase.from("merchant_categories").update({ personal_category: to }).eq("user_id", user.id).eq("personal_category", oldName) },
  ];
  const results = await Promise.all(follow.map((f) => f.run));
  const problems: string[] = [];
  results.forEach((r, i) => {
    const err = r.error;
    if (!err) return;
    // A table that was never created here has nothing to move.
    if (err.code === "42P01" || err.code === "PGRST205") return;
    problems.push(err.code === "23505" ? `${follow[i].label} ("${to}" already has one)` : `${follow[i].label} (${err.message})`);
  });

  revalidatePath("/settings/categories");
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/budget");
  revalidatePath("/settings/rules");
  if (problems.length) {
    return { error: `Transactions now say "${to}", but these still use "${oldName}": ${problems.join(", ")}.` };
  }
  return { error: null };
}

// A split piece that was itself split ("Split it further anyway?") has its
// own pieces, keyed split:<pieceId>:… — not split:<parentId>:…. Deleting a
// split's pieces by the parent's prefix alone left those inner pieces live,
// so a $100 charge counted as $160. Find every level first, then delete the
// inner pieces (the caller then deletes the direct pieces as before).
async function deleteInnerSplitPieces(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  parentId: string,
): Promise<string | null> {
  const nested: string[] = [];
  let frontier = [parentId];
  for (let depth = 0; depth < 6 && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const pid of frontier) {
      const { data, error } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", userId)
        .eq("is_split_parent", true)
        .like("source_hash", `split:${pid}:%`);
      if (error) return error.message;
      for (const r of data ?? []) next.push(r.id as string);
    }
    nested.push(...next);
    frontier = next;
  }
  for (const legId of nested.reverse()) {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("user_id", userId)
      .like("source_hash", `split:${legId}:%`);
    if (error) return error.message;
  }
  return null;
}

// Was the charge excluded before it was split? A split parent is always
// hidden (exclusion = true) to stop double counting, so its own flag can't
// say. The pieces carry the original value (see splitTransaction): excluded
// only when every piece is.
async function piecesAllExcluded(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  parentId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("transactions")
    .select("exclusion")
    .eq("user_id", userId)
    .like("source_hash", `split:${parentId}:%`);
  return !!data && data.length > 0 && data.every((r) => r.exclusion === true);
}

export async function splitTransaction(
  parentId: string,
  // `note` (optional) lands in the part's notes — e.g. "I owed Hector" /
  // "Hector owed me" from the editor's "With a friend" mode.
  splits: { amount: number; category: string | null; note?: string | null }[],
  options?: { allowReSplit?: boolean },
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: parent, error: fetchError } = await supabase
    .from("transactions")
    .select("date,account,payee,plaid_account_id,usage,is_split,is_split_parent,exclusion,status,source_hash,created_via")
    .eq("id", parentId)
    .eq("user_id", user.id)
    .single();

  if (fetchError || !parent) return { error: "Transaction not found." };

  // A bank charge that is still pending is replaced by a NEW row when it
  // posts; the old row goes, but pieces split off it would stay and count
  // twice. (A pending row typed in by hand is not replaced, so it's fine.)
  const handMadePending =
    parent.created_via === "user_pending" ||
    String(parent.source_hash ?? "").startsWith("user_pending:");
  if (parent.status === "Pending" && !handMadePending) {
    return { error: "This charge is still pending at the bank. Split it once it posts (usually a day or two)." };
  }

  // The pieces keep the charge's include/exclude setting, so splitting an
  // excluded row doesn't start counting it. On a re-split the parent is
  // already hidden, so read the setting off the old pieces instead.
  const pieceExclusion = parent.is_split_parent
    ? await piecesAllExcluded(supabase, user.id, parentId)
    : parent.exclusion === true;

  // Refuse to re-split unless the UI explicitly opted in. Without this guard
  // an accidental Split click on a row that's already a child silently turns
  // it into a sub-parent + orphans the prior children's accounting.
  if (parent.is_split_parent && !options?.allowReSplit) {
    return { error: SPLIT_ERR_ALREADY_PARENT };
  }
  if (parent.is_split && !options?.allowReSplit) {
    return { error: SPLIT_ERR_ALREADY_CHILD };
  }

  // Re-splitting path: remove the previous split children before inserting
  // the new ones, otherwise the new lines stack on top of the old ones
  // (3+ children instead of 2, etc.). Only runs when allowReSplit was passed.
  //
  // Delete in TWO passes because children can be created two different ways:
  //   1. source_hash = `split:<parentId>:<uuid>` (the current scheme), and
  //   2. old/fallback children with a null or non-encoded source_hash.
  // The source_hash LIKE filter silently skips #2 (LIKE never matches NULL),
  // which left orphaned children behind. The date/account/payee sweep — the
  // same one unsplitTransaction uses — catches every child regardless of how
  // it was created. It cannot hit the parent itself (parent is is_split_parent,
  // not is_split).
  if (parent.is_split_parent) {
    const innerErr = await deleteInnerSplitPieces(supabase, user.id, parentId);
    if (innerErr) return { error: innerErr };
    const { error: deleteHashError } = await supabase
      .from("transactions")
      .delete()
      .eq("user_id", user.id)
      .like("source_hash", `split:${parentId}:%`);
    if (deleteHashError) return { error: deleteHashError.message };

    // Select-then-filter instead of a blind delete: two same-day, same-payee
    // charges can BOTH be split, and a blind date/account/payee sweep would
    // also destroy the OTHER parent's children (leaving that parent flagged
    // and excluded with nothing behind it). Keep rows whose source_hash
    // clearly belongs to a different parent.
    let sweepSel = supabase
      .from("transactions")
      .select("id, source_hash")
      .eq("user_id", user.id)
      .eq("is_split", true)
      .eq("date", parent.date)
      .eq("account", parent.account);
    sweepSel = parent.payee ? sweepSel.eq("payee", parent.payee) : sweepSel.is("payee", null);
    const { data: sweepRows, error: sweepSelError } = await sweepSel;
    if (sweepSelError) return { error: sweepSelError.message };
    const sweepIds = (sweepRows ?? [])
      .filter((r) => {
        const h = r.source_hash as string | null;
        return !h?.startsWith("split:") || h.startsWith(`split:${parentId}:`);
      })
      .map((r) => r.id as string);
    if (sweepIds.length > 0) {
      const { error: sweepError } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", user.id)
        .in("id", sweepIds);
      if (sweepError) return { error: sweepError.message };
    }

    // A family-loan auto-split also wrote the extra onto the loan's own
    // register (lib/family-loan-autosplit.ts). A hand re-split replaces that
    // split, so take the loan leg out and rebuild the loan's balance.
    for (const acct of await removeLoanMirror(supabase, user.id, parentId)) {
      await recomputeManualAccountBalance(supabase, user.id, acct);
    }
  }

  const rows = splits.map((s) => ({
    user_id: user.id,
    date: parent.date,
    account: parent.account,
    payee: parent.payee,
    plaid_account_id: parent.plaid_account_id ?? null,
    usage: parent.usage ?? null,
    category: s.category,
    category_source: s.category ? "human" : null,
    amount: s.amount,
    exclusion: pieceExclusion,
    is_split: true,
    source_hash: `split:${parentId}:${randomUUID()}`,
    created_via: "split",
    ...(s.note?.trim() ? { notes: s.note.trim().slice(0, 500) } : {}),
  }));

  // Order matters: insert children FIRST, then flip the parent's flags.
  // If the insert fails the parent stays in its original state instead of
  // ending up flagged-but-childless (which hides it from spending while
  // double-counting nothing).
  const { error: insertError } = await supabase.from("transactions").insert(rows);
  if (insertError) return { error: insertError.message };

  const { error: parentError } = await supabase
    .from("transactions")
    .update({ exclusion: true, reviewed: true, is_split_parent: true })
    .eq("id", parentId)
    .eq("user_id", user.id);
  if (parentError) {
    // Take the new pieces back out: a live parent PLUS its pieces counts the
    // charge twice, and a retry would add a second set of pieces.
    await supabase
      .from("transactions")
      .delete()
      .eq("user_id", user.id)
      .in("source_hash", rows.map((r) => r.source_hash));
    return { error: parentError.message };
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null };
}

// Undo a split: delete all child portions and restore the parent transaction
// to its original unsplit state. Works whether called from a child or the parent.
export async function unsplitTransaction(txId: string): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: tx } = await supabase
    .from("transactions")
    .select("is_split,is_split_parent,source_hash,date,account,payee")
    .eq("id", txId)
    .eq("user_id", user.id)
    .single();
  if (!tx) return { error: "Transaction not found." };

  // Resolve parentId — either this IS the parent, or we find it via source_hash / lookup.
  let parentId: string | null = null;
  if (tx.is_split_parent) {
    parentId = txId;
  } else if (tx.is_split) {
    const hash = tx.source_hash as string | null;
    if (hash?.startsWith("split:")) {
      parentId = hash.split(":")[1] ?? null;
    }
    if (!parentId) {
      let q = supabase
        .from("transactions")
        .select("id")
        .eq("user_id", user.id)
        .eq("is_split_parent", true)
        .eq("date", tx.date)
        .eq("account", tx.account);
      q = tx.payee ? q.eq("payee", tx.payee) : q.is("payee", null);
      const { data: parentRow } = await q.maybeSingle();
      parentId = parentRow?.id ?? null;
    }
  }
  if (!parentId) return { error: "Could not find the original transaction to restore." };

  // Remember whether the charge was excluded before it was split (the pieces
  // carry it), so un-splitting doesn't quietly start counting it.
  const wasExcluded = await piecesAllExcluded(supabase, user.id, parentId);

  // Pieces of pieces first, or they'd be left behind as live rows.
  const innerErr = await deleteInnerSplitPieces(supabase, user.id, parentId);
  if (innerErr) return { error: innerErr };

  // Delete children — the source_hash prefix first (precise, and the only way
  // to find auto-split pieces, whose payee — "[Interest] Fathers Loan" — differs
  // from the parent's), then, for old splits with no encoded hash, fall back to
  // payee/date/account.
  const { error: hashDeleteError } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", user.id)
    .like("source_hash", `split:${parentId}:%`);
  if (hashDeleteError) return { error: hashDeleteError.message };
  const hash = tx.source_hash as string | null;
  if (!hash?.startsWith("split:")) {
    // Same guarded sweep as the re-split path: never delete children whose
    // source_hash ties them to a DIFFERENT split parent on the same
    // date/account/payee (two same-day same-payee charges both split).
    let q = supabase
      .from("transactions")
      .select("id, source_hash")
      .eq("user_id", user.id)
      .eq("is_split", true)
      .eq("date", tx.date)
      .eq("account", tx.account);
    q = tx.payee ? q.eq("payee", tx.payee) : q.is("payee", null);
    const { data: kidRows, error: kidSelError } = await q;
    if (kidSelError) return { error: kidSelError.message };
    const kidIds = (kidRows ?? [])
      .filter((r) => {
        const h = r.source_hash as string | null;
        return !h?.startsWith("split:") || h.startsWith(`split:${parentId}:`);
      })
      .map((r) => r.id as string);
    if (kidIds.length > 0) {
      const { error: deleteError } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", user.id)
        .in("id", kidIds);
      if (deleteError) return { error: deleteError.message };
    }
  }

  // A family-loan auto-split also put the extra on the loan's own register;
  // take it off, rebuild the loan's balance, and remember the "no" so the
  // hourly sweep doesn't split it straight back.
  const loanAccts = await removeLoanMirror(supabase, user.id, parentId);
  for (const acct of loanAccts) {
    await recomputeManualAccountBalance(supabase, user.id, acct);
  }
  if (loanAccts.length > 0 && tx.date) {
    await rememberNoLoanSplit(supabase, user.id, parentId, tx.date as string);
  }

  // Restore the parent.
  const { error: updateError } = await supabase
    .from("transactions")
    .update({ is_split_parent: false, exclusion: wasExcluded })
    .eq("id", parentId)
    .eq("user_id", user.id);
  if (updateError) return { error: updateError.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null };
}

// Create a "contains" category rule from a transaction — always categorize
// this payee as the transaction's current category.
export async function saveQuickCategoryRule(
  txId: string,
): Promise<{ error: string | null; ruleId?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: tx, error: fetchErr } = await supabase
    .from("transactions")
    .select("payee, category")
    .eq("id", txId)
    .eq("user_id", user.id)
    .single();
  if (fetchErr || !tx) return { error: "Transaction not found." };

  const payee = (tx.payee as string | null) ?? "";
  const category = (tx.category as string | null) ?? "";
  if (!payee) return { error: "No payee on this transaction." };
  if (!category || category === "NA") return { error: "Set a category first." };

  // Zelle/Venmo-style payees carry a unique confirmation code per transaction,
  // so a rule matching the full string would never fire again. Match on the
  // extracted recipient name instead so future sends to the same person
  // auto-categorize too.
  const key = payeeKey(payee);
  const ruleValue = key || payee;

  // Find the highest existing priority so this rule doesn't stomp others.
  const { data: existing } = await supabase
    .from("transaction_rules")
    .select("priority")
    .eq("user_id", user.id)
    .order("priority", { ascending: false })
    .limit(1);
  const maxPriority = (existing?.[0]?.priority as number | undefined) ?? -1;

  const { data: inserted, error: insertErr } = await supabase
    .from("transaction_rules")
    .insert({
      user_id: user.id,
      name: `Auto: ${ruleValue}`,
      enabled: true,
      priority: maxPriority + 1,
      payee_match: "contains",
      payee_value: ruleValue,
      set_category: category,
      amount_min: null,
      amount_max: null,
      account_value: null,
      direction: null,
      set_payee: null,
      set_exclusion: null,
      set_reviewed: null,
    })
    .select("id")
    .single();
  if (insertErr) return { error: insertErr.message };

  let ruleId = (inserted?.id as string | undefined) ?? undefined;
  // Belt-and-suspenders: if the insert+select didn't return an id, look
  // the rule back up so the caller can still undo/remove it.
  if (!ruleId) {
    const { data: lookup } = await supabase
      .from("transaction_rules")
      .select("id")
      .eq("user_id", user.id)
      .eq("payee_match", "contains")
      .eq("payee_value", payee)
      .eq("set_category", category)
      .order("created_at", { ascending: false })
      .limit(1);
    ruleId = (lookup?.[0]?.id as string | undefined) ?? undefined;
  }

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { error: null, ruleId };
}

// Delete a transaction rule (used to undo a quick-category rule saved from
// the transaction detail modal).
export async function deleteQuickCategoryRule(
  ruleId: string,
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("transaction_rules")
    .delete()
    .eq("id", ruleId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { error: null };
}

// Fallback delete for the quick-category rule: find the matching rule by
// payee/category and remove it. Used when the modal lost the rule id
// (race after save, page nav, etc.) but the user still wants to undo.
export async function deleteCategoryRuleByMatch(
  payee: string,
  category: string,
): Promise<{ error: string | null; deleted: number }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in.", deleted: 0 };
  if (!payee || !category) return { error: "Missing payee or category.", deleted: 0 };

  const { data: rows, error: findErr } = await supabase
    .from("transaction_rules")
    .select("id")
    .eq("user_id", user.id)
    .eq("payee_match", "contains")
    .eq("payee_value", payee)
    .eq("set_category", category);
  if (findErr) return { error: findErr.message, deleted: 0 };
  const ids = (rows ?? []).map((r) => r.id as string);
  if (ids.length === 0) return { error: null, deleted: 0 };

  const { error: delErr } = await supabase
    .from("transaction_rules")
    .delete()
    .in("id", ids)
    .eq("user_id", user.id);
  if (delErr) return { error: delErr.message, deleted: 0 };

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { error: null, deleted: ids.length };
}

// ── "Always tag" rules ─────────────────────────────────────────────────
// Saved from the popup's Tags box: "Always tag <payee> as <tag>". Stored as a
// transaction_rules row with set_tag_ids; lib/apply-tag-rules.ts adds the tags
// to new transactions after every Plaid sync. Matching is the same as the
// quick category rule — payee contains payeeKey(payee).

export type TagLink = { transaction_id: string; tag_id: string };

const TAG_RULES_NEED_DB =
  "Tag rules need a one-time database update first (one new column on Rules).";

function isMissingTagColumn(message: string | undefined): boolean {
  return !!message && message.includes("set_tag_ids");
}

// ILIKE treats % and _ as wildcards; a payee like "50% OFF_SALE" must match
// literally, the way the rule's own "contains" test does.
function escapeIlike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Which of this transaction's tags an existing rule already adds — so the
// popup can say "✓ Rule saved" instead of offering a duplicate. `ready` is
// false until the set_tag_ids column exists.
export async function getTagRuleStatus(
  txId: string,
): Promise<{ ready: boolean; coveredTagIds: string[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ready: false, coveredTagIds: [] };

  const [{ data: tx }, { data: rules, error: rulesErr }] = await Promise.all([
    supabase
      .from("transactions")
      .select("id, payee, amount, account, exclusion, reviewed")
      .eq("id", txId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("transaction_rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("enabled", true)
      .not("set_tag_ids", "is", null),
  ]);
  if (rulesErr) return { ready: !isMissingTagColumn(rulesErr.message), coveredTagIds: [] };
  if (!tx) return { ready: true, coveredTagIds: [] };

  const txForRule: TxForRule = {
    id: tx.id as string,
    payee: (tx.payee as string | null) ?? null,
    amount: Number(tx.amount),
    account: (tx.account as string) ?? "",
    exclusion: !!tx.exclusion,
    reviewed: (tx.reviewed as boolean | null) ?? null,
  };
  const covered = new Set<string>();
  for (const rule of (rules ?? []) as TransactionRule[]) {
    if (!matchesRule(txForRule, rule)) continue;
    for (const id of rule.set_tag_ids ?? []) covered.add(id);
  }
  return { ready: true, coveredTagIds: [...covered] };
}

// Save "always tag this payee with these tags", then add the same tags to the
// payee's past transactions that don't have them yet.
//
// tagIds come from the popup (its chips save on their own, so the newest one
// may not be in the database yet); each is checked to be the user's own
// Personal tag. Returns the id of the rule it CREATED (null when an existing
// rule already covered every tag) and exactly which links it added, so undo
// removes only what this call did.
export async function saveQuickTagRule(
  txId: string,
  tagIds: string[],
): Promise<{ error: string | null; ruleId?: string | null; added?: TagLink[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const wanted = [...new Set(tagIds)];
  if (!wanted.length) return { error: "Add a tag first." };

  const [{ data: tx }, { data: tagRows, error: tagErr }] = await Promise.all([
    supabase.from("transactions").select("payee").eq("id", txId).eq("user_id", user.id).maybeSingle(),
    supabase.from("tags").select("id").eq("user_id", user.id).eq("side", "personal").in("id", wanted),
  ]);
  if (!tx) return { error: "Transaction not found." };
  if (tagErr) return { error: tagErr.message };
  const validIds = new Set((tagRows ?? []).map((r) => r.id as string));
  const tags = wanted.filter((id) => validIds.has(id));
  if (!tags.length) return { error: "That tag no longer exists." };

  const payee = ((tx.payee as string | null) ?? "").trim();
  if (!payee) return { error: "No payee on this transaction." };
  // Same match as the quick category rule: Zelle/Venmo payees carry a unique
  // code per send, so match the extracted name instead of the full string.
  const ruleValue = payeeKey(payee) || payee;

  // Tags an existing rule for this payee already adds — don't save them twice.
  const { data: existing, error: existErr } = await supabase
    .from("transaction_rules")
    .select("id, set_tag_ids")
    .eq("user_id", user.id)
    .eq("enabled", true)
    .eq("payee_match", "contains")
    .eq("payee_value", ruleValue)
    .not("set_tag_ids", "is", null);
  if (existErr) {
    return { error: isMissingTagColumn(existErr.message) ? TAG_RULES_NEED_DB : existErr.message };
  }
  const alreadyRuled = new Set(
    (existing ?? []).flatMap((r) => (r.set_tag_ids as string[] | null) ?? []),
  );
  const newTagIds = tags.filter((id) => !alreadyRuled.has(id));

  let ruleId: string | null = null;
  if (newTagIds.length) {
    const { data: top } = await supabase
      .from("transaction_rules")
      .select("priority")
      .eq("user_id", user.id)
      .order("priority", { ascending: false })
      .limit(1);
    const maxPriority = (top?.[0]?.priority as number | undefined) ?? -1;

    const { data: inserted, error: insertErr } = await supabase
      .from("transaction_rules")
      .insert({
        user_id: user.id,
        name: `Auto tag: ${ruleValue}`,
        enabled: true,
        priority: maxPriority + 1,
        payee_match: "contains",
        payee_value: ruleValue,
        set_tag_ids: newTagIds,
        set_category: null,
        amount_min: null,
        amount_max: null,
        account_value: null,
        direction: null,
        set_payee: null,
        set_exclusion: null,
        set_reviewed: null,
      })
      .select("id")
      .single();
    if (insertErr) {
      return { error: isMissingTagColumn(insertErr.message) ? TAG_RULES_NEED_DB : insertErr.message };
    }
    ruleId = (inserted?.id as string | undefined) ?? null;
  }

  // Past transactions from this payee. The open transaction is skipped: its
  // chips save themselves, and linking it here too would make a chip that is
  // still saving fail as a duplicate and vanish.
  const { data: pastRows, error: pastErr } = await fetchAllRows<{ id: string }>((from, to) =>
    supabase
      .from("transactions")
      .select("id")
      .eq("user_id", user.id)
      .ilike("payee", `%${escapeIlike(ruleValue)}%`)
      .neq("id", txId)
      .order("id", { ascending: true })
      .range(from, to),
  );
  // The rule itself is saved; a failed backfill just means no past rows got
  // the tag. Say so rather than pretend it worked.
  if (pastErr) {
    revalidatePath("/settings/rules");
    return { error: `Rule saved, but past transactions weren't tagged: ${pastErr.message}`, ruleId, added: [] };
  }
  const pastIds = (pastRows ?? []).map((r) => r.id);

  // Only link what's missing, so undo never removes a tag that was already there.
  const have = new Set<string>();
  const ID_CHUNK = 200;
  for (let i = 0; i < pastIds.length; i += ID_CHUNK) {
    const { data: links } = await supabase
      .from("transaction_tags")
      .select("transaction_id, tag_id")
      .in("transaction_id", pastIds.slice(i, i + ID_CHUNK))
      .in("tag_id", tags);
    for (const l of links ?? []) have.add(`${l.transaction_id}:${l.tag_id}`);
  }
  const missing: TagLink[] = [];
  for (const id of pastIds) {
    for (const tagId of tags) {
      if (!have.has(`${id}:${tagId}`)) missing.push({ transaction_id: id, tag_id: tagId });
    }
  }

  const added: TagLink[] = [];
  const ROW_CHUNK = 500;
  for (let i = 0; i < missing.length; i += ROW_CHUNK) {
    const slice = missing.slice(i, i + ROW_CHUNK);
    const { error } = await supabase
      .from("transaction_tags")
      .upsert(slice, { onConflict: "transaction_id,tag_id", ignoreDuplicates: true });
    if (!error) added.push(...slice);
  }

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { error: null, ruleId, added };
}

// Undo / "Remove" for saveQuickTagRule: delete the rule it created (if any)
// and take off exactly the tags it added to past transactions.
export async function undoQuickTagRule(
  ruleId: string | null,
  added: TagLink[],
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  if (ruleId) {
    const { error } = await supabase
      .from("transaction_rules")
      .delete()
      .eq("id", ruleId)
      .eq("user_id", user.id);
    if (error) return { error: error.message };
  }

  // transaction_tags has no user_id, so only touch transactions this user owns.
  const byTag = new Map<string, string[]>();
  for (const l of added) {
    const list = byTag.get(l.tag_id) ?? [];
    list.push(l.transaction_id);
    byTag.set(l.tag_id, list);
  }
  const CHUNK = 200;
  for (const [tagId, txIds] of byTag) {
    for (let i = 0; i < txIds.length; i += CHUNK) {
      const { data: owned } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", user.id)
        .in("id", txIds.slice(i, i + CHUNK));
      const ownedIds = (owned ?? []).map((r) => r.id as string);
      if (!ownedIds.length) continue;
      const { error } = await supabase
        .from("transaction_tags")
        .delete()
        .eq("tag_id", tagId)
        .in("transaction_id", ownedIds);
      if (error) return { error: error.message };
    }
  }

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { error: null };
}

/** A rule that sets this category would bring it straight back on the next
 *  import, so a category can't be deleted while one does. Returns the
 *  message to show, or null when it's free to go. */
async function rulesStillUsing(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, name: string): Promise<string | null> {
  const { count, error } = await supabase
    .from("transaction_rules")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("set_category", name);
  if (error) return `Couldn't check the rules: ${error.message}. Nothing was deleted.`;
  if (!count) return null;
  return `${count} rule${count === 1 ? "" : "s"} still set${count === 1 ? "s" : ""} "${name}", so it would come back on the next import. Change or delete ${count === 1 ? "that rule" : "those rules"} first (Settings > Rules). Nothing was deleted.`;
}

export async function deleteCategory(name: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await rulesStillUsing(supabase, user.id, name);
  if (blocked) return { error: blocked };

  // Each step is checked: before, a failed one still said "deleted", the row
  // left the list, and it was back (still on its transactions) after a reload.
  // Transactions first, so a failure leaves the category in place, not gone
  // from the list while transactions still carry it.
  const { error: txErr } = await supabase.from("transactions").update({ category: null }).eq("user_id", user.id).eq("category", name);
  if (txErr) return { error: `Couldn't take the category off its transactions: ${txErr.message}. Nothing was deleted.` };
  const { error: catErr } = await supabase.from("custom_categories").delete().eq("user_id", user.id).eq("name", name);
  if (catErr) return { error: `Its transactions are now uncategorized, but the category itself couldn't be removed: ${catErr.message}. Try again.` };

  // What pointed at it by name goes with it (Personal's own; Business budgets
  // use account names, not these): its budget line and place in the budget's
  // order, the "$ Income" mark, and the merchant guesses that would put it back.
  const leftovers = await Promise.all([
    supabase.from("budgets").delete().eq("user_id", user.id).neq("scope", "business").eq("category", name),
    supabase.from("budget_sort").delete().eq("user_id", user.id).neq("scope", "business").eq("category", name),
    supabase.from("income_categories").delete().eq("user_id", user.id).eq("name", name),
    supabase.from("merchant_categories").update({ personal_category: null }).eq("user_id", user.id).eq("personal_category", name),
  ]);
  const left = ["budget", "budget order", "income mark", "merchant guesses"].filter((_, i) => leftovers[i].error);

  revalidatePath("/settings/categories");
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/budget");
  if (left.length) return { error: `Category deleted, but its ${left.join(", ")} couldn't be cleared. Delete again to retry.` };
  return { error: null };
}

export async function addCustomCategory(name: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!name.trim()) return { error: "Name cannot be empty." };

  const { error } = await supabase
    .from("custom_categories")
    .insert({ user_id: user.id, name: name.trim() });

  if (error) {
    if (error.code === "23505") return { error: "Category already exists." };
    return { error: error.message };
  }
  revalidatePath("/settings/categories");
  return { error: null };
}

// A bulk action over a few hundred rows can't put every id into one request:
// past about 300 ids the address is too long and the request fails (the
// list loads up to 1,000 rows, and "Select all" takes them all). Run it 200
// ids at a time. Reads are joined up; a write stops at the first error.
const ID_CHUNK = 200;
async function selectByIds<T>(
  ids: string[],
  run: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await run(ids.slice(i, i + ID_CHUNK));
    if (error) return { data: out, error };
    out.push(...(data ?? []));
  }
  return { data: out, error: null };
}
async function writeByIds(
  ids: string[],
  run: (chunk: string[]) => PromiseLike<{ error: { message: string } | null }>,
): Promise<{ error: { message: string } | null }> {
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { error } = await run(ids.slice(i, i + ID_CHUNK));
    if (error) return { error };
  }
  return { error: null };
}

export async function bulkUpdateCategory(ids: string[], category: string): Promise<{ error: string | null }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const self = await findSelfTransferRows(supabase, user.id, ids, category);
  if (self.length) return { error: selfTransferMessage(self, ids.length) };

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").update({ category, category_source: category ? "human" : null }).in("id", chunk).eq("user_id", user.id),
  );

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  return { error: null };
}

// Bulk include/exclude from budget. exclusion=false → include (count it);
// exclusion=true → exclude. Quick fix for transactions wrongly excluded.
export async function bulkSetExclusion(ids: string[], exclusion: boolean): Promise<{ error: string | null }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").update({ exclusion }).in("id", chunk).eq("user_id", user.id),
  );

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  return { error: null };
}

// Bulk category change that captures each row's prior category first, so the
// caller can offer an Undo that restores every row to what it was (rows may
// have started in different categories).
export async function bulkUpdateCategoryWithUndo(
  ids: string[],
  category: string,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const self = await findSelfTransferRows(supabase, user.id, ids, category);
  if (self.length) return { error: selfTransferMessage(self, ids.length) };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, category").in("id", chunk).eq("user_id", user.id),
  );

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").update({ category, category_source: category ? "human" : null }).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  const prior = (priorRows ?? []).map((r) => ({
    id: r.id as string,
    fields: { category: (r.category as string | null) ?? null } as TxUpdate,
  }));
  return { error: null, prior };
}

// Bulk include/exclude that captures each row's prior exclusion flag first, so
// the Undo restores every row's original state.
export async function bulkSetExclusionWithUndo(
  ids: string[],
  exclusion: boolean,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, exclusion").in("id", chunk).eq("user_id", user.id),
  );

  // Only act on rows whose flag actually changes, so a repeat click on a stale
  // selection can't record a no-op Undo that overwrites the real one (see the
  // note in bulkSetReviewedWithUndo).
  const changedRows = (priorRows ?? []).filter((r) => !!r.exclusion !== exclusion);
  if (!changedRows.length) return { error: null };
  const changedIds = changedRows.map((r) => r.id as string);

  const { error } = await writeByIds(changedIds, (chunk) =>
    supabase.from("transactions").update({ exclusion }).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  const prior = changedRows.map((r) => ({
    id: r.id as string,
    fields: { exclusion: !!r.exclusion } as TxUpdate,
  }));
  return { error: null, prior };
}

// Bulk twin of setBusinessRelated (the "B" button on a row). Same triage
// marker, nothing booked to the business — just tags/untags the whole
// selection so a pass over many rows doesn't mean one click each.
export async function bulkSetBusinessRelatedWithUndo(
  ids: string[],
  next: boolean,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, business_related").in("id", chunk).eq("user_id", user.id),
  );

  // Only touch rows that actually change, so a repeat click can't record a
  // no-op Undo over the real one (same guard as bulkSetExclusionWithUndo).
  const changedRows = (priorRows ?? []).filter((r) => !!r.business_related !== next);
  if (!changedRows.length) return { error: null };
  const changedIds = changedRows.map((r) => r.id as string);

  const { error } = await writeByIds(changedIds, (chunk) =>
    supabase.from("transactions").update({ business_related: next }).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  const prior = changedRows.map((r) => ({
    id: r.id as string,
    fields: { business_related: !!r.business_related } as TxUpdate,
  }));
  return { error: null, prior };
}

// Bulk set reviewed / unreviewed with undo support.
export async function bulkSetReviewedWithUndo(
  ids: string[],
  reviewed: boolean,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, reviewed, reviewed_at").in("id", chunk).eq("user_id", user.id),
  );

  // Only act on rows that actually change. Marking an already-reviewed row
  // reviewed again is a no-op, but if we still captured its "prior" state
  // (reviewed=true) and recorded an Undo for it, a second click on a stale
  // selection would overwrite the *real* Undo entry with one that restores
  // reviewed=true — so pressing Undo would appear to do nothing. Filtering to
  // genuinely-changed rows keeps the first action's Undo intact and means a
  // repeat click returns no `prior` (the caller then records no Undo).
  const changedRows = (priorRows ?? []).filter((r) => !!r.reviewed !== reviewed);
  if (!changedRows.length) return { error: null };
  const changedIds = changedRows.map((r) => r.id as string);

  const now = new Date().toISOString();
  const { error } = await writeByIds(changedIds, (chunk) =>
    supabase.from("transactions").update({ reviewed, reviewed_at: reviewed ? now : null }).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  const prior = changedRows.map((r) => ({
    id: r.id as string,
    // Restore reviewed_at alongside reviewed — dropping it left rows with
    // reviewed=false but a stale timestamp after Undo (the exact drift the
    // list page filters have to work around).
    fields: {
      reviewed: !!r.reviewed,
      reviewed_at: (r.reviewed_at as string | null) ?? null,
    } as TxUpdate,
  }));
  return { error: null, prior };
}

// Bulk set category confidence with undo support. Passing null clears it back
// to "not yet assessed".
export async function bulkSetConfidenceWithUndo(
  ids: string[],
  confidence: "high" | "medium" | "low" | null,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, confidence").in("id", chunk).eq("user_id", user.id),
  );

  // Only act on rows that actually change (same reasoning as the reviewed
  // note above — a repeat click must not clobber the first action's Undo).
  const changedRows = (priorRows ?? []).filter((r) => (r.confidence ?? null) !== confidence);
  if (!changedRows.length) return { error: null };
  const changedIds = changedRows.map((r) => r.id as string);

  const { error } = await writeByIds(changedIds, (chunk) =>
    supabase.from("transactions").update({ confidence }).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  const prior = changedRows.map((r) => ({
    id: r.id as string,
    fields: { confidence: (r.confidence ?? null) as "high" | "medium" | "low" | null } as TxUpdate,
  }));
  return { error: null, prior };
}

// Combined bulk update: category + reviewed flag in one operation.
export async function bulkUpdateCategoryAndReviewedWithUndo(
  ids: string[],
  category: string,
  reviewed?: boolean,
): Promise<{ error: string | null; prior?: { id: string; fields: TxUpdate }[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const self = await findSelfTransferRows(supabase, user.id, ids, category);
  if (self.length) return { error: selfTransferMessage(self, ids.length) };

  const { data: priorRows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("id, category, reviewed, reviewed_at").in("id", chunk).eq("user_id", user.id),
  );

  const updatePayload: Record<string, unknown> = { category, category_source: category ? "human" : null };
  if (reviewed !== undefined) {
    updatePayload.reviewed = reviewed;
    updatePayload.reviewed_at = reviewed ? new Date().toISOString() : null;
  }

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").update(updatePayload).in("id", chunk).eq("user_id", user.id),
  );
  if (error) return { error: error.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  const prior = (priorRows ?? []).map((r) => {
    const fields: TxUpdate = { category: (r.category as string | null) ?? null };
    if (reviewed !== undefined) {
      fields.reviewed = !!r.reviewed;
      fields.reviewed_at = (r.reviewed_at as string | null) ?? null;
    }
    return { id: r.id as string, fields };
  });
  return { error: null, prior };
}

// Bulk delete that captures the full row snapshots first, so the caller can
// offer an Undo that re-inserts every deleted row (see restoreTransactions).
export async function bulkDeleteTransactionsWithUndo(
  ids: string[],
): Promise<{ error: string | null; snapshots?: TxSnapshot[] }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await deleteBlocker(supabase, user.id, ids);
  if (blocked) return { error: blocked };

  const { data: rows } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("*").in("id", chunk).eq("user_id", user.id),
  );

  const affectedAccountIds = [
    ...new Set(
      (rows ?? [])
        .map((p) => p.plaid_account_id as string | null)
        .filter((v): v is string => !!v),
    ),
  ];

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").delete().in("id", chunk).eq("user_id", user.id),
  );

  if (error) return { error: error.message };
  for (const acctId of affectedAccountIds) {
    await recomputeManualAccountBalance(supabase, user.id, acctId);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null, snapshots: (rows ?? []) as TxSnapshot[] };
}

export async function bulkDeleteTransactions(ids: string[]): Promise<{ error: string | null }> {
  if (!ids.length) return { error: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await deleteBlocker(supabase, user.id, ids);
  if (blocked) return { error: blocked };

  // Capture distinct accounts touched so manual balances can be recomputed
  // after the delete lands.
  const { data: priors } = await selectByIds(ids, (chunk) =>
    supabase.from("transactions").select("plaid_account_id").in("id", chunk).eq("user_id", user.id),
  );
  const affectedAccountIds = [
    ...new Set(
      (priors ?? [])
        .map((p) => p.plaid_account_id as string | null)
        .filter((v): v is string => !!v),
    ),
  ];

  const { error } = await writeByIds(ids, (chunk) =>
    supabase.from("transactions").delete().in("id", chunk).eq("user_id", user.id),
  );

  if (error) return { error: error.message };
  for (const acctId of affectedAccountIds) {
    await recomputeManualAccountBalance(supabase, user.id, acctId);
  }
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/global");
  return { error: null };
}

export async function deleteCustomCategory(name: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const blocked = await rulesStillUsing(supabase, user.id, name);
  if (blocked) return { error: blocked };

  const { error } = await supabase
    .from("custom_categories")
    .delete()
    .eq("user_id", user.id)
    .eq("name", name);

  if (error) return { error: error.message };
  revalidatePath("/settings/categories");
  return { error: null };
}

export async function saveCategoryBucketOrder(buckets: string[]) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("category_bucket_order")
    .upsert({ user_id: user.id, bucket_order: buckets });

  if (error) return { error: error.message };
  return { error: null };
}

// ─── Refund Tracker ───────────────────────────────────────────────────────────

export type RefundTracker = {
  id: string;
  transaction_id: string;
  expected_date: string;
  expected_amount: number | null;
  notes: string | null;
  status: "pending" | "received" | "cancelled";
  created_at: string;
  received_at: string | null;
};

export async function upsertRefundTracker(
  txId: string,
  data: { expectedDate: string; expectedAmount?: number | null; notes?: string | null },
): Promise<{ error: string | null; tracker: RefundTracker | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in.", tracker: null };

  const { data: tracker, error } = await supabase
    .from("refund_trackers")
    .upsert(
      {
        user_id: user.id,
        transaction_id: txId,
        expected_date: data.expectedDate,
        expected_amount: data.expectedAmount ?? null,
        notes: data.notes?.trim() || null,
        status: "pending",
        received_at: null,
      },
      { onConflict: "user_id,transaction_id" },
    )
    .select()
    .single();

  if (error) return { error: error.message, tracker: null };
  revalidatePath("/personal/transactions");
  return { error: null, tracker: tracker as RefundTracker };
}

export async function markRefundReceived(
  trackerId: string,
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("refund_trackers")
    .update({ status: "received", received_at: new Date().toISOString() })
    .eq("id", trackerId)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  return { error: null };
}

export async function setIncomeCategory(name: string, isIncome: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  if (isIncome) {
    const { error } = await supabase
      .from("income_categories")
      .upsert({ user_id: user.id, name });
    if (error) return { error: error.message };
  } else {
    const { error } = await supabase
      .from("income_categories")
      .delete()
      .eq("user_id", user.id)
      .eq("name", name);
    if (error) return { error: error.message };
  }

  revalidatePath("/settings/categories");
  revalidatePath("/personal");
  return { error: null };
}

export async function deleteRefundTracker(
  trackerId: string,
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("refund_trackers")
    .delete()
    .eq("id", trackerId)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath("/personal/transactions");
  return { error: null };
}

export async function upsertAutoExcludeRule(
  payeeRaw: string,
  scope: "personal" | "business",
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const payeeKey = normalizePayee(payeeRaw);
  if (!payeeKey) return { error: "Cannot create rule — no payee." };
  const { error } = await supabase
    .from("auto_exclude_rules")
    .upsert({ user_id: user.id, payee_key: payeeKey, scope }, { onConflict: "user_id,payee_key,scope" });
  if (error) return { error: error.message };
  return { error: null };
}

export async function deleteAutoExcludeRule(
  payeeRaw: string,
  scope: "personal" | "business",
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const payeeKey = normalizePayee(payeeRaw);
  if (!payeeKey) return { error: "No payee." };
  const { error } = await supabase
    .from("auto_exclude_rules")
    .delete()
    .eq("user_id", user.id)
    .eq("payee_key", payeeKey)
    .eq("scope", scope);
  if (error) return { error: error.message };
  return { error: null };
}

// ── Receipt / Invoice attachment ───────────────────────────────────────────

export type ReceiptRecord = {
  id: string;
  vendor_name: string | null;
  amount: number | null;
  invoice_date: string | null;
  invoice_number: string | null;
  file_name: string | null;
  file_path: string | null;
  status: string | null;
  source: "email" | "upload";
};

export async function getReceiptsForTransaction(txId: string): Promise<{ receipts: ReceiptRecord[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { receipts: [] };

  const { data } = await supabase
    .from("vendor_invoice_uploads")
    .select("id, vendor_name, amount, invoice_date, invoice_number, email_subject, raw_email_text, status, email_from")
    .eq("user_id", user.id)
    .eq("matched_transaction_id", txId);

  return {
    receipts: (data ?? []).map((r) => ({
      id: r.id as string,
      vendor_name: r.vendor_name as string | null,
      amount: r.amount as number | null,
      invoice_date: r.invoice_date as string | null,
      invoice_number: r.invoice_number as string | null,
      file_name: r.email_subject as string | null,
      file_path: r.raw_email_text as string | null,
      status: r.status as string | null,
      source: (r.email_from as string) === "__upload__" ? "upload" : "email",
    })),
  };
}

export async function attachReceiptToTransaction(
  invoiceId: string,
  txId: string,
  txSide: "personal" | "business",
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: receipt } = await supabase
    .from("vendor_invoice_uploads")
    .select("raw_email_text")
    .eq("id", invoiceId)
    .eq("user_id", user.id)
    .single();

  if (!receipt) return { error: "Receipt not found." };

  await supabase
    .from("vendor_invoice_uploads")
    .update({ matched_transaction_id: txId, status: "matched" })
    .eq("id", invoiceId)
    .eq("user_id", user.id);

  const filePath = receipt.raw_email_text as string;
  const txTable = txSide === "business" ? "business_transactions" : "transactions";
  await supabase
    .from(txTable)
    .update({ receipt_url: filePath })
    .eq("id", txId)
    .eq("user_id", user.id);

  revalidatePath("/personal/transactions");
  revalidatePath("/business/bank-feed");
  revalidatePath("/invoices");
  return {};
}

export async function detachReceiptFromTransaction(
  invoiceId: string,
  txId: string,
  txSide: "personal" | "business",
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  await supabase
    .from("vendor_invoice_uploads")
    .update({ matched_transaction_id: null, status: "pending" })
    .eq("id", invoiceId)
    .eq("user_id", user.id);

  const txTable = txSide === "business" ? "business_transactions" : "transactions";
  await supabase
    .from(txTable)
    .update({ receipt_url: null })
    .eq("id", txId)
    .eq("user_id", user.id);

  revalidatePath("/personal/transactions");
  revalidatePath("/business/bank-feed");
  revalidatePath("/invoices");
  return {};
}

export async function getReceiptSignedUrl(filePath: string): Promise<{ url: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { url: null };
  // filePath is caller-supplied and the signer below runs as service-role, so
  // any path in the bucket could be signed. Confirm it belongs to one of this
  // user's own uploads first (the storage path is kept in raw_email_text).
  const { data: owned } = await supabase
    .from("vendor_invoice_uploads")
    .select("id")
    .eq("user_id", user.id)
    .eq("raw_email_text", filePath)
    .limit(1);
  if (!owned || owned.length === 0) return { url: null };
  const service = createServiceClient();
  const { data } = await service.storage.from("invoice-files").createSignedUrl(filePath, 3600);
  return { url: data?.signedUrl ?? null };
}

export async function getAllReceipts(): Promise<{ receipts: (ReceiptRecord & { matched_transaction_id: string | null; created_at: string | null })[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { receipts: [] };

  const { data } = await supabase
    .from("vendor_invoice_uploads")
    .select("id, vendor_name, amount, invoice_date, invoice_number, email_subject, raw_email_text, status, email_from, matched_transaction_id, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return {
    receipts: (data ?? []).map((r) => ({
      id: r.id as string,
      vendor_name: r.vendor_name as string | null,
      amount: r.amount as number | null,
      invoice_date: r.invoice_date as string | null,
      invoice_number: r.invoice_number as string | null,
      file_name: r.email_subject as string | null,
      file_path: r.raw_email_text as string | null,
      status: r.status as string | null,
      source: (r.email_from as string) === "__upload__" ? "upload" : "email",
      matched_transaction_id: r.matched_transaction_id as string | null,
      created_at: r.created_at as string | null,
    })),
  };
}

export async function dismissReceipt(invoiceId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // "rejected" is the schema's value for a user dismissal — vendor_invoice_uploads
  // CHECKs status IN (pending, matched, approved, rejected), so writing
  // "dismissed" was rejected by Postgres and the discarded error made the
  // dismissal look like it worked until the next reload.
  const { error: dismissErr } = await supabase
    .from("vendor_invoice_uploads")
    .update({ status: "rejected" })
    .eq("id", invoiceId)
    .eq("user_id", user.id);
  if (dismissErr) return { error: dismissErr.message };

  revalidatePath("/invoices");
  return {};
}

// ──────────────────────────────────────────────────────────────────────────
// Send a personal transaction to the BUSINESS side.
//
// Chris pays a business expense on a personal card. The charge stays on the
// personal side (it's really on that card), but the business P&L needs it.
// This mirrors the charge into the business books as a journal entry:
//
//   Charge (personal amount < 0):  Dr <expense category> / Cr Due to Chris
//   Refund (personal amount > 0):  Dr Due to Chris       / Cr <expense category>
//
// "Due to Chris" = the liability tracking what the business owes Chris back.
// We credit the consolidated "Chris Personal Loan to Business" sub so the whole
// reimbursable balance lives in one place (same account the loan-interest
// journal entries use). The personal row is re-tagged "Boxing RX:<category>"
// so Chris can see at a glance it was mirrored, and marked reviewed — once a
// charge is mirrored it only needs review on the business side, so leaving it
// in the personal queue is noise. Undo flips it back to un-reviewed.
// ──────────────────────────────────────────────────────────────────────────

export type BusinessCategoryOpt = {
  id: string;
  path: string;
  classification: string;
};

// Business accounts a personal charge can be booked to, for the picker.
export async function getBusinessCategories(): Promise<BusinessCategoryOpt[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  return loadBusinessCategories(supabase, user.id);
}

// The consolidated "Chris Personal Loan to Business" liability every mirror
// credits. It is on the other side of every Send to Business entry, so the
// "most used" tally has to skip it or it would win every time.
const DUE_TO_CHRIS_ID = "45769a98-24f0-4af3-b0af-f72a80149e75";

/**
 * Shortcuts for the Send to Business picker: the handful of categories Chris
 * actually reaches for, plus a guess for THIS charge based on where the same
 * merchant went last time. Purely advisory — the full list is still below.
 */
export type BusinessCategoryHints = {
  /** Business account ids, most-used first (max 5). */
  top: string[];
  /** Business account id guessed from the payee, or null. */
  suggested: string | null;
  /** Plain-words explanation of the guess, e.g. `Venmo went here 4× before`. */
  suggestedReason: string | null;
};

// Bank feeds bury the merchant in noise ("VENMO DES:PAYMENT ID:1038… INDN:CHRIS
// MASSENZIO CO"). Strip the plumbing words and the digits so two rows from the
// same merchant compare equal.
const MERCHANT_NOISE =
  /\b(des|indn|id|co|ind|ppd|ccd|web|arc|tel|ach|pmt|payment|purchase|debit|credit|card|pos|recur|autopay|xxxx|ref)\b/g;

function merchantKey(raw: string | null | undefined): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\d+/g, " ")
    .replace(MERCHANT_NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type HintLine = { account_id: string | null; classification: string | null };
type HintRow = { name: string | null; business_transaction_lines: HintLine[] | null };

function tallyMirrorLines(rows: HintRow[], into: Map<string, number>) {
  for (const r of rows) {
    for (const l of r.business_transaction_lines ?? []) {
      if (!l.account_id || l.account_id === DUE_TO_CHRIS_ID) continue;
      into.set(l.account_id, (into.get(l.account_id) ?? 0) + 1);
    }
  }
}

export async function getBusinessCategoryHints(
  txId: string,
): Promise<BusinessCategoryHints> {
  const empty: BusinessCategoryHints = { top: [], suggested: null, suggestedReason: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return empty;

  const { data: tx } = await supabase
    .from("transactions")
    .select("payee")
    .eq("id", txId)
    .eq("user_id", user.id)
    .maybeSingle();

  const svc = createServiceClient();
  const lineSelect =
    "name, business_transaction_lines(account_id, classification)";

  // Past mirrors are the closest thing to "categories I send to the business",
  // so they drive both the top list and the guess.
  const { data: mirrors } = await svc
    .from("business_transactions")
    .select(lineSelect)
    .eq("user_id", user.id)
    .like("source_hash", "personal-to-biz:%")
    .order("date", { ascending: false })
    .limit(600);

  const mirrorRows = (mirrors ?? []) as unknown as HintRow[];
  const counts = new Map<string, number>();
  tallyMirrorLines(mirrorRows, counts);

  // Not enough history yet — top the list up from the business books at large,
  // counting only real spend categories so the offsetting sides stay out.
  if (counts.size < 5) {
    const { data: recent } = await svc
      .from("business_transactions")
      .select(lineSelect)
      .eq("user_id", user.id)
      .order("date", { ascending: false })
      .limit(1200);
    for (const r of ((recent ?? []) as unknown as HintRow[])) {
      for (const l of r.business_transaction_lines ?? []) {
        if (!l.account_id || l.account_id === DUE_TO_CHRIS_ID) continue;
        if (!["expense", "cogs", "other_expense"].includes(String(l.classification))) continue;
        // Half a point so a genuine mirror always outranks generic book usage.
        counts.set(l.account_id, (counts.get(l.account_id) ?? 0) + 0.5);
      }
    }
  }

  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => id);

  // Guess: same merchant, same category as last time.
  const key = merchantKey(tx?.payee);
  let suggested: string | null = null;
  let suggestedReason: string | null = null;
  if (key.length >= 3) {
    const matches = mirrorRows.filter((r) => {
      const other = merchantKey(r.name);
      return other.length >= 3 && (other.includes(key) || key.includes(other));
    });
    const byMerchant = new Map<string, number>();
    tallyMirrorLines(matches, byMerchant);
    const best = [...byMerchant.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) {
      suggested = best[0];
      const label = (tx?.payee ?? "").trim().slice(0, 28) || "This merchant";
      suggestedReason =
        best[1] > 1
          ? `${label} went here ${best[1]} times before`
          : `${label} went here last time`;
    }
  }

  return { top, suggested, suggestedReason };
}

/**
 * Of the given business entries, which ones actually book an EXPENSE in the
 * direction we are about to book one?
 *
 * Amount + date alone cannot tell a charge from its opposite. On 2026-08-03 a
 * $100 Anthropic charge on Chris's Quicksilver was blocked by a $100 business
 * bank Deposit ("CHRISTOPHER MASSENZIO" — a Zelle "Loan to biz" the same day):
 * Dr Bank / Cr Due to Chris, which touches no expense account at all and never
 * showed up in August expenses. Two unrelated $100 events on one day, not a
 * duplicate. Same trap as the netting Indeed pair found 2026-07-28.
 *
 * A real duplicate has to hit an expense account the same way the new entry
 * would: a charge debits it, a refund credits it.
 */
async function filterToExpenseHits(
  svc: ReturnType<typeof createServiceClient>,
  userId: string,
  txIds: string[],
  isRefund: boolean,
): Promise<Set<string>> {
  const hits = new Set<string>();
  if (!txIds.length) return hits;
  // 200 ids at a time and paged: one long id list used to run past the
  // 1,000-row cap (each entry has 2+ lines) or fail outright, and a failed
  // read looked the same as "no duplicates". A failed read now throws, so the
  // caller refuses to send instead of skipping the check.
  type LineRow = { transaction_id: string; account_id: string; debit: number | null; credit: number | null };
  const lines: LineRow[] = [];
  for (let i = 0; i < txIds.length; i += 200) {
    const chunk = txIds.slice(i, i + 200);
    const { data, error } = await fetchAllRows<LineRow>((from, to) =>
      svc
        .from("business_transaction_lines")
        .select("transaction_id, account_id, debit, credit")
        .eq("user_id", userId)
        .in("transaction_id", chunk)
        .order("id")
        .range(from, to),
    );
    if (error) throw new Error(`Couldn't check the business books for doubles: ${error.message}`);
    lines.push(...data);
  }
  if (!lines.length) return hits;

  const accountIds = Array.from(new Set(lines.map((l) => String(l.account_id))));
  const isExpenseAcct = new Set<string>();
  for (let i = 0; i < accountIds.length; i += 200) {
    const { data: accts, error } = await svc
      .from("business_accounts")
      .select("id, classification")
      .eq("user_id", userId)
      .in("id", accountIds.slice(i, i + 200));
    if (error) throw new Error(`Couldn't check the business books for doubles: ${error.message}`);
    // `other_expense` (interest, fees) is still an expense for double-count purposes.
    for (const a of accts ?? []) {
      if (a.classification === "expense" || a.classification === "other_expense") isExpenseAcct.add(String(a.id));
    }
  }

  for (const l of lines) {
    if (!isExpenseAcct.has(String(l.account_id))) continue;
    const moved = isRefund ? Number(l.credit ?? 0) : Number(l.debit ?? 0);
    if (moved > 0) hits.add(String(l.transaction_id));
  }
  return hits;
}

/**
 * Guard against booking a charge the business books already hold from a
 * DIFFERENT import path (QuickBooks `qbo:api:*`, Simplifi `owner_paid:*`, an
 * earlier `personal-to-biz:*`, or the bank feed).
 *
 * The `source_hash` idempotency check below only answers "was THIS personal row
 * sent before?" — it can't see the same underlying charge that arrived through
 * another importer. That gap double-credited Due to Chris by $16,081 across 53
 * transactions (found 2026-07-27), so match on date + amount as well.
 *
 * Same-day repeat charges are real (two Facebook ad debits, two deposits), so
 * this reports rather than silently drops: callers surface it and can override.
 */
async function findExistingBizCharge(
  svc: ReturnType<typeof createServiceClient>,
  userId: string,
  date: string,
  amount: number,
  selfHash: string,
  isRefund: boolean,
): Promise<{ id: string; name: string | null; source_hash: string | null } | null> {
  // Import sources drift the date by a day or two (e.g. a Capital One
  // migration row books the day after the real Quicksilver-reconciled
  // charge) — an exact-date match silently missed those and let 18 charges
  // get double-booked (fixed 2026-08-02). Widen to a ±3 day window, same
  // tolerance used elsewhere for cross-source date drift.
  const { data, error } = await svc
    .from("business_transactions")
    .select("id, name, source_hash")
    .eq("user_id", userId)
    .gte("date", addDaysISO(date, -3))
    .lte("date", addDaysISO(date, 3))
    .eq("amount", amount)
    .limit(20);
  if (error) throw new Error(`Couldn't check the business books for doubles: ${error.message}`);
  const candidates = (data ?? []).filter((r) => String(r.source_hash ?? "") !== selfHash);
  if (!candidates.length) return null;

  // Only an entry that books the expense the same direction can be a double-count.
  const expenseHits = await filterToExpenseHits(
    svc,
    userId,
    candidates.map((r) => String(r.id)),
    isRefund,
  );
  const hit = candidates.find((r) => expenseHits.has(String(r.id)));
  return hit ? (hit as { id: string; name: string | null; source_hash: string | null }) : null;
}

function describeBizSource(sourceHash: string | null): string {
  const h = String(sourceHash ?? "");
  if (h.startsWith("qbo:api")) return "a QuickBooks import";
  if (h.startsWith("owner_paid:simplifi")) return "a Simplifi import";
  // Never just "an earlier Send to Business" — this row is NOT the one that was
  // sent (that check already ran and passed), so the bare phrasing reads as
  // "you already sent this" while the row shows no → B badge. The match is
  // always some OTHER personal row, and that row is often one deleted in a
  // duplicate cleanup, leaving the mirror orphaned. Say so.
  if (h.startsWith("personal-to-biz")) return "a Send to Business on a different personal row";
  if (h.startsWith("bankfeed")) return "the business bank feed";
  return "an existing business entry";
}

export async function sendPersonalToBusiness(
  txId: string,
  categoryAccountId: string,
  opts?: { allowDuplicate?: boolean },
): Promise<{ error: string | null; duplicateWarning?: string; category?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // Use the service client for the business-side writes — the business books
  // live under the same user_id but RLS policies differ per side.
  const svc = createServiceClient();

  // 1. Load the personal transaction.
  const { data: tx } = await supabase
    .from("transactions")
    .select("id,date,payee,category,amount,account")
    .eq("id", txId)
    .eq("user_id", user.id)
    .single();
  if (!tx) return { error: "Transaction not found." };

  const amount = Math.abs(Number(tx.amount));
  if (!amount) return { error: "Transaction amount is zero — nothing to send." };
  const isRefund = Number(tx.amount) > 0;

  // 2. Resolve the expense category account.
  const { data: cat } = await svc
    .from("business_accounts")
    .select("id, path, classification")
    .eq("id", categoryAccountId)
    .eq("user_id", user.id)
    .single();
  if (!cat) return { error: "Business category not found." };

  // 3. Resolve the "Due to Chris" credit account (consolidated loan sub).
  let { data: due } = await svc
    .from("business_accounts")
    .select("id, path, classification")
    .eq("id", DUE_TO_CHRIS_ID)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!due) {
    // Fallback: find any "Due to Chris … Personal Loan to Business" liability.
    const { data: alt } = await svc
      .from("business_accounts")
      .select("id, path, classification")
      .eq("user_id", user.id)
      .eq("classification", "liability")
      .ilike("path", "%personal loan to business%")
      .limit(1)
      .maybeSingle();
    due = alt;
  }
  if (!due) return { error: "Could not find the 'Due to Chris' account." };

  // 4. Idempotency — one business entry per personal row.
  const source_hash = `personal-to-biz:${txId}`;
  const { data: existing } = await svc
    .from("business_transactions")
    .select("id")
    .eq("user_id", user.id)
    .eq("source_hash", source_hash)
    .maybeSingle();
  if (existing) return { error: "This transaction was already sent to the business side." };

  // 4b. Cross-source duplicate guard — the same charge may already be booked
  //     from QuickBooks/Simplifi/the bank feed under a different source_hash.
  if (!opts?.allowDuplicate) {
    let dupe: Awaited<ReturnType<typeof findExistingBizCharge>>;
    try {
      dupe = await findExistingBizCharge(svc, user.id, tx.date, amount, source_hash, isRefund);
    } catch (e) {
      return { error: `${e instanceof Error ? e.message : String(e)}. Nothing was sent.` };
    }
    if (dupe) {
      return {
        error:
          `The business books already have a ${amount.toLocaleString("en-US", { style: "currency", currency: "USD" })} ` +
          `entry dated ${tx.date}${dupe.name ? ` ("${dupe.name}")` : ""} from ${describeBizSource(dupe.source_hash)}. ` +
          `Sending this would credit Due to Chris twice. Send anyway only if it is genuinely a separate charge.`,
        duplicateWarning: dupe.id,
      };
    }
  }

  const leaf = cat.path.includes(":") ? cat.path.split(":").pop()!.trim() : cat.path;
  const name = tx.payee || cat.path;
  // Name the actual card/bank the personal charge was paid on, so the business
  // memo shows the funding source (falls back to a generic label when unknown).
  const paidOn = (tx.account && String(tx.account).trim()) || "personal card";
  const memo = `Paid on ${paidOn} by Chris (${tx.date}). Mirrored to business P&L; offset to Due to Chris. Personal txn ${txId}.`;

  // 5. Create the business header.
  const { data: bizTx, error: e1 } = await svc
    .from("business_transactions")
    .insert({
      user_id: user.id,
      date: tx.date,
      type: isRefund ? "Deposit" : "Expense",
      name,
      memo,
      amount,
      source_hash,
      is_manual: true,
      reviewed: false,
    })
    .select("id")
    .single();
  if (e1 || !bizTx) return { error: e1?.message ?? "Could not create business entry." };

  // 6. Create the two balanced lines.
  //    Charge:  Dr expense / Cr Due to Chris
  //    Refund:  Dr Due to Chris / Cr expense
  const expenseLine = {
    transaction_id: bizTx.id,
    user_id: user.id,
    account_id: cat.id,
    account_path: cat.path,
    classification: cat.classification,
    memo,
    debit: isRefund ? 0 : amount,
    credit: isRefund ? amount : 0,
    line_order: 0,
  };
  const dueLine = {
    transaction_id: bizTx.id,
    user_id: user.id,
    account_id: due.id,
    account_path: due.path,
    classification: due.classification,
    memo,
    debit: isRefund ? amount : 0,
    credit: isRefund ? 0 : amount,
    line_order: 1,
  };
  const { error: e2 } = await svc
    .from("business_transaction_lines")
    .insert([expenseLine, dueLine]);
  if (e2) {
    await svc.from("business_transactions").delete().eq("id", bizTx.id);
    return { error: e2.message };
  }

  // 7. Re-tag the personal row "Boxing RX:<category>" and mark it reviewed —
  //    the business mirror is the copy that still needs eyes.
  const newCategory = `Boxing RX:${leaf}`;
  await supabase
    .from("transactions")
    .update({
      category: newCategory,
      category_source: "human",
      reviewed: true,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", txId)
    .eq("user_id", user.id);

  // Make sure the new category is a known personal category.
  await supabase
    .from("custom_categories")
    .insert({ user_id: user.id, name: newCategory })
    .select()
    .maybeSingle(); // ignore duplicate errors silently

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  revalidatePath("/business/transactions");
  revalidatePath("/business");
  // Hand the new tag back so an open detail popup can adopt it — otherwise its
  // stale category field writes the personal category back on Save.
  return { error: null, category: newCategory };
}

// Bulk "Send to Business" — apply ONE business category to every selected
// personal row. Since every row shares the same category and the same
// "Due to Chris" offset, the auth check and account lookups happen ONCE and
// the reads/writes run in batches, then a single revalidate at the end. The
// old per-row loop (auth + ~9 round-trips + 5 revalidatePath per id) made a
// 150-row send look frozen; this does the same work in a handful of queries.
export async function bulkSendPersonalToBusiness(
  txIds: string[],
  categoryAccountId: string,
  opts?: { allowDuplicates?: boolean },
): Promise<{
  error: string | null;
  sent: number;
  skipped: number;
  sentIds: string[];
  duplicatesSkipped?: number;
  /**
   * Rows skipped because THIS row already has its own business mirror. Reported
   * separately from `duplicatesSkipped` (a date+amount match booked from some
   * other source) so the UI never tells you "already sent" about a row that
   * shows no → B badge.
   */
  alreadySentSkipped?: number;
}> {
  if (txIds.length === 0) return { error: null, sent: 0, skipped: 0, sentIds: [] };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in.", sent: 0, skipped: 0, sentIds: [] };
  const svc = createServiceClient();

  // Resolve the shared expense category and the "Due to Chris" offset ONCE.
  const { data: cat } = await svc
    .from("business_accounts")
    .select("id, path, classification")
    .eq("id", categoryAccountId)
    .eq("user_id", user.id)
    .single();
  if (!cat) return { error: "Business category not found.", sent: 0, skipped: 0, sentIds: [] };

  const DUE_TO_CHRIS_ID = "45769a98-24f0-4af3-b0af-f72a80149e75";
  let { data: due } = await svc
    .from("business_accounts")
    .select("id, path, classification")
    .eq("id", DUE_TO_CHRIS_ID)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!due) {
    const { data: alt } = await svc
      .from("business_accounts")
      .select("id, path, classification")
      .eq("user_id", user.id)
      .eq("classification", "liability")
      .ilike("path", "%personal loan to business%")
      .limit(1)
      .maybeSingle();
    due = alt;
  }
  if (!due) return { error: "Could not find the 'Due to Chris' account.", sent: 0, skipped: 0, sentIds: [] };

  const leaf = cat.path.includes(":") ? cat.path.split(":").pop()!.trim() : cat.path;
  const newCategory = `Boxing RX:${leaf}`;

  // Load the selected personal rows, 200 ids at a time: one id list for a
  // few hundred rows makes a request address too long, and it fails.
  const txns: { id: string; date: string; payee: string | null; amount: number; account: string | null }[] = [];
  for (let i = 0; i < txIds.length; i += 200) {
    const { data, error: loadErr } = await supabase
      .from("transactions")
      .select("id,date,payee,amount,account")
      .in("id", txIds.slice(i, i + 200))
      .eq("user_id", user.id);
    if (loadErr) return { error: loadErr.message, sent: 0, skipped: 0, sentIds: [] };
    txns.push(...(data ?? []));
  }

  // Find which rows already have a business mirror, in one query, so we skip
  // them instead of double-booking.
  const hashes = (txns ?? []).map((t) => `personal-to-biz:${t.id}`);
  const alreadySent = new Set<string>();
  for (let i = 0; i < hashes.length; i += 200) {
    const { data: mirrors, error: mirrorErr } = await svc
      .from("business_transactions")
      .select("source_hash")
      .eq("user_id", user.id)
      .in("source_hash", hashes.slice(i, i + 200));
    if (mirrorErr) {
      return { error: `Couldn't check which rows were already sent: ${mirrorErr.message}. Nothing was sent.`, sent: 0, skipped: 0, sentIds: [], duplicatesSkipped: 0, alreadySentSkipped: 0 };
    }
    for (const m of mirrors ?? []) {
      const h = String(m.source_hash);
      if (h.startsWith("personal-to-biz:")) alreadySent.add(h.slice("personal-to-biz:".length));
    }
  }

  // Cross-source duplicate guard (see findExistingBizCharge): pull every
  // business entry within a ±3 day window of the selection, then match on
  // amount. An exact-date match missed the well-known cross-source date
  // drift (a Capital One migration row can book a day later than the real
  // Quicksilver-reconciled charge) and let 18 charges get double-booked
  // (fixed 2026-08-02) — widen the window instead of requiring same-day.
  // One query for the whole batch rather than one per row.
  // Keys are direction-aware (`|charge` / `|refund`): a business Deposit that
  // never touches an expense account is not a duplicate of an expense, and this
  // path SILENTLY drops what it matches, so a loose match loses real charges.
  const dupeKeys = new Set<string>();
  if (!opts?.allowDuplicates) {
    const dates = Array.from(new Set((txns ?? []).map((t) => String(t.date))));
    if (dates.length) {
      const minDate = addDaysISO(dates.reduce((a, b) => (a < b ? a : b)), -3);
      const maxDate = addDaysISO(dates.reduce((a, b) => (a > b ? a : b)), 3);
      // Paged: a few months of business entries is well past the 1,000-row
      // cap, and every entry past it went unchecked. Only entries whose
      // amount matches a selected row can be a double, so keep just those.
      type NearRow = { id: string; date: string; amount: number; source_hash: string | null };
      const { data: nearby, error: nearErr } = await fetchAllRows<NearRow>((from, to) =>
        svc
          .from("business_transactions")
          .select("id, date, amount, source_hash")
          .eq("user_id", user.id)
          .gte("date", minDate)
          .lte("date", maxDate)
          .order("id")
          .range(from, to),
      );
      const fail = (msg: string) => ({
        error: `Couldn't check the business books for doubles: ${msg}. Nothing was sent.`,
        sent: 0, skipped: 0, sentIds: [] as string[], duplicatesSkipped: 0, alreadySentSkipped: 0,
      });
      if (nearErr) return fail(nearErr.message);
      const ownHashes = new Set(hashes);
      const wantAmts = new Set((txns ?? []).map((t) => Math.abs(Number(t.amount)).toFixed(2)));
      const candidates = nearby.filter(
        (row) =>
          !ownHashes.has(String(row.source_hash ?? "")) &&
          wantAmts.has(Math.abs(Number(row.amount)).toFixed(2)),
      );
      const candidateIds = candidates.map((r) => String(r.id));
      let chargeHits: Set<string>;
      let refundHits: Set<string>;
      try {
        [chargeHits, refundHits] = await Promise.all([
          filterToExpenseHits(svc, user.id, candidateIds, false),
          filterToExpenseHits(svc, user.id, candidateIds, true),
        ]);
      } catch (e) {
        return { ...fail(""), error: `${e instanceof Error ? e.message : String(e)}. Nothing was sent.` };
      }
      for (const row of candidates) {
        const id = String(row.id);
        const dirs: string[] = [];
        if (chargeHits.has(id)) dirs.push("charge");
        if (refundHits.has(id)) dirs.push("refund");
        if (!dirs.length) continue;
        const amt = Math.abs(Number(row.amount)).toFixed(2);
        for (const dir of dirs) {
          for (let d = -3; d <= 3; d++) {
            dupeKeys.add(`${addDaysISO(String(row.date), d)}|${amt}|${dir}`);
          }
        }
      }
    }
  }

  let skipped = 0;
  let duplicatesSkipped = 0;
  let alreadySentSkipped = 0;
  const firstError: string | null = null;
  // Rows we intend to book this call (positive amount, not already sent, and
  // not already present in the business books from another importer).
  const toBook = (txns ?? []).filter((t) => {
    if (alreadySent.has(t.id)) { skipped++; alreadySentSkipped++; return false; }
    const amt = Math.abs(Number(t.amount));
    if (!amt) { skipped++; return false; }
    const dir = Number(t.amount) > 0 ? "refund" : "charge";
    if (dupeKeys.has(`${t.date}|${amt.toFixed(2)}|${dir}`)) {
      skipped++;
      duplicatesSkipped++;
      return false;
    }
    return true;
  });

  if (toBook.length === 0) {
    return { error: firstError, sent: 0, skipped, sentIds: [], duplicatesSkipped, alreadySentSkipped };
  }

  // 1. Insert all business headers in one batch, returning ids keyed by hash.
  const headerRows = toBook.map((tx) => {
    const amount = Math.abs(Number(tx.amount));
    const isRefund = Number(tx.amount) > 0;
    const paidOn = (tx.account && String(tx.account).trim()) || "personal card";
    const memo = `Paid on ${paidOn} by Chris (${tx.date}). Mirrored to business P&L; offset to Due to Chris. Personal txn ${tx.id}.`;
    return {
      user_id: user.id,
      date: tx.date,
      type: isRefund ? "Deposit" : "Expense",
      name: tx.payee || cat.path,
      memo,
      amount,
      source_hash: `personal-to-biz:${tx.id}`,
      is_manual: true,
      reviewed: false,
    };
  });
  const { data: inserted, error: e1 } = await svc
    .from("business_transactions")
    .insert(headerRows)
    .select("id, source_hash");
  if (e1 || !inserted) return { error: e1?.message ?? "Could not create business entries.", sent: 0, skipped, sentIds: [] };

  const idByHash = new Map<string, string>();
  for (const row of inserted) idByHash.set(String(row.source_hash), String(row.id));

  // 2. Build the two balanced lines for every booked row and insert in one batch.
  const lineRows: Record<string, unknown>[] = [];
  const sentIds: string[] = [];
  for (const tx of toBook) {
    const bizId = idByHash.get(`personal-to-biz:${tx.id}`);
    if (!bizId) continue;
    const amount = Math.abs(Number(tx.amount));
    const isRefund = Number(tx.amount) > 0;
    const paidOn = (tx.account && String(tx.account).trim()) || "personal card";
    const memo = `Paid on ${paidOn} by Chris (${tx.date}). Mirrored to business P&L; offset to Due to Chris. Personal txn ${tx.id}.`;
    lineRows.push(
      {
        transaction_id: bizId,
        user_id: user.id,
        account_id: cat.id,
        account_path: cat.path,
        classification: cat.classification,
        memo,
        debit: isRefund ? 0 : amount,
        credit: isRefund ? amount : 0,
        line_order: 0,
      },
      {
        transaction_id: bizId,
        user_id: user.id,
        account_id: due.id,
        account_path: due.path,
        classification: due.classification,
        memo,
        debit: isRefund ? amount : 0,
        credit: isRefund ? 0 : amount,
        line_order: 1,
      },
    );
    sentIds.push(tx.id);
  }
  const { error: e2 } = await svc.from("business_transaction_lines").insert(lineRows);
  if (e2) {
    // Roll back the headers we just created so nothing is left unbalanced.
    const made = Array.from(idByHash.values());
    for (let i = 0; i < made.length; i += 200) {
      await svc.from("business_transactions").delete().in("id", made.slice(i, i + 200)).eq("user_id", user.id);
    }
    return { error: e2.message, sent: 0, skipped, sentIds: [] };
  }

  // 3. Re-tag every booked personal row with the shared category in one update,
  //    and mark them reviewed — review happens on the business mirrors now.
  const reviewedAt = new Date().toISOString();
  for (let i = 0; i < sentIds.length; i += 200) {
    await supabase
      .from("transactions")
      .update({
        category: newCategory,
        category_source: "human",
        reviewed: true,
        reviewed_at: reviewedAt,
      })
      .in("id", sentIds.slice(i, i + 200))
      .eq("user_id", user.id);
  }

  // 4. Make sure the new category is a known personal category (once).
  await supabase
    .from("custom_categories")
    .insert({ user_id: user.id, name: newCategory })
    .select()
    .maybeSingle();

  // 5. Revalidate ONCE for the whole batch.
  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  revalidatePath("/business/transactions");
  revalidatePath("/business");

  return { error: firstError, sent: sentIds.length, skipped, sentIds, duplicatesSkipped, alreadySentSkipped };
}

// Reverse a "Send to Business": delete the mirrored business journal entry and
// un-tag the personal row (strip the "Boxing RX:" prefix), marking it
// un-reviewed so it lands back in Chris's review queue. Mirrors the reviewed
// flag that sendPersonalToBusiness sets.
export async function undoSendPersonalToBusiness(
  txId: string,
): Promise<{ error: string | null; category?: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const svc = createServiceClient();

  // 1. Remove the business mirror (lines first, then the header).
  const source_hash = `personal-to-biz:${txId}`;
  const { data: biz } = await svc
    .from("business_transactions")
    .select("id")
    .eq("user_id", user.id)
    .eq("source_hash", source_hash)
    .maybeSingle();
  if (biz) {
    await svc.from("business_transaction_lines").delete().eq("transaction_id", biz.id).eq("user_id", user.id);
    const { error: delErr } = await svc.from("business_transactions").delete().eq("id", biz.id).eq("user_id", user.id);
    if (delErr) return { error: delErr.message };
  }

  // 2. Un-tag the personal row. The original category was overwritten with
  //    "Boxing RX:<leaf>", so the best restore is the bare leaf. If this row
  //    was never sent (no mirror + no tag), do nothing — important for mixed
  //    bulk selections so we don't disturb untouched rows. Rows we do restore go
  //    back to un-reviewed: the charge is live on the personal side again and
  //    still needs a real category.
  const { data: tx } = await supabase
    .from("transactions")
    .select("category")
    .eq("id", txId)
    .eq("user_id", user.id)
    .maybeSingle();
  const cat = (tx?.category as string | null) ?? null;
  const wasTagged = !!cat && /^Boxing\s?RX:/i.test(cat);
  let restored: string | null | undefined;
  if (biz || wasTagged) {
    restored = wasTagged ? cat!.replace(/^Boxing\s?RX:/i, "").trim() || null : cat;
    await supabase
      .from("transactions")
      .update({
        category: restored,
        category_source: restored ? "human" : null,
        reviewed: false,
        reviewed_at: null,
      })
      .eq("id", txId)
      .eq("user_id", user.id);
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/global");
  revalidatePath("/business/transactions");
  revalidatePath("/business");
  return { error: null, category: restored };
}

// Bulk undo of "Send to Business" across the selected rows.
export async function bulkUndoSendPersonalToBusiness(
  txIds: string[],
): Promise<{ error: string | null; count: number }> {
  let count = 0;
  let firstError: string | null = null;
  for (const id of txIds) {
    const res = await undoSendPersonalToBusiness(id);
    if (res.error) { if (!firstError) firstError = res.error; }
    else count++;
  }
  return { error: firstError, count };
}

// Reverse a "Move to Personal" from the personal side — i.e. undo a business
// charge that was pushed onto the personal books. The personal row is a mirror;
// how we reverse it depends on how the mirror was created (encoded in
// source_hash), so callers only need to hand us this personal row's id.
//   • bizfeedmirror[-split]:<feedId>  — bank-feed "Move to Personal" (or its
//     split). undoBankFeedAction removes this copy (plus any sibling split
//     copies), deletes the business Distribution entry, and resets the feed
//     item to pending.
//   • bizmirror:<bizTxId>             — business list/detail "Move to Personal".
//     The business charge is still there, just flagged excluded; flip the flag
//     back off (which also deletes this mirror). If the business entry was
//     deleted outright at move time (fictional-cash Owner-Paid / send-to-biz
//     mirrors), there's nothing to restore automatically — say so rather than
//     silently dropping the row from both sides.
export async function undoMoveToPersonal(
  personalTxId: string,
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data: row } = await supabase
    .from("transactions")
    .select("id, source_hash")
    .eq("id", personalTxId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!row) return { error: "Transaction not found." };

  const hash = typeof row.source_hash === "string" ? row.source_hash : "";

  if (hash.startsWith("bizfeedmirror:") || hash.startsWith("bizfeedmirror-split:")) {
    const feedId = hash.split(":")[1];
    if (!feedId) return { error: "Could not identify the bank-feed item to undo." };
    // Personal-only copy: there is no Business bank feed to send it back to.
    return { error: "This row came from a business bank feed, which this app doesn't have." };
  }

  if (hash.startsWith("bizmirror:")) {
    const bizTxId = hash.slice("bizmirror:".length);
    const { data: biz } = await supabase
      .from("business_transactions")
      .select("id")
      .eq("id", bizTxId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!biz) {
      // Belt-and-suspenders: the mirror is orphaned (its business entry is
      // already gone), so remove the stray personal copy but tell Chris the
      // business entry has to be re-entered by hand.
      await supabase.from("transactions").delete().eq("id", personalTxId).eq("user_id", user.id);
      revalidatePath("/personal/transactions");
      revalidatePath("/personal");
      return { error: "Removed the personal copy, but the original business entry was already deleted — re-enter it on the business side if needed." };
    }
    // Personal-only copy: there is no Business side to restore it to.
    return { error: "This row came from the business side, which this app doesn't have." };
  }

  return { error: "This transaction wasn't moved from the business side, or the move can't be undone here." };
}
