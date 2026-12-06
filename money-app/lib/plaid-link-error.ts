// Turn Plaid Link's exit payload into something a human can act on.
//
// Link renders its own generic screen — "Something went wrong / You can try
// again later or find another bank to continue" — for every institution-side
// failure, and the same screen for a dead link token. `onExit` receives the
// real reason, but we used to drop the argument on the floor, so a reconnect
// that failed looked identical whether the bank was down, the password had
// changed, or our own token was stale. PenFed (ins_138228) sat in that state
// with no way to tell which.
//
// The codes below are the ones that actually reach a reconnect. Anything else
// falls back to Plaid's own `display_message` (already user-facing) and then to
// `error_message` (developer-facing but better than nothing).

export type PlaidExitError = {
  error_type?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  display_message?: string | null;
};

// `{bank}` is substituted with the institution name when Link reports one.
const PLAIN_ENGLISH: Record<string, string> = {
  // ── The bank's side ────────────────────────────────────────────────────────
  INSTITUTION_DOWN:
    "{bank}'s system is down. That's on their end, not yours — nothing to fix here. Try again in a day or two.",
  INSTITUTION_NOT_RESPONDING:
    "{bank} didn't answer. That's on their end, not yours. Try again in a day or two.",
  INSTITUTION_NOT_AVAILABLE:
    "{bank} is unavailable right now — usually scheduled maintenance. Try again later.",
  INSTITUTION_NO_LONGER_SUPPORTED:
    "{bank} can no longer be connected automatically. Import a CSV from their website instead.",
  PLANNED_MAINTENANCE: "{bank} is down for planned maintenance. Try again later.",

  // ── Sign-in ───────────────────────────────────────────────────────────────
  INVALID_CREDENTIALS: "Wrong username or password for {bank}.",
  INVALID_MFA: "That security code was wrong or had already expired.",
  INVALID_SEND_METHOD: "{bank} couldn't send the security code that way. Pick a different method.",
  ITEM_LOCKED:
    "{bank} locked the account after too many failed sign-ins. Sign in on {bank}'s own website to unlock it, then reconnect.",
  USER_SETUP_REQUIRED:
    "{bank} needs something from you on their own website first — usually accepting new terms or verifying a detail. Do that, then reconnect.",
  MFA_NOT_SUPPORTED: "{bank}'s security step can't be completed here.",
  NO_ACCOUNTS: "{bank} connected but returned no accounts this app can use.",

  // ── Our side ──────────────────────────────────────────────────────────────
  INVALID_LINK_TOKEN: "This connection session expired. Close this and press Reconnect again.",
  OAUTH_STATE_ID_ALREADY_PROCESSED:
    "This sign-in link was already used. Close this and press Reconnect again.",
  INTERNAL_SERVER_ERROR: "Plaid hit an internal error. Try again in a few minutes.",
  RATE_LIMIT_EXCEEDED: "Too many attempts in a short time. Wait a few minutes, then try again.",
  ADDITION_LIMIT: "This account is already connected.",
};

// Returns null when there is nothing worth showing — `error` is null whenever
// the user simply closed Link without hitting a failure, and that is not an
// error worth painting red under the button.
export function describePlaidExit(
  error: PlaidExitError | null | undefined,
  institutionName?: string | null,
): string | null {
  const code = error?.error_code;
  if (!code) return null;

  const bank = institutionName?.trim() || "The bank";
  const known = PLAIN_ENGLISH[code];
  const plain =
    known?.replace(/\{bank\}/g, bank) ??
    error?.display_message ??
    error?.error_message ??
    "Plaid couldn't finish the connection.";

  // Always keep the raw code visible. It is the only thing that makes a repeat
  // failure searchable — in Plaid's docs, in this file, or in a bug report.
  return `${plain} (${code})`;
}
