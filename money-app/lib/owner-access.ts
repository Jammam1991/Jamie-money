/**
 * Who counts as the OWNER of this Money App, as opposed to a guest.
 *
 * Accountant and lawyer guests are real Supabase logins (a PIN or an emailed
 * link makes them), so "signed in" is true for a guest too. Row-level security
 * keeps a guest's session out of the owner's rows, but it does nothing for a
 * route that reads with a key from the environment (Stripe, the gym dashboard,
 * Anthropic, Plaid, QuickBooks), with the service-role key, or for a page built
 * from data files in the code. Every one of those must ask this, not just
 * "is someone signed in".
 *
 * The rule:
 *  - The owner signs in with GitHub (app/login offers nothing else). Guests
 *    never do: `refusePinTarget` in app/settings/cpa/actions.ts will not put a
 *    PIN on a GitHub login, and the emailed link only makes email logins.
 *  - A login an owner has issued a guest PIN to (its id is saved on that guest
 *    row as `auth_user_id`) is never the owner, even if it later picked up a
 *    GitHub identity with the same email. Only rows made by a GitHub owner
 *    count, so a guest can't brand the real owner a "guest" by writing the
 *    owner's id onto a guest row of their own.
 */

import { cache } from "react";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";

import { createClient, createServiceClient } from "@/lib/supabase/server";

/** True when this login has a GitHub identity — the owner's way in. */
export function signsInWithGitHub(user: User): boolean {
  const meta = user.app_metadata ?? {};
  const providers: unknown[] = Array.isArray(meta.providers)
    ? meta.providers
    : meta.provider
      ? [meta.provider]
      : [];
  return providers.includes("github");
}

function isMissingTable(err: { code?: string; message?: string }): boolean {
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /relation .* does not exist|could not find the table/i.test(err.message ?? "")
  );
}

/**
 * True when a GitHub owner has made this login one of their guests. Fails
 * closed: if the guest list can't be read, the answer is "guest", so an
 * owner-only door stays shut rather than opening on an error.
 */
const issuedAsGuest = cache(async (userId: string): Promise<boolean> => {
  const service = createServiceClient();
  const { data, error } = await service
    .from("cpa_access")
    .select("owner_id")
    .eq("auth_user_id", userId)
    .neq("owner_id", userId);
  if (error) return !isMissingTable(error);
  const ownerIds = [...new Set((data ?? []).map((r) => r.owner_id as string))];
  for (const ownerId of ownerIds) {
    const { data: owner, error: ownerErr } = await service.auth.admin.getUserById(ownerId);
    if (ownerErr) return true;
    if (owner.user && signsInWithGitHub(owner.user)) return true;
  }
  return false;
});

/** True only for the owner's own login. Null/undefined (signed out) is false. */
export async function isOwnerUser(user: User | null | undefined): Promise<boolean> {
  if (!user || !signsInWithGitHub(user)) return false;
  return !(await issuedAsGuest(user.id));
}

/**
 * Same question for a bare user id — for doors that know who is asking only by
 * a token (the widget, Siri), not by a session.
 */
export async function isOwnerUserId(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const { data, error } = await createServiceClient().auth.admin.getUserById(userId);
  if (error || !data.user) return false;
  return isOwnerUser(data.user);
}

/** The signed-in visitor and whether they are the owner, once per request. */
export const currentViewer = cache(async (): Promise<{ user: User | null; owner: boolean }> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { user, owner: await isOwnerUser(user) };
});

/** The answer a route gives a signed-in guest at an owner-only door. */
export function notOwnerResponse(): NextResponse {
  return NextResponse.json({ error: "Only the owner's login can use this." }, { status: 403 });
}

/**
 * For a route that has already checked someone is signed in: null when that
 * someone is the owner, otherwise a 403 to return.
 *
 *   if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
 *   const notOwner = await refuseNonOwner(user);
 *   if (notOwner) return notOwner;
 */
export async function refuseNonOwner(user: User | null | undefined): Promise<NextResponse | null> {
  return (await isOwnerUser(user)) ? null : notOwnerResponse();
}
