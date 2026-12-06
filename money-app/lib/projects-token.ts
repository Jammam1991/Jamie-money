import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";

// The token is the whole credential for the Calendar link, the Siri Shortcut
// (/api/siri) and the old Reminders Shortcut, so it is long and random, and only ever compared by exact lookup.
export function newToken(): string {
  return randomBytes(24).toString("hex");
}

export async function userIdForToken(token: string | null | undefined): Promise<string | null> {
  if (!token || !/^[0-9a-f]{48}$/.test(token)) return null;
  const { data } = await createServiceClient()
    .from("project_sync_tokens")
    .select("user_id")
    .eq("token", token)
    .maybeSingle();
  return (data?.user_id as string | undefined) ?? null;
}

/** The user's token, making one the first time. `supabase` is the signed-in
 *  client (the Tasks page, the iPhone app's widget hand-off). */
export async function syncTokenFor(supabase: SupabaseClient, userId: string): Promise<string> {
  const { data } = await supabase.from("project_sync_tokens").select("token").eq("user_id", userId).maybeSingle();
  if (data?.token) return data.token as string;
  const token = newToken();
  const { error } = await supabase.from("project_sync_tokens").insert({ user_id: userId, token });
  if (error) {
    // two tabs racing: the other one won, use its token
    const { data: again } = await supabase.from("project_sync_tokens").select("token").eq("user_id", userId).maybeSingle();
    if (again?.token) return again.token as string;
    throw new Error(error.message);
  }
  return token;
}
