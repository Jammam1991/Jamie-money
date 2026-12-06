"use server";

import { createClient } from "@/lib/supabase/server";
import {
  EMPTY_PLAN,
  activePlanOf,
  sanitizeBook,
  sanitizePlan,
  type PlanBook,
  type RefinancePlan,
} from "@/lib/refinance-plan";

/**
 * The plan is read and written whole, so there's no revalidatePath here — the
 * client already holds the authoritative copy while you're editing. Re-rendering
 * the server component mid-keystroke would fight the inputs.
 */

/** The active version only — for pages that show one plan (Stabilize). */
export async function loadRefinancePlan(): Promise<RefinancePlan> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return EMPTY_PLAN;

  const { data } = await supabase
    .from("refinance_plans")
    .select("plan")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!data?.plan) return EMPTY_PLAN;
  return sanitizePlan(data.plan);
}

/** Every saved version, plus which one is active. */
export async function loadRefinancePlanBook(): Promise<PlanBook> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return sanitizeBook(null, null);

  const { data, error } = await supabase
    .from("refinance_plans")
    .select("plan, versions")
    .eq("user_id", user.id)
    .maybeSingle();

  // If the versions column is ever missing, fall back to the single plan
  // rather than showing an empty one.
  if (error) return sanitizeBook(null, await loadRefinancePlan());
  return sanitizeBook(data?.versions, data?.plan);
}

export async function saveRefinancePlanBook(book: PlanBook): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // Never trust the payload — it arrives from the browser.
  const raw = book as { activeId?: unknown; versions?: unknown };
  const clean = sanitizeBook({ activeId: raw?.activeId, list: raw?.versions }, null);
  // sanitizeBook gave the active entry an empty plan (no `plan` column was
  // passed); put the submitted one back.
  const submitted = Array.isArray(raw?.versions)
    ? (raw.versions as { id?: unknown; plan?: unknown }[]).find((v) => String(v?.id) === clean.activeId)
    : undefined;
  const active = sanitizePlan(submitted?.plan);
  const versions = clean.versions.map((v) => (v.id === clean.activeId ? { ...v, plan: active } : v));

  const { error } = await supabase.from("refinance_plans").upsert(
    {
      user_id: user.id,
      plan: activePlanOf({ activeId: clean.activeId, versions }),
      versions: { activeId: clean.activeId, list: versions },
    },
    { onConflict: "user_id" },
  );

  if (error) return { error: error.message };
  return { error: null };
}
