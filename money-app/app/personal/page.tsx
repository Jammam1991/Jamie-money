import { Suspense } from "react";
import { TodaySection } from "@/components/today/TodaySection";
import { OverviewSkeleton } from "@/components/today/OverviewSkeleton";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { isCreditCardAccountType } from "@/lib/transfer-classify";
import { makeIsIncomeCategory, makeIsPersonalTransfer } from "@/lib/personal-income-transfer";
import { getSelectedPerson, isPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getHelocFilter } from "@/lib/heloc-actions";
import { isHelocAccount } from "@/lib/heloc";
import { buildAccountLabelIndex, normalizeAccountKey } from "@/lib/account-classify";
import { PersonalNetWorthChange, PersonalNetWorthValue, PersonalSummary, preloadPersonalSummary } from "./PersonalSummary";
import { HoverTip } from "@/components/HoverTip";
import { MintBadge } from "@/components/MintBadge";
import { DateRangeToggle } from "./DateRangeToggle";
import { HelocToggle } from "@/components/HelocToggle";
import { AlertCard, type AlertSection, type AlertItem } from "@/components/AlertCard";
import { nowPacific } from "@/lib/date-utils";
import { UncategorizedAlertCard } from "./UncategorizedAlertCard";
import { getBusinessCategories } from "./transactions/actions";
import { dismissDashboardAlert } from "./actions";
import { buildMonthlyTrend, isDebtSecuredBy, scopesForPerson, hasBalanceReading, type TrendRow } from "@/lib/debt";
import { periodInterestByAccount, isPrincipalCategory, isInterestChargeTxn, monthsCoveredByPayment, makeInterestAccountMatcher, type MatchedInterestTx } from "@/lib/period-interest";
import { loadBusinessPaidLoanInterest } from "@/lib/business-paid-loan-interest";
import { issuerKey } from "@/lib/credit-account-match";
import {
  applyLedgerBusinessDebtBalances,
  loadLedgerBusinessDebtBalances,
  loadLedgerBusinessDebtHistory,
  syncLedgerBackedBusinessDebts,
} from "@/lib/business-ledger-debt";
import { loadDueToChris } from "@/lib/due-to-chris";
import {
  BoxingRxDebtCard,
  type BizDebtAccountRow,
} from "@/components/BoxingRxDebtCard";
import {
  BoxingRxContribCard,
  type ContribPoint,
  type ContribTxn,
} from "@/components/BoxingRxContribCard";
import {
  ExpandableStatTile,
  type ExpandItem,
  type ExpandGroup,
} from "@/components/ExpandableStatTile";
import { NewDebtAddedCard } from "@/components/NewDebtAddedCard";
import { buildDebtAdded, debtAddedRangeDays } from "@/lib/debt-added";
import { loadDebtPostings } from "@/lib/debt-added-postings";
import { loadDebtPayoffs } from "@/lib/debt-payoffs";
import { type DebtTxsByAccount } from "@/components/DebtAccountList";
import { groupInterestByBank } from "@/lib/interest-items";
import { makeIsExtra } from "@/lib/extra-spend";
import { makeLargePaydownRules, type PaydownDebtAccount } from "@/lib/large-paydowns";
import { isFixedLoanCategory } from "@/lib/personal-totals";
import { CashFlowChart } from "@/components/CashFlowChart";
import { CashFlowSummaryCard } from "@/components/CashFlowSummaryCard";
import { IncomeExpenseCard, type CategoryGroup } from "@/components/IncomeExpenseCard";
import {
  ExpandableVarSpendingCard,
  type VarSpendCategory,
} from "@/components/ExpandableVarSpendingCard";
import {
  ExpandableRecurringCard,
  type RecurringItem,
} from "@/components/ExpandableRecurringCard";
import { type MiniChartExpandItem } from "@/components/ExpandableMiniChartCard";
import { PersonalPLSummary } from "@/components/PersonalPLSummary";
import { type MonthBreakdownRow } from "@/components/MonthBreakdownAccordion";
import {
  drillGroupName,
  drillSubName,
  groupDrill,
  withRemainder,
  type MonthDrillItem,
  type MonthDrillMap,
} from "@/lib/month-drill";
import { PrivateLoansCard } from "./PrivateLoansCard";
import { JamieSpendingCard } from "./JamieSpendingCard";
import { QuickAddCashButton } from "./transactions/AddManualTransactionModal";
import { TransactionDetailShim } from "./transactions/TransactionDetailShim";
import { loadAllPersonalCategories } from "@/lib/categories";
import { AiInsightsButton } from "@/components/AiInsightsButton";
import { detectRecurring, normalizePayee, cleanPayeeDisplay, CADENCE_DAYS, type CashflowTx } from "@/lib/cashflow";
import { lcScopeOr, makeLcFilter } from "@/lib/lc-isolation";
import { OverviewHub } from "@/components/overview/OverviewHub";
import { ovMoney, ovMonthLabel, ovTone, type OverviewCard, type OverviewGroup } from "@/lib/overview-hub";
import { type HeroRow } from "@/components/TodayHero";
import { SeveranceToggle, SeveranceAddBack } from "@/components/SeveranceToggle";
import { SeveranceHero, SeveranceViewProvider, type SeveranceFlip } from "@/components/SeveranceView";
import { DebtFiltersMenu, DebtFiltersSection } from "@/components/DebtFiltersMenu";
import { getSeveranceExcluded } from "@/lib/severance-actions";
import { dropSeverance, isSeveranceRow, severanceNote } from "@/lib/severance";
import { loadSeveranceDebtEffect, severancePaidByTx, withoutSeverancePaid, type SeveranceDebtEffect } from "@/lib/severance-debt";
import { groupHeroRows } from "@/lib/hero-groups";
import { cashFlowChartOrderKey, getDashboardLayout } from "@/lib/dashboard-layout";
import {
  OVERVIEW_SECTION_LABEL as L,
} from "@/lib/overview-layout";
import { AvailableCreditCard } from "@/components/AvailableCreditCard";
import { getPersonalAvailableCredit, getLowAvailableCreditRows } from "@/lib/available-credit";

const MONTH_LABEL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Tx = {
  id: string;
  date: string;
  account: string;
  payee: string | null;
  usage: string | null;
  category: string | null;
  exclusion: boolean;
  amount: number;
  is_split?: boolean;
  distribution_override?: string | null;
  plaid_account_id?: string | null;
  created_via?: string | null;
  is_transfer?: boolean;
};

// Categories that are fixed/recurring bills — excluded from "variable spending"
const FIXED_PATTERNS = [
  /mortgage/i,
  /\brent\b/i,
  /car.?payment/i,
  /auto.?loan/i,
  /vehicle.?loan/i,
  /student.?loan/i,
  /loan.?payment/i,
  /insurance/i,
  /\bhoa\b/i,
  /property.?tax/i,
];

function isFixed(category: string | null): boolean {
  if (!category || category === "NA") return false;
  return FIXED_PATTERNS.some((p) => p.test(category));
}

// Inter-account transfers, loan draws and loan payments are money moving
// between accounts Chris owns, not income or spending. One shared rule decides
// that (and what counts as income): lib/personal-income-transfer.ts.

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

/**
 * The Jamie row's drill-down: a "Loans" line and a "Gifts" line, each showing
 * its own subtotal and opening to its transactions. A part with nothing in the
 * period is left out.
 */
function jamieLoansAndGifts(
  loans: { amount: number; items: ExpandItem[] },
  gifts: { amount: number; items: ExpandItem[] },
): ExpandItem[] {
  const part = (label: string, p: { amount: number; items: ExpandItem[] }): ExpandItem[] =>
    p.items.length === 0 && Math.abs(p.amount) < 0.5
      ? []
      : [{ label, amount: fmtShort(p.amount), positive: p.amount < 0, children: p.items }];
  return [...part("Loans", loans), ...part("Gifts", gifts)];
}

