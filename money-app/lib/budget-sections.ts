// Shared types + grouping helper for user-created budget sections (folders).
// See supabase/budget_sections.sql. Sections are a purely visual/organization
// layer: on the Business budget page a category's income/fixed/variable/jamie
// P&L classification is untouched by section assignment (see
// components/BusinessBudgetGrouped.tsx groupOverrides) — a section can
// legitimately have members split across more than one P&L bucket.

export type BudgetSectionRow = { id: string; name: string; sortOrder: number };

export type SectionCluster<T> = { section: BudgetSectionRow | null; rows: T[] };

// Buckets rows by sectionId into ordered clusters. Unassigned rows (no
// sectionId, or pointing at a section not present in `sections`) come first
// as a single `section: null` cluster; empty sections are dropped.
export function groupRowsBySection<T extends { sectionId?: string | null }>(
  rows: T[],
  sections: BudgetSectionRow[],
): SectionCluster<T>[] {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const ordered = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);

  const ungrouped: T[] = [];
  const bySectionId = new Map<string, T[]>();
  for (const row of rows) {
    const sid = row.sectionId && byId.has(row.sectionId) ? row.sectionId : null;
    if (!sid) { ungrouped.push(row); continue; }
    const arr = bySectionId.get(sid) ?? [];
    arr.push(row);
    bySectionId.set(sid, arr);
  }

  const clusters: SectionCluster<T>[] = [];
  if (ungrouped.length > 0) clusters.push({ section: null, rows: ungrouped });
  for (const section of ordered) {
    const rowsForSection = bySectionId.get(section.id);
    if (rowsForSection && rowsForSection.length > 0) {
      clusters.push({ section, rows: rowsForSection });
    }
  }
  return clusters;
}

// Swap sort_order between a section and its immediate neighbor in `dir`
// (-1 up, +1 down). Returns the pair of {id, sort_order} updates to persist,
// or null if there's no neighbor to swap with.
export function swapSectionOrder(
  sections: BudgetSectionRow[],
  id: string,
  dir: -1 | 1,
): Array<{ id: string; sort_order: number }> | null {
  const ordered = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);
  const idx = ordered.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const targetIdx = idx + dir;
  if (targetIdx < 0 || targetIdx >= ordered.length) return null;
  const a = ordered[idx];
  const b = ordered[targetIdx];
  return [
    { id: a.id, sort_order: b.sortOrder },
    { id: b.id, sort_order: a.sortOrder },
  ];
}
