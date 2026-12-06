import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { nowPacific, parseLocalDate } from "@/lib/date-utils";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getSelectedPerson } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import { isTransferCategory, buildAccountNameSet, isAccountNameCategory, isCreditCardAccountType } from "@/lib/transfer-classify";
import { makeIsIncomeCategory, makeIsPersonalTransfer } from "@/lib/personal-income-transfer";
import { buildAccountNameMap } from "@/lib/account-display";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { ReportExport } from "@/components/ReportExport";

type Period =
  | "this_month"
  | "last_month"
  | "last_3m"
  | "this_quarter"
  | "last_6m"
  | "ytd"
  | "last_year"
  | "all_time";

type ReportTab = "spending" | "income" | "monthly" | "merchants" | "trends" | "tags";

const PERIODS: { key: Period; label: string }[] = [
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "last_3m", label: "Last 3 Mo" },
  { key: "this_quarter", label: "This Qtr" },
  { key: "last_6m", label: "Last 6 Mo" },
  { key: "ytd", label: "YTD" },
  { key: "last_year", label: "Last Year" },
  { key: "all_time", label: "All Time" },
];

// Filename stems, unchanged from when each tab built its own CSV.
const CSV_SLUG: Record<ReportTab, string> = {
  spending: "spending-by-category",
  income: "income-detail",
  monthly: "monthly-pl",
  merchants: "top-merchants",
  trends: "category-trends",
  tags: "spending-by-tag",
};

const TABS: { key: ReportTab; label: string }[] = [
  { key: "spending", label: "Spending" },
  { key: "income", label: "Income" },
  { key: "monthly", label: "Monthly P&L" },
  { key: "merchants", label: "Top Merchants" },
  { key: "trends", label: "Trends" },
  { key: "tags", label: "By Tag" },
];

