import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type CreateBody = { scope: string; name: string };
type RenameBody = { scope: string; id: string; name: string };
type DeleteBody = { scope: string; id: string };
type ReorderBody = { scope: string; orders: Array<{ id: string; sort_order: number }> };

export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope");
  if (!scope) return NextResponse.json({ error: "missing_scope" }, { status: 400 });

  const { data, error } = await supabase
    .from("budget_sections")
    .select("id, name, sort_order")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .order("sort_order", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ sections: data ?? [] });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: CreateBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, name } = body;
  if (!scope) return NextResponse.json({ error: "missing_scope" }, { status: 400 });
  const trimmed = name?.trim();
  if (!trimmed) return NextResponse.json({ error: "missing_name" }, { status: 400 });

  const { data: existing } = await supabase
    .from("budget_sections")
    .select("sort_order")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .order("sort_order", { ascending: false })
    .limit(1);
  const nextOrder = ((existing?.[0]?.sort_order as number | undefined) ?? -1) + 1;

  const { data, error } = await supabase
    .from("budget_sections")
    .insert({ user_id: user.id, scope, name: trimmed, sort_order: nextOrder })
    .select("id, name, sort_order")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ section: data });
}

export async function PATCH(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: RenameBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, id, name } = body;
  if (!scope || !id) return NextResponse.json({ error: "missing_id" }, { status: 400 });
  const trimmed = name?.trim();
  if (!trimmed) return NextResponse.json({ error: "missing_name" }, { status: 400 });

  const { error } = await supabase
    .from("budget_sections")
    .update({ name: trimmed, updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("scope", scope)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}

export async function PUT(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: ReorderBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, orders } = body;
  if (!scope) return NextResponse.json({ error: "missing_scope" }, { status: 400 });
  if (!Array.isArray(orders) || orders.length === 0) return NextResponse.json({ error: "invalid_orders" }, { status: 400 });

  for (const { id, sort_order } of orders) {
    const { error } = await supabase
      .from("budget_sections")
      .update({ sort_order })
      .eq("user_id", user.id)
      .eq("scope", scope)
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: DeleteBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, id } = body;
  if (!scope || !id) return NextResponse.json({ error: "missing_id" }, { status: 400 });

  const { error } = await supabase
    .from("budget_sections")
    .delete()
    .eq("user_id", user.id)
    .eq("scope", scope)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
