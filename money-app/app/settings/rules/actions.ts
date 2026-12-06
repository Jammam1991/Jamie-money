"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { applyEnabledRules } from "@/lib/apply-rules";

export type RuleInput = {
  name: string;
  enabled: boolean;
  priority: number;
  payee_match: "contains" | "starts_with" | "exact" | null;
  payee_value: string | null;
  amount_min: number | null;
  amount_max: number | null;
  account_value: string | null;
  direction: "spending" | "income" | null;
  set_category: string | null;
  set_payee: string | null;
  set_exclusion: boolean | null;
  set_reviewed: boolean | null;
};

export async function createRule(input: RuleInput) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "unauthorized" };

  const { error } = await supabase
    .from("transaction_rules")
    .insert({ ...input, user_id: user.id });

  if (error) return { error: error.message };
  revalidatePath("/settings/rules");
  return { ok: true };
}

export async function updateRule(id: string, input: Partial<RuleInput>) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "unauthorized" };

  const { error } = await supabase
    .from("transaction_rules")
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath("/settings/rules");
  return { ok: true };
}

export async function deleteRule(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "unauthorized" };

  const { error } = await supabase
    .from("transaction_rules")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath("/settings/rules");
  return { ok: true };
}

export async function applyRules(): Promise<{ ok?: boolean; updated?: number; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "unauthorized" };

  // applyEnabledRules throws rather than treating a failed read as "nothing
  // matched"; without this the button just hung with no message.
  let updated: number;
  try {
    updated = await applyEnabledRules(supabase, user.id);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Applying rules failed." };
  }

  revalidatePath("/settings/rules");
  revalidatePath("/personal/transactions");
  return { ok: true, updated };
}
