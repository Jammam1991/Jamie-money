import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { plaidClient } from "@/lib/plaid/server";
import { requireCronAuth } from "@/lib/api-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/plaid/ensure-webhooks
// Checks what webhook URL Plaid has on record for every item, then updates any
// that don't match NEXT_PUBLIC_APP_URL.
// Auth: CRON_SECRET bearer only.
export async function GET(req: Request) {
  const denied = await requireCronAuth(req);
  if (denied) return denied;

  const expectedWebhook = process.env.NEXT_PUBLIC_APP_URL
    ? `${process.env.NEXT_PUBLIC_APP_URL}/api/plaid/webhook`
    : null;

  if (!expectedWebhook) {
    return NextResponse.json({ error: "NEXT_PUBLIC_APP_URL not set" }, { status: 500 });
  }

  const supabase = createServiceClient();
  const { data: items, error } = await supabase
    .from("plaid_items")
    .select("id, institution_name, access_token, status")
    .eq("is_manual", false)
    .neq("status", "removed");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items?.length) return NextResponse.json({ ok: true, items: 0 });

  const results = await Promise.allSettled(
    items.map(async (item) => {
      if (!item.access_token) return { institution: item.institution_name, skip: "no_access_token" };

      const { data } = await plaidClient().itemGet({ access_token: item.access_token });
      const current = data.item.webhook ?? null;
      const needsUpdate = current !== expectedWebhook;

      if (needsUpdate) {
        await plaidClient().itemWebhookUpdate({
          access_token: item.access_token,
          webhook: expectedWebhook,
        });
      }

      return {
        institution: item.institution_name,
        webhook_was: current,
        webhook_now: expectedWebhook,
        updated: needsUpdate,
      };
    })
  );

  const report = results.map((r) =>
    r.status === "fulfilled" ? r.value : { error: String((r as PromiseRejectedResult).reason) }
  );

  return NextResponse.json({ expected_webhook: expectedWebhook, items: report });
}
