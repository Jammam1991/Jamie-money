"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { detectRecurring, normalizePayee, type CashflowTx } from "@/lib/cashflow";
import { isPerson, PERSON_COOKIE } from "@/lib/person";
import { PLANNED_KEY_PREFIX } from "@/lib/recurring-planned";
import { candidatePayeeKeys, existingKeyToUpdate, scopedPayeeKey, type PersonalScope } from "@/lib/personal-recurring-scope";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { fetchLinkedBankMasks, isBankPath } from "@/lib/business-lines";
import { todayLocalISO } from "@/lib/date-utils";
import { asRecurringSide, type RecurringSide } from "@/lib/recurring-side";
import { prepareSideWrite } from "@/lib/recurring-side-server";

export async function saveRecurringGroup(
  recurringKey: string,
  groupName: string,
  // Which side owns this folder. recurring_groups is shared across Personal and
  // Business (keys are prefix-stripped, so the same payee can exist on both), so
  // every read/write is scoped. Personal is the default for legacy callers.
  scope: string = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const trimmed = groupName.trim();
  if (!trimmed) {
    await supabase.from("recurring_groups").delete()
      .eq("user_id", user.id).eq("recurring_key", recurringKey).eq("scope", scope);
  } else {
    const { error } = await supabase.from("recurring_groups").upsert(
      { user_id: user.id, recurring_key: recurringKey, group_name: trimmed, scope, updated_at: new Date().toISOString() },
      { onConflict: "user_id,recurring_key,scope" },
    );
    if (error) return { ok: false, message: error.message };
  }
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  return { ok: true };
}

export async function deleteRecurringGroup(
  groupName: string,
  scope: string = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  await supabase.from("recurring_groups").delete()
    .eq("user_id", user.id).eq("group_name", groupName.trim()).eq("scope", scope);
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/global/recurring");
  return { ok: true };
}

// Persist the up/down order of the recurring-page section cards for one side.
// Stored as a single ordered array of section keys per (user, scope). Keys not
// in the array fall back to their default code position when rendering.
export async function saveRecurringSectionOrder(
  scope: string,
  orderedKeys: string[],
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase.from("recurring_section_order").upsert(
    { user_id: user.id, scope, keys: orderedKeys, updated_at: new Date().toISOString() },
    { onConflict: "user_id,scope" },
  );
  if (error) return { ok: false, message: error.message };
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/global/recurring");
  return { ok: true };
}

