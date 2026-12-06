import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";
import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { getTopMode } from "@/lib/view";
import {
  isDebtSort,
  isDebtType,
  isDebtScope,
  isDebtSecuredBy,
  fmtApr,
  fmtMoney,
  scopesForPerson,
  sortAccounts,
  summarize,
  buildMonthlyTrend,
  buildScopedMonthlyTrend,
  buildAccountMonthlyTrend,
  calcMonthlyAccruingInterest,
  expiringPromoTiers,
  rateTiersFromJson,
  sumDebtInterest,
  type DebtAccount,
  type DebtScope,
  type DebtSort,
  type FicoEntry,
  type TrendRow,
  hasBalanceReading,
  debtPageHref,
  HIDE_CARS_PARAM,
  HIDE_CARS_VALUE,
  HIDE_TD_PARAM,
  HIDE_TD_VALUE,
  isTdBankLoan,
} from "@/lib/debt";
import { AiSummaryCard } from "@/components/AiSummaryCard";
import { DebtScopeChart } from "@/components/DebtScopeChart";
import { DebtAccountStackedChart } from "@/components/DebtAccountStackedChart";
import { DebtGroupCards } from "@/components/DebtGroupCards";
import { DebtPrintExport } from "@/components/DebtPrintExport";
import { DebtSummary } from "@/components/DebtSummary";
import { DebtList } from "@/components/DebtList";
import { LegalDebtToggle } from "@/components/LegalDebtToggle";
import { CarLoansToggle, TdLoansToggle } from "@/components/CarLoansToggle";
import { DebtFiltersMenu, DebtFiltersSection } from "@/components/DebtFiltersMenu";
import { DebtSortControl } from "@/components/DebtSortControl";
import { AddDebtAccountModal } from "@/components/AddDebtAccountModal";
import { getUserDebtSections } from "@/lib/debt-section-actions";
import { FicoSection } from "@/components/FicoSection";
import { DebtTrendChart } from "@/components/DebtTrendChart";
import { DeferredMount } from "@/components/DeferredMount";
import { CreditReportUploadModal } from "@/components/CreditReportUploadModal";
import { loadCsvDebtInterest } from "@/lib/debt-csv-interest";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  BoxingRxDebtCard,
  type BizDebtAccountRow,
} from "@/components/BoxingRxDebtCard";
import { PayDownCalculator } from "@/components/PayDownCalculator";
import { RefinanceAnalyzer } from "@/components/RefinanceAnalyzer";
import {
  applyLedgerBusinessDebtBalances,
  loadLedgerBusinessDebtBalances,
  loadLedgerBusinessDebtHistory,
  syncLedgerBackedBusinessDebts,
} from "@/lib/business-ledger-debt";
import { loadDueToChris } from "@/lib/due-to-chris";
import { loadRolledInCarDebt } from "@/lib/rolled-in-car-debt";
import {
  BoxingRxContribCard,
  type ContribPoint,
  type ContribTxn,
} from "@/components/BoxingRxContribCard";

type SearchParams = { sort?: string; legal?: string; cars?: string; td?: string };

