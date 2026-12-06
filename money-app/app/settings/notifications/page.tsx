import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { NotificationKind } from "@/lib/notifications";
import { NotificationPrefsClient } from "./NotificationPrefsClient";

export default async function NotificationsSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: prefs } = await supabase
    .from("notification_preferences")
    .select("kind, enabled")
    .eq("user_id", user.id);

  const disabledKinds = new Set<NotificationKind>(
    (prefs ?? []).filter((p) => !p.enabled).map((p) => p.kind as NotificationKind),
  );

  return <NotificationPrefsClient disabledKinds={disabledKinds} />;
}
