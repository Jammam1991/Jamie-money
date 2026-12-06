import type { SupabaseClient } from "@supabase/supabase-js";

// When a pending charge posts, Plaid re-sends it with a brand-new
// transaction_id: the sync inserts a fresh posted row and then hard-deletes the
// pending one when Plaid reports it removed. Anything the user did to the
// pending row died with it — a hand-picked category, notes, flags, tags, and
// worst of all a Send to Business: the business mirror (source_hash
// `personal-to-biz:<pendingId>`) was left pointing at a deleted row while the
// posted row came back with Plaid's personal category, so the charge counted
// in the business books AND the personal budget (Prestige Labs $356.50,
// 10/12/2026; Vercel $20, 07/30/2026).
//
// Runs after rules and auto-categorize so the user's own choices win.

export type PendingHandoff = { pendingId: string; postedHash: string };

// Fields carried only when the pending row actually has something in them —
// the posted row's own value stands otherwise.
const CARRY_FIELDS = [
  "notes",
  "usage",
  "tags_csv",
  "flag",
  "flagged",
  "tax_flagged",
  "distribution_override",
  "business_related",
  "excluded_business",
  "client_project",
  "invoice",
] as const;

const isSet = (v: unknown) => v !== null && v !== undefined && v !== false && v !== "";

type MirrorLine = { id: string; debit: number; credit: number };

/** A Send to Business copy is booked at the pending amount. When the charge
 *  posts for a different amount (a tip added after the hold), scale the copy
 *  by the same ratio: each line keeps its share, a copy booked at part of the
 *  charge stays that part, and debits still equal credits to the cent.
 *  Returns null when nothing should change (same amount, a sign flip, or an
 *  entry that didn't balance to begin with). */
export function rescaleMirror(
  headerAmount: number,
  lines: MirrorLine[],
  fromAmount: number,
  toAmount: number,
): { amount: number; lines: MirrorLine[] } | null {
  const cents = (n: number) => Math.round(Math.abs(n) * 100);
  const fromC = cents(fromAmount);
  const toC = cents(toAmount);
  if (!fromC || !toC || fromC === toC) return null;
  if (Math.sign(fromAmount) !== Math.sign(toAmount)) return null;
  if (!lines.length) return null;
  const ratio = toC / fromC;

  const debC = lines.map((l) => cents(l.debit));
  const creC = lines.map((l) => cents(l.credit));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const totalC = sum(debC);
  if (totalC !== sum(creC) || !totalC) return null;
  const targetC = Math.round(totalC * ratio);

  const scaleSide = (side: number[]) => {
    const out = side.map((c) => Math.round(c * ratio));
    // Rounding leftovers go on the biggest line of that side.
    let big = 0;
    for (let i = 1; i < side.length; i++) if (side[i] > side[big]) big = i;
    out[big] += targetC - sum(out);
    return out;
  };
  const newDeb = scaleSide(debC);
  const newCre = scaleSide(creC);
  const headerC = cents(headerAmount);
  const newHeaderC = headerC === totalC ? targetC : Math.round(headerC * ratio);

  return {
    amount: newHeaderC / 100,
    lines: lines.map((l, i) => ({ id: l.id, debit: newDeb[i] / 100, credit: newCre[i] / 100 })),
  };
}

