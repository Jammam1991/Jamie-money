import type { ExpandItem } from "@/components/ExpandableStatTile";

const dollars = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;

/**
 * Interest rows are labelled by the lender's own wording ("Interest Charged to
 * Standard Purchases"), which says nothing about WHICH bank charged it. Roll
 * them up one row per bank/account instead — the bank name with its subtotal —
 * and keep each individual charge underneath.
 */
export function groupInterestByBank(items: ExpandItem[]): ExpandItem[] {
  const byBank = new Map<string, ExpandItem[]>();
  for (const item of items) {
    const bank = item.account?.trim() || "Other";
    const list = byBank.get(bank) ?? [];
    list.push(item);
    byBank.set(bank, list);
  }
  return [...byBank.entries()]
    .map(([bank, list]) => ({ bank, list, total: list.reduce((s, i) => s + dollars(i.amount), 0) }))
    .sort((a, b) => b.total - a.total)
    .map(({ bank, list, total }) => ({
      label: bank,
      amount: "$" + Math.round(total).toLocaleString("en-US"),
      positive: false as const,
      tag: String(list.length),
      children: list,
    }));
}
