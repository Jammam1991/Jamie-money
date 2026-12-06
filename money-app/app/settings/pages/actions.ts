"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { EMPTY_NAV_CUSTOMIZATION, type NavCustomization, type NavScope } from "@/lib/nav-customization";

function revalidateNav() {
  revalidatePath("/personal", "layout");
  revalidatePath("/business", "layout");
  revalidatePath("/global", "layout");
  revalidatePath("/settings/pages");
}

export async function getNavCustomization(scope: NavScope): Promise<NavCustomization> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return EMPTY_NAV_CUSTOMIZATION;

  const { data } = await supabase
    .from("nav_page_settings")
    .select("keys, hidden, labels")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .maybeSingle();
  if (!data) return EMPTY_NAV_CUSTOMIZATION;
  return {
    order: (data.keys as string[]) ?? [],
    hidden: (data.hidden as string[]) ?? [],
    labels: (data.labels as Record<string, string>) ?? {},
  };
}

export async function saveNavPageOrder(
  scope: NavScope,
  orderedKeys: string[],
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase.from("nav_page_settings").upsert(
    { user_id: user.id, scope, keys: orderedKeys, updated_at: new Date().toISOString() },
    { onConflict: "user_id,scope" },
  );
  if (error) return { ok: false, message: error.message };
  revalidateNav();
  return { ok: true };
}

export async function renameNavPage(
  scope: NavScope,
  href: string,
  newLabel: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: existing } = await supabase
    .from("nav_page_settings")
    .select("labels")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .maybeSingle();
  const labels = { ...((existing?.labels as Record<string, string>) ?? {}) };
  const trimmed = newLabel.trim();
  if (trimmed) labels[href] = trimmed;
  else delete labels[href];

  const { error } = await supabase.from("nav_page_settings").upsert(
    { user_id: user.id, scope, labels, updated_at: new Date().toISOString() },
    { onConflict: "user_id,scope" },
  );
  if (error) return { ok: false, message: error.message };
  revalidateNav();
  return { ok: true };
}

export async function setNavPageHidden(
  scope: NavScope,
  href: string,
  hidden: boolean,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: existing } = await supabase
    .from("nav_page_settings")
    .select("hidden")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .maybeSingle();
  const hiddenSet = new Set((existing?.hidden as string[]) ?? []);
  if (hidden) hiddenSet.add(href);
  else hiddenSet.delete(href);

  const { error } = await supabase.from("nav_page_settings").upsert(
    { user_id: user.id, scope, hidden: [...hiddenSet], updated_at: new Date().toISOString() },
    { onConflict: "user_id,scope" },
  );
  if (error) return { ok: false, message: error.message };
  revalidateNav();
  return { ok: true };
}
