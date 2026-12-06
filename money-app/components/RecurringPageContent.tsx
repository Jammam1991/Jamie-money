"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { monthlyImpact, type RecurringItem } from "@/lib/cashflow";
import { RecurringSummaryHeader } from "@/components/RecurringSummaryHeader";
import { RecurringSection } from "@/components/RecurringSection";
import { deleteRecurringGroup, renameRecurringGroup, renameRecurringSection, saveRecurringSectionOrder } from "@/app/personal/recurring/actions";
import { orderSections, moveSectionKey } from "@/lib/recurring-section-order";

type ExpenseBucket = "spending" | "credit-cards" | "loan-payments" | "business-cards" | "business-loans";

// Collapse only true duplicates — the SAME recurring item (same payee+sign)
// detected more than once — keeping its most-recently-paid copy. Distinct
// payees are NOT collapsed against each other: every separate recurring item
// stays visible even if it was last paid on an older date.
//
// Previously this kept only the single most-recently-paid item in the WHOLE
// section, which hid every other distinct payee. That made deletions look
// broken: removing the visible item revealed a previously-hidden one, reading
// as "the item came back" or "a different item appeared". See PR #1415.
function mostRecentOnly(
  items: RecurringItem[],
  lastPaidByItem: Record<string, string>,
  manualIdSet?: Set<string>,
): RecurringItem[] {
  if (items.length === 0) return [];
  const keepManual = (r: RecurringItem) => manualIdSet?.has(r.id) ?? false;
  // Identity = payee|sign (drop the cadence segment of the id) so the same
  // merchant detected at two cadences still counts as one item.
  const identity = (r: RecurringItem) => r.id.split("|").slice(0, 2).join("|");

  const bestByIdentity = new Map<string, RecurringItem>();
  for (const r of items) {
    // Manual items are user-curated — they explicitly added them, so always
    // keep them regardless of duplicates / last-paid date.
    if (keepManual(r)) continue;
    const key = identity(r);
    const cur = bestByIdentity.get(key);
    if (!cur || (lastPaidByItem[r.id] ?? "") > (lastPaidByItem[cur.id] ?? "")) {
      bestByIdentity.set(key, r);
    }
  }
  return items.filter((r) => keepManual(r) || bestByIdentity.get(identity(r)) === r);
}

function categorizeExpense(r: RecurringItem): ExpenseBucket {
  const cat = r.category ?? "";
  const payee = r.payee ?? "";

  // Business loan / line of credit — check before generic business catch-all
  if (
    /\bbusiness\b.*\bloan\b|\bloan\b.*\bbusiness\b/i.test(cat) ||
    /\bsba\b/i.test(cat) ||
    /business.*line.*of.*credit/i.test(cat)
  ) return "business-loans";

  // Personal loan / mortgage / line of credit payments
  if (
    /^private\s+loans?:/i.test(cat) ||
    /\bloan\s*(payment|disbursement)/i.test(cat) ||
    /^loan\s+payments?$/i.test(cat) ||
    /\bmortgage\b/i.test(cat) ||
    /\bheloc\b/i.test(cat) ||
    /home\s+equity/i.test(cat) ||
    /(auto|car|vehicle|student|personal)\s+loan/i.test(cat) ||
    /\bline\s+of\s+credit\b/i.test(cat) ||
    /\bloc\b/i.test(cat) ||
    /\bloan\b/i.test(cat)
  ) return "loan-payments";

  // Credit card payments — Transfer:<CardName> is the convention for CC payments;
  // finance charges (interest) also belong here
  if (
    /^transfer:/i.test(cat) ||
    /credit\s*card\s*payment/i.test(cat) ||
    /finance\s*charge/i.test(cat) ||
    /interest\s*charge/i.test(cat)
  ) {
    if (/business|corp|commercial/i.test(cat) || /business|corp/i.test(payee)) {
      return "business-cards";
    }
    return "credit-cards";
  }

  // Remaining business expenses
  if (/^business[\s:]/i.test(cat) || /\bbusiness\b/i.test(cat)) return "business-cards";

  return "spending";
}

