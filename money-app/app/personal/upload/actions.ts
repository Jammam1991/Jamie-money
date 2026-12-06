"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { parseSimplifiCsv } from "@/lib/csv-parse";
import { parseBankCsv } from "@/lib/bank-csv-parse";
import { classifyCsvRows, fetchPersonalCandidates, findMatchForCategoryImport } from "@/lib/dedup";

export type UploadResult = {
  ok: boolean;
  inserted: number;
  updated: number;
  skippedDupes: number;
  excluded: number;
  parentsExcluded: number;
  errorCount: number;
  message?: string;
};

export async function uploadCsv(formData: FormData): Promise<UploadResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: "Not signed in." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: "No file uploaded." };
  }

  const text = await file.text();
  const { rows, errors } = parseSimplifiCsv(text);

  if (rows.length === 0) {
    // Check if this is a direct bank/Amex export (wrong upload location)
    const bankResult = parseBankCsv(text, "_detect_", "_detect_");
    if (bankResult.rows.length > 0) {
      return {
        ok: false,
        inserted: 0,
        updated: 0,
        skippedDupes: 0,
        excluded: 0,
        parentsExcluded: 0,
        errorCount: 0,
        message: `This looks like a direct bank export (${bankResult.detectedFormat}), not a Quicken Simplifi CSV. To import Amex or bank transactions, go to Accounts → click your account → "Import transactions".`,
      };
    }
    return {
      ok: false,
      inserted: 0,
      updated: 0,
      skippedDupes: 0,
      excluded: 0,
      parentsExcluded: 0,
      errorCount: errors.length,
      message: errors[0]?.message ?? "No rows parsed.",
    };
  }

  const excluded = rows.filter((r) => r.exclusion).length;

  // Process in chunks to avoid payload limits.
  // CSV is authoritative: rows matching an existing transaction (by date +
  // abs(amount) + payee) update it in place; unmatched rows are inserted.
  const CHUNK = 500;
  let inserted = 0;
  let updated = 0;
  let skippedDupes = 0;

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => ({ ...r, user_id: user.id }));
    const { toInsert, toUpdate } = await classifyCsvRows(supabase, user.id, chunk);

    // Update existing rows — CSV fields win; preserve id, source_hash, plaid_account_id.
    for (const { id, row: r } of toUpdate) {
      const { error } = await supabase
        .from("transactions")
        .update({
          date: r.date,
          account: r.account,
          payee: r.payee,
          category: r.category || null,
          category_source: r.category ? "csv" : null,
          amount: r.amount,
          status: r.status,
          reviewed: r.reviewed,
          exclusion: r.exclusion,
          usage: r.usage || null,
          notes: r.notes,
          is_split: r.is_split,
          statement_name: r.statement_name,
          check_number: r.check_number,
          flag: r.flag,
          tags_csv: r.tags_csv,
          client_project: r.client_project,
          is_recurring: r.is_recurring,
          unpaid_amount: r.unpaid_amount,
          invoice: r.invoice,
        })
        .eq("id", id)
        .eq("user_id", user.id);
      if (error) {
        return { ok: false, inserted, updated, skippedDupes, excluded, parentsExcluded: 0, errorCount: errors.length, message: error.message };
      }
      updated++;
    }

    // Insert new rows.
    if (toInsert.length === 0) continue;
    const { data, error } = await supabase
      .from("transactions")
      .upsert(
        toInsert.map((r) => ({ ...r, created_via: "csv", category_source: r.category ? "csv" : null })),
        { onConflict: "user_id,source_hash", ignoreDuplicates: true },
      )
      .select("id");
    if (error) {
      return { ok: false, inserted, updated, skippedDupes, excluded, parentsExcluded: 0, errorCount: errors.length, message: error.message };
    }
    const newCount = data?.length ?? 0;
    inserted += newCount;
    skippedDupes += toInsert.length - newCount;
  }

  // For every group of split rows (same date + payee), find the original
  // unsplit Plaid/CSV row whose total amount equals the group sum and exclude
  // it so it no longer double-counts alongside the individual split rows.
  const parentsExcluded = await excludeSplitParents(supabase, user.id, rows.filter((r) => r.is_split));

  // Drop the is_split flag on any newly-imported row whose group never found
  // a parent. Without a linked parent, an is_split=true row shows the "this
  // is one portion of a larger purchase" banner with nothing for the user to
  // navigate to — and the user reads the banner as a bug ("I never split
  // this"). Treat orphan splits as standalone transactions instead.
  await clearOrphanSplits(supabase, user.id, rows);

  // Auto-attach freshly-imported rows to any existing accounts whose name
  // matches transactions.account (case-insensitive). Skips rows already
  // claimed. Failures are non-fatal.
  await autoMatchAccounts(user.id);

  revalidatePath("/personal");
  revalidatePath("/personal/reimbursements");
  revalidatePath("/personal/transactions");
  return { ok: true, inserted, updated, skippedDupes, excluded, parentsExcluded, errorCount: errors.length };
}

