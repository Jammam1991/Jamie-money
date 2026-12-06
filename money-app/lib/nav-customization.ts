// Per-user, per-side sidebar customization: rename, reorder, and hide pages.
// Mirrors lib/recurring-section-order.ts's shape — an ordered array of keys
// (here, each page's href) plus a hidden-set and a label-override map. See
// supabase/nav_page_settings.sql.
import { orderSections, moveSectionKey } from "./recurring-section-order";

export type NavScope = "personal" | "business";

export type NavCustomization = {
  order: string[];
  hidden: string[];
  labels: Record<string, string>;
};

export const EMPTY_NAV_CUSTOMIZATION: NavCustomization = { order: [], hidden: [], labels: {} };

// Reorder `items` by the saved href order, then drop hidden ones. Original
// `label` is left untouched (used for identity/special-case matching in
// Sidebar.tsx); `displayLabel` carries the rename override, if any.
export function applyNavCustomization<T extends { href: string; label: string }>(
  items: T[],
  custom: NavCustomization,
): (T & { displayLabel: string })[] {
  const ordered = orderSections(items.map((i) => ({ ...i, key: i.href })), custom.order);
  return ordered
    .filter((i) => !custom.hidden.includes(i.href))
    .map((i) => ({ ...i, displayLabel: custom.labels[i.href] || i.label }));
}

export function moveNavKey(orderedKeys: string[], visibleKeys: string[], key: string, dir: -1 | 1): string[] {
  return moveSectionKey(orderedKeys, visibleKeys, key, dir);
}
