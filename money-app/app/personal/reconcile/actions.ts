"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formAmount } from "@/lib/form-amount";
import { todayLocalISO } from "@/lib/date-utils";

export type FormResult = { ok: boolean; message?: string; id?: string };

function asString(raw: FormDataEntryValue | null): string | null {
  if (raw === null) return null;
  const s = String(raw).trim();
  return s === "" ? null : s;
}
// "(1,234.56)" is a minus, not $0 (see lib/form-amount).
function asNumber(raw: FormDataEntryValue | null): number {
  return formAmount(raw);
}

// PostgREST returns at most 1,000 rows per request; page reads in this size.
const PAGE_SIZE = 1000;
// Max ids per .in() update so the request URL stays well under the length limit.
const LOCK_CHUNK = 200;

// Net effect of a cleared personal transaction on the running account balance.
// Bank accounts: positive amounts = deposits (increase balance), negative = withdrawals.
// Credit cards: negative amounts = charges (increase amount owed), positive = payments.
// So for credit cards we negate: charges become positive contributions to what you owe.
function txDelta(amount: number, isCredit: boolean): number {
  return isCredit ? -amount : amount;
}

// Look up whether a personal account (by display name) is a credit card.
async function personalAccountIsCredit(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  accountName: string,
): Promise<boolean> {
  // The starter stores `custom_name ?? name` as the account identifier. Try
  // both columns in parallel and use whichever matches.
  const [{ data: byCustom }, { data: byName }] = await Promise.all([
    supabase
      .from("plaid_accounts")
      .select("type, subtype")
      .eq("user_id", userId)
      .eq("custom_name", accountName)
      .eq("is_hidden", false)
      .limit(1)
      .maybeSingle(),
    supabase
      .from("plaid_accounts")
      .select("type, subtype")
      .eq("user_id", userId)
      .eq("name", accountName)
      .eq("is_hidden", false)
      .limit(1)
      .maybeSingle(),
  ]);
  const match = byCustom ?? byName;
  const type = ((match?.type as string | null) ?? "").toLowerCase();
  const subtype = ((match?.subtype as string | null) ?? "").toLowerCase();
  // Any liability (credit card OR loan / line of credit) uses the same reconcile
  // math. Plaid tags credit lines as type "loan" + subtype "line of credit".
  return (
    type === "credit" ||
    type === "loan" ||
    type === "line_of_credit" ||
    subtype.includes("line of credit") ||
    subtype.includes("credit card")
  );
}

// The filter the reconcile workspace uses (app/personal/reconcile/[id]/page.tsx):
// split pieces are hidden and their parent stands for the bank's amount. Every
// server total must count the same rows, or the screen says "Balanced" while
// Finish says "Off by" a paycheck.
const SPLIT_COUNTED_ONCE = "is_split.eq.false,is_split.is.null,is_split_parent.eq.true";

// Sum the balance effect of all CLEARED transactions on an account dated before
// a cutoff. Pages through results so the total is correct past 1,000 rows.
async function sumPersonalClearedBefore(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  account: string,
  beforeDate: string,
  isCredit: boolean,
): Promise<number> {
  let total = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data } = await supabase
      .from("transactions")
      .select("amount")
      .eq("user_id", userId)
      .eq("account", account)
      .eq("cleared", true)
      // Same rows the workspace shows: a split counts once, through its
      // parent (the bank's amount). Paystub pieces copy the parent's cleared
      // mark, so counting them too added each paycheck twice.
      .or(SPLIT_COUNTED_ONCE)
      .lt("date", beforeDate)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    const rows = data ?? [];
    for (const r of rows) {
      total += txDelta(Number(r.amount) || 0, isCredit);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return total;
}

export async function startPersonalReconciliation(formData: FormData): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const account = asString(formData.get("account"));
  const statement_end_date = asString(formData.get("statement_end_date"));
  const statement_start_date = asString(formData.get("statement_start_date"));
  const statement_balance = asNumber(formData.get("statement_balance"));
  const statement_beginning_balance = asString(formData.get("statement_beginning_balance"));

  if (!account || !statement_end_date) {
    return { ok: false, message: "Account and statement end date required." };
  }
  if (statement_start_date && statement_start_date > statement_end_date) {
    return { ok: false, message: "Statement start date must be on or before the end date." };
  }

  // NULL needs .is(), not .eq() — eq("col", null) never matches, which made
  // this duplicate-period guard dead for statements with no start date.
  let dupQuery = supabase
    .from("personal_reconciliations")
    .select("id")
    .eq("user_id", user.id)
    .eq("account", account)
    .eq("statement_end_date", statement_end_date)
    .eq("status", "complete");
  dupQuery = statement_start_date
    ? dupQuery.eq("statement_start_date", statement_start_date)
    : dupQuery.is("statement_start_date", null);
  const { data: existing } = await dupQuery.maybeSingle();
  if (existing) {
    return { ok: false, message: "This statement period is already reconciled.", id: existing.id as string };
  }

  const isCredit = await personalAccountIsCredit(supabase, user.id, account);

  // Beginning balance: manual override if supplied, otherwise sum cleared txns before period.
  let begin = 0;
  if (statement_beginning_balance !== null) {
    begin = Number(statement_beginning_balance.replace(/[$,]/g, "")) || 0;
  } else if (statement_start_date) {
    begin = await sumPersonalClearedBefore(supabase, user.id, account, statement_start_date, isCredit);
  }

  const { data, error } = await supabase
    .from("personal_reconciliations")
    .insert({
      user_id: user.id,
      account,
      statement_start_date,
      statement_end_date,
      statement_balance,
      beginning_balance: begin,
      cleared_balance: 0,
      status: "in_progress",
    })
    .select("id")
    .single();
  if (error) return { ok: false, message: error.message };

  revalidatePath("/personal/reconcile");
  return { ok: true, id: data?.id };
}