// When a transaction is split in Simplifi, the CSV contains N rows with
// is_split=true (each a portion) but NO row for the original total. The DB may
// still hold the original Plaid/CSV row for that total amount. Find it by
// grouping splits by date+account, summing each group's absolute amounts, then
// matching any non-split, non-parent DB row whose abs(amount) equals the sum.
// Marks those parent rows is_split_parent=true (also exclusion=true so they
// drop out of cashflow/totals) so they stop double-counting.
//
// The match is keyed on date + account + amount, not date + normalized payee:
// Simplifi often renames the children to a different merchant string than the
// parent ("The Burgundy Inn" parent vs "The Burgundy Big Bear Lake Usa"
// children), so a strict payee equality misses them. A first-word safety check
// keeps unrelated same-day same-amount rows from being swept up.
async function excludeSplitParents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  splitRows: { date: string; account: string; payee: string; amount: number }[],
): Promise<number> {
  if (splitRows.length === 0) return 0;

  function firstWord(s: string): string {
    return (s ?? "").toLowerCase().trim().split(/\s+/)[0] ?? "";
  }

  // Group by date + account, accumulate abs amount totals + child payees.
  const groups = new Map<
    string,
    { date: string; account: string; total: number; childFirstWords: Set<string> }
  >();
  for (const r of splitRows) {
    const key = `${r.date}|${r.account.toLowerCase()}`;
    if (!groups.has(key)) {
      groups.set(key, { date: r.date, account: r.account, total: 0, childFirstWords: new Set() });
    }
    const g = groups.get(key)!;
    g.total += Math.abs(r.amount);
    const w = firstWord(r.payee);
    if (w.length >= 3) g.childFirstWords.add(w);
  }

  // Fetch non-split, non-parent rows in a ±1 day window around each group.
  // Plaid often posts a charge a day or two after Simplifi already recorded
  // it (and the resulting splits) — strict same-date matching missed those
  // and left the children orphaned.
  const dates = new Set<string>();
  for (const g of groups.values()) {
    const d = new Date(`${g.date}T00:00:00Z`);
    for (const off of [-1, 0, 1]) {
      const dt = new Date(d);
      dt.setUTCDate(dt.getUTCDate() + off);
      dates.add(dt.toISOString().slice(0, 10));
    }
  }
  const { data: candidates } = await supabase
    .from("transactions")
    .select("id, date, account, amount, payee")
    .eq("user_id", userId)
    .eq("is_split", false)
    .eq("is_split_parent", false)
    .in("date", [...dates]);

  function daysApart(a: string, b: string): number {
    const da = new Date(`${a}T00:00:00Z`).getTime();
    const db = new Date(`${b}T00:00:00Z`).getTime();
    return Math.abs(Math.round((da - db) / 86_400_000));
  }

  const toMark: string[] = [];
  for (const { date, account, total, childFirstWords } of groups.values()) {
    const targetCents = Math.round(total * 100);
    const match = (candidates ?? []).find((r) => {
      if (daysApart(r.date as string, date) > 1) return false;
      if (((r.account as string) ?? "").toLowerCase() !== account.toLowerCase()) return false;
      if (Math.round(Math.abs(Number(r.amount)) * 100) !== targetCents) return false;
      // Safety: parent's first word must overlap one of the children's.
      const w = firstWord(r.payee as string);
      return w.length >= 3 && childFirstWords.has(w);
    });
    if (match) toMark.push(match.id);
  }

  if (toMark.length > 0) {
    await supabase
      .from("transactions")
      .update({ exclusion: true, is_split_parent: true })
      .eq("user_id", userId)
      .in("id", toMark);
  }

  return toMark.length;
}

