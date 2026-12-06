/**
 * The pages a lawyer on the guest list can be shown — one tick-box each.
 *
 * Pure on purpose (no Supabase, no next/headers): the settings screen is a
 * client component and needs the list, and the server needs the very same list
 * to decide who may open what. One copy, so the two can't disagree.
 *
 * A lawyer signs in through the accountant's door (link + PIN, see
 * lib/cpa-access.ts). Their row on `cpa_access` carries `role = 'lawyer'` and
 * `lawyer_pages`, the keys below. Each page they open re-checks its own key, so
 * a page that isn't ticked bounces them to /lawyer even if they type its
 * address.
 */

export type LawyerPageKey =
  | "debt"
  | "divorce"
  | "claim"
  | "endings"
  | "retirement"
  | "money_story"
  | "documents"
  | "assets"
  | "divorce_debts"
  | "collection"
  | "checklist";

export type LawyerPage = {
  key: LawyerPageKey;
  section: "Debt" | "Divorce";
  label: string;
  hint: string;
  /** Where the link on their home page goes. */
  href: string;
  /** Every address this tick opens: the page itself and anything under it. */
  prefix: string;
  /** True for a page whose address is a prefix of the others (/divorce) — it
   *  opens only itself, not its neighbours. */
  exact?: boolean;
  /** Pre-ticked when a lawyer is added. Off for the two pages that read more
   *  like your own planning than evidence, so sharing them is a choice. */
  onByDefault: boolean;
};

export const LAWYER_PAGES: LawyerPage[] = [
  {
    key: "debt",
    section: "Debt",
    label: "All Debt",
    hint: "Every loan and card, balances, interest, the trend chart, and each account's history",
    href: "/global/debt",
    prefix: "/global/debt",
    onByDefault: true,
  },
  {
    key: "divorce",
    section: "Divorce",
    label: "Divorce home",
    hint: "The overview page the other divorce pages hang off",
    href: "/divorce",
    prefix: "/divorce",
    exact: true,
    onByDefault: true,
  },
  {
    key: "claim",
    section: "Divorce",
    label: "The claim",
    hint: "What Jamie owes you, chapter by chapter, with the bank records behind it",
    href: "/divorce/story",
    prefix: "/divorce/story",
    onByDefault: true,
  },
  {
    key: "endings",
    section: "Divorce",
    label: "Three endings",
    hint: "What you'd get back if you settle versus if you fight",
    href: "/divorce/scenarios",
    prefix: "/divorce/scenarios",
    onByDefault: false,
  },
  {
    key: "retirement",
    section: "Divorce",
    label: "401k payback",
    hint: "How Jamie's 401k share could pay him back",
    href: "/divorce/retirement",
    prefix: "/divorce/retirement",
    onByDefault: true,
  },
  {
    key: "money_story",
    section: "Divorce",
    label: "Your money, year by year",
    hint: "Money in and out for each year of the marriage",
    href: "/divorce/money-story",
    prefix: "/divorce/money-story",
    onByDefault: true,
  },
  {
    key: "documents",
    section: "Divorce",
    label: "Documents",
    hint: "The bank evidence and which statements are still missing",
    href: "/divorce/documents",
    prefix: "/divorce/documents",
    onByDefault: true,
  },
  {
    key: "assets",
    section: "Divorce",
    label: "Assets",
    hint: "Property, cars and other things of value, and who holds them",
    href: "/divorce/assets",
    prefix: "/divorce/assets",
    onByDefault: true,
  },
  {
    key: "divorce_debts",
    section: "Divorce",
    label: "Debts (divorce view)",
    hint: "Who owes what on each debt",
    href: "/divorce/debts",
    prefix: "/divorce/debts",
    onByDefault: true,
  },
  {
    key: "collection",
    section: "Divorce",
    label: "Still to collect",
    hint: "Records you're still gathering",
    href: "/divorce/collection",
    prefix: "/divorce/collection",
    onByDefault: true,
  },
  {
    key: "checklist",
    section: "Divorce",
    label: "Checklist",
    hint: "Your own working notes and to-do list",
    href: "/divorce/organizer",
    prefix: "/divorce/organizer",
    onByDefault: false,
  },
];

const KEYS = new Set<string>(LAWYER_PAGES.map((p) => p.key));

export const DEFAULT_LAWYER_PAGES: LawyerPageKey[] = LAWYER_PAGES.filter((p) => p.onByDefault).map(
  (p) => p.key,
);

/**
 * A stored `lawyer_pages` value → the known keys it names, in page order.
 *
 * Unknown keys are dropped rather than trusted. Null (a row written before the
 * column existed, or a CPA row) means nothing is shared — unlike the CPA year
 * list, the safe reading of "no answer" here is "show nothing".
 */
export function normalizeLawyerPages(value: unknown): LawyerPageKey[] {
  if (!Array.isArray(value)) return [];
  const wanted = new Set(value.map((v) => String(v)).filter((k) => KEYS.has(k)));
  return LAWYER_PAGES.filter((p) => wanted.has(p.key)).map((p) => p.key);
}

/** The page an address belongs to, or null when no tick covers it. */
export function lawyerPageFor(path: string): LawyerPage | null {
  // Longest prefix wins, so /divorce/story is "The claim", not "Divorce home".
  let best: LawyerPage | null = null;
  for (const p of LAWYER_PAGES) {
    const hit = p.exact ? path === p.prefix : path === p.prefix || path.startsWith(`${p.prefix}/`);
    if (hit && (!best || p.prefix.length > best.prefix.length)) best = p;
  }
  return best;
}

/** May a lawyer with these ticks open this address? */
export function lawyerMayOpen(pages: LawyerPageKey[], path: string): boolean {
  const page = lawyerPageFor(path);
  return page !== null && pages.includes(page.key);
}
