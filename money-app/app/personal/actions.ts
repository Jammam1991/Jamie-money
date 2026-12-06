"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { PERSON_COOKIE, isPerson, type Person } from "@/lib/person";
import { TOP_MODE_COOKIE, GLOBAL_SUB_COOKIE, isTopMode, isGlobalSub, type TopMode, type GlobalSub } from "@/lib/view";

const ONE_YEAR = 60 * 60 * 24 * 365;

export async function setSelectedPerson(person: Person) {
  if (!isPerson(person)) return;
  const store = await cookies();
  store.set(PERSON_COOKIE, person, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
  revalidatePath("/personal");
}

export async function setTopMode(mode: TopMode) {
  if (!isTopMode(mode)) return;
  const store = await cookies();
  store.set(TOP_MODE_COOKIE, mode, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
  revalidatePath("/personal");
}

export async function setGlobalSub(sub: GlobalSub) {
  if (!isGlobalSub(sub)) return;
  const store = await cookies();
  store.set(GLOBAL_SUB_COOKIE, sub, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
  revalidatePath("/personal");
}

// ─────────────────────────────────────────
// personal_balances CRUD
// ─────────────────────────────────────────
export async function addPersonalBalance(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const owner = formData.get("owner") as string;
  const kind = formData.get("kind") as string;
  const label = (formData.get("label") as string)?.trim();
  const amountRaw = formData.get("amount") as string;
  const notes = ((formData.get("notes") as string) || "").trim();

  if (!isPerson(owner)) throw new Error("Invalid owner");
  if (kind !== "asset" && kind !== "debt") throw new Error("Invalid kind");
  if (!label) throw new Error("Label required");

  const amount = amountRaw ? Math.abs(parseFloat(amountRaw)) : 0;

  await supabase.from("personal_balances").insert({
    user_id: user.id,
    owner,
    kind,
    label,
    amount,
    notes: notes || null,
  });

  revalidatePath("/personal");
}

export async function deletePersonalBalance(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase
    .from("personal_balances")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  revalidatePath("/personal");
}

/**
 * Hide a dashboard alert for good (e.g. an "Annual fee due soon" for a card
 * that's been cancelled). Stored in `recurring_exclusions` under an
 * `alert:`-prefixed key; it has no `|`, so the Recurring / bill-scan readers
 * that parse those keys skip it.
 */
export async function dismissDashboardAlert(key: string) {
  if (!key.startsWith("alert:")) return;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("recurring_exclusions").upsert(
    { user_id: user.id, recurring_key: key },
    { onConflict: "user_id,recurring_key" },
  );
  revalidatePath("/personal");
}