export async function renameRecurringGroup(
  oldName: string,
  newName: string,
  scope: string = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const trimmed = newName.trim();
  if (!trimmed) return { ok: false, message: "Name cannot be empty." };

  const { error } = await supabase.from("recurring_groups")
    .update({ group_name: trimmed, updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("group_name", oldName.trim())
    .eq("scope", scope);
  if (error) return { ok: false, message: error.message };

  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/global/recurring");
  return { ok: true };
}

/**
 * Rename a built-in (fixed) section — Income, Spending, Credit Cards, etc.
 * These buckets aren't backed by group rows, so the custom title is stored as a
 * sentinel row in recurring_labels (recurring_key = "__section__|<key>"). The
 * key never matches a real recurring item, so it's inert everywhere else.
 * An empty name clears the override and restores the default title.
 */
export async function renameRecurringSection(
  sectionKey: string,
  newName: string,
  side: RecurringSide = "personal",
): Promise<{ ok: boolean; message?: string }> {
  return saveRecurringLabel(`__section__|${sectionKey}`, newName, side);
}

// Renames, hides and dates are kept per side: the item id is the same on
// Personal and Business, so without `side` a change on one side changed the
// other side's item of the same name too. See lib/recurring-side.ts.
export async function saveRecurringLabel(
  recurringKey: string,
  label: string,
  side: RecurringSide = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const prep = await prepareSideWrite(supabase, "recurring_labels", user.id, recurringKey, asRecurringSide(side));
  if (prep.error) return { ok: false, message: prep.error };
  const trimmed = label.trim();
  if (!trimmed) {
    const { error } = await supabase.from("recurring_labels").delete()
      .eq("user_id", user.id).eq("recurring_key", prep.key);
    if (error) return { ok: false, message: error.message };
  } else {
    const { error } = await supabase.from("recurring_labels").upsert(
      { user_id: user.id, recurring_key: prep.key, label: trimmed, updated_at: new Date().toISOString() },
      { onConflict: "user_id,recurring_key" },
    );
    if (error) return { ok: false, message: error.message };
  }
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  return { ok: true };
}

export async function excludeRecurring(
  recurringKey: string,
  side: RecurringSide = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const prep = await prepareSideWrite(supabase, "recurring_exclusions", user.id, recurringKey, asRecurringSide(side));
  if (prep.error) return { ok: false, message: prep.error };
  const { error } = await supabase.from("recurring_exclusions").upsert(
    { user_id: user.id, recurring_key: prep.key },
    { onConflict: "user_id,recurring_key" },
  );
  if (error) return { ok: false, message: error.message };
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  // The forecast honours these keys as well — without these the hide didn't
  // show up on Cash Flow until that page happened to re-render.
  revalidatePath("/personal/cashflow");
  revalidatePath("/business/cashflow");
  revalidatePath("/global/cashflow");
  return { ok: true };
}

export async function addManualRecurring(params: {
  payeeRaw: string;
  payeeKey: string;
  cadence: string;
  amount: number;
  category: string | null;
  account?: string | null;
  profile?: string | null;
  oldPayeeKey?: string | null;
}): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // If the key is changing (profile/prefix change), delete the old row first
  // so we don't end up with the same item on two tabs.
  if (params.oldPayeeKey && params.oldPayeeKey !== params.payeeKey) {
    await supabase.from("manual_recurring").delete()
      .eq("user_id", user.id).eq("payee_key", params.oldPayeeKey);
  }

  const basePayload = {
    user_id: user.id,
    payee_raw: params.payeeRaw,
    payee_key: params.payeeKey,
    cadence: params.cadence,
    amount: params.amount,
    category: params.category,
    updated_at: new Date().toISOString(),
  };
  // Account + profile columns are new — fall back to the legacy payload if the
  // migration hasn't been applied to this database yet.
  const fullPayload = {
    ...basePayload,
    account: params.account ?? null,
    profile: params.profile ?? null,
  };

  // When editing an existing row whose key hasn't changed, use a direct UPDATE
  // rather than upsert — upsert can silently insert a second row if there is
  // any mismatch in the conflict-column values. UPDATE is unambiguous.
  const isKeyUnchanged = params.oldPayeeKey && params.oldPayeeKey === params.payeeKey;

  let { error } = isKeyUnchanged
    ? await supabase.from("manual_recurring").update(fullPayload)
        .eq("user_id", user.id).eq("payee_key", params.oldPayeeKey!)
    : await supabase.from("manual_recurring").upsert(fullPayload, { onConflict: "user_id,payee_key" });

  if (error && /column .*(account|profile).* does not exist/i.test(error.message)) {
    ({ error } = isKeyUnchanged
      ? await supabase.from("manual_recurring").update(basePayload)
          .eq("user_id", user.id).eq("payee_key", params.oldPayeeKey!)
      : await supabase.from("manual_recurring").upsert(basePayload, { onConflict: "user_id,payee_key" }));
  }
  if (error) return { ok: false, message: error.message };
  revalidatePath("/personal/recurring");
  revalidatePath("/personal/transactions");
  revalidatePath("/business/recurring");

  // Auto-create a Bill Pay entry for monthly personal expenses so they appear
  // on the monthly checklist without a second manual step.
  if (params.cadence === "monthly" && params.amount < 0 && !params.payeeKey.startsWith("biz|")) {
    try {
      const { syncRecurringToBill } = await import("@/app/bills/actions");
      await syncRecurringToBill({
        payeeRaw: params.payeeRaw,
        payeeKey: params.payeeKey,
        amount: params.amount,
      });
    } catch {
      // Non-fatal — bill sync failure shouldn't block the recurring save.
    }
  }

  return { ok: true };
}

// "Apply to all future" amount change from the Cash Flow calendar. Every
// projected personal cash-flow row is backed by a manual_recurring row (personal
// only projects pinned manual items — auto-detected ones are suggestions, not
// projections), so a plain UPDATE by payee_key is sufficient. payeeKey is the
// full stored key ("venmo rent", "lc|…", "joint|…").
// "Apply to all future" amount change. Upserts rather than updating blindly so
// it works for AUTO-detected items too — those have no manual_recurring row yet,
// and creating one also suppresses the duplicate auto-detected projection
// (detectRecurring skips payees that already exist in manual_recurring).
// payeeRaw/cadence are only consulted when the row has to be created.
/**
 * `person`-first variant so a page can pre-bind the scope with
 * `.bind(null, scope)` and hand a real server-action reference to a client
 * component. Without the scope, an edit made on the Rental or Joint tab creates
 * a key that tab can't read back — see lib/personal-recurring-scope.ts.
 */
export async function updatePersonalRecurringAmountFor(
  person: PersonalScope,
  payeeKey: string,
  amount: number,
  payeeRaw?: string,
  cadence?: string,
): Promise<{ ok: boolean; message?: string }> {
  return updatePersonalRecurringAmount(payeeKey, amount, payeeRaw, cadence, person);
}

export async function updatePersonalRecurringAmount(
  payeeKey: string,
  amount: number,
  payeeRaw?: string,
  cadence?: string,
  person: PersonalScope = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // An auto-detected item hands over a bare payee and has no row yet; a manual
  // one hands over its own already-scoped key. Check both before creating.
  const { data: existingRows } = await supabase
    .from("manual_recurring")
    .select("payee_key")
    .eq("user_id", user.id)
    .in("payee_key", candidatePayeeKeys(person, payeeKey));
  const existing = existingKeyToUpdate(
    person,
    payeeKey,
    (existingRows ?? []).map((r) => r.payee_key as string),
  );

  const { error } = existing
    ? await supabase
        .from("manual_recurring")
        .update({ amount, updated_at: new Date().toISOString() })
        .eq("user_id", user.id)
        .eq("payee_key", existing)
    : await supabase.from("manual_recurring").upsert(
        {
          user_id: user.id,
          payee_raw: payeeRaw ?? payeeKey,
          payee_key: scopedPayeeKey(person, payeeKey),
          amount,
          cadence: cadence ?? "monthly",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,payee_key" },
      );
  if (error) return { ok: false, message: error.message };
  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
  revalidatePath("/global/cashflow");
  return { ok: true };
}

export async function removeManualRecurring(
  recurringKey: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // recurringKey is one of:
  //   prefixed DB key   → "biz|foo", "lc|foo", "joint|foo", "jm|foo"  use as-is
  //   legacy synth id   → "normalizedpayee|sign|cadence"      take first segment
  const payeeKey = /^(?:biz|lc|joint|jm)\|/.test(recurringKey)
    ? recurringKey
    : (recurringKey.split("|")[0] ?? recurringKey);
  await supabase.from("manual_recurring").delete()
    .eq("user_id", user.id).eq("payee_key", payeeKey);
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/personal/transactions");
  revalidatePath("/personal/cashflow");
  revalidatePath("/business/cashflow");
  revalidatePath("/global/cashflow");
  return { ok: true };
}

export async function searchTransactionsForRecurring(params: {
  usage: string;
  q?: string;
  category?: string;
  startDate?: string;
  endDate?: string;
  minAmount?: number | null;
  maxAmount?: number | null;
  limit?: number;
}): Promise<{
  ok: boolean;
  rows: Array<{
    id: string;
    date: string;
    payee: string;
    category: string | null;
    amount: number;
    account: string | null;
  }>;
  message?: string;
}> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, rows: [], message: "Not signed in." };

  const limit = Math.min(Math.max(params.limit ?? 100, 1), 500);

  // Business search hits a different table (business_transactions joined to
  // business_transaction_lines). Branch early.
  if (params.usage === "Business") {
    let bq = supabase
      .from("business_transactions")
      .select("id, date, name, memo, type, business_transaction_lines(classification, account_path, debit, credit)")
      // NOTE: `type` is used below to sign the fallback amount for entries whose
      // cash leg isn't a name-matched bank account (e.g. equity/A-R-only splits).
      .eq("user_id", user.id);

    if (params.q && params.q.trim()) {
      const term = params.q.trim().replace(/[%_]/g, "\\$&");
      bq = bq.or(`name.ilike.%${term}%,memo.ilike.%${term}%`);
    }
    if (params.startDate) bq = bq.gte("date", params.startDate);
    if (params.endDate) bq = bq.lte("date", params.endDate);

    const { data, error } = await bq.order("date", { ascending: false }).limit(limit);
    if (error) return { ok: false, rows: [], message: error.message };

    type LineLite = { classification: string; account_path: string; debit: number; credit: number };
    type BizTx = {
      id: string;
      date: string;
      name: string | null;
      memo: string | null;
      type: string | null;
      business_transaction_lines: LineLite[];
    };

    const bankMasks = await fetchLinkedBankMasks(supabase, user.id);
    let rows = ((data ?? []) as unknown as BizTx[]).map((tx) => {
      let bank = 0;
      let incomeNet = 0;
      let expenseNet = 0;
      let leafCat: string | null = null;
      let bankAcct: string | null = null;
      let totalDebit = 0;
      let totalCredit = 0;
      for (const l of tx.business_transaction_lines ?? []) {
        const d = Number(l.debit) || 0;
        const c = Number(l.credit) || 0;
        totalDebit += d;
        totalCredit += c;
        const leaf = l.account_path.split(":").pop() ?? null;
        if (l.classification === "asset" && isBankPath(l.account_path, bankMasks)) {
          bank += d - c;
          if (!bankAcct) bankAcct = leaf;
        } else if (l.classification === "income") {
          incomeNet += c - d;
          if (!leafCat) leafCat = leaf;
        } else if (l.classification === "expense" || l.classification === "other_expense" || l.classification === "cogs") {
          expenseNet += d - c;
          if (!leafCat) leafCat = leaf;
        }
      }
      let amount = bank !== 0 ? bank : incomeNet - expenseNet;
      // Fallback: some entries have no name-matched bank line and no income/
      // expense line (e.g. a bill split into equity Distributions + A/R, paid
      // from a bank account isBankPath can't identify). Their amount would
      // otherwise show $0.00. A balanced entry has total debits == total
      // credits, so that total is the transaction size; sign it by type.
      if (amount === 0) {
        const total = Math.max(totalDebit, totalCredit);
        if (total !== 0) {
          const inflow = tx.type === "Income" || tx.type === "Deposit";
          amount = inflow ? total : -total;
        }
      }
      return {
        id: tx.id,
        date: tx.date,
        payee: (tx.name ?? tx.memo ?? "").trim(),
        category: leafCat,
        amount,
        account: bankAcct,
      };
    });

    if (params.category && params.category.trim()) {
      const want = params.category.trim().toLowerCase();
      rows = rows.filter((r) => (r.category ?? "").toLowerCase() === want);
    }
    if (typeof params.minAmount === "number") rows = rows.filter((r) => Math.abs(r.amount) >= params.minAmount!);
    if (typeof params.maxAmount === "number") rows = rows.filter((r) => Math.abs(r.amount) <= params.maxAmount!);

    return { ok: true, rows };
  }

  // Personal / LC / Joint / ALL — query the personal transactions table.
  const usageFilter: string | string[] =
    params.usage === "Lennon Court"
      ? "Lennon Court"
      : params.usage === "Joint"
      ? "Joint"
      : params.usage === "ALL" || params.usage === "All"
      ? ["Personal", "Lennon Court", "Joint"]
      : ["Personal", "Lennon Court", "Joint"].includes(params.usage)
      ? params.usage
      : "Personal";

  let q = supabase
    .from("transactions")
    .select("id,date,payee,category,amount,account")
    .eq("user_id", user.id)
    .eq("exclusion", false)
    .eq("is_split_parent", false);

  q = Array.isArray(usageFilter) ? q.in("usage", usageFilter) : q.eq("usage", usageFilter);

  if (params.q && params.q.trim()) {
    const term = params.q.trim().replace(/[%_]/g, "\\$&");
    q = q.ilike("payee", `%${term}%`);
  }
  if (params.category && params.category.trim()) {
    q = q.eq("category", params.category.trim());
  }
  if (params.startDate) q = q.gte("date", params.startDate);
  if (params.endDate) q = q.lte("date", params.endDate);
  if (typeof params.minAmount === "number" || typeof params.maxAmount === "number") {
    const min = typeof params.minAmount === "number" ? params.minAmount : 0;
    const max = typeof params.maxAmount === "number" ? params.maxAmount : 999999999;
    q = q.or(
      `and(amount.gte.${min},amount.lte.${max}),and(amount.gte.${-max},amount.lte.${-min})`
    );
  }

  const { data, error } = await q.order("date", { ascending: false }).limit(limit);
  if (error) return { ok: false, rows: [], message: error.message };

  const rows = (data ?? []).map((r) => ({
    id: r.id as string,
    date: r.date as string,
    payee: (r.payee as string | null) ?? "",
    category: (r.category as string | null) ?? null,
    amount: Number(r.amount),
    account: (r.account as string | null) ?? null,
  }));
  return { ok: true, rows };
}

