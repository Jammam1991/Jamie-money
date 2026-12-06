import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { googleAuthUrl, googleConfigured, makeGoogleState } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";

// GET /api/google/connect — sends the signed-in user to Google's consent screen.
// The iPhone app opens that screen in Safari, so the state carries who asked
// (signed) instead of relying on a cookie only the app's web view has.
// ?for=email (the Email page's Connect button) also asks for Gmail and comes
// back to /email instead of the calendar. ?for=mailadd adds ANOTHER Gmail
// account to the inbox (mail only; Google asks which account).
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const why = url.searchParams.get("for");
  const forEmail = why === "email" || why === "mailadd";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${origin}/login`);
  if (!googleConfigured()) return NextResponse.redirect(`${origin}${forEmail ? "/email" : "/projects/calendar"}?google=not-configured`);
  if (why === "mailadd") return NextResponse.redirect(googleAuthUrl(origin, makeGoogleState(user.id, "mailadd"), { mailOnly: true }));
  return NextResponse.redirect(googleAuthUrl(origin, makeGoogleState(user.id, forEmail ? "email" : "calendar"), { gmail: forEmail }));
}
