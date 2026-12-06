"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { normalizePayee } from "@/lib/cashflow";
import { candidatePayeeKeys, existingKeyToUpdate, scopedPayeeKey, type PersonalScope } from "@/lib/personal-recurring-scope";
import type { CfDeleteKeys } from "@/components/cashflow/types";
import { sideKey } from "@/lib/recurring-side";
import { deleteForSide } from "@/lib/recurring-side-server";

export async function hideAccount(acctId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("recurring_exclusions").upsert(
    { user_id: user.id, recurring_key: `cf_acct|${acctId}` },
    { onConflict: "user_id,recurring_key" },
  );
  revalidatePath("/personal/cashflow");
}

export async function showAccount(acctId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("recurring_exclusions")
    .delete()
    .eq("user_id", user.id)
    .eq("recurring_key", `cf_acct|${acctId}`);
  revalidatePath("/personal/cashflow");
}

// ── Shared cash-flow renderer actions ────────────────────────────────────────
// These mirror the Business ones one-for-one so components/cashflow/* can drive
// either side. Keys follow the same conventions: `cf_acct|<accountId>` hides an
// account, `cf|<accountId>|<payeeKey>` hides a single projected item.

export async function dismissCashflowEntry(exclusionKey: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  // A Recurring item id is hidden on this side only (lib/recurring-side.ts);
  // `cf|…` keys already belong to one account and are saved as they are.
  await supabase.from("recurring_exclusions").upsert(
    { user_id: user.id, recurring_key: sideKey("personal", exclusionKey) },
    { onConflict: "user_id,recurring_key" },
  );
  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
  revalidatePath("/global/cashflow");
}

export async function restoreCashflowAccount(exclusionKey: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  // Showing a Recurring hide again on Personal must not show it again on
  // Business too (lib/recurring-side.ts).
  await deleteForSide(supabase, "recurring_exclusions", user.id, [exclusionKey], "personal");
  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
  // A restore can bring back a Recurring-page hide, so that page has to re-read too.
  revalidatePath("/personal/recurring");
}

