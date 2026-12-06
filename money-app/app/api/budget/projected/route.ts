import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const VALID_SCOPES = new Set(["chris", "jamie", "joint", "business", "business_planned", "business_planned_actual"]);

export async function PUT(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { scope: string; category: string; projected_monthly: number | null; month?: string | null };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, category, projected_monthly } = body;
  // Which month the typed amount is for ("YYYY-MM"). The override counts only
  // in that month — see storedOverrideForMonths. Omitted = the old standing
  // behaviour (personal screens, older clients).
  const month = typeof body.month === "string" && /^\d{4}-\d{2}$/.test(body.month) ? body.month : null;
  if (!VALID_SCOPES.has(scope)) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  if (!category?.trim()) return NextResponse.json({ error: "missing_category" }, { status: 400 });

  const amount = projected_monthly === null ? null : Number(projected_monthly);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
    return NextResponse.json({ error: "invalid_amount" }, { status: 400 });
  }

  // Clearing also clears the month, so a cleared row can't keep a stale tag.
  const withMonth = { projected_monthly: amount, projected_month: amount === null ? null : month };

  // Try updating an existing row first. Until supabase/budgets_projected_month.sql
  // is applied the column doesn't exist, so retry without it (old behaviour)
  // rather than failing the save.
  const updateRow = (fields: Record<string, unknown>) =>
    supabase
      .from("budgets")
      .update(fields)
      .eq("user_id", user.id)
      .eq("scope", scope)
      .eq("category", category.trim())
      .select("category");
  let { data: updated, error } = await updateRow(withMonth);
  let monthColumn = true;
  if (error && /projected_month/.test(error.message)) {
    monthColumn = false;
    ({ data: updated, error } = await updateRow({ projected_monthly: amount }));
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // No existing budget row for this category — create one so the override
  // isn't silently dropped. This happens when the user sets a projected value
  // before ever entering a monthly budget amount for the category.
  if (amount !== null && (!updated || updated.length === 0)) {
    const { error: insertError } = await supabase
      .from("budgets")
      .insert({
        user_id: user.id,
        scope,
        category: category.trim(),
        monthly_amount: 0,
        projected_monthly: amount,
        ...(monthColumn ? { projected_month: month } : {}),
      });
    if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
