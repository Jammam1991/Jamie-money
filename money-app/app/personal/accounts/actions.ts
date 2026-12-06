"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManualAccount, setManualAccountBalance } from "@/lib/manual-account-balance";
import { parseBankCsv } from "@/lib/bank-csv-parse";
import { dedupCsvAgainstExisting } from "@/lib/dedup";

export type AccountUploadResult = {
  ok: boolean;
  inserted: number;
  skippedDupes: number;
  errorCount: number;
  detectedFormat: string;
  message?: string;
};

export async function uploadBankCsv(
  formData: FormData,
  accountId: string
): Promise<AccountUploadResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, inserted: 0, skippedDupes: 0, errorCount: 0, detectedFormat: "", message: "Not signed in." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, inserted: 0, skippedDupes: 0, errorCount: 0, detectedFormat: "", message: "No file uploaded." };
  }

  // Verify the account belongs to this user and get its name + owner
  const { data: account, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("id, name, owner")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();

  if (acctErr || !account) {
    return { ok: false, inserted: 0, skippedDupes: 0, errorCount: 0, detectedFormat: "", message: "Account not found." };
  }

  const ownerUsageMap: Record<string, string> = {
    lennon: "Lennon Court",
    joint: "Joint",
  };
  const defaultUsage = ownerUsageMap[account.owner ?? ""] ?? "Personal";

  const text = await file.text();
  const { rows: rawRows, errors, detectedFormat } = parseBankCsv(text, account.name, accountId);
  const rows = rawRows.map((r) => ({ ...r, usage: r.usage || defaultUsage }));

  if (rows.length === 0) {
    return {
      ok: false,
      inserted: 0,
      skippedDupes: 0,
      errorCount: errors.length,
      detectedFormat,
      message: errors[0]?.message ?? "No rows parsed. Check the file format.",
    };
  }

  const CHUNK = 500;
  let inserted = 0;
  let skippedDupes = 0;
  // Existing rows already matched by a line of this upload (see
  // dedupCsvAgainstExisting): shared across chunks.
  const claimed = new Set<string>();

  for (let i = 0; i < rows.length; i += CHUNK) {
    // `created_via: "csv"` is what later marks these rows as hand-imported
    // placeholders. Without it a bank CSV loaded into a Plaid-linked account
    // (the usual move while an item is broken) reads as unknown-origin, and the
    // Plaid rows that eventually cover the same days land on top of it as
    // duplicates instead of merging. See isHandImported in lib/dedup.ts.
    const chunk = rows
      .slice(i, i + CHUNK)
      .map((r) => ({ ...r, user_id: user.id, created_via: "csv" }));
    // Filter out rows that match existing transactions — including ones Plaid
    // already delivered for THIS account — by date + abs(amount) + payee, even
    // if source_hash differs. The rows carry `plaid_account_id`, which is what
    // lets the matcher see those Plaid rows at all.
    const { toInsert, skipped: crossSkipped } = await dedupCsvAgainstExisting(
      supabase,
      user.id,
      chunk,
      claimed,
    );
    skippedDupes += crossSkipped;
    if (toInsert.length === 0) continue;
    const { data, error } = await supabase
      .from("transactions")
      .upsert(toInsert, { onConflict: "user_id,source_hash", ignoreDuplicates: true })
      .select("id");

    if (error) {
      return {
        ok: false,
        inserted,
        skippedDupes,
        errorCount: errors.length,
        detectedFormat,
        message: error.message,
      };
    }

    const newCount = data?.length ?? 0;
    inserted += newCount;
    skippedDupes += toInsert.length - newCount;
  }

  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  revalidatePath("/personal/transactions");

  return { ok: true, inserted, skippedDupes, errorCount: errors.length, detectedFormat };
}

export async function updateAccountBalance(
  accountId: string,
  balance: number,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  if (!Number.isFinite(balance) || balance < 0) {
    return { ok: false, message: "Enter a valid positive number." };
  }

  const { data: acct, error: readErr } = await supabase
    .from("plaid_accounts")
    .select("plaid_account_id, type, current_balance, last_updated")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (readErr) return { ok: false, message: readErr.message };
  if (!acct) return { ok: false, message: "Account not found." };

  // A manual account's balance is rebuilt from its transactions on every
  // change, so a number written straight onto it was lost at the next edit.
  // Post an adjustment row for the difference instead (this also carries the
  // new figure to a manual loan's Debt page row).
  if (await isManualAccount(supabase, user.id, accountId)) {
    const err = await setManualAccountBalance(supabase, user.id, accountId, balance);
    if (err) return { ok: false, message: err };
    revalidatePath("/personal/debt", "layout");
    revalidatePath("/global", "layout");
    revalidatePath("/personal/transactions");
    revalidatePath("/personal");
    revalidatePath("/personal/accounts");
    return { ok: true };
  }

  const { error } = await supabase
    .from("plaid_accounts")
    .update({ current_balance: balance, last_updated: new Date().toISOString() })
    .eq("id", accountId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  // The Accounts list, net worth and the Debt page all read a personal card's
  // or loan's balance from its debt_accounts row, so an edit here has to land
  // there too or it would look like it did nothing. Business debts are left
  // to the business books (the Accounts page shows their feed balance).
  if (acct.plaid_account_id && (acct.type === "credit" || acct.type === "loan")) {
    const { error: debtErr } = await supabase
      .from("debt_accounts")
      .update({ balance })
      .eq("user_id", user.id)
      .eq("plaid_account_id", acct.plaid_account_id)
      .neq("scope", "business")
      .is("closed_at", null);
    if (debtErr) {
      // Put the account back so the two copies never disagree.
      await supabase
        .from("plaid_accounts")
        .update({ current_balance: acct.current_balance, last_updated: acct.last_updated })
        .eq("id", accountId)
        .eq("user_id", user.id);
      return { ok: false, message: debtErr.message };
    }
    revalidatePath("/personal/debt", "layout");
    revalidatePath("/global", "layout");
  }

  revalidatePath("/personal");
  revalidatePath("/personal/accounts");
  return { ok: true };
}
