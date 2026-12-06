import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

// GET /api/reconcile/payer-links
//   List every PushPress-member ⇄ Stripe-payer link (e.g. a parent's Stripe
//   name/email paying for a child's PushPress membership), so the reconciler
//   can auto-match them instead of re-flagging "no Stripe match" every month.
// POST /api/reconcile/payer-links  { ppName, payerKey, note? }
//   Create a link.
// DELETE /api/reconcile/payer-links?id=...
//   Remove a link.

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  const { data, error } = await supabase
    .from("pp_stripe_payer_links")
    .select("id, pp_name, payer_key, note")
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const links = (data ?? []).map(r => ({ id: r.id, ppName: r.pp_name, payerKey: r.payer_key, note: r.note ?? undefined }));
  return NextResponse.json({ links });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  let body: { ppName?: string; payerKey?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const ppName = body.ppName?.trim();
  const payerKey = body.payerKey?.trim();
  if (!ppName || !payerKey)
    return NextResponse.json({ error: "pp_name_and_payer_key_required" }, { status: 400 });

  const { data, error } = await supabase
    .from("pp_stripe_payer_links")
    .insert({ pp_name: ppName, payer_key: payerKey, note: body.note?.trim() || null, created_by: user.id })
    .select("id, pp_name, payer_key, note")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ link: { id: data.id, ppName: data.pp_name, payerKey: data.payer_key, note: data.note ?? undefined } });
}

export async function DELETE(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "missing_id" }, { status: 400 });

  const { error } = await supabase.from("pp_stripe_payer_links").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
