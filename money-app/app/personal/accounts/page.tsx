import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { NewAccountMenu } from "@/components/NewAccountMenu";
import { LastSyncedBadge } from "@/components/LastSyncedBadge";
import { AccountsTree } from "./AccountsTree";
import { AccountUpload } from "./AccountUpload";
import { EditBalance } from "./EditBalance";
import { AccountTxTable, type AccountTx } from "./AccountTxTable";
import { InvestmentHoldings, type InvestmentHolding } from "./InvestmentHoldings";
import { TransactionsContent, type SearchParams as TxSearchParams } from "../transactions/TransactionsContent";
import { AccountNameEditor } from "@/components/AccountNameEditor";
import { AddTransactionModal } from "./AddTransactionModal";
import { effectiveOwedBalance } from "@/lib/account-balance";
import { asUnlinkedDebt, fetchUnlinkedDebts, type DebtRow, type UnlinkedDebt } from "@/lib/unlinked-debts";
import { netWorthOwnersForPerson, plaidAssetOwner, propertyAssetRows, vehicleAssetRows, type NetWorthAssetRow } from "@/lib/net-worth";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import type { DebtType } from "@/lib/debt";

export type AccountNode = {
  id: string;
  name: string;
  balance: number;
  needsAttention?: boolean;
  mask?: string;
  /** Set on debt-only rows (no bank feed): the row links out to the Debt page
   *  instead of opening a transaction register that would always be empty. */
  href?: string;
  /** Short caption under the name, e.g. "Credit report · min $611". */
  note?: string;
};

export type SubgroupNode = {
  name: string;
  balance: number;
  accounts: AccountNode[];
};

export type GroupNode = {
  name: string; // Banking | Investments | Assets | Liabilities
  balance: number;
  subgroups: SubgroupNode[];
};

export type SectionNode = {
  name: string; // PERSONAL | LENNON COURT | …
  balance: number;
  groups: GroupNode[];
};

const PLAID_ENABLED = Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);

type AccountRow = {
  id: string;
  item_id: string;
  plaid_account_id: string;
  name: string;
  custom_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current_balance: number | null;
  available_balance: number | null;
  credit_limit: number | null;
  is_hidden: boolean;
  is_excluded: boolean;
  scope: string | null;
  owner: string | null;
  section: string;
};

type ItemRow = {
  id: string;
  status: string;
  institution_name: string | null;
  scope: string;
};


