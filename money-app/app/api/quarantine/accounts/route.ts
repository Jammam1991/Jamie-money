import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { maskedAccountLabel } from "@/lib/account-display";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, mask, scope")
    .eq("user_id", user.id)
    .order("name");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Build labels to match the accounts page: custom_name (or name) + ••••mask
  const raw = (data ?? []).map((a) => {
    const base = (a.custom_name as string | null) ?? (a.name as string);
    const mask = a.mask as string | null;
    return {
      id: a.id as string,
      label: maskedAccountLabel(base, mask),
      scope: (a.scope as string | null) ?? "personal",
      mask,
    };
  });

  // Sort: business-scope first, then by label. When the same physical card is
  // connected via two Plaid items (personal + business), business wins.
  raw.sort((x, y) => {
    if (x.scope !== y.scope) return x.scope === "business" ? -1 : 1;
    return x.label.localeCompare(y.label);
  });

  // Deduplicate by label (exact) then by last-4 digits (catches "Name ••••0860"
  // and "Other Name ••••0860" as the same card).
  const last4Of = (s: string | null) => s?.match(/\d{4}/)?.[0];
  const seenLabels = new Set<string>();
  const seenMasks = new Set<string>();

  const accounts = raw
    .filter((a) => {
      if (seenLabels.has(a.label)) return false;
      const l4 = last4Of(a.mask);
      if (l4 && seenMasks.has(l4)) return false;
      seenLabels.add(a.label);
      if (l4) seenMasks.add(l4);
      return true;
    })
    .map(({ id, label, scope }) => ({ id, label, scope }));

  return NextResponse.json({ accounts });
}