export async function carryPendingEdits(
  supabase: SupabaseClient,
  userId: string,
  handoffs: PendingHandoff[],
): Promise<void> {
  if (!handoffs.length) return;

  const { data: pendingRows, error: pErr } = await supabase
    .from("transactions")
    .select(`id, amount, category, category_source, is_split_parent, reviewed, reviewed_at, ${CARRY_FIELDS.join(", ")}`)
    .eq("user_id", userId)
    .in("id", handoffs.map((h) => h.pendingId));
  if (pErr) throw new Error(`carryPendingEdits: pending read failed — ${pErr.message}`);

  const { data: postedRows, error: nErr } = await supabase
    .from("transactions")
    .select("id, source_hash, amount")
    .eq("user_id", userId)
    .in("source_hash", handoffs.map((h) => h.postedHash));
  if (nErr) throw new Error(`carryPendingEdits: posted read failed — ${nErr.message}`);

  const pendingById = new Map(((pendingRows ?? []) as unknown as Record<string, unknown>[]).map((r) => [r.id as string, r]));
  const postedIdByHash = new Map((postedRows ?? []).map((r) => [r.source_hash as string, r.id as string]));
  const postedAmountById = new Map((postedRows ?? []).map((r) => [r.id as string, Number(r.amount)]));

  for (const h of handoffs) {
    const pending = pendingById.get(h.pendingId);
    const postedId = postedIdByHash.get(h.postedHash);
    if (!pending || !postedId) continue;

    const patch: Record<string, unknown> = {};
    for (const f of CARRY_FIELDS) if (isSet(pending[f])) patch[f] = pending[f];
    // Only a category the user chose is carried — a Plaid/rule category on the
    // pending row is no better than the posted row's own. Split parents are
    // left alone: their category lives on the children.
    if (pending.category_source === "human" && pending.category && !pending.is_split_parent) {
      patch.category = pending.category;
      patch.category_source = "human";
    }
    if (pending.reviewed === true) {
      patch.reviewed = true;
      patch.reviewed_at = pending.reviewed_at ?? null;
    }
    if (Object.keys(patch).length) {
      await supabase.from("transactions").update(patch).eq("user_id", userId).eq("id", postedId);
    }

    // Re-point the Send to Business mirror at the posted row, unless the
    // posted row somehow already has one of its own.
    const oldHash = `personal-to-biz:${h.pendingId}`;
    const newHash = `personal-to-biz:${postedId}`;
    const { data: mirrors } = await supabase
      .from("business_transactions")
      .select("id, source_hash, memo, amount")
      .eq("user_id", userId)
      .in("source_hash", [oldHash, newHash]);
    const mirror = (mirrors ?? []).find((m) => m.source_hash === oldHash);
    const alreadyLinked = (mirrors ?? []).some((m) => m.source_hash === newHash);
    if (mirror && !alreadyLinked) {
      const swap = (s: string | null) => (s ?? "").split(h.pendingId).join(postedId);
      await supabase
        .from("business_transactions")
        .update({ source_hash: newHash, memo: swap(mirror.memo as string | null) || null })
        .eq("id", mirror.id);
      const { data: lines } = await supabase
        .from("business_transaction_lines")
        .select("id, memo, debit, credit, reconciliation_id")
        .eq("transaction_id", mirror.id);
      for (const ln of lines ?? []) {
        if (typeof ln.memo === "string" && ln.memo.includes(h.pendingId)) {
          await supabase.from("business_transaction_lines").update({ memo: swap(ln.memo) }).eq("id", ln.id);
        }
      }

      // The copy was booked at the pending amount. A tip added after the hold
      // left the business books at the pre-tip figure while the personal card
      // showed the real charge. Follow the posted amount, unless a line is
      // already reconciled: those amounts only change by hand.
      const scaled = lines?.length
        ? rescaleMirror(
            Number(mirror.amount),
            lines.map((l) => ({ id: l.id as string, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })),
            Number(pending.amount),
            postedAmountById.get(postedId) ?? Number(pending.amount),
          )
        : null;
      if (scaled && (lines ?? []).some((l) => l.reconciliation_id != null)) {
        console.warn(`[carryPendingEdits] business copy ${mirror.id} is reconciled; amount left at the pending figure`);
      } else if (scaled) {
        for (const ln of scaled.lines) {
          const { error: lnErr } = await supabase
            .from("business_transaction_lines")
            .update({ debit: ln.debit, credit: ln.credit })
            .eq("id", ln.id);
          if (lnErr) console.error("[carryPendingEdits] business copy line amount failed", lnErr.message);
        }
        // Back to Needs Review so the new figure gets a look.
        const { error: amtErr } = await supabase
          .from("business_transactions")
          .update({ amount: scaled.amount, reviewed: false })
          .eq("id", mirror.id);
        if (amtErr) console.error("[carryPendingEdits] business copy amount failed", amtErr.message);
      }
    }

    // Tags and refund trackers are keyed by the row id and cascade-delete with
    // the pending row — move them across first.
    const { data: tags } = await supabase
      .from("transaction_tags")
      .select("tag_id")
      .eq("transaction_id", h.pendingId);
    if (tags?.length) {
      await supabase
        .from("transaction_tags")
        .upsert(
          tags.map((t) => ({ transaction_id: postedId, tag_id: t.tag_id })),
          { onConflict: "transaction_id,tag_id", ignoreDuplicates: true },
        );
    }
    await supabase
      .from("refund_trackers")
      .update({ transaction_id: postedId })
      .eq("user_id", userId)
      .eq("transaction_id", h.pendingId);
  }
}
