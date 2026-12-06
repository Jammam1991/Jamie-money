import type { SupabaseClient } from "@supabase/supabase-js";
import { todayLocalISO } from "./date-utils";

// Business twin of carry-pending-edits.ts. When a pending card charge posts,
// Plaid re-sends it with a brand-new transaction_id: the sync inserts a fresh
// feed row and hard-deletes the pending one. Only the green "reviewed" check
// used to make it across — the books entry made from the pending row was
// deleted with it, so the posted row came back to Needs Review checked but
// uncategorized, with nothing in the books (Apple $6.99, UPS $7.99, Justanswer
// $38.00, Amazon $30.81, George's $41.63 — Oct 2026).
//
// Now the posted row takes over the pending row's books entry, status and
// check. A pending row with no posted twin (a declined hold, or a twin the
// cross-item dedup dropped) still has its books entry and personal mirror
// deleted, as before, so nothing is left pointing at a row that's gone.
//
// Must run BEFORE applyBusinessRules: a posted row that inherits a books entry
// leaves Needs Review here, so the rule engine never books it a second time.

export type RemovedFeedRow = {
  id: string;
  plaid_transaction_id: string;
  status: string;
  reviewed: boolean | null;
  business_transaction_id: string | null;
  amount: number;
  date: string;
  merchant_name: string | null;
  name: string | null;
  // Plaid's own pending flag on the removed row. False = an already-posted
  // charge the bank withdrew or re-sent under a new id. Null on old rows.
  pending: boolean | null;
};

export type FeedHandoff = { pending: RemovedFeedRow; postedPlaidId: string | null };