export async function saveRecurringNextDate(
  recurringKey: string,
  nextDate: string | null,
  side: RecurringSide = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const prep = await prepareSideWrite(supabase, "recurring_next_dates", user.id, recurringKey, asRecurringSide(side));
  if (prep.error) return { ok: false, message: prep.error };
  if (!nextDate) {
    const { error } = await supabase.from("recurring_next_dates").delete()
      .eq("user_id", user.id).eq("recurring_key", prep.key);
    if (error) return { ok: false, message: error.message };
  } else {
    const { error } = await supabase.from("recurring_next_dates").upsert(
      { user_id: user.id, recurring_key: prep.key, next_date: nextDate, updated_at: new Date().toISOString() },
      { onConflict: "user_id,recurring_key" },
    );
    if (error) return { ok: false, message: error.message };
  }
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/global/recurring");
  revalidatePath("/personal/cashflow");
  revalidatePath("/business/cashflow");
  revalidatePath("/global/cashflow");
  return { ok: true };
}

export async function saveRecurringPlannedDate(
  recurringKey: string,
  plannedDate: string | null,
  side: RecurringSide = "personal",
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // Stored in the same recurring_next_dates table as the Due override, but under
  // a sentinel key prefix so the two stay independent. See lib/recurring-planned.ts.
  // Kept per side like the Due date (lib/recurring-side.ts).
  const prep = await prepareSideWrite(
    supabase, "recurring_next_dates", user.id, `${PLANNED_KEY_PREFIX}${recurringKey}`, asRecurringSide(side),
  );
  if (prep.error) return { ok: false, message: prep.error };
  const storageKey = prep.key;

  if (!plannedDate) {
    const { error } = await supabase.from("recurring_next_dates").delete()
      .eq("user_id", user.id).eq("recurring_key", storageKey);
    if (error) return { ok: false, message: error.message };
  } else {
    const { error } = await supabase.from("recurring_next_dates").upsert(
      { user_id: user.id, recurring_key: storageKey, next_date: plannedDate, updated_at: new Date().toISOString() },
      { onConflict: "user_id,recurring_key" },
    );
    if (error) return { ok: false, message: error.message };
  }
  // The cash-flow forecast reads this date too (see nextOccurrenceOverrides),
  // so its pages have to be revalidated alongside the Recurring pages.
  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/global/recurring");
  revalidatePath("/personal/cashflow");
  revalidatePath("/business/cashflow");
  revalidatePath("/global/cashflow");
  return { ok: true };
}

