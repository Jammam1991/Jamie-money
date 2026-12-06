import { NextResponse, type NextRequest } from "next/server";
import { APP_LOGIN_COOKIE } from "@/lib/app-login";

// First stop of the iPhone app's sign-in sheet: remember that this browser is
// the app's sheet, then continue to the Supabase authorize URL the app built.
export async function GET(request: NextRequest) {
  const target = request.nextUrl.searchParams.get("u") ?? "";
  const authorize = new URL("/auth/v1/authorize", process.env.NEXT_PUBLIC_SUPABASE_URL);

  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return NextResponse.redirect(new URL("/login?error=auth_failed", request.url));
  }
  // Only ever forward to our own Supabase sign-in, never to an arbitrary site.
  if (url.origin !== authorize.origin || url.pathname !== authorize.pathname) {
    return NextResponse.redirect(new URL("/login?error=auth_failed", request.url));
  }

  const response = NextResponse.redirect(url);
  response.cookies.set(APP_LOGIN_COOKIE, "1", {
    path: "/auth",
    maxAge: 600,
    httpOnly: true,
    secure: true,
    sameSite: "lax",
  });
  return response;
}