function getPeriodRange(
  p: Period,
  today = nowPacific()
): { start: string; end: string; label: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const som = (yr: number, mo: number) => iso(new Date(yr, mo, 1));
  const eom = (yr: number, mo: number) => iso(new Date(yr, mo + 1, 0));
  const sub = (months: number) => {
    // Clamp the day so May 31 − 3 months is Feb 28, not Mar 3 (setMonth on a
    // day the target month doesn't have rolls forward into the next month).
    const first = new Date(today.getFullYear(), today.getMonth() - months, 1);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return iso(new Date(first.getFullYear(), first.getMonth(), Math.min(today.getDate(), lastDay)));
  };
  switch (p) {
    case "this_month":
      return { start: som(y, m), end: eom(y, m), label: "This Month" };
    case "last_month":
      return { start: som(y, m - 1), end: eom(y, m - 1), label: "Last Month" };
    case "last_3m":
      return { start: sub(3), end: iso(today), label: "Last 3 Months" };
    case "this_quarter": {
      const qs = m - (m % 3);
      return { start: som(y, qs), end: eom(y, qs + 2), label: "This Quarter" };
    }
    case "last_6m":
      return { start: sub(6), end: iso(today), label: "Last 6 Months" };
    case "ytd":
      return { start: `${y}-01-01`, end: iso(today), label: `${y} YTD` };
    case "last_year":
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31`, label: String(y - 1) };
    default:
      return { start: "1900-01-01", end: "2999-12-31", label: "All Time" };
  }
}

function dollar(n: number): string {
  return (
    "$" +
    Math.abs(n).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

// Money-out totals that can legitimately net negative (a bucket whose refunds
// exceed its spending). Mirrors app/business/reports/by-tag/page.tsx, which
// prints the sign rather than the magnitude.
function dollarSigned(n: number): string {
  return (n < 0 ? "−" : "") + dollar(n);
}

function dollar0(n: number): string {
  return "$" + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function pctStr(n: number): string {
  return Math.abs(n).toFixed(1) + "%";
}

function moLabel(yyyyMM: string): string {
  const [y, mo] = yyyyMM.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
}

type Tx = {
  id: string;
  date: string;
  account: string;
  payee: string | null;
  category: string | null;
  amount: number;
  plaid_account_id?: string | null;
  distribution_override?: string | null;
};

type SearchParams = {
  report?: string;
  period?: string;
  category?: string;
  account?: string;
  usage?: string;
  q?: string;
  sort?: string;
  dir?: string;
};

// Sortable columns on the Spending by Category table.
type SortKey = "cat" | "total" | "count" | "pct";
const SORT_KEYS = new Set<SortKey>(["cat", "total", "count", "pct"]);
const SORT_COLUMNS: { key: SortKey; label: string; align: "left" | "right" }[] = [
  { key: "cat", label: "Category", align: "left" },
  { key: "total", label: "Total", align: "right" },
  { key: "count", label: "Txns", align: "right" },
  { key: "pct", label: "% of Spending", align: "right" },
];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const tab = (sp.report as ReportTab | undefined) ?? "spending";
  const period = (sp.period as Period | undefined) ?? "ytd";
  const range = getPeriodRange(period);
  const catFilter = sp.category ?? null;
  const accFilter = sp.account ?? null;
  const search = (sp.q ?? "").trim();
  const sortKey: SortKey = SORT_KEYS.has(sp.sort as SortKey) ? (sp.sort as SortKey) : "total";
  const sortDir: "asc" | "desc" = sp.dir === "asc" ? "asc" : "desc";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [topMode, globalSub, person] = await Promise.all([getTopMode(), getGlobalSub(), getSelectedPerson()]);

  // Jamie has no connected accounts — nothing to report.
  const effectivePersonForReport = topMode === "global"
    ? (globalSub === "business" ? "chris" : globalSub)
    : person;
  if (effectivePersonForReport === "jamie") {
    return (
      <div className="p-6 text-center text-sm text-faint">
        No reports for Jamie — no accounts connected yet.
      </div>
    );
  }

  const VALID_USAGES = new Set(["Personal", "Joint", "Business", "Lennon Court", "Split"]);
  const cookieUsage: string | string[] =
    topMode === "personal" && person === "lennon"
      ? "Lennon Court"
      : topMode === "personal" && (person === "combined" || person === "all")
      ? ["Personal", "Lennon Court", "Joint"]
      : topMode === "personal" && person === "joint"
      ? ["Personal", "Joint"]
      : topMode === "global" && globalSub === "business"
      ? "Business"
      : topMode === "global" && globalSub === "joint"
      ? "Joint"
      : "Personal";
  const usageFilter: string | string[] =
    !Array.isArray(cookieUsage) && sp.usage && VALID_USAGES.has(sp.usage) ? sp.usage : cookieUsage;
  const usageList = Array.isArray(usageFilter) ? usageFilter : [usageFilter];
  const usageLinkParam = Array.isArray(usageFilter) ? usageFilter[0] : usageFilter;

  // Fetch transactions for the period. PostgREST caps every response at 1,000
  // rows, so page through the full set — the query has to be rebuilt per page
  // because builders are thenable and single-use.
  const buildTxQuery = (from: number, to: number) => {
    let q = supabase
      .from("transactions")
      .select("id,date,account,payee,category,amount,plaid_account_id,distribution_override")
      .eq("exclusion", false)
      .eq("is_split_parent", false)
      .in("usage", usageList)
      .gte("date", range.start)
      .lte("date", range.end);
    if (accFilter) q = q.eq("account", accFilter);
    return q
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
  };

  const [{ data: txRaw }, { data: accListRaw }, { data: allTagsRaw }, { data: ownerRows }, { data: incomeCatData }] = await Promise.all([
    fetchAllRows(buildTxQuery),
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("account")
        .in("usage", usageList)
        .eq("exclusion", false)
        .gte("date", range.start)
        .lte("date", range.end)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("tags").select("id,name,color").eq("user_id", user.id).eq("side", "personal").order("name"),
    supabase.from("plaid_accounts").select("id, owner, name, custom_name, type, subtype").eq("user_id", user.id),
    supabase.from("income_categories").select("name").eq("user_id", user.id),
  ]);

  // Same income test as the personal home page (one shared copy): explicit DB
  // categories first, pattern matching as the fallback.
  const explicitIncomeCats = new Set((incomeCatData ?? []).map((r) => r.name as string));
  const isIncomeCategory = makeIsIncomeCategory(explicitIncomeCats);

  // Lennon Court isolation by account owner (usage is unreliable — ~half the LC
  // checking account's rows are tagged usage='Personal'). LC rows only appear
  // under LC and Combined.
  const effectivePerson = topMode === "global" ? (globalSub === "business" ? "chris" : globalSub) : person;
  const lcKeep = makeLcFilter(ownerRows ?? [], effectivePerson);
  // Transfers between the user's own accounts and loan principal/draws are not
  // income or expense, so drop them from every report total. Loan INTEREST is
  // NOT a transfer (isTransferCategory keeps it), so it still counts. Cash Flow
  // deliberately does NOT do this — there a transfer is real cash movement.
  const acctNameSet = buildAccountNameSet([
    ...((accListRaw ?? []).map((r) => r.account as string | null)),
    ...((ownerRows ?? []).flatMap((r) => [r.name as string | null, r.custom_name as string | null])),
  ]);
  // Same transfer test as the home page (one shared copy): transfer categories,
  // account names, returned items, "Transfer from …" payees, and a positive
  // amount on a credit card (a payment, even when Plaid tags it "Income").
  const creditCardPlaidAccountIds = new Set(
    (ownerRows ?? [])
      .filter((a) => isCreditCardAccountType(a.type as string | null, a.subtype as string | null))
      .map((a) => String(a.id)),
  );
  const isXfer = makeIsPersonalTransfer({
    isIncomeCategory,
    isAccountNameCategory: (c) => isAccountNameCategory(c, acctNameSet),
    creditCardPlaidAccountIds,
  });
  const scopedRows: Tx[] = (txRaw ?? [])
    .map((r) => ({ ...r, amount: Number(r.amount) }))
    .filter(lcKeep);
  // Rows marked "exclude" (Settings → distribution override) are out of every
  // Overview total; keep Reports on the same rule.
  const txs: Tx[] = scopedRows.filter((t) => !isXfer(t) && t.distribution_override !== "exclude");
  const accounts = [
    ...new Set((accListRaw ?? []).map((r) => r.account).filter(Boolean)),
  ].sort() as string[];
  // Raw account string -> friendly custom name for the filter dropdown labels
  // (the stored/filtered value stays the raw transactions.account string).
  const accountNameMap = buildAccountNameMap(ownerRows ?? []);

  // Split income and expenses. Same rule as the personal home page: income =
  // inflow in an income category; a positive non-income row is a refund that
  // reduces that category's spending — it never counts as income.
  const allExpenses = txs.filter((t) => t.amount < 0);
  const incomes = txs.filter((t) => t.amount > 0 && isIncomeCategory(t.category));
  const refunds = txs.filter((t) => t.amount > 0 && !isIncomeCategory(t.category));
  // Spending tab applies category filter; other tabs use all expenses
  const spendingExpenses = catFilter
    ? allExpenses.filter((t) => t.category === catFilter)
    : allExpenses;
  const spendingRefunds = catFilter
    ? refunds.filter((t) => t.category === catFilter)
    : refunds;

  const allCats = [
    ...new Set(
      allExpenses
        .map((t) => t.category)
        .filter((c): c is string => !!c && c !== "NA")
    ),
  ].sort();

  const totalIncome = incomes.reduce((s, t) => s + t.amount, 0);

  // ─── Private loans ────────────────────────────────────────────────────────
  // Loan principal is money movement, not spending, so isXfer strips it from
  // every total above and the category filter never lists it. It's still real
  // money leaving the account, so report it on its own instead of letting it
  // disappear from Reports entirely.
  //
  // Interest sub-categories are deliberately NOT here: isTransferCategory keeps
  // them as a real expense, so they already show under Spending by Category.
  const isPrivateLoanCat = (c: string | null) => !!c && /^private\s+loans?:/i.test(c);
  const loanMap = new Map<
    string,
    { cat: string; lent: number; repaid: number; count: number; last: string }
  >();
  for (const t of scopedRows) {
    if (!isPrivateLoanCat(t.category) || !isTransferCategory(t.category)) continue;
    const cat = t.category as string;
    const name = cat.slice(cat.indexOf(":") + 1).trim() || "Unknown";
    const e = loanMap.get(name) ?? { cat, lent: 0, repaid: 0, count: 0, last: t.date };
    if (t.amount < 0) e.lent += Math.abs(t.amount);
    else e.repaid += t.amount;
    e.count += 1;
    if (t.date > e.last) e.last = t.date;
    loanMap.set(name, e);
  }
  const loanRows = [...loanMap.entries()]
    .map(([name, v]) => ({ name, ...v, net: v.lent - v.repaid }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  const loanTotals = loanRows.reduce(
    (s, r) => ({
      lent: s.lent + r.lent,
      repaid: s.repaid + r.repaid,
      net: s.net + r.net,
      count: s.count + r.count,
    }),
    { lent: 0, repaid: 0, net: 0, count: 0 },
  );

  // ─── Spending by category ─────────────────────────────────────────────────
  // Refunds decrement their category's total and are never floored at 0. Any
  // per-bucket floor makes the buckets stop summing to the whole, so the
  // Spending and Monthly tabs would disagree for the same period.
  const buildCatMap = (expenses: Tx[], refs: Tx[]) => {
    const map = new Map<string, { total: number; count: number }>();
    const catKey = (t: Tx) => (t.category && t.category !== "NA" ? t.category : "Uncategorized");
    for (const t of expenses) {
      const c = map.get(catKey(t)) ?? { total: 0, count: 0 };
      c.total += Math.abs(t.amount);
      c.count += 1;
      map.set(catKey(t), c);
    }
    for (const t of refs) {
      const c = map.get(catKey(t)) ?? { total: 0, count: 0 };
      c.total -= t.amount;
      map.set(catKey(t), c);
    }
    return map;
  };
  const catMap = buildCatMap(spendingExpenses, spendingRefunds);
  const totalSpent = [...catMap.values()].reduce((s, c) => s + c.total, 0);
  const totalSpentAll = catFilter
    ? [...buildCatMap(allExpenses, refunds).values()].reduce((s, c) => s + c.total, 0)
    : totalSpent;

  // Months to average over. Counting the distinct months in the data treats a
  // partial month as a whole one: "Last 3 Months" (Jul 11 → Oct 11) touches
  // four calendar months and divided by 4, understating the average by a
  // quarter; "Last 6 Months" divided by 7. So cap the count by the length of
  // the period itself (whole months, rounded) — and never go below 1, so a
  // partial "This Month" still reads as its own total.
  const allMonthKeys = [...new Set(txs.map((t) => t.date.slice(0, 7)))];
  const rangeDays =
    (parseLocalDate(range.end).getTime() - parseLocalDate(range.start).getTime()) / 86_400_000 + 1;
  const rangeMonths = Math.max(1, Math.round(rangeDays / 30.44));
  const numMonths = Math.max(1, Math.min(allMonthKeys.length, rangeMonths));
  const avgMonthlySpend = totalSpentAll / numMonths;
  const avgMonthlyIncome = totalIncome / numMonths;

  const catRows = [...catMap.entries()]
    .map(([cat, v]) => ({
      cat,
      total: v.total,
      count: v.count,
      pct: totalSpent > 0 ? (v.total / totalSpent) * 100 : 0,
    }))
    // A category with no expenses and no net refund contributes nothing — hide
    // it. A refund-only category still shows, so the rows sum to the footer.
    .filter((r) => r.count > 0 || r.total !== 0)
    // Free-text search matches anywhere in the name, so "rent" finds both
    // "Housing:Rent" and "Bills & Utilities:Rent".
    .filter((r) => !search || r.cat.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const mul = sortDir === "asc" ? 1 : -1;
      if (sortKey === "cat") return mul * a.cat.localeCompare(b.cat);
      if (sortKey === "count") return mul * (a.count - b.count);
      // pct is a fixed fraction of total, so it sorts identically — keeping the
      // key separate just lets the header show which column is active.
      return mul * (a.total - b.total);
    });
  // The footer sums what's on screen: with a search active it must total the
  // filtered rows, not the whole period, or the table stops adding up.
  const shownTotal = catRows.reduce((s, r) => s + r.total, 0);
  const shownCount = catRows.reduce((s, r) => s + r.count, 0);

  // ─── Monthly breakdown ────────────────────────────────────────────────────
  const monthMap = new Map<string, { income: number; exp: number }>();
  for (const t of txs) {
    const mk = t.date.slice(0, 7);
    const mo = monthMap.get(mk) ?? { income: 0, exp: 0 };
    if (t.amount > 0 && isIncomeCategory(t.category)) mo.income += t.amount;
    else if (t.amount < 0) mo.exp += Math.abs(t.amount);
    else if (t.amount > 0) mo.exp -= t.amount; // refund reduces spending
    monthMap.set(mk, mo);
  }
  const monthRows = [...monthMap.entries()]
    .map(([mk, v]) => ({
      mk,
      label: moLabel(mk),
      income: v.income,
      exp: v.exp,
      net: v.income - v.exp,
    }))
    .sort((a, b) => b.mk.localeCompare(a.mk));

  const avgNet = (totalIncome - totalSpentAll) / numMonths;
  const avgSavings =
    monthRows.length > 0
      ? (monthRows.reduce(
          (s, r) => s + (r.income > 0 ? r.net / r.income : 0),
          0
        ) /
          monthRows.length) *
        100
      : 0;

  // ─── Top merchants ────────────────────────────────────────────────────────
  const mercMap = new Map<string, { total: number; count: number; category: string | null }>();
  for (const t of allExpenses) {
    const key = t.payee?.trim() ?? "Unknown";
    const c = mercMap.get(key) ?? { total: 0, count: 0, category: t.category };
    c.total += Math.abs(t.amount);
    c.count += 1;
    mercMap.set(key, c);
  }
  const merchantRows = [...mercMap.entries()]
    .map(([payee, v]) => ({
      payee,
      total: v.total,
      count: v.count,
      category: v.category,
      avg: v.total / v.count,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 50);

  // ─── By tag ───────────────────────────────────────────────────────────────
  type TagRow = { id: string; name: string; color: string; total: number; count: number };
  const allTagsList: { id: string; name: string; color: string }[] = (allTagsRaw ?? []) as { id: string; name: string; color: string }[];
  let tagRows: TagRow[] = [];
  if (allTagsList.length > 0) {
    const tagIds = allTagsList.map((t) => t.id);
    const txById = new Map(txs.map((t) => [t.id, t]));
    // transaction_tags has no user_id of its own (RLS scopes it through `tags`),
    // so restricting to this user's personal tag ids is the user filter. It has
    // no id column either — (transaction_id, tag_id) is the primary key.
    const { data: txTagData } = await fetchAllRows<{ transaction_id: string; tag_id: string }>(
      (from, to) =>
        supabase
          .from("transaction_tags")
          .select("transaction_id,tag_id")
          .in("tag_id", tagIds)
          .order("transaction_id")
          .order("tag_id")
          .range(from, to),
    );
    const tagTotals = new Map<string, { total: number; count: number }>();
    for (const row of txTagData) {
      const tx = txById.get(row.transaction_id);
      if (!tx) continue;
      const entry = tagTotals.get(row.tag_id) ?? { total: 0, count: 0 };
      // amount is signed (negative = money out); count outflows as positive so
      // tagged refunds/inflows offset the tag total instead of inflating it.
      entry.total += -tx.amount;
      entry.count += 1;
      tagTotals.set(row.tag_id, entry);
    }
    tagRows = allTagsList
      .map((tag) => ({
        ...tag,
        total: tagTotals.get(tag.id)?.total ?? 0,
        count: tagTotals.get(tag.id)?.count ?? 0,
      }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.total - a.total);
  }

  // ─── Category trends (up to 12 most recent months) ───────────────────────
  // Net of refunds, like the Spending tab: buy for $500, return $200 = $300.
  // Rows used to count purchases only while the corner total was net, so the
  // column of rows didn't add up to it.
  const trendSource = [...allExpenses, ...refunds];
  const trendMonths = [...new Set(trendSource.map((t) => t.date.slice(0, 7)))]
    .sort()
    .slice(-12);
  const trendCatMap = new Map<string, Map<string, number>>();
  for (const t of trendSource) {
    const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
    const mk = t.date.slice(0, 7);
    if (!trendMonths.includes(mk)) continue;
    if (!trendCatMap.has(cat)) trendCatMap.set(cat, new Map());
    const cm = trendCatMap.get(cat)!;
    cm.set(mk, (cm.get(mk) ?? 0) - t.amount);
  }
  const trendRows = [...trendCatMap.entries()]
    .map(([cat, months]) => ({
      cat,
      total: [...months.values()].reduce((s, v) => s + v, 0),
      months,
    }))
    // A category whose refunds exactly cancel its spending adds nothing.
    .filter((r) => Math.abs(r.total) >= 0.005 || [...r.months.values()].some((v) => Math.abs(v) >= 0.005))
    .sort((a, b) => b.total - a.total);
  // The corner total is the sum of the rows shown. On a period longer than a
  // year the columns are the last 12 months, so the whole-period figure
  // (shown on the Spending tab) would not be the sum of this table.
  const trendGrandTotal = trendRows.reduce((s, r) => s + r.total, 0);

  // ─── URL builder (preserves current state + overrides) ───────────────────
  const href = (overrides: Record<string, string | null | undefined>) => {
    const base: Record<string, string | null | undefined> = {
      report: tab,
      period,
      category: catFilter,
      account: accFilter,
      q: search || null,
      sort: sortKey,
      dir: sortDir,
    };
    const merged = { ...base, ...overrides };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) {
      if (v != null && v !== "") p.set(k, v);
    }
    const qs = p.toString();
    return `/personal/reports${qs ? "?" + qs : ""}`;
  };

  const topCat = catRows[0];
  const topMerc = merchantRows[0];

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5" data-report-export>
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3 print:hidden">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Reports</h1>
          <p className="text-xs text-muted mt-0.5">
            {range.label} · {range.start} → {range.end} · {usageFilter}
          </p>
        </div>
        <ReportExport
          entity="Personal"
          title={TABS.find((t) => t.key === tab)?.label ?? "Reports"}
          subtitle={`${range.label} · ${range.start} → ${range.end} · ${usageFilter}`}
          slug={CSV_SLUG[tab]}
          stamp={range.end}
        />
      </div>

      {/* Period selector */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-3 overflow-x-auto print:hidden" data-export-ignore>
        <div className="flex gap-1 min-w-max">
          {PERIODS.map(({ key, label }) => (
            <Link
              key={key}
              href={href({ period: key })}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                key === period
                  ? "bg-green-600 text-white shadow"
                  : "text-muted hover:bg-surface"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {/* Report tabs */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-2 overflow-x-auto print:hidden" data-export-ignore>
        <div className="flex gap-1 min-w-max">
          {TABS.map(({ key, label }) => (
            <Link
              key={key}
              href={href({ report: key })}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                key === tab
                  ? "bg-pos/10 text-pos"
                  : "text-muted hover:bg-surface"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* SPENDING TAB                                                    */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "spending" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KPI
              label="Total Spent"
              value={dollarSigned(totalSpent)}
              tone={totalSpent < 0 ? "emerald" : "rose"}
            />
            <KPI
              label="Avg / Month"
              value={dollarSigned(avgMonthlySpend)}
              tone="slate"
            />
            <KPI
              label="Top Category"
              value={topCat?.cat?.split(":")?.[0] ?? "—"}
              sub={topCat ? dollarSigned(topCat.total) : ""}
              tone="slate"
            />
            <KPI
              label="Transactions"
              value={String(spendingExpenses.length)}
              tone="slate"
            />
          </div>

          {/* Filter bar */}
          <div className="bg-card rounded-2xl border border-border shadow-sm p-4 print:hidden" data-export-ignore>
            <form
              method="GET"
              action="/personal/reports"
              className="flex flex-wrap gap-2 items-center"
            >
              <input type="hidden" name="report" value="spending" />
              <input type="hidden" name="period" value={period} />
              <input type="hidden" name="sort" value={sortKey} />
              <input type="hidden" name="dir" value={sortDir} />
              <input
                type="search"
                name="q"
                defaultValue={search}
                placeholder="Search categories…"
                className="text-[16px] sm:text-sm px-3 py-1.5 rounded-lg border border-border flex-1 min-w-[180px]"
              />
              <select
                name="category"
                defaultValue={catFilter ?? ""}
                className="text-sm px-3 py-1.5 rounded-lg border border-border flex-1 min-w-[180px]"
              >
                <option value="">All categories</option>
                {allCats.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                name="account"
                defaultValue={accFilter ?? ""}
                className="text-sm px-3 py-1.5 rounded-lg border border-border flex-1 min-w-[180px]"
              >
                <option value="">All accounts</option>
                {accounts.map((a) => (
                  <option key={a} value={a}>
                    {accountNameMap.get(a) ?? a}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="text-sm font-medium px-4 py-1.5 rounded-lg bg-green-600 text-white hover:bg-green-700"
              >
                Apply
              </button>
              {(catFilter || accFilter || search) && (
                <Link
                  href={href({ category: null, account: null, q: null })}
                  className="text-sm text-faint hover:text-muted"
                >
                  Clear
                </Link>
              )}
            </form>
          </div>

          {/* Category table */}
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-border flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-sm font-semibold text-foreground">
                Spending by Category
              </h2>
              {search && (
                <p className="text-xs text-faint">
                  {catRows.length} of {catMap.size} categories matching “{search}”
                </p>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                  <tr>
                    {SORT_COLUMNS.map(({ key, label, align }) => (
                      <th
                        key={key}
                        className={`${align === "right" ? "text-right" : "text-left"} px-5 py-2.5`}
                      >
                        {/* Sorting is a plain link, not client JS — the page is
                            server-rendered and this keeps it shareable/printable. */}
                        <Link
                          href={href({
                            sort: key,
                            // Same column toggles direction; a new column starts
                            // at the direction that's useful for its type.
                            dir:
                              sortKey === key
                                ? sortDir === "asc"
                                  ? "desc"
                                  : "asc"
                                : key === "cat"
                                ? "asc"
                                : "desc",
                          })}
                          className={`inline-flex items-center gap-1 hover:text-foreground ${
                            sortKey === key ? "text-foreground font-semibold" : ""
                          }`}
                        >
                          {label}
                          <span className={sortKey === key ? "" : "opacity-0"}>
                            {sortDir === "asc" ? "▲" : "▼"}
                          </span>
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {catRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-5 py-10 text-center text-faint"
                      >
                        No expenses found for this period.
                      </td>
                    </tr>
                  )}
                  {catRows.map((r) => (
                    <tr key={r.cat} className="hover:bg-surface">
                      <td className="px-5 py-2.5">
                        <Link
                          href={`/personal/transactions?category=${encodeURIComponent(r.cat)}&usage=${encodeURIComponent(usageLinkParam)}`}
                          className="text-pos hover:underline"
                        >
                          {r.cat}
                        </Link>
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right font-semibold tabular-nums ${
                          r.total < 0 ? "text-pos" : "text-neg"
                        }`}
                      >
                        {dollarSigned(r.total)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                        {r.count}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-surface overflow-hidden print:hidden">
                            <div
                              className="h-full rounded-full bg-green-400"
                              style={{ width: `${Math.max(0, Math.min(r.pct, 100))}%` }}
                            />
                          </div>
                          {(r.pct < 0 ? "−" : "") + pctStr(r.pct)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                {catRows.length > 0 && (
                  <tfoot className="border-t-2 border-border">
                    <tr className="font-bold text-foreground bg-surface">
                      <td className="px-5 py-2.5">{search ? "Matching total" : "Total"}</td>
                      <td
                        className={`px-5 py-2.5 text-right tabular-nums ${
                          shownTotal < 0 ? "text-pos" : "text-neg"
                        }`}
                      >
                        {dollarSigned(shownTotal)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {search ? shownCount : spendingExpenses.length}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        {pctStr(totalSpent > 0 ? (shownTotal / totalSpent) * 100 : 0)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* Private loans — shown separately because loan principal is money
              movement, so it is excluded from every spending total above. */}
          {loanRows.length > 0 && (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-5 py-3 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">Private Loans</h2>
                <p className="text-xs text-faint mt-0.5">
                  Money movement, not spending — excluded from the totals above.
                  Loan interest is a real cost and stays under Spending by Category.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[520px]">
                  <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                    <tr>
                      <th className="text-left px-5 py-2.5">Borrower</th>
                      <th className="text-right px-5 py-2.5">Lent Out</th>
                      <th className="text-right px-5 py-2.5">Repaid</th>
                      <th className="text-right px-5 py-2.5">Net</th>
                      <th className="text-right px-5 py-2.5">Txns</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {loanRows.map((r) => (
                      <tr key={r.name} className="hover:bg-surface">
                        <td className="px-5 py-2.5">
                          <Link
                            href={`/personal/transactions?category=${encodeURIComponent(r.cat)}&usage=${encodeURIComponent(usageLinkParam)}`}
                            className="text-pos hover:underline"
                          >
                            {r.name}
                          </Link>
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                          {dollar(r.lent)}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                          {dollar(r.repaid)}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right font-semibold tabular-nums ${
                            r.net > 0 ? "text-foreground" : "text-pos"
                          }`}
                        >
                          {dollarSigned(r.net)}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                          {r.count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-border">
                    <tr className="font-bold text-foreground bg-surface">
                      <td className="px-5 py-2.5">Total</td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {dollar(loanTotals.lent)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {dollar(loanTotals.repaid)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {dollarSigned(loanTotals.net)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {loanTotals.count}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* INCOME TAB                                                      */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "income" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KPI label="Total Income" value={dollar(totalIncome)} tone="emerald" />
            <KPI
              label="Avg / Month"
              value={dollar(avgMonthlyIncome)}
              tone="slate"
            />
            <KPI
              label="Income Events"
              value={String(incomes.length)}
              tone="slate"
            />
            <KPI
              label="Avg Per Event"
              value={
                incomes.length > 0 ? dollar(totalIncome / incomes.length) : "—"
              }
              tone="slate"
            />
          </div>

          {(() => {
            const srcMap = new Map<string, { total: number; count: number }>();
            for (const t of incomes) {
              const key = t.payee?.trim() ?? "Unknown";
              const c = srcMap.get(key) ?? { total: 0, count: 0 };
              c.total += t.amount;
              c.count += 1;
              srcMap.set(key, c);
            }
            const srcRows = [...srcMap.entries()]
              .map(([payee, v]) => ({
                payee,
                total: v.total,
                count: v.count,
              }))
              .sort((a, b) => b.total - a.total);

            return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* By source */}
                <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-border">
                    <h2 className="text-sm font-semibold text-foreground">
                      Income by Source
                    </h2>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                      <tr>
                        <th className="text-left px-5 py-2.5">Source</th>
                        <th className="text-right px-5 py-2.5">Total</th>
                        <th className="text-right px-5 py-2.5">Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {srcRows.length === 0 && (
                        <tr>
                          <td
                            colSpan={3}
                            className="px-5 py-10 text-center text-faint"
                          >
                            No income found.
                          </td>
                        </tr>
                      )}
                      {srcRows.map((r) => (
                        <tr key={r.payee} className="hover:bg-surface">
                          <td className="px-5 py-2.5 font-medium text-foreground truncate max-w-[200px]">
                            {r.payee}
                          </td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-pos">
                            {dollar(r.total)}
                          </td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                            {r.count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    {srcRows.length > 0 && (
                      <tfoot className="border-t-2 border-border">
                        <tr className="font-bold text-foreground bg-surface">
                          <td className="px-5 py-2.5">Total</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-pos">
                            {dollar(totalIncome)}
                          </td>
                          <td className="px-5 py-2.5 text-right tabular-nums">
                            {incomes.length}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>

                {/* Transaction detail */}
                <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-border">
                    <h2 className="text-sm font-semibold text-foreground">
                      All Income Transactions
                    </h2>
                  </div>
                  <div className="overflow-y-auto max-h-[480px]">
                    <table className="w-full text-sm">
                      <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface sticky top-0 z-10">
                        <tr>
                          <th className="text-left px-5 py-2.5">Date</th>
                          <th className="text-left px-5 py-2.5">Payee</th>
                          <th className="text-right px-5 py-2.5">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {incomes.length === 0 && (
                          <tr>
                            <td
                              colSpan={3}
                              className="px-5 py-10 text-center text-faint"
                            >
                              No income found.
                            </td>
                          </tr>
                        )}
                        {incomes.map((t) => (
                          <tr key={t.id} className="hover:bg-surface">
                            <td className="px-5 py-2 text-xs text-muted whitespace-nowrap">
                              {t.date}
                            </td>
                            <td className="px-5 py-2">
                              <p className="text-foreground font-medium truncate max-w-[180px]">
                                {t.payee ?? "—"}
                              </p>
                              <p className="text-xs text-faint truncate max-w-[180px]">
                                {t.category ?? "—"}
                              </p>
                            </td>
                            <td className="px-5 py-2 text-right font-semibold tabular-nums text-pos whitespace-nowrap">
                              {dollar(t.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* MONTHLY P&L TAB                                                 */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "monthly" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KPI
              label="Avg Monthly Income"
              value={dollar(avgMonthlyIncome)}
              tone="emerald"
            />
            <KPI
              label="Avg Monthly Spend"
              value={dollarSigned(avgMonthlySpend)}
              tone={avgMonthlySpend < 0 ? "emerald" : "rose"}
            />
            <KPI
              label="Avg Monthly Net"
              value={(avgNet >= 0 ? "+" : "−") + dollar(Math.abs(avgNet))}
              tone={avgNet >= 0 ? "emerald" : "rose"}
            />
            <KPI
              label="Avg Savings Rate"
              value={pctStr(Math.max(0, avgSavings))}
              tone={avgSavings > 0 ? "emerald" : "rose"}
            />
          </div>

          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-border flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Month-by-Month Summary
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                  <tr>
                    <th className="text-left px-5 py-2.5">Month</th>
                    <th className="text-right px-5 py-2.5">Income</th>
                    <th className="text-right px-5 py-2.5">Expenses</th>
                    <th className="text-right px-5 py-2.5">Net</th>
                    <th className="text-right px-5 py-2.5">Savings Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {monthRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-10 text-center text-faint"
                      >
                        No data found for this period.
                      </td>
                    </tr>
                  )}
                  {monthRows.map((r) => {
                    const savRate = r.income > 0 ? (r.net / r.income) * 100 : 0;
                    return (
                      <tr key={r.mk} className="hover:bg-surface">
                        <td className="px-5 py-2.5 font-medium text-foreground">
                          <Link
                            href={`/personal/transactions?month=${r.mk}&usage=${encodeURIComponent(usageLinkParam)}`}
                            className="hover:text-pos hover:underline"
                          >
                            {r.label}
                          </Link>
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-pos font-semibold">
                          {dollar(r.income)}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right tabular-nums font-semibold ${
                            r.exp < 0 ? "text-pos" : "text-neg"
                          }`}
                        >
                          {dollarSigned(r.exp)}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right tabular-nums font-bold ${
                            r.net >= 0 ? "text-pos" : "text-neg"
                          }`}
                        >
                          {r.net < 0 ? "−" : "+"}
                          {dollar(Math.abs(r.net))}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right tabular-nums ${
                            savRate > 0 ? "text-pos" : "text-neg"
                          }`}
                        >
                          {pctStr(savRate)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {monthRows.length > 0 && (
                  <tfoot className="border-t-2 border-border">
                    <tr className="font-bold text-foreground bg-surface">
                      <td className="px-5 py-2.5">
                        Total{numMonths > 1 ? ` (${numMonths} months)` : ""}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-pos">
                        {dollar(totalIncome)}
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right tabular-nums ${
                          totalSpentAll < 0 ? "text-pos" : "text-neg"
                        }`}
                      >
                        {dollarSigned(totalSpentAll)}
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right tabular-nums ${
                          totalIncome - totalSpentAll >= 0
                            ? "text-pos"
                            : "text-neg"
                        }`}
                      >
                        {totalIncome - totalSpentAll < 0 ? "−" : "+"}
                        {dollar(Math.abs(totalIncome - totalSpentAll))}
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right tabular-nums ${
                          avgSavings > 0 ? "text-pos" : "text-neg"
                        }`}
                      >
                        {pctStr(Math.max(0, avgSavings))}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* TOP MERCHANTS TAB                                               */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "merchants" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KPI
              label="Total Spent"
              value={dollarSigned(totalSpentAll)}
              tone={totalSpentAll < 0 ? "emerald" : "rose"}
            />
            <KPI
              label="Unique Merchants"
              value={
                mercMap.size >= 50 ? "50+" : String(mercMap.size)
              }
              tone="slate"
            />
            <KPI
              label="Top Merchant"
              value={topMerc?.payee ?? "—"}
              sub={topMerc ? dollar(topMerc.total) : ""}
              tone="slate"
            />
            <KPI
              label="Avg Per Merchant"
              value={
                // The merchants' own total (purchases), not net spending: the
                // list is gross, so dividing the net figure mixed two bases.
                mercMap.size > 0
                  ? dollar0([...mercMap.values()].reduce((s, m) => s + m.total, 0) / mercMap.size)
                  : "—"
              }
              tone="slate"
            />
          </div>

          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-border">
              <h2 className="text-sm font-semibold text-foreground">
                Top 50 Merchants by Spending
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                  <tr>
                    <th className="text-left px-5 py-2.5 w-10">#</th>
                    <th className="text-left px-5 py-2.5">Payee</th>
                    <th className="text-left px-5 py-2.5">Category</th>
                    <th className="text-right px-5 py-2.5">Txns</th>
                    <th className="text-right px-5 py-2.5">Total</th>
                    <th className="text-right px-5 py-2.5">Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {merchantRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-5 py-10 text-center text-faint"
                      >
                        No merchants found.
                      </td>
                    </tr>
                  )}
                  {merchantRows.map((r, i) => (
                    <tr key={r.payee} className="hover:bg-surface">
                      <td className="px-5 py-2.5 text-faint text-xs tabular-nums">
                        {i + 1}
                      </td>
                      <td className="px-5 py-2.5 font-medium text-foreground">
                        <Link
                          href={`/personal/transactions?q=${encodeURIComponent(r.payee)}&usage=${encodeURIComponent(usageLinkParam)}`}
                          className="hover:text-pos hover:underline"
                        >
                          {r.payee}
                        </Link>
                      </td>
                      <td className="px-5 py-2.5 text-xs text-muted truncate max-w-[160px]">
                        {r.category ?? "—"}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                        {r.count}
                      </td>
                      <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-neg">
                        {dollar(r.total)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                        {dollar(r.avg)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* TRENDS TAB                                                      */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "trends" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <KPI
              label="Total Spent"
              value={dollarSigned(totalSpentAll)}
              tone={totalSpentAll < 0 ? "emerald" : "rose"}
            />
            <KPI
              label="Avg / Month"
              value={dollarSigned(avgMonthlySpend)}
              tone="slate"
            />
            <KPI
              label="Top Category"
              value={trendRows[0]?.cat?.split(":")?.[0] ?? "—"}
              sub={trendRows[0] ? dollar(trendRows[0].total) : ""}
              tone="slate"
            />
          </div>

          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-border">
              <h2 className="text-sm font-semibold text-foreground">
                Category Spending by Month
              </h2>
              {trendMonths.length >= 12 && (
                <p className="text-xs text-faint mt-0.5">
                  Showing most recent 12 months
                </p>
              )}
            </div>
            <div className="overflow-x-auto">
              <table
                className="w-full text-sm"
                style={{
                  minWidth: `${Math.max(500, 180 + trendMonths.length * 96)}px`,
                }}
              >
                <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                  <tr>
                    <th className="text-left px-5 py-2.5 sticky left-0 bg-surface min-w-[160px]">
                      Category
                    </th>
                    {trendMonths.map((mk) => (
                      <th
                        key={mk}
                        className="text-right px-3 py-2.5 whitespace-nowrap"
                      >
                        {moLabel(mk)}
                      </th>
                    ))}
                    <th className="text-right px-5 py-2.5">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {trendRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={trendMonths.length + 2}
                        className="px-5 py-10 text-center text-faint"
                      >
                        No expense data found.
                      </td>
                    </tr>
                  )}
                  {trendRows.map((r) => (
                    <tr key={r.cat} className="hover:bg-surface">
                      <td className="px-5 py-2 text-foreground sticky left-0 bg-card hover:bg-surface truncate max-w-[160px]">
                        {r.cat}
                      </td>
                      {trendMonths.map((mk) => {
                        const val = r.months.get(mk) ?? 0;
                        const shown = Math.abs(val) >= 0.5;
                        return (
                          <td
                            key={mk}
                            className={`px-3 py-2 text-right tabular-nums text-xs ${
                              !shown ? "text-faint" : val < 0 ? "text-pos" : "text-foreground"
                            }`}
                          >
                            {/* A month whose refunds beat its spending shows with a minus. */}
                            {shown ? (val < 0 ? "−" : "") + dollar0(val) : "—"}
                          </td>
                        );
                      })}
                      <td className={`px-5 py-2 text-right font-semibold tabular-nums ${r.total < 0 ? "text-pos" : "text-foreground"}`}>
                        {(r.total < 0 ? "−" : "") + dollar0(r.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {trendRows.length > 0 && (
                  <tfoot className="border-t-2 border-border">
                    <tr className="font-bold text-foreground bg-surface">
                      <td className="px-5 py-2.5 sticky left-0 bg-surface">
                        Total
                      </td>
                      {trendMonths.map((mk) => {
                        const colTotal = trendRows.reduce(
                          (s, r) => s + (r.months.get(mk) ?? 0),
                          0
                        );
                        return (
                          <td
                            key={mk}
                            className={`px-3 py-2.5 text-right tabular-nums ${colTotal < 0 ? "text-pos" : "text-neg"}`}
                          >
                            {(colTotal < 0 ? "−" : "") + dollar0(colTotal)}
                          </td>
                        );
                      })}
                      <td className={`px-5 py-2.5 text-right tabular-nums ${trendGrandTotal < 0 ? "text-pos" : "text-neg"}`}>
                        {(trendGrandTotal < 0 ? "−" : "") + dollar0(trendGrandTotal)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* BY TAG TAB                                                      */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {tab === "tags" && (
        <>
          {tagRows.length === 0 ? (
            <div className="bg-card rounded-2xl border border-dashed border-border p-10 text-center">
              <p className="text-sm font-semibold text-foreground">No tagged transactions</p>
              <p className="text-xs text-faint mt-1">
                Open any transaction and add a tag — it will show up here.
              </p>
            </div>
          ) : (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-5 py-3 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">Spending by Tag</h2>
                <p className="text-xs text-faint mt-0.5">{range.label}</p>
              </div>
              {/* A table, like every other tab — the swatch and the View link
                  are marked as chrome so they stay out of the export. */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface">
                    <tr>
                      <th className="text-left px-5 py-2.5">Tag</th>
                      <th className="text-right px-5 py-2.5">Txns</th>
                      <th className="text-right px-5 py-2.5">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {tagRows.map((row) => (
                      <tr key={row.id} className="hover:bg-surface">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3">
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: row.color }}
                              data-export-ignore
                            />
                            <span className="text-sm font-medium text-foreground">{row.name}</span>
                            <Link
                              href={`/personal/transactions?tag=${row.id}`}
                              className="text-xs text-pos hover:text-pos"
                              data-export-ignore
                            >
                              View
                            </Link>
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right text-xs text-faint tabular-nums">
                          {row.count}
                        </td>
                        <td
                          className={`px-5 py-3 text-right text-sm font-semibold tabular-nums ${
                            row.total < 0 ? "text-pos" : "text-neg"
                          }`}
                        >
                          {dollarSigned(row.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-border">
                    <tr className="bg-surface">
                      <td className="px-5 py-3 text-xs font-semibold text-muted uppercase tracking-wide">
                        Total tagged
                      </td>
                      <td className="px-5 py-3" />
                      <td className="px-5 py-3 text-right text-sm font-bold tabular-nums text-foreground">
                        {dollarSigned(tagRows.reduce((s, r) => s + r.total, 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function KPI({
  label,
  value,
  tone,
  sub,
}: {
  label: string;
  value: string;
  tone: "emerald" | "rose" | "slate";
  sub?: string;
}) {
  const cls =
    tone === "emerald"
      ? "text-pos"
      : tone === "rose"
      ? "text-neg"
      : "text-foreground";
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
        {label}
      </p>
      <p className={`text-lg sm:text-xl font-bold ${cls} truncate`}>{value}</p>
      {sub && <p className="text-xs text-muted mt-0.5">{sub}</p>}
    </div>
  );
}