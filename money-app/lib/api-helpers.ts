import { NextRequest, NextResponse } from "next/server";
import type { AuthSuccess } from "@/lib/api-auth";

export function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

const YYYY_MM = /^\d{4}-(0[1-9]|1[0-2])$/;
const YYYY_MM_DD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export type MonthRange = { fromYm: string; toYm: string; fromDate: string; toDate: string };

// `from`/`to` are YYYY-MM. `fromDate` = first of `from`, `toDate` = last day of `to`.
export function parseMonthRange(req: NextRequest): MonthRange | NextResponse {
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from");
  const to = sp.get("to");
  if (!from || !to) return jsonError("from and to are required (YYYY-MM)", 400);
  if (!YYYY_MM.test(from) || !YYYY_MM.test(to)) {
    return jsonError("from and to must be YYYY-MM", 400);
  }
  if (from > to) return jsonError("from must be <= to", 400);

  const fromDate = `${from}-01`;
  const [toYear, toMonth] = to.split("-").map(Number);
  const lastDay = new Date(Date.UTC(toYear, toMonth, 0)).getUTCDate();
  const toDate = `${to}-${String(lastDay).padStart(2, "0")}`;

  return { fromYm: from, toYm: to, fromDate, toDate };
}

export type DateRange = { fromDate: string; toDate: string };

export function parseDateRange(req: NextRequest): DateRange | NextResponse {
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from");
  const to = sp.get("to");
  if (!from || !to) return jsonError("from and to are required (YYYY-MM-DD)", 400);
  if (!YYYY_MM_DD.test(from) || !YYYY_MM_DD.test(to)) {
    return jsonError("from and to must be YYYY-MM-DD", 400);
  }
  if (from > to) return jsonError("from must be <= to", 400);
  return { fromDate: from, toDate: to };
}

// session mode → auth.userId. api_key mode → ?user_id= or, if exactly one user
// has business data, fall back to that. The Money App is effectively single
// tenant, so callers (gym dashboard) shouldn't need to know any UUIDs.
export async function resolveUserId(
  auth: AuthSuccess,
  req: NextRequest,
): Promise<string | NextResponse> {
  if (auth.userId) return auth.userId;

  const explicit = req.nextUrl.searchParams.get("user_id");

  const { data, error } = await auth.supabase
    .from("business_accounts")
    .select("user_id")
    .limit(50);
  if (error) return jsonError(`failed to resolve user_id: ${error.message}`, 500);

  const distinct = Array.from(new Set((data ?? []).map((r) => r.user_id as string)));
  // ?user_id= is caller-supplied on a key that is not bound to a user, so it is
  // only honored for a user that actually has business data here — returning it
  // verbatim let an unbound key read any account by guessing its UUID.
  if (explicit) {
    if (distinct.includes(explicit)) return explicit;
    return jsonError("user_id not recognized", 403);
  }
  if (distinct.length === 1) return distinct[0];
  if (distinct.length === 0) {
    return jsonError("no business data found; cannot resolve user_id", 400);
  }
  return jsonError(
    "multiple users have business data; pass ?user_id=<uuid> to disambiguate",
    400,
  );
}

// First-of-month (YYYY-MM-01) for an ISO date string. Avoids timezone drift by
// slicing the string rather than going through Date.
export function monthStartOf(isoDate: string): string {
  return `${isoDate.slice(0, 7)}-01`;
}