export async function bulkImportDetectedRecurring(): Promise<{
  ok: boolean;
  imported: number;
  message?: string;
}> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, imported: 0, message: "Not signed in." };

  // Determine which person's transactions to scan based on current cookie
  const store = await cookies();
  const personRaw = store.get(PERSON_COOKIE)?.value;
  const person = isPerson(personRaw) ? personRaw : "chris";
  const prefix =
    person === "lennon" ? "lc|" : person === "joint" ? "joint|" : person === "jamie" ? "jm|" : "";
  const usageValues =
    person === "lennon" ? ["Lennon Court"] :
    person === "joint" ? ["Joint"] :
    person === "all" ? ["Personal", "Lennon Court", "Joint"] :
    person === "combined" ? ["Personal", "Lennon Court"] :
    ["Personal"];

  // California's date: on UTC every evening was already "tomorrow", so next-due
  // and overdue guesses ran a day ahead.
  const today = todayLocalISO();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 365);
  const cutoffIso = cutoff.toISOString().slice(0, 10);

  // PostgREST caps every response at 1,000 rows, so page through the full set
  // instead of asking for a limit it will silently ignore. The query has to be
  // rebuilt per page — builders are thenable and single-use.
  const { data: txData } = await fetchAllRows((from, to) => {
    let txQuery = supabase
      .from("transactions")
      .select("date,payee,category,amount")
      .eq("user_id", user.id)
      .eq("exclusion", false)
      .gte("date", cutoffIso);
    txQuery = usageValues.length === 1
      ? txQuery.eq("usage", usageValues[0]!)
      : txQuery.in("usage", usageValues);
    return txQuery
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
  });

  const cfTxs: CashflowTx[] = (txData ?? []).map((r) => ({
    date: r.date,
    payee: r.payee ?? "",
    category: r.category && r.category !== "NA" ? r.category : null,
    amount: Number(r.amount),
  }));

  const detected = detectRecurring(cfTxs, { lookbackDays: 365, referenceDate: today });
  if (detected.length === 0) return { ok: true, imported: 0 };

  const { data: existing } = await supabase
    .from("manual_recurring")
    .select("payee_key")
    .eq("user_id", user.id);

  // Normalize existing keys (strip prefix) for dedup comparison
  const existingNormalized = new Set(
    (existing ?? []).map((r) => normalizePayee((r.payee_key as string).replace(/^(?:lc|joint|biz|jm)\|/, ""))),
  );

  const rows = detected
    .filter((r) => !existingNormalized.has(normalizePayee(r.payee)))
    .map((r) => ({
      user_id: user.id,
      payee_raw: r.payee,
      payee_key: prefix + normalizePayee(r.payee),
      cadence: r.cadence,
      amount: r.amount,
      category: r.category,
      updated_at: new Date().toISOString(),
    }));

  if (rows.length === 0) return { ok: true, imported: 0 };

  const { error } = await supabase.from("manual_recurring").upsert(rows, {
    onConflict: "user_id,payee_key",
  });
  if (error) return { ok: false, imported: 0, message: error.message };

  revalidatePath("/personal/recurring");
  revalidatePath("/business/recurring");
  revalidatePath("/personal/transactions");
  return { ok: true, imported: rows.length };
}
