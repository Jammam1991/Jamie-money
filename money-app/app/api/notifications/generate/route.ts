import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generateNotificationsForUser } from "@/lib/notifications-generate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET = POST. Either generates notifications for the signed-in user.
export async function GET() {
  return generate();
}
export async function POST() {
  return generate();
}

async function generate() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { generated, inserted } = await generateNotificationsForUser(supabase, user.id);
  return NextResponse.json({ ok: true, generated, inserted });
}
