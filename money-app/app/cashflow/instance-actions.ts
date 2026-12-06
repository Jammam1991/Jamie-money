"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { alreadyOutItemKey } from "@/lib/cashflow-already-out";

// Per-occurrence overrides for the cash-flow forecast. These tweak a SINGLE
// projected row (its amount and/or which day it lands on) without touching the
// recurring template. See supabase/cashflow_instance_overrides.sql.
//
// itemKey — Business: the recurringKey "cf|<account_path>|<normalizedPayee>"
//           Personal: the manual_recurring.payee_key
// occDate — the ORIGINAL computed occurrence date (stable key; unchanged when moved)
// amount  — signed, manual_recurring convention (+income / −expense); null = keep series amount
// newDate — move this occurrence to another date; null = keep occDate
// skipped — delete this single occurrence from the forecast entirely (the rest
//           of the series keeps projecting normally)

function revalidateCashflow() {
  revalidatePath("/business/cashflow");
  revalidatePath("/personal/cashflow");
  revalidatePath("/global/cashflow");
}

export async function setCashflowInstanceOverride(
  itemKey: string,
  occDate: string,
  amount: number | null,
  newDate: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  // Nothing to override → remove any existing row so the series default shows.
  if (amount == null && !newDate) {
    return clearCashflowInstanceOverride(itemKey, occDate);
  }

  const { error } = await supabase.from("cashflow_instance_overrides").upsert(
    {
      user_id: user.id,
      item_key: itemKey,
      occ_date: occDate,
      amount,
      new_date: newDate,
      skipped: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key,occ_date" },
  );
  if (error) return { ok: false, message: error.message };
  revalidateCashflow();
  return { ok: true };
}

export async function skipCashflowInstanceOccurrence(
  itemKey: string,
  occDate: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase.from("cashflow_instance_overrides").upsert(
    {
      user_id: user.id,
      item_key: itemKey,
      occ_date: occDate,
      amount: null,
      new_date: null,
      skipped: true,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,item_key,occ_date" },
  );
  if (error) return { ok: false, message: error.message };
  revalidateCashflow();
  return { ok: true };
}

/**
 * Mark (or unmark) one occurrence as money that has ALREADY left the account —
 * the bank feed just hasn't caught up. Stored under its own `out|` item_key so
 * it survives, and never disturbs, an amount/date override on the same row.
 * See lib/cashflow-already-out.ts.
 */
export async function markCashflowInstanceAlreadyOut(
  itemKey: string,
  occDate: string,
  alreadyOut: boolean,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  if (!itemKey || !occDate) return { ok: false, message: "This row can't be marked." };

  const markKey = alreadyOutItemKey(itemKey);
  const { error } = alreadyOut
    ? await supabase.from("cashflow_instance_overrides").upsert(
        {
          user_id: user.id,
          item_key: markKey,
          occ_date: occDate,
          amount: null,
          new_date: null,
          skipped: false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,item_key,occ_date" },
      )
    : await supabase
        .from("cashflow_instance_overrides")
        .delete()
        .eq("user_id", user.id)
        .eq("item_key", markKey)
        .eq("occ_date", occDate);

  if (error) return { ok: false, message: error.message };
  revalidateCashflow();
  return { ok: true };
}

export async function clearCashflowInstanceOverride(
  itemKey: string,
  occDate: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  const { error } = await supabase
    .from("cashflow_instance_overrides")
    .delete()
    .eq("user_id", user.id)
    .eq("item_key", itemKey)
    .eq("occ_date", occDate);
  if (error) return { ok: false, message: error.message };
  revalidateCashflow();
  return { ok: true };
}