export async function getOpenPersonalReconciliation(account?: string): Promise<{
  id: string;
  account: string;
  endDate: string;
} | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  let q = supabase
    .from("personal_reconciliations")
    .select("id, account, statement_end_date")
    .eq("user_id", user.id)
    .eq("status", "in_progress")
    .order("created_at", { ascending: false })
    .limit(1);
  if (account) q = q.eq("account", account);
  const { data } = await q.maybeSingle();
  if (!data) return null;
  return {
    id: data.id as string,
    account: data.account as string,
    endDate: data.statement_end_date as string,
  };
}

export async function getLastPersonalClearedBalance(account: string): Promise<number | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("personal_reconciliations")
    .select("cleared_balance")
    .eq("user_id", user.id)
    .eq("account", account)
    .eq("status", "complete")
    .order("statement_end_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? Number(data.cleared_balance) : null;
}

// Everything the starter form needs to pre-fill from the account's last finished
// statement: the closing balance (next beginning balance) plus the previous
// statement window, so we can suggest the next month's start/end dates.
export async function getLastPersonalReconciliationInfo(account: string): Promise<{
  clearedBalance: number | null;
  lastStartDate: string | null;
  lastEndDate: string | null;
}> {
  const empty = { clearedBalance: null, lastStartDate: null, lastEndDate: null };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return empty;
  const { data } = await supabase
    .from("personal_reconciliations")
    .select("cleared_balance, statement_start_date, statement_end_date")
    .eq("user_id", user.id)
    .eq("account", account)
    .eq("status", "complete")
    .order("statement_end_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return empty;
  return {
    clearedBalance: data.cleared_balance != null ? Number(data.cleared_balance) : null,
    lastStartDate: (data.statement_start_date as string | null) ?? null,
    lastEndDate: (data.statement_end_date as string | null) ?? null,
  };
}

// True when the account already has a completed reconciliation covering a
// later period than `afterEndDate`. Used right after finishing a statement:
// if something later already exists, the user is backfilling a history gap
// and the next suggested window should go backward instead of forward.
export async function hasLaterPersonalReconciliation(account: string, afterEndDate: string): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase
    .from("personal_reconciliations")
    .select("id")
    .eq("user_id", user.id)
    .eq("account", account)
    .eq("status", "complete")
    .gt("statement_end_date", afterEndDate)
    .limit(1)
    .maybeSingle();
  return !!data;
}

export async function toggleTransactionCleared(txId: string, cleared: boolean): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase
    .from("transactions")
    .update({
      cleared,
      // California's date (the server runs on UTC: evenings stamped tomorrow).
      cleared_date: cleared ? todayLocalISO() : null,
      reviewed: false,
    })
    .eq("id", txId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/personal/reconcile");
  return { ok: true };
}

// "Start fresh": uncheck every cleared-but-unlocked transaction in this
// reconciliation's window so the user can re-tick from scratch.
export async function uncheckAllPersonalCleared(reconId: string): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: recon } = await supabase
    .from("personal_reconciliations")
    .select("account, statement_start_date, statement_end_date, status")
    .eq("id", reconId)
    .eq("user_id", user.id)
    .single();
  if (!recon) return { ok: false, message: "Reconciliation not found." };
  if (recon.status === "complete") return { ok: false, message: "This reconciliation is locked." };

  // Collect ids of cleared, unlocked transactions in the statement window.
  // Same fallback start as the workspace page and completion — a null-start
  // reconciliation must NOT uncheck cleared marks across all prior history.
  const uncheckStart = (recon.statement_start_date as string | null) ??
    (recon.statement_end_date as string).slice(0, 7) + "-01";
  const ids: string[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data } = await supabase
      .from("transactions")
      .select("id")
      .eq("user_id", user.id)
      .eq("account", recon.account)
      .eq("cleared", true)
      .is("reconciliation_id", null)
      .gte("date", uncheckStart)
      .lte("date", recon.statement_end_date)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    const rows = data ?? [];
    for (const r of rows) ids.push(r.id as string);
    if (rows.length < PAGE_SIZE) break;
  }

  // Uncheck in chunks to avoid URL overflow.
  for (let i = 0; i < ids.length; i += LOCK_CHUNK) {
    const slice = ids.slice(i, i + LOCK_CHUNK);
    const { error } = await supabase
      .from("transactions")
      .update({ cleared: false, cleared_date: null })
      .in("id", slice)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
  }

  revalidatePath(`/personal/reconcile/${reconId}`);
  return { ok: true, message: String(ids.length) };
}