export async function carryPendingFeedRows(
  supabase: SupabaseClient,
  userId: string,
  handoffs: FeedHandoff[],
): Promise<void> {
  if (!handoffs.length) return;

  const postedPlaidIds = handoffs.map((h) => h.postedPlaidId).filter((id): id is string => !!id);
  const postedByPlaidId = new Map<string, { id: string; amount: number; status: string }>();
  if (postedPlaidIds.length) {
    const { data: postedRows, error } = await supabase
      .from("business_bank_feed")
      .select("id, plaid_transaction_id, amount, status")
      .eq("user_id", userId)
      .in("plaid_transaction_id", postedPlaidIds);
    if (error) console.error("[carry-pending-feed] posted read failed", error.message);
    for (const r of postedRows ?? []) {
      postedByPlaidId.set(r.plaid_transaction_id as string, {
        id: r.id as string,
        amount: Number(r.amount),
        status: r.status as string,
      });
    }
  }

  const orphanFeedIds: string[] = [];
  const now = new Date().toISOString();

  for (const { pending, postedPlaidId } of handoffs) {
    const posted = postedPlaidId ? postedByPlaidId.get(postedPlaidId) : undefined;
    // Only a posted row still waiting in Needs Review takes over. A changed
    // amount (a tip added after the hold) means the old books entry is wrong,
    // so it's dropped and the posted row is reviewed fresh.
    if (!posted || posted.status !== "pending" || posted.amount !== pending.amount) {
      orphanFeedIds.push(pending.id);
      continue;
    }

    const patch: Record<string, unknown> = { updated_at: now };
    if (pending.reviewed) patch.reviewed = true;

    if (pending.status !== "pending") {
      if (pending.business_transaction_id) {
        // An entry booked from the feed row is keyed to it — re-key it. One the
        // row was linked to (a transfer's other side, a manual entry) belongs
        // to something else and only needs the link.
        const { error: bizErr } = await supabase
          .from("business_transactions")
          .update({ source_hash: `bankfeed:${posted.id}` })
          .eq("user_id", userId)
          .eq("id", pending.business_transaction_id)
          .eq("source_hash", `bankfeed:${pending.id}`);
        if (bizErr) {
          console.error("[carry-pending-feed] books re-key failed", bizErr.message);
          orphanFeedIds.push(pending.id);
          continue;
        }
      }

      // The personal side of a Move to Personal / split is keyed to the feed
      // row too.
      const { data: mirrors } = await supabase
        .from("transactions")
        .select("id, source_hash")
        .eq("user_id", userId)
        .or(`source_hash.eq.bizfeedmirror:${pending.id},source_hash.like.bizfeedmirror-split:${pending.id}:*`);
      for (const m of mirrors ?? []) {
        await supabase
          .from("transactions")
          .update({ source_hash: (m.source_hash as string).split(pending.id).join(posted.id) })
          .eq("id", m.id);
      }

      patch.status = pending.status;
      patch.business_transaction_id = pending.business_transaction_id;
    }

    const { error: feedErr } = await supabase
      .from("business_bank_feed")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", posted.id);
    if (feedErr) console.error("[carry-pending-feed] posted update failed", feedErr.message);
  }

  if (orphanFeedIds.length) {
    // A books entry for an already-POSTED charge the bank removed with no
    // re-send to hand it to, or any entry with a reconciled line, is kept:
    // deleting it threw away Chris's books work (and broke a balanced
    // reconcile). It goes back to Needs Review with a note instead. If the
    // charge does come back under a new id later, the rule engine finds this
    // entry as the existing booking rather than booking it twice.
    const postedOrphans = new Set(
      handoffs.filter((h) => h.pending.pending === false).map((h) => h.pending.id),
    );
    const { data: orphanBizTxs, error: orphanErr } = await supabase
      .from("business_transactions")
      .select("id, source_hash, memo")
      .eq("user_id", userId)
      .in("source_hash", orphanFeedIds.map((id) => `bankfeed:${id}`));
    if (orphanErr) console.error("[carry-pending-feed] orphan entry read failed", orphanErr.message);
    const keptFeedIds = new Set<string>(postedOrphans);
    if (orphanBizTxs?.length) {
      const ids = orphanBizTxs.map((t) => t.id as string);
      const reconciled = new Set<string>();
      const { data: recLines, error: recErr } = await supabase
        .from("business_transaction_lines")
        .select("transaction_id")
        .eq("user_id", userId)
        .in("transaction_id", ids)
        .not("reconciliation_id", "is", null);
      if (recErr) {
        // Can't tell which are reconciled: keep them all this time.
        console.error("[carry-pending-feed] reconciled-line read failed", recErr.message);
        for (const id of ids) reconciled.add(id);
      }
      for (const l of recLines ?? []) reconciled.add(l.transaction_id as string);

      const note = `The bank removed this charge on ${todayLocalISO()}. Kept because it was already in the books. Delete it if it's really gone.`;
      const toDelete: string[] = [];
      for (const t of orphanBizTxs) {
        const feedId = String(t.source_hash).slice("bankfeed:".length);
        if (reconciled.has(t.id as string) || postedOrphans.has(feedId)) {
          keptFeedIds.add(feedId);
          const memo = t.memo as string | null;
          const { error: keepErr } = await supabase
            .from("business_transactions")
            .update({ reviewed: false, memo: memo ? `${memo}\n${note}` : note })
            .eq("user_id", userId)
            .eq("id", t.id);
          if (keepErr) console.error("[carry-pending-feed] keeping entry failed", t.id, keepErr.message);
        } else {
          toDelete.push(t.id as string);
        }
      }
      if (toDelete.length) {
        await supabase.from("business_transaction_lines").delete().eq("user_id", userId).in("transaction_id", toDelete);
        await supabase.from("business_transactions").delete().eq("user_id", userId).in("id", toDelete);
      }
    }
    // A kept entry keeps its personal copies too.
    const dropFeedIds = orphanFeedIds.filter((id) => !keptFeedIds.has(id));
    // The personal side of a split Move to Personal is keyed
    // `bizfeedmirror-split:<feedId>:<n>`. Only the plain copy used to go, so a
    // split charge that posted with a tip kept its old personal copies, and
    // splitting the posted row again showed it twice on the personal side.
    for (let i = 0; i < dropFeedIds.length; i += 50) {
      const chunk = dropFeedIds.slice(i, i + 50);
      const ors = chunk.flatMap((id) => [`source_hash.eq.bizfeedmirror:${id}`, `source_hash.like.bizfeedmirror-split:${id}:*`]);
      const { error: mirErr } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", userId)
        .is("reconciliation_id", null) // a reconciled row is never deleted
        .or(ors.join(","));
      if (mirErr) console.error("[carry-pending-feed] personal copy cleanup failed", mirErr.message);
    }
  }
}