type Props = {
  badge: string;
  items: RecurringItem[];
  accountByItem: Record<string, string>;
  lastPaidByItem: Record<string, string>;
  allAccounts: string[];
  allAccountNames: string[];
  /** Raw Plaid account name -> friendly display name (custom_name). */
  accountNameMap: Record<string, string>;
  manualAccountByItem: Record<string, string>;
  manualProfileByItem: Record<string, string>;
  labels: Record<string, string>;
  /** Custom titles for the fixed sections, keyed by the section's stable key. */
  sectionTitles: Record<string, string>;
  /** Saved up/down order of section cards (ordered array of section keys). */
  savedSectionOrder?: string[];
  groups: Record<string, string>;
  allGroups: string[];
  manualKeys: string[];
  manualPayeeKeys: Record<string, string>;
  usage: string;
  action: ReactNode;
  dueDateByItem: Record<string, string>;
  nextDateOverrideByItem: Record<string, string>;
  plannedDateOverrideByItem: Record<string, string>;
};

export function RecurringPageContent({
  badge, items, accountByItem, lastPaidByItem, allAccounts, allAccountNames, accountNameMap,
  manualAccountByItem, manualProfileByItem,
  labels, sectionTitles, savedSectionOrder = [], groups, allGroups, manualKeys, manualPayeeKeys, usage, action,
  dueDateByItem, nextDateOverrideByItem, plannedDateOverrideByItem,
}: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [accountFilter, setAccountFilter] = useState<string>("");
  const [allOpen, setAllOpen] = useState<boolean | null>(null);
  const [sectionOrder, setSectionOrder] = useState<string[]>(savedSectionOrder);
  const orderScope = usage === "Business" ? "business" : "personal";

  const filtered = useMemo(() => {
    if (!accountFilter) return items;
    return items.filter((r) => accountByItem[r.id] === accountFilter);
  }, [items, accountByItem, accountFilter]);

  const manualIdSet = useMemo(() => new Set(manualKeys), [manualKeys]);

  const { income, spending, creditCards, loanPayments, businessCards, businessLoans, customSections } = useMemo(() => {
    // Items assigned to a custom section (group) are elevated to top-level sections
    // and excluded from the fixed section buckets.
    const pinned = filtered.filter((r) => groups[r.id]);
    const free = filtered.filter((r) => !groups[r.id]);

    // Exclude Transfer: items — CC payments appear as +amount from the card's
    // perspective but are not income; they're already in Credit Cards via the debit side.
    // amount >= 0 so zero-amount items (amount not yet known) show under Income
    // rather than vanishing from both Income and the negative-only expense buckets.
    const income = mostRecentOnly(
      free.filter((r) => r.amount >= 0 && !/^transfer:/i.test(r.category ?? "")),
      lastPaidByItem,
      manualIdSet,
    );
    const rawSpending: RecurringItem[] = [];
    const rawCreditCards: RecurringItem[] = [];
    const rawLoanPayments: RecurringItem[] = [];
    const rawBusinessCards: RecurringItem[] = [];
    const rawBusinessLoans: RecurringItem[] = [];
    for (const r of free.filter((r) => r.amount < 0)) {
      const b = categorizeExpense(r);
      if (b === "credit-cards") rawCreditCards.push(r);
      else if (b === "loan-payments") rawLoanPayments.push(r);
      else if (b === "business-cards") rawBusinessCards.push(r);
      else if (b === "business-loans") rawBusinessLoans.push(r);
      else rawSpending.push(r);
    }

    // Build custom sections map, sorted alphabetically by section name
    const sectionMap = new Map<string, RecurringItem[]>();
    // Sections created by name alone have no items yet — they live under a
    // "__section__:" placeholder key (see AddManualRecurringButton). Seed them
    // as empty so creating one visibly adds a section instead of doing nothing.
    for (const [key, name] of Object.entries(groups)) {
      if (key.startsWith("__section__:")) sectionMap.set(name, []);
    }
    for (const r of pinned) {
      const name = groups[r.id]!;
      if (!sectionMap.has(name)) sectionMap.set(name, []);
      sectionMap.get(name)!.push(r);
    }
    const customSections = [...sectionMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));

    return {
      income,
      spending: mostRecentOnly(rawSpending, lastPaidByItem, manualIdSet),
      creditCards: mostRecentOnly(rawCreditCards, lastPaidByItem, manualIdSet),
      loanPayments: mostRecentOnly(rawLoanPayments, lastPaidByItem, manualIdSet),
      businessCards: mostRecentOnly(rawBusinessCards, lastPaidByItem, manualIdSet),
      businessLoans: mostRecentOnly(rawBusinessLoans, lastPaidByItem, manualIdSet),
      customSections,
    };
  }, [filtered, lastPaidByItem, groups, manualIdSet]);

  const allExpenses = [...spending, ...creditCards, ...loanPayments, ...businessCards, ...businessLoans,
    ...customSections.flatMap(([, xs]) => xs.filter((r) => r.amount < 0))];
  const allIncome = [...income, ...customSections.flatMap(([, xs]) => xs.filter(
    (r) => r.amount > 0 && !/^transfer:/i.test(r.category ?? ""),
  ))];
  // Round each item's monthly impact to cents BEFORE summing so the displayed
  // totals stay self-consistent: category subtotals add up to Expenses, and
  // Net = Income − Expenses exactly (no penny drift from float accumulation).
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const monthlyIncome = allIncome.reduce((s, r) => s + round2(monthlyImpact(r)), 0);
  const monthlyExpenses = allExpenses.reduce((s, r) => s + round2(Math.abs(monthlyImpact(r))), 0);
  const monthlyNet = monthlyIncome - monthlyExpenses;

  const sumMonthly = (xs: RecurringItem[]) =>
    xs.reduce((s, r) => s + round2(Math.abs(monthlyImpact(r))), 0);

  const tableProps = { labels, sectionTitles, groups, allGroups, manualKeys, manualPayeeKeys, usage, accountByItem, lastPaidByItem, allAccountNames, accountNameMap, manualAccountByItem, manualProfileByItem, dueDateByItem, nextDateOverrideByItem, plannedDateOverrideByItem, externalOpen: allOpen ?? undefined };

  // The built-in buckets. `key` is the stable id used to store a renamed title;
  // changing a default title here would not affect already-saved overrides.
  const fixedSections = [
    { key: "income", defaultTitle: "Income", items: income, positive: true, subtotal: monthlyIncome },
    { key: "spending", defaultTitle: "Spending", items: spending, positive: false, subtotal: sumMonthly(spending) },
    { key: "credit-cards", defaultTitle: "Credit Cards", items: creditCards, positive: false, subtotal: sumMonthly(creditCards) },
    { key: "loan-payments", defaultTitle: "Loan Payments", items: loanPayments, positive: false, subtotal: sumMonthly(loanPayments) },
    { key: "business-cards", defaultTitle: "Business Use Cards", items: businessCards, positive: false, subtotal: sumMonthly(businessCards) },
    { key: "business-loans", defaultTitle: "Business Loan Payments", items: businessLoans, positive: false, subtotal: sumMonthly(businessLoans) },
  ];

  // Unify fixed buckets + custom folders into one reorderable list. Each carries
  // a stable key ("income", "group:<name>", …) used to persist the up/down order.
  type SectionDesc = {
    key: string;
    title: string;
    items: RecurringItem[];
    subtotal: number;
    positive?: boolean;
    onRename?: (newName: string) => Promise<void>;
    onDelete?: () => Promise<void>;
  };
  const sectionDescs: SectionDesc[] = [
    ...fixedSections.map((fs) => ({
      key: fs.key,
      title: sectionTitles[fs.key] ?? fs.defaultTitle,
      items: fs.items,
      subtotal: fs.subtotal,
      positive: fs.positive,
      onRename: async (newName: string) => {
        await renameRecurringSection(fs.key, newName, orderScope);
        startTransition(() => router.refresh());
      },
    })),
    ...customSections.map(([name, sectionItems]) => ({
      key: `group:${name}`,
      title: name,
      items: sectionItems,
      subtotal: sumMonthly(sectionItems),
      // Pass the scope explicitly: both actions default to "personal", which
      // would silently no-op if this component is ever reused for Business.
      onRename: async (newName: string) => {
        await renameRecurringGroup(name, newName, orderScope);
        startTransition(() => router.refresh());
      },
      onDelete: async () => {
        await deleteRecurringGroup(name, orderScope);
        startTransition(() => router.refresh());
      },
    })),
  ];
  const orderedDescs = orderSections(sectionDescs, sectionOrder);
  // Named sections stay visible while empty so a just-created one shows up; the
  // auto-routed buckets (Income, Spending, Credit Cards, …) still hide when empty.
  const visibleDescs = orderedDescs.filter((d) => d.items.length > 0 || d.key.startsWith("group:"));
  const visibleKeys = visibleDescs.map((d) => d.key);
  const moveSection = (key: string, dir: -1 | 1) => {
    const next = moveSectionKey(orderedDescs.map((d) => d.key), visibleKeys, key, dir);
    setSectionOrder(next);
    startTransition(async () => { await saveRecurringSectionOrder(orderScope, next); });
  };

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <RecurringSummaryHeader
        badge={badge}
        monthlyIncome={monthlyIncome}
        monthlyExpenses={monthlyExpenses}
        monthlyNet={monthlyNet}
        action={action}
      />

      <div className="flex items-center gap-2">
        <label className="text-xs font-semibold uppercase tracking-wider text-muted">Account</label>
        <select
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="text-sm rounded-lg border border-border bg-card px-2.5 py-1.5 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
        >
          <option value="">All accounts</option>
          {allAccounts.map((a) => (
            <option key={a} value={a}>{accountNameMap[a] ?? a}</option>
          ))}
        </select>
        {accountFilter && (
          <button
            type="button"
            onClick={() => setAccountFilter("")}
            className="text-xs text-muted hover:text-foreground underline"
          >
            Clear
          </button>
        )}
        <button
          type="button"
          onClick={() => setAllOpen(v => v === false ? true : false)}
          className="ml-auto flex items-center gap-1 text-xs text-muted hover:text-foreground transition-colors"
          title={allOpen === false ? "Expand all" : "Collapse all"}
        >
          <span className="text-base font-bold leading-none tabular-nums">{allOpen === false ? "+" : "−"}</span>
          <span className="hidden sm:inline">{allOpen === false ? "Expand all" : "Collapse all"}</span>
        </button>
      </div>

      {/* Sections render in the user's saved up/down order (fixed buckets +
          custom folders unified). Titles are renamable; buckets keep auto-sorting
          their items. Reorder arrows persist per side. */}
      {visibleDescs.map((d, i) => (
        <RecurringSection
          key={d.key}
          title={d.title}
          items={d.items}
          subtotal={d.subtotal}
          positive={d.positive}
          allowEmpty={d.key.startsWith("group:")}
          {...tableProps}
          onRename={d.onRename}
          onDelete={d.onDelete}
          onMoveUp={() => moveSection(d.key, -1)}
          onMoveDown={() => moveSection(d.key, 1)}
          canMoveUp={i > 0}
          canMoveDown={i < visibleDescs.length - 1}
        />
      ))}
    </div>
  );
}