"use server";

import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { VEHICLE_COLORS, type VehiclePerson } from "@/lib/vehicles";

function n(v: FormDataEntryValue | null): number | null {
  const s = ((v as string) ?? "").trim();
  if (s === "") return null;
  const x = parseFloat(s);
  return isNaN(x) ? null : x;
}

function s(v: FormDataEntryValue | null): string {
  return ((v as string) ?? "").trim();
}

function ns(v: FormDataEntryValue | null): string | null {
  const t = s(v);
  return t === "" ? null : t;
}

function ni(v: FormDataEntryValue | null): number | null {
  const t = s(v);
  if (t === "") return null;
  const x = parseInt(t, 10);
  return isNaN(x) ? null : x;
}

// The form shows APR as a percent (e.g. 6.99), but the DB stores it as a
// decimal (0.0699) — divide on save, multiply on display.
function pct(v: FormDataEntryValue | null): number {
  const raw = n(v);
  if (raw == null) return 0;
  return raw / 100;
}

/** The list and every car page under it, on both sides. */
async function revalidateVehicles() {
  revalidatePath("/personal/vehicles", "layout");
  revalidatePath("/global/vehicles", "layout");
}

function baseFields(formData: FormData) {
  return {
    person: s(formData.get("person")) as VehiclePerson,
    name: s(formData.get("name")),
    year: ni(formData.get("year")),
    make: ns(formData.get("make")),
    model: ns(formData.get("model")),
    trim: ns(formData.get("trim")),
    purchase_price: n(formData.get("purchase_price")),
    purchase_date: ns(formData.get("purchase_date")),
    current_value: n(formData.get("current_value")),
    loan_balance: n(formData.get("loan_balance")) ?? 0,
    monthly_payment: n(formData.get("monthly_payment")) ?? 0,
    interest_rate: pct(formData.get("interest_rate")),
    odometer: ni(formData.get("odometer")),
    notes: ns(formData.get("notes")),
  };
}

/** Colour / photo / VIN live in columns supabase/vehicle_details.sql adds. */
function extraFields(formData: FormData) {
  const color = s(formData.get("color"));
  return {
    color: VEHICLE_COLORS.some((c) => c.key === color) ? color : null,
    photo_url: ns(formData.get("photo_url")),
    vin: ns(formData.get("vin"))?.toUpperCase() ?? null,
  };
}

/** The linked Debt loan lives in a column supabase/vehicle_loan_link.sql adds. */
function linkField(formData: FormData) {
  // The picker is only on the form when there are loans to pick from. With no
  // picker, leave the saved link alone instead of clearing it.
  if (!formData.has("debt_account_id")) return {};
  return { debt_account_id: ns(formData.get("debt_account_id")) };
}

/** What the loan paid for at purchase — a column supabase/vehicle_purchase_details.sql adds. */
function purchaseField(formData: FormData) {
  const details: Record<string, number | string> = {};
  for (const k of ["loan_amount", "taxes_fees", "rolled_in_debt"] as const) {
    const v = n(formData.get(k));
    if (v != null) details[k] = v;
  }
  const from = ns(formData.get("rolled_in_from"));
  if (from) details.rolled_in_from = from;
  const note = ns(formData.get("purchase_note"));
  if (note) details.note = note;
  return { purchase_details: details };
}

/** Tries the fullest row first, then drops columns a setup SQL hasn't added yet. */
async function writeWithFallback(
  write: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>,
  base: Record<string, unknown>,
  formData: FormData,
) {
  const attempts = [
    { ...base, ...extraFields(formData), ...linkField(formData), ...purchaseField(formData) },
    { ...base, ...extraFields(formData), ...linkField(formData) },
    { ...base, ...extraFields(formData) },
    base,
  ];
  let error: { message: string } | null = null;
  for (const row of attempts) {
    ({ error } = await write(row));
    if (!missingColumn(error?.message)) break;
  }
  return error;
}

/** Postgres "column does not exist" / PostgREST "not in the schema cache". */
function missingColumn(message: string | undefined) {
  return !!message && /column|schema cache/i.test(message);
}

export async function addVehicle(formData: FormData): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const error = await writeWithFallback(
    (row) => supabase.from("vehicles").insert(row),
    { user_id: user.id, ...baseFields(formData) },
    formData,
  );

  if (error) return { error: error.message };
  await revalidateVehicles();
  return { error: null };
}

export async function updateVehicle(id: string, formData: FormData): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const error = await writeWithFallback(
    (row) => supabase.from("vehicles").update(row).eq("id", id).eq("user_id", user.id),
    { ...baseFields(formData), updated_at: new Date().toISOString() },
    formData,
  );

  if (error) return { error: error.message };
  await revalidateVehicles();
  return { error: null };
}

export async function setVehicleColor(id: string, color: string): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!VEHICLE_COLORS.some((c) => c.key === color)) return { error: "Unknown colour." };

  const { error } = await supabase.from("vehicles").update({ color }).eq("id", id).eq("user_id", user.id);
  if (error) return { error: missingColumn(error.message) ? "Colours need the one-time Supabase setup (supabase/vehicle_details.sql)." : error.message };
  await revalidateVehicles();
  return { error: null };
}

/**
 * Saves the card order from "Arrange". `ids` are the cars on screen in their
 * new order — on a Personal view that's only some of them, so they move
 * within the slots they already hold in the full list, and the cars hidden
 * from this view keep their places on Global.
 */
export async function reorderVehicles(ids: string[]): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { data, error } = await supabase
    .from("vehicles")
    .select("id, sort_order")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error) {
    return { error: missingColumn(error.message) ? "Arranging needs the one-time Supabase setup (supabase/vehicle_sort_order.sql)." : error.message };
  }

  // The full list in its current order (same rule the page uses).
  const rows = (data ?? []).map((r, i) => ({ id: String(r.id), rank: r.sort_order as number | null, i }));
  rows.sort((a, b) =>
    a.rank != null && b.rank != null && a.rank !== b.rank ? a.rank - b.rank
    : a.rank != null && b.rank == null ? -1
    : a.rank == null && b.rank != null ? 1
    : a.i - b.i);
  const full = rows.map((r) => r.id);

  const moving = ids.filter((id) => full.includes(id));
  const movingSet = new Set(moving);
  let next = 0;
  const merged = full.map((id) => (movingSet.has(id) ? moving[next++] : id));

  const results = await Promise.all(
    merged.map((id, i) => supabase.from("vehicles").update({ sort_order: (i + 1) * 10 }).eq("id", id).eq("user_id", user.id)),
  );
  const failed = results.find((r) => r.error)?.error;
  if (failed) return { error: failed.message };

  await revalidateVehicles();
  return { error: null };
}

export async function deleteVehicle(id: string): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // The car's file rows go with it (on delete cascade), but the files in
  // storage don't: note their paths first and remove them after.
  const { data: docs } = await supabase
    .from("vehicle_documents")
    .select("file_path")
    .eq("vehicle_id", id)
    .eq("user_id", user.id);

  // Checked like add/update: a failed delete used to close the form as if done.
  const { error } = await supabase
    .from("vehicles")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: `Couldn't delete it: ${error.message}` };

  const paths = (docs ?? []).map((d) => String(d.file_path ?? "")).filter(Boolean);
  if (paths.length > 0) {
    const { error: rmErr } = await createServiceClient().storage.from("vehicle-docs").remove(paths);
    // The car is gone either way; a leftover file is only wasted space.
    if (rmErr) console.warn("deleteVehicle: files not removed", rmErr.message);
  }

  await revalidateVehicles();
  return { error: null };
}