// Magnitude of a display amount string ("$1,234.56") — used to sort child
// transaction rows largest-first without re-plumbing the raw numbers.
function amountMag(s: string) {
  const n = parseFloat(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// Fractional months covered by a date range, inclusive of both ends. Used to
// turn a period total into an average-per-month reading on the stat tiles.
// Returns 0 when the range is open-ended (e.g. "All Time") so callers can skip.
function monthsInRange(start: string | null, end: string | null): number {
  if (!start || !end) return 0;
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const days = (e.getTime() - s.getTime()) / 86_400_000 + 1; // inclusive
  return days > 0 ? days / 30.4375 : 0;
}

// Group a list of expense transactions by PARENT category (the part before
// the first ":", e.g. "Auto & Transport"). Each parent row expands to its
// sub-categories ("Gas & Fuel", "Parking"), and each of those expands to its
// transactions. A parent with no sub-categories at all expands straight to
// its transactions. Every parent gets its own row — no "Other" bucket, which
// used to hide small parents ("Health", "Utilities") one level down where they
// read like duplicates of the big ones above. Parents are sorted by total
// amount desc, then transaction count desc, so the biggest spend buckets
// appear first.
//
// Accepts mixed-sign lists (negative expenses + positive refunds): totals are
// signed sums (gross − refunds), and refund rows are tagged positive=true so
// the rendering shows them as "+$X" in emerald. This keeps the drill-down rows
// reconciling to the headline total (PR #XXXX fixed a mismatch where -$2,502
// net was shown alongside items summing to $5,447 gross).
function buildExpenseCategoryGroups(
  txs: Tx[],
  // Quicken/Simplifi transfer rows store the destination account name as their
  // category (e.g. category = "Barclays", "Capital One", "Jamie"). Those are
  // account names, not real spending buckets, so fold them into "Uncategorized"
  // instead of listing the account name as a category. Passing the detector in
  // keeps this module-level helper free of the component's data closures.
  isAccountNameCat?: (category: string | null) => boolean,
): (CategoryGroup & { totalRaw: number })[] {
  // Label for transactions filed on the bare parent ("Shopping") when the
  // same parent also has sub-categories ("Shopping:Electronics").
  const GENERAL_SUB = "General";
  const realCategory = (c: string | null) =>
    c && c !== "NA" && !isAccountNameCat?.(c) ? c : null;
  // parent → (sub-category or null for the bare parent) → txns
  const buckets = new Map<string, Map<string | null, Tx[]>>();
  for (const t of txs) {
    const cat = realCategory(t.category) ?? "Uncategorized";
    const colon = cat.indexOf(":");
    const parent = (colon === -1 ? cat : cat.slice(0, colon)).trim() || "Uncategorized";
    const sub = colon === -1 ? null : cat.slice(colon + 1).trim() || null;
    if (!buckets.has(parent)) buckets.set(parent, new Map());
    const subs = buckets.get(parent)!;
    if (!subs.has(sub)) subs.set(sub, []);
    subs.get(sub)!.push(t);
  }
  const fmtSigned = (n: number) => (n < 0 ? "-$" : "$") + fmt(Math.abs(n));
  // Category totals are spend-positive (amounts flipped), so only a bucket
  // that nets to a refund (total < 0) reads as money in.
  const sumSpend = (list: Tx[]) => list.reduce((s, x) => s + -x.amount, 0);
  const entries = Array.from(buckets.entries()).map(([category, subs]) => {
    const list = Array.from(subs.values()).flat();
    return { category, subs, list, count: list.length, total: sumSpend(list) };
  });
  entries.sort((a, b) => b.total - a.total || b.count - a.count);

  const toItems = (list: Tx[]): ExpandItem[] =>
    list
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .map((t) => ({
        label: (t.payee?.trim() || "Unknown").slice(0, 50),
        amount: "$" + fmt(Math.abs(t.amount)),
        positive: t.amount > 0,
        txId: t.id,
        date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        account: t.account,
        category: realCategory(t.category),
      }));

  // What a parent expands to: its sub-category rows (each expanding to its
  // transactions), or the transactions directly when the parent has no
  // sub-categories at all.
  const parentChildren = (e: (typeof entries)[number]): ExpandItem[] => {
    if (e.subs.size === 1 && e.subs.has(null)) return toItems(e.list);
    return Array.from(e.subs.entries())
      .map(([sub, list]) => ({ sub, list, total: sumSpend(list) }))
      .sort((a, b) => b.total - a.total || b.list.length - a.list.length)
      .map(({ sub, list, total }) => ({
        label: sub ?? GENERAL_SUB,
        amount: fmtSigned(total),
        positive: total < 0,
        tag: String(list.length),
        children: toItems(list),
      }));
  };

  return entries.map((e) => ({
    category: e.category,
    count: e.count,
    totalAmount: fmtSigned(e.total),
    totalRaw: e.total,
    items: parentChildren(e),
  }));
}

function monthKey(dateStr: string) {
  // Parse as local date to avoid UTC shift
  const [y, m] = dateStr.split("-").map(Number);
  return `${y}-${String(m).padStart(2, "0")}`;
}

function monthLabel(key: string) {
  const [, m] = key.split("-");
  return MONTH_LABEL[Number(m) - 1];
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function ymd(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

type DateRange = { start: string | null; end: string | null; label: string };

function computeDateRange(range: string, from?: string, to?: string): DateRange {
  const now = nowPacific();
  switch (range) {
    case "today": {
      const s = ymd(now);
      return { start: s, end: s, label: "Today" };
    }
    case "thisWeek": {
      const day = now.getDay();
      const diff = day === 0 ? -6 : 1 - day;
      const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
      return { start: ymd(weekStart), end: ymd(now), label: "This Week" };
    }
    case "last7Days": {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      return { start: ymd(d), end: ymd(now), label: "Last 7 Days" };
    }
    case "lastMonth": {
      const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lme = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: ymd(lm), end: ymd(lme), label: "Last Month" };
    }
    case "last30Days": {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      return { start: ymd(d), end: ymd(now), label: "Last 30 Days" };
    }
    case "currentQtr": {
      const qStart = now.getMonth() - (now.getMonth() % 3);
      const qEnd = qStart + 2;
      return {
        start: `${now.getFullYear()}-${pad2(qStart + 1)}-01`,
        end: `${now.getFullYear()}-${pad2(qEnd + 1)}-${pad2(new Date(now.getFullYear(), qEnd + 1, 0).getDate())}`,
        label: "Current QTR",
      };
    }
    case "currentYear":
    case "thisYear":
      return { start: `${now.getFullYear()}-01-01`, end: ymd(now), label: "Current Year" };
    case "lastYear":
      return {
        start: `${now.getFullYear() - 1}-01-01`,
        end: `${now.getFullYear() - 1}-12-31`,
        label: "Last Year",
      };
    case "allTime":
      return { start: null, end: ymd(now), label: "All Time" };
    case "custom":
      return {
        start: from ?? null,
        end: to ?? null,
        label: from && to ? `${from} – ${to}` : "Custom range",
      };
    default: // thisMonth
      return {
        start: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-01`,
        end: ymd(now),
        label: "This Month",
      };
  }
}

type SearchParams = { range?: string; from?: string; to?: string; openAlert?: string };

async function PersonalDashboard({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  // During the first 5 days of the month, default to last month (this month
  // has barely any activity yet). Explicit ?range= always wins.
  const defaultRange = nowPacific().getDate() <= 5 ? "lastMonth" : "thisMonth";
  const range = params.range ?? defaultRange;
  const dateRange = computeDateRange(range, params.from, params.to);

  // For multi-month periods, show an average-per-month reading under each
  // "At a Glance" value. Skip short ranges (day/week/single month) where a
  // monthly average adds nothing.
  const monthsElapsed = monthsInRange(dateRange.start, dateRange.end);
  const showAvgPerMonth = monthsElapsed >= 1.5;
  const perMonth = (total: number): string | undefined =>
    showAvgPerMonth ? `≈ ${fmtShort(total / monthsElapsed)}/mo` : undefined;

  const [person, topMode, globalSub, helocExcluded, severanceExcluded] = await Promise.all([
    getSelectedPerson(),
    getTopMode(),
    getGlobalSub(),
    getHelocFilter(),
    getSeveranceExcluded(),
  ]);
  const effectivePerson =
    topMode === "global" ? (globalSub === "business" ? "chris" : isPerson(globalSub) ? globalSub : person) : person;
  // The net-worth card is its own server component, so left alone it would
  // only start loading once this whole page had finished its own queries — a
  // second full wait stacked on the first, every time the app opens. Starting
  // it here runs it alongside everything below instead.
  preloadPersonalSummary(effectivePerson, dateRange.start, helocExcluded);
  // Tab routing for the legacy `usage` column (transactions on accounts
  // not yet tagged with an explicit owner). The owner-based filter is the
  // primary mechanism; this is the fallback.
  //   chris (CM) → Personal
  //   jamie      → Joint
  //   joint      → Personal + Joint
  //   lennon (LC) → Lennon Court
  //   combined   → Personal + Lennon Court + Joint
  //   all        → Personal + Lennon Court + Joint
  //   biz        → Business (global mode only)
  const usageFilter: string | string[] =
    effectivePerson === "lennon"
      ? "Lennon Court"
      : effectivePerson === "chris"
      ? "Personal"
      : effectivePerson === "jamie"
      ? "Joint"
      : effectivePerson === "combined"
      ? ["Personal", "Lennon Court", "Joint"]
      : effectivePerson === "all"
      ? ["Personal", "Lennon Court", "Joint"]
      : effectivePerson === "joint"
      ? ["Personal", "Joint"]
      : topMode === "global" && globalSub === "business"
      ? "Business"
      : topMode === "global" && globalSub === "joint"
      ? ["Personal", "Lennon Court", "Joint"]
      : "Personal";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  if (effectivePerson === "jamie") {
    const [{ data: jmDebtAccData }, { data: jmDebtHistData }] = await Promise.all([
      supabase.from("debt_accounts").select("id, name, balance, type").eq("scope", "jamie"),
      fetchAllRows((from, to) =>
        supabase.from("debt_history").select("account_id, interest_charged").eq("user_id", user.id)
          .order("date").order("id").range(from, to),
      ),
    ]);

    const jmAccounts = (jmDebtAccData ?? []).map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      balance: Number(r.balance ?? 0),
      type: String(r.type ?? ""),
    }));
    const jmAccountIds = new Set(jmAccounts.map((a) => a.id));

    const ccAccounts = jmAccounts.filter((a) => a.type === "credit_card");
    const ccDebt = ccAccounts.reduce((s, a) => s + a.balance, 0);
    const totalDebt = jmAccounts.reduce((s, a) => s + a.balance, 0);

    const interestByAccId = new Map<string, { name: string; total: number }>();
    for (const acc of jmAccounts) interestByAccId.set(acc.id, { name: acc.name, total: 0 });
    for (const h of (jmDebtHistData ?? [])) {
      const id = String(h.account_id ?? "");
      if (!jmAccountIds.has(id)) continue;
      const entry = interestByAccId.get(id);
      if (entry) entry.total += Number(h.interest_charged ?? 0);
    }
    const totalInterestPaid = [...interestByAccId.values()].reduce((s, e) => s + e.total, 0);

    const ccItems: ExpandItem[] = ccAccounts
      .sort((a, b) => b.balance - a.balance)
      .map((a) => ({ label: a.name, amount: fmtShort(a.balance) }));

    const debtItems: ExpandItem[] = jmAccounts
      .sort((a, b) => b.balance - a.balance)
      .map((a) => ({ label: a.name, amount: fmtShort(a.balance) }));

    const jmInterestItems: ExpandItem[] = [...interestByAccId.values()]
      .filter((e) => e.total > 0)
      .sort((a, b) => b.total - a.total)
      .map((e) => ({ label: e.name, amount: fmtShort(e.total), positive: false }));

    return (
      <div className="p-4 sm:p-6 space-y-5">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-faint">
              Personal · {dateRange.label}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground mt-0.5">
              Jamie
            </h1>
          </div>
          <span className="text-xs px-2 py-1 rounded-full bg-pos/10 text-pos font-semibold self-center">
            Viewing as Jamie
          </span>
        </div>
        <PersonalSummary person="jamie" sinceDate={dateRange.start} helocExcluded={helocExcluded} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ExpandableStatTile
            label="Credit Card Debt"
            value={ccDebt > 0 ? fmtShort(ccDebt) : "None"}
            sub="current balances"
            color="text-neg"
            items={ccItems}
            emptyText="No credit card accounts"
          />
          <ExpandableStatTile
            label="Total Debt"
            value={totalDebt > 0 ? fmtShort(totalDebt) : "None"}
            sub="cards + auto"
            color="text-foreground"
            items={debtItems}
            emptyText="No debt accounts"
          />
          <ExpandableStatTile
            label="Interest Paid"
            value={totalInterestPaid > 0 ? fmtShort(totalInterestPaid) : "$0"}
            sub="all time"
            color="text-neg"
            items={jmInterestItems}
            emptyText="No interest recorded"
          />
        </div>
      </div>
    );
  }

  // Recurring detection + annual fee alerts look at the last 13 months.
  const now = nowPacific();
  const windowStart = (() => {
    const d = new Date(now.getFullYear(), now.getMonth() - 13, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
  })();
  // The totals need the whole selected range, which for Last Year / All Time /
  // an older Custom range reaches past that window. null = no lower bound.
  // An older range also reaches back to Jan 1 (so a YTD interest snapshot can
  // be checked against its months) and 2 months (the chart's trend context).
  const fetchStart: string | null = (() => {
    if (dateRange.start == null) return null;
    if (dateRange.start >= windowStart) return windowStart;
    const d = new Date(Number(dateRange.start.slice(0, 4)), Number(dateRange.start.slice(5, 7)) - 3, 1);
    const twoBack = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
    const yearStart = `${dateRange.start.slice(0, 4)}-01-01`;
    return twoBack < yearStart ? twoBack : yearStart;
  })();

  // For the Lennon Court profile, account owner is the single source of truth
  // for scoping transactions (per lib/lc-isolation.ts). Resolve lennon account
  // IDs here so the txQuery can filter by plaid_account_id — which is reliable —
  // instead of usage, which is mislabeled on ~half of LC-account rows. This also
  // prevents non-LC transactions tagged usage='Lennon Court' from ever entering
  // the pipeline (they'd be dropped by keepForProfile anyway, but filtering at
  // query time is cleaner and avoids unnecessary processing).
  let lennonPlaidAccountIds: string[] = [];
  type AcctOwnerRow = { id: string | number; plaid_account_id?: string | null; owner: string | null; name?: string | null; custom_name?: string | null; scope?: string | null; type?: string | null; subtype?: string | null };
  let earlyAcctOwnerData: AcctOwnerRow[] | null = null;
  // P and Total need the LC account ids too: they must see every row Rental sees.
  const scopesByLcAccount = effectivePerson === "lennon" || effectivePerson === "combined" || effectivePerson === "all";
  if (scopesByLcAccount) {
    const { data: earlyRows } = await supabase
      .from("plaid_accounts")
      .select("id, plaid_account_id, owner, name, custom_name, scope, type, subtype")
      .eq("user_id", user.id);
    earlyAcctOwnerData = (earlyRows ?? []) as AcctOwnerRow[];
    lennonPlaidAccountIds = earlyAcctOwnerData
      .filter((a) => a.owner === "lennon")
      .map((a) => String(a.id));
  }

  // Built per page rather than once: PostgREST builders are single-use, and this
  // query matches far more than the 1,000 rows one response can carry, so it has
  // to be paged through with fetchAllRows (see lib/supabase/fetch-all.ts).
  const buildTxQuery = () => {
    let q = supabase
      .from("transactions")
      .select("id,date,account,payee,usage,category,exclusion,amount,is_split,distribution_override,plaid_account_id,created_via")
      .eq("exclusion", false)
      .eq("is_split_parent", false);
    if (fetchStart) q = q.gte("date", fetchStart);
    if (effectivePerson === "lennon" && lennonPlaidAccountIds.length > 0) {
      // Scope by account, not usage: captures ALL LC-account transactions
      // regardless of usage tag, and excludes non-LC transactions even if tagged
      // 'Lennon Court'. lcScopeOr also keeps unlinked rows that carry an LC
      // account label — without that arm the Berkshire HELOC split children
      // (no plaid_account_id, usage='Split') never reach keepForProfile and the
      // whole $1,873.47 payment vanishes from the Rental dashboard.
      q = q.or(lcScopeOr(lennonPlaidAccountIds));
    } else if ((effectivePerson === "combined" || effectivePerson === "all") && lennonPlaidAccountIds.length > 0) {
      // Usage OR the Rental tab's account scope: the Berkshire HELOC split
      // children carry usage='Split', so a usage-only filter left P and Total
      // with less mortgage cost than Rental alone.
      q = q.or(`usage.in.(Personal,"Lennon Court",Joint),${lcScopeOr(lennonPlaidAccountIds)}`);
    } else if (Array.isArray(usageFilter)) {
      q = q.in("usage", usageFilter);
    } else if (usageFilter !== null) {
      q = q.eq("usage", usageFilter);
    }
    return q;
  };

  // Personal-only copy: no business side, so no Boxing RX cards.
  const showBizCards = false as boolean;

  // Money out of the business books in the selected range (+35 days, the same
  // grace the fixed-loan check below gives a payment made in arrears). SoFi is
  // Chris's personal loan but the business checking pays it, so a search of
  // personal rows finds no payment and its interest estimate read "accrued"
  // (no cash paid) every month. Used only to relabel that estimate — never to
  // add or remove dollars.
  const bizLoanPaymentsPromise: Promise<Array<{ id: string; date: string; name: string | null; signed_amount: number }>> =
    showBizCards && dateRange.start && dateRange.end
      ? fetchAllRows((from, to) =>
          supabase
            .from("business_transactions")
            .select("id, date, name, signed_amount")
            .eq("user_id", user.id)
            .lt("signed_amount", 0)
            .gte("date", dateRange.start!)
            .lte("date", ymd(new Date(new Date(dateRange.end! + "T00:00:00").getTime() + 35 * 86400000)))
            .order("date")
            .order("id")
            .range(from, to),
        ).then((r) => (r.error ? [] : (r.data as Array<{ id: string; date: string; name: string | null; signed_amount: number }>)))
      : Promise.resolve([]);

  // Private loans are not filtered by usage — query separately, all time
  // Business card queries run in parallel when viewing as Chris
  const bizQueriesPromise = showBizCards
    ? Promise.all([
        supabase
          .from("debt_accounts")
          .select("id, name, balance, secured_by")
          .eq("scope", "business")
          // `is_active` has never existed on this table, so PostgREST rejected
          // the whole query and the Boxing RX debt card rendered $0 with no
          // error anywhere. Closed accounts are marked with `closed_at`, the
          // same filter /business/debt uses.
          .is("closed_at", null),
        fetchAllRows((from, to) =>
          supabase
            .from("debt_history")
            .select("account_id, date, balance, interest_charged, note")
            .eq("user_id", user.id)
            .order("date")
            .order("id")
            .range(from, to),
        ),
        supabase
          .from("business_transaction_lines")
          // `business_transaction_lines` has no `date`, `name` or `tx_id` column
          // — the date and payee live on the parent `business_transactions`
          // row, and the FK is `transaction_id`. Selecting the columns that
          // don't exist made PostgREST reject the whole query, so `data` came
          // back null and the contributions card rendered $0 with no error
          // anywhere (same failure mode as the `is_active` bug above).
          .select(
            "account_path, credit, debit, memo, transaction_id, business_transactions!inner(date, name)",
          )
          .eq("user_id", user.id)
          .eq("classification", "equity")
          .or(
            "account_path.ilike.%contribution%,account_path.ilike.%capital%",
          )
          .order("id", { ascending: true }),
        loadLedgerBusinessDebtBalances(supabase, user.id),
        loadDueToChris(supabase, user.id),
      ])
    : Promise.resolve(null);

  const personalDebtScopes = scopesForPerson(effectivePerson as "chris" | "joint" | "lennon" | "combined" | "all");

  // These three are independent of each other and of everything computed below,
  // so they run as one round of round trips instead of four in a row. Awaited
  // one-by-one they added four full Supabase latencies to every render of a
  // page that is already the heaviest in the app — and this page re-renders on
  // the server for every filter change, so the cost was paid on each one.
  //
  // They don't depend on the transactions either, so they start here and are
  // awaited at the bottom: they used to begin only after the main queries had
  // all come back, which put one more full wait on every open of the app.
  const sideDataPromise = Promise.all([
    // Categories list for the Quick-Add Cash button in the header.
    loadAllPersonalCategories(supabase, user.id),
    // Business accounts a personal row can be sent to, for the "→ Biz"
    // action on the Uncategorized alert card.
    getBusinessCategories(),
    // Headroom left on the cards and lines in this tab's scope.
    getPersonalAvailableCredit(
      supabase,
      user.id,
      personalDebtScopes,
      // Lennon Court debts are encoded as section='Lennon Court' rather than
      // scope='lennon' (the CHECK constraint predates the scope), so the
      // LC-inclusive tabs have to OR that section in — same as PersonalSummary.
      effectivePerson === "lennon" ||
        effectivePerson === "combined" ||
        effectivePerson === "all" ||
        effectivePerson === "joint",
    ),
  ]);
  // Awaited at the bottom; this keeps a failure from surfacing as an
  // unhandled rejection if the page throws before it gets there.
  sideDataPromise.catch(() => {});

  // The latest FICO score and how it moved, for the small figure on the Debt
  // Added card. Chris's score on every tab but Jamie's (hers returns early above).
  const ficoPromise = Promise.resolve(
    supabase
      .from("fico_history")
      .select("date, score")
      .eq("user_id", user.id)
      .eq("person", "chris")
      .order("date", { ascending: false })
      .limit(100),
  ).then(({ data }) => ficoTrend((data ?? []) as { date: string; score: number }[], ymd(now)), () => null);

  // Alerts Chris has dismissed with the × (keys "alert:<kind>:<id>").
  const dismissedAlertsPromise = Promise.resolve(
    supabase
      .from("recurring_exclusions")
      .select("recurring_key")
      .eq("user_id", user.id)
      .like("recurring_key", "alert:%"),
  ).then(
    ({ data }) => new Set((data ?? []).map((r) => String(r.recurring_key))),
    () => new Set<string>(),
  );

  // For CM and combined views, also pull positive deposits from Joint and
  // Lennon Court usages so we can detect "split paychecks" — same-day
  // same-payee deposits across multiple accounts (e.g., Chris's paycheck
  // partly to Personal 5788, partly to Joint Household, partly to LC).
  // Matching happens in JS once `isIncomeCategory` and the anchor set are
  // known. For combined view the LC half already comes through `txQuery`
  // (usage includes "Lennon Court"); fetching it again is harmless because
  // we dedupe by id.
  const splitPaycheckDepositsQuery =
    effectivePerson === "chris" || effectivePerson === "combined"
      ? fetchAllRows((from, to) =>
          supabase
            .from("transactions")
            .select("id,date,account,payee,usage,category,exclusion,amount,is_split,distribution_override,plaid_account_id")
            .eq("exclusion", false)
            .eq("is_split_parent", false)
            .in("usage", ["Joint", "Lennon Court"])
            .gt("amount", 0)
            .gte("date", fetchStart ?? "1900-01-01")
            .order("date", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        )
      : Promise.resolve({ data: null, error: null });

  // Excluded transactions, pulled FOR RECURRING-DETECTION ONLY. After a
  // Plaid item is re-linked (account renamed, e.g. "Personal - 5788" →
  // "Personal 5788"), the old transactions are typically marked
  // `exclusion=true` to avoid double-counting against the new account's
  // copies. But the new account often doesn't backfill the full history —
  // sometimes only the most recent month or two — so the only record of
  // older recurring occurrences lives in the excluded rows. Without these,
  // a biweekly paycheck with 4 of its last 5 occurrences in the excluded
  // pool collapses to 1-2 detectable occurrences and stops projecting
  // (the May 22 paycheck silently disappeared from the Personal overview
  // for this reason). Mirror the same usage filter as `txQuery` so we
  // don't pull other people's history.
  const buildExcludedTxQuery = () => {
    let q = supabase
      .from("transactions")
      .select("id,date,account,payee,usage,category,exclusion,amount,is_split,distribution_override,plaid_account_id")
      .eq("exclusion", true)
      .eq("is_split_parent", false)
      .gte("date", windowStart);
    if (effectivePerson === "lennon" && lennonPlaidAccountIds.length > 0) {
      q = q.or(lcScopeOr(lennonPlaidAccountIds));
    } else if (Array.isArray(usageFilter)) {
      q = q.in("usage", usageFilter);
    } else if (usageFilter !== null) {
      q = q.eq("usage", usageFilter);
    }
    return q;
  };

  // Account ownership is the single source of truth for routing transactions
  // to a profile. The Lennon Court bank account(s) carry owner='lennon';
  // anything posted there belongs to LC and must NOT appear under CM/JM/Joint/P
  // (only under LC and Combined). For lennon this was already fetched above;
  // for all other profiles it runs in parallel with the main fetch below.
  const acctOwnerPromise = earlyAcctOwnerData
    ? null
    : supabase.from("plaid_accounts").select("id, plaid_account_id, owner, name, custom_name, scope, type, subtype").eq("user_id", user.id);

  const [[{ data: txData }, { data: loanTxDataRaw }, { data: splitChildHashData }, sentToBizHashData], bizData, [{ data: debtAccData }, { data: debtHistData }, debtPayoffRows], { data: beaconTxData }, { data: chrisOverrideTxData }, { data: incomeCatData }, { data: splitDepositDataAll }, { data: excludedTxData }] = await Promise.all([
    Promise.all([
      // `id` breaks date ties so paging can't drop or duplicate a row.
      // Always several pages (13 months of every account), so skip the
      // lone first-page probe and fetch 4-wide from the start.
      fetchAllRows((from, to) =>
        buildTxQuery()
          .order("date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
        { expectMany: true },
      ),
      fetchAllRows((from, to) =>
        supabase
          .from("transactions")
          .select("id,date,account,payee,category,amount")
          // Mirror the main txQuery: never count excluded rows in loan/contribution
          // totals. Without this, an `exclusion=true` row (e.g. a refunded Google
          // charge mis-tagged Private Loans:Boxing RX) inflates the BoxingRX
          // contributions total and any Private Loans card, so the headline no
          // longer matches the sum of real transactions in the drill-down.
          .eq("exclusion", false)
          .like("category", "Private Loans:%")
          .order("date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
      // Split-children source_hashes encode the parent id (`split:<parentId>:<uuid>`).
      // Used below to defensively exclude parents whose is_split_parent/exclusion
      // flags didn't get set (e.g. flag-update failure, later un-exclude toggle,
      // re-import), so their full amount doesn't double-count alongside the
      // children's split amounts. Already past 1,000 rows in production, so a
      // truncated read here silently let split parents double-count.
      fetchAllRows((from, to) =>
        supabase
          .from("transactions")
          .select("source_hash")
          .like("source_hash", "split:%")
          .order("source_hash", { ascending: true })
          .range(from, to),
        { expectMany: true },
      ),
      // Personal rows "sent to Business" (→ B swipe). The mirror business
      // entry's source_hash encodes the personal tx id (`personal-to-biz:<id>`).
      // The mirror — not the category string — is the source of truth: the
      // personal row's category can be edited after the send, but the row is
      // still a business expense and must land in the BoxingRX bucket.
      fetchAllRows((from, to) =>
        supabase
          .from("business_transactions")
          .select("source_hash")
          .eq("user_id", user.id)
          .like("source_hash", "personal-to-biz:%")
          .order("source_hash", { ascending: true })
          .range(from, to),
      ).then((r) => (r.error ? [] : r.data)),
    ]),
    bizQueriesPromise,
    Promise.all([
      // Tab routing for debt_accounts. Each row carries `scope`
      // (chris/jamie/joint/business) plus an optional `section='Lennon Court'`
      // marker — used for LC debts until the CHECK constraint accepts
      // scope='lennon' directly. Each tab folds these two signals together:
      //
      //   LC      → scope='lennon' OR section='Lennon Court'
      //   P       → scope IN ('chris','lennon','joint') OR section='Lennon Court'
      //   Joint   → scope IN ('chris','jamie','lennon','joint') OR section='Lennon Court'
      //   CM, JM  → scope IN (...) AND section IS NULL/non-LC (LC items don't bleed in)
      //
      // Personal-paid business-purpose loans (SoFi, Kinecta) stay under
      // scope='chris' with section='Personal Loans (Business Use)' so they
      // surface on Chris's personal tabs naturally — they never live under
      // scope='business' even when the proceeds funded BoxingRX.
      effectivePerson === "lennon"
        ? supabase
            .from("debt_accounts")
            .select("id, name, balance, section, type, interest_rate, scope, opened_date, plaid_account_id, updated_at, excluded_from_debt_added, min_monthly_payment")
            .or("scope.eq.lennon,section.eq.Lennon Court")
        : effectivePerson === "combined" || effectivePerson === "joint" || effectivePerson === "all"
        ? supabase
            .from("debt_accounts")
            .select("id, name, balance, section, type, interest_rate, scope, opened_date, plaid_account_id, updated_at, excluded_from_debt_added, min_monthly_payment")
            .or(
              `scope.in.(${personalDebtScopes.join(",")}),section.eq.Lennon Court`,
            )
        : supabase
            .from("debt_accounts")
            .select("id, name, balance, section, type, interest_rate, scope, opened_date, plaid_account_id, updated_at, excluded_from_debt_added, min_monthly_payment")
            .in("scope", personalDebtScopes)
            .or("section.is.null,section.neq.Lennon Court"),
      fetchAllRows((from, to) =>
        supabase
          .from("debt_history")
          .select("account_id, date, balance, payment_made, interest_charged, note")
          .eq("user_id", user.id)
          .order("date")
          .order("id")
          .range(from, to),
      ),
      loadDebtPayoffs(supabase, user.id),
    ]),
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("id, date, payee, amount")
        .eq("usage", "Lennon Court")
        .ilike("payee", "%BEACON%")
        .eq("exclusion", false)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    (effectivePerson === "chris" || effectivePerson === "combined" || effectivePerson === "joint" || effectivePerson === "all")
      ? fetchAllRows((from, to) =>
          supabase
            .from("transactions")
            .select("id,date,account,payee,usage,category,exclusion,amount,is_split,distribution_override,plaid_account_id,created_via")
            .eq("is_split_parent", false)
            .eq("distribution_override", "chris")
            .gt("amount", 0)
            .gte("date", fetchStart ?? "1900-01-01")
            .order("date", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        )
      : Promise.resolve({ data: null, error: null }),
      // ↑ Pulls every positive transaction the user has explicitly tagged as
      // "this belongs to Chris" regardless of usage or exclusion. Previously
      // this required usage='Lennon Court' AND exclusion=false, which meant
      // the user's chris-override on Joint Household paycheck components
      // (excl=true so they don't double-count in the Joint view) was
      // silently ignored. Result: paychecks like the 5/8 Comerica $450 Joint
      // Household component never showed up in CM's income totals even
      // though they were explicitly attributed to Chris. Runs for Joint and
      // Total too: those views can see chris-owned rows (see makeLcFilter),
      // so without this fetch the excluded $450 Joint legs and the $200 LC
      // legs of a split paycheck vanish from their Income tiles (June 2026
      // showed $3,787 instead of $5,087). Same-id copies arriving via the
      // main usage query are collapsed by the dup-key dedup below.
    supabase
      .from("income_categories")
      .select("name")
      .eq("user_id", user.id),
    splitPaycheckDepositsQuery,
    fetchAllRows((from, to) =>
      buildExcludedTxQuery()
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
      { expectMany: true },
    ),
  ]);

  // Joint/LC legs of a split paycheck. With the "S" switch on, a severance leg
  // must not sneak back in through the split-paycheck merge below.
  const splitDepositData = severanceExcluded && splitDepositDataAll ? dropSeverance(splitDepositDataAll) : splitDepositDataAll;

  // Personal tx ids that have a business-side mirror (were "sent to Business").
  const sentToBusinessTxIds = new Set(
    ((sentToBizHashData ?? []) as Array<{ source_hash: string | null }>)
      .map((r) => (r.source_hash ?? "").replace("personal-to-biz:", ""))
      .filter(Boolean),
  );

  // Process Boxing RX cards data
  let bizDebtAccounts: BizDebtAccountRow[] = [];
  let bizDebtTrend: ReturnType<typeof buildMonthlyTrend> = [];
  let bizDebtTotal = 0;
  let contribTrend: ContribPoint[] = [];
  const contribTxns: ContribTxn[] = [];
  let contribTotal = 0;
  // Live net still owed to Chris. 0 when the Boxing RX cards are hidden — the
  // card prop falls back to the last known good figure rather than showing $0.
  let dueToChrisNet = 0;
  // Hoisted so the personal-card-charge merge (below, after filteredTxs) can add to it
  const byMonth = new Map<string, number>();
  // Hoisted so the ledger-derived history can be fetched alongside the
  // business-account transactions below instead of ahead of them.
  let bizIds = new Set<string>();
  let bizTrendRows: Array<{ account_id: string; date: string; balance: number | null; interest_charged: number; note: string | null }> = [];
  let ledgerHistPromise: ReturnType<typeof loadLedgerBusinessDebtHistory> | null = null;

  if (bizData) {
    const [bizRes, histRes, contribRes, ledgerBalances, dueToChris] = bizData;

    dueToChrisNet = dueToChris.net;
    // AmPac and PACE carry hand-typed balances that go stale; the ledger has
    // the live figure. Write it back so readers that don't apply this override
    // themselves converge too.
    void syncLedgerBackedBusinessDebts(supabase, user.id, ledgerBalances);

    bizDebtAccounts = applyLedgerBusinessDebtBalances(
      ((bizRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        name: String(r.name ?? ""),
        balance: Number(r.balance ?? 0),
        secured_by: isDebtSecuredBy(String(r.secured_by ?? "")) ? (r.secured_by as BizDebtAccountRow["secured_by"]) : null,
      })),
      ledgerBalances,
    );
    bizDebtTotal = bizDebtAccounts.reduce((s, a) => s + a.balance, 0);

    bizIds = new Set(bizDebtAccounts.map((a) => a.id));
    bizTrendRows = (
      (histRes.data ?? []) as Array<Record<string, unknown>>
    )
      .filter((h) => bizIds.has(String(h.account_id)))
      .map((h) => ({
        account_id: String(h.account_id),
        date: String(h.date),
        balance: h.balance === null ? null : Number(h.balance),
        interest_charged: Number(h.interest_charged ?? 0),
        note: h.note as string | null,
      }));
    // AmPac and PACE have never had a `debt_history` row, so the chart summed
    // 3 of the 5 business debts and topped out at $25,271 under a $50,795
    // headline. Their ledger lines replay the real amortization curve, which
    // lands exactly on the balances the headline already uses.
    ledgerHistPromise = loadLedgerBusinessDebtHistory(
      supabase,
      user.id,
      bizDebtAccounts,
      (histRes.data ?? []) as Array<{ account_id: unknown; date: unknown }>,
    );

    const vehicleRegex = /vehicle|auto|car/i;
    const seenTxIds = new Set<string>();

    for (const l of (
      (contribRes.data ?? []) as Array<Record<string, unknown>>
    )) {
      const accountPath = String(l.account_path ?? "");
      if (vehicleRegex.test(accountPath)) continue;
      const amount = Number(l.credit ?? 0) - Number(l.debit ?? 0);
      if (amount <= 0) continue;

      // The embed is a to-one FK, so PostgREST returns an object; older
      // PostgREST versions hand back a one-element array for the same shape.
      const parent = l.business_transactions as
        | { date?: string; name?: string | null }
        | { date?: string; name?: string | null }[]
        | null;
      const parentRow = Array.isArray(parent) ? parent[0] : parent;
      const date = String(parentRow?.date ?? "");
      const month = date.slice(0, 7);
      if (month.length < 7) continue;
      byMonth.set(month, (byMonth.get(month) ?? 0) + amount);

      const txId = String(l.transaction_id ?? "");
      if (!seenTxIds.has(txId)) {
        seenTxIds.add(txId);
        contribTxns.push({
          date,
          name:
            (parentRow?.name as string | null) ??
            (l.memo as string | null) ??
            null,
          amount,
          href: `/business/transactions/${txId}`,
        });
      }
    }

    const monthNames = [
      "Jan","Feb","Mar","Apr","May","Jun",
      "Jul","Aug","Sep","Oct","Nov","Dec",
    ];
    const sortedMonths = [...byMonth.keys()].sort();
    let cumulative = 0;
    contribTrend = sortedMonths.map((m) => {
      const [yr, mo] = m.split("-");
      const label = `${monthNames[Number(mo) - 1]} '${yr.slice(2)}`;
      const amount = byMonth.get(m) ?? 0;
      cumulative += amount;
      return { month: m, label, amount, cumulative };
    });
    contribTotal = cumulative;
  }

  // ── Business-account transactions (independent of usage filter).
  // The personal page's main txQuery is scoped to `usage='Personal'` (etc.),
  // so transactions that actually posted to business cards/loans never appear
  // unless we fetch them separately. Used to build the Business Spending card
  // strictly from business-account activity, and to exclude business-account
  // transactions from Personal Spending (mixed-use account cleanup).
  const bizAccountNamesArr = bizDebtAccounts
    .map((a) => a.name)
    .filter((n): n is string => !!n && n.trim().length > 0);
  const bizAccountNamesLower = new Set<string>(
    bizAccountNamesArr.map((n) => n.toLowerCase().trim()),
  );
  const bizTxNameList = bizAccountNamesArr
    .map((n) => `"${n.replace(/"/g, '\\"')}"`)
    .join(",");
  const [{ data: bizTxRaw }, ledgerHistRows, bizLoanPayments, bizPaidLoanInterest] = await Promise.all([
    showBizCards && bizAccountNamesArr.length > 0
      ? fetchAllRows((from, to) =>
          supabase
            .from("transactions")
            .select(
              "id,date,account,payee,usage,category,exclusion,amount,is_split,distribution_override",
            )
            .eq("exclusion", false)
            .eq("is_split_parent", false)
            .or(`account.in.(${bizTxNameList})`)
            .gte("date", fetchStart ?? "1900-01-01")
            .order("date", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        )
      : Promise.resolve({ data: null }),
    ledgerHistPromise ?? Promise.resolve([]),
    bizLoanPaymentsPromise,
    loadBusinessPaidLoanInterest(supabase, user.id),
  ]);
  if (ledgerHistPromise) {
    bizTrendRows.push(...ledgerHistRows);
    bizDebtTrend = buildMonthlyTrend(bizTrendRows, bizIds);
  }
  let bizTxData: Tx[] = ((bizTxRaw ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    date: String(r.date),
    account: String(r.account ?? ""),
    payee: (r.payee as string | null) ?? null,
    usage: (r.usage as string | null) ?? null,
    category: (r.category as string | null) ?? null,
    exclusion: Boolean(r.exclusion),
    amount: Number(r.amount ?? 0),
    is_split: r.is_split ? Boolean(r.is_split) : undefined,
    distribution_override: (r.distribution_override as string | null) ?? null,
  }));

  // Derive the set of transaction IDs that have been split into children.
  // (Applied to bizTxData below as well.)
  // Children rows carry source_hash='split:<parentId>:<uuid>'. Any txn in
  // allTxs whose id appears here is a parent that should be excluded so its
  // full amount doesn't show alongside its children's split portions.
  const splitParentIds = new Set<string>();
  for (const r of (splitChildHashData ?? []) as Array<{ source_hash: string | null }>) {
    const hash = r.source_hash ?? "";
    if (!hash.startsWith("split:")) continue;
    const parentId = hash.split(":")[1];
    if (parentId) splitParentIds.add(parentId);
  }

  // ── Lennon Court isolation by ACCOUNT OWNER (single source of truth) ───────
  // LC-owned rows only surface under LC and Combined; jamie-owned rows only
  // under JM/Joint/Combined (unless overridden to chris); see lib/lc-isolation.
  // keepForProfile(t) → false drops an LC row that doesn't belong to this profile.
  // For lennon, earlyAcctOwnerData was already fetched above; for other profiles
  // acctOwnerPromise ran in parallel with the main block and is resolved now.
  const acctOwnerRows: AcctOwnerRow[] =
    earlyAcctOwnerData ?? ((await acctOwnerPromise!).data as AcctOwnerRow[] ?? []);
  const keepForProfile = makeLcFilter(acctOwnerRows, effectivePerson);

  // Business-scoped Plaid account NAMES (e.g. "Montier Martial Arts ••••4192").
  // "Move to Personal" mirrors of business-feed rows carry the business
  // account's label but no plaid_account_id, so scope must be matched by name.
  // Used to keep business-account cash (the gym paying its own bills) out of
  // personal cash-out components.
  const bizScopedAcctNamesLower = new Set<string>(
    acctOwnerRows
      .filter((a) => a.scope === "business")
      .flatMap((a) => [a.name, a.custom_name])
      .filter((n): n is string => !!n && n.trim().length > 0)
      .map((n) => n.toLowerCase().trim()),
  );

  // Positive rows sitting ON a no-feed loan account (e.g. "+$1,163.04
  // Principal Reduction" on "SoFi Personal Loan" / "Chase Auto Account") are
  // loan-balance bookkeeping, not cash flow — the actual cash leg lives on the
  // checking/business side. Left in, they get netted against spending as
  // "refunds" and show up as confusing green rows in the drill-down.
  //
  // Installment-loan Plaid accounts count too: "SoFi Loan (Original)" has no
  // debt_accounts row, so its principal reductions — and the $50,122 refinance
  // payoff — read as the gym paying Chris back.
  const loanBookkeepingAcctNames = new Set<string>(
    [
      ...((debtAccData ?? []) as Array<{ name?: string | null; type?: string | null }>)
        .filter((a) => a.type === "personal_loan" || a.type === "auto_loan" || a.type === "mortgage")
        .map((a) => a.name),
      ...acctOwnerRows
        .filter((a) => a.type === "loan" && a.subtype !== "line of credit")
        .flatMap((a) => [a.name, a.custom_name]),
    ]
      .map((n) => (n ?? "").toLowerCase().trim())
      .filter(Boolean),
  );
  const isLoanBookkeepingRow = (t: { amount: number; account: string | null }) =>
    t.amount > 0 && loanBookkeepingAcctNames.has((t.account ?? "").toLowerCase().trim());
  const loanTxData = (loanTxDataRaw ?? []).filter((r) => !isLoanBookkeepingRow({ amount: Number(r.amount), account: r.account }));

  // Interest-tracking accounts (Jamie's Taycan loan today) store their rows
  // POSITIVE on purpose, so the account balance reads as a running
  // "interest paid to date" total. Every income/spending loop below buckets by
  // sign, so a positive row was read as an expense REFUND and quietly cut
  // spending by the interest amount — $3.7k of it in 2026. Interest paid is
  // money out; normalise the sign once here rather than in five loops.
  // /global does the same thing (isInterestPaidRow).
  const interestTrackingAcctIds = new Set(
    acctOwnerRows
      .filter((a) => a.type === "other" && a.subtype === "interest_tracking")
      .map((a) => String(a.id)),
  );
  const asInterestPaid = (t: Tx): Tx =>
    t.plaid_account_id != null && interestTrackingAcctIds.has(String(t.plaid_account_id)) && t.amount > 0
      ? { ...t, amount: -t.amount }
      : t;

  const allTxsRaw: Tx[] = [
    ...(txData ?? []).map((r) => ({ ...r, amount: Number(r.amount) })),
    ...(chrisOverrideTxData ?? []).map((r) => ({ ...r, amount: Number(r.amount) })),
  ]
    .filter((t) => !splitParentIds.has(String((t as { id?: string }).id ?? "")))
    .filter((t) => !isLoanBookkeepingRow(t))
    .filter(keepForProfile)
    .map(asInterestPaid);

  // Dedup positive same-day same-payee same-amount deposits — these are the
  // same physical paycheck recorded on two account names (e.g., "Joint
  // Household" from the current BOA Plaid item and "Joint - 6138" from a
  // prior CSV import / re-linked item). Without this, when both copies get
  // tagged distribution_override='chris' to surface Chris's share of the
  // joint paycheck on CM, the chrisOverrideTxQuery pulls both and the
  // income tile shows double. First occurrence wins.
  const seenIncomeDupKeys = new Set<string>();
  const allTxs: Tx[] = [];
  // Severance in the selected period for this tab, tallied after the dedup so
  // a copy can't count twice. With the "S" switch on (lib/severance.ts) the
  // rows go no further, so every figure downstream recomputes without them.
  let severanceInPeriod = 0;
  for (const t of allTxsRaw) {
    if (t.amount > 0) {
      const payeeKey = normalizePayee(t.payee ?? "");
      if (payeeKey) {
        const cents = Math.round(t.amount * 100);
        const dupKey = `${t.date}|${payeeKey}|${cents}`;
        if (seenIncomeDupKeys.has(dupKey)) continue;
        seenIncomeDupKeys.add(dupKey);
      }
    }
    if (isSeveranceRow(t)) {
      if ((!dateRange.start || t.date >= dateRange.start) && (!dateRange.end || t.date <= dateRange.end)) {
        severanceInPeriod += t.amount;
      }
      if (severanceExcluded) continue;
    }
    allTxs.push(t);
  }

  bizTxData = bizTxData.filter((t) => !splitParentIds.has(t.id));

  // Explicit income categories from DB; pattern matching is the fallback for
  // categories not in the table.
  const explicitIncomeCats = new Set((incomeCatData ?? []).map((r) => r.name as string));
  // Shared with Reports and lib/personal-totals.ts (lib/personal-income-transfer.ts).
  const isIncomeCategory = makeIsIncomeCategory(explicitIncomeCats);

  // In Quicken/Simplifi exports, inter-account transfers have the destination
  // account name as their category (e.g. category = "Barclays View Mastercard").
  // Build a set of all account names so we can detect these transfers even when
  // the transaction has no plaid_account_id link.
  // Normalize an account name / category for matching: lowercase, strip
  // ®/™, drop masked card numbers (••••1234), remove remaining punctuation,
  // collapse whitespace. This makes "Citi Double Cash® Card" (stored account)
  // match the payment category "Citi Double Cash Card" (no ®) so a credit-card
  // payment isn't miscounted as variable spending.
  const normAccName = (s: string) =>
    s
      .toLowerCase()
      .replace(/[®™]/g, "")
      .replace(/\s*[•·*]+\d{4}\s*$/g, "")
      .replace(/[^a-z0-9\s]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const txAccountNames = new Set<string>();
  const addAcctName = (raw: string | null | undefined) => {
    const n = normAccName(raw ?? "");
    if (n) txAccountNames.add(n);
  };
  for (const t of [...allTxs, ...bizTxData]) addAcctName(t.account);
  // Seed with EVERY plaid account name (all profiles), not just the ones with
  // in-scope activity. Without this, a scoped profile (e.g. Lennon Court) only
  // knows its own account names, so a transfer OUT to another of the user's
  // accounts — whose category is that account's name, e.g. "BOA Personal 5788"
  // — isn't recognized as a transfer and leaks in as rental spending.
  for (const r of acctOwnerRows) {
    addAcctName(r.name);
    addAcctName(r.custom_name);
  }
  // Seed with canonical business-account names so transfers to business
  // cards/loans are detected even when those accounts have no recent activity.
  for (const n of bizAccountNamesLower) addAcctName(n);
  // Seed with personal debt / credit-card account names too (Citi, Barclays,
  // etc.). Previously only business names were seeded, so a payment to a
  // personal card with no recent transactions in the window leaked through as
  // "Top Variable Spending". debtAccData is already loaded above.
  for (const r of (debtAccData ?? []) as Array<{ name?: string | null }>) {
    addAcctName(r.name);
  }
  const isAccountNameCategory = (category: string | null) => {
    if (category == null) return false;
    const cat = normAccName(category);
    if (!cat) return false;
    if (txAccountNames.has(cat)) return true;
    // Tolerate length differences between the stored account name and the
    // category Plaid/Quicken used (e.g. "American Express Platinum Card®" vs
    // "Platinum Card®"): match if either fully contains the other. Both sides
    // are length-guarded so a short category ("Gas") can't match inside a long
    // card name.
    for (const name of txAccountNames) {
      if (name.length >= 6 && cat.includes(name)) return true;
      if (cat.length >= 6 && name.includes(cat)) return true;
    }
    return false;
  };
  // Accounts Plaid reports as credit cards — a positive amount landing here is
  // a payment against the balance, never income, even when Plaid mis-tags the
  // category as "Income" (e.g. a $4,000 "Payment Received" on Barclays).
  const creditCardAccountIds = new Set<string>(
    acctOwnerRows.filter((a) => isCreditCardAccountType(a.type, a.subtype)).map((a) => String(a.id)),
  );
  // Interest stays a cost even when its category names the loan it paid; a
  // positive amount on a card is a payment, never income. One shared rule with
  // Reports and lib/personal-totals.ts (lib/personal-income-transfer.ts).
  const isAnyTransfer: (t: Tx) => boolean = makeIsPersonalTransfer({
    isIncomeCategory,
    isAccountNameCategory,
    creditCardPlaidAccountIds: creditCardAccountIds,
  });

  // Split-paycheck attribution: when a paycheck is direct-deposited across
  // multiple accounts on the same day, the splits land under different
  // `usage` values (Personal / Joint / Lennon Court) and would otherwise be
  // invisible to the primary holder's income view. Match the off-usage
  // positive deposits to the holder's own Personal income transactions by
  // (date, normalized payee) and pull them in so the full paycheck shows
  // up in CM's income totals and the income drill-down.
  if (
    splitDepositData &&
    splitDepositData.length > 0 &&
    (effectivePerson === "chris" || effectivePerson === "combined")
  ) {
    // Anchors: CM's own Personal-usage positive income transactions
    const anchorCategoryByKey = new Map<string, string | null>();
    const existingIds = new Set<string>();
    for (const t of allTxs) {
      existingIds.add(String((t as { id?: string }).id ?? ""));
      if (t.amount <= 0) continue;
      if ((t.usage ?? "") !== "Personal") continue;
      if (t.distribution_override === "exclude") continue;
      if (isAnyTransfer(t)) continue;
      if (!isIncomeCategory(t.category)) continue;
      const payeeKey = normalizePayee(t.payee ?? "");
      if (!payeeKey) continue;
      const k = `${t.date}|${payeeKey}`;
      if (!anchorCategoryByKey.has(k)) anchorCategoryByKey.set(k, t.category ?? null);
    }
    for (const r of splitDepositData) {
      const id = String(r.id ?? "");
      if (existingIds.has(id)) continue;
      // LC-owned deposits must not leak into CM here either — same owner-based
      // rule as allTxs. A distribution_override='chris' row is reassigned to
      // Chris and passes through (handled inside keepForProfile).
      if (!keepForProfile(r as unknown as Tx)) continue;
      const payeeKey = normalizePayee((r.payee as string | null) ?? "");
      if (!payeeKey) continue;
      const k = `${r.date}|${payeeKey}`;
      const anchorCat = anchorCategoryByKey.get(k);
      if (anchorCat === undefined) continue;
      // Rewrite the category to the anchor's so the deposit groups under
      // the same line in the income drill-down (e.g., "Personal Income:Paycheck").
      const amount = Number(r.amount);
      // Apply the same dedup that was applied to allTxsRaw so split deposits
      // don't double-count income when grouped by category (e.g., if a Joint
      // paycheck component with the same date/payee/amount already exists).
      const cents = Math.round(amount * 100);
      const dupKey = `${r.date}|${payeeKey}|${cents}`;
      if (seenIncomeDupKeys.has(dupKey)) continue;
      seenIncomeDupKeys.add(dupKey);

      allTxs.push({
        ...(r as unknown as Tx),
        category: anchorCat ?? r.category,
        amount,
      });
    }
  }

  // Build private loan balances: net outstanding per party (all time)
  type LoanParty = { name: string; netOwed: number; lastDate: string; txCount: number };
  const loanMap = new Map<string, { net: number; lastDate: string; count: number }>();
  for (const r of loanTxData ?? []) {
    const cat = r.category as string;
    const name = cat.slice("Private Loans:".length).trim();
    if (!name) continue;
    const amt = Number(r.amount);
    const prev = loanMap.get(name) ?? { net: 0, lastDate: "", count: 0 };
    loanMap.set(name, {
      net: prev.net + amt,
      lastDate: prev.lastDate < r.date ? r.date : prev.lastDate,
      count: prev.count + 1,
    });
  }
  // netOwed = -(sum of amounts): negative tx = money out = they owe you
  // User-defined display order for the personal Private Loans card. Anything
  // not in this list falls through to balance-descending so newly-seen
  // borrowers still get a sensible default position.
  const LOAN_PARTY_ORDER = ["Boxing RX", "Boxing RX Loans", "Jamie", "Jamie (Joint Account)", "Hector", "Xfinity"];
  // Kept together so the two never drift apart — every Jamie total on this page
  // has to cover both or it understates what he owes.
  const JAMIE_LOAN_CATEGORIES = ["Private Loans:Jamie", "Private Loans:Jamie (Joint Account)"];
  const loanPartyRank = (name: string): number => {
    const i = LOAN_PARTY_ORDER.indexOf(name);
    return i === -1 ? LOAN_PARTY_ORDER.length : i;
  };
  const loanParties: LoanParty[] = [...loanMap.entries()]
    .map(([name, d]) => ({ name, netOwed: -d.net, lastDate: d.lastDate, txCount: d.count }))
    .filter((p) => p.txCount > 0)
    .sort((a, b) => {
      const ra = loanPartyRank(a.name);
      const rb = loanPartyRank(b.name);
      if (ra !== rb) return ra - rb;
      return b.netOwed - a.netOwed;
    });

  // ── Jamie spending: loans + gifts (CM view only). Loans come from
  // `loanTxData` (all "Private Loans:%" cats); gifts come from `txData`
  // already filtered to Personal usage / not excluded.
  const thisMonthStart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-01`;
  const jamieMonthLabel = MONTH_LABEL[now.getMonth()] + " " + now.getFullYear();
  // Both Jamie categories count as Jamie's. The joint-account one is money
  // Chris put into CHK 6138 that went out again on Jamie's bills — it sits in
  // its own category because the account was funded from both sides and that
  // distinction has to stay visible, not because it is somebody else's debt.
  const jamieTxs = [
    ...(loanTxData ?? [])
      .filter((r) => JAMIE_LOAN_CATEGORIES.includes(r.category as string))
      .map((r) => ({
        id: String(r.id),
        date: String(r.date),
        payee: r.payee as string | null,
        category: r.category as string | null,
        amount: Number(r.amount),
      })),
    ...(txData ?? [])
      .filter((r) => r.category === "Gifts:Jamie Gift")
      .map((r) => ({
        id: String(r.id),
        date: String(r.date),
        payee: r.payee as string | null,
        category: r.category as string | null,
        amount: Number(r.amount),
      })),
  ];

  // Beacon Bank mortgage — joint loan paid by Lennon Court
  const beaconPayments = (beaconTxData ?? []).filter((t) => Number(t.amount) < 0);
  const beaconTotalPaid = beaconPayments.reduce((s, t) => s + Math.abs(Number(t.amount)), 0);
  const beaconFirstDate = beaconPayments[0]?.date ?? null;
  const beaconCount = beaconPayments.length;

  if (allTxs.length === 0) {
    return (
      <div className="p-4 sm:p-6 space-y-5">
        <PersonalSummary person={effectivePerson} sinceDate={dateRange.start} helocExcluded={helocExcluded} />
        <EmptyState />
      </div>
    );
  }

  // Build a set of HELOC account IDs/names to filter transactions when HELOC
  // is excluded. Declared here (before filteredTxs) because the date-range
  // filter below references helocAccountNames — a `const` isn't hoisted, so
  // defining it further down threw "Cannot access before initialization" and
  // crashed the whole Personal render. Built straight off debtAccData (already
  // fetched above) rather than mappedDebtAccounts (defined later).
  const helocAccountIds = new Set<string>();
  const helocAccountNames = new Set<string>();
  if (helocExcluded && (effectivePerson === "lennon" || effectivePerson === "combined")) {
    for (const r of (debtAccData ?? []) as Array<Record<string, unknown>>) {
      const name = String(r.name ?? "");
      if (isHelocAccount(name)) {
        helocAccountIds.add(String(r.id));
        const pid = (r.plaid_account_id as string | null) ?? null;
        if (pid) helocAccountNames.add(pid);
        helocAccountNames.add(name);
      }
    }
  }

  // ── Filter to selected date range
  const filteredTxs = allTxs.filter((t) => {
    if (dateRange.start && t.date < dateRange.start) return false;
    if (dateRange.end && t.date > dateRange.end) return false;
    // On Rental or Personal tabs, exclude HELOC-related transactions if user toggled it off
    if (helocAccountNames.size > 0) {
      if (helocAccountNames.has(t.account) || helocAccountNames.has(t.plaid_account_id ?? "")) return false;
    }
    return true;
  });

  // ── Personal-scope helpers ────────────────────────────────────────────────
  // Anything that matches any of these is NOT real personal spending and
  // should be excluded from the Personal Spending chart, the chart
  // drill-down, the expanded tile, and the P&L Summary:
  //   • Private Loans:* — money out to a borrower; expected to be paid back.
  //     Each split child carries its own category, so a Bossa Nova split
  //     with one Dining child and one Private Loans:Hector child keeps the
  //     Dining child in spending while dropping the loan portion here.
  //   • Boxing RX — business expenses on personal accounts.
  //   • Gifts:Jamie Gift — tracked separately in the Jamie Spending card.
  //   • Mortgage / auto / student loan principal — equity, not spending.
  //   • Business-scoped accounts — handled by the Business Spending card.
  //   • CC payment payees Plaid didn't categorize as a transfer.
  const isBoxingRxCategory = (category: string | null): boolean =>
    !!category && /boxing[\s_-]*rx|boxingrx/i.test(category);
  // A row is business (BoxingRX) spending if it's categorized BoxingRX OR it
  // was "sent to Business" (has a personal-to-biz mirror) — the send re-tags
  // the category, but a later category edit must not leak it back into
  // personal spending.
  const isBoxingRxTx = (t: Tx): boolean =>
    isBoxingRxCategory(t.category) || sentToBusinessTxIds.has(t.id);
  const isPrivateLoanCategory = (category: string | null): boolean =>
    !!category && category.startsWith("Private Loans:");
  const isJamieGiftCategory = (category: string | null): boolean =>
    !!category && /gifts?.*jamie/i.test(category);
  const isBusinessAccount = (account: string | null | undefined): boolean => {
    if (!account) return false;
    return bizAccountNamesLower.has(account.toLowerCase().trim());
  };
  // "Bill pay" is deliberately NOT on this list: every row it ever matched was
  // a "Bill Pay Check …: LENNON COURT TRUSTEES" HOA check (Home:HOA), never a
  // card payment, so it pulled real HOA spending out of Spending and filed it
  // as a card payment.
  const isCcPaymentPayee = (payee: string | null | undefined): boolean => {
    if (!payee) return false;
    return /\b(?:epayment|epay|autopay|auto\s+pay|card\s+(?:payment|pmt)|credit\s+card\s+payment|ach\s+pmt|online\s+pmt|mobile\s+pmt)\b/i.test(
      payee,
    );
  };
  const isPersonalScope = (t: Tx): boolean =>
    !isPrivateLoanCategory(t.category) &&
    !isBoxingRxTx(t) &&
    !isJamieGiftCategory(t.category) &&
    !isFixedLoanCategory(t.category) &&
    !isBusinessAccount(t.account) &&
    !isCcPaymentPayee(t.payee);

  // ── Build last 6 months context (always fixed, for charts + baseline)
  const sixMonthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    sixMonthKeys.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
  }
  const monthlyData = sixMonthKeys.map((key) => {
    let income = 0,
      spending = 0;
    for (const t of allTxs) {
      if (monthKey(t.date) !== key) continue;
      if (isAnyTransfer(t)) continue;
      if (t.distribution_override === "exclude") continue;
      if (effectivePerson === "lennon" && (t.distribution_override === "chris" || t.distribution_override === "jamie")) continue;
      // A positive Lennon Court row is rent/reimbursement income, not a refund —
      // same rule periodIncome uses, so the bars and the tiles agree.
      if (t.amount > 0 && (isIncomeCategory(t.category) || t.usage === "Lennon Court")) income += t.amount;
      else if (t.amount < 0) spending += -t.amount;
      else if (t.amount > 0) spending -= t.amount; // expense refund: reduce spending
    }
    return { key, month: monthLabel(key), income, spending: Math.max(0, spending), net: income - Math.max(0, spending) };
  });

  // Per-month transactions + full label (with year) for the accordion under
  // the chart. Applies personal-scope on the spending side so Private Loans
  // (Hector etc.), Jamie gifts, BoxingRX, business-account activity, and CC
  // payment payees never appear here — matching the bars and the Personal
  // Spending tile. Totals are recomputed so the drill-down sums line up
  // with the bar heights instead of the broader monthlyData number. Each
  // split child's own category is preserved as-is.
  const monthBreakdown: MonthBreakdownRow[] = sixMonthKeys.map((key) => {
    const [yr, mo] = key.split("-");
    const fullLabel = `${MONTH_LABEL[Number(mo) - 1]} ${yr}`;
    const monthTxs = allTxs.filter((t) =>
      monthKey(t.date) === key &&
      !isAnyTransfer(t) &&
      t.distribution_override !== "exclude" &&
      !(effectivePerson === "lennon" && (t.distribution_override === "chris" || t.distribution_override === "jamie")),
    );
    // Personal-only filter: drop non-personal expenses; keep income (for
    // the Income side of the drill-down) and refunds (they offset spending).
    const personalMonthTxs = monthTxs.filter((t) => t.amount >= 0 || isPersonalScope(t));
    const txs = personalMonthTxs
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map((t) => ({
        id: t.id,
        date: t.date,
        payee: t.payee,
        category: t.category,
        amount: t.amount,
      }));
    let pmIncome = 0;
    let pmSpending = 0;
    for (const t of personalMonthTxs) {
      if (t.amount > 0 && (isIncomeCategory(t.category) || t.usage === "Lennon Court")) pmIncome += t.amount;
      else if (t.amount < 0) pmSpending += -t.amount;
      else if (t.amount > 0) pmSpending -= t.amount; // refund reduces spending
    }
    pmSpending = Math.max(0, pmSpending);
    return {
      key,
      label: fullLabel,
      income: pmIncome,
      spending: pmSpending,
      net: pmIncome - pmSpending,
      transactions: txs,
    };
  });

  let cumNet = 0;
  const chartData = monthlyData.map((m) => {
    cumNet += m.net;
    return { month: m.month, value: Math.round(cumNet) };
  });

  const total6moIncome = monthlyData.reduce((s, m) => s + m.income, 0);
  const total6moSpending = monthlyData.reduce((s, m) => s + m.spending, 0);
  const avg6moSpending = total6moSpending / 6;
  const total6moNet = total6moIncome - total6moSpending;

  // ── Chart month range follows the date picker
  const chartMonthKeys: string[] = (() => {
    if (range === "allTime" || !dateRange.start) {
      const keys: string[] = [];
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        keys.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
      }
      return keys;
    }
    const start = new Date(dateRange.start + "T00:00:00");
    const end = new Date((dateRange.end ?? ymd(now)) + "T00:00:00");
    const keys: string[] = [];
    const cur = new Date(start.getFullYear(), start.getMonth(), 1);
    const endMo = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cur <= endMo) {
      keys.push(`${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}`);
      cur.setMonth(cur.getMonth() + 1);
    }
    // Single-month range: add 2 prior months for trend context
    if (keys.length === 1) {
      const [cyr, cmo] = keys[0].split("-").map(Number);
      const result: string[] = [];
      for (let i = 2; i >= 0; i--) {
        const d = new Date(cyr, cmo - 1 - i, 1);
        result.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
      }
      return result;
    }
    return keys;
  })();

  // ── Period stats
  const lcOverride = (t: { distribution_override?: string | null }) =>
    effectivePerson === "lennon" && (t.distribution_override === "chris" || t.distribution_override === "jamie");
  const baseFilter = (t: Tx) =>
    !isAnyTransfer(t) && t.distribution_override !== "exclude" && !lcOverride(t);
  // Any positive credit to a Lennon Court account is property income (rent
  // replacement, insurance reimbursements, etc.) even when Plaid doesn't
  // assign a recognised income category (e.g. "Government" for returned
  // checks). This mirrors the lcIncomeItems drill-down which already shows
  // these items without an isIncomeCategory gate.
  const isLcIncomeTx = (t: Tx): boolean => t.usage === "Lennon Court";
  const periodIncome = filteredTxs
    .filter((t) => t.amount > 0 && baseFilter(t) && (isIncomeCategory(t.category) || isLcIncomeTx(t)))
    .reduce((s, t) => s + t.amount, 0);
  const periodRefunds = filteredTxs
    .filter((t) => t.amount > 0 && baseFilter(t) && !isIncomeCategory(t.category) && !isLcIncomeTx(t))
    .reduce((s, t) => s + t.amount, 0);
  const periodSpending = Math.max(
    0,
    filteredTxs
      .filter((t) => t.amount < 0 && baseFilter(t))
      .reduce((s, t) => s + -t.amount, 0) - periodRefunds,
  );
  const periodNet = periodIncome - periodSpending;

  // This month vs last month cash flow
  const thisMonthKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const lastMonthKey = (() => {
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${lm.getFullYear()}-${pad2(lm.getMonth() + 1)}`;
  })();
  const thisMonthData = monthlyData.find((m) => m.key === thisMonthKey);
  const lastMonthData = monthlyData.find((m) => m.key === lastMonthKey);
  const netTrend =
    thisMonthData && lastMonthData ? thisMonthData.net - lastMonthData.net : null;
  // ── Personal debt totals from debt_accounts + debt_history
  // Real-estate / mortgage debts (Lennon Court mortgage on TD Bank, etc.)
  // belong to the LC property tab — exclude them from CM, JM, P, and Joint
  // so they don't inflate personal debt totals on Chris's profile.
  // Pre-mapped accounts (rate kept around for the interest-tile estimate
  // fallback below). All later filters work off these.
  const mappedDebtAccounts = ((debtAccData ?? []) as Array<Record<string, unknown>>)
    .map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      balance: Number(r.balance ?? 0),
      section: (r.section as string | null) ?? null,
      type: (r.type as string | null) ?? null,
      interest_rate: Number(r.interest_rate ?? 0),
      scope: (r.scope as string | null) ?? null,
      plaid_account_id: (r.plaid_account_id as string | null) ?? null,
      opened_date: (r.opened_date as string | null) ?? null,
      updated_at: (r.updated_at as string | null) ?? null,
      excluded_from_debt_added: r.excluded_from_debt_added === true,
    }));
  // With the "S" switch on, the debt payments the severance made go back on
  // the balances for the Debt Added card, and the account it landed in counts
  // whatever it would have run short without it (lib/severance-debt.ts).
  // Started here and awaited there, so its queries overlap the rest of the
  // page's work. It never rejects: an error reads as "nothing to put back".
  // Read whenever the switch is on screen, not only when it's on: the hero
  // needs the paydown matches to preview the "No severance" figures the moment
  // the switch is tapped (components/SeveranceView.tsx). The bank-account
  // ledgers are only for Debt Added under "No severance", so only then.
  const severanceDebtEffectPromise: Promise<SeveranceDebtEffect> =
    severanceExcluded || severanceInPeriod > 0
      ? loadSeveranceDebtEffect(supabase, user.id, mappedDebtAccounts, { cashSources: severanceExcluded })
      : Promise.resolve({ addBack: [], cashSources: [] });
  // The charges and payments behind each Debt Added row's breakdown, over the
  // exact window the engine measures. Started here for the same reason; it
  // never rejects either.
  const debtAddedDays = debtAddedRangeDays(dateRange.start ?? null, dateRange.end ?? null, now);
  const debtPostingsPromise = loadDebtPostings(
    supabase,
    user.id,
    mappedDebtAccounts,
    debtAddedDays.start,
    debtAddedDays.end,
  );

  // personalDebtAccounts feeds the "Unsecured Debt" tile. SoFi + Kinecta are
  // included here (in the "Personal Loans for Business" group built below)
  // because Chris is the one carrying the balance and paying interest, even
  // though the proceeds funded BoxingRX. Chase Auto / Pentagon Federal stay
  // excluded by name — Chase Auto is secured (auto loan), and Pentagon Federal
  // is double-counted by the "money business owes you" tile (see PR #1418).
  // Auto loans and mortgages are excluded as secured debt.
  const personalDebtAccounts = mappedDebtAccounts.filter((acc) => {
    if (effectivePerson === "lennon") return true;
    // Exclude Jamie's accounts unless viewing as Jamie
    // effectivePerson can't be "jamie" here (the Jamie view returns earlier), so
    // this simply excludes Jamie-scoped accounts from the non-Jamie views.
    if (acc.scope === "jamie") return false;
    if (acc.type === "mortgage") return false;
    if (acc.type === "auto_loan") return false;
    if (acc.section === "Real Estate") return false;
    if (/chase|pentagon federal/i.test(acc.name)) return false;
    return true;
  });
  const personalDebtTotal = personalDebtAccounts.reduce((s, a) => s + a.balance, 0);

  const personalDebtIds = new Set(personalDebtAccounts.map((a) => a.id));

  // interestDebtAccounts feeds the "Interest / Finance Charges" tile. The
  // name-based exclusion above does NOT apply here: even though SoFi /
  // Kinecta / Chase / Pentagon Federal balances are tracked as "money the
  // business owes you," Chris is still the one paying the interest each
  // month, so it's a real personal cost. Mortgages and real-estate are
  // excluded for Chris-scope accounts (tracked on /personal/real-estate),
  // but lennon-scope accounts (e.g. the LC mortgage) are always included —
  // they show up on the Rental tab, so the combined Personal tab must include
  // them too; otherwise Personal interest < Rental interest, which is impossible.
  const interestDebtAccounts = mappedDebtAccounts.filter((acc) => {
    if (effectivePerson === "lennon") {
      // On Rental tab, exclude HELOC if user toggled it off
      if (helocExcluded && isHelocAccount(acc.name)) return false;
      return true;
    }
    // Exclude Jamie's accounts unless viewing as Jamie
    // effectivePerson can't be "jamie" here (the Jamie view returns earlier), so
    // this simply excludes Jamie-scoped accounts from the non-Jamie views.
    if (acc.scope === "jamie") return false;
    // Lennon-scope / Lennon Court accounts are the Rental property's debts.
    // Including them here keeps Personal >= Rental (since Personal = Chris + Rental).
    if (acc.scope === "lennon" || acc.section === "Lennon Court") {
      // On Personal tab, exclude HELOC if user toggled it off
      if (helocExcluded && isHelocAccount(acc.name)) return false;
      return true;
    }
    // Some HELOCs (e.g. the Beacon HELOC) are stored with type "mortgage"
    // since they're secured by the house. Without this name-based carve-out,
    // an account whose scope/section were never set to "lennon"/"Lennon
    // Court" falls into the mortgage exclusion below and its interest is
    // dropped from the tile entirely. Mirrors RefinancePlanner's same check.
    if (acc.type === "mortgage" && !isHelocAccount(acc.name)) return false;
    if (acc.section === "Real Estate") return false;
    return true;
  });
  const interestDebtIds = new Set(interestDebtAccounts.map((a) => a.id));

  // Find each account's last-known balance in the previous month
  const lastMonthBalMap = new Map<string, number>();
  for (const h of ((debtHistData ?? []) as Array<Record<string, unknown>>)) {
    const accountId = String(h.account_id ?? "");
    if (!personalDebtIds.has(accountId)) continue;
    const date = String(h.date ?? "");
    if (!date.startsWith(lastMonthKey)) continue;
    // Keep any entry found (multiple per month rare; close enough)
    if (!lastMonthBalMap.has(accountId)) {
      lastMonthBalMap.set(accountId, Number(h.balance ?? 0));
    }
  }
  let personalDebtDelta: number | null = null;
  if (lastMonthBalMap.size > 0) {
    personalDebtDelta = 0;
    for (const acc of personalDebtAccounts) {
      const lastBal = lastMonthBalMap.get(acc.id);
      if (lastBal !== undefined) personalDebtDelta += acc.balance - lastBal;
    }
  }

  // Note: thisMonth/YTD interest calculations removed as they were calculated
  // but never used anywhere in the page. The Interest tile uses periodInterest
  // which is calculated for the selected date range below.

  // ── Interest and loan payments for the selected period
  // Interest = the true cost of debt (money gone); principal = equity building (not a cost)
  // The interest tile uses interestDebtAccounts (broader — includes SoFi /
  // Kinecta / Chase / Pentagon Federal that the Total Debt tile excludes).
  // Recorded interest per account, decided month by month (lib/period-interest):
  // debt_history and interest transactions describing the same charge count
  // once, and a statement's YTD snapshot only covers January through the
  // statement's month. Transactions are matched across everything loaded
  // (not just the range) so a snapshot can be checked against its months.
  let periodInterest = 0;
  // Portion of periodInterest with no transaction row behind it — the only
  // part not already sitting in periodSpending.
  let periodInterestAddBack = 0;
  // Tx ids + drill-down rows for every real interest-charge transaction found
  // below — used by the Total Cash Flow widget to carve real interest OUT of
  // Everyday Spending and into its own "Loan & Credit Card Interest" line.
  const interestTxnIds = new Set<string>();
  const interestTxnItems: ExpandItem[] = [];
  const matchedInterestTxs: MatchedInterestTx[] = [];
  // Every matched interest row, in range or not (the Cash Flow Trend bars need all).
  const matchedInterestTxIds = new Set<string>();
  {
    // transactions.plaid_account_id → debt_accounts.id. A debt account stores
    // the plaid_accounts UUID, the Plaid text id, or "manual:<uuid>".
    const debtAccountIdByPlaidAccountId = new Map<string, string>();
    const uuidByTextId = new Map<string, string>();
    for (const a of acctOwnerRows) if (a.plaid_account_id) uuidByTextId.set(a.plaid_account_id, String(a.id));
    for (const a of mappedDebtAccounts) {
      if (!a.plaid_account_id) continue;
      debtAccountIdByPlaidAccountId.set(a.plaid_account_id.replace(/^manual:/, ""), a.id);
      const viaText = uuidByTextId.get(a.plaid_account_id);
      if (viaText) debtAccountIdByPlaidAccountId.set(viaText, a.id);
    }
    // Same matcher as Global's Total (lib/personal-totals), so both tie a
    // charge to the same loan — e.g. "Preferred Credit Line" interest rows
    // reach "Key Bank Preferred LOC" by account link, not by name.
    const matchDebtAccount = makeInterestAccountMatcher(interestDebtAccounts, debtAccountIdByPlaidAccountId);
    const inRangeIds = new Set(filteredTxs.map((t) => t.id));

    for (const t of allTxs) {
      if (t.amount >= 0) continue; // interest charges are outflows (negative)
      // "Debt & Interest:Loan Principal" matches /interest/ on its parent segment.
      if (isPrincipalCategory(t.category)) continue;
      if (!isInterestChargeTxn(t)) continue;
      const matchedId = matchDebtAccount(t);
      if (!matchedId) continue;
      matchedInterestTxs.push({ accountId: matchedId, date: t.date, amount: Math.abs(t.amount) });
      matchedInterestTxIds.add(t.id);
      if (!inRangeIds.has(t.id)) continue;
      interestTxnIds.add(t.id);
      interestTxnItems.push({
        label: (t.payee?.trim() || "Interest Charge").slice(0, 50),
        amount: "$" + fmt(Math.abs(t.amount)),
        positive: false,
        txId: t.id,
        date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        account: t.account,
        category: t.category && t.category !== "NA" ? t.category : null,
      });
    }
  }
  // Interest the business paid on a personal loan (SoFi), as booked in the
  // business books. Matched like a charge only so the loan stops getting a
  // rate × balance estimate. It is NOT added to any Personal total: the
  // business paid it, so it lives on Business (and once on Global).
  const bizPaidInterest = bizPaidLoanInterest.filter((r) => interestDebtIds.has(r.accountId));
  matchedInterestTxs.push(...bizPaidInterest);
  const bizPaidInterestAccIds = new Set(bizPaidInterest.map((r) => r.accountId));
  const interestHistory = ((debtHistData ?? []) as Array<Record<string, unknown>>).map((h) => ({
    account_id: String(h.account_id ?? ""),
    date: String(h.date ?? ""),
    interest_charged: Number(h.interest_charged ?? 0),
    balance: h.balance == null ? null : Number(h.balance),
    note: (h.note as string | null) ?? null,
  }));
  const interestPerAccFor = (start: string | null, end: string | null) =>
    periodInterestByAccount({
      accountIds: interestDebtIds,
      history: interestHistory,
      matchedTxs: matchedInterestTxs,
      start,
      end,
      matchedLoadedFrom: fetchStart,
    });
  const periodInterestPerAcc = interestPerAccFor(dateRange.start, dateRange.end);
  const periodInterestByAcc: Array<{ id: string; interest: number; estimated?: boolean }> = [];
  for (const [id, r] of periodInterestPerAcc) {
    if (r.interest <= 0) continue;
    periodInterest += r.interest;
    periodInterestAddBack += r.historyOnly;
    periodInterestByAcc.push({ id, interest: r.interest });
  }

  // Estimate-based fallback: rate × average balance × days, only for the days
  // of months with nothing recorded (no statement, no interest transaction, no
  // loan payment). Month by month, so a year equals the sum of its months.
  // Tagged "accrued" in the UI so it's visually distinct from actual amounts.
  const periodInterestDisplay: Array<{
    id: string;
    interest: number;
    estimated?: boolean;
    avgBalance?: number;
    accrualDays?: number;
  }> = periodInterestByAcc.map((x) => ({ ...x }));
  let periodInterestTileTotal = periodInterest;
  const balanceHistoryByAcc = new Map<string, Array<{ date: string; balance: number }>>();
  for (const h of ((debtHistData ?? []) as Array<Record<string, unknown>>)) {
    const row: TrendRow = {
      account_id: String(h.account_id ?? ""),
      date: String(h.date ?? ""),
      balance: h.balance == null ? null : Number(h.balance),
      interest_charged: Number(h.interest_charged ?? 0),
      note: (h.note as string | null) ?? null,
    };
    if (!row.date || !hasBalanceReading(row)) continue;
    if (!balanceHistoryByAcc.has(row.account_id)) balanceHistoryByAcc.set(row.account_id, []);
    balanceHistoryByAcc.get(row.account_id)!.push({ date: row.date, balance: row.balance });
  }
  for (const arr of balanceHistoryByAcc.values()) arr.sort((a, b) => a.date.localeCompare(b.date));

  // Anchor the RECENT end of each account's timeline to the balance we
  // actually have on file today (debt_accounts.balance, live-synced or
  // last hand-entered), dated when it was captured (updated_at) rather
  // than assumed to apply retroactively. Without this, an account whose
  // newest debt_history row is months old used that stale snapshot flat
  // across the whole recent period — e.g. a HELOC's Jan-2025 reading of
  // $50k got applied to August 2026 even though it's since been paid down
  // to $48k — which is worse than just using today's balance. Same
  // technique lib/debt-added.ts's readingsFor() uses to keep its own
  // balance timeline current.
  for (const acc of interestDebtAccounts) {
    if (!acc.updated_at) continue;
    const stamp = acc.updated_at.slice(0, 10);
    const existing = balanceHistoryByAcc.get(acc.id) ?? [];
    const last = existing[existing.length - 1];
    if (!last || last.date < stamp) {
      balanceHistoryByAcc.set(acc.id, [...existing, { date: stamp, balance: acc.balance }]);
    }
  }

  // Day-weighted average of the account's balance across [start, end],
  // treating the balance as constant between recorded readings — the same
  // "average daily balance" convention lenders use for interest. Days
  // before the earliest reading assume that reading's balance (the
  // oldest data point we have); falls back to today's balance when the
  // account has no history at all.
  const averageDailyBalance = (accId: string, start: Date, end: Date, fallback: number): number => {
    const history = balanceHistoryByAcc.get(accId);
    if (!history || history.length === 0) return fallback;
    let total = 0;
    let days = 0;
    let idx = 0;
    let current = history[0].balance;
    for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
      const dayStr = ymd(new Date(t));
      while (idx < history.length && history[idx].date <= dayStr) {
        current = history[idx].balance;
        idx++;
      }
      total += current;
      days++;
    }
    return days > 0 ? total / days : fallback;
  };

  // Months each loan was paid out of the business checking (SoFi). Matched by
  // lender alias or full account name, but never when the payee is also the
  // lender of one of the business's OWN debts — the business paying its own
  // Amex must not mark Chris's personal Amex as paid. Those months get no
  // Personal interest estimate: the business paid them.
  const bizOwnDebtKeys = new Set(bizDebtAccounts.map((a) => issuerKey(a.name)).filter(Boolean));
  const bizPaidMonthsByAcc = new Map<string, Set<string>>();
  for (const p of bizLoanPayments) {
    const payeeKey = p.name ? issuerKey(p.name) : null;
    if (payeeKey && bizOwnDebtKeys.has(payeeKey)) continue;
    const payeeNorm = normAccName(p.name ?? "");
    for (const acc of interestDebtAccounts) {
      const accNorm = normAccName(acc.name);
      const accKey = issuerKey(acc.name);
      const byName = accNorm.length >= 4 && payeeNorm.includes(accNorm);
      if (!byName && !(accKey && accKey === payeeKey)) continue;
      const set = bizPaidMonthsByAcc.get(acc.id) ?? new Set<string>();
      for (const m of monthsCoveredByPayment(p.date)) set.add(m);
      bizPaidMonthsByAcc.set(acc.id, set);
    }
  }

  // A function of the range so the Cash Flow Trend bars can use the same rule.
  const accrualEstimatesFor = (rangeStart: string, rangeEnd: string, perAcc: typeof periodInterestPerAcc) => {
    // Months with a REAL fixed-loan payment — e.g. a
    // combined principal+interest HELOC payment categorized "Mortgage"
    // that was never split into its own interest line, so the interest-
    // transaction supplement above never found it and would otherwise
    // estimate a "no cash paid" charge for a loan that clearly did get
    // paid. Matched by account/payee name, and by lender alias for a
    // renamed lender (e.g. Beacon HELOC's payments post under "Beacon
    // Bank & Tr..." or, on older rows, "Berkshire Bank").
    //
    // A payment dated up to ~5 weeks after a month still covers it — a
    // HELOC/mortgage statement closes mid-cycle and the payment covering
    // July's interest is routinely dated in early August. This only gates
    // whether the estimate fires, so it can't move real interest dollars.
    const periodEnd = new Date(rangeEnd + "T00:00:00");
    const fixedPaymentMonthsByAcc = new Map<string, Set<string>>();
    const fixedPaymentGraceEnd = new Date(periodEnd.getTime() + 35 * 86400000);
    // An interest split paid in arrears (HELOC, Feb 2) covers the month before it too.
    for (const t of matchedInterestTxs) {
      if (t.date < rangeStart || new Date(t.date + "T00:00:00") > fixedPaymentGraceEnd) continue;
      const set = fixedPaymentMonthsByAcc.get(t.accountId) ?? new Set<string>();
      for (const m of monthsCoveredByPayment(t.date)) set.add(m);
      fixedPaymentMonthsByAcc.set(t.accountId, set);
    }
    for (const t of allTxs) {
      if (t.date < rangeStart) continue;
      const paidOn = new Date(t.date + "T00:00:00");
      if (paidOn > fixedPaymentGraceEnd) continue;
      if (t.amount >= 0 || !isFixedLoanCategory(t.category) || isAnyTransfer(t)) continue;
      const txNorm = normAccName(t.account);
      const payeeNorm = normAccName(t.payee ?? "");
      const txKey = issuerKey(t.account);
      const payeeKey = t.payee ? issuerKey(t.payee) : null;
      const months = monthsCoveredByPayment(t.date);
      for (const acc of interestDebtAccounts) {
        const accNorm = normAccName(acc.name);
        const byName =
          accNorm.length >= 4 &&
          (txNorm === accNorm || txNorm.includes(accNorm) || accNorm.includes(txNorm) || payeeNorm.includes(accNorm));
        const accKey = issuerKey(acc.name);
        const byAlias = !!accKey && (accKey === txKey || accKey === payeeKey);
        if (!byName && !byAlias) continue;
        const set = fixedPaymentMonthsByAcc.get(acc.id) ?? new Set<string>();
        for (const m of months) set.add(m);
        fixedPaymentMonthsByAcc.set(acc.id, set);
      }
    }

    const openedYmd = (acc: { opened_date: string | null }) => acc.opened_date ?? "";
    const estimates: Array<{ id: string; interest: number; estimated: true; avgBalance: number; accrualDays: number }> = [];
    for (const acc of interestDebtAccounts) {
      if (acc.balance <= 0 || acc.interest_rate <= 0) continue;
      const paidMonths = fixedPaymentMonthsByAcc.get(acc.id);
      const bizPaidMonths = bizPaidMonthsByAcc.get(acc.id);
      let weighted = 0;
      let accrualDays = 0;
      for (const span of perAcc.get(acc.id)?.unrecordedSpans ?? []) {
        const month = span.start.slice(0, 7);
        // A month the business paid is not Personal interest — skip it like a
        // month with a real payment.
        if (paidMonths?.has(month) || bizPaidMonths?.has(month)) continue;
        // Clamp to the days the loan actually existed.
        const spanStart = openedYmd(acc) > span.start ? openedYmd(acc) : span.start;
        if (spanStart > span.end) continue;
        const s = new Date(spanStart + "T00:00:00");
        const e = new Date(span.end + "T00:00:00");
        const days = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
        weighted += averageDailyBalance(acc.id, s, e, acc.balance) * days;
        accrualDays += days;
      }
      if (accrualDays === 0) continue;
      const avgBalance = weighted / accrualDays;
      const est = (acc.interest_rate / 100) * avgBalance * (accrualDays / 365);
      if (est < 0.5) continue;
      estimates.push({ id: acc.id, interest: est, estimated: true, avgBalance, accrualDays });
    }
    return estimates;
  };
  if (dateRange.start && dateRange.end) {
    for (const x of accrualEstimatesFor(dateRange.start, dateRange.end, periodInterestPerAcc)) {
      periodInterestTileTotal += x.interest;
      periodInterestDisplay.push(x);
    }
  }

  // Accrued (non-cash) interest = the estimated slice above. No money left an
  // account for it — a deferred mortgage (TD) capitalises it straight into the
  // balance, and a HELOC whose statement hasn't been imported yet has no row to
  // point at — but it is still a real cost of carrying the debt. It stays OUT of
  // trueSpending (that must remain literal cash movements, and
  // the Cash Flow chart is cash-basis) and instead joins the Expenses tile as
  // its own clearly-tagged bucket, so Income − Expenses = Savings still holds.
  const periodInterestAccrued = Math.max(0, periodInterestTileTotal - periodInterest);
  // No transaction backs this number — it's a rate × average-balance
  // estimate, not a posted charge, so there's nothing to link out to on the
  // debt page. Expand inline instead: show the math behind the estimate plus
  // any real payments made to the account in the period, so the chevron
  // reveals something instead of navigating away to a page with no matching
  // line item.
  const periodInterestAccruedItems: ExpandItem[] = periodInterestDisplay
    .filter((x) => x.estimated)
    .sort((a, b) => b.interest - a.interest)
    .map((x) => {
      const acc = interestDebtAccounts.find((a) => a.id === x.id);
      const accName = acc?.name ?? x.id;
      const accNorm = normAccName(accName);
      const explainChildren: ExpandItem[] =
        x.avgBalance != null && x.accrualDays != null && acc
          ? [{
              label: `Avg. balance (${acc.interest_rate}% APR × ${x.accrualDays} days)`,
              amount: "$" + fmt(x.avgBalance),
              positive: false,
              tag: "estimate",
            }]
          : [];
      // Real payments on this account during the period, matched the same way
      // the interest-transaction supplement above matches loans whose payment
      // lands on a different (funding) account than the loan itself.
      const txChildren: ExpandItem[] = (accNorm.length >= 4
        ? filteredTxs.filter((t) => {
            const txNorm = normAccName(t.account);
            const payeeNorm = normAccName(t.payee ?? "");
            return txNorm === accNorm || txNorm.includes(accNorm) || accNorm.includes(txNorm) || payeeNorm.includes(accNorm);
          })
        : []
      )
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .map((t) => ({
          label: (t.payee?.trim() || t.account).slice(0, 50),
          amount: "$" + fmt(Math.abs(t.amount)),
          positive: t.amount > 0,
          date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
          account: t.account,
          txId: t.id,
        }));
      return {
        label: accName,
        amount: "$" + fmt(x.interest),
        positive: false,
        tag: "accrued",
        children: [...explainChildren, ...txChildren],
      };
    });

  const DEBT_TYPE_LABEL: Record<string, string> = {
    credit_card: "Credit Cards",
    personal_loan: "Personal Loans",
    auto_loan: "Auto Loans",
    student_loan: "Student Loans",
    line_of_credit: "Lines of Credit",
    mortgage: "Mortgage",
    other: "Personal Loans for Business",
  };
  const _interestTypeMap = new Map<string, { label: string; total: number; items: Array<{ name: string; interest: number; tag?: string }> }>();
  for (const x of periodInterestDisplay) {
    const { id, interest } = x;
    const acc = interestDebtAccounts.find((a) => a.id === id);
    const typeKey = acc?.type ?? "other";
    const typeLabel = DEBT_TYPE_LABEL[typeKey] ?? "Other";
    if (!_interestTypeMap.has(typeKey)) _interestTypeMap.set(typeKey, { label: typeLabel, total: 0, items: [] });
    const g = _interestTypeMap.get(typeKey)!;
    g.total += interest;
    g.items.push({
      name: acc?.name ?? id,
      interest,
      tag: x.estimated ? "accrued" : bizPaidInterestAccIds.has(id) ? "paid by business" : undefined,
    });
  }
  const periodInterestGroups: ExpandGroup[] = [..._interestTypeMap.values()]
    .sort((a, b) => b.total - a.total)
    .map(({ label, total, items }) => ({
      label,
      total: fmtShort(total),
      items: items
        .sort((a, b) => b.interest - a.interest)
        .map(({ name, interest, tag }) => ({
          label: name,
          amount: fmtShort(interest),
          positive: false,
          ...(tag ? { tag } : {}),
        })),
    }));

  // Loan categories that count as debt paydown (not true spending) — uses
  // isFixedLoanCategory from the personal-scope helpers block above:
  //   - Transfer-excluded "Loan Payment" / "LOAN_PAYMENTS" style
  //   - Fixed-expense loans (Mortgage, Auto Loan, Student Loan, Vehicle Loan)
  //     that ARE in periodSpending and need to be pulled out

  // Transfer-excluded loan payments (e.g. LOAN_PAYMENTS Plaid category) — not in periodSpending
  const periodTransferLoanPayments = filteredTxs
    .filter(
      (t) =>
        t.amount < 0 &&
        t.category !== null &&
        /loan[\s_-]*payment/i.test(t.category) &&
        t.distribution_override !== "exclude" &&
        !lcOverride(t),
    )
    .reduce((s, t) => s + -t.amount, 0);

  // Fixed-expense loan payments currently sitting INSIDE periodSpending — need to carve out
  const periodFixedLoanPayments = filteredTxs
    .filter(
      (t) =>
        t.amount < 0 &&
        isFixedLoanCategory(t.category) &&
        !isAnyTransfer(t) &&
        t.distribution_override !== "exclude" &&
        !lcOverride(t),
    )
    .reduce((s, t) => s + -t.amount, 0);

  const periodLoanPayments = periodTransferLoanPayments + periodFixedLoanPayments;

  // Drill-down items for fixed-loan payments (mortgage, auto, student loan).
  // These are carved OUT of trueSpending to separate principal from interest,
  // but they ARE real cash outflows that belong in the Spending tile and drill-down
  // so the user can see every dollar that left the account.
  const periodFixedLoanPaymentItems: ExpandItem[] = filteredTxs
    .filter(
      (t) =>
        t.amount < 0 &&
        isFixedLoanCategory(t.category) &&
        !isAnyTransfer(t) &&
        t.distribution_override !== "exclude" &&
        !lcOverride(t),
    )
    .sort((a, b) => a.amount - b.amount)
    .map((t) => ({
      label: (t.payee?.trim() || "Loan Payment").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: false,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
      category: t.category && t.category !== "NA" ? t.category : null,
    }));

  // True spending = (spending minus fixed loan payments) + interest
  // Removes the principal portion of fixed-expense loans; adds back only the
  // interest cost that isn't already sitting in periodSpending as its own
  // transaction row (periodInterestAddBack, i.e. the debt_history-only part).
  const trueSpending = Math.max(0, periodSpending - periodFixedLoanPayments + periodInterestAddBack);
  // Principal paid = total loan cash out minus the interest buried in those payments
  const principalPaid = Math.max(0, periodLoanPayments - periodInterestAddBack);

  // Private loan outflows for the selected period (money lent to Jamie, Hector,
  // Boxing RX, etc.). These are excluded from periodSpending because they're
  // categorized as Private Loans:* (treated as transfers), but for total cash
  // flow we want every dollar that left the accounts.
  // For the Lennon Court (lennon) tab: loanTxData is unscoped and returns
  // loans from ALL personal accounts, none of which belong to the LC property.
  // Excluding them here keeps the LC Spending tile and NCF free of Chris's
  // personal loans (Hector, Jamie, BoxingRX, etc.).
  const periodPrivateLoanOutflowTxs = (loanTxData ?? []).filter((r) => {
    if (effectivePerson === "lennon") return false;
    const date = String(r.date ?? "");
    if (dateRange.start && date < dateRange.start) return false;
    if (dateRange.end && date > dateRange.end) return false;
    return Number(r.amount) < 0;
  });
  const privateLoanOutflowByParty = new Map<string, number>();
  for (const r of periodPrivateLoanOutflowTxs) {
    const cat = String(r.category ?? "");
    const name = cat.slice("Private Loans:".length).trim() || "Unknown";
    privateLoanOutflowByParty.set(name, (privateLoanOutflowByParty.get(name) ?? 0) + -Number(r.amount));
  }
  // Same-category inflows within the period — e.g. Jamie's own income routed
  // through Chris's account and sent right back out to her, or a loan
  // repayment — net against outflows per party. A pure pass-through (money in,
  // then the same money out, both tagged the same party) shouldn't look like
  // Chris lent or spent money he never actually kept.
  const periodPrivateLoanInflowTxs = (loanTxData ?? []).filter((r) => {
    if (effectivePerson === "lennon") return false;
    const date = String(r.date ?? "");
    if (dateRange.start && date < dateRange.start) return false;
    if (dateRange.end && date > dateRange.end) return false;
    return Number(r.amount) > 0;
  });
  const privateLoanInflowByParty = new Map<string, number>();
  for (const r of periodPrivateLoanInflowTxs) {
    const cat = String(r.category ?? "");
    const name = cat.slice("Private Loans:".length).trim() || "Unknown";
    privateLoanInflowByParty.set(name, (privateLoanInflowByParty.get(name) ?? 0) + Number(r.amount));
  }
  for (const [name, inAmt] of privateLoanInflowByParty) {
    privateLoanOutflowByParty.set(name, Math.max(0, (privateLoanOutflowByParty.get(name) ?? 0) - inAmt));
  }
  const periodPrivateLoanOutflows = [...privateLoanOutflowByParty.values()].reduce((s, v) => s + v, 0);
  const privateLoanOutflowItems: ExpandItem[] = [...privateLoanOutflowByParty.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, amt]) => ({ label: `Loan out · ${name}`, amount: fmtShort(amt), positive: false }));

  // Total cash flow spending = personal/biz spending + private loan outflows
  const totalCfSpending = trueSpending + periodPrivateLoanOutflows;
  const totalCfNet = periodIncome - totalCfSpending - principalPaid;

  // ── Three-card spending split: Personal / Business / Total
  // Personal-scope helpers (isPersonalScope, isPrivateLoanCategory, etc.)
  // are defined above near filteredTxs so they're available to the chart,
  // drill-down, and tile in one consistent block.
  const personalOnlyGross = filteredTxs
    .filter((t) => t.amount < 0 && baseFilter(t) && isPersonalScope(t))
    .reduce((s, t) => s + -t.amount, 0);
  const personalOnlyRefunds = filteredTxs
    .filter(
      (t) =>
        t.amount > 0 &&
        baseFilter(t) &&
        !isIncomeCategory(t.category) &&
        !isLcIncomeTx(t) &&
        isPersonalScope(t),
    )
    .reduce((s, t) => s + t.amount, 0);
  const personalOnlySpending = Math.max(0, personalOnlyGross - personalOnlyRefunds);
  const personalNet = periodIncome - personalOnlySpending;

  // ── Top Variable Spending (filtered period, skip fixed categories)
  // isPersonalScope drops Private Loans (Hector etc.), BoxingRX, Jamie
  // gifts, fixed-loan principal, business-account activity, and CC payments
  // so they never bubble up as "top variable spending" lines. Each split
  // child is keyed on its own t.category, so a Bossa Nova split lands the
  // Dining child under Dining and excludes the Private Loans:Hector child.
  const varCatSpend = new Map<string, number>();
  for (const t of filteredTxs) {
    if (t.amount >= 0) continue;
    if (isAnyTransfer(t)) continue;
    if (!isPersonalScope(t)) continue;
    if (isFixed(t.category)) continue;
    if (isIncomeCategory(t.category)) continue;
    const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
    varCatSpend.set(cat, (varCatSpend.get(cat) ?? 0) + -t.amount);
  }
  const topVariableCategories = [...varCatSpend.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([cat, total]) => ({ cat, total }));

  const fixedCatSpend = new Map<string, number>();
  for (const t of filteredTxs) {
    if (t.amount >= 0) continue;
    if (isAnyTransfer(t)) continue;
    if (!isPersonalScope(t)) continue;
    if (!isFixed(t.category)) continue;
    const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
    fixedCatSpend.set(cat, (fixedCatSpend.get(cat) ?? 0) + -t.amount);
  }
  const topFixedCategories = [...fixedCatSpend.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([cat, total]) => ({ cat, total }));

  // ── Top Recurring Expenses (payees appearing 3+ of last 6 months)
  // Same personal-scope filter as the spending tile so loan-payback payees
  // (Hector, Jamie, etc.) and business-account charges don't surface as
  // "recurring personal expenses".
  // Bank-supplied payees are frequently generic ("INTEREST CHARGE-BALANCE T",
  // "PAYMENT THANK YOU"), so the card is only readable with the account name
  // attached. Resolve through the label index so a renamed account shows its
  // current custom_name rather than whatever spelling the row was written with.
  const acctLabelIndex = buildAccountLabelIndex(acctOwnerRows);
  const acctLabel = (raw: string | null | undefined): string => {
    const name = (raw ?? "").trim();
    if (!name) return "";
    return acctLabelIndex.get(normalizeAccountKey(name)) ?? name;
  };

  const payeeMonths = new Map<string, Set<string>>();
  const payeeAmounts = new Map<string, number[]>();
  const payeeAccounts = new Map<string, Set<string>>();
  // Same predicate the recurring detector uses, reused by the drill-down so the
  // expanded rows can't include charges the average/month-count never saw.
  const isRecurringCandidate = (t: Tx) =>
    t.amount < 0 &&
    !isAnyTransfer(t) &&
    isPersonalScope(t) &&
    sixMonthKeys.includes(monthKey(t.date));
  for (const t of allTxs) {
    if (!isRecurringCandidate(t)) continue;
    const mk = monthKey(t.date);
    const payee = (t.payee?.trim() || "Unknown").slice(0, 40);
    if (!payeeMonths.has(payee)) payeeMonths.set(payee, new Set());
    payeeMonths.get(payee)!.add(mk);
    if (!payeeAmounts.has(payee)) payeeAmounts.set(payee, []);
    payeeAmounts.get(payee)!.push(-t.amount);
    const label = acctLabel(t.account);
    if (label) {
      if (!payeeAccounts.has(payee)) payeeAccounts.set(payee, new Set());
      payeeAccounts.get(payee)!.add(label);
    }
  }
  const recurringExpenses = [...payeeMonths.entries()]
    .filter(([, months]) => months.size >= 3)
    .map(([payee, months]) => {
      const amounts = payeeAmounts.get(payee)!;
      const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
      const accounts = [...(payeeAccounts.get(payee) ?? [])].sort();
      return {
        payee,
        monthCount: months.size,
        avgAmount: avg,
        accountLabel: accounts.length === 1 ? accounts[0]! : "",
        accountCount: accounts.length,
      };
    })
    .sort((a, b) => b.avgAmount - a.avgAmount)
    .slice(0, 8);

  // ── Expand data for stat tiles
  // Paycheck rows always roll into the Paycheck category total even when
  // they're posted on Lennon Court 7793 (Chris's $200 LC pass-through is
  // still his paycheck). Non-paycheck LC income (rent, etc.) stays in
  // lcIncomeItems so it shows individually with the LC tag.
  const isPaycheckCategory = (c: string | null) =>
    !!c && /paycheck|payroll/i.test(c);
  const incomeByCat = new Map<string, { total: number; txs: Tx[] }>();
  for (const t of filteredTxs) {
    if (t.amount <= 0 || isAnyTransfer(t) || t.distribution_override === "exclude" || lcOverride(t)) continue;
    if (!isIncomeCategory(t.category)) continue;
    if (t.usage === "Lennon Court" && !isPaycheckCategory(t.category)) continue;
    const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
    const cur = incomeByCat.get(cat);
    if (!cur) incomeByCat.set(cat, { total: t.amount, txs: [t] });
    else { cur.total += t.amount; cur.txs.push(t); }
  }
  const lcIncomeTxs = filteredTxs
    .filter((t) => t.usage === "Lennon Court" && t.amount > 0 && !isAnyTransfer(t) && t.distribution_override !== "exclude" && !isPaycheckCategory(t.category))
    .sort((a, b) => b.amount - a.amount);
  const lcIncomeItems: ExpandItem[] = lcIncomeTxs.map((t) => ({
    label: (t.payee?.trim() || "Unknown").slice(0, 50),
    amount: "$" + fmt(t.amount),
    positive: true,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: t.category && t.category !== "NA" ? t.category : null,
    tag: "LC",
  }));
  // One group per PARENT category ("Personal Income"), mirroring
  // buildExpenseCategoryGroups: a parent with sub-categories expands to them
  // (Paycheck, Bonus, …) and each of those to its transactions; a parent with
  // none expands straight to its transactions. No "Other" bucket.
  const incomeTxItem = (t: Tx, cat: string): ExpandItem => ({
    label: (t.payee?.trim() || "Unknown").slice(0, 50),
    amount: "$" + fmt(t.amount),
    positive: true,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: cat !== "Uncategorized" ? cat : null,
  });
  const incomeByParent = new Map<string, [string, { total: number; txs: Tx[] }][]>();
  for (const entry of incomeByCat.entries()) {
    const parent = entry[0].split(":")[0]!.trim() || entry[0];
    incomeByParent.set(parent, [...(incomeByParent.get(parent) ?? []), entry]);
  }
  const incomeCategoryGroups: ExpandGroup[] = [...incomeByParent.entries()]
    .map(([parent, subs]) => ({ parent, subs, total: subs.reduce((s, [, v]) => s + v.total, 0) }))
    .sort((a, b) => b.total - a.total)
    .map(({ parent, subs, total }) => ({
      label: parent,
      total: "$" + fmt(total),
      items:
        subs.length === 1 && subs[0]![0] === parent
          ? [...subs[0]![1].txs].sort((a, b) => b.amount - a.amount).map((t) => incomeTxItem(t, parent))
          : [...subs]
              .sort(([, a], [, b]) => b.total - a.total)
              .map(([cat, { total: subTotal, txs }]) => ({
                label: cat === parent ? "General" : cat.slice(parent.length + 1).trim() || parent,
                amount: "$" + fmt(subTotal),
                positive: true,
                tag: String(txs.length),
                children: [...txs].sort((a, b) => b.amount - a.amount).map((t) => incomeTxItem(t, cat)),
              })),
    }));
  if (lcIncomeItems.length > 0) {
    incomeCategoryGroups.push({
      label: "Lennon Court",
      total: "$" + fmt(lcIncomeTxs.reduce((s, t) => s + t.amount, 0)),
      items: lcIncomeItems,
    });
  }
  const txPeriodParams = dateRange.start && dateRange.end
    ? `period=custom&from=${dateRange.start}&to=${dateRange.end}`
    : `period=custom&to=${dateRange.end ?? ""}`;
  // Flat per-category summary rows (one row per category, not drilled into
  // transactions) — used by other cards (Total Cash Flow, Net) that expect a
  // single-level list rather than the two-level groups above.
  const topIncomeItems: ExpandItem[] = [
    ...[...incomeByCat.entries()]
      .sort(([, a], [, b]) => b.total - a.total)
      .map(([cat, { total, txs }]) => {
        if (txs.length === 1) {
          const t = txs[0]!;
          return {
            label: cat,
            amount: "$" + fmt(total),
            positive: true,
            txId: t.id,
            date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
            account: t.account,
            category: cat !== "Uncategorized" ? cat : null,
          };
        }
        return {
          label: cat,
          amount: "$" + fmt(total),
          positive: true,
          href: `/personal/transactions?${txPeriodParams}&category=${encodeURIComponent(cat)}`,
        };
      }),
    ...lcIncomeItems,
  ];

  const topSpendingItems: ExpandItem[] = filteredTxs
    .filter((t) => t.amount < 0 && !isAnyTransfer(t))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 10)
    .map((t) => ({
      label: (t.payee?.trim() || "Unknown").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: false,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
      category: t.category && t.category !== "NA" ? t.category : null,
    }));

  // ── Spending sub-row breakdowns for the Total Cash Flow widget
  // Net of refunds (e.g. a card's CLEAR credit against a CLEAR gift).
  const periodJamieGifts = filteredTxs
    .filter((t) => baseFilter(t) && isJamieGiftCategory(t.category))
    .reduce((s, t) => s + -t.amount, 0);
  const periodJamieGiftsItems: ExpandItem[] = filteredTxs
    .filter((t) => baseFilter(t) && isJamieGiftCategory(t.category))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .map((t) => ({
      label: (t.payee?.trim() || "Unknown").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: t.amount > 0,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    }));

  const isJamieLoanParty = (name: string) => JAMIE_LOAN_CATEGORIES.includes(`Private Loans:${name}`);
  const periodJamieLoans = [...privateLoanOutflowByParty.entries()]
    .filter(([name]) => isJamieLoanParty(name))
    .reduce((s, [, amt]) => s + amt, 0);
  // Group Jamie loans by month (newest first) so multi-month amounts show as monthly subtotals
  // When viewing a single month (thisMonth), show individual transactions; otherwise group by month
  const jamieLoanByMonth = new Map<string, number>();
  const jamieLoansByMonth = new Map<string, ExpandItem[]>();
  for (const r of periodPrivateLoanOutflowTxs) {
    if (!isJamieLoanParty(String(r.category ?? "").slice("Private Loans:".length).trim())) continue;
    const key = String(r.date).slice(0, 7);
    jamieLoanByMonth.set(key, (jamieLoanByMonth.get(key) ?? 0) + -Number(r.amount));
    if (!jamieLoansByMonth.has(key)) jamieLoansByMonth.set(key, []);
    jamieLoansByMonth.get(key)!.push({
      label: (String(r.payee ?? "").trim() || "Jamie").slice(0, 50),
      amount: "$" + fmt(Math.abs(Number(r.amount))),
      positive: false,
      txId: String(r.id),
      date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    });
  }
  // Money that came back IN under the same Jamie category (a pass-through, or
  // a repayment) nets against the month's loans-out above, and shows as its
  // own credit row so the math is visible instead of the outflow silently
  // shrinking with no explanation.
  for (const r of periodPrivateLoanInflowTxs) {
    if (!isJamieLoanParty(String(r.category ?? "").slice("Private Loans:".length).trim())) continue;
    const key = String(r.date).slice(0, 7);
    jamieLoanByMonth.set(key, (jamieLoanByMonth.get(key) ?? 0) - Number(r.amount));
    if (!jamieLoansByMonth.has(key)) jamieLoansByMonth.set(key, []);
    jamieLoansByMonth.get(key)!.push({
      label: (String(r.payee ?? "").trim() || "Jamie").slice(0, 50),
      amount: "$" + fmt(Number(r.amount)),
      positive: true,
      txId: String(r.id),
      date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    });
  }
  const periodJamieLoanItems: ExpandItem[] = range === "thisMonth" && jamieLoansByMonth.size === 1
    ? [...jamieLoansByMonth.values()][0] ?? []
    : [...jamieLoanByMonth.entries()]
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .map(([key, amt]) => {
          const [yr, mo] = key.split("-");
          // Attach the month's underlying transactions as children so the
          // monthly subtotal row expands inline to the individual loans.
          const kids = (jamieLoansByMonth.get(key) ?? [])
            .slice()
            .sort((a, b) => amountMag(b.amount) - amountMag(a.amount));
          return {
            label: `${MONTH_LABEL[Number(mo) - 1]} ${yr}`,
            amount: fmtShort(amt),
            positive: amt < 0,
            children: kids,
          };
        });

  const periodJamieTotal = periodJamieGifts + periodJamieLoans;
  // One Jamie total that opens into its two parts, each with its own subtotal
  // — Loans (net of anything paid back) and Gifts — so both sub-amounts show
  // under the larger total instead of one mixed list.
  const periodJamieAllItems: ExpandItem[] = jamieLoansAndGifts(
    { amount: periodJamieLoans, items: periodJamieLoanItems },
    { amount: periodJamieGifts, items: periodJamieGiftsItems },
  );

  // BoxingRX contributions: private loans/transfers TO BoxingRX (from loanTxData)
  const periodBoxingRxLoanAmt = [...privateLoanOutflowByParty.entries()]
    .filter(([name]) => /boxing[\s_-]*rx|boxingrx/i.test(name))
    .reduce((s, [, amt]) => s + amt, 0);
  const periodBoxingRxContribItems: ExpandItem[] = [
    ...periodPrivateLoanOutflowTxs
      .filter((r) => /boxing[\s_-]*rx|boxingrx/i.test(String(r.category ?? "").slice("Private Loans:".length).trim()))
      .map((r) => ({
        label: (String(r.payee ?? "").trim() || "BoxingRX").slice(0, 50),
        amount: fmtShort(-Number(r.amount)),
        positive: false,
        txId: String(r.id),
        date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      })),
    // Money back IN is listed once, as periodBoxingRxRepayItems below.
  ].sort((a, b) => amountMag(b.amount) - amountMag(a.amount));

  // BoxingRX expenses: BoxingRX-categorized transactions on personal accounts (from filteredTxs)
  const periodBoxingRxExpenseAmt = filteredTxs
    .filter((t) => t.amount < 0 && baseFilter(t) && isBoxingRxTx(t) && !isAnyTransfer(t))
    .reduce((s, t) => s + -t.amount, 0);
  const periodBoxingRxExpenseItems: ExpandItem[] = filteredTxs
    .filter((t) => t.amount < 0 && baseFilter(t) && isBoxingRxTx(t) && !isAnyTransfer(t))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .map((t) => ({
      label: (t.payee?.trim() || "Unknown").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: false,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
    }));

  // BoxingRX money coming BACK to personal accounts — so the card nets to what
  // BoxingRX still owes, not gross cash out. Two inflow sources, mirroring the
  // two outflow legs above:
  //   1. Loan repayments: Private Loans:Boxing RX… rows with a positive amount
  //      (business → personal). loanTxData is unsigned, so the outflow legs
  //      dropped these via the amount<0 filter; here we pick them back up.
  //   2. Expense refunds/reimbursements: BoxingRX-categorized positive rows on
  //      a personal account (not a transfer), offsetting personal-card charges.
  const periodBoxingRxRepayTxs = (loanTxData ?? []).filter((r) => {
    if (effectivePerson === "lennon") return false;
    const date = String(r.date ?? "");
    if (dateRange.start && date < dateRange.start) return false;
    if (dateRange.end && date > dateRange.end) return false;
    if (Number(r.amount) <= 0) return false;
    const name = String(r.category ?? "").slice("Private Loans:".length).trim();
    return /boxing[\s_-]*rx|boxingrx/i.test(name);
  });
  const periodBoxingRxRepayAmt = periodBoxingRxRepayTxs.reduce((s, r) => s + Number(r.amount), 0);
  const periodBoxingRxRepayItems: ExpandItem[] = periodBoxingRxRepayTxs
    .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)))
    .map((r) => ({
      label: `Repaid · ${(String(r.payee ?? "").trim() || "BoxingRX").slice(0, 42)}`,
      amount: fmtShort(Number(r.amount)),
      positive: true,
      txId: String(r.id),
      date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    }));
  const periodBoxingRxRefundTxs = filteredTxs.filter(
    (t) => t.amount > 0 && baseFilter(t) && isBoxingRxTx(t) && !isIncomeCategory(t.category) && !isLcIncomeTx(t),
  );
  const periodBoxingRxRefundAmt = periodBoxingRxRefundTxs.reduce((s, t) => s + t.amount, 0);
  const periodBoxingRxRefundItems: ExpandItem[] = periodBoxingRxRefundTxs
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .map((t) => ({
      label: `Refund · ${(t.payee?.trim() || "BoxingRX").slice(0, 42)}`,
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: true,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
    }));
  // Net still owed to Chris = (charges − refunds) + (loans out − repayments).
  // Gross loans out: periodBoxingRxLoanAmt already has the repayments netted in.
  const periodBoxingRxLoanGross = periodPrivateLoanOutflowTxs
    .filter((r) => /boxing[\s_-]*rx|boxingrx/i.test(String(r.category ?? "").slice("Private Loans:".length).trim()))
    .reduce((s, r) => s + -Number(r.amount), 0);
  const periodBoxingRxNet =
    periodBoxingRxExpenseAmt - periodBoxingRxRefundAmt + periodBoxingRxLoanGross - periodBoxingRxRepayAmt;

  // Merge BoxingRX personal card charges into the contributions card.
  // The business journal (contribRes) only captures cash capital transfers —
  // personal credit card charges categorized BoxingRX are missing from it.
  // Add them to byMonth/contribTxns then rebuild the trend+total so the card
  // matches what the waterfall already shows for BoxingRX spending.
  if (showBizCards) {
    for (const t of filteredTxs) {
      if (
        t.amount >= 0 ||
        !baseFilter(t) ||
        !isBoxingRxTx(t) ||
        isPrivateLoanCategory(t.category) ||
        isAnyTransfer(t)
      ) continue;
      const amount = -t.amount;
      const month = t.date.slice(0, 7);
      if (month.length < 7) continue;
      byMonth.set(month, (byMonth.get(month) ?? 0) + amount);
      contribTxns.push({
        date: t.date,
        name: t.payee ?? null,
        amount,
        href: `/personal/transactions/${t.id}`,
      });
    }
    // Rebuild trend and total with personal card charges merged in
    const CONTRIB_MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const sortedContribMonths = [...byMonth.keys()].sort();
    let contribCumul = 0;
    contribTrend = sortedContribMonths.map((m) => {
      const [yr, mo] = m.split("-");
      const label = `${CONTRIB_MONTH_NAMES[Number(mo) - 1]} '${yr.slice(2)}`;
      const monthAmt = byMonth.get(m) ?? 0;
      contribCumul += monthAmt;
      return { month: m, label, amount: monthAmt, cumulative: contribCumul };
    });
    contribTotal = contribCumul;
  }

  // BoxingRX personal loans (SoFi, Kinecta, etc — personal loans taken to fund BoxingRX)
  // Only payments made FROM personal accounts count. A SoFi payment out of the
  // Montier business checking (mirrored here via "Move to Personal") is the
  // BUSINESS's cash leaving — counting it alongside Chris's own Zelle funding
  // of that same loan double-counted ~$1,710/mo in the Spending tile.
  //
  // `!isAnyTransfer` is essential: this bucket is matched on PAYEE text, so
  // without it every principal leg of a Kinecta LOC payment (categorized
  // `Transfer:Kinecta LOC` / `Transfer:BOA Personal 5788`) got re-added to
  // totalCashOut even though periodSpending had correctly excluded it —
  // $50,866 of pure transfers counted as gym spending all-time, ~$1,120 in
  // July 2026 alone. It also drops `Private Loans:Boxing RX Loans*` rows,
  // which periodBoxingRxLoanAmt already counts, killing a second double-count.
  //
  // What survives is the INTEREST, which is exactly right per Chris's rule:
  // the interest is what the line cost to fund the gym; the principal moving
  // between his own accounts is just his own money.
  const isBrxPersonalLoanRow = (t: Tx) =>
    t.amount < 0 &&
    t.distribution_override !== "exclude" &&
    !lcOverride(t) &&
    !isAnyTransfer(t) &&
    /sofi|kinecta/i.test(t.payee ?? "") &&
    !bizScopedAcctNamesLower.has(t.account.toLowerCase().trim()) &&
    // Already counted in its own bucket below.
    !isBoxingRxTx(t) &&
    !isJamieGiftCategory(t.category) &&
    !isFixedLoanCategory(t.category);
  const periodBrxPersonalLoanTxs = filteredTxs.filter(isBrxPersonalLoanRow);
  const periodBrxPersonalLoanIds = new Set(periodBrxPersonalLoanTxs.map((t) => t.id));
  const periodBrxPersonalLoansAmt = periodBrxPersonalLoanTxs.reduce((s, t) => s + -t.amount, 0);
  const periodBrxPersonalLoanItems: ExpandItem[] = periodBrxPersonalLoanTxs
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .map((t) => ({
      label: (t.payee?.trim() || "Unknown").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: false,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
    }));

  const periodPersonalLoansAmount = Math.max(0, periodPrivateLoanOutflows - periodJamieLoans - periodBoxingRxLoanAmt);
  // Subtotal per party AND month (newest first) so multi-month accumulations
  // (e.g. the Jamie joint-account monthly true-ups) read as "how much each
  // month" instead of one lump sum under the current period's total.
  const personalLoanByPartyMonth = new Map<string, number>();
  const personalLoanTxnsByKey = new Map<string, ExpandItem[]>();
  for (const r of periodPrivateLoanOutflowTxs) {
    const name = String(r.category ?? "").slice("Private Loans:".length).trim() || "Unknown";
    if (isJamieLoanParty(name) || /boxing[\s_-]*rx|boxingrx/i.test(name)) continue;
    const key = `${String(r.date).slice(0, 7)}|${name}`;
    personalLoanByPartyMonth.set(key, (personalLoanByPartyMonth.get(key) ?? 0) + -Number(r.amount));
    if (!personalLoanTxnsByKey.has(key)) personalLoanTxnsByKey.set(key, []);
    personalLoanTxnsByKey.get(key)!.push({
      label: (String(r.payee ?? "").trim() || name).slice(0, 50),
      amount: "$" + fmt(Math.abs(Number(r.amount))),
      positive: false,
      txId: String(r.id),
      date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    });
  }
  // Money that came back IN under the same party/category (a pass-through or
  // repayment) nets against that party's month above, shown as its own
  // credit row so the math is visible.
  for (const r of periodPrivateLoanInflowTxs) {
    const name = String(r.category ?? "").slice("Private Loans:".length).trim() || "Unknown";
    if (isJamieLoanParty(name) || /boxing[\s_-]*rx|boxingrx/i.test(name)) continue;
    const key = `${String(r.date).slice(0, 7)}|${name}`;
    personalLoanByPartyMonth.set(key, (personalLoanByPartyMonth.get(key) ?? 0) - Number(r.amount));
    if (!personalLoanTxnsByKey.has(key)) personalLoanTxnsByKey.set(key, []);
    personalLoanTxnsByKey.get(key)!.push({
      label: (String(r.payee ?? "").trim() || name).slice(0, 50),
      amount: "$" + fmt(Number(r.amount)),
      positive: true,
      txId: String(r.id),
      date: new Date(String(r.date) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    });
  }
  const periodPersonalLoanItems: ExpandItem[] = [...personalLoanByPartyMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, amt]) => {
      const [m, name] = key.split("|");
      const [yr, mo] = m.split("-");
      // Underlying transactions for this party·month subtotal — expand inline.
      const kids = (personalLoanTxnsByKey.get(key) ?? [])
        .slice()
        .sort((a, b) => amountMag(b.amount) - amountMag(a.amount));
      return {
        label: `${name} · ${MONTH_LABEL[Number(mo) - 1]} ${yr}`,
        amount: fmtShort(amt),
        positive: amt < 0,
        children: kids,
      };
    });

  // ── Total Cash Flow widget: split "Everyday Spending" from real interest
  // and from credit-card principal payments, so the widget can show
  // Everyday Spending (actual spending) separately from a "Debt Principal
  // Paid" line (real cash out, but not spending — it lowers debt instead).
  // Credit card payments (paying down your own card balance) — real cash
  // leaving the account, but not "spending": the purchases were already
  // counted as spending when they posted. So they count NOWHERE in the cash
  // flow: not in Spending, and (since 11/28/2026) not in Principal Loan
  // Payments or totalCashOut either. Counting the payment as well as the
  // purchases it pays for double-counted every card dollar (about $8.2k in
  // Nov 2026, all Amex) — and only for cards whose bank description matched
  // the word list above, so Amex was hit while Citi/Barclays weren't. These
  // rows are still found (below) so they can be kept out of Spending. Some CC payments are already
  // categorized as transfers (isAnyTransfer) and were never in periodSpending;
  // others slip through uncategorized and sit inside periodSpending —
  // periodCcPaymentAlreadyInSpending tracks that subset so it is carved out of
  // Personal Spending instead of being counted twice in Expenses.
  const isCcPaymentRow = (t: Tx) =>
    t.amount < 0 &&
    isCcPaymentPayee(t.payee) &&
    !isBusinessAccount(t.account) &&
    !matchedInterestTxIds.has(t.id) &&
    t.distribution_override !== "exclude" &&
    !lcOverride(t) &&
    // A row another bucket already counts stays there. Private-loan rows are
    // counted (or deliberately left out) through loanTxData.
    !isBrxPersonalLoanRow(t) &&
    !isPrivateLoanCategory(t.category) &&
    !(baseFilter(t) && (isFixedLoanCategory(t.category) || isBoxingRxTx(t) || isJamieGiftCategory(t.category)));
  const periodCcPaymentTxs = filteredTxs.filter(isCcPaymentRow);
  const periodCcPaymentIds = new Set(periodCcPaymentTxs.map((t) => t.id));
  const periodCcPaymentAlreadyInSpending = periodCcPaymentTxs
    .filter((t) => !isAnyTransfer(t))
    .reduce((s, t) => s + -t.amount, 0);

  // Everything in trueSpending that no other Expenses bucket counts. BoxingRX
  // refunds sit in trueSpending (via periodRefunds) but are netted in the
  // BoxingRX bucket, so they're added back here rather than netted twice; the
  // SoFi/Kinecta and card-payment rows have buckets of their own.
  const periodPersonalSpendingAmount = Math.max(
    0,
    trueSpending -
      periodJamieGifts -
      (periodBoxingRxExpenseAmt - periodBoxingRxRefundAmt) -
      periodBrxPersonalLoansAmt -
      periodCcPaymentAlreadyInSpending,
  );
  // Drill-down for the waterfall's Personal Spending row. Mirror the headline's
  // spending basis (periodSpending → trueSpending): apply baseFilter (drops
  // transfers, excluded rows, lennon overrides), drop Jamie gifts + BoxingRX
  // (broken out separately) and fixed-loan principal (removed from trueSpending).
  // Show every matching row — no cap — so the list reconciles to the headline
  // (the only residual is the non-transaction interest add-back). Previously this
  // was capped at the 10 largest rows, so the visible items summed to far less
  // than the headline.
  const periodPersonalSpendingTxs = filteredTxs
    .filter((t) =>
      t.amount < 0 && baseFilter(t) && !isJamieGiftCategory(t.category) && !isBoxingRxTx(t) && !isFixedLoanCategory(t.category) &&
      !periodBrxPersonalLoanIds.has(t.id) && !periodCcPaymentIds.has(t.id))
    .sort((a, b) => a.amount - b.amount);
  const periodPersonalSpendingItems: ExpandItem[] = periodPersonalSpendingTxs.map((t) => ({
    label: (t.payee?.trim() || "Unknown").slice(0, 50),
    amount: "$" + fmt(Math.abs(t.amount)),
    positive: false,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: t.category && t.category !== "NA" ? t.category : null,
  }));
  // Refunds/credits (e.g. Amex statement credits like "Platinum Hotel Credit" or
  // "Platinum Digital Entertainment Credit") use the same netting basis as the
  // headline (periodRefunds: baseFilter, not income, not a Lennon Court credit —
  // no category-specific exclusions, since periodRefunds is unscoped too).
  // Folding them into the category grouping below lets a credit net against its
  // own category (e.g. a Fine Hotels & Resorts credit shows under Travel:Hotel
  // next to the hotel charge) instead of landing in a disconnected bucket.
  const periodPersonalCreditTxs = filteredTxs.filter(
    (t) => t.amount > 0 && baseFilter(t) && !isIncomeCategory(t.category) && !isLcIncomeTx(t) && !isBoxingRxTx(t) && !isJamieGiftCategory(t.category),
  );

  // Everyday Spending = Personal Spending minus the interest inside it (the
  // debt_history-only add-back plus interest transactions among its own rows)
  // and minus loan-principal rows (e.g. the Berkshire HELOC split's
  // "[Principal]" leg), which belong under Debt Principal Paid.
  const personalSpendingIds = new Set(periodPersonalSpendingTxs.map((t) => t.id));
  const interestInPersonalSpending =
    periodInterestAddBack +
    periodPersonalSpendingTxs.filter((t) => interestTxnIds.has(t.id)).reduce((s, t) => s + -t.amount, 0);
  const principalSpendingIds = new Set(
    [...periodPersonalSpendingTxs, ...periodBrxPersonalLoanTxs].filter((t) => isPrincipalCategory(t.category)).map((t) => t.id),
  );
  const principalInPersonalSpending = periodPersonalSpendingTxs
    .filter((t) => principalSpendingIds.has(t.id))
    .reduce((s, t) => s + -t.amount, 0);
  const principalInBrxPersonalLoans = periodBrxPersonalLoanTxs
    .filter((t) => principalSpendingIds.has(t.id))
    .reduce((s, t) => s + -t.amount, 0);
  const cfEverydaySpendingAmount = Math.max(
    0,
    periodPersonalSpendingAmount - interestInPersonalSpending - principalInPersonalSpending,
  );
  const cfEverydaySpendingItems: ExpandItem[] = periodPersonalSpendingItems.filter(
    (item) =>
      !interestTxnIds.has(item.txId ?? "") &&
      !periodCcPaymentIds.has(item.txId ?? "") &&
      !principalSpendingIds.has(item.txId ?? ""),
  );

  // Loan & Credit Card Interest = interest that actually posted: real interest
  // charges (transaction-based + the debt_history-only remainder folded into
  // trueSpending) + BoxingRX's SoFi/Kinecta interest paid from a personal
  // account (its principal rows go to Debt Principal Paid). Interest the
  // business paid is left out — it's on Business, not Chris's money.
  const cfLoanCardInterestAmount =
    interestInPersonalSpending + periodBrxPersonalLoansAmt - principalInBrxPersonalLoans;
  const cfLoanCardInterestItems: ExpandItem[] = groupInterestByBank([
    ...interestTxnItems.filter((item) => personalSpendingIds.has(item.txId ?? "")),
    ...periodBrxPersonalLoanItems.filter((item) => !principalSpendingIds.has(item.txId ?? "")),
  ]);
  // Interest that built up but never posted as a charge: the rate × balance
  // estimates (e.g. TD Mortgage in forbearance adds it to the balance). It has
  // its own row in the Cash Flow waterfall, right after the "After Spending"
  // subtotal, so every row above that is real money. Posted + accrued = the
  // old single row.
  const cfInterestAccruedAmount = periodInterestAccrued;
  const cfInterestAccruedSub = "built up, never charged · estimate";

  // Debt Principal Paid = real cash out that lowers debt rather than being
  // spending: fixed-loan (mortgage/auto/student) principal and loan-principal
  // rows. Shown last since it isn't part of "actual spending" above it.
  // Credit-card payments are NOT here: the purchases they pay for already
  // count as spending (see periodCcPaymentTxs). /global and Business leave
  // card payments out of principal the same way.
  // Plus the principal leg of a split loan payment filed as a transfer
  // ("[Principal] Kinecta Personal LOC" → "Transfer:Kinecta LOC"). Spending
  // rightly skips transfers, but it is still loan principal paid. /global's
  // Principal Loan Payments row takes the same rows.
  const periodTransferPrincipalTxs = filteredTxs.filter(
    (t) =>
      t.amount < 0 &&
      isAnyTransfer(t) &&
      (/^\s*\[principal\]/i.test(t.payee ?? "") || isPrincipalCategory(t.category)) &&
      !isPrivateLoanCategory(t.category) &&
      t.distribution_override !== "exclude" &&
      !lcOverride(t) &&
      !isBusinessAccount(t.account) &&
      !principalSpendingIds.has(t.id) &&
      !periodCcPaymentIds.has(t.id),
  );
  const periodTransferPrincipalAmt = periodTransferPrincipalTxs.reduce((s, t) => s + -t.amount, 0);
  // Large Paydowns (lib/large-paydowns.ts): a payment to a loan or credit line
  // beyond its regular payment ("Kinecta LOC" −$20,000). A transfer, so no row
  // above counts it; shown in the waterfall's principal block, before the
  // final "Cash Flow" subtotal.
  const paydownRules = makeLargePaydownRules((debtAccData ?? []) as PaydownDebtAccount[]);
  const periodTransferPrincipalIds = new Set(periodTransferPrincipalTxs.map((t) => t.id));
  const periodLargePaydownTxsAll = filteredTxs
    .filter(
      (t) =>
        t.amount < 0 &&
        isAnyTransfer(t) &&
        t.distribution_override !== "exclude" &&
        !lcOverride(t) &&
        !isBusinessAccount(t.account) &&
        !periodCcPaymentIds.has(t.id) &&
        !periodTransferPrincipalIds.has(t.id) &&
        paydownRules.isLargePersonalPaydown(t),
    )
    .sort((a, b) => a.amount - b.amount);
  // "S" switch on: the paydowns the severance paid for go too — they only
  // happened because it arrived (lib/severance-debt.ts severancePaidByTx).
  // Same matches the Debt Added card puts back on the balances.
  const severanceDebtEffect = await severanceDebtEffectPromise;
  const largePaydownsNoSeverance = withoutSeverancePaid(
    periodLargePaydownTxsAll,
    severancePaidByTx(severanceDebtEffect.addBack),
    (t) => t.id,
    (t) => -t.amount,
    (t, abs) => ({ ...t, amount: -abs }),
  );
  const periodLargePaydownTxs = severanceExcluded ? largePaydownsNoSeverance.rows : periodLargePaydownTxsAll;
  const severancePaydownRemoved = severanceExcluded ? largePaydownsNoSeverance.removed : 0;
  const periodLargePaydownAmt = periodLargePaydownTxs.reduce((s, t) => s + -t.amount, 0);
  const periodLargePaydownItems: ExpandItem[] = periodLargePaydownTxs.map((t) => ({
    label: (t.payee?.trim() || "Loan paydown").slice(0, 50),
    amount: "$" + fmt(Math.abs(t.amount)),
    positive: false,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: t.category && t.category !== "NA" ? t.category : null,
  }));
  const cfDebtPrincipalAmount =
    periodFixedLoanPayments + principalInPersonalSpending + principalInBrxPersonalLoans + periodTransferPrincipalAmt;
  const cfDebtPrincipalItems: ExpandItem[] = [
    ...periodFixedLoanPaymentItems,
    ...periodPersonalSpendingItems.filter((item) => principalSpendingIds.has(item.txId ?? "")),
    ...periodBrxPersonalLoanItems.filter((item) => principalSpendingIds.has(item.txId ?? "")),
    ...periodTransferPrincipalTxs.map((t) => ({
      label: (t.payee?.trim() || "Loan principal").slice(0, 50),
      amount: "$" + fmt(Math.abs(t.amount)),
      positive: false,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
      category: t.category && t.category !== "NA" ? t.category : null,
    })),
  ];

  // Waterfall running nets — this is the "Cash Flow" tab's own step-by-step
  // total. Its BoxingRX row counts real gym expenses only (periodBoxingRxLoanAmt,
  // Chris's own loan contributions into BoxingRX, is deliberately left out —
  // it's still his own money, not gone, matching totalCashOut's treatment
  // below), so this waterfall's Savings now equals Income − totalCashOut:
  // one bottom-line "how much cash actually changed" number across the page,
  // instead of the waterfall and the Expenses/Cash Flow Trend tiles disagreeing
  // by exactly the BoxingRX contribution amount every month.
  // New order: Everyday Spending → Interest → Jamie → Private Loans → BoxingRX
  // are "actual spending"; Debt Principal Paid is real cash out but not
  // spending (it lowers debt), so it comes last, right before Savings.
  const cfNet1 = periodIncome - cfEverydaySpendingAmount;
  const cfNet2 = cfNet1 - cfLoanCardInterestAmount;
  const cfNet3 = cfNet2 - periodJamieTotal;
  const cfNet4 = cfNet3 - periodPersonalLoansAmount;
  const cfNet5 = cfNet4 - (periodBoxingRxExpenseAmt - periodBoxingRxRefundAmt);
  // Real spending: everything above Debt Principal Paid (= Income − cfNet5,
  // the waterfall's "After Spending"). Accrued interest (cfInterestAccruedAmount)
  // never left an account, so it isn't spending.
  const cfSpendingTotal = periodIncome - cfNet5;
  // The bottom line (Chris, 11/28/2026): after spending, then accrued
  // interest, then every principal paydown (regular + Large Paydowns). The
  // waterfall's final "Cash Flow" row, the hero's big number and the "More
  // went out than came in" alert all quote this one figure.
  const cfLargePaydownShown = periodLargePaydownAmt > 0.5 ? periodLargePaydownAmt : 0;
  const cfCashFlowTotal = cfNet5 - cfInterestAccruedAmount - cfDebtPrincipalAmount - cfLargePaydownShown;

  // Cash Flow cards (the overview's top section). They split the same chain as
  // the waterfall above, so Normal + Extra + Interest + Jamie + BoxingRX +
  // Principal always add up to Income − Left Over. "Extra" is an everyday
  // charge outside the usual monthly rhythm (lib/extra-spend.ts), plus money lent out.
  const cfEverydayTxs = periodPersonalSpendingTxs.filter(
    (t) => !interestTxnIds.has(t.id) && !periodCcPaymentIds.has(t.id) && !principalSpendingIds.has(t.id),
  );
  const cfIsExtra = makeIsExtra(
    allTxs.filter((t) => t.amount < 0).map((t) => ({ category: t.category, payee: t.payee, date: t.date, amount: -t.amount })),
    now,
  );
  const cfExtraTxs = cfEverydayTxs.filter((t) => cfIsExtra({ category: t.category, payee: t.payee, amount: -t.amount, date: t.date }));
  const cfExtraTxIds = new Set(cfExtraTxs.map((t) => t.id));
  const cfExtraAmount = cfExtraTxs.reduce((s, t) => s + -t.amount, 0) + periodPersonalLoansAmount;
  const cfExtraItems: ExpandItem[] = [
    ...periodPersonalSpendingItems.filter((i) => cfExtraTxIds.has(i.txId ?? "")),
    ...periodPersonalLoanItems,
  ];
  const cfNormalAmount = Math.max(0, cfEverydaySpendingAmount - (cfExtraAmount - periodPersonalLoansAmount));
  const cfBrxGymAmount = periodBoxingRxExpenseAmt - periodBoxingRxRefundAmt;

  // Total of ALL cash outflows — used by the Spending tile so that
  // Income − Spending = Net Cash Flow (simple, consistent math).
  // periodFixedLoanPayments are included here (not in trueSpending) so the
  // full mortgage/loan cash out is visible in the Spending tile and drill-down.
  //
  // BoxingRX loan draws/repayments (periodBoxingRxLoanAmt/RepayAmt) are
  // deliberately EXCLUDED here — money moving between Chris's own personal
  // accounts and his own business, and back, isn't an expense (an "Online
  // Banking transfer to CHK 7793" / "Zelle payment to MONTIER MARTIAL ARTS
  // LLC" categorized Private Loans:Boxing RX Loans is a loan, not spending).
  // The full picture including those loan legs still lives in the dedicated
  // "BoxingRX (net owed)" tile (periodBoxingRxNet, above) and the Cash Flow
  // waterfall's honestly-labeled "contributions + expenses" row.
  const totalCashOut =
    periodPersonalSpendingAmount +
    periodPersonalLoansAmount +
    periodJamieTotal +
    periodBoxingRxExpenseAmt +
    periodBrxPersonalLoansAmt -
    periodBoxingRxRefundAmt +
    periodFixedLoanPayments +
    periodInterestAccrued;
  // Credit card payments are deliberately not in totalCashOut: the purchases
  // they pay for are already in periodPersonalSpendingAmount, so adding the
  // payment too counted each card dollar twice. See periodCcPaymentTxs above.
  // Grouped drill-down: each bucket carries its own subtotal so the tile
  // reads as a story ("everyday spending $4.5k, loans to Jamie $5.8k, …")
  // instead of a wall of mixed rows that don't visibly sum to the headline.
  // Loan draws/repayments excluded — see totalCashOut comment above.
  const periodBrxTotalGross = periodBoxingRxExpenseAmt + periodBrxPersonalLoansAmt;
  const periodBrxTotal = periodBrxTotalGross - periodBoxingRxRefundAmt;
  // Sorted newest-first so a refund lands next to the charge it offsets
  // instead of trailing after every outflow.
  const periodBrxItems: ExpandItem[] = [
    ...periodBoxingRxExpenseItems,
    ...periodBrxPersonalLoanItems,
    ...periodBoxingRxRefundItems,
  ].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime());

  // Category-grouped expenses (debits and credits already netted together,
  // see periodPersonalCreditTxs above) for the spending section
  // of cashOutGroups. Rolled up one level of the category tree — same
  // reasoning and the same groupHeroRows algorithm as the hero band's
  // breakdown (see heroOutRows above) — so "Shopping" is one row holding
  // Electronics / Clothing / Books instead of three leaf rows competing for
  // the same slots. A leaf category's own items (individual transactions)
  // become that sub-row's children, so the tile still drills three levels
  // deep: parent → sub-category → transaction.
  const spendingGroupsFor = (txs: Tx[]): (ExpandGroup & { totalRaw: number })[] => {
    const categoryGroups = buildExpenseCategoryGroups(txs, isAccountNameCategory);
    const itemsByLeaf = new Map(categoryGroups.map((cg) => [cg.category, cg.items]));
    return groupHeroRows(
      categoryGroups.map((cg) => ({ path: cg.category, amount: cg.totalRaw })),
      (path) => itemsByLeaf.get(path),
      false,
      (n) => (n < 0 ? "-$" : "$") + fmt(Math.abs(n)),
    ).map((row) => ({
      label: row.label,
      total: (row.amount < 0 ? "-$" : "$") + fmt(Math.abs(row.amount)),
      totalRaw: row.amount,
      items: row.items ?? [],
    }));
  };

  // Every row — category buckets and the special aggregate rows below —
  // carries its raw signed amount so the whole tile can sort largest to
  // smallest in one pass instead of category rows being sorted among
  // themselves while the aggregate rows (loans, interest, BoxingRX, …) sit in
  // a fixed order regardless of size.
  // withPrincipal=false is the Expenses tile: every Debt Principal Paid row
  // (loan payments, loan-principal rows) leaves, so the two tiles' lists
  // never show the same row. Card payments are in neither (see totalCashOut).
  const cashOutGroups = (withPrincipal: boolean): ExpandGroup[] => {
    const isSpending = (id: string | undefined) => withPrincipal || !principalSpendingIds.has(id ?? "");
    const brxItems = periodBrxItems.filter((item) => isSpending(item.txId));
    const brxTotal = periodBrxTotal - (withPrincipal ? 0 : principalInBrxPersonalLoans);
    return [
      ...spendingGroupsFor([...periodPersonalSpendingTxs.filter((t) => isSpending(t.id)), ...periodPersonalCreditTxs]),
      // periodInterestAddBack is already included in periodPersonalSpendingAmount via trueSpending,
      // so it's not shown separately here to avoid double-counting.
      ...(withPrincipal && periodFixedLoanPayments > 0
        ? [{ label: "Loan payments (mortgage / auto)", total: fmtShort(periodFixedLoanPayments), totalRaw: periodFixedLoanPayments, items: periodFixedLoanPaymentItems }]
        : []),
      ...(periodInterestAccrued > 0
        ? [{
            label: "Accrued interest (no cash paid)",
            total: fmtShort(periodInterestAccrued),
            totalRaw: periodInterestAccrued,
            items: periodInterestAccruedItems,
          }]
        : []),
      ...(periodJamieTotal > 0
        ? [{ label: "Loans & gifts to Jamie", total: fmtShort(periodJamieTotal), totalRaw: periodJamieTotal, items: periodJamieAllItems }]
        : []),
      // Gated on activity (any items), not periodBrxTotal > 0 — now that the
      // total nets repayments/refunds against outflows, a month where the gym
      // paid back more than it cost (e.g. a $5,400 repayment against ~$2,300
      // of charges) has a negative net. Gating on the sign hid the whole row,
      // making the repayment invisible even though it was the entire story.
      ...(brxItems.length > 0
        ? [{
            label: "BoxingRX (gym)",
            total: fmtShort(brxTotal),
            totalRaw: brxTotal,
            items: brxItems,
          }]
        : []),
      ...(periodPersonalLoansAmount > 0
        ? [{ label: "Other loans out", total: fmtShort(periodPersonalLoansAmount), totalRaw: periodPersonalLoansAmount, items: periodPersonalLoanItems }]
        : []),
    ]
      .sort((a, b) => b.totalRaw - a.totalRaw)
      .map(({ totalRaw: _totalRaw, ...g }) => g);
  };

  // "Expenses" tile shows real spending only — fixed-loan principal isn't
  // spending, it's debt paydown (the house/car itself was already counted
  // when it happened). Card payments aren't in either tile. That split has its own "Debt Principal Paid" tile instead.
  // totalCashOut itself is untouched, so Cash Flow Trend, the overspending
  // alert, and Total Cash Flow's Savings (all = Income − totalCashOut)
  // still agree — this only changes how the total is split across tiles.
  // (Transfer-filed principal legs were never in totalCashOut, so they don't come off it.)
  const expensesOnlyTotal = totalCashOut - (cfDebtPrincipalAmount - periodTransferPrincipalAmt);
  const expensesOnlyGroups = cashOutGroups(false);

  // ── Cash Flow Trend bars: the same rule as the totals ─────────────────────
  // totalCashOut = periodSpending + interest add-back + loans out (net, not
  // BoxingRX) + accrued interest + card payments that aren't already spending,
  // so a bar is those pieces over its own dates. Each in-range bar is the
  // growth of that running total, so the bars add up to Income and
  // totalCashOut exactly; the context months of a one-month range stand alone.
  const netLoansOutFor = (start: string | null, end: string) => {
    if (effectivePerson === "lennon") return 0;
    const netByParty = new Map<string, number>();
    for (const r of loanTxData ?? []) {
      const date = String(r.date ?? "");
      if ((start && date < start) || date > end) continue;
      const name = String(r.category ?? "").slice("Private Loans:".length).trim() || "Unknown";
      if (/boxing[\s_-]*rx|boxingrx/i.test(name)) continue;
      netByParty.set(name, (netByParty.get(name) ?? 0) - Number(r.amount));
    }
    return [...netByParty.values()].reduce((s, v) => s + Math.max(0, v), 0);
  };
  const cashFlowFor = (start: string | null, end: string) => {
    let income = 0, gross = 0, refunds = 0;
    for (const t of allTxs) {
      if ((start && t.date < start) || t.date > end) continue;
      if (helocAccountNames.size > 0 && (helocAccountNames.has(t.account) || helocAccountNames.has(t.plaid_account_id ?? ""))) continue;
      // Card payments count nowhere, same as totalCashOut: the purchases are
      // already in gross. (Uncategorized ones pass baseFilter, so skip them
      // before it.)
      if (isCcPaymentRow(t)) continue;
      if (!baseFilter(t)) continue;
      if (t.amount < 0) gross += -t.amount;
      else if (isIncomeCategory(t.category) || isLcIncomeTx(t)) income += t.amount;
      else refunds += t.amount;
    }
    const perAcc = interestPerAccFor(start, end);
    let addBack = 0;
    for (const r of perAcc.values()) if (r.interest > 0) addBack += r.historyOnly;
    const accrued = start ? accrualEstimatesFor(start, end, perAcc).reduce((s, x) => s + x.interest, 0) : 0;
    return {
      income,
      out: Math.max(0, gross - refunds) + addBack + netLoansOutFor(start, end) + accrued,
    };
  };
  const monthEndOf = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return `${key}-${pad2(new Date(y, m, 0).getDate())}`;
  };
  // A single-month range pads 2 prior months into the chart for trend context
  // (see chartMonthKeys above). Those context months must NOT be counted in
  // the card's headline totals — the header says "This Month", so Income /
  // Spending / Net only sum the months the picker actually selected.
  const inRangeChartKeys = new Set(
    chartMonthKeys.filter((k) => {
      if (range === "allTime" || !dateRange.start) return true;
      const startKey = dateRange.start.slice(0, 7);
      const endKey = (dateRange.end ?? ymd(now)).slice(0, 7);
      return k >= startKey && k <= endKey;
    }),
  );
  const lastInRangeKey = chartMonthKeys.filter((k) => inRangeChartKeys.has(k)).pop();
  const chartMonthlyData: Array<{ key: string; month: string; income: number; spending: number; net: number }> = [];
  let chartPrev: { income: number; out: number } | null = null;
  for (const key of chartMonthKeys) {
    let f: { income: number; out: number };
    if (!inRangeChartKeys.has(key)) {
      f = cashFlowFor(`${key}-01`, monthEndOf(key));
    } else {
      if (!chartPrev) {
        const before = ymd(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 0));
        chartPrev = dateRange.start && dateRange.start > before ? { income: 0, out: 0 } : cashFlowFor(dateRange.start, before);
      }
      const cum = key === lastInRangeKey ? { income: periodIncome, out: totalCashOut } : cashFlowFor(dateRange.start, monthEndOf(key));
      f = { income: cum.income - chartPrev.income, out: cum.out - chartPrev.out };
      chartPrev = cum;
    }
    chartMonthlyData.push({ key, month: monthLabel(key), income: f.income, spending: f.out, net: f.income - f.out });
  }
  let chartCumNet = 0;
  const chartCumulativeNet = chartMonthlyData.map((m) => {
    chartCumNet += m.net;
    return { month: m.month, value: Math.round(chartCumNet) };
  });
  const inRangeChartMonths = chartMonthlyData.filter((m) => inRangeChartKeys.has(m.key));
  const totalChartIncome = inRangeChartMonths.reduce((s, m) => s + m.income, 0);

  // ── Drill-down behind each Cash Flow bar (tap a month → Income / Spending
  // → category → transaction). Same rows cashFlowFor counts for that bar:
  // income is the income-category credits, spending is every other row netted
  // by category (refunds come off their category). Interest and money lent out
  // aren't single rows, so whatever the bar holds beyond the listed rows is
  // one "Interest & loans out" line and the groups add up to the bar.
  const chartMonthDrill: MonthDrillMap = {};
  {
    const fromQs = `&from=${encodeURIComponent("/personal")}`;
    const rangeEnd = dateRange.end ?? ymd(now);
    for (const m of chartMonthlyData) {
      const key = m.key;
      const clip = inRangeChartKeys.has(key) && !!dateRange.start;
      const incomeRows: { group: string; item: MonthDrillItem }[] = [];
      const spendRows: { group: string; item: MonthDrillItem }[] = [];
      for (const t of allTxs) {
        if (monthKey(t.date) !== key) continue;
        if (clip && (t.date < (dateRange.start as string) || t.date > rangeEnd)) continue;
        if (helocAccountNames.size > 0 && (helocAccountNames.has(t.account) || helocAccountNames.has(t.plaid_account_id ?? ""))) continue;
        if (isCcPaymentRow(t)) continue;
        if (!baseFilter(t)) continue;
        const isIncome = t.amount > 0 && (isIncomeCategory(t.category) || isLcIncomeTx(t));
        const group = drillGroupName(t.category);
        const item: MonthDrillItem = {
          id: t.id,
          date: t.date,
          label: t.payee ?? "",
          sub: drillSubName(t.category, group),
          amount: isIncome ? t.amount : -t.amount,
          href: `/personal/transactions?txId=${t.id}${fromQs}`,
        };
        (isIncome ? incomeRows : spendRows).push({ group, item });
      }
      chartMonthDrill[key] = {
        income: withRemainder(groupDrill(incomeRows), m.income, "Other income", "Income counted for this month that isn't a single transaction here."),
        spending: withRemainder(
          groupDrill(spendRows),
          m.spending,
          "Interest & loans out",
          "Interest charged on your loans and cards, plus money lent out this month. These come from balances and loan records, not single transactions.",
        ),
        href: `/personal/transactions?month=${key}`,
      };
    }
  }

  // ── Breakdown behind the hero band's "$X in / $Y spent"
  // The rows have to add up to the two figures the band prints, so they are
  // built from the same transaction sets that produced them rather than from
  // the nearest-looking card:
  //   in    = periodIncome      → income categories + the Lennon Court bucket
  //   spent = cfSpendingTotal   → the Cash Flow waterfall's spending rows
  //           (see heroOutRows below). Loan principal is not spending and
  //           sits on the hero's own "to principal · left over" line.
  //
  // Rows are grouped one level of the category tree up (lib/hero-groups.ts), so
  // "Dining & Drinks" is one row holding Restaurants / Fast Food / Coffee Shops
  // rather than three siblings listed side by side. Same fix, same reason, as
  // the Business hero.
  // A refund sitting inside a spending bucket keeps its own positive sign, so
  // the rows visibly net the way the bucket's subtotal does.
  const heroTxItems = (txs: Tx[]): ExpandItem[] =>
    [...txs]
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .map((t) => ({
        label: (t.payee?.trim() || "Unknown").slice(0, 50),
        amount: "$" + fmt(Math.abs(t.amount)),
        positive: t.amount > 0,
        txId: t.id,
        date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        account: t.account,
        category: t.category && t.category !== "NA" ? t.category : null,
      }));

  // Bucket a transaction list by its FULL category path, folding the rows that
  // store an account name in the category column ("Barclays", "Capital One" —
  // Quicken/Simplifi transfer artefacts) into Uncategorized, exactly as
  // buildExpenseCategoryGroups does for the cards below.
  const heroBucketsFrom = (txs: Tx[], sign: 1 | -1) => {
    const byPath = new Map<string, Tx[]>();
    for (const t of txs) {
      const cat =
        t.category && t.category !== "NA" && !isAccountNameCategory(t.category)
          ? t.category
          : "Uncategorized";
      const arr = byPath.get(cat) ?? [];
      arr.push(t);
      byPath.set(cat, arr);
    }
    return {
      buckets: [...byPath.entries()].map(([path, list]) => ({
        path,
        amount: list.reduce((s, t) => s + sign * t.amount, 0),
      })),
      txsFor: byPath,
    };
  };

  const heroIncome = heroBucketsFrom(
    filteredTxs.filter(
      (t) =>
        t.amount > 0 &&
        !isAnyTransfer(t) &&
        t.distribution_override !== "exclude" &&
        !lcOverride(t) &&
        isIncomeCategory(t.category) &&
        !(t.usage === "Lennon Court" && !isPaycheckCategory(t.category)),
    ),
    1,
  );

  const heroInRows: HeroRow[] = [
    ...groupHeroRows(
      heroIncome.buckets,
      (path) => heroTxItems(heroIncome.txsFor.get(path) ?? []),
      true,
      (n) => (n < 0 ? "-$" : "$") + fmt(Math.abs(n)),
    ),
    ...(lcIncomeTxs.length > 0
      ? [{
          label: "Lennon Court",
          amount: lcIncomeTxs.reduce((s, t) => s + t.amount, 0),
          items: lcIncomeItems,
        }]
      : []),
  ];
  // Same spending the Cash Flow waterfall subtracts above "After Spending":
  // everyday spending by category (Normal + Extra, credits netted in), then
  // interest, Jamie, other loans out and BoxingRX. Principal is NOT here — the
  // hero prints it on its own "to principal · left over" line.
  const heroOutRows: HeroRow[] = [
    ...spendingGroupsFor([...cfEverydayTxs, ...periodPersonalCreditTxs]).map((g) => ({
      label: g.label,
      amount: g.totalRaw,
      items: g.items,
    })),
    ...(Math.abs(cfLoanCardInterestAmount) >= 0.5
      ? [{ label: "Interest / finance charges", amount: cfLoanCardInterestAmount, items: cfLoanCardInterestItems }]
      : []),
    ...(periodJamieTotal > 0
      ? [{ label: "Jamie (loans + gifts)", amount: periodJamieTotal, items: periodJamieAllItems }]
      : []),
    ...(periodPersonalLoansAmount > 0
      ? [{ label: "Other loans out", amount: periodPersonalLoansAmount, items: periodPersonalLoanItems }]
      : []),
    ...(Math.abs(cfBrxGymAmount) >= 0.5
      ? [{
          label: "BoxingRX (gym)",
          amount: cfBrxGymAmount,
          items: [...periodBoxingRxExpenseItems, ...periodBoxingRxRefundItems],
        }]
      : []),
  ];

  // Personal-only spending items (strict): mirrors isPersonalScope above so the
  // drill-down matches the headline number. Includes refunds (positive non-
  // income personal-scope txns) so the items reconcile to the net headline
  // total — otherwise items summed the gross and looked larger than the tile.
  const personalSpendingTxs = filteredTxs
    .filter(
      (t) =>
        baseFilter(t) &&
        isPersonalScope(t) &&
        (t.amount < 0 || (t.amount > 0 && !isIncomeCategory(t.category))),
    )
    .sort((a, b) => a.amount - b.amount);
  const personalSpendingItems: ExpandItem[] = personalSpendingTxs.map((t) => ({
    label: (t.payee?.trim() || "Unknown").slice(0, 50),
    amount: "$" + fmt(Math.abs(t.amount)),
    positive: t.amount > 0,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: t.category && t.category !== "NA" ? t.category : null,
  }));
  const personalSpendingCategoryGroups = buildExpenseCategoryGroups(personalSpendingTxs, isAccountNameCategory);

  // Personal-only income items (individual transactions, not category rollups)
  // — for the IncomeExpenseCard's Income group.
  const personalIncomeItems: ExpandItem[] = filteredTxs
    .filter(
      (t) =>
        t.amount > 0 &&
        baseFilter(t) &&
        isIncomeCategory(t.category) &&
        isPersonalScope(t),
    )
    .sort((a, b) => b.amount - a.amount)
    .map((t) => ({
      label: (t.payee?.trim() || "Unknown").slice(0, 50),
      amount: "$" + fmt(t.amount),
      positive: true,
      txId: t.id,
      date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      account: t.account,
      category: t.category && t.category !== "NA" ? t.category : null,
    }));
  const personalIncomeTotal = filteredTxs
    .filter(
      (t) =>
        t.amount > 0 &&
        baseFilter(t) &&
        isIncomeCategory(t.category) &&
        isPersonalScope(t),
    )
    .reduce((s, t) => s + t.amount, 0);

  // ── Business Spending data: BoxingRx-categorized transactions across ALL
  // accounts, plus loan payments from business accounts and private loans
  // made to BoxingRx. Income is intentionally omitted.
  //
  // A "biz loan payment" is a real cash outflow to a lender — not a transfer
  // between accounts the user owns — so we let it bypass isAnyTransfer:
  //   • Loan payment from a BoxingRx business account (e.g. SBA payment)
  //   • Private loan categorized as BoxingRx (personal funds lent to business)
  const isBizLoanPayment = (t: Tx): boolean => {
    if (isBusinessAccount(t.account) && /loan[\s_-]*(payment|disbursement)/i.test(t.category ?? "")) return true;
    if (/^private\s+loans?:/i.test(t.category ?? "") && isBoxingRxCategory(t.category)) return true;
    return false;
  };
  const seenBizIds = new Set<string>();
  const bizUnionTxs: Tx[] = [];
  for (const t of [...allTxs, ...bizTxData]) {
    const key = String(t.id);
    if (seenBizIds.has(key)) continue;
    seenBizIds.add(key);
    bizUnionTxs.push(t);
  }
  const bizFilteredTxs: Tx[] = bizUnionTxs.filter((t) => {
    if (dateRange.start && t.date < dateRange.start) return false;
    if (dateRange.end && t.date > dateRange.end) return false;
    if (t.distribution_override === "exclude") return false;
    if (isCcPaymentPayee(t.payee)) return false;
    // Let business loan payments bypass the transfer check
    if (isAnyTransfer(t) && !isBizLoanPayment(t)) return false;
    // Must be BoxingRx-categorized, sent to Business, OR a business loan payment
    if (!isBoxingRxTx(t) && !isBizLoanPayment(t)) return false;
    return true;
  });
  const bizExpenseTxs = bizFilteredTxs
    .filter((t) => t.amount < 0)
    .sort((a, b) => a.amount - b.amount);
  const bizScopedExpenseItems: ExpandItem[] = bizExpenseTxs.map((t) => ({
    label: (t.payee?.trim() || "Unknown").slice(0, 50),
    amount: "$" + fmt(Math.abs(t.amount)),
    positive: false,
    txId: t.id,
    date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    account: t.account,
    category: t.category && t.category !== "NA" ? t.category : null,
  }));
  const bizScopedExpenseCategoryGroups = buildExpenseCategoryGroups(bizExpenseTxs, isAccountNameCategory);
  const bizScopedExpenseTotal = bizFilteredTxs
    .filter((t) => t.amount < 0)
    .reduce((s, t) => s + -t.amount, 0);

  const netFlowItems: ExpandItem[] = monthlyData.map((m) => ({
    label: m.month,
    amount: (m.net >= 0 ? "+" : "-") + "$" + fmt(Math.abs(m.net)),
    positive: m.net >= 0,
  }));

  const totalNetItems: ExpandItem[] = [
    ...topIncomeItems,
    ...topSpendingItems,
  ];

  // Loan paydown transaction items (fixed-expense loans + transfer-excluded loan payments)
  const loanPaydownItems: ExpandItem[] = [
    ...filteredTxs
      .filter(
        (t) =>
          t.amount < 0 &&
          t.category !== null &&
          /loan[\s_-]*payment/i.test(t.category) &&
          t.distribution_override !== "exclude" &&
          !lcOverride(t),
      )
      .sort((a, b) => a.amount - b.amount)
      .map((t) => ({
        label: (t.payee?.trim() || t.category || "Loan Payment").slice(0, 50),
        amount: "$" + fmt(Math.abs(t.amount)),
        positive: false,
        txId: t.id,
        date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        account: t.account,
        category: t.category && t.category !== "NA" ? t.category : null,
      })),
    ...filteredTxs
      .filter(
        (t) =>
          t.amount < 0 &&
          isFixedLoanCategory(t.category) &&
          !isAnyTransfer(t) &&
          t.distribution_override !== "exclude" &&
          !lcOverride(t),
      )
      .sort((a, b) => a.amount - b.amount)
      .map((t) => ({
        label: (t.payee?.trim() || t.category || "Loan Payment").slice(0, 50),
        amount: "$" + fmt(Math.abs(t.amount)),
        positive: false,
        txId: t.id,
        date: new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        account: t.account,
        category: t.category && t.category !== "NA" ? t.category : null,
      })),
  ];

  // ── Debt Added — how much more you owe than a month ago.
  //
  // The engine lives in lib/debt-added.ts because /global renders the same
  // card; see the header there for how OBSERVED / LIVE / ACCRUED are picked.
  // (The business card of the same name is genuinely different — it reads
  // liability credits off the journal, which personal has no equivalent of.)
  // Everything is Chris + Jamie + Rental + Joint, so its Debt Added counts
  // Jamie's accounts too — interestDebtAccounts leaves them out for the
  // interest tile, which made Everything + Business fall short of Global's
  // "All sides" by whatever Jamie's balances did (Chris, 2026-11-30:
  // "Shouldn't personal + business = global").
  const debtAddedBaseAccounts =
    effectivePerson === "all"
      ? [...interestDebtAccounts, ...mappedDebtAccounts.filter((a) => a.scope === "jamie" && !interestDebtIds.has(a.id))]
      : interestDebtAccounts;
