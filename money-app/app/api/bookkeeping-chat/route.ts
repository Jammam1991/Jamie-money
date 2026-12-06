import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// Load / save / clear the per-transaction "Ask AI" conversation so the user can
// reopen the "?" helper and look back. One row per (user, convo_key) in
// public.bookkeeping_chats. All operations are best-effort: if the table isn't
// there yet (migration not applied) nothing throws — the helper just behaves as
// non-persistent.

type Stored = { role: "user" | "ai"; text: string; suggestion?: string | null; note?: string | null };

function sanitize(messages: unknown): Stored[] {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m): m is Stored => !!m && (m.role === "user" || m.role === "ai") && typeof m.text === "string")
    .slice(-100)
    .map((m) => ({
      role: m.role,
      text: m.text.slice(0, 4000),
      suggestion: typeof m.suggestion === "string" ? m.suggestion.slice(0, 200) : null,
      note: typeof m.note === "string" ? m.note.slice(0, 500) : null,
    }));
}

async function authed() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET(req: Request) {
  const { supabase, user } = await authed();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("key")?.slice(0, 200);
  if (!key) return NextResponse.json({ messages: [] });
  try {
    const { data } = await supabase
      .from("bookkeeping_chats")
      .select("messages")
      .eq("user_id", user.id)
      .eq("convo_key", key)
      .maybeSingle();
    return NextResponse.json({ messages: sanitize((data as { messages?: unknown } | null)?.messages) });
  } catch {
    return NextResponse.json({ messages: [] });
  }
}

export async function PUT(req: Request) {
  const { supabase, user } = await authed();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: { key?: string; messages?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const key = (body.key ?? "").toString().slice(0, 200);
  if (!key) return NextResponse.json({ ok: false }, { status: 400 });
  const messages = sanitize(body.messages);
  try {
    await supabase
      .from("bookkeeping_chats")
      .upsert(
        { user_id: user.id, convo_key: key, messages, updated_at: new Date().toISOString() },
        { onConflict: "user_id,convo_key" },
      );
    return NextResponse.json({ ok: true });
  } catch {
    // Best-effort — never block the UI if persistence fails.
    return NextResponse.json({ ok: false });
  }
}

export async function DELETE(req: Request) {
  const { supabase, user } = await authed();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("key")?.slice(0, 200);
  if (!key) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    await supabase.from("bookkeeping_chats").delete().eq("user_id", user.id).eq("convo_key", key);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false });
  }
}
