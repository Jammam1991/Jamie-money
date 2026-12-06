// Server-to-server calls into the gym dashboard.
//
// GYM_DASHBOARD_SECRET holds the gym dashboard's CRON_SECRET (the two apps'
// own CRON_SECRETs differ, and the api-keys aren't paired) — it is the machine
// credential the gym's guarded endpoints accept as a bearer, e.g.
// /api/facebook/projection, whose per-ad-set breakdown is otherwise limited to
// a signed-in user. GYM_DASHBOARD_API_KEY rides along for the endpoints that
// check that instead.
//
// Both are optional by design: the aggregate figures MoneyApp needs stay
// reachable without either, so a missing credential costs the named breakdown,
// not the projection.

// The gym dashboard's canonical production host. GYM_DASHBOARD_URL overrides
// it, but this stays as the last-resort target — a stale env var (an old
// preview deployment, say) shouldn't be able to silently cost us a live number.
const CANONICAL_GYM_URL = "https://gym-dashboard-v2.vercel.app";
// Personal-only copy (Jamie's): Money App reads Chris's gym dashboard for
// BoxingRX figures and tasks. This app has no business side, so every call is
// switched off here rather than left to fail against someone else's server.
const GYM_DISABLED = true as boolean;

// Every call into the gym dashboard happens INSIDE a page render (the Business
// overview and both budget screens await one before they can paint). An
// un-timed fetch there is not a slow number, it is a page that never loads:
// Node's default socket timeouts run to several minutes, gymFetch retries up to
// three times, and the render blocks on all of it until the serverless function
// itself is killed and the browser is left holding the loading skeleton for
// good. Cap it instead — these calls already degrade silently to a budget-based
// projection, so bailing early costs a live figure, never the screen.
export const GYM_FETCH_TIMEOUT_MS = 8_000;

// A header value pasted into a dashboard env var can arrive with a trailing
// newline or stray control character. fetch() THROWS on those rather than
// ignoring them, which would take out the whole call — and, because these
// fetches all swallow their errors and fall back, it would show up as a
// silently wrong projection rather than an error. So drop a value we can't
// safely send.
function headerSafe(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v || /[^\t\x20-\x7e]/.test(v)) return null;
  return v;
}

export function gymMachineHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const secret = headerSafe(process.env.GYM_DASHBOARD_SECRET);
  if (secret) headers["authorization"] = `Bearer ${secret}`;
  const apiKey = headerSafe(process.env.GYM_DASHBOARD_API_KEY);
  if (apiKey) headers["x-api-key"] = apiKey;
  return headers;
}

async function attempt(
  url: string,
  label: string,
  headers?: Record<string, string>,
): Promise<Response | null> {
  try {
    const res = await fetch(url, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(GYM_FETCH_TIMEOUT_MS),
    });
    if (res.ok) return res;
    console.warn(`[${label}] ${url} returned ${res.status}`);
    return null;
  } catch (err) {
    console.warn(`[${label}] ${url} failed`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * Send a change to the gym dashboard (e.g. PATCH a task). Unlike gymFetch this
 * never retries or drops the credentials: a write either goes through with
 * MoneyApp's key or fails loudly, and the caller shows the gym's own message.
 */
export async function gymWrite(path: string, method: "PATCH" | "POST", body: unknown): Promise<Response> {
  // Personal-only copy: there is no gym dashboard to talk to.
  if (GYM_DISABLED) return new Response("No gym dashboard in this app.", { status: 503 });
  const host = (process.env.GYM_DASHBOARD_URL || CANONICAL_GYM_URL).replace(/\/+$/, "");
  return fetch(`${host}${path}`, {
    method,
    headers: { ...gymMachineHeaders(), "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
}

/**
 * GET a gym dashboard endpoint, authenticated when we can be, and keep trying
 * the ways that might still work:
 *   1. configured host, with credentials  (unlocks the named detail)
 *   2. configured host, no credentials    (survives a stale/malformed secret)
 *   3. canonical host, no credentials     (survives a stale GYM_DASHBOARD_URL)
 *
 * Every caller of this degrades SILENTLY — a failure doesn't error, it quietly
 * swaps a live figure for a stale budget one, which is how the Targeting
 * projection sat wrong for a week without anyone seeing a broken page. Hence
 * both the retries and the logging: the log line is the only way to tell a live
 * number from a fallback after the fact.
 *
 * @param path endpoint path beginning with "/", e.g. "/api/facebook/projection"
 */
export async function gymFetch(
  path: string,
  label: string,
): Promise<Response | null> {
  // Personal-only copy: there is no gym dashboard to talk to.
  if (GYM_DISABLED) return null;
  const configured = (process.env.GYM_DASHBOARD_URL || CANONICAL_GYM_URL).replace(/\/+$/, "");
  const headers = gymMachineHeaders();

  if (Object.keys(headers).length > 0) {
    const authed = await attempt(`${configured}${path}`, label, headers);
    if (authed) return authed;
    console.warn(`[${label}] retrying without credentials`);
  }
  const bare = await attempt(`${configured}${path}`, label);
  if (bare) return bare;

  if (configured !== CANONICAL_GYM_URL) {
    console.warn(`[${label}] falling back to ${CANONICAL_GYM_URL}`);
    return attempt(`${CANONICAL_GYM_URL}${path}`, label);
  }
  return null;
}
