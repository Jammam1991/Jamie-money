import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { EMPTY_APP_BADGE, loadAppBadgeSummary } from "@/lib/app-badge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The bell's dropdown: the 10 newest unread alerts, plus where the app icon's
// number comes from (overdue to-dos, by side), since that number isn't these
// alerts and would otherwise go unexplained.
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ notifications: [], appBadge: EMPTY_APP_BADGE });

  const [{ data }, appBadge] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, kind, title, body, link_url, created_at, severity, scope")
      .eq("user_id", user.id)
      .is("read_at", null)
      .is("dismissed_at", null)
      .order("created_at", { ascending: false })
      .limit(10),
    loadAppBadgeSummary(supabase, user.id, todayLocalISO()).catch(() => EMPTY_APP_BADGE),
  ]);

  return NextResponse.json({ notifications: data ?? [], appBadge });
}