// Drop the is_split flag on CSV-imported rows that came in with is_split=true.
// The in-app Split action writes source_hash='split:<parentId>:<uuid>', so
// children that originate from a real in-app split are filtered OUT here. The
// CSV path preserves the original Simplifi flag, but the detail modal renders
// "Split transaction — one portion of a larger purchase…" for any
// is_split=true row, which the user reads as a bug when there's no obvious
// parent or sibling group to inspect. Accounting integrity is preserved by
// excludeSplitParents() above (parent stays exclusion=true is_split_parent=true,
// so the parent doesn't double-count); children just lose the misleading
// "split portion" badge and read as standalone rows.
async function clearOrphanSplits(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  uploadRows: { is_split: boolean; source_hash: string }[],
): Promise<number> {
  const csvSplitHashes = uploadRows
    .filter((r) => r.is_split && r.source_hash && !r.source_hash.startsWith("split:"))
    .map((r) => r.source_hash);
  if (csvSplitHashes.length === 0) return 0;
  const { data: cleared } = await supabase
    .from("transactions")
    .update({ is_split: false })
    .eq("user_id", userId)
    .in("source_hash", csvSplitHashes)
    .eq("is_split", true)
    .select("id");
  return cleared?.length ?? 0;
}

// Set plaid_account_id on unmatched transactions whose `account` string equals
// any plaid_accounts.name (case-insensitive) for this user. Cash accounts get
// a second pass so Simplifi's literal "Cash" string also lands there, even
// when the user named their account something like "Cash on Hand".
export async function autoMatchAccounts(userId: string) {
  try {
    const supabase = await createClient();
    const { data: accounts } = await supabase
      .from("plaid_accounts")
      .select("id, name, subtype")
      .eq("user_id", userId);
    if (!accounts || accounts.length === 0) return;

    for (const a of accounts) {
      await supabase
        .from("transactions")
        .update({ plaid_account_id: a.id })
        .eq("user_id", userId)
        .is("plaid_account_id", null)
        .ilike("account", a.name);
    }

    // Second pass for cash: Simplifi exports `Account = "Cash"` regardless of
    // what the user named their cash account here, so the name-match above
    // misses anything that isn't literally named "Cash". Pick the first cash
    // account (by id) as the destination so behavior is stable across calls.
    const cashAccount = accounts.find((a) => (a.subtype ?? "").toLowerCase() === "cash");
    if (cashAccount) {
      await supabase
        .from("transactions")
        .update({ plaid_account_id: cashAccount.id })
        .eq("user_id", userId)
        .is("plaid_account_id", null)
        .ilike("account", "cash");
    }
  } catch {
    // Non-fatal — claim modal can clean up afterwards.
  }
}

export type CategoryImportResult = {
  ok: boolean;
  updated: number;
  unmatched: number;
  skippedNoCategory: number;
  message?: string;
};