export async function assignCashflowItem(itemKey: string, accountPath: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("cashflow_item_assignments").upsert(
    {
      user_id: user.id,
      item_key: itemKey,
      account_path: accountPath,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key" },
  );
  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
}

export async function clearCashflowAssignment(itemKey: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase
    .from("cashflow_item_assignments")
    .delete()
    .eq("user_id", user.id)
    .eq("item_key", itemKey);
  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
}

// "≈ Match to actual" — rewrite a recurring item's stored amount from a real
// posted transaction. Upserts rather than updates so an AUTO-detected item
// (which has no manual_recurring row yet) can be corrected too; creating the row
// also suppresses its duplicate auto-detected twin.
// `person`-first so the page can pre-bind the scope. A row created without it
// lands on a key the Rental/Joint tab filters out, and the match silently does
// nothing — see lib/personal-recurring-scope.ts.
export async function matchCashflowAmountFor(
  person: PersonalScope,
  payeeKey: string,
  amount: number,
  opts?: { manualKey?: string; cadence?: string },
) {
  return matchCashflowAmount(payeeKey, amount, person, opts?.cadence);
}

export async function matchCashflowAmount(
  payeeKey: string,
  amount: number,
  person: PersonalScope = "personal",
  // The item's own schedule. A new saved row replaces the auto-detected one,
  // so saving every match as "monthly" turned a biweekly paycheck into one a
  // month.
  cadence?: string,
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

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

  if (existing) {
    await supabase
      .from("manual_recurring")
      .update({ amount, updated_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .eq("payee_key", existing);
  } else {
    await supabase.from("manual_recurring").upsert(
      {
        user_id: user.id,
        payee_raw: payeeKey,
        payee_key: scopedPayeeKey(person, payeeKey),
        amount,
        cadence: cadence || "monthly",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,payee_key" },
    );
  }

  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
  revalidatePath("/global/cashflow");
}

export async function addManualRecurring(
  acctId: string,
  payeeRaw: string,
  cadence: string,
  amount: number,
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const payeeKey = normalizePayee(payeeRaw);

  await supabase.from("manual_recurring").upsert(
    {
      user_id: user.id,
      payee_raw: payeeRaw,
      payee_key: payeeKey,
      cadence,
      amount,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,payee_key" },
  );

  await supabase.from("cashflow_item_assignments").upsert(
    {
      user_id: user.id,
      item_key: payeeKey,
      account_path: acctId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key" },
  );

  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
}

export async function deleteAutoRecurring(acctId: string, payeeKey: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("recurring_exclusions").upsert(
    { user_id: user.id, recurring_key: `cf_auto|${acctId}|${payeeKey}` },
    { onConflict: "user_id,recurring_key" },
  );
  revalidatePath("/personal/cashflow");
}

export async function moveManualRecurring(payeeKey: string, newAcctId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("cashflow_item_assignments").upsert(
    {
      user_id: user.id,
      item_key: payeeKey,
      account_path: newAcctId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key" },
  );
  revalidatePath("/personal/cashflow");
}

// Creates a personal cash flow entry (one-time or recurring).
// cadence: "once" | "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly"
// date: required only when cadence === "once"
// `person`-first variant so the page can pre-bind the scope with `.bind(null, scope)`
// and pass a real server-action reference to the client AddOneTxButton. Passing an
// inline closure across the server/client boundary throws ("Functions cannot be
// passed directly to Client Components") and crashed /global/cashflow.
export async function createPersonalOneOffEntryFor(
  person: "personal" | "lc" | "joint",
  label: string,
  amount: number,
  cadence = "once",
  date?: string,
  accountPath?: string,
) {
  return createPersonalOneOffEntry(label, amount, cadence, date, person, accountPath);
}

export async function createPersonalOneOffEntry(
  label: string,
  amount: number,
  cadence = "once",
  date?: string,
  person: "personal" | "lc" | "joint" = "personal",
  accountPath?: string,
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  const prefix = person === "lc" ? "lc|" : person === "joint" ? "joint|" : "";
  const isOneOff = cadence === "once";
  const ts = Date.now();
  const payeeKey = isOneOff ? `${prefix}oneoff-${ts}` : `${prefix}${slugLabel(label)}`;
  await supabase.from("manual_recurring").upsert(
    {
      user_id: user.id,
      payee_raw: label,
      payee_key: payeeKey,
      amount,
      cadence: isOneOff ? "monthly" : cadence,
      category: isOneOff && date ? `oneoff:${date}` : null,
    },
    { onConflict: "user_id,payee_key" },
  );
  // Pin it to the account the user was looking at. Without an assignment row
  // resolveAccountId() guesses (payee history, else the biggest checking
  // account) — which is why a new entry could vanish from the account the user
  // added it on.
  if (accountPath) await assignTo(payeeKey, accountPath);
  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
  if (!isOneOff) revalidatePath("/personal/recurring");
}

// A move between two of the user's own accounts: money out of one, into the
// other. Stored as two ordinary entries, each pinned to its account, so every
// existing edit/dismiss/override path keeps working on them.
export async function createPersonalTransferFor(
  person: "personal" | "lc" | "joint",
  label: string,
  amount: number,
  cadence: string,
  date: string | undefined,
  from: { path: string; label: string },
  to: { path: string; label: string },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  if (!from.path || !to.path || from.path === to.path) return;

  // A card can never pay off another card — mirrors the client-side filtering
  // in AddOneTxButton, re-checked here in case a request bypasses the UI.
  const { data: acctRows } = await supabase
    .from("plaid_accounts")
    .select("id, type")
    .in("id", [from.path, to.path]);
  const isCredit = (path: string) => (acctRows ?? []).find((r) => r.id === path)?.type === "credit";
  if (isCredit(from.path) && isCredit(to.path)) return;

  const prefix = person === "lc" ? "lc|" : person === "joint" ? "joint|" : "";
  const isOneOff = cadence === "once";
  const ts = Date.now();
  const base = label.trim() || "Transfer";
  const amt = Math.abs(amount);

  const legs = [
    { raw: `${base} → ${to.label}`.trim(), amount: -amt, path: from.path, tag: "out" },
    { raw: `${base} ← ${from.label}`.trim(), amount: amt, path: to.path, tag: "in" },
  ];

  for (const leg of legs) {
    const payeeKey = isOneOff ? `${prefix}oneoff-${ts}-${leg.tag}` : `${prefix}${slugLabel(leg.raw)}`;
    await supabase.from("manual_recurring").upsert(
      {
        user_id: user.id,
        payee_raw: leg.raw,
        payee_key: payeeKey,
        amount: leg.amount,
        cadence: isOneOff ? "monthly" : cadence,
        category: isOneOff && date ? `oneoff:${date}` : null,
      },
      { onConflict: "user_id,payee_key" },
    );
    await assignTo(payeeKey, leg.path);
  }

  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
  if (!isOneOff) revalidatePath("/personal/recurring");
}

function slugLabel(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

async function assignTo(payeeKey: string, accountPath: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("cashflow_item_assignments").upsert(
    {
      user_id: user.id,
      item_key: payeeKey,
      account_path: accountPath,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key" },
  );
}

export async function renameManualRecurring(payeeKey: string, newName: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  const trimmed = newName.trim();
  if (!trimmed) return;
  await supabase.from("manual_recurring")
    .update({ payee_raw: trimmed, updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("payee_key", payeeKey);
  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
}

export async function deleteManualRecurring(payeeKey: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  await Promise.all([
    supabase.from("manual_recurring").delete().eq("user_id", user.id).eq("payee_key", payeeKey),
    supabase.from("cashflow_item_assignments").delete().eq("user_id", user.id).eq("item_key", payeeKey),
  ]);

  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
}

// Deletes a hand-entered entry and everything keyed to it. `manualKey` is the
// full `manual_recurring.payee_key`, scope prefix and all.
//
// Mirrors deleteBusinessEntry — same tables, same order, because both sides
// spread one entry across the same four places. Leaving any of them behind is
// how a deleted item comes back: a stale `recurring_exclusions` row makes the
// NEXT entry of that name invisible, a stale override rewrites whatever lands
// on that date, and the Bill Pay twin keeps billing on its own.
export async function deletePersonalEntry(
  keys: CfDeleteKeys,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase
    .from("manual_recurring")
    .delete()
    .eq("user_id", user.id)
    .eq("payee_key", keys.manualKey);
  if (error) return { ok: false, message: error.message };

  await Promise.all([
    supabase
      .from("cashflow_item_assignments")
      .delete()
      .eq("user_id", user.id)
      .eq("item_key", keys.assignmentKey),
    // This side's hide marks only; a Business item of the same name keeps its own.
    deleteForSide(supabase, "recurring_exclusions", user.id, keys.exclusionKeys, "personal"),
    keys.overrideKeys.length
      ? supabase
          .from("cashflow_instance_overrides")
          .delete()
          .eq("user_id", user.id)
          .in("item_key", keys.overrideKeys)
      : Promise.resolve(),
    // The Bill Pay row this entry spawned. Bills Chris added on the Bill Pay
    // tab itself carry no source_recurring_key, so they're never touched —
    // and without this the auto-importer there would keep the twin alive
    // after its recurring row is gone.
    supabase
      .from("recurring_bills")
      .delete()
      .eq("user_id", user.id)
      .eq("source_recurring_key", keys.manualKey),
  ]);

  revalidatePath("/personal/cashflow");
  revalidatePath("/personal/recurring");
  revalidatePath("/bills");
  revalidatePath("/global/cashflow");
  return { ok: true };
}
