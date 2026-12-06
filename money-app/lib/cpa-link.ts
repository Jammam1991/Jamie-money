/**
 * The standing sign-in link for a CPA guest.
 *
 * The old link was a Supabase magic token: alive for an hour, good for one
 * click. An accountant who read his texts the next morning was locked out, and
 * the owner had to mint another — over and over. This link never dies. The
 * owner sends it once and that address works forever, on any device, as many
 * times as the guest needs.
 *
 * It carries no expiry of its own BECAUSE the checks that matter run at the
 * moment it is clicked, against the live guest row: revoked access, or a passed
 * `expires_at`, shuts the door on the very next visit. A link with a baked-in
 * lifetime buys nothing those two don't already cover — it only guarantees the
 * accountant is locked out on some morning nobody chose.
 *
 * The token is a signature, not a stored secret. Deriving it from the row means
 * there is no new column to migrate, nothing to look up, and — the part that
 * matters here — the owner can press the button in six months and get back the
 * SAME link he already texted, instead of quietly invalidating it.
 *
 * The link is NOT a credential on its own. Opening it proves only which guest
 * you claim to be — it hands you the sign-in form with that name on it, and the
 * PIN is still what gets you through. Two things have to leak, not one, which
 * is the whole reason a link with no expiry is a reasonable thing to text
 * somebody. To cut a leaked one off, revoke the guest (instant, and
 * reversible). To hand out a genuinely different link, remove that guest and
 * add them again — a new row means a new signature.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Where the opened link is remembered, so the sign-in form knows whose PIN it
 * is asking for.
 *
 * HttpOnly: no script on the page needs it, so nothing on the page can leak it.
 * It holds the same token the URL carried, which is a better home for that
 * token than an address bar, a browser history, and every log between here and
 * there.
 */
export const CPA_LINK_COOKIE = "cpa_link";

/** A year and a bit — the longest a browser will keep one. The cookie is a
 *  convenience, and the live row check runs every time it is read anyway. */
export const CPA_LINK_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/** Bump to invalidate every link ever issued. */
const VERSION = "v1";

/**
 * Signed with the service role key rather than a key of its own.
 *
 * It is already required for this feature to work at all, already set in every
 * environment, and never leaves the server — so a dedicated secret would add a
 * deploy step whose only effect is one more thing to forget. An HMAC reveals
 * nothing about the key that signs it.
 */
function signingKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Service role key is required to sign CPA links");
  return key;
}

/**
 * `created_at` as epoch milliseconds, not as the string Postgres handed back.
 *
 * The signature has to survive PostgREST changing how it renders a timestamptz
 * — a different precision or offset spelling of the same instant would silently
 * break every link in the wild. The instant itself doesn't drift.
 */
function rowFingerprint(row: { id: string; created_at: string }): string {
  const t = Date.parse(row.created_at);
  return `cpa-link:${VERSION}:${row.id}:${Number.isNaN(t) ? row.created_at : t}`;
}

/** The token for a guest row. Deterministic: same row, same link, always. */
export function signCpaLinkToken(row: { id: string; created_at: string }): string {
  return createHmac("sha256", signingKey()).update(rowFingerprint(row)).digest("base64url");
}

/**
 * Crockford's base32: no U, and no character that can be misread as another —
 * no 0/O, no 1/I/L. A code in this alphabet survives being read down a phone,
 * typed from a photo, or copied by hand off a screen.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** How many characters the code is. Twelve of these is 60 bits: 1.1 × 10¹⁸
 *  possibilities, which is not a space anyone walks. It can be this short
 *  because the code is not the credential — see the note at the top of the
 *  file. What it protects is the guest's NAME, which is all a correct guess
 *  reveals; the PIN, and its five-try freeze, stand behind it. */
const CODE_LENGTH = 12;

/**
 * The short code for a guest row — the whole of a link now.
 *
 * Same HMAC as before, just read out in an alphabet built for human eyes and
 * cut to length. The row id used to ride in the URL too; dropping it is what
 * takes the link from a hundred and twenty characters to forty-five, and
 * costs only a scan of the guest list to work out who a code belongs to.
 */
export function signCpaLinkCode(row: { id: string; created_at: string }): string {
  const digest = createHmac("sha256", signingKey()).update(rowFingerprint(row)).digest();
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += ALPHABET[digest[i] % ALPHABET.length];
  return out;
}

/** The full URL to send. `origin` has no trailing slash. */
export function cpaLinkUrl(origin: string, row: { id: string; created_at: string }): string {
  return `${origin}/s/${signCpaLinkCode(row)}`;
}

/**
 * What arrived in the URL, cleaned up, or null if it can't be a code.
 *
 * Forgiving on the way in: lower case, and the spaces or dashes somebody adds
 * when they retype a code by hand, all normalize to the same thing. Strict on
 * length and alphabet, so nothing else reaches the guest-list scan.
 */
export function normalizeCpaLinkCode(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (cleaned.length !== CODE_LENGTH) return null;
  return [...cleaned].every((c) => ALPHABET.includes(c)) ? cleaned : null;
}

/** Does this code belong to this row? Constant-time on purpose. */
export function cpaLinkCodeMatches(
  row: { id: string; created_at: string },
  code: string
): boolean {
  const expected = Buffer.from(signCpaLinkCode(row));
  const given = Buffer.from(code);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Split what came in on the query string. Shape only — nothing is trusted yet. */
export function parseCpaLinkToken(raw: string | null): { id: string; token: string } | null {
  const value = (raw ?? "").trim();
  const dot = value.indexOf(".");
  if (dot <= 0 || dot === value.length - 1) return null;
  const id = value.slice(0, dot);
  const token = value.slice(dot + 1);
  // The id half is used in a database lookup, so it has to look like a uuid
  // before it goes anywhere near one.
  if (!/^[0-9a-f-]{36}$/i.test(id) || token.length < 40) return null;
  return { id, token };
}

/** Does this token really belong to this row? Constant-time on purpose. */
export function cpaLinkTokenMatches(
  row: { id: string; created_at: string },
  token: string
): boolean {
  const expected = Buffer.from(signCpaLinkToken(row));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
