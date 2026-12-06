import { createServerClient } from "@supabase/ssr";
import type { JWK } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { guestCookieName, passIsValid } from "@/lib/story-pass";

type Jwks = { keys: JWK[] };

// The signing keys used to verify access tokens locally, cached at MODULE scope
// so they survive across requests on a warm serverless instance.
//
// This cache is the whole point of the exercise. auth-js does cache the JWKS,
// but on the GoTrueClient instance — and updateSession() builds a brand new
// client per request, so that cache is empty every time. Left to itself,
// getClaims() would fetch /.well-known/jwks.json on every single request:
// exactly the round trip we're removing, just pointed at a different URL. Held
// here instead, it's fetched once per instance per TTL and every request after
// that verifies with zero network.
const JWKS_TTL_MS = 10 * 60 * 1000; // matches auth-js's own JWKS_TTL
let jwksCache: Jwks | null = null;
let jwksCachedAt = 0;
let jwksInFlight: Promise<Jwks | null> | null = null;

async function getJwks(): Promise<Jwks | null> {
  if (jwksCache && Date.now() - jwksCachedAt < JWKS_TTL_MS) return jwksCache;
  // Collapse concurrent misses onto one fetch rather than stampeding the
  // endpoint when an instance comes up cold under load.
  if (jwksInFlight) return jwksInFlight;

  const pending = (async (): Promise<Jwks | null> => {
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
        {
          headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
          cache: "no-store",
        },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as Jwks;
      if (!data?.keys?.length) return null;
      jwksCache = data;
      jwksCachedAt = Date.now();
      return data;
    } catch {
      return null; // caller falls back to getUser()
    } finally {
      jwksInFlight = null;
    }
  })();

  jwksInFlight = pending;
  return pending;
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims() rather than getUser(): getUser() ALWAYS makes a network round
  // trip to Supabase's auth server, and this middleware runs on every single
  // request the matcher below covers — every page navigation, every RSC fetch,
  // every badge poll. That round trip was pure latency in front of every
  // navigation, felt worst on cellular.
  //
  // getClaims() verifies the access token's signature locally with WebCrypto
  // against the project's ES256 JWKS (confirmed published for this project), so
  // a valid unexpired token costs no network at all. It is a real signature +
  // expiry check, not a "trust the cookie" shortcut. Two behaviours worth
  // knowing, both verified against @supabase/auth-js in node_modules:
  //   - It calls getSession() internally, which still auto-refreshes an expired
  //     token and writes the rotated cookies through setAll above. Sessions keep
  //     renewing exactly as before.
  //   - If a token is signed with the legacy symmetric HS256 secret (no `kid`,
  //     so nothing to verify against), it falls back to a getUser() network
  //     call on its own. Safe degradation: correct always, fast when possible.
  //
  // If the JWKS is unavailable we deliberately fall back to getUser() rather
  // than letting getClaims() fetch the keys itself: a failed key lookup surfaces
  // as an auth error, which would bounce a perfectly valid session to /login
  // over a transient network blip. Slower is better than signed out.
  //
  // The try/catch is NOT belt-and-braces — getClaims() genuinely throws on some
  // inputs instead of returning an error, and an uncaught throw in middleware
  // 500s every route in the app. Verified against auth-js: validateExp() raises
  // a plain `new Error("JWT has expired")` / `"Missing exp claim"`, and
  // decodeJWT() raises on a malformed token. None of those carry the
  // `__isAuthError` marker, so getClaims()'s own catch rethrows them rather than
  // converting them to `{ data: null, error }`. That is reachable in normal
  // operation: getSession() skips its refresh when a stored session has no
  // `expires_at` (`hasExpired` is hard-coded false in that branch), so it can
  // hand getClaims an already-expired token to choke on. getUser() is the safe
  // fallback — it resolves errors instead of throwing.
  const jwks = await getJwks();
  let user: unknown = null;
  try {
    if (jwks) {
      const { data } = await supabase.auth.getClaims(undefined, { jwks });
      user = data?.claims ?? null;
    } else {
      const { data } = await supabase.auth.getUser();
      user = data.user;
    }
  } catch {
    try {
      const { data } = await supabase.auth.getUser();
      user = data.user;
    } catch {
      // Both paths failed — treat as signed out. A trip through /login is
      // recoverable; a 500 from middleware locks the entire app.
      user = null;
    }
  }

  const path = request.nextUrl.pathname;
  // The settlement story has its own door too: Jamie has no Money App account
  // and arrives on a short-lived pass minted for him (see lib/story-pass.ts).
  // Without this, the redirect below fired first and every visit died on
  // /login?pass=… — the door was never reached, so the pass was never spent.
  //
  // Two ways in, and both are a real signature check, not a "has a cookie"
  // shortcut:
  //   • /divorce/story/enter carrying a valid pass — swaps it for the cookie
  //   • anything under /divorce/story carrying a valid pass cookie
  // The pass grants that subtree and nothing else, and every page there checks
  // it again for itself.
  const isStoryGuest =
    path === "/divorce/story/enter"
      ? passIsValid(request.nextUrl.searchParams.get("pass") ?? "")
      : (path === "/divorce/story" || path.startsWith("/divorce/story/")) &&
        passIsValid(request.cookies.get(guestCookieName())?.value ?? "");

  // The CPA portal has its own sign-in doors: the accountant has no GitHub
  // account. He either signs in at /cpa/login, or opens the standing link his
  // client sent him — /s/<code>, or the older /cpa/enter. All of them are
  // reached SIGNED OUT by definition — that is the entire point of a door — so
  // the redirect below has to let them through, or the link bounces to a login
  // page and the guest never learns he was holding a working key.
  //
  // Reachable grants nothing: each of those routes checks the link's signature
  // against the live guest row, and hands over a PIN prompt, not the books. Add
  // any future door here too — forgetting is silent, and looks like the link is
  // broken rather than like the gate is closing it.
  const isCpaDoor =
    path === "/cpa/login" ||
    path.startsWith("/cpa/login/") ||
    path === "/cpa/enter" ||
    path.startsWith("/s/");
  const isAuthRoute =
    path.startsWith("/login") ||
    path.startsWith("/auth") ||
    path === "/privacy" || // public privacy policy, linked from Google's consent screen
    isCpaDoor ||
    path.startsWith("/api/"); // API routes authenticate themselves (CRON_SECRET, webhook sig, etc.)

  // Redirect to login if not signed in (except for auth routes). Being signed in
  // is all this checks — whether the visitor may see anything is decided by the
  // page itself (see lib/cpa-access.ts for the portal).
  if (!user && !isAuthRoute && !isStoryGuest) {
    const url = request.nextUrl.clone();
    if (path === "/cpa" || path.startsWith("/cpa/") || path === "/lawyer" || path.startsWith("/lawyer/")) {
      url.pathname = "/cpa/login";
      // Nothing on the portal's query string survives the trip — the sign-in
      // page has no use for it and it would only show up in the address bar.
      url.search = "";
    } else {
      url.pathname = "/login";
    }
    return NextResponse.redirect(url);
  }

  // Redirect to dashboard if signed in and on login page
  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/personal";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
