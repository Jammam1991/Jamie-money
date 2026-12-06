import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import { budgetReviewedFor } from "@/lib/money-alerts";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { todayLocalISO, nowPacific } from "@/lib/date-utils";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { isReturnedItemPayee, isTransferCategory, buildAccountNameSet, isAccountNameCategory } from "@/lib/transfer-classify";
import { isRetirementLoanPaymentCategory } from "@/lib/retirement-loan-paydown";
import { makeIsIncomeCategory } from "@/lib/personal-income-transfer";
import { BudgetClient, type BudgetRow, type BudgetSection, type CategoryTx } from "@/components/BudgetClient";
import { JointBudgetClient, type JointBudgetRow } from "@/components/JointBudgetClient";
import type { SupabaseClient } from "@supabase/supabase-js";

// Distinct category names across ALL transactions, paged past the ~1000-row
// server cap. A single un-paged select returned an arbitrary ~12% sample of
// the table, so income sections and the category picker flickered between
// page loads.
async function fetchAllCategoryNames(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const { count } = await supabase
    .from("transactions")
    .select("category", { count: "exact", head: true })
    .eq("user_id", userId)
    .not("category", "is", null)
    .neq("category", "NA");
  const PAGE = 1000;
  const pages = await Promise.all(
    Array.from({ length: Math.max(1, Math.ceil((count ?? 0) / PAGE)) }, (_, i) =>
      supabase
        .from("transactions")
        .select("category")
        .eq("user_id", userId)
        .not("category", "is", null)
        .neq("category", "NA")
        .order("id", { ascending: true })
        .range(i * PAGE, (i + 1) * PAGE - 1)
    )
  );
  return [
    ...new Set(
      pages.flatMap(({ data }) =>
        (data ?? []).map((r) => r.category as string).filter(Boolean)
      )
    ),
  ];
}

function isPrivateLoanCat(cat: string) { return cat.startsWith("Private Loans:"); }
// Income categories — Chris tags his deposits under a "Personal Income:" prefix.
function isPersonalIncome(cat: string) { return /^personal income\b/i.test(cat) || /^income[:\s]/i.test(cat); }
// The Overview's name test (paycheck, salary, dividends, gifts…), without its
// table of extra names — those all fit the patterns or the line above.
const isAppIncomeCategory = makeIsIncomeCategory(new Set());
// Credit-card / loan payments: card-payoff transfers and finance charges.
function isDebtCat(cat: string) {
  return isPrivateLoanCat(cat) || cat.startsWith("Transfer:") || /finance charge|\bdebt\b|auto loan/i.test(cat);
}
// Transfers are skipped as "not spending" — except a 401k loan repayment,
// which is real cash out every month that nothing else here counts (the loan
// came in as a transfer, and unlike a card payment there are no purchases
// behind it already in the budget). It lands in the Loans section.
function skipAsTransfer(cat: string, acctNameSet: Set<string>) {
  if (isRetirementLoanPaymentCategory(cat)) return false;
  return isAccountNameCategory(cat, acctNameSet) || isTransferCategory(cat);
}
// Recurring same-amount bills → Fixed. Everything else that's an expense →
// Variable. (Income is detected separately, so this only sees expenses.)
const FIXED_PATTERNS = [
  /mortgage/i, /\brent\b/i, /insurance/i, /:gym\b/i, /property tax/i,
  /streaming|subscription/i, /\bphone\b/i, /internet|cable/i, /utilit/i,
];
function waterfallSection(cat: string): BudgetSection {
  if (isDebtCat(cat)) return "debt";
  if (FIXED_PATTERNS.some((p) => p.test(cat))) return "fixed";
  return "variable";
}

type BudgetTxRow = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number | string;
  plaid_account_id: string | null;
  distribution_override: string | null;
};
type BudgetHistRow = Pick<BudgetTxRow, "category" | "amount" | "plaid_account_id" | "distribution_override">;

