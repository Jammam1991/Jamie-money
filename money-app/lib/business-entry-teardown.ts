// What deleting a business entry must also take care of on the Personal side.
//
// A business entry can have Personal-side rows tied to it:
//  - `bizmirror:<entryId>`              an entry marked "Move to Personal"
//  - `bizfeedmirror:<feedId>`           a bank-feed row "Moved to Personal"
//  - `bizfeedmirror-split:<feedId>:<n>` the Personal half of a feed split
//
// (An entry sent FROM Personal is different: the Personal row is the
// original, not a copy, and keeps its "Boxing RX:" label. It is often deleted
// from the Duplicates page because the business books hold the charge another
// way, and un-labelling it then would count it as personal spending.)
//
// The two delete buttons on Business only reset the bank-feed row and dropped
// the entry, so those Personal copies stayed live: a charge on Personal with
// no business side, or a second copy once the row was filed again. The bank
// feed's own Undo already cleans these up (bank-feed/actions.ts); this is the
// same clean-up for the delete buttons.
//
// Call `personalCopiesBlocker` BEFORE deleting (a copy inside a finished
// Personal reconciliation can't be removed, so the delete is refused), then
// `removePersonalCopies` once the entry is gone.

import type { SupabaseClient } from "@supabase/supabase-js";

type Copies = { feedIds: string[] };

async function findCopies(
  supabase: SupabaseClient,
  userId: string,
  entryId: string,
): Promise<{ copies: Copies; error: string | null }> {
  const { data: feed, error } = await supabase
    .from("business_bank_feed")
    .select("id")
    .eq("user_id", userId)
    .eq("business_transaction_id", entryId);
  return { copies: { feedIds: (feed ?? []).map((f) => String(f.id)) }, error: error?.message ?? null };
}

function copyFilter(entryId: string, feedIds: string[]): string {
  const parts = [`source_hash.eq.bizmirror:${entryId}`];
  for (const f of feedIds) {
    parts.push(`source_hash.eq.bizfeedmirror:${f}`, `source_hash.like.bizfeedmirror-split:${f}:*`);
  }
  return parts.join(",");
}

/** A message when a Personal copy is locked in a finished reconciliation. */
export async function personalCopiesBlocker(
  supabase: SupabaseClient,
  userId: string,
  entryId: string,
): Promise<string | null> {
  const { copies, error } = await findCopies(supabase, userId, entryId);
  if (error) return error;
  const { data, error: lockErr } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .or(copyFilter(entryId, copies.feedIds))
    .not("reconciliation_id", "is", null)
    .limit(1);
  if (lockErr) return lockErr.message;
  if (data?.length) {
    return "This entry has a copy on the Personal side that is part of a finished Personal reconciliation, so it can't be deleted. Delete that Personal reconciliation first, or change this entry instead.";
  }
  return null;
}

/**
 * Read which bank-feed rows point at the entry. Call BEFORE the delete resets
 * those rows, and pass the result to `removePersonalCopies` afterwards.
 */
export async function prepareTeardown(
  supabase: SupabaseClient,
  userId: string,
  entryId: string,
): Promise<{ copies: Copies; error: string | null }> {
  return findCopies(supabase, userId, entryId);
}

export async function removePersonalCopies(
  supabase: SupabaseClient,
  userId: string,
  entryId: string,
  copies: Copies,
): Promise<void> {
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .is("reconciliation_id", null)
    .or(copyFilter(entryId, copies.feedIds));
  if (error) console.error("[business delete] Personal copy clean-up failed", error.message);
}
