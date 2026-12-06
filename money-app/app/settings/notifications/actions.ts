"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { NotificationKind } from "@/lib/notifications";

export async function setNotificationKindEnabled(kind: NotificationKind, enabled: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  await supabase
    .from("notification_preferences")
    .upsert({ user_id: user.id, kind, enabled }, { onConflict: "user_id,kind" });

  revalidatePath("/settings/notifications");
}
