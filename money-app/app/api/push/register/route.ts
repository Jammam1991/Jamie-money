import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { apnsConfigured } from "@/lib/apns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/push/register  { token, environment }
//   The iPhone app sends its Apple push address here each time it opens, so
//   to-do alerts know where to go. Saved for whoever is signed in; a phone
//   that switched sign-ins moves to the new one.
// GET /api/push/register
//   How many phones get alerts, for the Tasks page's settings.

const TOKEN = /^[0-9a-f]{32,200}$/i;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "signed out" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; environment?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!TOKEN.test(token)) return NextResponse.json({ error: "bad token" }, { status: 400 });
  const environment = body?.environment === "development" ? "development" : "production";
  // Service role: the row may still belong to the phone's previous sign-in.
  const { error } = await createServiceClient().from("push_devices")
    .upsert({ token, user_id: user.id, environment, last_seen_at: new Date().toISOString() }, { onConflict: "token" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "signed out" }, { status: 401 });
  const { count, error } = await supabase.from("push_devices").select("token", { count: "exact", head: true }).eq("user_id", user.id);
  return NextResponse.json({ phones: error ? 0 : count ?? 0, ready: !error, configured: apnsConfigured() });
}