export async function completePersonalReconciliation(reconId: string): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: recon } = await supabase
    .from("personal_reconciliations")
    .select("account, statement_start_date, statement_end_date, statement_balance, beginning_balance")
    .eq("id", reconId)
    .eq("user_id", user.id)
    .single();
  if (!recon) return { ok: false, message: "Reconciliation not found." };

  const isCredit = await personalAccountIsCredit(supabase, user.id, recon.account as string);

  // Only count activity inside the statement period. The beginning_balance already
  // captures everything before the start, so summing pre-period cleared rows would
  // double-count them. Must match the client's window (page.tsx effectiveStart).
  const effectiveStart = (recon.statement_start_date as string | null) ??
    (recon.statement_end_date as string).slice(0, 7) + "-01";

  // Page through cleared, unlocked transactions — PostgREST caps at 1,000 per request.
  let clearedNet = 0;
  const txIds: string[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data } = await supabase
      .from("transactions")
      .select("id, amount, is_split, is_split_parent")
      .eq("user_id", user.id)
      .eq("account", recon.account)
      .eq("cleared", true)
      .or(`reconciliation_id.is.null,reconciliation_id.eq.${reconId}`)
      .gte("date", effectiveStart)
      .lte("date", recon.statement_end_date)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    const rows = data ?? [];
    for (const t of rows) {
      // Every cleared row gets locked (split pieces included, so they stay in
      // step with their parent), but a split counts once, through its parent.
      if (!t.is_split || t.is_split_parent) clearedNet += txDelta(Number(t.amount) || 0, isCredit);
      txIds.push(t.id as string);
    }
    if (rows.length < PAGE_SIZE) break;
  }

  const bookBalance = Number(recon.beginning_balance) + clearedNet;
  const diff = Math.abs(bookBalance - Number(recon.statement_balance));
  if (diff > 0.005) {
    return { ok: false, message: `Off by $${diff.toFixed(2)}. Keep checking items until the difference reaches $0.` };
  }

  // Lock these transactions to this reconciliation in chunks.
  for (let i = 0; i < txIds.length; i += LOCK_CHUNK) {
    const slice = txIds.slice(i, i + LOCK_CHUNK);
    const { error } = await supabase
      .from("transactions")
      .update({ reconciliation_id: reconId })
      .in("id", slice)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
  }

  const { error } = await supabase
    .from("personal_reconciliations")
    .update({
      status: "complete",
      cleared_balance: bookBalance,
      completed_at: new Date().toISOString(),
    })
    .eq("id", reconId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  revalidatePath("/personal/reconcile");
  revalidatePath(`/personal/reconcile/${reconId}`);
  return { ok: true };
}

// Edit statement dates / balances after a reconciliation has started, without
// having to discard and recreate it. Cleared marks are preserved.
export async function updatePersonalReconciliationSetup(
  reconId: string,
  input: {
    statement_start_date: string | null;
    statement_end_date: string;
    statement_balance: number;
    beginning_balance: number;
    recomputeBeginning: boolean;
  },
): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  if (!input.statement_end_date) return { ok: false, message: "Statement end date required." };
  if (input.statement_start_date && input.statement_start_date > input.statement_end_date) {
    return { ok: false, message: "Statement start date must be on or before the end date." };
  }

  const { data: recon } = await supabase
    .from("personal_reconciliations")
    .select("account, status")
    .eq("id", reconId)
    .eq("user_id", user.id)
    .single();
  if (!recon) return { ok: false, message: "Reconciliation not found." };
  if (recon.status === "complete") return { ok: false, message: "This reconciliation is locked." };

  let beginning = input.beginning_balance;
  if (input.recomputeBeginning && input.statement_start_date) {
    const isCredit = await personalAccountIsCredit(supabase, user.id, recon.account as string);
    beginning = await sumPersonalClearedBefore(
      supabase, user.id, recon.account as string, input.statement_start_date, isCredit,
    );
  }

  const { error } = await supabase
    .from("personal_reconciliations")
    .update({
      statement_start_date: input.statement_start_date,
      statement_end_date: input.statement_end_date,
      statement_balance: input.statement_balance,
      beginning_balance: beginning,
    })
    .eq("id", reconId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  revalidatePath(`/personal/reconcile/${reconId}`);
  return { ok: true };
}

export async function deletePersonalReconciliation(reconId: string): Promise<FormResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // Unlock any transactions locked to this reconciliation
  await supabase
    .from("transactions")
    .update({ reconciliation_id: null })
    .eq("reconciliation_id", reconId)
    .eq("user_id", user.id);

  const { error } = await supabase
    .from("personal_reconciliations")
    .delete()
    .eq("id", reconId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  revalidatePath("/personal/reconcile");
  return { ok: true };
}
