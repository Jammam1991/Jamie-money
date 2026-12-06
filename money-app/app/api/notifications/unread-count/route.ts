import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ count: 0 });

  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .is("read_at", null)
    .is("dismissed_at", null);

  // The monthly bill reminder rides along on the badge poll rather than on a
  // request of its own — this endpoint is already hit every 60s, and the popup
  // that shows it (BillReminderPopup) needs nothing else. Newest unread wins,
  // so if the 20th went unread the 29th's last call is what surfaces.
  const { data: billReminder } = await supabase
    .from("notifications")
    .select("id, title, body, severity, link_url, meta")
    .eq("user_id", user.id)
    .eq("kind", "bill_review")
    .is("read_at", null)
    .is("dismissed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return NextResponse.json({ count: count ?? 0, billReminder: billReminder ?? null });
}
