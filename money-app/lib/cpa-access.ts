/**
 * Who is allowed into the CPA portal, and for whose books.
 *
 * The same list also holds lawyers (`role = 'lawyer'`). They come through the
 * same door — link + PIN — but the tax portal is not theirs: every CPA-facing
 * lookup here (`findCpaGuestByEmail`, `resolveCpaGuest`) answers for accountant
 * rows only. The door itself (`findGuestByEmail`, the link code, the sign-in
 * form) is shared, and sends each guest to their own home.
 *
 * The accountant signs in as HIMSELF (his own email, his own auth user). That
 * gives him no data — every table in this app is scoped to `user_id`, and his id
 * owns nothing. What lets him see anything is a row in `cpa_access` naming his
 * email as a guest of an owner. `resolveCpaGuest()` is the one place that turns
 * "signed-in visitor" into "may read owner X", and /cpa is the only page that
 * calls it.
 *
 * The lookup runs on the service key because the guest's own session cannot see
 * an owner's row (RLS). That is also why this module never accepts an owner id
 * from the caller: the owner is always something it resolved itself.
 */

import { cookies } from "next/headers";

import {
  cpaViewFromRow,
  DEFAULT_CPA_VIEW,
  guestHome,
  guestKindFromRow,
  guestRowForClient,
  isLockedOut,
  isYearAllowed,
  normalizeAllowedYears,
  normalizeCpaEmail,
  PIN_LOCKOUT_MINUTES,
  PIN_MAX_ATTEMPTS,
  yearsForGuest,
  type CpaAccessRow,
  type CpaGuest,
  type CpaViewSettings,
  type CpaViewToggleKey,
} from "@/lib/cpa-access-shared";
import { CPA_LINK_COOKIE, cpaLinkCodeMatches, normalizeCpaLinkCode } from "@/lib/cpa-link";
import { createClient, createServiceClient } from "@/lib/supabase/server";

// Re-exported so server callers can keep importing everything from one place.
export {
  cpaViewFromRow,
  DEFAULT_CPA_VIEW,
  guestHome,
  guestKindFromRow,
  guestRowForClient,
  isLockedOut,
  isYearAllowed,
  normalizeAllowedYears,
  normalizeCpaEmail,
  PIN_LOCKOUT_MINUTES,
  PIN_MAX_ATTEMPTS,
  yearsForGuest,
  type CpaAccessRow,
  type CpaGuest,
  type CpaViewSettings,
  type CpaViewToggleKey,
};

/** True when `cpa_access` hasn't been created yet, rather than a real failure. */
export function isMissingCpaTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /relation .* does not exist|could not find the table/i.test(err.message ?? "")
  );
}

function stillValid(row: { expires_at: string | null }): boolean {
  if (!row.expires_at) return true;
  const t = Date.parse(row.expires_at);
  return Number.isNaN(t) ? true : t > Date.now();
}

function guestFromRow(row: CpaAccessRow & { owner_id: string }): CpaGuest {
  return {
    id: row.id,
    ownerId: row.owner_id,
    email: row.email,
    label: row.label,
    expiresAt: row.expires_at,
    view: cpaViewFromRow(row),
    ...guestKindFromRow(row as { role?: unknown; lawyer_pages?: unknown }),
  };
}

/**
 * The ACCOUNTANT row for an email, or null — a lawyer on the same list gets
 * null here. This is what the tax portal and the shared-access API ask, so
 * neither can ever answer a lawyer with tax figures.
 */
export async function findCpaGuestByEmail(email: string): Promise<CpaGuest | null> {
  const guest = await findGuestByEmail(email);
  return guest?.role === "cpa" ? guest : null;
}

/**
 * The guest row for an email, whatever kind, or null. Exported for the sign-in
 * gate, which has to know whether an address is on the list BEFORE it will mail
 * anyone a link.
 */
export async function findGuestByEmail(email: string): Promise<CpaGuest | null> {
  const service = createServiceClient();
  // `*` rather than a column list so this keeps working against a database that
  // hasn't had the view-settings columns pasted in yet — naming a column that
  // doesn't exist would fail the whole query and lock the guest out. Anything
  // missing falls back to "show everything" in cpaViewFromRow.
  const { data, error } = await service
    .from("cpa_access")
    .select("*")
    .eq("email", normalizeCpaEmail(email))
    .eq("status", "active");

  if (error || !data?.length) return null;

  const row = (data as Array<CpaAccessRow & { owner_id: string }>).find(stillValid);
  return row ? guestFromRow(row) : null;
}

/**
 * Who the standing link in this browser says is knocking, or null.
 *
 * This identifies; it does NOT admit. The sign-in form uses it to put a name on
 * the PIN box so the accountant doesn't have to remember which address his
 * client used — nothing else reads it, and the PIN is still the only thing that
 * opens the books. So a link that leaks buys its holder a form with somebody
 * else's email printed on it and no way past.
 *
 * Re-validated from scratch every read: signature, then the live row's status
 * and expiry. A cookie set months ago is worth exactly what the row says today.
 */
export async function guestFromLinkCookie(): Promise<CpaGuest | null> {
  return findCpaGuestByLinkCode((await cookies()).get(CPA_LINK_COOKIE)?.value ?? null);
}

/**
 * The guest a short link code belongs to, or null.
 *
 * The code carries no row id — that is what got the URL down to forty-five
 * characters — so this works the only way left: sign every active guest and see
 * which signature matches. That is an HMAC per guest on a list that holds two
 * of them, and would still be nothing at a hundred.
 *
 * Same rule as everywhere else here: identifying is not admitting. A correct
 * code gets you the sign-in form with that guest's name on it. The PIN is the
 * gate, and the row's own `status` and `expires_at` are re-read right here, so
 * revoking access shuts the link on its very next use.
 */
export async function findCpaGuestByLinkCode(raw: string | null): Promise<CpaGuest | null> {
  const code = normalizeCpaLinkCode(raw);
  if (!code) return null;

  const service = createServiceClient();
  const { data, error } = await service.from("cpa_access").select("*").eq("status", "active");
  if (error || !data?.length) return null;

  const rows = data as Array<CpaAccessRow & { owner_id: string; created_at: string }>;
  const row = rows.find((r) => cpaLinkCodeMatches(r, code) && stillValid(r));
  return row ? guestFromRow(row) : null;
}

/**
 * The ACCOUNTANT behind the current session, or null when the visitor is signed
 * out, not on any guest list, revoked, expired — or a lawyer, whose pages are
 * elsewhere (see `resolveSignedInGuest`).
 */
export async function resolveCpaGuest(): Promise<CpaGuest | null> {
  const guest = await resolveSignedInGuest();
  return guest?.role === "cpa" ? guest : null;
}

/**
 * The guest behind the current session, of either kind, or null. The sign-in
 * door uses this to send someone already signed in to their own home
 * (`guestHome(guest.role)`).
 *
 * Also stamps `last_seen_at` so the owner can tell whether the portal was ever
 * opened. Best-effort: a failed stamp must never cost the accountant his page.
 */
export async function resolveSignedInGuest(): Promise<CpaGuest | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return null;

  const guest = await findGuestByEmail(user.email);
  if (!guest) return null;

  try {
    await createServiceClient()
      .from("cpa_access")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", guest.id);
  } catch {
    /* stamping is a nicety, not a gate */
  }

  return guest;
}

/** The signed-in visitor's email, for the "you're signed in as…" line. */
export async function currentUserEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.email ?? null;
}
