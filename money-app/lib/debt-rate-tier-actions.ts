"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { rateTiersFromJson, type RateTier } from "@/lib/debt";

// Tiers are a jsonb array on `debt_accounts.rate_tiers`. These used to read and
// write a `debt_rate_tiers` table that has never existed: reads came back
// empty, so no tier promo alert could fire, and the insert error went
// unchecked, so a tier typed into the editor looked saved and vanished.

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function readTiers(supabase: Supabase, userId: string, accountId: string): Promise<RateTier[]> {
  const { data, error } = await supabase
    .from("debt_accounts")
    .select("rate_tiers")
    .eq("id", accountId)
    .eq("user_id", userId)
    .single();
  if (error) throw new Error(error.message);
  return rateTiersFromJson(data?.rate_tiers);
}

async function writeTiers(supabase: Supabase, userId: string, accountId: string, tiers: RateTier[]) {
  const { error } = await supabase
    .from("debt_accounts")
    .update({
      rate_tiers: tiers.length > 0
        ? tiers.map((t) => ({
            label: t.label,
            apr: t.apr,
            balance: t.balance,
            is_promo: t.is_promo,
            promo_expires: t.promo_expires,
          }))
        : null,
    })
    .eq("id", accountId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  revalidatePath(`/personal/debt/${accountId}`);
  revalidatePath(`/business/debt/${accountId}`);
}

export async function getRateTiers(accountId: string): Promise<RateTier[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const tiers = await readTiers(supabase, user.id, accountId).catch(() => []);
  return tiers.sort((a, b) => b.balance - a.balance);
}

export async function addRateTier(
  accountId: string,
  formData: FormData,
): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  const isPromo = formData.get("is_promo") === "true";
  const tiers = await readTiers(supabase, user.id, accountId);
  tiers.push({
    id: String(tiers.length),
    label: String(formData.get("label") ?? "Balance"),
    apr: Number(formData.get("apr") ?? 0),
    balance: Number(formData.get("balance") ?? 0),
    is_promo: isPromo,
    promo_expires: isPromo ? (formData.get("promo_expires") as string | null) || null : null,
  });
  await writeTiers(supabase, user.id, accountId, tiers);
}

/** `tierId` is the tier's position in the stored array (see rateTiersFromJson). */
export async function deleteRateTier(tierId: string, accountId: string): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  const tiers = await readTiers(supabase, user.id, accountId);
  await writeTiers(supabase, user.id, accountId, tiers.filter((t) => t.id !== tierId));
}
