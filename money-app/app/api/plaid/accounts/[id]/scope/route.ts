import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { followAccountTagsOnDebt } from "@/lib/debt-scope-follow";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  let body: { scope?: string };
  try {
    body = (await req.json()) as { scope?: string };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (body.scope !== "personal" && body.scope !== "business" && body.scope !== "both") {
    return NextResponse.json({ error: "scope must be personal, business, or both" }, { status: 400 });
  }

  const { error } = await supabase
    .from("plaid_accounts")
    .update({ scope: body.scope, is_excluded: body.scope === "business" })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Move a linked debt to the matching tab now — the bank sync no longer
  // rewrites a debt's owner from the account tags.
  const debtErr = await followAccountTagsOnDebt(supabase, user.id, id, { sideSwitched: true });
  if (debtErr) console.error("[plaid/accounts/scope] debt scope follow failed", debtErr);

  return NextResponse.json({ ok: true });
}
