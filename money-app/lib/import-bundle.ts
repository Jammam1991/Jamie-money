import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { fetchBusinessCandidates, findBusinessFuzzyMatch } from "@/lib/dedup";
import type { ParsedQboBundle } from "@/lib/qbo-parse";

export type ImportResult = {
  ok: boolean;
  message?: string;
  warnings: string[];
  counts: {
    accounts: number;
    transactions: number;
    transactionLines: number;
    customers: number;
    vendors: number;
    employees: number;
    skippedDupes: number;
    invoices: number;
    bills: number;
  };
};

export const EMPTY_COUNTS = {
  accounts: 0,
  transactions: 0,
  transactionLines: 0,
  customers: 0,
  vendors: 0,
  employees: 0,
  skippedDupes: 0,
  invoices: 0,
  bills: 0,
};

export async function importBundle(
  supabase: SupabaseClient,
  userId: string,
  bundle: ParsedQboBundle,
): Promise<ImportResult> {
  const result: ImportResult = { ok: true, warnings: bundle.warnings, counts: { ...EMPTY_COUNTS } };

  // ─── 1. Accounts ─────────────────────────────────────────────────
  if (bundle.accounts.length > 0) {
    const accountRows = bundle.accounts.map((a) => ({
      user_id: userId,
      name: a.name,
      path: a.path,
      classification: a.classification,
      type: a.type,
    }));
    const CHUNK = 500;
    for (let i = 0; i < accountRows.length; i += CHUNK) {
      const { error } = await supabase
        .from("business_accounts")
        .upsert(accountRows.slice(i, i + CHUNK), { onConflict: "user_id,path", ignoreDuplicates: true });
      if (error) return { ...result, ok: false, message: `Accounts: ${error.message}` };
    }
    result.counts.accounts = accountRows.length;
  }

  const accountIdMap = new Map<string, string>();
  const accountClassMap = new Map<string, string>(); // DB classification overrides QBO
  {
    const { data, error } = await supabase
      .from("business_accounts")
      .select("id, path, classification")
      .eq("user_id", userId);
    if (error) return { ...result, ok: false, message: `Account lookup: ${error.message}` };
    for (const a of data ?? []) {
      accountIdMap.set(a.path, a.id);
      if (a.classification) accountClassMap.set(a.path, a.classification);
    }
  }

  // ─── 2. Contacts ─────────────────────────────────────────────────
  if (bundle.customers.length > 0) {
    const rows = bundle.customers.map((c) => ({ user_id: userId, ...c }));
    const { error } = await supabase
      .from("business_customers")
      .upsert(rows, { onConflict: "user_id,name", ignoreDuplicates: false });
    if (error) return { ...result, ok: false, message: `Customers: ${error.message}` };
    result.counts.customers = rows.length;
  }
  if (bundle.vendors.length > 0) {
    const rows = bundle.vendors.map((v) => ({ user_id: userId, ...v }));
    const { error } = await supabase
      .from("business_vendors")
      .upsert(rows, { onConflict: "user_id,name", ignoreDuplicates: false });
    if (error) return { ...result, ok: false, message: `Vendors: ${error.message}` };
    result.counts.vendors = rows.length;
  }
  if (bundle.employees.length > 0) {
    const rows = bundle.employees.map((e) => ({ user_id: userId, ...e }));
    const { error } = await supabase
      .from("business_employees")
      .upsert(rows, { onConflict: "user_id,name", ignoreDuplicates: false });
    if (error) return { ...result, ok: false, message: `Employees: ${error.message}` };
    result.counts.employees = rows.length;
  }

  // ─── 3. Transactions + lines ──────────────────────────────────────
  const txCHUNK = 250;
  let lineInserts: {
    transaction_id: string;
    user_id: string;
    account_id: string | null;
    account_path: string;
    classification: string;
    memo: string | null;
    debit: number;
    credit: number;
    line_order: number;
  }[] = [];

  const claimedExistingIds = new Set<string>();

  for (let i = 0; i < bundle.transactions.length; i += txCHUNK) {
    const slice = bundle.transactions.slice(i, i + txCHUNK);
    const sliceDates = slice.map((t) => t.date);
    const byKey = await fetchBusinessCandidates(supabase, userId, sliceDates);
    const toInsert = slice.filter((t) => {
      const matchId = findBusinessFuzzyMatch(
        byKey,
        t.date,
        t.amount,
        t.name,
        t.source_hash,
        claimedExistingIds,
      );
      if (matchId) {
        claimedExistingIds.add(matchId);
        result.counts.skippedDupes++;
        return false;
      }
      return true;
    });

    if (toInsert.length === 0) continue;

    const headers = toInsert.map((t) => ({
      user_id: userId,
      date: t.date,
      type: t.type,
      num: t.num,
      name: t.name,
      memo: t.memo,
      amount: t.amount,
      source_hash: t.source_hash,
    }));
    const { data, error } = await supabase
      .from("business_transactions")
      .upsert(headers, { onConflict: "user_id,source_hash", ignoreDuplicates: true })
      .select("id, source_hash");
    if (error) return { ...result, ok: false, message: `Transactions: ${error.message}` };

    const newIdByHash = new Map<string, string>();
    for (const r of data ?? []) newIdByHash.set(r.source_hash, r.id);
    result.counts.transactions += newIdByHash.size;
    result.counts.skippedDupes += toInsert.length - newIdByHash.size;

    for (const t of toInsert) {
      const txId = newIdByHash.get(t.source_hash);
      if (!txId) continue;
      for (const l of t.lines) {
        lineInserts.push({
          transaction_id: txId,
          user_id: userId,
          account_id: accountIdMap.get(l.account_path) ?? null,
          account_path: l.account_path,
          // Use DB classification if the account already exists — this preserves
          // manual overrides (e.g. Refunds/Chargebacks reclassified to "income")
          // so they don't revert to QBO's "expense" on every sync.
          classification: accountClassMap.get(l.account_path) ?? l.classification,
          memo: l.memo,
          debit: l.debit,
          credit: l.credit,
          line_order: l.line_order,
        });
      }
    }

    if (lineInserts.length >= 1000) {
      const { error: lineErr } = await supabase.from("business_transaction_lines").insert(lineInserts);
      if (lineErr) return { ...result, ok: false, message: `Lines: ${lineErr.message}` };
      result.counts.transactionLines += lineInserts.length;
      lineInserts = [];
    }
  }

  if (lineInserts.length > 0) {
    const { error: lineErr } = await supabase.from("business_transaction_lines").insert(lineInserts);
    if (lineErr) return { ...result, ok: false, message: `Lines: ${lineErr.message}` };
    result.counts.transactionLines += lineInserts.length;
  }

  // ─── 4. Parent_id on accounts ────────────────────────────────────
  const { data: allAccounts } = await supabase
    .from("business_accounts")
    .select("id, path")
    .eq("user_id", userId);
  const fullMap = new Map<string, string>();
  for (const a of allAccounts ?? []) fullMap.set(a.path, a.id);

  const parentUpdates: { id: string; parent_id: string }[] = [];
  for (const [path, id] of fullMap.entries()) {
    const parts = path.split(":");
    if (parts.length > 1) {
      const parentPath = parts.slice(0, -1).join(":");
      const parentId = fullMap.get(parentPath);
      if (parentId) parentUpdates.push({ id, parent_id: parentId });
    }
  }
  const PARENT_CHUNK = 50;
  for (let i = 0; i < parentUpdates.length; i += PARENT_CHUNK) {
    await Promise.all(
      parentUpdates.slice(i, i + PARENT_CHUNK).map(({ id, parent_id }) =>
        supabase.from("business_accounts").update({ parent_id }).eq("id", id).eq("user_id", userId),
      ),
    );
  }

  // ─── 5. Invoices + bills ─────────────────────────────────────────
  const { data: customerRows } = await supabase.from("business_customers").select("id, name").eq("user_id", userId);
  const customerIdByName = new Map<string, string>(customerRows?.map((c) => [c.name, c.id]) ?? []);
  const { data: vendorRows } = await supabase.from("business_vendors").select("id, name").eq("user_id", userId);
  const vendorIdByName = new Map<string, string>(vendorRows?.map((v) => [v.name, v.id]) ?? []);

  const { data: existingInvHashes } = await supabase
    .from("business_invoices")
    .select("source_hash")
    .eq("user_id", userId)
    .not("source_hash", "is", null);
  const existingInvSet = new Set(existingInvHashes?.map((r) => r.source_hash) ?? []);

  const { data: existingBillHashes } = await supabase
    .from("business_bills")
    .select("source_hash")
    .eq("user_id", userId)
    .not("source_hash", "is", null);
  const existingBillSet = new Set(existingBillHashes?.map((r) => r.source_hash) ?? []);

  const newInvoices = bundle.transactions
    .filter((t) => t.type.toLowerCase() === "invoice" && !existingInvSet.has(t.source_hash))
    .map((t) => ({
      user_id: userId,
      customer_id: t.name ? (customerIdByName.get(t.name) ?? null) : null,
      customer_name: t.name,
      invoice_number: t.num,
      issue_date: t.date,
      amount: t.amount,
      amount_paid: 0,
      status: "open",
      notes: t.memo,
      source_hash: t.source_hash,
    }));
  if (newInvoices.length > 0) {
    const { error: invErr } = await supabase.from("business_invoices").insert(newInvoices);
    if (invErr) return { ...result, ok: false, message: `Invoices: ${invErr.message}` };
    result.counts.invoices = newInvoices.length;
  }

  const newBills = bundle.transactions
    .filter((t) => t.type.toLowerCase() === "bill" && !existingBillSet.has(t.source_hash))
    .map((t) => ({
      user_id: userId,
      vendor_id: t.name ? (vendorIdByName.get(t.name) ?? null) : null,
      vendor_name: t.name,
      bill_number: t.num,
      issue_date: t.date,
      amount: t.amount,
      amount_paid: 0,
      status: "open",
      notes: t.memo,
      source_hash: t.source_hash,
    }));
  if (newBills.length > 0) {
    const { error: billErr } = await supabase.from("business_bills").insert(newBills);
    if (billErr) return { ...result, ok: false, message: `Bills: ${billErr.message}` };
    result.counts.bills = newBills.length;
  }

  revalidatePath("/business", "layout");
  return result;
}
