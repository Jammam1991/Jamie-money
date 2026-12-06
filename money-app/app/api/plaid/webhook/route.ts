import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { importJWK, jwtVerify } from "jose";
import { createServiceClient } from "@/lib/supabase/server";
import { syncPlaidItem } from "@/lib/plaid-sync";
import { syncInvestmentHoldings } from "@/lib/plaid-investments";
import { syncLiabilities } from "@/lib/plaid-liabilities";
import { plaidClient } from "@/lib/plaid/server";

export const runtime = "nodejs";
export const maxDuration = 300;

// Cache Plaid's public verification keys so we don't fetch on every webhook.
const keyCache = new Map<string, { jwk: Record<string, unknown>; expires: number }>();

async function verifyWebhook(req: Request, rawBody: string): Promise<boolean> {
  try {
    const token = req.headers.get("Plaid-Verification");
    if (!token) return false;

    const [headerB64] = token.split(".");
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString()) as { kid?: string };
    const kid = header.kid;
    if (!kid) return false;

    let cached = keyCache.get(kid);
    if (!cached || cached.expires < Date.now()) {
      const resp = await plaidClient().webhookVerificationKeyGet({ key_id: kid });
      const jwk = resp.data.key as unknown as Record<string, unknown>;
      cached = { jwk, expires: Date.now() + 15 * 60 * 1000 };
      keyCache.set(kid, cached);
    }

    const publicKey = await importJWK(cached.jwk);
    const { payload } = await jwtVerify(token, publicKey, { maxTokenAge: "5 min" });

    const bodyHash = createHash("sha256").update(rawBody).digest("hex");
    return payload.request_body_sha256 === bodyHash;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const rawBody = await req.text();

  if (!(await verifyWebhook(req, rawBody))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { webhook_type, webhook_code, item_id, error: plaidError } = JSON.parse(rawBody) as {
    webhook_type: string;
    webhook_code: string;
    item_id: string;
    error?: { error_code?: string; error_message?: string } | null;
  };

  const supabase = createServiceClient();
  const { data: item } = await supabase
    .from("plaid_items")
    .select("id, user_id, access_token, cursor, scope, institution_name, status")
    .eq("item_id", item_id)
    .single();

  if (!item) return NextResponse.json({ ok: true });

  // SYNC_UPDATES_AVAILABLE is the modern /transactions/sync trigger.
  // DEFAULT_UPDATE / INITIAL_UPDATE / HISTORICAL_UPDATE / TRANSACTIONS_REMOVED
  // are the legacy /transactions/get triggers — we still trigger a sync on
  // them in case Plaid sends them for older items or during product changes.
  const TRANSACTION_SYNC_TRIGGERS = new Set([
    "SYNC_UPDATES_AVAILABLE",
    "DEFAULT_UPDATE",
    "INITIAL_UPDATE",
    "HISTORICAL_UPDATE",
    "TRANSACTIONS_REMOVED",
  ]);

  if (webhook_type === "TRANSACTIONS" && TRANSACTION_SYNC_TRIGGERS.has(webhook_code)) {
    // Only sync transactions here. Investments and liabilities have their own
    // dedicated webhook types (HOLDINGS, INVESTMENTS_TRANSACTIONS, LIABILITIES)
    // and are also covered by the daily cron — calling them on every transaction
    // event multiplies API usage unnecessarily.
    // syncPlaidItem stamps last_synced_at itself, and only when the sync
    // worked. Stamping it here as well made a FAILED sync look fresh: the cron
    // skipped retrying it and the broken-bank alert's 24-hour clock never ran
    // out.
    await syncPlaidItem(supabase, item.user_id, item);
  } else if (webhook_type === "ITEM" && webhook_code === "LOGIN_REPAIRED") {
    // The bank login was fixed (update mode). This is what clears a
    // "pending_expiration" warning, which a normal sync deliberately keeps.
    await supabase
      .from("plaid_items")
      .update({ status: "good", error_code: null, error_message: null })
      .eq("id", item.id);
  } else if (webhook_type === "ITEM" && webhook_code === "ERROR") {
    await supabase.from("plaid_items").update({
      status: "error",
      error_code: plaidError?.error_code ?? null,
      error_message: plaidError?.error_message ?? null,
    }).eq("id", item.id);
  } else if (webhook_type === "ITEM" && webhook_code === "PENDING_EXPIRATION") {
    await supabase.from("plaid_items").update({ status: "pending_expiration" }).eq("id", item.id);
  } else if (webhook_type === "HOLDINGS" || webhook_type === "INVESTMENTS_TRANSACTIONS") {
    await syncInvestmentHoldings(supabase, item.user_id, item);
  } else if (webhook_type === "LIABILITIES") {
    await syncLiabilities(supabase, item.user_id, item);
  }

  return NextResponse.json({ ok: true });
}
