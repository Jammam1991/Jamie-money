import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { apnsConfigured, isDeadToken, sendPush, type PushDevice } from "@/lib/apns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/push/test — one test alert to each of the signed-in user's phones,
// from the button in the Tasks page's "Sync & settings".
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "signed out" }, { status: 401 });
  if (!apnsConfigured()) return NextResponse.json({ error: "The Apple push key isn't set up in Vercel yet." }, { status: 400 });
  const service = createServiceClient();
  const { data: devices, error } = await service.from("push_devices").select("token,environment").eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!devices?.length) return NextResponse.json({ error: "No phone is set up yet. Open the MoneyApp iPhone app and allow notifications." }, { status: 400 });
  const results = await sendPush(devices as PushDevice[], { title: "Money App", body: "Test alert — to-do reminders will look like this.", url: "/projects/tasks", threadId: "tasks" });
  const dead = results.filter(isDeadToken).map((r) => r.token);
  if (dead.length) await service.from("push_devices").delete().in("token", dead);
  const sent = results.filter((r) => r.status === 200).length;
  const failed = results.filter((r) => r.status !== 200).map((r) => r.reason ?? `status ${r.status}`);
  return NextResponse.json({ ok: sent > 0, sent, failed });
}