export async function importCategoriesFromSimplifi(
  formData: FormData,
): Promise<CategoryImportResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, updated: 0, unmatched: 0, skippedNoCategory: 0, message: "Not signed in." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, updated: 0, unmatched: 0, skippedNoCategory: 0, message: "No file uploaded." };
  }

  const text = await file.text();
  const { rows, errors } = parseSimplifiCsv(text);

  if (rows.length === 0) {
    return {
      ok: false,
      updated: 0,
      unmatched: 0,
      skippedNoCategory: 0,
      message: errors[0]?.message ?? "No rows parsed.",
    };
  }

  const rowsWithCat = rows.filter((r) => r.category && r.category.trim());
  const skippedNoCategory = rows.length - rowsWithCat.length;

  // Batch-fetch existing transactions by date+amount
  const byKey = await fetchPersonalCandidates(supabase, user.id, rowsWithCat);

  // Match each CSV row → existing DB transaction, collect id→category updates
  const updateMap = new Map<string, string>(); // tx id → category to apply
  let unmatched = 0;

  for (const r of rowsWithCat) {
    const match = findMatchForCategoryImport(byKey, r.date, r.amount, r.payee, r.source_hash);
    if (match) {
      updateMap.set(match.id, r.category);
    } else {
      unmatched++;
    }
  }

  // Group by category value → one UPDATE per unique category
  const byCategory = new Map<string, string[]>();
  for (const [id, category] of updateMap) {
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category)!.push(id);
  }

  for (const [category, ids] of byCategory) {
    const { error } = await supabase
      .from("transactions")
      .update({ category, category_source: "csv" })
      .eq("user_id", user.id)
      .in("id", ids);
    if (error) {
      return { ok: false, updated: 0, unmatched, skippedNoCategory, message: error.message };
    }
  }

  revalidatePath("/personal");
  revalidatePath("/personal/transactions");
  return { ok: true, updated: updateMap.size, unmatched, skippedNoCategory };
}

export type TagImportResult = {
  ok: boolean;
  tagsCreated: number;
  linksCreated: number;
  message?: string;
};

export async function importTagsFromCsv(): Promise<TagImportResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, tagsCreated: 0, linksCreated: 0, message: "Not signed in." };

  // Fetch all transactions that have tag data from the original CSV import
  const { data: txs, error: fetchErr } = await supabase
    .from("transactions")
    .select("id, tags_csv")
    .eq("user_id", user.id)
    .not("tags_csv", "is", null)
    .neq("tags_csv", "");

  if (fetchErr) return { ok: false, tagsCreated: 0, linksCreated: 0, message: fetchErr.message };
  if (!txs || txs.length === 0) {
    return { ok: true, tagsCreated: 0, linksCreated: 0, message: "No transactions with tag data found. Upload a Simplifi CSV first." };
  }

  // Parse each tags_csv (comma-separated) into a map of txId → tag names
  const allTagNames = new Set<string>();
  const txTagMap = new Map<string, string[]>();

  for (const tx of txs) {
    const names = (tx.tags_csv as string).split(",").map((t) => t.trim()).filter(Boolean);
    if (names.length === 0) continue;
    txTagMap.set(tx.id as string, names);
    names.forEach((n) => allTagNames.add(n));
  }

  if (allTagNames.size === 0) {
    return { ok: true, tagsCreated: 0, linksCreated: 0, message: "No tag names found in stored CSV data." };
  }

  // Find which tags don't exist yet so we only insert new ones
  const { data: existingTags, error: existErr } = await supabase
    .from("tags")
    .select("name")
    .eq("user_id", user.id)
    .eq("side", "personal");
  if (existErr) return { ok: false, tagsCreated: 0, linksCreated: 0, message: existErr.message };

  const existingNames = new Set((existingTags ?? []).map((t) => t.name as string));
  const newNames = [...allTagNames].filter((n) => !existingNames.has(n));

  if (newNames.length > 0) {
    const { error: insertErr } = await supabase.from("tags").insert(
      newNames.map((name) => ({ user_id: user.id, name, color: "#6366f1", side: "personal" }))
    );
    if (insertErr) return { ok: false, tagsCreated: 0, linksCreated: 0, message: insertErr.message };
  }

  // Re-fetch all tags for this user to get IDs (including pre-existing ones)
  const { data: allTags, error: tagsErr } = await supabase
    .from("tags")
    .select("id, name")
    .eq("user_id", user.id)
    .eq("side", "personal");
  if (tagsErr || !allTags) return { ok: false, tagsCreated: newNames.length, linksCreated: 0, message: tagsErr?.message };

  const tagByName = new Map(allTags.map((t) => [t.name as string, t.id as string]));

  // Build transaction_tags links
  const linkRows: { transaction_id: string; tag_id: string }[] = [];
  for (const [txId, names] of txTagMap) {
    for (const name of names) {
      const tagId = tagByName.get(name);
      if (tagId) linkRows.push({ transaction_id: txId, tag_id: tagId });
    }
  }

  // Upsert links in chunks, ignoring already-existing pairs
  const CHUNK = 500;
  let linksCreated = 0;
  for (let i = 0; i < linkRows.length; i += CHUNK) {
    const chunk = linkRows.slice(i, i + CHUNK);
    const { data, error } = await supabase
      .from("transaction_tags")
      .upsert(chunk, { onConflict: "transaction_id,tag_id", ignoreDuplicates: true })
      .select("transaction_id");
    if (error) return { ok: false, tagsCreated: newNames.length, linksCreated, message: error.message };
    linksCreated += data?.length ?? 0;
  }

  revalidatePath("/personal/transactions");
  revalidatePath("/personal/reports");
  return { ok: true, tagsCreated: newNames.length, linksCreated };
}

