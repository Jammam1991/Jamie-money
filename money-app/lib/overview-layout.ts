// One shared vocabulary for the three overview pages (/personal, /business,
// /global) so switching the top-mode switcher swaps the numbers, not the
// layout. Every page renders the same "core" sections, in the same
// order, under the same ids and labels — anything a page has beyond those is
// an extra and sorts below the core block.
//
// The ids are also the drag keys, and all three pages persist their layout to
// the SAME cookie (see `OVERVIEW_LAYOUT_KEY`), so reordering the core sections
// on one page reorders them on the other two. Each page's extras survive in
// the cookie's tail and reconcile back onto their own page — see
// `DraggableDashboard`, which preserves ids it doesn't render.

/** Core sections, top to bottom. Every overview page renders all of these. */
export const OVERVIEW_SECTION_ORDER = [
  "alerts",
  "debt-added",
  "month-kpis",
  "available-credit",
  "net-worth",
  "pl-summary",
  "projected-stats",
  "recent-txns",
] as const;

export type OverviewSectionId = (typeof OVERVIEW_SECTION_ORDER)[number];

/** The label shown on each core section's header row. Kept here rather than at
 *  each call site so a rename lands on all three pages at once. */
export const OVERVIEW_SECTION_LABEL: Record<OverviewSectionId, string> = {
  alerts: "Alerts",
  "debt-added": "Debt Added",
  "month-kpis": "Cash Flow",
  "available-credit": "Available Credit",
  "net-worth": "Net Worth",
  "pl-summary": "Cash Flow Trend",
  "projected-stats": "Projected Month-End",
  "recent-txns": "Recent Transactions",
};

/**
 * The single cookie all three overviews read and write. It keeps the old
 * personal-page name so an existing saved layout isn't orphaned — but note the
 * page-specific keys (`business-layout-v1-*`, `global-dash-v1-*`) are no longer
 * read, by design: they held three divergent orders and the whole point is one.
 */
export function overviewLayoutKey(userId: string): string {
  return `overview-layout-v1-${userId}`;
}

const CORE_RANK = new Map<string, number>(
  OVERVIEW_SECTION_ORDER.map((id, i) => [id, i]),
);

/**
 * Core sections first in `OVERVIEW_SECTION_ORDER`, then the page's extras in
 * the order they were declared. This is only the *default* — once the user
 * drags anything, the saved cookie order wins (DraggableDashboard reconciles).
 */
export function sortOverviewSections<T extends { id: string }>(sections: T[]): T[] {
  const rank = (id: string) => CORE_RANK.get(id) ?? CORE_RANK.size;
  return [...sections]
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s.id) - rank(b.s.id) || a.i - b.i)
    .map(({ s }) => s);
}
