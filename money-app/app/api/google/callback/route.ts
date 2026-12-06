import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { GoogleHeadersOnly, HEADERS_ONLY_STUCK, connectMailAccount, connectWithCode, googleAuthUrl, makeGoogleState, readGoogleStateFull, syncTasksWithGoogle } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";

// GET /api/google/callback — Google sends the person back here with a one-time code.
//
// Usually this is the same browser that's signed in to the app. From the iPhone
// app it isn't: Google won't sign in inside the app's web view, so the consent
// screen (and this callback) run in Safari, which isn't signed in. The signed
// state says who started it, so the connection is saved either way; Safari just
// gets a short "go back to MoneyApp" page instead of the calendar.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const code = url.searchParams.get("code");
  const state = readGoogleStateFull(url.searchParams.get("state"));
  const stateUser = state?.userId ?? null;
  const mailAdd = state?.back === "mailadd";
  const back = state?.back === "email" || mailAdd ? "/email" : "/projects/calendar";
  // Signed in as someone else than who started it: refuse.
  const userId = stateUser && (!user || user.id === stateUser) ? stateUser : null;

  const done = (flag: string, why?: string) => {
    if (user) {
      return NextResponse.redirect(`${origin}${back}?google=${flag}${why ? `&why=${encodeURIComponent(why)}` : ""}`);
    }
    return finishedPage(flag, why, state?.back === "email" || mailAdd);
  };

  if (url.searchParams.get("error") || !code || !userId) return done("denied");
  const again = state?.again ?? false;
  // Google gave only email headers, so emails wouldn't open: that sign-in was
  // revoked (wiping the old grant that kept it), and Google is asked once
  // more, clean. The main sign-in asks for Gmail with the calendar, since
  // revoking took both. See GMAIL_METADATA_SCOPE.
  const askAgain = (main: boolean) => NextResponse.redirect(main
    ? googleAuthUrl(origin, makeGoogleState(userId, state?.back === "calendar" ? "calendar" : "email", true), { gmail: true, fresh: true })
    : googleAuthUrl(origin, makeGoogleState(userId, "mailadd", true), { mailOnly: true, fresh: true }));
  // Another Gmail account for the inbox: saved on its own, the calendar is untouched.
  if (mailAdd) {
    try {
      const r = await connectMailAccount(userId, origin, code, again);
      // The main address without the calendar's permissions: one full reconnect for it.
      if (r.main && !r.renewed) return NextResponse.redirect(googleAuthUrl(origin, makeGoogleState(userId, "email", again), { gmail: true, fresh: again }));
      if (r.headersOnly) return done("error", HEADERS_ONLY_STUCK);
      return done(r.main ? "renewed" : "added", r.email);
    } catch (e) {
      if (e instanceof GoogleHeadersOnly) return askAgain(e.main);
      return done("error", e instanceof Error ? e.message.slice(0, 200) : "failed");
    }
  }
  try {
    const r = await connectWithCode(userId, origin, code, again);
    await syncTasksWithGoogle(userId).catch(() => {});
    if (r.headersOnly) return done("error", HEADERS_ONLY_STUCK);
  } catch (e) {
    if (e instanceof GoogleHeadersOnly) return askAgain(true);
    return done("error", e instanceof Error ? e.message.slice(0, 200) : "failed");
  }
  const res = done("connected");
  res.cookies.delete({ name: "g_state", path: "/api/google" }); // left over from the old cookie check
  return res;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function finishedPage(flag: string, why?: string, email = false) {
  const [title, body] =
    flag === "added" ? ["Gmail account added", "Go back to the MoneyApp app — it's in your inbox now."]
    : flag === "renewed" ? ["Gmail sign-in renewed", "Go back to the MoneyApp app — your email will load again."]
    : flag === "connected" && email ? ["Gmail is connected", "Go back to the MoneyApp app — your email will load on the Email page."]
    : flag === "connected" ? ["Google Calendar is connected", "Go back to the MoneyApp app — your calendars will load there."]
    : flag === "denied" ? ["Nothing was connected", "The Google sign-in was cancelled or ran too long. Go back to MoneyApp and tap Reconnect again."]
    : ["Google connection failed", `${why ?? "Unknown error"}. Go back to MoneyApp and tap Reconnect again.`];
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;
font:17px -apple-system,system-ui,sans-serif;color:#1f2937;background:#f5f2ec;text-align:center}
.card{max-width:360px;background:#fff;border-radius:16px;padding:28px 24px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 10px}p{margin:0;line-height:1.45;color:#4b5563}</style></head>
<body><div class="card"><h1>${flag === "connected" ? "✅ " : ""}${esc(title)}</h1><p>${esc(body)}</p></div></body></html>`;
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