import type { ParsedRow } from "@/lib/csv-parse";

export type PreviewMatchedRow = {
  csvRow: ParsedRow;
  existingId: string;
  existingPayee: string | null;
  existingDate: string;
  existingAmount: number;
  existingCategory: string | null;
  existingAccount: string | null;
};

export type PreviewResult = {
  ok: boolean;
  matched: PreviewMatchedRow[];
  unmatched: ParsedRow[];
  errorCount: number;
  message?: string;
};

export type ApplyDecision = {
  updates: { id: string; row: ParsedRow }[];
  inserts: (ParsedRow & { categoryOverride?: string | null })[];
};

export async function previewCsv(formData: FormData): Promise<PreviewResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, matched: [], unmatched: [], errorCount: 0, message: "Not signed in." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, matched: [], unmatched: [], errorCount: 0, message: "No file uploaded." };
  }

  const text = await file.text();
  const { rows, errors } = parseSimplifiCsv(text);

  if (rows.length === 0) {
    const bankResult = parseBankCsv(text, "_detect_", "_detect_");
    if (bankResult.rows.length > 0) {
      return {
        ok: false,
        matched: [],
        unmatched: [],
        errorCount: 0,
        message: `This looks like a direct bank export (${bankResult.detectedFormat}), not a Quicken Simplifi CSV. To import Amex or bank transactions, go to Accounts → click your account → "Import transactions".`,
      };
    }
    return {
      ok: false,
      matched: [],
      unmatched: [],
      errorCount: errors.length,
      message: errors[0]?.message ?? "No rows parsed.",
    };
  }

  const CHUNK = 500;
  const allMatched: PreviewMatchedRow[] = [];
  const allUnmatched: ParsedRow[] = [];

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => ({ ...r, user_id: user.id }));
    const { toInsert, toUpdate } = await classifyCsvRows(supabase, user.id, chunk);

    allUnmatched.push(...(toInsert as ParsedRow[]));

    if (toUpdate.length > 0) {
      const ids = toUpdate.map((u) => u.id);
      const { data: existingRows } = await supabase
        .from("transactions")
        .select("id, payee, date, amount, category, account")
        .eq("user_id", user.id)
        .in("id", ids);

      const byId = new Map(
        (existingRows ?? []).map((r) => [
          r.id as string,
          {
            payee: r.payee as string | null,
            date: r.date as string,
            amount: Number(r.amount),
            category: r.category as string | null,
            account: r.account as string | null,
          },
        ]),
      );

      for (const { id, row } of toUpdate) {
        const ex = byId.get(id);
        allMatched.push({
          csvRow: row as ParsedRow,
          existingId: id,
          existingPayee: ex?.payee ?? null,
          existingDate: ex?.date ?? row.date,
          existingAmount: ex?.amount ?? row.amount,
          existingCategory: ex?.category ?? null,
          existingAccount: ex?.account ?? null,
        });
      }
    }
  }

  return { ok: true, matched: allMatched, unmatched: allUnmatched, errorCount: errors.length };
}

