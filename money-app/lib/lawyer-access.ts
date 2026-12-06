/**
 * Read-only access for a lawyer: the debt and divorce pages, with the owner's
 * figures, and nothing else.
 *
 * The lawyer signs in as THEMSELVES (link + PIN, the accountant's door — see
 * lib/cpa-access.ts). Their own session owns no data, so every page they're
 * allowed to open reads through `readerFor()` instead of the session: a service
 * client pinned to the owner id on their guest row. That id never comes from
 * the request, and every query on those pages already filters on `user_id`, so
 * the service key reads exactly the owner's rows the owner would see.
 *
 * Writes stay on the lawyer's own session. A button that slipped through would
 * act on the lawyer's own (empty) rows, never the owner's — and the pages hide
 * their buttons for a lawyer anyway (`reader.lawyer` is set).
 */

import { cache } from "react";
import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { findGuestByEmail, guestHome, type CpaGuest } from "@/lib/cpa-access";
import { lawyerMayOpen } from "@/lib/lawyer-pages";
import { currentViewer, isOwnerUser, signsInWithGitHub } from "@/lib/owner-access";
import { createClient, createServiceClient } from "@/lib/supabase/server";

// Lives with the owner check now; re-exported for the pages that import it here.
export { signsInWithGitHub };

type ServerClient = Awaited<ReturnType<typeof createClient>>;

export type PageReader = {
  /** Reads the rows `userId` owns: the session's own client for the owner, the
   *  service client for a lawyer. */
  supabase: ServerClient;
  userId: string;
  /** Set when the visitor is a lawyer — the page should show no edit controls. */
  lawyer: CpaGuest | null;
};

/**
 * The lawyer behind this request, or null — for the owner, an accountant,
 * anyone signed out, or a lawyer whose access is off or past its end date.
 *
 * Cached per request: the layout, the page and its tabs all ask.
 */
export const resolveLawyerGuest = cache(async (): Promise<CpaGuest | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email || signsInWithGitHub(user)) return null;

  const guest = await findGuestByEmail(user.email);
  if (guest?.role !== "lawyer") return null;

  // So the owner can see on the settings screen whether it was ever opened.
  try {
    await createServiceClient()
      .from("cpa_access")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", guest.id);
  } catch {
    /* stamping is a nicety, not a gate */
  }
  return guest;
});

/**
 * Who a page should read for, given its address.
 *
 * Owner: their own session, exactly as the page did before. Lawyer with this
 * page ticked: the owner's rows, read-only. Lawyer without it: sent to their
 * home page. Any other login (an accountant, or someone on nobody's list): sent
 * to their own home, because several of these pages are built from data files
 * in the code, which row-level security can't hide. Signed out: /login.
 */
export async function readerFor(path: string): Promise<PageReader> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const lawyer = await resolveLawyerGuest();
  if (lawyer) {
    if (!lawyerMayOpen(lawyer.lawyerPages, path)) redirect("/lawyer");
    return { supabase: createServiceClient(), userId: lawyer.ownerId, lawyer };
  }
  if (!(await isOwnerUser(user))) redirect(await homeForNonOwner(user));
  return { supabase, userId: user.id, lawyer: null };
}

/** Where a signed-in login that isn't the owner (or a lawyer) belongs. */
async function homeForNonOwner(user: User): Promise<string> {
  const guest = user.email ? await findGuestByEmail(user.email) : null;
  // /lawyer tells a login with nothing shared that there's nothing shared.
  return guest ? guestHome(guest.role) : "/lawyer";
}

/**
 * Which links to draw. The owner sees every one; a lawyer sees only the pages
 * they were given, so tabs and doors never lead them to a refusal; any other
 * login sees none (the story pages treat "no link" as "not for you").
 */
export async function linkFilter(): Promise<(path: string) => boolean> {
  const lawyer = await resolveLawyerGuest();
  if (lawyer) return (path) => lawyerMayOpen(lawyer.lawyerPages, path);
  return (await currentViewer()).owner ? () => true : () => false;
}

/** True when the visitor is a lawyer guest — for actions that must refuse them. */
export async function isLawyerGuest(): Promise<boolean> {
  return (await resolveLawyerGuest()) !== null;
}
