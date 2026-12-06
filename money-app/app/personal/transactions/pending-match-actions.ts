"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  PENDING_PERSONAL_SOURCE,
  bestMatch,
  type MatchQuality,
} from "@/lib/pending-manual";
import { todayLocalISO } from "@/lib/date-utils";

// A hand-entered "pending" row alongside the real bank row that probably
// replaced it. Dead-on matches are absorbed by the Plaid sync itself
// (lib/plaid-sync.ts) — what reaches this screen is the "close, but not the
// same" case the user has to rule on.
export type PendingMatchPair = {
  quality: MatchQuality;
  manual: { id: string; date: string; payee: string | null; amount: number; account: string | null };
  posted: { id: string; date: string; payee: string | null; amount: number; account: string | null };
};

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/**
 * Placeholders that look like they've now posted for real.
 *
 * Only placeholders from the last 60 days are considered — an older one that
 * never matched is just a transaction the user logged by hand, not a pending
 * charge still in flight.
 */
export async function findPendingMatches(): Promise<PendingMatchPair[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const today = todayLocalISO();
  const floor = addDays(today, -60);

  const { data: placeholders } = await supabase
    .from("transactions")
    .select("id, date, payee, amount, account, plaid_account_id, created_via, source_hash")
    .eq("user_id", user.id)
    .eq("exclusion", false)
    .eq("created_via", PENDING_PERSONAL_SOURCE)
    .gte("date", floor)
    .order("date", { ascending: false })
    .limit(100);

  if (!placeholders?.length) return [];

  // Pull every real row on the affected accounts inside the widest window a
  // match could span (±12 days around any placeholder), in one query.
  const acctIds = [...new Set(placeholders.map((p) => p.plaid_account_id).filter((v): v is string => !!v))];
  if (acctIds.length === 0) return [];

  const dates = placeholders.map((p) => p.date as string).sort();
  const from = addDays(dates[0], -12);
  const to = addDays(dates[dates.length - 1], 12);

  const { data: postedRows } = await fetchAllRows((pageFrom, pageTo) =>
    supabase
      .from("transactions")
      .select("id, date, payee, amount, account, plaid_account_id, created_via")
      .eq("user_id", user.id)
      .eq("exclusion", false)
      .eq("is_split_parent", false)
      .in("plaid_account_id", acctIds)
      .gte("date", from)
      .lte("date", to)
      .order("id", { ascending: true })
      .range(pageFrom, pageTo),
  );

  // Real = came from the bank (or an import), not another hand-entered row.
  const realByAcct = new Map<string, typeof postedRows>();
  for (const r of postedRows ?? []) {
    if (r.created_via === PENDING_PERSONAL_SOURCE) continue;
    const key = r.plaid_account_id as string;
    if (!realByAcct.has(key)) realByAcct.set(key, []);
    realByAcct.get(key)!.push(r);
  }

  // One real row can only settle one placeholder.
  const claimed = new Set<string>();
  const pairs: PendingMatchPair[] = [];

  for (const p of placeholders) {
    const pool = (realByAcct.get(p.plaid_account_id as string) ?? []).filter((r) => !claimed.has(r.id as string));
    const hit = bestMatch(
      { date: p.date as string, amount: Number(p.amount), label: (p.payee as string | null) },
      pool.map((r) => ({
        id: r.id as string,
        date: r.date as string,
        amount: Number(r.amount),
        label: (r.payee as string | null),
        payee: r.payee as string | null,
        account: r.account as string | null,
      })),
    );
    if (!hit) continue;
    claimed.add(hit.row.id);
    pairs.push({
      quality: hit.quality,
      manual: {
        id: p.id as string,
        date: p.date as string,
        payee: p.payee as string | null,
        amount: Number(p.amount),
        account: p.account as string | null,
      },
      posted: {
        id: hit.row.id,
        date: hit.row.date,
        payee: hit.row.payee,
        amount: hit.row.amount,
        account: hit.row.account,
      },
    });
  }

  // Exact matches first — those are the safe "yes, replace it" ones.
  return pairs.sort((a, b) => (a.quality === b.quality ? 0 : a.quality === "exact" ? -1 : 1));
}

/**
 * The bank row IS the placeholder. Carry the user's own work (category, payee,
 * notes, usage) onto the real row, then retire the placeholder.
 *
 * The placeholder is excluded rather than deleted so the history stays
 * auditable — same treatment lib/plaid-sync.ts gives a superseded pending row.
 */
export async function replacePendingWithPosted(
  manualId: string,
  postedId: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: rows, error: readErr } = await supabase
    .from("transactions")
    .select("id, payee, category, category_source, notes, usage, reviewed, reviewed_at, date, amount")
    .eq("user_id", user.id)
    .in("id", [manualId, postedId]);
  if (readErr) return { ok: false, message: readErr.message };

  const manual = rows?.find((r) => r.id === manualId);
  const posted = rows?.find((r) => r.id === postedId);
  if (!manual || !posted) return { ok: false, message: "Transaction not found." };

  // Only fill gaps — never overwrite something the bank or the user already set
  // on the real row.
  const patch: Record<string, unknown> = {};
  if (!posted.category && manual.category) {
    patch.category = manual.category;
    patch.category_source = manual.category_source ?? "human";
  }
  if (!posted.notes && manual.notes) patch.notes = manual.notes;
  if (!posted.usage && manual.usage) patch.usage = manual.usage;

  if (Object.keys(patch).length > 0) {
    const { error } = await supabase
      .from("transactions")
      .update(patch)
      .eq("id", postedId)
      .eq("user_id", user.id);
    if (error) return { ok: false, message: error.message };
  }

  const note = `Replaced by the bank's posted transaction on ${posted.date}.`;
  const { error: exclErr } = await supabase
    .from("transactions")
    .update({
      exclusion: true,
      notes: manual.notes ? `${manual.notes} ${note}` : note,
    })
    .eq("id", manualId)
    .eq("user_id", user.id);
  if (exclErr) return { ok: false, message: exclErr.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/cashflow");
  return { ok: true };
}

/**
 * "No — these are two different charges." Promotes the placeholder to an
 * ordinary manual transaction so it stops being offered for matching, and
 * stops being hidden by the "show pending" preference.
 */
export async function keepPendingSeparate(manualId: string): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { error } = await supabase
    .from("transactions")
    .update({ created_via: "manual", status: "Cleared" })
    .eq("id", manualId)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  revalidatePath("/personal/transactions");
  revalidatePath("/personal");
  revalidatePath("/personal/cashflow");
  return { ok: true };
}
