import { createClient } from "@/lib/supabase/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { APP_CALLBACK, APP_LOGIN_COOKIE } from "@/lib/app-login";
import { PERSON_COOKIE } from "@/lib/person-cookie";

// Signing in is opening the app, so it starts on Personal — whatever profile
// was picked last time — just like a fresh launch does (proxy.ts). proxy.ts
// can't see this one itself: you come back from GitHub's page or an email
// link, which the browser marks as arriving from another site, not as an
// open. Only when sign-in lands on the Personal overview (the default); a
// sign-in sent somewhere specific keeps the remembered profile.
function startOnPersonal(response: NextResponse, next: string): NextResponse {
  const path = next.split(/[?#]/)[0];
  if (path === "/" || path === "/personal") {
    response.cookies.set(PERSON_COOKIE, "combined", {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }
  return response;
}

// The email flows that may be redeemed here. "invite" is how a first-time CPA
// guest arrives: the owner generates the link before that accountant has an auth
// account, and an invite is the only kind that creates one.
const OTP_TYPES = ["magiclink", "email", "invite", "recovery"] as const;

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const token_hash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const type = (OTP_TYPES as readonly string[]).includes(rawType ?? "")
    ? (rawType as EmailOtpType)
    : null;
  const nextRaw = searchParams.get("next") ?? "/personal";
  // Reject anything that isn't a plain relative path to prevent open-redirect.
  const next = /^\/[^/\\]/.test(nextRaw) || nextRaw === "/" ? nextRaw : "/personal";

  // Inside the iPhone app's sign-in sheet: hand the code to the app, which holds
  // the PKCE verifier and loads this route again itself to redeem it.
  if (request.cookies.has(APP_LOGIN_COOKIE)) {
    const back = new URL(APP_CALLBACK);
    if (code) back.searchParams.set("code", code);
    const response = NextResponse.redirect(back);
    response.cookies.set(APP_LOGIN_COOKIE, "", { path: "/auth", maxAge: 0 });
    return response;
  }

  const supabase = await createClient();

  // PKCE flow (desktop)
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return startOnPersonal(NextResponse.redirect(`${origin}${next}`), next);
  }

  // Token hash flow (mobile — mail app opens in its own browser, no PKCE cookie)
  if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash, type });
    if (!error) return startOnPersonal(NextResponse.redirect(`${origin}${next}`), next);
  }

  return NextResponse.redirect(`${origin}/login?error=auth_failed`);
}
