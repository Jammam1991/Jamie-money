import type { SupabaseClient } from "@supabase/supabase-js";
import { todayLocalISO } from "./date-utils";

// A POSTED charge the bank re-sends under a new transaction_id. Plaid keeps a
// posted id for life almost always, but when a bank reprocesses a charge Plaid
// lists the old id under `removed` and the same charge under `added` with a new
// id, in the same sync. The old row used to be hard-deleted and the new one
// inserted fresh: Chris's category, notes and review were lost, and when the
// old row had been split or sent to Business the charge counted twice (its
// split pieces and business copy outlived it). A reconciled row was deleted
// too. Now the old row stays and takes the new id, so everything keyed to it
// (splits, the Business copy, tags, the reconcile mark) carries on untouched.

export type RemovedPostedRow = {
  id: string;
  source_hash: string;
  date: string;
  amount: number;
  payee: string | null;
  plaid_account_id: string | null;
  account: string | null;
};

type IncomingRow = {
  date: string;
  amount: number;
  payee: string | null;
  plaid_account_id: string | null;
  account: string | null;
};

const dayGap = (a: string, b: string) =>
  Math.abs(Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / 86400000;

/** The removed posted row this incoming posted row is a re-send of: same
 *  account, same signed amount to the cent, within two days, and a merchant
 *  `isSameCharge` accepts. Nearest date wins; each removed row pairs once. */
export function findResentPostedTwin<R extends RemovedPostedRow, I extends IncomingRow>(
  removed: readonly R[],
  row: I,
  claimed: ReadonlySet<string>,
  isSameCharge: (old: R, row: I) => boolean,
): R | null {
  const cents = Math.round(row.amount * 100);
  let best: R | null = null;
  let bestGap = Infinity;
  for (const r of removed) {
    if (claimed.has(r.id)) continue;
    if (Math.round(r.amount * 100) !== cents) continue;
    const gap = dayGap(r.date, row.date);
    if (!(gap <= 2)) continue;
    if (!isSameCharge(r, row)) continue;
    if (gap < bestGap) { best = r; bestGap = gap; }
  }
  return best;
}

type RemovedRowState = {
  status: string | null;
  reviewed: boolean | null;
  category_source: string | null;
  is_split_parent: boolean | null;
  reconciliation_id: string | null;
};

/** Has Chris worked on this row? Such a row is kept (not deleted) when the
 *  bank removes it with no re-send to hand it to. */
export function holdsUserWork(r: RemovedRowState, sentToBusiness: boolean): boolean {
  return r.reconciliation_id != null
    || r.is_split_parent === true
    || r.reviewed === true
    || r.category_source === "human"
    || sentToBusiness;
}

/**
 * Plaid's `removed` list, personal side. A pending row goes as before (when it
 * posted, carryPendingEdits already moved its edits across). A posted row
 * Chris has worked on is never deleted: it is kept, flagged, noted and left
 * out of totals (a reconciled row keeps counting, since its amount is in a
 * balanced statement), and so are its split pieces. A posted row nobody
 * touched goes as before.
 */
export async function removePersonalRows(
  supabase: SupabaseClient,
  userId: string,
  removedIds: string[],
): Promise<void> {
  if (!removedIds.length) return;
  const rows: (RemovedRowState & { id: string; notes: string | null })[] = [];
  for (let i = 0; i < removedIds.length; i += 200) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, status, reviewed, category_source, is_split_parent, reconciliation_id, notes")
      .eq("user_id", userId)
      .in("source_hash", removedIds.slice(i, i + 200));
    if (error) {
      // Can't tell which rows hold work: fall back to the old delete, so a
      // charge the bank withdrew doesn't linger in the totals.
      console.error("[plaid-sync] removed-row read failed; deleting as before", error.message);
      await supabase.from("transactions").delete().eq("user_id", userId).in("source_hash", removedIds);
      return;
    }
    rows.push(...((data ?? []) as typeof rows));
  }

  const posted = rows.filter((r) => String(r.status ?? "").toLowerCase() !== "pending");
  const sent = new Set<string>();
  for (let i = 0; i < posted.length; i += 200) {
    const hashes = posted.slice(i, i + 200).map((r) => `personal-to-biz:${r.id}`);
    const { data, error } = await supabase
      .from("business_transactions")
      .select("source_hash")
      .eq("user_id", userId)
      .in("source_hash", hashes);
    if (error) {
      // Unknown: treat every posted row as sent, which only keeps rows.
      console.error("[plaid-sync] removed-row mirror read failed", error.message);
      for (const r of posted) sent.add(r.id);
      break;
    }
    for (const m of data ?? []) sent.add(String(m.source_hash).slice("personal-to-biz:".length));
  }

  const keep = posted.filter((r) => holdsUserWork(r, sent.has(r.id)));
  const keepIds = new Set(keep.map((r) => r.id));
  const del = rows.filter((r) => !keepIds.has(r.id)).map((r) => r.id);

  const note = `The bank removed this charge on ${todayLocalISO()}. Kept because you had worked on it. Delete it if it's really gone.`;
  for (const r of keep) {
    const reconciled = r.reconciliation_id != null;
    const patch: Record<string, unknown> = {
      flagged: true,
      notes: r.notes ? `${r.notes}\n${note}` : note,
    };
    if (!reconciled) patch.exclusion = true;
    const { error } = await supabase.from("transactions").update(patch).eq("user_id", userId).eq("id", r.id);
    if (error) console.error("[plaid-sync] keeping removed row failed", r.id, error.message);
    if (r.is_split_parent && !reconciled) {
      const { error: kidErr } = await supabase
        .from("transactions")
        .update({ exclusion: true })
        .eq("user_id", userId)
        .like("source_hash", `split:${r.id}:%`)
        .is("reconciliation_id", null);
      if (kidErr) console.error("[plaid-sync] excluding split pieces failed", r.id, kidErr.message);
    }
  }

  for (let i = 0; i < del.length; i += 200) {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("user_id", userId)
      .in("id", del.slice(i, i + 200));
    if (error) console.error("[plaid-sync] removed-row delete failed", error.message);
  }
}