export default async function AccountsOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [person, topMode, globalSub] = await Promise.all([
    getSelectedPerson(),
    getTopMode(),
    getGlobalSub(),
  ]);
  const effectivePerson =
    topMode === "global" ? (globalSub === "business" ? "chris" : globalSub) : person;

  const allParams = await searchParams;
  const { aid: selectedAccountId, from: fromUrl, ...txParams } = allParams;
  const safeFrom = fromUrl && fromUrl.startsWith("/") ? fromUrl : null;
  // Strip the back-URL from txParams so it doesn't get passed to TransactionsContent as a date
  if (safeFrom) delete txParams.from;

  const [
    { data: itemsData },
    { data: accountsData },
    unlinkedDebts,
    { data: linkedDebtData },
    { data: hiddenAcctData },
    { data: manualData },
    { data: vehicleData },
    { data: propertyData },
  ] = await Promise.all([
    supabase.from("plaid_items").select("id, status, institution_name, last_synced_at, scope"),
    supabase
      .from("plaid_accounts")
      .select("id, item_id, plaid_account_id, name, custom_name, mask, type, subtype, current_balance, available_balance, credit_limit, is_hidden, is_excluded, scope, owner")
      .eq("is_hidden", false)
      .order("name", { ascending: true }),
    // Debts with no Plaid account behind them (Jamie's credit-report cards, any
    // hand-entered loan) only ever showed on the Debt page. Fold them into the
    // same tree so the profile's account list — and its net worth — is complete.
    fetchUnlinkedDebts(supabase, user.id, effectivePerson),
    // A linked card or loan shows the Debt page's balance, not the bank feed's
    // copy: hand-entered loans are corrected on the Debt page only, so the
    // copy goes stale (TD Bank (Deferred) sat at a $60,000 guess).
    // Business debts stay with the business books: a business card parked on
    // a personal login keeps showing its own feed balance here.
    supabase
      .from("debt_accounts")
      .select("id, scope, section, name, type, balance, min_monthly_payment, plaid_account_id, closed_at")
      .eq("user_id", user.id)
      .neq("scope", "business")
      .not("plaid_account_id", "is", null),
    // Hidden bank links, for their last-4 only: a debt tied to a hidden old
    // copy of a card is still counted through the visible new copy, if any.
    supabase
      .from("plaid_accounts")
      .select("plaid_account_id, mask")
      .eq("is_hidden", true),
    // Hand-entered balances, cars and property count toward net worth on the
    // Overview, so they belong in this list and its Net Worth too.
    supabase.from("personal_balances").select("id, owner, kind, label, amount").eq("user_id", user.id),
    supabase.from("vehicles").select("id, person, name, model, current_value").eq("user_id", user.id),
    supabase.from("real_estate").select("id, person, current_value, nickname, address").eq("user_id", user.id),
  ]);

  const debtBalanceByPlaidId = new Map<string, number>();
  for (const d of (linkedDebtData ?? []) as DebtRow[] as Array<DebtRow & { plaid_account_id: string }>) {
    if (d.closed_at != null && debtBalanceByPlaidId.has(d.plaid_account_id)) continue;
    debtBalanceByPlaidId.set(d.plaid_account_id, Number(d.balance ?? 0));
  }
  // Amount owed on a card or loan — the Debt page's figure when it has one.
  const owedOn = (a: AccountRow) => debtBalanceByPlaidId.get(a.plaid_account_id) ?? effectiveOwedBalance(a);

  const items: ItemRow[] = (itemsData ?? []).map((i) => ({
    id: i.id,
    status: i.status,
    institution_name: (i as { institution_name?: string | null }).institution_name ?? null,
    scope: (i as { scope?: string | null }).scope ?? "personal",
  }));

  const lastSyncedAt = (itemsData ?? []).reduce((max, i) => {
    const ts = (i as { last_synced_at?: string | null }).last_synced_at;
    if (!ts) return max;
    if (!max) return ts;
    return ts > max ? ts : max;
  }, null as string | null);

  const itemStatus = new Map(items.map((i) => [i.id, i.status]));
  const itemSection = new Map(
    items.map((i) => [
      i.id,
      i.institution_name === "Lennon Court" ? "LENNON COURT" : "PERSONAL",
    ]),
  );
  const businessItemIds = new Set(
    items.filter((i) => i.scope === "business").map((i) => i.id),
  );

  const mappedAccounts: AccountRow[] = (accountsData ?? [])
    .filter((a) => {
      const acctScope = (a as { scope?: string | null }).scope ?? null;
      return !businessItemIds.has(a.item_id) || acctScope === "personal";
    })
    .map((a) => ({
      ...a,
      plaid_account_id: (a as { plaid_account_id?: string }).plaid_account_id ?? "",
      custom_name: (a as { custom_name?: string | null }).custom_name ?? null,
      is_excluded: (a as { is_excluded?: boolean }).is_excluded ?? false,
      scope: (a as { scope?: string | null }).scope ?? null,
      owner: (a as { owner?: string | null }).owner ?? null,
      current_balance: a.current_balance != null ? Number(a.current_balance) : null,
      available_balance:
        (a as { available_balance?: number | null }).available_balance != null
          ? Number((a as { available_balance?: number | null }).available_balance)
          : null,
      credit_limit:
        (a as { credit_limit?: number | null }).credit_limit != null
          ? Number((a as { credit_limit?: number | null }).credit_limit)
          : null,
      section: (a as { owner?: string | null }).owner === "lennon" ? "LENNON COURT" : (itemSection.get(a.item_id) ?? "PERSONAL"),
    }));

  // Deduplicate by plaid_account_id (same physical card in multiple connections).
  // Prefer the non-excluded copy so it shows in the main list; fall back to either.
  const dedupMap = new Map<string, AccountRow>();
  for (const a of mappedAccounts) {
    const key = a.plaid_account_id || a.id;
    const existing = dedupMap.get(key);
    if (!existing || (existing.is_excluded && !a.is_excluded)) {
      dedupMap.set(key, a);
    }
  }
  const accounts: AccountRow[] = [...dedupMap.values()];

  const activeAccounts = accounts.filter((a) => !a.is_excluded);
  const excludedAccounts = accounts.filter((a) => a.is_excluded);

  // One owner rule for every row on this page — accounts, debts, hand-entered
  // balances, cars, property — and the same one the Overview's net worth uses,
  // so the Net Worth tile here and there can't split (Jamie's tab used to drop
  // joint rows here while the Overview kept them).
  const netWorthOwners = netWorthOwnersForPerson(effectivePerson);
  const inTab = (owner: string) => netWorthOwners === null || netWorthOwners.has(owner);
  const filterSection = (list: AccountRow[]) => list.filter((a) => inTab(plaidAssetOwner(a)));

  const visibleAccounts = filterSection(activeAccounts);

  // A debt whose bank link is hidden (the old copy after a reconnect) or gone
  // has no row above, so this page's Net Worth left it out while the Overview,
  // which counts every debt, kept it: same label, two numbers. List it like an
  // unlinked debt instead. Skipped when a visible card or loan with the same
  // last-4 is counted here already (the new copy of the same card), so it is
  // never counted twice. A link Chris marked excluded keeps its row in the
  // Excluded list, as before.
  const countedPlaidIds = new Set(accounts.map((a) => a.plaid_account_id).filter(Boolean));
  const countedLiabilityMasks = new Set(
    activeAccounts
      .filter((a) => (a.type === "credit" || a.type === "loan") && a.mask)
      .map((a) => a.mask as string),
  );
  const hiddenMaskByPlaidId = new Map(
    ((hiddenAcctData ?? []) as Array<{ plaid_account_id: string | null; mask: string | null }>)
      .filter((h) => h.plaid_account_id && h.mask)
      .map((h) => [h.plaid_account_id as string, h.mask as string]),
  );
  const orphanLinkedDebts: UnlinkedDebt[] = ((linkedDebtData ?? []) as DebtRow[])
    .filter((d) => d.closed_at == null && d.plaid_account_id && !countedPlaidIds.has(d.plaid_account_id))
    .filter((d) => {
      const mask = hiddenMaskByPlaidId.get(d.plaid_account_id as string);
      return !(mask && countedLiabilityMasks.has(mask));
    })
    .map(asUnlinkedDebt)
    .filter((d) => d.name !== "" && inTab(d.owner));
  const debtRowsShown = [...unlinkedDebts, ...orphanLinkedDebts];

  const debtBasePath = topMode === "global" ? "/global/debt" : "/personal/debt";

  const manualRows = ((manualData ?? []) as Array<{ id: string; owner: string; kind: string; label: string | null; amount: number | null }>)
    .filter((r) => inTab(r.owner));
  const vehicleRows = vehicleAssetRows(
    (vehicleData ?? []) as Array<{ id: string; person: string | null; name: string | null; model: string | null; current_value: number | null }>,
    ((manualData ?? []) as Array<{ owner: string; kind: string; label: string | null }>)
      .filter((r) => r.kind === "asset")
      .map((r) => ({ owner: r.owner, label: r.label ?? "" })),
  ).filter((r) => inTab(r.owner));
  const propertyRows = propertyAssetRows(
    (propertyData ?? []) as Array<{ id: string; person: string | null; current_value: number | null; nickname: string | null; address: string | null }>,
    activeAccounts,
  ).filter((r) => inTab(r.owner));

  const sections = buildSections([
    ...bucketsFromAccounts(visibleAccounts, itemStatus, owedOn),
    ...bucketsFromDebts(debtRowsShown, debtBasePath),
    ...bucketsFromManual(manualRows),
    ...bucketsFromAssets(vehicleRows, "Vehicle", "/personal/vehicles", "From the Vehicles page"),
    ...bucketsFromAssets(propertyRows, "Real Estate", "/personal/real-estate", "From the Real Estate page"),
  ]);
  // Interest-tracking accounts (e.g. cumulative interest paid on a loan held
  // elsewhere) aren't real assets — count them for display but not net worth.
  const trackingTotal = round2(
    visibleAccounts
      .filter((a) => a.type === "other" && a.subtype === "interest_tracking")
      .reduce((s, a) => s + (a.current_balance ?? 0), 0),
  );
  const total = round2(sections.reduce((s, x) => s + x.balance, 0) - trackingTotal);

  const visibleExcluded = filterSection(excludedAccounts);

  const excludedNodes: AccountNode[] = visibleExcluded.map((a) => {
    const raw = a.type === "credit" || a.type === "loan" ? owedOn(a) : (a.current_balance ?? 0);
    const balance = a.type === "credit" || a.type === "loan" ? -raw : raw;
    const status = itemStatus.get(a.item_id);
    return {
      id: a.id,
      name: a.custom_name ?? a.name,
      balance: round2(balance),
      mask: a.mask ?? undefined,
      needsAttention: status !== undefined && status !== "good",
    };
  });
  const hasAccounts =
    visibleAccounts.length > 0 || visibleExcluded.length > 0 || debtRowsShown.length > 0 ||
    manualRows.length > 0 || vehicleRows.length > 0 || propertyRows.length > 0;
  // selectedAccount lookup must scan all accounts (including excluded ones)

  // Load selected account details + recent transactions + categories + tags + holdings
  let selectedAccount: {
    id: string;
    plaidAccountId: string;
    name: string;
    rawName: string;
    customName: string | null;
    currentBalance: number | null;
    accountType: string;
    accountSubtype: string | null;
    debtAccountId: string | null;
  } | null = null;
  let recentTxs: AccountTx[] = [];
  let categories: string[] = [];
  let allTags: { id: string; name: string; color: string }[] = [];
  let holdings: InvestmentHolding[] = [];

  if (selectedAccountId) {
    const found = accounts.find((a) => a.id === selectedAccountId);
    if (found) {
      selectedAccount = {
        id: found.id,
        plaidAccountId: found.plaid_account_id,
        name: found.custom_name ?? found.name,
        rawName: found.name,
        customName: found.custom_name ?? null,
        // Same figure as the account's row in the list (a line of credit
        // Plaid reports as $0 owes limit − available).
        currentBalance: found.type === "credit" || found.type === "loan" ? owedOn(found) : found.current_balance,
        accountType: found.type,
        accountSubtype: found.subtype ?? null,
        debtAccountId: null,
      };

      const isInvestment = found.type === "investment";

      // Paginate the categories pull. A bare select hits PostgREST's
      // implicit ~1000-row cap, which truncates the dedup'd list to roughly
      // letters A-D for users with many transactions and broke the split
      // editor's category picker.
      const userId = user.id;
      async function fetchAllCategories(): Promise<string[]> {
        const { data: all } = await fetchAllRows<{ category: string }>((from, to) =>
          supabase
            .from("transactions")
            .select("category")
            .eq("user_id", userId)
            .not("category", "is", null)
            .neq("category", "NA")
            .order("id", { ascending: true })
            .range(from, to),
        );
        return [...new Set(all.map((r) => r.category).filter(Boolean))].sort();
      }

      const [{ data: txData }, catData, { data: tagData }, { data: holdingData }, { data: debtData }] =
        await Promise.all([
          supabase
            .from("transactions")
            .select("id, date, payee, amount, category, status, reviewed, exclusion, usage, account, notes, is_split, is_split_parent")
            .eq("user_id", user.id)
            .eq("plaid_account_id", selectedAccountId)
            .eq("is_split_parent", false)
            .order("date", { ascending: false })
            .limit(50),
          fetchAllCategories(),
          supabase
            .from("tags")
            .select("id, name, color")
            .eq("user_id", user.id)
            .eq("side", "personal")
            .order("name"),
          isInvestment
            ? supabase
                .from("investment_holdings")
                .select("id, security_name, ticker_symbol, security_type, quantity, institution_price, institution_value, cost_basis, iso_currency_code, institution_price_as_of")
                .eq("user_id", user.id)
                .eq("plaid_account_id", found.plaid_account_id)
            : Promise.resolve({ data: [] }),
          supabase
            .from("debt_accounts")
            .select("id")
            .eq("user_id", user.id)
            .eq("plaid_account_id", found.plaid_account_id)
            .maybeSingle(),
        ]);

      recentTxs = (txData ?? []).map((t) => ({
        id: t.id,
        date: t.date,
        payee: t.payee ?? "",
        amount: Number(t.amount),
        category: t.category ?? "",
        status: t.status ?? null,
        reviewed: t.reviewed ?? null,
        exclusion: t.exclusion ?? false,
        usage: t.usage ?? null,
        account: t.account ?? "",
        notes: (t as { notes?: string | null }).notes ?? null,
        is_split: (t as { is_split?: boolean }).is_split ?? false,
      }));
      categories = catData;
      allTags = (tagData ?? []) as { id: string; name: string; color: string }[];
      holdings = ((holdingData ?? []) as InvestmentHolding[]);
      if (debtData) selectedAccount.debtAccountId = (debtData as { id: string }).id;
    }
  }

  return (
    <div className="flex flex-col lg:flex-row min-h-full">
      {/* Accounts panel */}
      <div className="w-full lg:w-[380px] shrink-0 bg-background lg:border-r border-border overflow-y-auto">
        <div className="px-5 pt-5 pb-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Accounts</h1>
            <LastSyncedBadge lastSyncedAt={lastSyncedAt} variant="dark" />
          </div>
          <NewAccountMenu plaidEnabled={PLAID_ENABLED} />
        </div>

        {/* Net Worth Summary */}
        <div className="px-4 pb-4">
          <div className="rounded-xl bg-card border border-border px-5 py-4">
            <p className="text-xs text-muted font-medium uppercase tracking-wide mb-1">Net Worth</p>
            <p className={`text-3xl font-bold tabular-nums ${total < 0 ? "text-neg" : "text-foreground"}`}>
              {fmtSigned(total)}
            </p>
          </div>
        </div>

        {hasAccounts ? (
          <AccountsTree sections={sections} excludedAccounts={excludedNodes} selectedAccountId={selectedAccountId} />
        ) : (
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-muted font-semibold">No accounts linked</p>
            <p className="text-xs text-muted mt-1 mb-4">
              Connect a bank via Plaid or add an account manually.
            </p>
            <div className="flex justify-center">
              <NewAccountMenu plaidEnabled={PLAID_ENABLED} />
            </div>
          </div>
        )}
      </div>

      {/* Right panel */}
      <div className="flex-1 min-w-0 bg-surface overflow-y-auto">
        {selectedAccount ? (
          <div className="p-6 sm:p-8">
            {safeFrom && (
              <Link
                href={safeFrom}
                className="inline-flex items-center gap-1 text-sm text-pos hover:text-pos mb-4"
              >
                ← Back to transaction
              </Link>
            )}
            <div className="flex items-start justify-between flex-wrap gap-3 mb-6">
              <div>
                <h2 className="text-2xl font-bold text-foreground mb-2 flex items-center gap-1">
                  {selectedAccount.debtAccountId ? (
                    <Link
                      href={`/personal/debt/${selectedAccount.debtAccountId}`}
                      className="hover:text-pos hover:underline"
                    >
                      {selectedAccount.name}
                    </Link>
                  ) : (
                    selectedAccount.name
                  )}
                  <AccountNameEditor
                    accountId={selectedAccount.id}
                    currentName={selectedAccount.rawName}
                    customName={selectedAccount.customName}
                  />
                </h2>
                <EditBalance
                  accountId={selectedAccount.id}
                  currentBalance={selectedAccount.currentBalance}
                  accountType={selectedAccount.accountType}
                />
              </div>
            </div>

            {selectedAccount.accountType === "investment" ? (
              <div className="mt-2">
                <h3 className="text-sm font-semibold text-foreground mb-3">Holdings</h3>
                <InvestmentHoldings holdings={holdings} />
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between mb-4">
                  <AddTransactionModal
                    accountId={selectedAccount.id}
                    accountName={selectedAccount.name}
                    categories={categories}
                  />
                </div>
                <AccountUpload accountId={selectedAccount.id} accountName={selectedAccount.name} />

                <div>
                  {recentTxs.length > 0 && (
                    <div className="mt-6">
                      <h3 className="text-sm font-semibold text-foreground mb-3">Recent transactions</h3>
                      <AccountTxTable txs={recentTxs} categories={categories} allTags={allTags} />
                      <p className="text-xs text-faint mt-2 text-right">Showing last 50 transactions · Click any row to edit</p>
                    </div>
                  )}

                  {recentTxs.length === 0 && (
                    <div className="mt-6 rounded-xl border border-dashed border-border p-8 text-center text-sm text-faint">
                      No transactions imported yet. Upload a CSV file above to get started.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <TransactionsContent params={txParams as TxSearchParams} />
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Build section/group/subgroup hierarchy
// ─────────────────────────────────────────────────────────────────────

type GroupKey = "Banking" | "Investments" | "Assets" | "Liabilities" | "Tracking";

const GROUP_ORDER: GroupKey[] = ["Banking", "Investments", "Assets", "Liabilities", "Tracking"];

const SUBGROUP_ORDER: Record<GroupKey, string[]> = {
  Banking:     ["Cash & Checking", "Credit", "Savings"],
  Investments: ["Brokerage", "Retirement"],
  Assets:      ["Vehicle", "Real Estate", "Other Assets"],
  Liabilities: ["Vehicle Loan", "Home Loan", "401(k) Loan", "Other Liabilities"],
  Tracking:    ["Interest Tracking"],
};

const SECTION_ORDER = ["PERSONAL", "LENNON COURT"];

type Bucket = {
  section: string;
  groupName: GroupKey;
  subgroupName: string;
  account: AccountNode;
};

function bucketsFromAccounts(
  accounts: AccountRow[],
  itemStatus: Map<string, string>,
  owedOn: (a: AccountRow) => number,
): Bucket[] {
  return accounts.map((a) => {
    const { group, subgroup } = mapPlaidType(a.type, a.subtype);
    const balance = a.type === "credit" || a.type === "loan" ? -owedOn(a) : (a.current_balance ?? 0);
    const status = itemStatus.get(a.item_id);
    return {
      section: a.section,
      groupName: group,
      subgroupName: subgroup,
      account: {
        id: a.id,
        name: a.custom_name ?? a.name,
        balance: round2(balance),
        mask: a.mask ?? undefined,
        needsAttention: status !== undefined && status !== "good",
      },
    };
  });
}

// Debts with no bank feed (credit-report imports, hand-entered loans) land in
// the same groups a linked card or loan would, so Jamie's Apple Card sits next
// to a Plaid-linked one rather than in a separate second-class list.
function mapDebtType(type: DebtType): { group: GroupKey; subgroup: string } {
  if (type === "credit_card") return { group: "Banking", subgroup: "Credit" };
  if (type === "line_of_credit") return { group: "Banking", subgroup: "Credit" };
  if (type === "auto_loan") return { group: "Liabilities", subgroup: "Vehicle Loan" };
  if (type === "mortgage") return { group: "Liabilities", subgroup: "Home Loan" };
  return { group: "Liabilities", subgroup: "Other Liabilities" };
}

function bucketsFromDebts(debts: UnlinkedDebt[], debtBasePath: string): Bucket[] {
  return debts.map((d) => {
    const { group, subgroup } = mapDebtType(d.type);
    return {
      section: d.owner === "lennon" ? "LENNON COURT" : "PERSONAL",
      groupName: group,
      subgroupName: subgroup,
      // Balances are stored positive (amount owed) on debt_accounts; the tree
      // renders liabilities as negative, same as a linked card.
      account: {
        id: `debt:${d.id}`,
        name: d.name,
        balance: round2(-d.balance),
        href: `${debtBasePath}/${d.id}`,
        note: d.minPayment > 0 ? `No bank feed · min ${fmtSigned(d.minPayment)}/mo` : "No bank feed",
      },
    };
  });
}

// Hand-entered balances (personal_balances) are added and removed on the
// Personal Overview's net worth card.
function bucketsFromManual(
  rows: Array<{ id: string; owner: string; kind: string; label: string | null; amount: number | null }>,
): Bucket[] {
  return rows.map((r) => {
    const name = r.label ?? "Manual entry";
    const isDebt = r.kind === "debt";
    const retirement = !isDebt && /401\(?k\)?|pension|\bira\b|retirement/i.test(name);
    return {
      section: r.owner === "lennon" ? "LENNON COURT" : "PERSONAL",
      groupName: isDebt ? "Liabilities" : retirement ? "Investments" : "Assets",
      subgroupName: isDebt ? "Other Liabilities" : retirement ? "Retirement" : "Other Assets",
      account: {
        id: `balance:${r.id}`,
        name,
        balance: round2(isDebt ? -Number(r.amount ?? 0) : Number(r.amount ?? 0)),
        href: "/personal",
        note: "Entered by hand",
      },
    };
  });
}

function bucketsFromAssets(rows: NetWorthAssetRow[], subgroup: string, href: string, note: string): Bucket[] {
  return rows.map((r) => ({
    section: r.owner === "lennon" ? "LENNON COURT" : "PERSONAL",
    groupName: "Assets" as const,
    subgroupName: subgroup,
    account: { id: `asset:${r.id}`, name: r.name, balance: round2(r.amount), href, note },
  }));
}

function buildSections(buckets: Bucket[]): SectionNode[] {
  if (buckets.length === 0) return [];

  const sectionMap = new Map<string, Bucket[]>();
  for (const b of buckets) {
    if (!sectionMap.has(b.section)) sectionMap.set(b.section, []);
    sectionMap.get(b.section)!.push(b);
  }

  const extra = [...sectionMap.keys()].filter((s) => !SECTION_ORDER.includes(s));
  const ordered = [...SECTION_ORDER, ...extra].filter((s) => sectionMap.has(s));

  return ordered.map((name) => {
    const groups = buildGroups(sectionMap.get(name)!);
    return {
      name,
      balance: round2(groups.reduce((s, g) => s + g.balance, 0)),
      groups,
    };
  });
}

function buildGroups(buckets: Bucket[]): GroupNode[] {
  const ALWAYS_SHOW = new Set<GroupKey>(["Investments"]);

  const groups: GroupNode[] = [];
  for (const g of GROUP_ORDER) {
    const inGroup = buckets.filter((b) => b.groupName === g);
    if (inGroup.length === 0 && !ALWAYS_SHOW.has(g)) continue;

    const subMap = new Map<string, AccountNode[]>();
    for (const b of inGroup) {
      if (!subMap.has(b.subgroupName)) subMap.set(b.subgroupName, []);
      subMap.get(b.subgroupName)!.push(b.account);
    }

    const subgroupOrder = SUBGROUP_ORDER[g] ?? [];
    const subgroups: SubgroupNode[] = [...subMap.entries()]
      .sort(([a], [b]) => {
        const ai = subgroupOrder.indexOf(a);
        const bi = subgroupOrder.indexOf(b);
        if (ai === -1 && bi === -1) return a.localeCompare(b);
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
      })
      .map(([name, accts]) => ({
        name,
        balance: round2(accts.reduce((s, a) => s + a.balance, 0)),
        accounts: accts.sort((a, b) => a.name.localeCompare(b.name)),
      }));

    groups.push({
      name: g,
      balance: round2(subgroups.reduce((s, x) => s + x.balance, 0)),
      subgroups,
    });
  }
  return groups;
}

function mapPlaidType(
  type: string,
  subtype: string | null,
): { group: GroupKey; subgroup: string } {
  if (type === "depository") {
    if (subtype === "savings" || subtype === "money market" || subtype === "cd") {
      return { group: "Banking", subgroup: "Savings" };
    }
    return { group: "Banking", subgroup: "Cash & Checking" };
  }
  if (type === "credit") return { group: "Banking", subgroup: "Credit" };
  if (type === "loan") {
    if (subtype === "mortgage" || subtype === "home equity") return { group: "Liabilities", subgroup: "Home Loan" };
    if (subtype === "auto") return { group: "Liabilities", subgroup: "Vehicle Loan" };
    if (subtype === "401k") return { group: "Liabilities", subgroup: "401(k) Loan" };
    return { group: "Liabilities", subgroup: "Other Liabilities" };
  }
  if (type === "investment") {
    if (subtype && /401k|403b|457b|ira|roth|sep|simple|sarsep|pension|profit.sharing|retirement|tsp/.test(subtype)) {
      return { group: "Investments", subgroup: "Retirement" };
    }
    return { group: "Investments", subgroup: "Brokerage" };
  }
  if (type === "asset") {
    if (subtype === "vehicle")     return { group: "Assets", subgroup: "Vehicle" };
    if (subtype === "real_estate") return { group: "Assets", subgroup: "Real Estate" };
    return { group: "Assets", subgroup: "Other Assets" };
  }
  if (type === "other" && subtype === "interest_tracking") {
    return { group: "Tracking", subgroup: "Interest Tracking" };
  }
  return { group: "Banking", subgroup: "Cash & Checking" };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function fmtSigned(n: number) {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}