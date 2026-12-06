"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { DEBT_SECTIONS } from "@/lib/debt";

export async function getUserDebtSections(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("debt_sections")
    .select("name")
    .order("created_at");
  const custom = (data ?? []).map((r: { name: string }) => String(r.name));
  const defaults = [...DEBT_SECTIONS] as string[];
  return [...defaults, ...custom.filter((n) => !defaults.includes(n))];
}

export async function createDebtSection(
  formData: FormData,
): Promise<{ error: string | null }> {
  const name = ((formData.get("name") as string) ?? "").trim();
  if (!name) return { error: "Name is required." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase.from("debt_sections").insert({ user_id: user.id, name });
  if (error) {
    if (error.code === "23505") return { error: "A group with that name already exists." };
    return { error: error.message };
  }

  revalidatePath("/settings/debt");
  revalidatePath("/personal/debt");
  revalidatePath("/business/debt");
  return { error: null };
}

export async function deleteDebtSection(
  id: string,
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("debt_sections")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };

  revalidatePath("/settings/debt");
  revalidatePath("/personal/debt");
  revalidatePath("/business/debt");
  return { error: null };
}
