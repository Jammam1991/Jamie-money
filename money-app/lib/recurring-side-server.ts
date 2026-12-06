// Writes for the per-side Recurring keys (see lib/recurring-side.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPerSideKey, OTHER_SIDE, sideKey, type RecurringSide } from "@/lib/recurring-side";

export type PerSideTable = "recurring_exclusions" | "recurring_labels" | "recurring_next_dates";

// The columns worth carrying into the other side's copy. id / created_at are
// left to their defaults.
const VALUE_COLUMNS: Record<PerSideTable, string[]> = {
  recurring_exclusions: [],
  recurring_labels: ["label", "updated_at"],
  recurring_next_dates: ["next_date", "updated_at"],
};

/**
 * Get one key ready for a change made on `side`, and return the key to write.
 *
 * A row saved before the split (no side prefix) counts on BOTH sides. Changing
 * or clearing it in place would change the other side too, which is the bug
 * this fixes. So the other side first gets its own copy of the old row (unless
 * it already has one), then the shared row is removed. Only then does the
 * caller write or delete this side's own key.
 */
export async function prepareSideWrite(
  supabase: SupabaseClient,
  table: PerSideTable,
  userId: string,
  key: string,
  side: RecurringSide,
): Promise<{ key: string; error: string | null }> {
  const own = sideKey(side, key);
  if (!isPerSideKey(key)) return { key: own, error: null };

  const cols = ["recurring_key", ...VALUE_COLUMNS[table]].join(",");
  const { data: shared, error: readErr } = await supabase
    .from(table)
    .select(cols)
    .eq("user_id", userId)
    .eq("recurring_key", key)
    .maybeSingle();
  if (readErr) return { key: own, error: readErr.message };
  if (!shared) return { key: own, error: null };

  const copy: Record<string, unknown> = { ...(shared as unknown as Record<string, unknown>) };
  copy.user_id = userId;
  copy.recurring_key = sideKey(OTHER_SIDE[side], key);
  const { error: copyErr } = await supabase
    .from(table)
    .upsert(copy, { onConflict: "user_id,recurring_key", ignoreDuplicates: true });
  if (copyErr) return { key: own, error: copyErr.message };

  const { error: delErr } = await supabase
    .from(table)
    .delete()
    .eq("user_id", userId)
    .eq("recurring_key", key);
  if (delErr) return { key: own, error: delErr.message };

  return { key: own, error: null };
}

/**
 * Remove keys on one side only, for "delete this entry" and "show it again".
 * Cash-flow keys (already tied to one account) are removed as they are; a
 * per-side key loses this side's own row, and a shared old row is split first
 * so the other side keeps what it had.
 */
export async function deleteForSide(
  supabase: SupabaseClient,
  table: PerSideTable,
  userId: string,
  keys: string[],
  side: RecurringSide,
): Promise<string | null> {
  const toDelete: string[] = [];
  for (const k of keys) {
    if (!k) continue;
    const { key, error } = await prepareSideWrite(supabase, table, userId, k, side);
    if (error) return error;
    toDelete.push(key);
  }
  if (toDelete.length === 0) return null;
  const { error } = await supabase
    .from(table)
    .delete()
    .eq("user_id", userId)
    .in("recurring_key", toDelete);
  return error?.message ?? null;
}
