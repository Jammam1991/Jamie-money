import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// Clears the category from any manual_recurring rules pointing at the given
// category, so the row stops appearing as a budget suggestion.
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { category: string };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { category } = body;
  if (!category?.trim()) return NextResponse.json({ error: "missing_category" }, { status: 400 });

  const { error } = await supabase
    .from("manual_recurring")
    .update({ category: null })
    .eq("user_id", user.id)
    .eq("category", category.trim());

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