function monthRange() {
  // Pacific, not UTC: after 5pm the server's UTC date is already tomorrow,
  // and on the last evening of a month that flipped the whole budget page to
  // next month with $0 actuals.
  const now = nowPacific();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const key = `${y}-${String(m).padStart(2, "0")}`;
  const start = `${key}-01`;
  const next = new Date(y, m, 1);
  const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
  const label = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return { start, end, label, key };
}

function histRange(months: number = 3) {
  const now = nowPacific();
  const hEnd = new Date(now.getFullYear(), now.getMonth(), 1);
  const hStart = new Date(now.getFullYear(), now.getMonth() - months, 1);
  return {
    start: `${hStart.getFullYear()}-${String(hStart.getMonth() + 1).padStart(2, "0")}-01`,
    end: `${hEnd.getFullYear()}-${String(hEnd.getMonth() + 1).padStart(2, "0")}-01`,
    months,
  };
}

export default async function PersonalBudgetPage() {
  const [person, topMode, globalSub] = await Promise.all([getSelectedPerson(), getTopMode(), getGlobalSub()]);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { start, end, label, key: monthKey } = monthRange();
  const isGlobal = topMode === "global";
  const isJoint = person === "joint" && !isGlobal;

  // ── Joint view: Chris + Jamie side-by-side ──────────────────────
  if (isJoint) {
    const [budgetsRes, txRes, catNames, ownerRes] = await Promise.all([
      supabase
        .from("budgets")
        .select("scope, category, monthly_amount")
        .eq("user_id", user.id)
        .in("scope", ["chris", "jamie"]),
      fetchAllRows<BudgetTxRow>((from, to) =>
        supabase
          .from("transactions")
          .select("id, date, payee, category, amount, plaid_account_id, distribution_override")
          .eq("user_id", user.id)
          .eq("exclusion", false)
          .eq("is_split_parent", false)
          .eq("usage", "Personal")
          .gte("date", start)
          .lt("date", end)
          .order("date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
      fetchAllCategoryNames(supabase, user.id),
      supabase.from("plaid_accounts").select("id, owner, name, custom_name").eq("user_id", user.id),
    ]);

    const chrisBudgetMap = new Map<string, number>();
    const jamieBudgetMap = new Map<string, number>();
    for (const b of budgetsRes.data ?? []) {
      if (b.scope === "chris") chrisBudgetMap.set(b.category, Number(b.monthly_amount));
      if (b.scope === "jamie") jamieBudgetMap.set(b.category, Number(b.monthly_amount));
    }

    // Lennon Court isolation: usage='Personal' includes ~58 rows that actually
    // posted to the LC checking account — route them out by account owner.
    const lcKeep = makeLcFilter(ownerRes.data ?? [], "joint");
    const jamieAccountIds = new Set(
      (ownerRes.data ?? []).filter((a) => a.owner === "jamie").map((a) => a.id as string)
    );
    // Same transfer/returned-check skips as the solo view — without them the
    // joint columns counted credit-card payments and loan transfers as
    // "spending" that the solo view of the same rows correctly excluded.
    const acctNameSetJoint = buildAccountNameSet(
      (ownerRes.data ?? []).flatMap((r) => {
        const a = r as { name: string | null; custom_name: string | null };
        return [a.name, a.custom_name];
      })
    );
    const chrisActualMap = new Map<string, number>();
    const jamieActualMap = new Map<string, number>();
    const categoryTxs: Record<string, CategoryTx[]> = {};
    for (const tx of (txRes.data ?? []).filter(lcKeep)) {
      const raw = tx as { id: string; date: string; payee: string | null; category: string | null; amount: number; plaid_account_id: string | null; distribution_override: string | null };
      if (raw.distribution_override === "exclude") continue;
      const cat = raw.category && raw.category !== "NA" ? raw.category : "Uncategorized";
      if (skipAsTransfer(cat, acctNameSetJoint)) continue;
      if (isReturnedItemPayee(raw.payee)) continue;
      const rawAmt = Number(raw.amount);
      const targetMap = raw.plaid_account_id && jamieAccountIds.has(raw.plaid_account_id) ? jamieActualMap : chrisActualMap;
      // Net of refunds, as on the solo view: buy for $300, return for $300 = $0.
      targetMap.set(cat, (targetMap.get(cat) ?? 0) + (-rawAmt));
      if (!categoryTxs[cat]) categoryTxs[cat] = [];
      categoryTxs[cat].push({ id: raw.id, date: raw.date, payee: raw.payee, amount: Number(raw.amount) });
    }
    // Money in nets a category below zero (a paycheck, a refund larger than
    // the month's spending): that is no spending, not negative spending.
    for (const m of [chrisActualMap, jamieActualMap]) {
      for (const [cat, v] of m) {
        if (v > 0) continue;
        m.delete(cat);
      }
    }

    const allCatKeys = new Set([
      ...chrisBudgetMap.keys(),
      ...jamieBudgetMap.keys(),
      ...chrisActualMap.keys(),
      ...jamieActualMap.keys(),
    ]);

    const jointRows: JointBudgetRow[] = [...allCatKeys]
      .map((cat) => ({
        category: cat,
        chrisBudgeted: chrisBudgetMap.get(cat) ?? 0,
        chrisActual: chrisActualMap.get(cat) ?? 0,
        jamieBudgeted: jamieBudgetMap.get(cat) ?? 0,
        jamieActual: jamieActualMap.get(cat) ?? 0,
        chrisHasEntry: chrisBudgetMap.has(cat),
        jamieHasEntry: jamieBudgetMap.has(cat),
      }))
      .sort((a, b) => {
        const aOver =
          (a.chrisBudgeted > 0 && a.chrisActual > a.chrisBudgeted) ||
          (a.jamieBudgeted > 0 && a.jamieActual > a.jamieBudgeted);
        const bOver =
          (b.chrisBudgeted > 0 && b.chrisActual > b.chrisBudgeted) ||
          (b.jamieBudgeted > 0 && b.jamieActual > b.jamieBudgeted);
        if (aOver !== bOver) return bOver ? 1 : -1;
        return (b.chrisActual + b.jamieActual) - (a.chrisActual + a.jamieActual);
      });

    const knownCats = [...catNames].sort();

    return (
      <div className="p-4 sm:p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h1 className="text-2xl font-bold text-foreground">Budget</h1>
          <div className="flex items-center gap-2">
            <span className="text-xs px-2 py-1 rounded-full bg-surface text-muted font-semibold">
              {label}
            </span>
            <span className="text-xs px-2 py-1 rounded-full font-semibold bg-pos/10 text-pos">
              Joint
            </span>
          </div>
        </div>

        <JointBudgetClient
          key={`joint-${monthKey}`}
          rows={jointRows}
          allCategories={knownCats}
          monthLabel={label}
          monthKey={monthKey}
          categoryTxs={categoryTxs}
        />
      </div>
    );
  }

  // ── Chris / Jamie solo or Global ─────────────────────────────────
  type Scope = "chris" | "jamie" | "joint" | "business" | "lennon";
  const scopeToUsage: Record<Scope, string | null> = {
    chris: "Personal",
    joint: "Joint",
    business: "Business",
    jamie: null,
    lennon: null,
  };

  // Global follows its sub-tab, the same split as the Global Overview:
  // "Chris only" = Chris + the rental + the business; "Jamie only" = Jamie
  // alone. It used to show every scope whatever the sub-tab said.
  const globalChrisOnly = isGlobal && globalSub === "chrisonly";
  const globalJamieOnly = isGlobal && globalSub === "jamie";
  const scopes: Scope[] = globalChrisOnly ? ["chris", "lennon", "business"]
    : globalJamieOnly ? ["jamie"]
    : isGlobal
    ? ["chris", "jamie", "joint", "business"]
    : person === "chris" ? ["chris"]
    : person === "lennon" ? ["lennon"]
    : person === "combined" ? ["chris", "lennon", "joint"]
    : ["jamie"];

  const usages = globalChrisOnly ? ["Personal", "Lennon Court", "Business"]
    : globalJamieOnly ? ["Personal"]
    : isGlobal
    ? ["Personal", "Joint", "Business"]
    : person === "chris" ? ["Personal"]
    // The combined tab adds the Rental budgets (scopes above), so it has to
    // load Rental spending too, or every Lennon Court line read $0 spent.
    // lcKeep('combined') already keeps only Chris + Rental rows.
    : person === "combined" ? ["Personal", "Lennon Court", "Joint"]
    : person === "lennon" ? ["Lennon Court"]
    : ["Personal"];

  const viewLabel = isGlobal ? "Global" : (PERSON_LABELS[person] ?? person);
  const editScope: string | null = isGlobal
    ? null
    : person === "chris" ? "chris"
    : person === "joint" ? "joint"
    : person === "lennon" ? "lennon"
    // "Personal" (combined) sums the chris+lennon+joint scopes — there's no
    // single scope to write an edited total back to, so it's read-only like
    // "Total". (It previously fell through and silently saved to "jamie".)
    : person === "combined" ? null
    : "jamie";

  const hist = histRange(3);

  // Fetch budgets + transactions + known categories + account names + sort orders + history + recurring rules in parallel
  const [budgetsRes, txRes, catNames, acctRes, sortRes, histRes, recurringRes, ownerRes, sectionsRes, reviewRes] = await Promise.all([
    supabase
      .from("budgets")
      .select("scope, category, monthly_amount, section_id")
      .eq("user_id", user.id)
      .in("scope", scopes),
    usages.length > 0
      ? fetchAllRows<BudgetTxRow>((from, to) =>
          supabase
            .from("transactions")
            .select("id, date, payee, category, amount, plaid_account_id, distribution_override")
            .eq("user_id", user.id)
            .eq("exclusion", false)
            .eq("is_split_parent", false)
            .in("usage", usages)
            .gte("date", start)
            .lt("date", end)
            .order("date", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        )
      : Promise.resolve({ data: [] as BudgetTxRow[] }),
    fetchAllCategoryNames(supabase, user.id),
    supabase
      .from("plaid_accounts")
      .select("name, custom_name")
      .eq("user_id", user.id),
    editScope
      ? supabase
          .from("budget_sort")
          .select("category, sort_order")
          .eq("user_id", user.id)
          .eq("scope", editScope)
      : Promise.resolve({ data: [] }),
    !isGlobal && usages.length > 0
      ? fetchAllRows<BudgetHistRow>((from, to) =>
          supabase
            .from("transactions")
            .select("category, amount, plaid_account_id, distribution_override")
            .eq("user_id", user.id)
            .eq("exclusion", false)
            .eq("is_split_parent", false)
            .in("usage", usages)
            .gte("date", hist.start)
            .lt("date", hist.end)
            .order("date", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        )
      : Promise.resolve({ data: [] as BudgetHistRow[] }),
    // Personal recurring rules: any manual_recurring row that isn't business-
    // scoped (biz| prefix) is treated as a personal suggestion. We surface
    // them as one-click "Confirm" rows on the budget page.
    editScope
      ? supabase
          .from("manual_recurring")
          .select("payee_raw, payee_key, cadence, amount, category")
          .eq("user_id", user.id)
          .not("category", "is", null)
          .not("payee_key", "like", "biz|%")
      : Promise.resolve({ data: [] }),
    supabase.from("plaid_accounts").select("id, owner").eq("user_id", user.id),
    editScope
      ? supabase
          .from("budget_sections")
          .select("id, name, sort_order")
          .eq("user_id", user.id)
          .eq("scope", editScope)
          .order("sort_order", { ascending: true })
      : Promise.resolve({ data: [] }),
    // The sidebar's red Budget badge counts the budget of whichever Personal
    // tab is open; "Reviewed" on this page hides it for that tab for the rest
    // of today (alert_badge_reviews).
    !isGlobal
      ? supabase
          .from("alert_badge_reviews")
          .select("reviewed_on, items")
          .eq("user_id", user.id)
          .eq("badge", "budget")
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const badgeReviewedToday = budgetReviewedFor(reviewRes.data as { reviewed_on: string; items: unknown } | null, person, todayLocalISO());

  // Lennon Court isolation by account owner (usage='Personal' includes rows
  // that posted to the LC checking account). Global sees everything.
  const lcKeep = makeLcFilter(ownerRes.data ?? [], globalJamieOnly ? "jamie" : isGlobal ? "all" : person);

  const acctNameSet = buildAccountNameSet(
    (acctRes.data ?? []).flatMap((r) => {
      const a = r as { name: string | null; custom_name: string | null };
      return [a.name, a.custom_name];
    })
  );

  const sortOrders = Object.fromEntries(
    (sortRes.data ?? []).map((r) => [(r as { category: string; sort_order: number }).category, (r as { category: string; sort_order: number }).sort_order])
  );

  // Budget map: category → total monthly_amount (sum across scopes for global)
  const budgetMap = new Map<string, number>();
  const sectionIdMap = new Map<string, string | null>();
  for (const b of budgetsRes.data ?? []) {
    budgetMap.set(b.category, (budgetMap.get(b.category) ?? 0) + Number(b.monthly_amount));
    if ((b as { section_id?: string | null }).section_id) sectionIdMap.set(b.category, (b as { section_id: string }).section_id);
  }
  const sections = ((sectionsRes.data ?? []) as { id: string; name: string; sort_order: number }[])
    .map((s) => ({ id: s.id, name: s.name, sortOrder: s.sort_order }));

  // Actual spending: category → net of every amount (refunds included) +
  // individual transactions for hover popover (skip transfers). Same rule as
  // the Overview: money in is income only in an income category; any other
  // money in is a refund that takes that category's spending down.
  const netMap = new Map<string, number>();
  const categoryTxs: Record<string, CategoryTx[]> = {};
  for (const tx of (txRes.data ?? []).filter(lcKeep)) {
    const raw = tx as { id: string; date: string; payee: string | null; category: string | null; amount: number; distribution_override: string | null };
    // Same rule as the Overview: a row overridden to "exclude" is in no total.
    if (raw.distribution_override === "exclude") continue;
    const cat = raw.category && raw.category !== "NA" ? raw.category : "Uncategorized";
    const amt = Number(raw.amount);
    if (skipAsTransfer(cat, acctNameSet)) continue; // transfer/loan-principal movement, not spending
    // Returned/bounced checks are reversals, not income — skip so they don't
    // flip an unbudgeted category positive and get auto-detected as income.
    if (isReturnedItemPayee(raw.payee)) continue;
    netMap.set(cat, (netMap.get(cat) ?? 0) + amt);
    if (!categoryTxs[cat]) categoryTxs[cat] = [];
    categoryTxs[cat].push({ id: raw.id, date: raw.date, payee: raw.payee, amount: amt });
  }
  // Income = categories tagged "Personal Income:*" (so the Income section shows
  // even before this month's paycheck lands) plus any unbudgeted category that
  // nets positive AND has an income name (paycheck, salary, dividends, gifts…),
  // the Overview's rule. An expense category that nets positive (an $80 refund
  // and nothing else) used to be listed as Income; it's a refund.
  // By name alone would be wrong: "Gifts" is also what Chris buys.
  const isIncomeCat = (cat: string) =>
    isPersonalIncome(cat) ||
    ((netMap.get(cat) ?? 0) > 0 && !budgetMap.has(cat) && isAppIncomeCategory(cat));
  const incomeKnown = catNames.filter((c) => isPersonalIncome(c));
  const incomeKeys = [
    ...incomeKnown,
    ...[...netMap.keys()].filter((cat) => !isPersonalIncome(cat) && isIncomeCat(cat)),
  ];

  // Build per-category recurring suggestions from manual_recurring rules.
  // Multiple rules pointing at the same category get summed (e.g. two
  // separate Netflix entries would total).
  type RecurringRow = { payee_raw: string; payee_key: string; cadence: string; amount: number; category: string | null };
  function monthlyEquivalent(amount: number, cadence: string): number {
    switch (cadence) {
      case "weekly": return (amount * 52) / 12;
      case "biweekly": return (amount * 26) / 12;
      case "monthly": return amount;
      case "quarterly": return amount / 3;
      case "yearly": return amount / 12;
      default: return amount;
    }
  }
  const recurringByCat = new Map<string, { amount: number; payee: string; cadence: string }>();
  for (const raw of (recurringRes.data ?? []) as RecurringRow[]) {
    const cat = (raw.category ?? "").trim();
    if (!cat) continue;
    const amt = Math.abs(monthlyEquivalent(Number(raw.amount) || 0, raw.cadence));
    if (amt <= 0) continue;
    const existing = recurringByCat.get(cat);
    if (existing) existing.amount += amt;
    else recurringByCat.set(cat, { amount: amt, payee: raw.payee_raw, cadence: raw.cadence });
  }

  const allCatKeys = new Set([...budgetMap.keys(), ...netMap.keys(), ...recurringByCat.keys(), ...incomeKeys]);
  const rows: BudgetRow[] = [...allCatKeys]
    .map((cat) => {
      const hasEntry = budgetMap.has(cat);
      const sugg = recurringByCat.get(cat);
      const net = netMap.get(cat) ?? 0;
      const isIncome = isIncomeCat(cat);
      return {
        category: cat,
        budgeted: budgetMap.get(cat) ?? 0,
        // Spending is net of refunds: buy for $300, return for $300 = $0.
        actual: isIncome ? Math.max(0, net) : Math.max(0, -net),
        hasEntry,
        section: isIncome ? ("income" as BudgetSection) : waterfallSection(cat),
        sectionId: sectionIdMap.get(cat) ?? null,
        recurringSuggestion: !hasEntry && sugg ? sugg : undefined,
      };
    })
    .sort((a, b) => {
      const aOver = a.budgeted > 0 && a.actual > a.budgeted;
      const bOver = b.budgeted > 0 && b.actual > b.budgeted;
      if (aOver !== bOver) return bOver ? 1 : -1;
      return b.actual - a.actual;
    });

  const knownCats = [...catNames].sort();

  // Build per-category monthly average from 3-month history
  const suggestions: Record<string, number> = {};
  if (!isGlobal && editScope) {
    const histTotals = new Map<string, number>();
    for (const tx of (histRes.data ?? []).filter(lcKeep)) {
      const raw = tx as { category: string | null; amount: number; distribution_override: string | null };
      if (raw.distribution_override === "exclude") continue;
      const cat = raw.category && raw.category !== "NA" ? raw.category : "Uncategorized";
      if (skipAsTransfer(cat, acctNameSet)) continue;
      // Net of refunds, like this month's figure.
      const hAmt = Number(raw.amount);
      histTotals.set(cat, (histTotals.get(cat) ?? 0) + (-hAmt));
    }
    for (const [cat, total] of histTotals) {
      const avg = Math.round(total / hist.months / 5) * 5; // round to nearest $5
      if (avg > 0) suggestions[cat] = avg;
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold text-foreground">Budget</h1>
        <div className="flex items-center gap-2">
          <span className="text-xs px-2 py-1 rounded-full bg-surface text-muted font-semibold">
            {label}
          </span>
          <span className={`text-xs px-2 py-1 rounded-full font-semibold ${
            isGlobal ? "bg-violet-50 text-violet-700" : "bg-pos/10 text-pos"
          }`}>
            {viewLabel}
          </span>
        </div>
      </div>

      <BudgetClient
        key={`${person}-${monthKey}`}
        rows={rows}
        scope={editScope}
        allCategories={knownCats}
        monthLabel={label}
        isGlobal={isGlobal}
        monthKey={monthKey}
        transactionsPath={isGlobal ? null : "/personal/transactions"}
        categoryTxs={categoryTxs}
        sortOrders={sortOrders}
        suggestions={suggestions}
        showSections={!isGlobal && person === "chris"}
        sections={sections}
        badgeReviewedToday={badgeReviewedToday}
      />
    </div>
  );
}