const debtAddedInput = {
    accounts: debtAddedBaseAccounts.map((a) => ({
      id: a.id,
      name: a.name,
      balance: a.balance,
      interest_rate: a.interest_rate,
      opened_date: a.opened_date ?? null,
      plaid_account_id: a.plaid_account_id ?? null,
      balance_as_of: a.updated_at ?? null,
      excluded_from_debt_added: a.excluded_from_debt_added === true,
    })),
    history: ((debtHistData ?? []) as Array<Record<string, unknown>>).map((h) => ({
      account_id: String(h.account_id ?? ""),
      date: String(h.date ?? ""),
      balance: Number(h.balance ?? 0),
      payment_made: Number(h.payment_made ?? 0),
      note: h.note == null ? null : String(h.note),
    })),
    payoffs: debtPayoffRows,
    now,
    hrefFor: (id: string) => `/personal/debt/${id}`,
    addBack: severanceExcluded ? severanceDebtEffect.addBack : [],
    cashSources: severanceExcluded ? severanceDebtEffect.cashSources : [],
  };
  const debtAdded = buildDebtAdded({
    ...debtAddedInput,
    rangeStart: dateRange.start ?? null,
    rangeEnd: dateRange.end ?? null,
    // Only the headline run carries the breakdown; the trend run below just
    // needs its total.
    postings: await debtPostingsPromise,
    postingHref: (txId) => `/personal/transactions?period=all_time&txId=${encodeURIComponent(txId)}`,
  });
  // The small up/down figure on the card: the month before the selected period
  // (last month, on This Month), so there's always something to compare to.
  // The engine works in whole months, so "the last 30 days or so" is a month.
  const debtAddedTrend = (() => {
    if (!dateRange.start) return null;
    const [py, pm] = dateRange.start.split("-").map(Number);
    const prev = new Date(py, pm - 2, 1);
    const start = ymd(prev);
    const end = ymd(new Date(prev.getFullYear(), prev.getMonth() + 1, 0));
    const r = buildDebtAdded({ ...debtAddedInput, rangeStart: start, rangeEnd: end });
    return { label: MONTH_LABEL[prev.getMonth()], amount: r.totalInPeriod };
  })();
  const debtAddedInPeriod = debtAdded.totalInPeriod;
  const debtAddedAccounts = debtAdded.accounts;
  const debtAddedMonthBars = debtAdded.monthBars;
  const debtAddedSeries = debtAdded.series;
  const debtAddedStack = debtAdded.stack;
  const debtAddedTxsByAccount = debtAdded.txsByAccount;

  // ── Expand data for variable spending (per-category transaction lists)
  const varSpendCategories: VarSpendCategory[] = topVariableCategories.map(
    ({ cat, total }) => ({
      cat,
      total,
      transactions: filteredTxs
        .filter((t) => {
          if (t.amount >= 0) return false;
          const tCat =
            t.category && t.category !== "NA" ? t.category : "Uncategorized";
          return tCat === cat;
        })
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((t) => ({
          id: t.id,
          date: t.date,
          payee: t.payee,
          amount: -t.amount,
        })),
    }),
  );

  const fixedSpendCategories: VarSpendCategory[] = topFixedCategories.map(
    ({ cat, total }) => ({
      cat,
      total,
      transactions: filteredTxs
        .filter((t) => {
          if (t.amount >= 0) return false;
          const tCat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
          return tCat === cat;
        })
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((t) => ({
          id: t.id,
          date: t.date,
          payee: t.payee,
          amount: -t.amount,
        })),
    }),
  );

  // Combined All categories (variable + fixed)
  const allSpendCategories: VarSpendCategory[] = [
    ...varSpendCategories,
    ...fixedSpendCategories,
  ].sort((a, b) => b.total - a.total);

  // ── Expand data for recurring expenses (per-payee transaction lists)
  const recurringWithTxns: RecurringItem[] = recurringExpenses.map(
    ({ payee, monthCount, avgAmount, accountLabel, accountCount }) => ({
      payee,
      monthCount,
      avgAmount,
      accountLabel,
      accountCount,
      transactions: allTxs
        .filter(
          (t) =>
            isRecurringCandidate(t) &&
            (t.payee?.trim() || "Unknown").slice(0, 40) === payee,
        )
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 12)
        .map((t) => ({
          id: t.id,
          date: t.date,
          amount: -t.amount,
          account: acctLabel(t.account),
        })),
    }),
  );

  // ── Month Projection
  const addDaysLocal = (iso: string, days: number): string => {
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y!, m! - 1, d!);
    date.setDate(date.getDate() + days);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  };

  const todayStr = ymd(now);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const daysInMonth = endOfMonth.getDate();
  const dayOfMonth = now.getDate();
  const endOfMonthStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(daysInMonth)}`;

  // Seed the detection set with Personal/LC transactions from allTxs.
  const detectIds = new Set(allTxs.map((t) => String((t as { id?: unknown }).id ?? "")));
  const cashflowTxsForDetect: CashflowTx[] = [
    ...allTxs
      // Same 13-month window as before a long range widened the fetch.
      .filter((t) => t.date >= windowStart && !isAnyTransfer(t) && t.distribution_override !== "exclude")
      .map((t) => ({
        date: t.date,
        payee: t.payee ?? "",
        category: t.category,
        amount: t.amount,
      })),
    // Also include Joint/LC income transactions for DETECTION ONLY — most
    // paychecks deposit to joint accounts, so the Personal-only view only
    // sees 2-3 occurrences and detectRecurring never reaches the 3-hit
    // minimum needed to confirm a cadence. Adding joint income gives us the
    // full 26+ biweekly history so the pattern is reliably detected.
    // These entries don't flow into projActualIncome or projTotalIncome
    // (those still use allTxs), so there's no double-counting.
    ...(splitDepositData ?? [])
      .filter((r) => {
        if (detectIds.has(String(r.id ?? ""))) return false; // already in allTxs
        if (String(r.date) < windowStart) return false;
        const cat = (r.category as string | null);
        if (!isIncomeCategory(cat)) return false;
        // Don't pull LC-owned income into a non-LC profile's recurring-detection
        // pool (same owner-based rule as allTxs), or the monthly rent deposit
        // would forecast as Chris-Personal upcoming income.
        if (!keepForProfile(r as unknown as Tx)) return false;
        return true;
      })
      .map((r) => ({
        date: String(r.date),
        payee: String(r.payee ?? ""),
        category: r.category as string | null,
        amount: Number(r.amount),
      })),
    // Also include excluded transactions for DETECTION ONLY. After a Plaid
    // re-link, the old account's transactions are marked exclusion=true so
    // they don't double-count against the new account's copies — but if the
    // new account only backfills the last 1-2 months, the only record of
    // older biweekly paycheck occurrences lives in the excluded pool.
    // Without them, cadence detection drops below the 3-occurrence minimum
    // and stops projecting future paychecks.
    //
    // Dedupe by (date, normalized payee, amount) so an excluded duplicate
    // of an already-included entry doesn't inflate that period's merged
    // amount. The 3-day mergeWindowDays in detectRecurring sums entries
    // within a group, so a same-day, same-payee, same-amount duplicate
    // would otherwise double the projection.
    ...(() => {
      const dupKey = (date: string, payee: string | null, amount: number) =>
        `${date}|${normalizePayee(payee ?? "")}|${amount.toFixed(2)}`;
      const existingKeys = new Set<string>();
      for (const t of allTxs) {
        existingKeys.add(dupKey(t.date, t.payee, t.amount));
      }
      for (const r of splitDepositData ?? []) {
        if (detectIds.has(String(r.id ?? ""))) continue;
        existingKeys.add(
          dupKey(
            String(r.date),
            (r.payee as string | null) ?? "",
            Number(r.amount),
          ),
        );
      }
      return (excludedTxData ?? [])
        .filter((r) => {
          if (detectIds.has(String(r.id ?? ""))) return false;
          if (r.distribution_override === "exclude") return false;
          // Skip account-name transfers and the standard transfer categories
          // — these would already be filtered out of allTxs by isAnyTransfer.
          if (isAnyTransfer(r as Tx)) return false;
          // Skip synthetic categories that aren't real recurring activity —
          // "Balance Adjustment" rows are manual reconciliation entries on
          // the rental-property bookkeeping account, not bank-sourced
          // transactions. Without this they'd get detected as a semi-monthly
          // pattern and project ~$4,550 of phantom income twice per month.
          const cat = (r.category as string | null) ?? "";
          if (cat === "Balance Adjustment") return false;
          // Owner-based routing (same rule as allTxs): an LC-owned row only
          // feeds the profile it belongs to. On a non-LC profile this drops
          // LC rent/payroll so it can't project as upcoming personal income;
          // on the LC profile it drops chris/jamie-override slices.
          if (!keepForProfile(r as unknown as Tx)) return false;
          const key = dupKey(
            String(r.date),
            (r.payee as string | null) ?? "",
            Number(r.amount),
          );
          if (existingKeys.has(key)) return false;
          existingKeys.add(key);
          return true;
        })
        .map((r) => ({
          date: String(r.date),
          payee: String(r.payee ?? ""),
          category: r.category as string | null,
          amount: Number(r.amount),
        }));
    })(),
  ];

  const detectedRecurringForProjection = detectRecurring(cashflowTxsForDetect, {
    // Pacific "today"; the default inside detectRecurring is UTC, which is
    // already tomorrow after 5pm and dropped an occurrence due today.
    referenceDate: ymd(now),
    // 90-day window keeps recent, consistent data. 400 days pulls in stale history
    // where paycheck amounts/formats were different, which inflates the gap and
    // amount variance past the rejection threshold.
    lookbackDays: 90,
    // Merge paycheck ACH components that clear within 3 days into one occurrence
    // so biweekly paychecks with multi-day clearing are detected correctly.
    mergeWindowDays: 3,
  });

  const normToDisplay = new Map<string, string>();
  for (const t of allTxs) {
    if (!t.payee) continue;
    const norm = normalizePayee(t.payee);
    if (!normToDisplay.has(norm)) normToDisplay.set(norm, cleanPayeeDisplay(t.payee));
  }

  // LC-only income (rent via Venmo Des Cashout, Comerica payroll pass-through)
  // is already stripped at allTxs construction for every tab except LC, so the
  // projection filters below don't need to re-check it.
  const projActualIncome = allTxs
    .filter((t) => monthKey(t.date) === thisMonthKey && t.amount > 0 && !isAnyTransfer(t) && t.distribution_override !== "exclude" && !lcOverride(t) && isIncomeCategory(t.category))
    .reduce((s, t) => s + t.amount, 0);
  const projActualSpending = allTxs
    .filter((t) => monthKey(t.date) === thisMonthKey && t.amount < 0 && !isAnyTransfer(t) && t.distribution_override !== "exclude")
    .reduce((s, t) => s + -t.amount, 0);

  const postedIncomeTxs = allTxs.filter(
    (t) =>
      monthKey(t.date) === thisMonthKey &&
      t.amount > 0 &&
      !isAnyTransfer(t) &&
      t.distribution_override !== "exclude" &&
      !lcOverride(t) &&
      isIncomeCategory(t.category),
  );

  // Count how many distinct pay-period occurrences each recurring payee has already
  // posted this month. Uses the same 3-day merge window as detectRecurring so that
  // multi-component paychecks (e.g. three ACH lines on the same day) count as one
  // occurrence instead of three — otherwise the biweekly budget of 3 gets exhausted
  // by a single pay period and nothing gets projected.
  const postedCountThisMonth = new Map<string, number>();
  {
    const payeeDates = new Map<string, string[]>();
    for (const t of allTxs) {
      if (monthKey(t.date) !== thisMonthKey) continue;
      if (isAnyTransfer(t) || t.distribution_override === "exclude") continue;
      const norm = normalizePayee(t.payee ?? "");
      if (!norm) continue;
      const arr = payeeDates.get(norm) ?? [];
      arr.push(t.date);
      payeeDates.set(norm, arr);
    }
    const PROJ_MERGE_WIN = 3;
    for (const [payee, dates] of payeeDates) {
      dates.sort();
      let count = 0;
      let winStart: string | null = null;
      for (const d of dates) {
        if (
          !winStart ||
          Math.round((new Date(d).getTime() - new Date(winStart).getTime()) / 86400000) > PROJ_MERGE_WIN
        ) {
          count++;
          winStart = d;
        }
      }
      postedCountThisMonth.set(payee, count);
    }
  }
  const maxOccurrencesPerMonth = (cadence: typeof detectedRecurringForProjection[number]["cadence"]): number => {
    switch (cadence) {
      case "weekly": return 5;
      case "biweekly": return 3;
      case "monthly": return 1;
      case "quarterly": return 1;
      case "yearly": return 1;
      default: return 99;
    }
  };

  const projRemainingItems: { payee: string; amount: number; expectedDate: string; type: "income" | "expense" }[] = [];
  for (const r of detectedRecurringForProjection) {
    const stepDays = Math.round(CADENCE_DAYS[r.cadence]);
    const budget = Math.max(0, maxOccurrencesPerMonth(r.cadence) - (postedCountThisMonth.get(r.payee) ?? 0));
    if (budget === 0) continue;
    let d = r.nextDate;
    // detectRecurring strictly advances nextDate past today, which skips any
    // expected occurrences earlier in the current month that haven't synced
    // yet. PR #1298's one-shot 7-day step-back missed two cases:
    //   • two unposted paychecks in a row (e.g. neither May 8 nor May 22 has
    //     synced) — only the most recent got caught
    //   • semi-monthly pay (1st + 15th, medGap≈15 → detected as biweekly): a
    //     paycheck expected the 15th is 8 days late by the 23rd, outside the
    //     7-day grace, so it never projected
    // Walk back any number of cycles while the previous expected date is
    // (a) after the last posted occurrence and (b) still in the current
    // month. Both bounds are self-limiting: lastDate prevents double-counting,
    // monthKey prevents projecting stale dates from prior months.
    while (true) {
      const prev = addDaysLocal(d, -stepDays);
      if (prev <= r.lastDate) break;
      if (monthKey(prev) < thisMonthKey) break;
      d = prev;
    }
    let safety = 0;
    let added = 0;
    while (d <= endOfMonthStr && safety++ < 10 && added < budget) {
      projRemainingItems.push({
        payee: normToDisplay.get(r.payee) ?? r.payee,
        amount: Math.abs(r.amount),
        expectedDate: d,
        type: r.amount >= 0 ? "income" : "expense",
      });
      added++;
      d = addDaysLocal(d, stepDays);
    }
  }

  const projAddIncome = projRemainingItems.filter((i) => i.type === "income").reduce((s, i) => s + i.amount, 0);
  const projAddSpending = projRemainingItems.filter((i) => i.type === "expense").reduce((s, i) => s + i.amount, 0);
  const projMonthLabel = `${MONTH_LABEL[now.getMonth()]} ${now.getFullYear()}`;

  const projTotalIncome = projActualIncome + projAddIncome;
  const projTotalSpending = projActualSpending + projAddSpending;
  const projNetFlow = projTotalIncome - projTotalSpending;

  // For the Projected Month-End drill-downs we want the items to actually
  // add up to the projected total. Before, the list only contained the
  // *upcoming* (projection-added) entries, which meant a $13.8k projected
  // spend would show four $5-$300 line items because everything already
  // posted this month was hidden. Bucket the posted side by payee so
  // recurring expenses (Berkshire mortgage, Cedars-Sinai, etc.) appear
  // once at their month-to-date total, then append the projected
  // remaining items.
  type PostedBucket = { label: string; total: number; latestDate: string };
  function bucketByPayee(txs: typeof allTxs, sign: "income" | "expense"): PostedBucket[] {
    // Key by (account, payee, amount-rounded-to-dollar). The Comerica
    // paycheck lands as multiple same-day rows on the same account with the
    // SAME raw payee "ACH CREDIT COMERICA MGMT CO PAYROLL ON 05/22":
    //   Personal 5788  $1,885.23  (base salary)
    //   Personal 5788     $29.79  (reimbursement)
    //   Lennon Court 7793  $200   (LC split)
    //   Joint Household    $450   (joint split)
    // Bucketing by (account, payee) alone collapses the $1,885 + $30 into
    // one "$1,915 Personal 5788" line, which doesn't match the bank app and
    // makes reconciliation impossible. Adding rounded amount to the key
    // keeps each component on its own row while still collapsing genuine
    // duplicates (recurring same-amount payments like Berkshire mortgage,
    // Cedars-Sinai monthly bills).
    const map = new Map<string, PostedBucket>();
    for (const t of txs) {
      const payee = (t.payee?.trim() || "Unknown").slice(0, 50);
      const acct = (t.account?.trim() || "").slice(0, 30);
      const amtKey = Math.round(Math.abs(t.amount));
      const key = `${acct}|${payee}|${amtKey}`;
      // Display label: include account when more than one account has the
      // same payee, otherwise just the payee. We pass account in the label
      // unconditionally — the drill-down has room and the explicit account
      // tag helps the user reconcile against their bank.
      const label = acct ? `${payee} — ${acct}` : payee;
      const v = sign === "income" ? t.amount : -t.amount;
      const ex = map.get(key);
      if (!ex) map.set(key, { label, total: v, latestDate: t.date });
      else {
        ex.total += v;
        if (t.date > ex.latestDate) ex.latestDate = t.date;
      }
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }

  const postedSpendingTxs = allTxs.filter(
    (t) =>
      monthKey(t.date) === thisMonthKey &&
      t.amount < 0 &&
      !isAnyTransfer(t) &&
      t.distribution_override !== "exclude",
  );

  const projIncomeItems: ExpandItem[] = [
    ...bucketByPayee(postedIncomeTxs, "income").map((b) => ({
      label: b.label,
      amount: fmtShort(b.total),
      positive: true,
      date: new Date(b.latestDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    })),
    ...projRemainingItems
      .filter((i) => i.type === "income")
      .map((i) => ({
        label: `${i.payee} (upcoming)`,
        amount: fmtShort(i.amount),
        positive: true,
        date: new Date(i.expectedDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      })),
  ];

  const projSpendingItems: ExpandItem[] = [
    ...bucketByPayee(postedSpendingTxs, "expense").map((b) => ({
      label: b.label,
      amount: fmtShort(b.total),
      positive: false,
      date: new Date(b.latestDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    })),
    ...projRemainingItems
      .filter((i) => i.type === "expense")
      .sort((a, b) => b.amount - a.amount)
      .map((i) => ({
        label: `${i.payee} (upcoming)`,
        amount: fmtShort(i.amount),
        positive: false,
        date: new Date(i.expectedDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      })),
  ];

  // ── Expand data for mini charts (top payees for the selected period)
  const fmtShortDate = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y!, m! - 1, d!).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  const payeeHref = (label: string) => {
    if (label === "Unknown") return undefined;
    const p = new URLSearchParams({
      period: "custom",
      from: dateRange.start ?? "",
      to: dateRange.end ?? "",
      q: label,
      back: "/personal",
    });
    return `/personal/transactions?${p.toString()}`;
  };
  type Agg = { total: number; count: number; lastDate: string };
  const aggregate = (sign: "income" | "spending") => {
    const map = new Map<string, Agg>();
    for (const t of filteredTxs) {
      if (t.amount === 0) continue;
      if (isAnyTransfer(t)) continue;
      if (sign === "income") {
        if (t.amount <= 0) continue;
      } else {
        // For spending: process charges (negative) AND refunds (positive non-income).
        // Refunds subtract from the payee total so a fully-refunded purchase nets to $0.
        if (t.amount > 0 && isIncomeCategory(t.category)) continue;
      }
      const key = (t.payee?.trim() || "Unknown").slice(0, 50);
      const cur = map.get(key);
      // charges → positive add; refunds → negative add (reduce payee total)
      const add = sign === "income" ? t.amount : -t.amount;
      if (!cur) {
        map.set(key, { total: add, count: 1, lastDate: t.date });
      } else {
        cur.total += add;
        cur.count += 1;
        if (t.date > cur.lastDate) cur.lastDate = t.date;
      }
    }
    return [...map.entries()]
      .filter(([, { total }]) => sign === "spending" ? total > 0 : true)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 10)
      .map(([label, { total, count, lastDate }]) => ({
        label,
        amount: "$" + fmt(total),
        sublabel: `${count} ${count === 1 ? "txn" : "txns"} · last ${fmtShortDate(lastDate)}`,
        href: payeeHref(label),
      }));
  };

  const topIncomePayeesAll: MiniChartExpandItem[] = aggregate("income");
  const topSpendingPayeesAll: MiniChartExpandItem[] = aggregate("spending");

  // ── Alerts
  type Alert = {
    type: "danger" | "warning" | "info";
    title: string;
    amount?: string;
    body: string;
    sections?: AlertSection[];
    /** Set → the card gets an × that hides it for good under this key. */
    dismissKey?: string;
  };
  const alerts: Alert[] = [];

  const fmtTxDate = (d: string) =>
    new Date(d + "T12:00:00").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });

  // More went out than came in. Quotes the hero's big number (cfCashFlowTotal
  // — money in, minus spending, accrued interest, and every loan paydown) in
  // the hero's own words, so
  // the first alert and the number right above it can't disagree. Spending is
  // cfSpendingTotal (Jamie, private loans, interest and BoxingRX included;
  // principal NOT — it gets its own "Paying down loans" section, like the
  // hero's list). It used to quote spending only (−$10,122 under a hero
  // reading −$12,528), and before that periodSpending (too narrow) and
  // totalCashOut (counted principal as spending).
  const alertSpendingTotal = cfSpendingTotal;
  const alertPrincipal = cfDebtPrincipalAmount >= 0.5 ? cfDebtPrincipalAmount : 0;
  const alertAccrued = cfInterestAccruedAmount >= 0.5 ? cfInterestAccruedAmount : 0;
  const alertNet = cfCashFlowTotal;
  if (alertSpendingTotal + alertPrincipal + alertAccrued + cfLargePaydownShown > 0 && alertNet <= -0.5) {
    const incomeTxs = filteredTxs
      .filter((t) => t.amount > 0 && !isAnyTransfer(t) && isIncomeCategory(t.category))
      .sort((a, b) => b.amount - a.amount);
    // Flatten expensesOnlyGroups' items (category spending plus Jamie /
    // BoxingRX / private loans and interest — principal rows left out, like
    // the total) into one flat list — AlertItem has no
    // `children`, so a month-grouped row's children are expanded in place of
    // the summary row to avoid double-counting.
    const flattenExpandItems = (items: ExpandItem[]): AlertItem[] =>
      items.flatMap((it) =>
        it.children && it.children.length > 0
          ? flattenExpandItems(it.children)
          : [{ label: it.label, amount: it.amount, positive: it.positive, txId: it.txId, date: it.date }],
      );
    const spendingItems = flattenExpandItems(expensesOnlyGroups.flatMap((g) => g.items)).sort(
      (a, b) => amountMag(b.amount) - amountMag(a.amount),
    );

    const cashFlowSections: AlertSection[] = [
      {
        heading: `Income · ${incomeTxs.length} txn${incomeTxs.length === 1 ? "" : "s"}`,
        total: `+${fmtShort(periodIncome)}`,
        positive: true,
        items: incomeTxs.map((t) => ({
          label: (t.payee?.trim() || "Unknown").slice(0, 60),
          amount: "$" + fmt(t.amount),
          positive: true,
          txId: t.id,
          date: fmtTxDate(t.date),
        })),
      },
      {
        heading: `Spending · ${spendingItems.length} item${spendingItems.length === 1 ? "" : "s"}`,
        total: `−${fmtShort(alertSpendingTotal)}`,
        positive: false,
        items: spendingItems,
      },
      ...(alertAccrued > 0
        ? [
            {
              heading: "Accrued interest",
              total: `−${fmtShort(alertAccrued)}`,
              positive: false,
              items: flattenExpandItems(periodInterestAccruedItems),
            },
          ]
        : []),
      ...(alertPrincipal > 0
        ? [
            {
              heading: "Paying down loans",
              total: `−${fmtShort(alertPrincipal)}`,
              positive: false,
              items: flattenExpandItems(cfDebtPrincipalItems),
            },
          ]
        : []),
      ...(cfLargePaydownShown > 0
        ? [
            {
              heading: "Large paydowns",
              total: `−${fmtShort(cfLargePaydownShown)}`,
              positive: false,
              items: flattenExpandItems(periodLargePaydownItems),
            },
          ]
        : []),
    ];

    alerts.push({
      type: "danger",
      title: "More went out than came in",
      amount: `-${fmtShort(Math.abs(alertNet))}`,
      // Names every step the hero's list takes, in the same order.
      body: (() => {
        const parts = [
          `${fmtShort(periodIncome)} in`,
          `${fmtShort(alertSpendingTotal)} spending`,
          ...(alertAccrued > 0 ? [`${fmtShort(alertAccrued)} accrued interest`] : []),
          ...(alertPrincipal > 0 ? [`${fmtShort(alertPrincipal)} paying down loans`] : []),
          ...(cfLargePaydownShown > 0 ? [`${fmtShort(cfLargePaydownShown)} large paydowns`] : []),
        ];
        const last = parts.pop()!;
        return `${parts.join(", ")} and ${last} for ${dateRange.label}.`;
      })(),
      sections: cashFlowSections,
    });
  }

  // High spending this month vs 6-month average
  if ((range === "thisMonth" || range === "lastMonth") && avg6moSpending > 0 && periodSpending > 0) {
    const daysInRange =
      dateRange.start && dateRange.end
        ? Math.max(
            1,
            (new Date(dateRange.end).getTime() - new Date(dateRange.start).getTime()) /
              86400000 +
              1
          )
        : 30;
    const monthlyEquiv = (periodSpending / daysInRange) * 30;
    if (monthlyEquiv > avg6moSpending * 1.25) {
      const pctOver = Math.round(((monthlyEquiv / avg6moSpending) - 1) * 100);
      alerts.push({
        type: "warning",
        title: "High spending month",
        amount: `+${pctOver}% vs avg`,
        body: `Running ${fmtShort(monthlyEquiv)}/mo pace vs your ${fmtShort(avg6moSpending)}/mo average.`,
      });
    }
  }

  // Annual fees coming up: transactions with "annual" keywords from 10-13 months ago
  const annualFeeCandidates = allTxs.filter((t) => {
    if (t.amount >= 0) return false;
    const text = ((t.payee ?? "") + " " + (t.category ?? "")).toLowerCase();
    if (!/(annual|yearly|membership fee|renewal)/.test(text)) return false;
    const [ty, tm, td] = t.date.split("-").map(Number);
    const txDate = new Date(ty!, tm! - 1, td);
    const monthsAgo =
      (now.getFullYear() - txDate.getFullYear()) * 12 + (now.getMonth() - txDate.getMonth());
    return monthsAgo >= 10 && monthsAgo <= 13;
  });
  const dismissedAlerts = await dismissedAlertsPromise;
  for (const t of annualFeeCandidates
    .filter((t) => !dismissedAlerts.has(`alert:annual-fee:${t.id}`))
    .slice(0, 3)) {
    const [ty, tm, td] = t.date.split("-").map(Number);
    const renewDate = new Date(ty! + 1, tm! - 1, td!);
    const daysUntil = Math.round((renewDate.getTime() - now.getTime()) / 86400000);
    if (daysUntil <= 60 && daysUntil >= -7) {
      alerts.push({
        type: "info",
        title: "Annual fee due soon",
        amount: fmtShort(-t.amount),
        body: `${t.payee || "Annual charge"} last charged ${t.date} — renewal in ~${Math.max(0, daysUntil)} days.`,
        dismissKey: `alert:annual-fee:${t.id}`,
      });
    }
  }

  // Uncategorized transactions in filtered period
  const naTxs = filteredTxs.filter((t) => !t.category || t.category === "NA");
  const naCount = naTxs.length;
  if (naCount > 0) {
    alerts.push({
      type: "info",
      title: "Uncategorized transactions",
      amount: `${naCount} txn${naCount === 1 ? "" : "s"}`,
      body: "These won't appear in spending categories until reviewed.",
      sections: [
        {
          heading: `${naCount} uncategorized txn${naCount === 1 ? "" : "s"}`,
          total: "",
          items: naTxs.map((t) => ({
            label: (t.payee?.trim() || "Unknown").slice(0, 60),
            amount: "$" + fmt(Math.abs(t.amount)),
            positive: t.amount > 0,
            txId: t.id,
            date: fmtTxDate(t.date),
          })),
        },
      ],
    });
  }

  const recent = filteredTxs.slice(0, 8);

  // Headline net-flow for the KPI strip: Income − totalCashOut for all views
  // so NCF is always mathematically consistent with the Spending tile.
  // For lennon, this includes the mortgage principal (which is a real LC cash
  // outflow) and excludes non-LC private loans (filtered out above).
  const homeNetFlow = periodIncome - totalCashOut;

  const [quickAddCategories, businessCategories, availableCredit] =
    await sideDataPromise;
  const fico = await ficoPromise;
  // The "Where the money went" rows in the order Chris last arranged them.
  const cashFlowChartOrder = (await getDashboardLayout(cashFlowChartOrderKey("personal"))).order;

  // Cards/lines running low enough to risk a decline.
  //
  // The headline is the COUNT, never the money. This alert only ever sums the
  // accounts it flagged, so a dollar figure in that slot reads as "this is all
  // the credit you have left": $697 of nearly-maxed cards sat next to $56.8k of
  // real headroom, and the KeyBank line alone carries $14.5k of it. Both totals
  // go in the body now, each labelled, so the small one can't stand in for the
  // whole picture.
  const lowCreditRows = getLowAvailableCreditRows(availableCredit);
  if (lowCreditRows.length > 0) {
    const lowTotal = lowCreditRows.reduce((s, r) => s + r.available, 0);
    alerts.push({
      type: "danger",
      title: "Low credit availability",
      amount: `${lowCreditRows.length} account${lowCreditRows.length === 1 ? "" : "s"}`,
      body: `Under $500 left on each — ${fmtShort(lowTotal)} between them. You still have ${fmtShort(availableCredit.totalAvailable)} available across every card and line.`,
      sections: [
        {
          heading: "Under $500 available",
          total: fmtShort(lowTotal),
          positive: true,
          items: lowCreditRows.map((r) => ({
            label: r.name,
            amount: "$" + fmt(r.available),
            // Headroom you still have, not money that left the account.
            positive: true,
            neutral: true,
          })),
        },
      ],
    });
  }

  const showHelocFilter = effectivePerson === "lennon" || effectivePerson === "combined";
  const showSeveranceFilter = severanceInPeriod > 0 || severanceExcluded;
  // What tapping the switch does to the hero, so it can move before the
  // server's re-render lands (components/SeveranceView.tsx). Large Paydowns
  // under each state, with the same 50-cent floor as cfLargePaydownShown.
  const severanceFlip: SeveranceFlip | undefined = showSeveranceFilter
    ? (() => {
        const allAmt = periodLargePaydownTxsAll.reduce((s, t) => s + -t.amount, 0);
        const withSev = allAmt > 0.5 ? allAmt : 0;
        const noSevAmt = allAmt - largePaydownsNoSeverance.removed;
        const noSev = noSevAmt > 0.5 ? noSevAmt : 0;
        return {
          income: severanceExcluded ? severanceInPeriod : -severanceInPeriod,
          largePaydowns: severanceExcluded ? withSev - noSev : noSev - withSev,
          largePaydownsLabel: "Large paydowns",
          note: severanceExcluded ? undefined : severanceNote(severanceInPeriod, largePaydownsNoSeverance.removed),
        };
      })()
    : undefined;

  // ── The card Overview (components/overview/OverviewHub.tsx) ──────────────
  // Every card shows a figure computed above and opens the same detailed
  // section(s) the old draggable dashboard showed for that topic, so a card
  // can't disagree with its own details. Sections no card claims still show
  // up, under an "Everything else" card.

  // The hero's own step-by-step list (money in → spending → interest → loan
  // paydowns → left over), now the first thing inside the hero's panel. It
  // keeps the severance switch's instant preview.
  const heroBreakdown = (
    <div className="card-v3 p-4 sm:p-5">
      <SeveranceHero
        flip={severanceFlip}
        net={cfNet5}
        income={periodIncome}
        out={cfSpendingTotal}
        outHeading="Spending"
        below={[
          { label: "Accrued interest", amount: cfInterestAccruedAmount },
          { label: "Paying down loans", amount: cfDebtPrincipalAmount },
          { label: "Large paydowns", amount: cfLargePaydownShown },
        ]}
        leftOver={cfCashFlowTotal}
        periodLabel={dateRange.label}
        inRows={heroInRows}
        outRows={heroOutRows}
        fromPath="/personal"
        note={
          severanceExcluded
            ? severanceNote(severanceInPeriod, severancePaydownRemoved)
            : undefined
        }
        noteAction={severanceExcluded ? <SeveranceAddBack /> : undefined}
        daysLeft={
          dateRange.label === "This Month"
            ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate()
            : null
        }
      />
    </div>
  );

  const jamieTile = (
    <ExpandableStatTile
      label="Jamie (loans + gifts)"
      // Money out of your pocket, so it carries a minus — same
      // sign the Cash Flow chart's Jamie row shows.
      value={periodJamieTotal > 0 ? fmtShort(-periodJamieTotal) : "$0"}
      sub={`${dateRange.label} · what you lent or gave Jamie`}
      color="text-neg"
      items={periodJamieAllItems}
      emptyText="No Jamie expenses this period"
    />
  );

  const brxTile = (
    <ExpandableStatTile
      label="BoxingRX: new money it owes you"
      // Positive net = more of your money went to the gym than came
      // back: money out, shown with a minus in red. A period where
      // the gym paid back more reads as a green plus.
      value={periodBoxingRxNet > 0 ? fmtShort(-periodBoxingRxNet) : periodBoxingRxNet < 0 ? "+" + fmtShort(-periodBoxingRxNet) : "$0"}
      sub={`${dateRange.label} · gym bills you paid + cash lent − paid back`}
      color={periodBoxingRxNet < 0 ? "text-pos" : "text-neg"}
      items={[
        ...periodBoxingRxExpenseItems,
        ...periodBoxingRxContribItems,
        ...periodBoxingRxRefundItems,
        ...periodBoxingRxRepayItems,
      ].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime())}
      emptyText="No BoxingRX activity this period"
    />
  );

  const overviewSections = [
    {
      id: "available-credit",
      label: L["available-credit"],
      node: (
        <AvailableCreditCard
          credit={availableCredit}
          sub={dateRange.label}
          detailHref="/personal/debt"
        />
      ),
    },
    {
      id: "net-worth",
      label: L["net-worth"],
      node: <PersonalSummary person={effectivePerson} sinceDate={dateRange.start} helocExcluded={helocExcluded} />,
    },
    {
      id: "month-kpis",
      label: "Cash Flow",
      node: (
        <CashFlowChart
          periodLabel={dateRange.label}
          orderKey={cashFlowChartOrderKey("personal")}
          savedOrder={cashFlowChartOrder}
          rows={[
            { label: "Income", amount: periodIncome, kind: "income", groups: incomeCategoryGroups, emptyText: "No income in this period" },
            {
              label: "Normal Spending",
              amount: cfNormalAmount,
              kind: "out",
              groups: spendingGroupsFor([
                ...cfEverydayTxs.filter((t) => !cfExtraTxIds.has(t.id)),
                ...periodPersonalCreditTxs,
              ]).map(({ totalRaw: _totalRaw, ...g }) => g),
              emptyText: "No normal spending",
            },
            { label: "Extra Spending", sub: "one-offs and unusually big charges, money lent out", amount: cfExtraAmount, kind: "out", items: cfExtraItems, emptyText: "No large or one-off spending" },
            { label: "Interest / Finance Charges", sub: "posted charges", amount: cfLoanCardInterestAmount, kind: "out", items: cfLoanCardInterestItems, emptyText: "No posted interest this period" },
            // Personal-only copy: the Jamie and BoxingRX rows only show if
            // there is something in them (Money App always showed both).
            ...(periodJamieTotal > 0
              ? [{ label: "Jamie", sub: "loans + gifts", amount: periodJamieTotal, kind: "out" as const, items: periodJamieAllItems, emptyText: "No Jamie expenses this period" }]
              : []),
            ...(Math.abs(cfBrxGymAmount) >= 0.5
              ? [{
                  label: "BoxingRX",
                  sub: "gym bills you paid personally",
                  amount: cfBrxGymAmount,
                  kind: "out" as const,
                  items: [...periodBoxingRxExpenseItems, ...periodBoxingRxRefundItems].sort(
                    (a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime(),
                  ),
                  emptyText: "No BoxingRX activity this period",
                }]
              : []),
            // Three blocks, each closed by its own subtotal (Chris,
            // 11/28/2026): Spending → Accrued Interest → Principal
            // paydowns, ending at the total Cash Flow. Same as /global.
            { label: "After Spending", sub: "the headline · income minus all the spending above", totalLabel: "total spending", amount: cfNet5, kind: "net" },
            { label: "Interest / Finance Charges (Accrued)", sub: cfInterestAccruedSub, amount: cfInterestAccruedAmount, kind: "out", items: periodInterestAccruedItems, emptyText: "No accrued interest this period" },
            { label: "After Interest", sub: "after accrued interest", totalLabel: "accrued interest", amount: cfNet5 - cfInterestAccruedAmount, kind: "net" },
            { label: "Principal Loan Payments", sub: "mortgage, auto, loans", amount: cfDebtPrincipalAmount, kind: "out", items: cfDebtPrincipalItems, emptyText: "No principal paid" },
            ...(periodLargePaydownAmt > 0.5
              ? [{ label: "Large Paydowns", sub: "paid beyond the regular loan payment", amount: periodLargePaydownAmt, kind: "out" as const, items: periodLargePaydownItems }]
              : []),
            { label: "Cash Flow", sub: "after principal paydowns", totalLabel: "principal paydowns", amount: cfCashFlowTotal, kind: "net" },
          ]}
        />
      ),
    },
    // The card belongs on the page whenever the period has something to SAY about
    // debt, which includes debt going DOWN. Gating on "> 1" meant a month that
    // finished in the black erased the section outright — no card, and no row in
    // the section list to unhide it — so the reader cannot tell "you paid debt
    // down" from "this page has no such card". Personal and Global both.
    ...(Math.abs(debtAddedInPeriod) > 1 || debtAddedAccounts.length > 0 ? [{
      id: "debt-added",
      label: L["debt-added"],
      node: (
        <NewDebtAddedCard
          title="Debt Added"
          totalInPeriod={debtAddedInPeriod}
          movedInPeriod={debtAdded.movedInPeriod}
          newMoneyInPeriod={debtAdded.newMoneyInPeriod}
          coverage={debtAdded.coverage}
          monthBars={debtAddedMonthBars}
          accounts={debtAddedAccounts}
          txsByAccount={debtAddedTxsByAccount}
          explainByAccount={debtAdded.explainByAccount}
          cashExplainByAccount={debtAdded.cashExplainByAccount}
          series={debtAddedSeries}
          stack={debtAddedStack}
          periodLabel={dateRange.label}
          trend={debtAddedTrend}
          fico={fico}
          severancePaidDown={debtAdded.addedBackInPeriod}
          severanceShortfall={debtAdded.shortfallInPeriod}
        />
      ),
    }] : []),
    {
      id: "personal-spending",
      label: "Personal Spending",
      node: (
        <div className="space-y-3">
          <IncomeExpenseCard
            cardId="personal-spending"
            title="Personal Spending"
            net={{
              value: fmtShort(personalNet),
              positive: personalNet >= 0,
            }}
            netSub="net cash flow"
            income={{
              total: fmtShort(personalIncomeTotal),
              items: personalIncomeItems,
            }}
            expenses={{
              total: fmtShort(personalOnlySpending),
              items: personalSpendingItems,
              categoryGroups: personalSpendingCategoryGroups,
            }}
          />
          {showBizCards && (
            <IncomeExpenseCard
              cardId="brx-spending"
              title="All BoxingRX Spending"
              net={{
                value: "-" + fmtShort(bizScopedExpenseTotal),
                positive: false,
              }}
              netSub="the gym's own accounts too — not just your money"
              expenses={{
                total: fmtShort(bizScopedExpenseTotal),
                items: bizScopedExpenseItems,
                categoryGroups: bizScopedExpenseCategoryGroups,
              }}
            />
          )}
        </div>
      ),
    },
    ...(range === "thisMonth" ? [
      {
        id: "projected-stats",
        label: L["projected-stats"],
        node: (
          <CashFlowSummaryCard
            title="Projected Month-End"
            sections={[
              {
                label: "Income",
                value: fmtShort(projTotalIncome),
                color: "text-pos",
                items: projIncomeItems,
                emptyText: "No additional income expected",
              },
              {
                label: "Spending",
                value: fmtShort(projTotalSpending),
                color: "text-foreground",
                items: projSpendingItems,
                emptyText: "No additional spending expected",
              },
              {
                label: "Net Cash Flow",
                value: (projNetFlow >= 0 ? "+" : "") + fmtShort(projNetFlow),
                color: projNetFlow >= 0 ? "text-pos" : "text-neg",
                items: netFlowItems,
              },
            ]}
          />
        ),
      },
    ] : []),
    ...((effectivePerson === "chris" || effectivePerson === "combined" || effectivePerson === "all") ? [
      {
        id: "private-loans",
        label: "Private Loans",
        node: (
          <PrivateLoansCard
            loanParties={loanParties}
            loanTxs={(loanTxData ?? []).map((r) => ({
              id: String(r.id),
              date: String(r.date),
              payee: r.payee as string | null,
              category: r.category as string | null,
              amount: Number(r.amount),
            }))}
            dateRangeStart={dateRange.start}
            dateRangeEnd={dateRange.end}
            rangeLabel={dateRange.label}
          />
        ),
      },
    ] : []),
    // Personal-only copy: no "Jamie Spending" card (it tracked Chris's spending on Jamie).
    ...(showBizCards ? [
      {
        id: "jamie-spending",
        label: "Jamie Spending",
        node: (
          <JamieSpendingCard
            jamieTxs={jamieTxs}
            monthStart={thisMonthStart}
            monthLabel={jamieMonthLabel}
          />
        ),
      },
    ] : []),
    ...(alerts.length > 0 ? [
      {
        id: "alerts",
        label: L["alerts"],
        node: (
          <div className="space-y-2">
            {alerts.map((a, i) => {
              if (a.title === "Uncategorized transactions") {
                const backParams = new URLSearchParams();
                if (params.range && params.range !== "thisMonth") backParams.set("range", params.range);
                if (params.from) backParams.set("from", params.from);
                if (params.to) backParams.set("to", params.to);
                backParams.set("openAlert", "uncategorized");
                const fromPath = `/personal?${backParams.toString()}`;
                return (
                  <UncategorizedAlertCard
                    key={i}
                    type={a.type}
                    title={a.title}
                    amount={a.amount}
                    body={a.body}
                    sections={a.sections}
                    fromPath={fromPath}
                    defaultOpen={params.openAlert === "uncategorized"}
                    categories={quickAddCategories}
                    businessCategories={businessCategories}
                  />
                );
              }
              return (
                <AlertCard
                  key={i}
                  type={a.type}
                  title={a.title}
                  amount={a.amount}
                  body={a.body}
                  sections={a.sections}
                  onDismiss={a.dismissKey ? dismissDashboardAlert.bind(null, a.dismissKey) : undefined}
                />
              );
            })}
          </div>
        ),
      },
    ] : []),
    ...(showBizCards ? [
      {
        id: "boxing-rx",
        label: "Boxing RX",
        node: (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <BoxingRxDebtCard
              totalDebt={bizDebtTotal}
              trend={bizDebtTrend}
              accounts={bizDebtAccounts}
              dueToChris={dueToChrisNet}
            />
            <BoxingRxContribCard
              totalContribs={contribTotal}
              trend={contribTrend}
              transactions={contribTxns}
              subtitle={`Owner money on the gym's books (all time) + gym charges on your personal cards (${dateRange.label.toLowerCase()})`}
            />
          </div>
        ),
      },
    ] : []),
    {
      id: "var-spending",
      label: "Variable Spending",
      node: (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <ExpandableVarSpendingCard
            subtitle={dateRange.label}
            categories={varSpendCategories}
            fixedCategories={fixedSpendCategories}
            allCategories={allSpendCategories}
          />
          <ExpandableRecurringCard items={recurringWithTxns} />
        </div>
      ),
    },
    {
      id: "pl-summary",
      label: L["pl-summary"],
      node: (
        <PersonalPLSummary
          monthlyData={chartMonthlyData}
          cumulativeNet={chartCumulativeNet}
          total6moIncome={totalChartIncome}
          total6moSpending={totalCashOut}
          total6moNet={totalChartIncome - totalCashOut}
          topIncomeItems={topIncomePayeesAll}
          topSpendingItems={topSpendingPayeesAll}
          monthDrill={chartMonthDrill}
          rangeLabel={dateRange.label}
          totalsMonthCount={inRangeChartMonths.length}
          spendingInfo="Every dollar that left your accounts: everyday purchases, money to Jamie, BoxingRX spending, loan payments, and interest owed. Same total as the Total Cash Flow breakdown below."
          showBreakdown={false}
        />
      ),
    },
    {
      id: "recent-txns",
      label: L["recent-txns"],
      node: (
        <div className="card-v3 overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Recent Transactions</h2>
            <Link
              href="/personal/transactions"
              className="text-xs font-medium text-pos hover:text-pos"
            >
              View all
            </Link>
          </div>
          <div className="divide-y divide-border">
            {recent.length === 0 ? (
              <p className="p-5 text-sm text-faint">No transactions in this period.</p>
            ) : (
              recent.map((t) => {
                const positive = t.amount > 0;
                const initial = (t.payee || "?").trim().charAt(0).toUpperCase();
                return (
                  <div
                    key={t.id}
                    className="flex items-center justify-between px-5 py-3.5 hover:bg-surface transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-surface flex items-center justify-center shrink-0">
                        <span className="text-muted text-xs font-bold">{initial}</span>
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">
                            {t.payee || "—"}
                          </p>
                          {t.is_split && (
                            <span
                              title="Split transaction"
                              className="shrink-0 inline-flex items-center justify-center w-4 h-4 rounded text-[9px] font-bold text-violet-700 bg-violet-100 border border-violet-200"
                            >
                              S
                            </span>
                          )}
                          {t.created_via === "mint-import" && <MintBadge />}
                          {t.created_via === "biz-personal" && (
                            <HoverTip
                              text="Personal purchase made on a business card — moved here from the business side."
                              className="inline-flex shrink-0 cursor-help"
                            >
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-blue-500/20 text-blue-700 border border-blue-500/30 uppercase tracking-wide leading-none">
                                BIZ
                              </span>
                            </HoverTip>
                          )}
                        </div>
                        <p className="text-xs text-faint truncate">
                          {t.category && t.category !== "NA" ? t.category : "Uncategorized"}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 ml-3">
                      <p
                        className={`text-sm font-semibold ${
                          positive ? "text-pos" : "text-foreground"
                        }`}
                      >
                        {positive ? "+" : "-"}${fmt(Math.abs(t.amount))}
                      </p>
                      <p className="text-xs text-faint">
                        {new Date(t.date + "T12:00:00").toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                        })}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ),
    },
  ];

  const periodWord = dateRange.label === "This Month" ? "this month" : dateRange.label.toLowerCase();
  const leafName = (cat: string) => cat.split(":").pop()?.trim() || cat;
  const topSpend = varSpendCategories.slice(0, 3);
  const trendMonths = chartMonthlyData.slice(-6);
  const avgMonth = trendMonths.length > 0 ? trendMonths.reduce((sum, m) => sum + m.net, 0) / trendMonths.length : 0;
  // Private loans, all time: positive = people owe you (same sign the card uses).
  const loansOwed = loanParties.reduce((sum, p) => sum + p.netOwed, 0);

  const overviewHero = {
    value: cfCashFlowTotal,
    periodLabel: dateRange.label,
    // Only the current month has a real "days left" — see the old hero's note.
    daysLeft:
      dateRange.label === "This Month"
        ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate()
        : null,
    aheadSentence: "Left over after spending, interest and loan payments.",
    behindSentence: "Short: spending, interest and loan payments beat money in.",
    income: periodIncome,
    // Everything that left: spending, accrued interest, loan principal and large
    // paydowns — so money in − money out is exactly the big number.
    out: periodIncome - cfCashFlowTotal,
    trend: trendMonths.map((m) => ({ label: ovMonthLabel(m.key), value: m.net })),
    trendCaption: "left over each month",
    detail: heroBreakdown,
    show: ["month-kpis"],
  };

  const overviewGroups: OverviewGroup[] = [
    { id: "spend", label: "Where your money went", hint: "Spending, how the month will end, month by month", icon: "bag", tone: "tangerine" },
    { id: "own", label: "What you own & owe", hint: "Net worth, debt, credit left and your score", icon: "scale", tone: "grape" },
    showBizCards
      ? { id: "people", label: "Jamie & the gym", hint: "Money with Jamie, BoxingRX, and private loans", icon: "users", tone: "pink" }
      : { id: "people", label: "Private loans", hint: "Money you've lent or borrowed", icon: "users", tone: "pink" },
    { id: "activity", label: "Your transactions", hint: "The latest activity, and anything else", icon: "list", tone: "stone" },
  ];

  const overviewCards: OverviewCard[] = [
    {
      id: "spending",
      group: "spend",
      title: "Spending",
      tone: "tangerine",
      icon: "bag",
      value: ovMoney(cfSpendingTotal),
      sub: topSpend.length > 0 ? `Biggest: ${topSpend.map((c) => leafName(c.cat)).join(", ")}` : "Nothing spent yet",
      visual:
        topSpend.length > 0
          ? {
              kind: "rows",
              rows: topSpend.map((c) => ({
                label: leafName(c.cat),
                value: ovMoney(c.total),
                pct: (c.total / Math.max(1, topSpend[0].total)) * 100,
              })),
            }
          : undefined,
      show: ["var-spending", "personal-spending"],
      href: "/personal/budget",
      hrefLabel: "Open Budget",
    },
    {
      id: "month-end",
      group: "spend",
      title: "By month-end",
      tone: "indigo",
      icon: "calendar",
      value: ovMoney(projNetFlow, { signed: true }),
      valueTone: ovTone(projNetFlow),
      sub: `Expected for ${projMonthLabel}: ${ovMoney(projTotalIncome)} in, ${ovMoney(projTotalSpending)} out`,
      show: ["projected-stats"],
    },
    {
      id: "trend",
      group: "spend",
      title: "Month by month",
      tone: "teal",
      icon: "chart",
      value: ovMoney(avgMonth, { signed: true }),
      valueTone: ovTone(avgMonth),
      sub: `an average month, last ${trendMonths.length}`,
      visual: {
        kind: "bars",
        values: trendMonths.map((m) => m.net),
        labels: trendMonths.map((m) => ovMonthLabel(m.key)),
      },
      show: ["pl-summary"],
      href: "/personal/reports",
      hrefLabel: "Open Reports",
    },
    {
      id: "net-worth",
      group: "own",
      title: "Net worth",
      tone: "grape",
      icon: "scale",
      value: (
        <Suspense fallback={<span className="text-faint">…</span>}>
          <PersonalNetWorthValue person={effectivePerson} sinceDate={dateRange.start} helocExcluded={helocExcluded} />
        </Suspense>
      ),
      sub: (
        <Suspense fallback={null}>
          <PersonalNetWorthChange person={effectivePerson} sinceDate={dateRange.start} helocExcluded={helocExcluded} />
        </Suspense>
      ),
      show: ["net-worth"],
      href: "/personal/accounts",
      hrefLabel: "Open Accounts",
    },
    {
      id: "debt",
      group: "own",
      title: "Debt added",
      tone: "coral",
      icon: "trend",
      value: ovMoney(debtAddedInPeriod, { signed: true }),
      // More debt is bad news (red); paying it down is good news (green).
      valueTone: ovTone(-debtAddedInPeriod),
      sub:
        debtAddedInPeriod > 1
          ? `More owed than at the start of ${periodWord}`
          : debtAddedInPeriod < -1
          ? "Debt went down. Nice."
          : "No change in what you owe",
      show: ["debt-added"],
      href: "/personal/debt",
      hrefLabel: "Open Debt",
    },
    {
      id: "credit",
      group: "own",
      title: "Credit left",
      tone: "sky",
      icon: "card",
      value: ovMoney(availableCredit.totalAvailable),
      sub: availableCredit.totalLimit > 0 ? `of ${ovMoney(availableCredit.totalLimit)} in limits` : "No limits reported",
      visual:
        availableCredit.totalLimit > 0
          ? {
              kind: "meter",
              pct: availableCredit.utilizationPct,
              caption: `${Math.round(availableCredit.utilizationPct)}% used`,
            }
          : undefined,
      show: ["available-credit"],
      href: "/personal/debt",
      hrefLabel: "Open Debt",
    },
    ...(fico
      ? [
          {
            id: "fico",
            group: "own",
            title: "Credit score",
            tone: "sun",
            icon: "star",
            value: String(fico.score),
            sub:
              fico.change == null
                ? "Latest score on file"
                : fico.change === 0
                ? "Same as a month ago"
                : `${fico.change > 0 ? "Up" : "Down"} ${Math.abs(fico.change)} in the last month`,
            href: "/personal/fico",
          } satisfies OverviewCard,
        ]
      : []),
    ...(showBizCards
      ? [
          {
            id: "jamie",
            group: "people",
            title: "Jamie",
            tone: "pink",
            icon: "heart",
            value: periodJamieTotal > 0 ? ovMoney(-periodJamieTotal) : "$0",
            valueTone: periodJamieTotal > 0 ? "neg" : "plain",
            sub: `lent or gave Jamie, ${periodWord}`,
            detail: jamieTile,
            show: ["jamie-spending"],
          } satisfies OverviewCard,
          {
            id: "boxingrx",
            group: "people",
            title: "BoxingRX",
            tone: "ocean",
            icon: "bolt",
            value: ovMoney(-periodBoxingRxNet, { signed: periodBoxingRxNet < 0 }),
            valueTone: ovTone(-periodBoxingRxNet),
            sub: periodBoxingRxNet < 0 ? "the gym paid back more than it took" : "new money the gym owes you",
            detail: brxTile,
            show: ["boxing-rx"],
            href: "/business",
            hrefLabel: "Open Business",
          } satisfies OverviewCard,
        ]
      : []),
    {
      id: "loans",
      group: "people",
      title: "Private loans",
      tone: "lime",
      icon: "cash",
      value: ovMoney(Math.abs(loansOwed)),
      sub: `${loansOwed >= 0 ? "owed to you" : "you owe"}, all time · ${loanParties.length} ${
        loanParties.length === 1 ? "person" : "people"
      }`,
      show: ["private-loans"],
    },
    {
      id: "recent",
      group: "activity",
      title: "Transactions",
      tone: "stone",
      icon: "list",
      value: filteredTxs.length.toLocaleString("en-US"),
      sub:
        recent.length > 0
          ? `Latest: ${recent
              .slice(0, 3)
              .map((t) => t.payee || "—")
              .join(", ")}`
          : "None in this period",
      visual:
        recent.length > 0
          ? { kind: "dots", names: recent.slice(0, 4).map((t) => t.payee || "?"), caption: periodWord }
          : undefined,
      show: ["recent-txns"],
      href: "/personal/transactions",
      hrefLabel: "All transactions",
    },
  ];

  return (
    <div className="p-4 sm:p-6">
      <SeveranceViewProvider excluded={severanceExcluded}>
      {/* Frozen header — the title, quick actions and the date filter all stay
          pinned while the dashboard scrolls underneath. Must be a DIRECT child
          of the padded page root: nested inside a short wrapper it would only
          stick for that wrapper's height. The negative top/side margins let the
          solid background sit flush to the top of AppShell's scroll area and run
          edge-to-edge; the matching padding puts the inset back. */}
      <div className="sticky top-0 z-30 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 mb-5 space-y-3 border-b border-border bg-background px-4 sm:px-6 pt-4 sm:pt-6 pb-3">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-faint">
              {topMode === "global"
                ? `Global · ${globalSub.charAt(0).toUpperCase() + globalSub.slice(1)}`
                : "Personal"}{" "}
              · {dateRange.label}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground mt-0.5">
              Overview
            </h1>
          </div>
          <div className="flex items-center gap-2 self-center">
            <QuickAddCashButton categories={quickAddCategories} />
            <span className="text-xs text-faint">{filteredTxs.length} txns</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToggle current={range} from={params.from} to={params.to} />
          <AiInsightsButton
            type="personal"
            data={{
              period: dateRange.label,
              income: periodIncome,
              spending: cfSpendingTotal,
              cashFlowNet: cfCashFlowTotal,
              principalPaid: cfDebtPrincipalAmount + cfLargePaydownShown,
              bizDebtTotal,
              topVarCategories: topVariableCategories,
              topRecurring: recurringExpenses.slice(0, 4),
            }}
          />
          {/* The HELOC and severance switches live behind one Filters button
              so they don't crowd the header. The badge counts the ones that
              are changing the numbers right now. */}
          {(showHelocFilter || showSeveranceFilter) && (
            <DebtFiltersMenu
              align="right"
              compact
              activeCount={(showHelocFilter && helocExcluded ? 1 : 0) + (showSeveranceFilter && severanceExcluded ? 1 : 0)}
            >
              {showHelocFilter && (
                <DebtFiltersSection label="Home equity line (HELOC)">
                  <HelocToggle helocExcluded={helocExcluded} />
                </DebtFiltersSection>
              )}
              {showSeveranceFilter && (
                <DebtFiltersSection label="Severance">
                  <SeveranceToggle excluded={severanceExcluded} amount={severanceInPeriod} />
                </DebtFiltersSection>
              )}
            </DebtFiltersMenu>
          )}
        </div>
      </div>

      {/* The answer first, then one small coloured card per question. Each
          card opens the detailed section(s) the old dashboard showed for that
          topic — see the cards built above the return. */}
      <OverviewHub
        hero={overviewHero}
        alerts={{ count: alerts.length, titles: alerts.slice(0, 3).map((a) => a.title), show: ["alerts"] }}
        cards={overviewCards}
        groups={overviewGroups}
        sections={overviewSections}
      />
      <TransactionDetailShim categories={quickAddCategories} />
      </SeveranceViewProvider>
    </div>
  );
}

/** The newest FICO score and its change from the score on file 30+ days
 *  before today. No older score → no change shown. */
function ficoTrend(rows: { date: string; score: number }[], today: string) {
  const sorted = rows.filter((r) => r.date && Number(r.score) > 0).sort((a, b) => b.date.localeCompare(a.date));
  if (sorted.length === 0) return null;
  const latest = sorted[0];
  const cutoff = new Date(`${today}T12:00:00`);
  cutoff.setDate(cutoff.getDate() - 30);
  const cut = ymd(cutoff);
  const before = sorted.find((r) => r.date <= cut);
  return {
    score: Number(latest.score),
    change: before && latest.date > cut ? Number(latest.score) - Number(before.score) : null,
  };
}

// ── Sub-components

function EmptyState() {
  return (
    <div className="p-4 sm:p-6">
      <div className="card-v3 p-8 text-center">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-pos/10 flex items-center justify-center mb-4">
          <svg
            className="w-7 h-7 text-pos"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M7 16a4 4 0 01-.88-7.9A5 5 0 0115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
            />
          </svg>
        </div>
        <h2 className="text-lg font-bold text-foreground mb-1">No transactions yet</h2>
        <p className="text-sm text-muted mb-5">
          Upload your Quicken Simplifi CSV to see your finances.
        </p>
        <Link
          href="/settings/general"
          className="inline-block px-5 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors"
        >
          Upload CSV
        </Link>
      </div>
    </div>
  );
}
// The Today tab: what's going on today on top, the money overview underneath.
// Each streams in on its own, so the day's plan shows up straight away instead
// of waiting on the overview's queries.
export default function TodayPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <>
      <TodaySection page="personal" />
      <Suspense fallback={<OverviewSkeleton />}>
        <PersonalDashboard searchParams={searchParams} />
      </Suspense>
    </>
  );
}
