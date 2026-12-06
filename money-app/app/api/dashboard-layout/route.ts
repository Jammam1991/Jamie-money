import { NextRequest, NextResponse } from "next/server";
import { dashboardCookieName } from "@/lib/dashboard-layout";

const ONE_YEAR = 60 * 60 * 24 * 365;

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.storageKey !== "string" || !body.storageKey) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const { storageKey, order, collapsed } = body as {
    storageKey: string;
    order: unknown;
    collapsed: unknown;
  };
  const value = encodeURIComponent(JSON.stringify({ o: order, c: collapsed }));
  if (value.length > 3500) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(dashboardCookieName(storageKey), value, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
    httpOnly: false,
  });
  return res;
}
