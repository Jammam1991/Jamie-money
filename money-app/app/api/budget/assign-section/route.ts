import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type AssignBody = { scope: string; category: string; section_id: string | null };

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: AssignBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, category, section_id } = body;
  if (!scope) return NextResponse.json({ error: "missing_scope" }, { status: 400 });
  if (!category?.trim()) return NextResponse.json({ error: "missing_category" }, { status: 400 });

  const { data, error } = await supabase
    .from("budgets")
    .update({ section_id: section_id ?? null })
    .eq("user_id", user.id)
    .eq("scope", scope)
    .eq("category", category.trim())
    .select("category");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data || data.length === 0) return NextResponse.json({ error: "not_budgeted" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
