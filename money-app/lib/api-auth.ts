import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { isOwnerUser, notOwnerResponse } from "@/lib/owner-access";
import { createClient, createServiceClient } from "@/lib/supabase/server";

// Constant-time string comparison for bearer secrets. Hashing first equalizes
// the lengths (timingSafeEqual throws on mismatched buffers).
export function secretsEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export type AuthMode = "session" | "api_key";

export type AuthSuccess = {
  ok: true;
  mode: AuthMode;
  // user-scoped supabase client (cookie session) when mode === "session",
  // service-role client when mode === "api_key". For api_key mode, RLS is
  // bypassed so handlers MUST scope queries by `userId` themselves.
  supabase: Awaited<ReturnType<typeof createClient>>;
  // The MoneyApp user this request is acting on behalf of. Always present for
  // session auth. For api_key auth, present only when the api_keys row has
  // user_id set — null otherwise (key is only valid for non-scoped endpoints).
  userId: string | null;
  // The signed-in login when mode === "session"; null for api_key.
  user: User | null;
};

export type AuthFailure = {
  ok: false;
  response: NextResponse;
};

export type AuthResult = AuthSuccess | AuthFailure;

function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function extractApiKey(req: Request): string | null {
  const xApiKey = req.headers.get("x-api-key");
  if (xApiKey) return xApiKey.trim();

  const auth = req.headers.get("authorization");
  if (auth) {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match) return match[1].trim();
  }

  return null;
}

// Check both auth methods. Session takes precedence — if there's a signed-in
// user, that's the auth even if an api-key header is also present. API keys
// are accepted via either "x-api-key" or "Authorization: Bearer <key>".
export async function authenticateRequest(req: Request): Promise<AuthResult> {
  const sessionClient = await createClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (user) {
    return { ok: true, mode: "session", supabase: sessionClient, userId: user.id, user };
  }

  const apiKey = extractApiKey(req);
  if (apiKey) {
    const service = createServiceClient();
    const hash = hashApiKey(apiKey);
    const { data: row } = await service
      .from("api_keys")
      .select("id, is_active, user_id")
      .eq("key_hash", hash)
      .maybeSingle();

    if (row?.is_active) {
      // Fire and forget — don't block the request on the last_used_at write.
      void service
        .from("api_keys")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", row.id);

      return {
        ok: true,
        mode: "api_key",
        supabase: service,
        userId: row.user_id ?? null,
        user: null,
      };
    }
  }

  return {
    ok: false,
    response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
  };
}

export { hashApiKey };

/**
 * `authenticateRequest` for routes that reach past row-level security — Stripe
 * or the gym dashboard by an env key, the service-role key, data files in the
 * code. An API key still works as before; a session works only when it is the
 * owner's (see lib/owner-access.ts). A signed-in accountant or lawyer guest
 * gets a 403 instead of the owner's data.
 */
export async function authenticateOwnerRequest(req: Request): Promise<AuthResult> {
  const auth = await authenticateRequest(req);
  if (!auth.ok || auth.mode !== "session") return auth;
  if (await isOwnerUser(auth.user)) return auth;
  return { ok: false, response: notOwnerResponse() };
}

/**
 * Auth gate for cron and other Vercel-cron-driven endpoints. Returns
 * `null` if the request is allowed; otherwise returns a 401 response that
 * the caller should `return`.
 *
 * Accepts only `Authorization: Bearer <CRON_SECRET>`, which is how Vercel-cron
 * requests authenticate.
 *
 * A signed-in session is deliberately NOT enough: CPA guests are real Supabase
 * users, and these routes run with the service-role key across every user —
 * they email Jamie's statement, send bill reminders, run the full-DB backup and
 * make billed Plaid calls. There is no User-Agent fallback either; the header
 * is attacker-controlled. If CRON_SECRET is ever cleared in Vercel, cron runs
 * fail loudly with 401 rather than silently turning these endpoints public.
 */
export async function requireCronAuth(req: Request): Promise<NextResponse | null> {
  const auth = req.headers.get("authorization");

  const secret = process.env.CRON_SECRET;
  if (secret && auth?.startsWith("Bearer ") && secretsEqual(auth.slice(7), secret)) {
    return null;
  }

  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}
