// Helpers for the user-defined up/down order of recurring-page section cards.
// Shared by the Personal (RecurringPageContent) and Business (BusinessAccountFilter)
// recurring pages. Order is stored as an ordered array of section keys per side;
// see supabase/recurring_section_order.sql.

// Sort section descriptors by a saved key order. Keys present in `saved` come
// first, in saved order; any key not yet saved keeps its original (code) position
// at the end — so newly-added sections always appear even before they're moved.
export function orderSections<T extends { key: string }>(descs: T[], saved: string[]): T[] {
  const pos = new Map(saved.map((k, i) => [k, i]));
  return [...descs].sort((a, b) => {
    const pa = pos.has(a.key) ? pos.get(a.key)! : Infinity;
    const pb = pos.has(b.key) ? pos.get(b.key)! : Infinity;
    return pa - pb; // Array.sort is stable, so equal (unsaved) keys keep order
  });
}

// Move `key` one visible slot in `dir` (-1 up, +1 down) by swapping its absolute
// position in the full ordered key list with that of its visible neighbour.
// Empty/hidden sections keep their slots, so moving skips over them cleanly.
export function moveSectionKey(
  orderedKeys: string[],
  visibleKeys: string[],
  key: string,
  dir: -1 | 1,
): string[] {
  const vi = visibleKeys.indexOf(key);
  if (vi < 0) return orderedKeys;
  const target = visibleKeys[vi + dir];
  if (target === undefined) return orderedKeys;
  const out = [...orderedKeys];
  const a = out.indexOf(key);
  const b = out.indexOf(target);
  if (a < 0 || b < 0) return orderedKeys;
  [out[a], out[b]] = [out[b], out[a]];
  return out;
}