export async function applyPreviewImport(decisions: ApplyDecision): Promise<UploadResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: "Not signed in." };
  }

  const excluded = decisions.inserts.filter((r) => r.exclusion).length;
  let inserted = 0;
  let updated = 0;
  let skippedDupes = 0;

  // Apply updates.
  for (const { id, row: r } of decisions.updates) {
    const { error } = await supabase
      .from("transactions")
      .update({
        date: r.date,
        account: r.account,
        payee: r.payee,
        category: r.category || null,
        amount: r.amount,
        status: r.status,
        reviewed: r.reviewed,
        exclusion: r.exclusion,
        usage: r.usage || null,
        notes: r.notes,
        is_split: r.is_split,
        statement_name: r.statement_name,
        check_number: r.check_number,
        flag: r.flag,
        tags_csv: r.tags_csv,
        client_project: r.client_project,
        is_recurring: r.is_recurring,
        unpaid_amount: r.unpaid_amount,
        invoice: r.invoice,
      })
      .eq("id", id)
      .eq("user_id", user.id);
    if (error) {
      return { ok: false, inserted, updated, skippedDupes, excluded, parentsExcluded: 0, errorCount: 0, message: error.message };
    }
    updated++;
  }

  // Insert new rows.
  if (decisions.inserts.length > 0) {
    const CHUNK = 500;
    for (let i = 0; i < decisions.inserts.length; i += CHUNK) {
      const chunk = decisions.inserts.slice(i, i + CHUNK);
      const { data, error } = await supabase
        .from("transactions")
        .upsert(
          chunk.map(({ categoryOverride, ...r }) => {
            const cat = categoryOverride !== undefined ? (categoryOverride ?? null) : (r.category || null);
            return {
              ...r,
              user_id: user.id,
              created_via: "csv",
              category: cat,
              category_source: cat ? "csv" : null,
            };
          }),
          { onConflict: "user_id,source_hash", ignoreDuplicates: true },
        )
        .select("id");
      if (error) {
        return { ok: false, inserted, updated, skippedDupes, excluded, parentsExcluded: 0, errorCount: 0, message: error.message };
      }
      const newCount = data?.length ?? 0;
      inserted += newCount;
      skippedDupes += chunk.length - newCount;
    }
  }

  const allRows = [
    ...decisions.updates.map((u) => u.row),
    ...decisions.inserts,
  ];

  const parentsExcluded = await excludeSplitParents(supabase, user.id, allRows.filter((r) => r.is_split));
  await clearOrphanSplits(supabase, user.id, allRows);
  await autoMatchAccounts(user.id);

  revalidatePath("/personal");
  revalidatePath("/personal/reimbursements");
  revalidatePath("/personal/transactions");
  return { ok: true, inserted, updated, skippedDupes, excluded, parentsExcluded, errorCount: 0 };
}

export async function deleteAllTransactions() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("transactions").delete().eq("user_id", user.id);
  revalidatePath("/personal");
  revalidatePath("/personal/reimbursements");
  redirect("/personal");
}
