import "server-only";

/**
 * The Supabase login behind a guest row (accountant or lawyer), and how to
 * shut it or open it again.
 *
 * A guest is a real login, so taking them off the list is not enough on its
 * own: the login would still work, straight at Supabase with the old PIN. When
 * access is turned off the login is banned; when the guest is removed it is
 * banned and its password scrambled too. Turning access back on, adding the
 * address again, or issuing a new PIN lifts the ban.
 *
 * Nothing is deleted: a guest's own rows (their uploads, say) stay put, and
 * the ban can always be lifted.
 */

import { randomBytes } from "node:crypto";

import { createServiceClient } from "@/lib/supabase/server";

type Service = ReturnType<typeof createServiceClient>;

/**
 * Setting a PIN overwrites a real login's password with the master key, and
 * both the guest email and `auth_user_id` are writable by whoever owns the
 * guest row. So before touching an account that already existed, prove it is
 * nothing more than this owner's guest login — otherwise any signed-in user
 * could list the owner's (or another owner's accountant's) email and take the
 * account over. Returns the refusal message, or null when it's safe.
 */
export async function refusePinTarget(
  service: Service,
  authUserId: string,
  email: string,
  callerId: string,
): Promise<string | null> {
  const refusal = "That email belongs to an existing login that isn't just a guest account, so a PIN can't be set on it.";
  if (authUserId === callerId) return refusal;

  const { data, error } = await service.auth.admin.getUserById(authUserId);
  if (error || !data.user) return "Couldn't check that login, so no PIN was set.";
  const target = data.user;
  if ((target.email ?? "").toLowerCase() !== email.toLowerCase()) return refusal;

  // Guest logins are only ever created here or by an emailed link; anything
  // signed in through GitHub is an owner's account.
  const meta = target.app_metadata ?? {};
  const providers: string[] = Array.isArray(meta.providers)
    ? meta.providers
    : meta.provider ? [meta.provider] : [];
  if (providers.some((p) => p !== "email")) return refusal;

  const [otherOwner, ownsGuests, ownsItems, ownsTx] = await Promise.all([
    service.from("cpa_access").select("id").eq("email", email).neq("owner_id", callerId).limit(1),
    service.from("cpa_access").select("id").eq("owner_id", authUserId).limit(1),
    service.from("plaid_items").select("id").eq("user_id", authUserId).limit(1),
    service.from("transactions").select("id").eq("user_id", authUserId).limit(1),
  ]);
  for (const r of [otherOwner, ownsGuests, ownsItems, ownsTx]) {
    if (r.error) return "Couldn't check that login, so no PIN was set.";
    if (r.data?.length) return refusal;
  }
  return null;
}

/**
 * The auth user behind an email, for a guest who already signed in with a link
 * before any PIN existed. There's no get-by-email in the admin SDK, so this
 * walks the user list — fine at this scale (a handful of accounts), and only
 * reached on that one migration path.
 */
export async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const service = createServiceClient();
  const target = email.toLowerCase();
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return null;
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === target);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** Long enough to mean "until lifted". GoTrue takes a Go duration string. */
const BAN_FOREVER = "876000h";

/**
 * Shut (`lock`) or reopen (`unlock`) the login behind a guest row. `scramble`
 * also swaps the password for random bytes nobody holds, so the old PIN is
 * dead even if the ban is lifted later.
 *
 * Only ever touches a login that is nothing more than this owner's guest
 * (the same proof a PIN needs, `refusePinTarget`); anything else is left
 * alone. Returns an error message, or null when done (or nothing to do).
 */
export async function setGuestLoginLock(
  row: { email: string; auth_user_id?: string | null },
  ownerId: string,
  mode: "lock" | "unlock",
  { scramble = false }: { scramble?: boolean } = {},
): Promise<string | null> {
  const service = createServiceClient();
  const authUserId = row.auth_user_id ?? (await findAuthUserIdByEmail(row.email));
  if (!authUserId) return null; // never signed in: no login to shut

  if (await refusePinTarget(service, authUserId, row.email, ownerId)) return null;

  const { error } = await service.auth.admin.updateUserById(
    authUserId,
    mode === "lock"
      ? { ban_duration: BAN_FOREVER, ...(scramble ? { password: randomBytes(32).toString("hex") } : {}) }
      : { ban_duration: "none" },
  );
  return error ? error.message : null;
}
