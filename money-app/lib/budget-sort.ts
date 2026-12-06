// View-only sort for the budget category lists (Personal, Jamie, Joint,
// Global and Business). "custom" leaves rows in whatever order the page
// already built (the drag order, or the page's default). The other keys only
// change what's on screen — nothing is saved to the database, so switching
// back to "custom" restores the dragged order untouched.

export type BudgetSortKey = "custom" | "name" | "amount" | "over" | "under";

export type BudgetSortVals = { name: string; budgeted: number; actual: number };

export const BUDGET_SORT_KEYS: BudgetSortKey[] = ["custom", "name", "amount", "over", "under"];

export function isBudgetSortKey(v: unknown): v is BudgetSortKey {
  return typeof v === "string" && (BUDGET_SORT_KEYS as string[]).includes(v);
}

// Over/Under only make sense against a budget, so rows with no budget always
// sink below the ones that have one (then biggest spending first).
export function sortBudgetRows<T>(rows: T[], key: BudgetSortKey, vals: (r: T) => BudgetSortVals): T[] {
  if (key === "custom") return rows;
  const byName = (a: T, b: T) =>
    vals(a).name.localeCompare(vals(b).name, undefined, { sensitivity: "base", numeric: true });
  return [...rows].sort((a, b) => {
    const va = vals(a);
    const vb = vals(b);
    if (key === "name") return byName(a, b);
    if (key === "amount") return vb.actual - va.actual || byName(a, b);
    const aHas = va.budgeted > 0;
    const bHas = vb.budgeted > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (!aHas) return vb.actual - va.actual || byName(a, b);
    const aOver = va.actual - va.budgeted;
    const bOver = vb.actual - vb.budgeted;
    return (key === "over" ? bOver - aOver : aOver - bOver) || byName(a, b);
  });
}
