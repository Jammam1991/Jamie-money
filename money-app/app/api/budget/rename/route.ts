import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const VALID_SCOPES = new Set(["chris", "jamie", "joint", "business", "business_planned", "business_planned_actual"]);

type RenameBody = { scope: string; oldName: string; newName: string };

// Renames a budget category everywhere it lives so the budget's "actual"
// (computed from transactions) keeps matching after the rename:
//   • budgets           — the monthly budget amount, per scope
//   • budget_sort        — the custom sort order, per scope
//   • transactions       — relabels the spend so actuals follow the new name
//   • custom_categories  — the category definition
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: RenameBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope } = body;
  const oldName = body.oldName?.trim();
  const newName = body.newName?.trim();
  if (!VALID_SCOPES.has(scope)) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  if (!oldName || !newName) return NextResponse.json({ error: "missing_name" }, { status: 400 });
  if (oldName === newName) return NextResponse.json({ ok: true });

  // Guard against colliding with an existing budget row for this scope, which
  // would violate the (user, scope, category) unique constraint.
  const { data: clash } = await supabase
    .from("budgets")
    .select("category")
    .eq("user_id", user.id)
    .eq("scope", scope)
    .eq("category", newName)
    .maybeSingle();
  if (clash) return NextResponse.json({ error: `"${newName}" already exists.` }, { status: 409 });

  const [budgetsRes, sortRes, txRes] = await Promise.all([
    supabase.from("budgets").update({ category: newName }).eq("user_id", user.id).eq("scope", scope).eq("category", oldName),
    supabase.from("budget_sort").update({ category: newName }).eq("user_id", user.id).eq("scope", scope).eq("category", oldName),
    supabase.from("transactions").update({ category: newName }).eq("user_id", user.id).eq("category", oldName),
  ]);
  const err = budgetsRes.error || sortRes.error || txRes.error;
  if (err) return NextResponse.json({ error: err.message }, { status: 500 });

  // custom_categories is best-effort — the category may be a built-in with no row.
  await supabase.from("custom_categories").update({ name: newName }).eq("user_id", user.id).eq("name", oldName);

  return NextResponse.json({ ok: true });
}
