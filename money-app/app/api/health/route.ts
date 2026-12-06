import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";

export const runtime = "nodejs";

// GET /api/health
// Connectivity check for server-to-server callers (e.g. the gym dashboard).
// Authenticated via either a Supabase session cookie, an x-api-key header,
// or an "Authorization: Bearer <key>" header.
export async function GET(req: Request) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  return NextResponse.json({ ok: true, auth: auth.mode });
}
