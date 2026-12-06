/**
 * One consistent level of the category tree for the Overview hero's breakdown.
 *
 * Both sides of the app store a category as a path — `Contract labor:Haik
 * Sarkis` on the business side, `Dining & Drinks:Restaurants` on the personal
 * one — and both used to key their breakdown on the LAST segment alone. The
 * leaf can't tell a top-level category from a sub-account (the same trap noted
 * in lib/contractor-totals.ts), so the hero listed three coaches by name beside
 * "Gross Rent" while their colleagues sat inside an anonymous "Other": rows at
 * two different levels of the tree, competing for the same eight slots.
 *
 * Every row here is a top-level account with its sub-accounts nested inside it,
 * so the rows are comparable things and nothing gets separated from its
 * siblings. Every parent gets its own row — there is no "Other" bucket, which
 * used to tuck small parents ("Health", "Utilities") one level down where they
 * read like duplicates of the big parents above them.
 */

import type { ExpandItem } from "@/components/ExpandableStatTile";
import type { HeroRow } from "@/components/TodayHero";

/**
 * A parent worth this much of its own side isn't a grouping, it's the side.
 * Rolling revenue up under `Sales` would produce one row holding ~95% of the
 * money and say nothing; such a parent is expanded in place and its children
 * become the top-level rows instead — which is the right answer for revenue,
 * and never fires on an expense tree that has a dozen real parents.
 */
export const DOMINANT_PARENT_SHARE = 0.7;

export interface HeroBucket {
  /** Full category path, e.g. "Contract labor:Haik Sarkis". */
  path: string;
  /** Period total for that exact path. Signed: a bucket may net backwards. */
  amount: number;
}

export function heroParentOf(path: string): string {
  return path.split(":")[0]!.trim() || path;
}

/**
 * A bucket's name within its group. A parent account with postings of its own
 * would otherwise read "Contract labor › Contract labor".
 */
function childLabel(path: string, parent: string): string {
  return path === parent ? "Posted directly" : path.slice(parent.length + 1).trim() || parent;
}

export function groupHeroRows(
  buckets: HeroBucket[],
  /** Drill-down for one exact path — normally its transactions. */
  childrenFor: (path: string) => ExpandItem[] | undefined,
  positive: boolean,
  fmtAmount: (n: number) => string,
): HeroRow[] {
  const live = buckets.filter((b) => b.amount !== 0);
  const sideTotal = live.reduce((s, b) => s + b.amount, 0);

  const groups = new Map<string, HeroBucket[]>();
  for (const b of live) {
    const parent = heroParentOf(b.path);
    const arr = groups.get(parent) ?? [];
    arr.push(b);
    groups.set(parent, arr);
  }

  const rows: HeroRow[] = [];
  for (const [parent, members] of groups) {
    const total = members.reduce((s, m) => s + m.amount, 0);
    // A lone account under its own name is already a leaf row — nesting it one
    // deep inside a group of one just adds a chevron that opens onto itself.
    // A lone SUB-account still sits under its parent's name, so the top level
    // only ever lists parents ("Health" › "Doctor", never a bare "Doctor").
    if (members.length === 1 && members[0]!.path === parent) {
      rows.push({ label: parent, amount: members[0]!.amount, items: childrenFor(parent) });
      continue;
    }
    if (sideTotal !== 0 && Math.abs(total) >= Math.abs(sideTotal) * DOMINANT_PARENT_SHARE) {
      // Promoted to the top level, so there's no parent row above them for
      // "Posted directly" to read against — the parent keeps its own name.
      for (const m of members) {
        rows.push({
          label: m.path === parent ? parent : childLabel(m.path, parent),
          amount: m.amount,
          items: childrenFor(m.path),
        });
      }
      continue;
    }
    rows.push({
      label: parent,
      amount: total,
      items: [...members]
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
        .map((m) => ({
          label: childLabel(m.path, parent),
          amount: fmtAmount(m.amount),
          // A sub-account that nets backwards prints its own minus — don't also
          // stamp the "+" the income side normally adds.
          positive: positive && m.amount >= 0,
          children: childrenFor(m.path),
        })),
    });
  }

  rows.sort((a, b) => b.amount - a.amount);
  return rows;
}