export default async function PersonalDebtPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const [{ sort: sortRaw, legal: legalRaw, cars: carsRaw, td: tdRaw }, person, sections, topMode] = await Promise.all([
    searchParams,
    getSelectedPerson(),
    getUserDebtSections(),
    getTopMode(),
  ]);
  const sort: DebtSort = isDebtSort(sortRaw) ? sortRaw : "balance-desc";
  const isGlobal = topMode === "global";
  // "Legal" toggle only makes sense on a Chris- or Jamie-side profile — it
  // asks "what am I personally on the hook for," which is meaningless for
  // Joint/Lennon/Global (those already show everyone's debt). "Personal"
  // (combined = Chris + Rental) counts as Chris-side.
  const legalAvailable = !isGlobal && (person === "chris" || person === "jamie" || person === "combined");
  const legalOn = legalAvailable && legalRaw === "on";
  // Who to check secured_by against — "combined" is Chris's own tab (P = CM + LC).
  const legalPerson: "chris" | "jamie" = person === "jamie" ? "jamie" : "chris";
  const hideCars = carsRaw === HIDE_CARS_VALUE;
  const hideTd = tdRaw === HIDE_TD_VALUE;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Auto-sync: pull any credit/loan plaid_accounts not yet in debt_accounts
  if (!isGlobal) {
    const defaultScope: DebtScope = person === "joint" || person === "all" ? "chris" : person === "lennon" ? "lennon" : person === "combined" ? "chris" : person as DebtScope;

    function toTitleCase(s: string): string {
      return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    }
    function plaidToDebtType(type: string, subtype: string | null): string {
      if (type === "credit") return "credit_card";
      const st = (subtype ?? "").toLowerCase();
      if (st.includes("mortgage") || st === "home equity" || st === "home_equity") return "mortgage";
      if (st === "auto" || st.includes("vehicle")) return "auto_loan";
      if (st.includes("student")) return "student_loan";
      if (st.includes("personal")) return "personal_loan";
      if (st.includes("line") || st.includes("heloc")) return "line_of_credit";
      return "other";
    }

    const [{ data: plaidLiabilities }, { data: linked }] = await Promise.all([
      supabase
        .from("plaid_accounts")
        .select("plaid_account_id, name, type, subtype, current_balance, section, scope, owner, is_excluded")
        .eq("user_id", user.id)
        .eq("is_hidden", false)
        .in("type", ["credit", "loan"]),
      supabase
        .from("debt_accounts")
        .select("id, plaid_account_id, name")
        .eq("user_id", user.id)
        .not("plaid_account_id", "is", null),
    ]);

    const linkedMap = new Map((linked ?? []).map((r) => [r.plaid_account_id as string, r]));
    // Skip is_excluded accounts entirely (the "hide from personal totals" toggle
    // must keep debts out too, e.g. business CCs sitting on a personal Plaid
    // item, or the dup half of a card connected via two items). Business-scoped
    // accounts get a debt row but with scope='business' so they route to the
    // Business section instead of contaminating CM totals.
    const toInsert = (plaidLiabilities ?? []).filter(
      (a) => !linkedMap.has(a.plaid_account_id) && a.is_excluded !== true,
    );

    // Per-account owner is the source of truth. Mixed-item Plaid connections
    // (e.g. a Jamie-owned auto loan sitting on Chris's Plaid item) would
    // otherwise pick up `defaultScope` from whoever first hit the debt page.
    // Same lesson as PR #1060 (plaid-liabilities.ts).
    const ownerToScope = (owner: string | null | undefined): DebtScope | null => {
      if (owner === "chris" || owner === "jamie" || owner === "joint" || owner === "lennon" || owner === "business") {
        return owner;
      }
      return null;
    };

    // Fix casing on already-linked accounts whose names are all-caps
    const toRename = (linked ?? []).filter((r) => {
      const n = r.name as string;
      return n === n.toUpperCase() && n !== n.toLowerCase();
    });
    await Promise.all([
      toInsert.length > 0
        ? // Upsert, not insert: this read-then-write runs on every render, so
          // two renders landing together (two tabs, a prefetch racing a real
          // navigation) both saw "missing" and both inserted — that is how the
          // duplicate "Sofi Loan (Original)" rows appeared 0.2s apart on
          // 08/05/2026. The unique index from
          // supabase/debt_accounts_unique_plaid_account.sql turns the loser of
          // the race into a no-op instead of a duplicate.
          supabase.from("debt_accounts").upsert(
            toInsert.map((a) => ({
              user_id: user.id,
              scope:
                a.scope === "business"
                  ? "business"
                  : (ownerToScope((a as { owner?: string | null }).owner) ??
                      (a.section === "LENNON COURT"
                        ? "lennon"
                        : defaultScope)),
              type: plaidToDebtType(a.type, a.subtype),
              name: toTitleCase(a.name),
              balance: Math.abs(Number(a.current_balance ?? 0)),
              interest_rate: 0,
              min_monthly_payment: 0,
              plaid_account_id: a.plaid_account_id,
            })),
            { onConflict: "user_id,plaid_account_id", ignoreDuplicates: true }
          )
        : Promise.resolve(),
      ...toRename.map((r) =>
        supabase
          .from("debt_accounts")
          .update({ name: toTitleCase(r.name as string) })
          .eq("id", r.id)
          .eq("user_id", user.id)
      ),
    ]);
  }

  const scopes: DebtScope[] = isGlobal
    ? ["chris", "jamie", "joint", "business", "lennon"]
    : scopesForPerson(person);

  const ficoPersons = isGlobal || person === "joint" || person === "all" ? (["chris", "jamie"] as const) : person === "lennon" ? ([] as const) : person === "combined" ? (["chris"] as const) : ([person] as const);
  const ficoQueries = ficoPersons.map((p) =>
    supabase
      .from("fico_history")
      .select("id, person, date, score, note")
      .eq("user_id", user.id)
      .eq("person", p)
      .order("date", { ascending: false })
      .limit(12),
  );

  // Tab routing: LC debts live as scope='joint' + section='Lennon Court'
  // (until the CHECK constraint accepts scope='lennon' directly). Fold both
  // signals together — same pattern as /personal/page.tsx and PersonalSummary:
  //   LC      → scope='lennon' OR section='Lennon Court'
  //   P/Joint → scope IN (...) OR section='Lennon Court'
  //   CM, JM  → scope IN (...) AND section IS NULL/non-LC  (LC stays out)
  //   Global  → all scopes, no section filter
  const debtSelect =
    "id, scope, name, type, balance, interest_rate, rate_type, intro_rate, intro_rate_expires, min_monthly_payment, opened_date, notes, plaid_account_id, section, credit_report_day, term_months, closed_at, secured_by, rate_tiers";
  const debtListQuery = isGlobal
    ? supabase.from("debt_accounts").select(debtSelect).in("scope", scopes)
    : person === "lennon"
    ? supabase
        .from("debt_accounts")
        .select(debtSelect)
        .or("scope.eq.lennon,section.eq.Lennon Court")
    : person === "all"
    // Combined ("all"): everything — match the overview and PersonalSummary.
    ? supabase.from("debt_accounts").select(debtSelect).in("scope", scopes)
    : person === "combined" || person === "joint"
    ? supabase
        .from("debt_accounts")
        .select(debtSelect)
        .or(`scope.in.(${scopes.join(",")}),section.eq.Lennon Court`)
    : supabase
        .from("debt_accounts")
        .select(debtSelect)
        // CM/JM: include their own-scope accounts freely; only include
        // joint accounts that have NO section — any section tag means
        // the account belongs to a property group (LC, Real Estate, etc.)
        .or(`scope.eq.${person},and(scope.eq.joint,section.is.null)`);

  // Legal toggle: pull in accounts scoped to someone else where this person
  // is `secured_by` (e.g. Jamie's car loan that Chris co-signed). Merged into
  // `accounts` below and deduped against the scope-based result.
  const legalQuery = legalOn
    ? supabase.from("debt_accounts").select(debtSelect).eq("secured_by", legalPerson)
    : null;

  const [{ data }, { data: histData }, legalData, ...ficoResults] = await Promise.all([
    debtListQuery,
    fetchAllRows((pFrom, pTo) =>
      supabase
        .from("debt_history")
        .select("account_id, interest_charged, date, balance, note")
        .eq("user_id", user.id)
        .order("date")
        .order("id")
        .range(pFrom, pTo),
    ),
    legalQuery ?? Promise.resolve({ data: null }),
    ...ficoQueries,
  ]);

  const ficoByPerson = new Map<string, FicoEntry[]>();
  ficoPersons.forEach((p, i) => {
    const rows = ficoResults[i]?.data ?? [];
    ficoByPerson.set(
      p,
      rows.map((r) => ({
        id: String(r.id),
        person: r.person as "chris" | "jamie",
        date: String(r.date),
        score: Number(r.score),
        note: (r.note as string | null) ?? null,
      })),
    );
  });

  function mapDebtRow(r: Record<string, unknown>): DebtAccount | null {
    const scope = String(r.scope ?? "");
    const type = String(r.type ?? "");
    if (!isDebtScope(scope) || !isDebtType(type)) return null;
    return {
      id: String(r.id),
      scope,
      type,
      name: String(r.name ?? ""),
      balance: Number(r.balance ?? 0),
      interest_rate: Number(r.interest_rate ?? 0),
      rate_type: r.rate_type === "variable" ? "variable" : "fixed",
      intro_rate: r.intro_rate != null ? Number(r.intro_rate) : null,
      intro_rate_expires: (r.intro_rate_expires as string | null) ?? null,
      min_monthly_payment: Number(r.min_monthly_payment ?? 0),
      opened_date: (r.opened_date as string | null) ?? null,
      notes: (r.notes as string | null) ?? null,
      plaid_account_id: (r.plaid_account_id as string | null) ?? null,
      section: (r.section as string | null) ?? null,
      credit_report_day: r.credit_report_day != null ? Number(r.credit_report_day) : null,
      term_months: r.term_months != null ? Number(r.term_months) : null,
      closed_at: (r.closed_at as string | null) ?? null,
      secured_by: isDebtSecuredBy(String(r.secured_by ?? "")) ? (r.secured_by as DebtAccount["secured_by"]) : null,
      rate_tiers: rateTiersFromJson(r.rate_tiers),
    } satisfies DebtAccount;
  }

  const allAccounts: DebtAccount[] = ((data ?? []) as Array<Record<string, unknown>>)
    .map(mapDebtRow)
    .filter((a): a is DebtAccount => a !== null);

  if (legalOn) {
    const existingIds = new Set(allAccounts.map((a) => a.id));
    const legalExtras = ((legalData?.data ?? []) as Array<Record<string, unknown>>)
      .map(mapDebtRow)
      .filter((a): a is DebtAccount => a !== null && !existingIds.has(a.id))
      .map((a) => ({ ...a, legalOnly: true }));
    allAccounts.push(...legalExtras);
  }

  // "Exclude cars" drops car loans here, before anything is totalled, so the
  // summary, breakdown bar, Debt over time chart and list all agree. The
  // chart follows because its history is filtered to these account ids.
  const hasCarLoans = allAccounts.some((a) => a.type === "auto_loan");
  // "Include TD Bank loans" off works the same way.
  const hasTdLoans = allAccounts.some(isTdBankLoan);
  const accounts = allAccounts.filter(
    (a) => !(hideCars && a.type === "auto_loan") && !(hideTd && isTdBankLoan(a)),
  );
  const viewParams = {
    sort: sort !== "balance-desc" ? sort : undefined,
    legal: legalOn ? "on" : undefined,
    [HIDE_CARS_PARAM]: hideCars ? HIDE_CARS_VALUE : undefined,
    [HIDE_TD_PARAM]: hideTd ? HIDE_TD_VALUE : undefined,
  };

  // Archived debts (closed_at) are closed whatever balance they were left
  // with: the bank sync stops updating them, so a leftover figure is stale.
  // That matches the Business page. An open debt paid down to $0 still
  // belongs in the list — it used to vanish from every section — but adds
  // nothing to the totals, charts or payoff tools.
  const openAccounts = accounts.filter((a) => !a.closed_at);
  const activeAccounts = openAccounts.filter((a) => a.balance > 0);
  const closedAccounts = accounts.filter((a) => !!a.closed_at);

  const sorted = sortAccounts(openAccounts, sort);
  const summary = summarize(activeAccounts);
  const defaultScope: DebtScope = person === "combined" || person === "joint" || person === "all" ? "chris" : person === "jamie" ? "jamie" : person === "lennon" ? "lennon" : person as DebtScope;

  const accountIds = new Set(accounts.map((a) => a.id));
  const now = nowPacific();
  const thisMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const trendRows: TrendRow[] = [];
  for (const h of histData ?? []) {
    if (!accountIds.has(String(h.account_id))) continue;
    trendRows.push({
      account_id: String(h.account_id),
      date: String(h.date),
      balance: h.balance === null ? null : Number(h.balance),
      interest_charged: Number(h.interest_charged ?? 0),
      note: (h.note as string | null) ?? null,
    });
  }

  // Promo rate alerts — flag anything expiring within 60 days
  const PROMO_ALERT_DAYS = 60;
  const todayStr = todayLocalISO();
  const alertCutoffStr = (() => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + PROMO_ALERT_DAYS);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  // Boxing RX cards — shown for CM and P (combined includes chris scope)
  // Personal-only copy: no business side, so no Boxing RX cards.
  const showBizCards = false as boolean;

  // Everything below needs only `accounts`, so it all goes out together rather
  // than as four sequential round trips.
  const [csvInterest, dueToChrisRes, bizData, rolledInCarDebt] = await Promise.all([
    // Interest charges from imported transactions; sumDebtInterest drops the
    // (account, month) pairs a history row already covers.
    loadCsvDebtInterest(supabase, user.id, accounts),
    // Fetched unconditionally: the Boxing RX cards are CM/combined only, but the
    // DebtList "Business" section also shows up in the global view, and it needs
    // the same live figure.
    loadDueToChris(supabase, user.id),
    showBizCards
      ? Promise.all([
          supabase
            .from("debt_accounts")
            .select("id, name, balance, secured_by")
            .eq("scope", "business")
            // Parity with the Personal overview: closed accounts (TM Capital) must
            // not count toward the card's headline total.
            .is("closed_at", null),
          supabase
            .from("business_transaction_lines")
            // `business_transaction_lines` has no `date`, `name` or `tx_id`
            // column — the date and payee live on the parent
            // `business_transactions` row, and the FK is `transaction_id`.
            // Selecting the columns that don't exist made PostgREST reject the
            // whole query, so `data` came back null and the contributions card
            // rendered $0 with no error anywhere.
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
        ])
      : Promise.resolve(null),
    // Old-car debt rolled into the Taycan loan — for the "Include Neg Equity"
    // switch on the Total Spending Debt card.
    loadRolledInCarDebt(supabase, user.id),
  ]);
  const interest = sumDebtInterest(trendRows, csvInterest, thisMonthPrefix);
  trendRows.push(...interest.txnRows);
  // Refunded finance charges net against charges; never surface a negative total.
  const lifetimeInterestTotal = Math.max(0, interest.lifetime);
  const thisMonthInterestTotal = Math.max(0, interest.thisMonth);

  const monthlyTrend = buildMonthlyTrend(trendRows, accountIds);
  const monthlyAccruingInterest = calcMonthlyAccruingInterest(activeAccounts);

  // Per-account interest breakdowns for the summary tiles
  type InterestBreakdownItem = { id: string; name: string; type: DebtAccount["type"]; value: number };
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const lifetimeInterestBreakdown: InterestBreakdownItem[] = [...interest.lifetimeByAccount.entries()]
    .filter(([, value]) => value > 0)
    .map(([id, value]) => { const a = accountById.get(id); return a ? { id, name: a.name, type: a.type, value } : null; })
    .filter((x): x is InterestBreakdownItem => x !== null)
    .sort((a, b) => b.value - a.value);
  const thisMonthInterestBreakdown: InterestBreakdownItem[] = [...interest.thisMonthByAccount.entries()]
    .filter(([, value]) => value > 0)
    .map(([id, value]) => { const a = accountById.get(id); return a ? { id, name: a.name, type: a.type, value } : null; })
    .filter((x): x is InterestBreakdownItem => x !== null)
    .sort((a, b) => b.value - a.value);

  // Per-account balance history for expandable row charts
  const accountHistoryMap: Record<string, { date: string; balance: number }[]> = {};
  for (const row of trendRows) {
    // Interest-only rows and __ytd_snapshot__ rows carry no real balance —
    // charting them drew a spike to $0 (or to a fake Jan-1 figure) on every
    // per-account sparkline.
    if (!hasBalanceReading(row)) continue;
    if (!accountHistoryMap[row.account_id]) accountHistoryMap[row.account_id] = [];
    accountHistoryMap[row.account_id].push({ date: row.date, balance: row.balance });
  }

  const introExpiringAccounts = activeAccounts.filter(
    (a) => a.intro_rate_expires && a.intro_rate_expires >= todayStr && a.intro_rate_expires <= alertCutoffStr,
  );

  type TierAlert = { accountId: string; accountName: string; label: string; apr: number; balance: number; promo_expires: string };
  const tierPromoAlerts: TierAlert[] = activeAccounts.flatMap((a) =>
    expiringPromoTiers(rateTiersFromJson(a.rate_tiers), todayStr, alertCutoffStr).map((t) => ({
      accountId: a.id,
      accountName: a.name,
      label: t.label,
      apr: t.apr,
      balance: t.balance,
      promo_expires: t.promo_expires as string,
    })),
  );
  const hasPromoAlerts = introExpiringAccounts.length > 0 || tierPromoAlerts.length > 0;

  let bizDebtAccounts: BizDebtAccountRow[] = [];
  let bizDebtTrend: ReturnType<typeof buildMonthlyTrend> = [];
  let bizDebtTotal = 0;
  let contribTrend: ContribPoint[] = [];
  const contribTxns: ContribTxn[] = [];
  let contribTotal = 0;
  const dueToChrisNet = dueToChrisRes.net;

  if (bizData) {
    const [bizRes, contribRes, ledgerBalances] = bizData;

    // AmPac and PACE carry hand-typed balances that go stale; the ledger has
    // the live figure. Write it back so the readers that don't apply this
    // override themselves converge too.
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

    const bizIds = new Set(bizDebtAccounts.map((a) => a.id));
    const bizTrendRows = (histData ?? [])
      .filter((h) => bizIds.has(String(h.account_id)))
      .map((h) => ({
        account_id: String(h.account_id),
        date: String(h.date),
        balance: (h as Record<string, unknown>).balance === null
          ? null
          : Number((h as Record<string, unknown>).balance),
        interest_charged: Number(h.interest_charged ?? 0),
        note: (h as Record<string, unknown>).note as string | null,
      }));
    // AmPac and PACE have never had a `debt_history` row, so the chart summed
    // 3 of the 5 business debts and topped out at $25,271 under a $50,795
    // headline. Their ledger lines replay the real amortization curve, which
    // lands exactly on the balances the headline already uses.
    bizTrendRows.push(
      ...(await loadLedgerBusinessDebtHistory(
        supabase,
        user.id,
        bizDebtAccounts,
        (histData ?? []) as Array<{ account_id: unknown; date: unknown }>,
      )),
    );
    bizDebtTrend = buildMonthlyTrend(bizTrendRows, bizIds);

    const vehicleRegex = /vehicle|auto|car/i;
    const byMonth = new Map<string, number>();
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

  // Scoped stacking: show per-scope breakdown when multiple scopes are visible.
  const activeScopes = scopes.filter((s) =>
    activeAccounts.some((a) => a.scope === s),
  );
  const showScopeChart = activeScopes.length >= 2;
  const accountScopeMap = new Map<string, DebtScope>(
    activeAccounts.map((a) => [a.id, a.scope]),
  );
  const scopedTrend = showScopeChart
    ? buildScopedMonthlyTrend(trendRows, accountScopeMap)
    : [];

  // Per-account stacked chart for joint view with multiple accounts.
  const isJointMulti =
    !isGlobal &&
    (person === "joint") &&
    activeAccounts.length >= 2;
  const accountTrend = isJointMulti
    ? buildAccountMonthlyTrend(trendRows, activeAccounts)
    : [];

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Debt</h1>
          <p className="text-xs text-muted mt-0.5">
            {activeAccounts.length} account{activeAccounts.length === 1 ? "" : "s"}
            {closedAccounts.length > 0 && ` · ${closedAccounts.length} closed`}
            {" "}· viewing as {PERSON_LABELS[person]}
            {legalOn && " · including debt you're legally liable for"}
            {hideCars && " · car loans excluded"}
            {hideTd && " · TD Bank loans excluded"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {(legalAvailable || hasCarLoans || hideCars || hasTdLoans || hideTd) && (
            <DebtFiltersMenu activeCount={(legalOn ? 1 : 0) + (hideCars ? 1 : 0) + (hideTd ? 1 : 0)}>
              {legalAvailable && (
                <DebtFiltersSection label="Whose debt">
                  <LegalDebtToggle />
                </DebtFiltersSection>
              )}
              {(hasCarLoans || hideCars || hasTdLoans || hideTd) && (
                <DebtFiltersSection label="Count these loans">
                  {(hasCarLoans || hideCars) && (
                    <CarLoansToggle
                      hidden={hideCars}
                      includeHref={debtPageHref("/personal/debt", { ...viewParams, [HIDE_CARS_PARAM]: undefined })}
                      excludeHref={debtPageHref("/personal/debt", { ...viewParams, [HIDE_CARS_PARAM]: HIDE_CARS_VALUE })}
                    />
                  )}
                  {(hasTdLoans || hideTd) && (
                    <TdLoansToggle
                      hidden={hideTd}
                      includeHref={debtPageHref("/personal/debt", { ...viewParams, [HIDE_TD_PARAM]: undefined })}
                      excludeHref={debtPageHref("/personal/debt", { ...viewParams, [HIDE_TD_PARAM]: HIDE_TD_VALUE })}
                    />
                  )}
                </DebtFiltersSection>
              )}
            </DebtFiltersMenu>
          )}
          {(person === "chris" || person === "jamie" || person === "combined") && <CreditReportUploadModal accounts={activeAccounts} person={person === "combined" ? "chris" : person} />}
          {activeAccounts.length > 0 && (
            <DebtPrintExport
              accounts={activeAccounts}
              view={{ person }}
              title={`Debt — ${PERSON_LABELS[person]}`}
              subtitle={[hideCars && "car loans excluded", hideTd && "TD Bank loans excluded"].filter(Boolean).join(" · ") || undefined}
            />
          )}
          <AddDebtAccountModal defaultScope={defaultScope} mode="personal" sections={sections} />
        </div>
      </div>

      {hasPromoAlerts && (
        <div className="bg-neg/10 border-2 border-neg/30 rounded-2xl px-4 py-4 sm:px-5">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-neg/10 flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-5 h-5 text-neg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-neg mb-2">
                {introExpiringAccounts.length + tierPromoAlerts.length === 1
                  ? "1 promo rate"
                  : `${introExpiringAccounts.length + tierPromoAlerts.length} promo rates`}{" "}
                expiring within 60 days
              </p>
              <div className="space-y-2">
                {introExpiringAccounts.map((a) => {
                  const days = Math.ceil(
                    (new Date(a.intro_rate_expires! + "T12:00:00").getTime() - now.getTime()) /
                      (1000 * 60 * 60 * 24),
                  );
                  return (
                    <div key={a.id} className="flex items-start justify-between gap-3">
                      <p className="text-sm text-neg">
                        <strong>{a.name}</strong> — intro rate expires in{" "}
                        <strong>{days} day{days !== 1 ? "s" : ""}</strong>
                      </p>
                      <Link href={`/personal/debt/${a.id}`}
                        className="text-xs font-semibold text-neg hover:text-neg shrink-0">
                        View →
                      </Link>
                    </div>
                  );
                })}
                {tierPromoAlerts.map((t, i) => {
                  const days = Math.ceil(
                    (new Date(t.promo_expires + "T12:00:00").getTime() - now.getTime()) /
                      (1000 * 60 * 60 * 24),
                  );
                  return (
                    <div key={i} className="flex items-start justify-between gap-3">
                      <p className="text-sm text-neg">
                        <strong>{t.accountName}</strong> — {t.label}{" "}
                        ({fmtApr(t.apr)}, {fmtMoney(t.balance)}) expires in{" "}
                        <strong>{days} day{days !== 1 ? "s" : ""}</strong>
                      </p>
                      <Link href={`/personal/debt/${t.accountId}`}
                        className="text-xs font-semibold text-neg hover:text-neg shrink-0">
                        View →
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      <AiSummaryCard
        type="debt"
        data={{
          scopeLabel: `${PERSON_LABELS[person]} debt`,
          accountCount: activeAccounts.length,
          totalBalance: summary.totalBalance,
          avgRate: summary.weightedApr,
          effectiveAvgRate: summary.effectiveWeightedApr,
          minMonthly: summary.totalMinPayment,
          monthlyInterestCharge: monthlyAccruingInterest,
          thisMonthInterest: thisMonthInterestTotal,
          lifetimeInterest: lifetimeInterestTotal,
          topAccounts: [...activeAccounts]
            .sort((a, b) => b.balance - a.balance)
            .slice(0, 5)
            .map((a) => ({ name: a.name, balance: a.balance, rate: a.interest_rate })),
          byType: summary.byType.map((t) => ({ type: t.type, total: t.total })),
          expiringPromos: [
            ...introExpiringAccounts.map((a) => ({
              name: a.name,
              days: Math.ceil((new Date(a.intro_rate_expires! + "T12:00:00").getTime() - now.getTime()) / 86400000),
            })),
            ...tierPromoAlerts.map((t) => ({
              name: `${t.accountName} (${t.label})`,
              days: Math.ceil((new Date(t.promo_expires + "T12:00:00").getTime() - now.getTime()) / 86400000),
            })),
          ],
        }}
      />

      <DebtGroupCards accounts={activeAccounts} person={person} rolledInCarDebt={rolledInCarDebt} />

      <DebtSummary
        summary={summary}
        count={activeAccounts.length}
        accounts={activeAccounts}
        person={person}
        lifetimeInterest={lifetimeInterestTotal}
        thisMonthInterest={thisMonthInterestTotal}
        monthlyAccruingInterest={monthlyAccruingInterest}
        thisMonthInterestBreakdown={thisMonthInterestBreakdown}
        lifetimeInterestBreakdown={lifetimeInterestBreakdown}
      />

      {monthlyTrend.length >= 2 && (
        <DeferredMount>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 pt-4 pb-3">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-semibold text-foreground">Debt over time</p>
            <div className="flex items-center gap-3 text-[10px] text-faint">
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-amber-400" />
                Interest
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-rose-400" />
                Added
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-emerald-400" />
                Reduced
              </span>
            </div>
          </div>
          <DebtTrendChart data={monthlyTrend} />
        </div>
        </DeferredMount>
      )}

      {/* Scope-colored stacked chart — global mode or joint view with multiple scopes */}
      {showScopeChart && scopedTrend.length >= 2 && (
        <DeferredMount>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 pt-4 pb-3">
          <p className="text-xs font-semibold text-foreground mb-1">Balance by source</p>
          <DebtScopeChart data={scopedTrend} activeScopes={activeScopes} />
        </div>
        </DeferredMount>
      )}

      {/* Per-account stacked chart — joint view, 2+ accounts */}
      {isJointMulti && accountTrend.length >= 2 && (
        <DeferredMount>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-5 pt-4 pb-3">
          <p className="text-xs font-semibold text-foreground mb-1">Balance by account</p>
          <DebtAccountStackedChart data={accountTrend} accounts={activeAccounts} />
        </div>
        </DeferredMount>
      )}

      {showBizCards && (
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
          />
        </div>
      )}

      {ficoPersons.map((p) => (
        <FicoSection key={p} person={p} history={ficoByPerson.get(p) ?? []} />
      ))}

      {activeAccounts.length > 0 && (
        <DebtSortControl baseHref={debtPageHref("/personal/debt", { ...viewParams, sort: undefined })} active={sort} />
      )}

      <DebtList accounts={sorted} closedAccounts={closedAccounts} baseHref="/personal/debt" person={person} isGlobal={isGlobal} accountHistoryMap={accountHistoryMap} dueToChris={dueToChrisNet} />

      {activeAccounts.length > 0 && (
        <PayDownCalculator accounts={activeAccounts} />
      )}

      {activeAccounts.length > 0 && (
        <RefinanceAnalyzer accounts={activeAccounts} />
      )}
    </div>
  );
}