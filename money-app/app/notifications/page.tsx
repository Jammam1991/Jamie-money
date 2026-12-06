import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { NotificationsClient } from "./NotificationsClient";
import type { Notification } from "@/lib/notifications";
import { todayLocalISO } from "@/lib/date-utils";
import { EMPTY_APP_BADGE, loadAppBadgeSummary } from "@/lib/app-badge";

export const dynamic = "force-dynamic";

type SearchParams = { tab?: string };

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const tab = sp.tab === "business" ? "business" : "personal";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data }, appBadge] = await Promise.all([
    supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .is("dismissed_at", null)
      .order("read_at", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: false })
      .limit(200),
    // What the app icon's number is made of — same as the bell's dropdown.
    loadAppBadgeSummary(supabase, user.id, todayLocalISO()).catch(() => EMPTY_APP_BADGE),
  ]);

  const items = (data ?? []) as Notification[];
  return <NotificationsClient initial={items} initialTab={tab} appBadge={appBadge} />;
}
