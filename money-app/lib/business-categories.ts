import type { SupabaseClient } from "@supabase/supabase-js";
import type { BusinessCategoryOpt } from "@/app/personal/transactions/actions";
import { SEND_TO_BUSINESS_CLASSES } from "@/app/personal/transactions/send-to-business-classes";

// The business chart-of-accounts entries a personal charge can be sent to.
//
// Takes the caller's client and user so a server page that has already
// resolved the user doesn't pay a second auth round trip. The server-action
// wrapper `getBusinessCategories` in app/personal/transactions/actions.ts does
// its own auth for client-side callers and then delegates here.
export async function loadBusinessCategories(
  supabase: SupabaseClient,
  userId: string,
): Promise<BusinessCategoryOpt[]> {
  const { data } = await supabase
    .from("business_accounts")
    .select("id, path, classification")
    .eq("user_id", userId)
    .eq("is_active", true)
    .in("classification", SEND_TO_BUSINESS_CLASSES as unknown as string[])
    .order("path");
  return (data ?? []) as BusinessCategoryOpt[];
}
