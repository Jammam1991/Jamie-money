"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export async function markRead(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("id", id);
  revalidatePath("/notifications");
}

export async function markAllRead(scope: "personal" | "business" | "all") {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  let q = supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("read_at", null);
  if (scope !== "all") q = q.eq("scope", scope);
  await q;
  revalidatePath("/notifications");
}

export async function dismiss(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase
    .from("notifications")
    .update({ dismissed_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("id", id);
  revalidatePath("/notifications");
}

export async function dismissAll(scope: "personal" | "business" | "all") {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  let q = supabase
    .from("notifications")
    .update({ dismissed_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("dismissed_at", null);
  if (scope !== "all") q = q.eq("scope", scope);
  await q;
  revalidatePath("/notifications");
}
