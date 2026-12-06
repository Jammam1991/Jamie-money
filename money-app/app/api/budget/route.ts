import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const VALID_SCOPES = new Set(["chris", "jamie", "joint", "lennon", "business", "business_planned", "business_planned_actual"]);

type UpsertBody = { scope: string; category: string; monthly_amount: number; parent_category?: string | null };
type DeleteBody = { scope: string; category: string };
type ReorderBody = { scope: string; orders: Array<{ category: string; sort_order: number }> };

export async function PUT(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: UpsertBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, category, monthly_amount, parent_category } = body;
  if (!VALID_SCOPES.has(scope)) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  if (!category?.trim()) return NextResponse.json({ error: "missing_category" }, { status: 400 });
  const amount = Number(monthly_amount);
  if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "invalid_amount" }, { status: 400 });

  // Only touch parent_category when the caller sent it (an explicit null still
  // clears it). Every amount edit omits the key, and writing `null` for a
  // missing one unhooked a sub-category from its parent the moment its budget
  // was changed — it came back as a top-level row on the next load. The upsert
  // only updates the columns in the payload, so leaving the key out keeps it.
  const { error } = await supabase
    .from("budgets")
    .upsert(
      {
        user_id: user.id,
        scope,
        category: category.trim(),
        monthly_amount: amount,
        ...("parent_category" in body ? { parent_category: parent_category?.trim() || null } : {}),
      },
      { onConflict: "user_id,scope,category" }
    );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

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

  const { scope, category } = body;
  if (!VALID_SCOPES.has(scope)) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  if (!category?.trim()) return NextResponse.json({ error: "missing_category" }, { status: 400 });

  const { error } = await supabase
    .from("budgets")
    .delete()
    .eq("user_id", user.id)
    .eq("scope", scope)
    .eq("category", category.trim());
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: ReorderBody;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { scope, orders } = body;
  if (!VALID_SCOPES.has(scope)) return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  if (!Array.isArray(orders) || orders.length === 0) return NextResponse.json({ error: "invalid_orders" }, { status: 400 });

  const { error } = await supabase
    .from("budget_sort")
    .upsert(
      orders.map(({ category, sort_order }) => ({
        user_id: user.id,
        scope,
        category: category.trim(),
        sort_order,
      })),
      { onConflict: "user_id,scope,category" }
    );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
