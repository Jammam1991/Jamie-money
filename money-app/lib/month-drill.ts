// Month drill-down for the Cash Flow trend chart: tap a month, then tap
// Income or Spending to see what made it up, by category, down to each
// transaction. Each page builds one MonthDrill per chart month from the same
// rows behind that month's bar, so the groups add up to the bar.

export interface MonthDrillItem {
  id: string;
  date: string; // YYYY-MM-DD
  label: string;
  sub?: string | null;
  amount: number; // positive = adds to the side it's listed under
  href?: string;
}

export interface MonthDrillGroup {
  label: string;
  amount: number;
  items: MonthDrillItem[];
  /** Shown instead of a transaction list (e.g. computed amounts like accrued interest). */
  note?: string;
}

export interface MonthDrill {
  income: MonthDrillGroup[];
  spending: MonthDrillGroup[];
  /** "See all transactions" for the month. */
  href?: string;
}

export type MonthDrillMap = Record<string, MonthDrill>;

const WRAPPERS = new Set(["income", "expense", "expenses", "other income", "other expense", "other expenses"]);

/** Top-level category for grouping: "Food & Dining:Restaurants" → "Food & Dining".
 *  A generic wrapper ("Income:Paycheck") groups by its next level instead. */
export function drillGroupName(category: string | null | undefined): string {
  const raw = (category ?? "").trim();
  if (!raw || raw === "NA") return "Uncategorized";
  const parts = raw.split(":").map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && WRAPPERS.has(parts[0].toLowerCase())) return parts[1];
  return parts[0] ?? "Uncategorized";
}

/** Sub-category shown on an item row when it differs from its group's name. */
export function drillSubName(category: string | null | undefined, group: string): string | null {
  const raw = (category ?? "").trim();
  if (!raw || raw === "NA") return null;
  const leaf = raw.split(":").pop()?.trim() ?? "";
  return leaf && leaf !== group ? leaf : null;
}

/** Group rows by name, largest group first, largest item first. */
export function groupDrill(rows: { group: string; item: MonthDrillItem }[]): MonthDrillGroup[] {
  const map = new Map<string, MonthDrillGroup>();
  for (const { group, item } of rows) {
    const g = map.get(group) ?? { label: group, amount: 0, items: [] };
    g.amount += item.amount;
    g.items.push(item);
    map.set(group, g);
  }
  const groups = [...map.values()].filter((g) => Math.abs(g.amount) >= 0.5 || g.items.length > 0);
  for (const g of groups) g.items.sort((a, b) => b.amount - a.amount);
  return groups.sort((a, b) => b.amount - a.amount);
}

/** Adds a row for whatever the bar holds that isn't a listed transaction, so
 *  the groups always add up to the number the chart shows. */
export function withRemainder(
  groups: MonthDrillGroup[],
  target: number,
  label: string,
  note: string,
): MonthDrillGroup[] {
  const listed = groups.reduce((s, g) => s + g.amount, 0);
  const diff = target - listed;
  if (Math.abs(diff) < 1) return groups;
  return [...groups, { label, amount: diff, items: [], note }].sort((a, b) => b.amount - a.amount);
}
