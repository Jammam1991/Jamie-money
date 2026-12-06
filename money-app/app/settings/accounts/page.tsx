import type React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PlaidLinkButton } from "@/components/PlaidLinkButton";
import { PlaidItemActions } from "@/components/PlaidItemActions";
import { AddManualAccountModal } from "@/components/AddManualAccountModal";
import { SyncTransactionsButton } from "@/components/SyncTransactionsButton";
import { ManualBalanceEditor } from "@/components/ManualBalanceEditor";
import { ClaimTransactionsModal } from "@/components/ClaimTransactionsModal";
import { AccountNameEditor } from "@/components/AccountNameEditor";
import { AccountOwnerToggle } from "@/components/AccountOwnerToggle";
import { AccountExcludeToggle } from "@/components/AccountExcludeToggle";
import { AccountTxExcludeToggle } from "@/components/AccountTxExcludeToggle";
import { AccountScopeToggle } from "@/components/AccountScopeToggle";
import { AccountRefreshFrequency } from "@/components/AccountRefreshFrequency";
import { CollapsibleInstitutionCard } from "@/components/CollapsibleInstitutionCard";
import { AccountsCollapseProvider, GlobalCollapseToggle } from "@/components/AccountsCollapseContext";
import { PlaidUsagePanel } from "@/components/PlaidUsagePanel";
import { effectiveOwedBalance, isLineOfCredit } from "@/lib/account-balance";
import { loadLocPaidSinceLastDraw } from "@/lib/loc-payoff";
import { getPlaidUsage } from "@/lib/plaid-usage";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

type ItemRow = {
  id: string;
  item_id: string;
  institution_id: string | null;
  institution_name: string | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
  last_synced_at: string | null;
  is_manual: boolean;
  scope: "personal" | "business";
};

type AccountRow = {
  id: string;
  item_id: string;
  /** Plaid's own account id ("manual:<uuid>" for manual accounts) — what debt_accounts links by. */
  plaid_account_id: string;
  name: string;
  custom_name: string | null;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current_balance: number | null;
  available_balance: number | null;
  credit_limit: number | null;
  iso_currency_code: string | null;
  is_hidden: boolean;
  is_excluded: boolean;
  default_exclude_transactions: boolean;
  owner: string | null;
  scope: "personal" | "business" | "both" | null;
  balance_refresh_hours: number | null;
  /** Paid into a line of credit since its last draw — set only when the bank's zero needs checking. */
  loc_paid_since_draw: number | null;
};

const PLAID_ENABLED = Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);

export default async function SettingsAccountsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [
    { data: items },
    { data: accounts },
    { data: balCfg },
    { data: debtRows },
    { data: claimedRows },
    plaidUsage,
  ] = await Promise.all([
    supabase
      .from("plaid_items")
      .select("id, item_id, institution_id, institution_name, status, error_code, error_message, last_synced_at, is_manual, scope")
      .order("institution_name", { ascending: true }),
    supabase
      .from("plaid_accounts")
      .select("id, item_id, plaid_account_id, name, custom_name, official_name, mask, type, subtype, current_balance, available_balance, credit_limit, iso_currency_code, is_hidden, is_excluded, default_exclude_transactions, owner, scope")
      .order("name", { ascending: true }),
    // Per-account daily-balance opt-in. Fetched separately + tolerantly so the
    // page still renders if the balance_refresh_hours column hasn't been migrated
    // yet (then every account just shows the toggle as "off").
    (async () => {
      try {
        return await supabase.from("plaid_accounts").select("id, balance_refresh_hours");
      } catch {
        return { data: null };
      }
    })(),
    supabase
      .from("debt_accounts")
      .select("id, plaid_account_id, scope")
      .not("plaid_account_id", "is", null),
    // Pull all claimed transaction → account mappings for this user once, then
    // count per account in JS. Cheaper than N separate count() queries.
    // Every page: one read stops at 1,000 rows, so busy accounts showed low counts.
    fetchAllRows<{ plaid_account_id: string | null }>((from, to) =>
      supabase
        .from("transactions")
        .select("plaid_account_id")
        .not("plaid_account_id", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    PLAID_ENABLED ? getPlaidUsage(supabase) : Promise.resolve(null),
  ]);

  const balanceHoursById = new Map<string, number | null>();
  for (const r of balCfg ?? []) {
    balanceHoursById.set(r.id as string, (r as { balance_refresh_hours?: number | null }).balance_refresh_hours ?? null);
  }

  const debtByPlaidId = new Map<string, { id: string; scope: string }>();
  for (const d of debtRows ?? []) {
    if (d.plaid_account_id) debtByPlaidId.set(d.plaid_account_id, { id: d.id, scope: d.scope });
  }

  const claimedCounts = new Map<string, number>();
  for (const r of claimedRows ?? []) {
    if (!r.plaid_account_id) continue;
    claimedCounts.set(r.plaid_account_id, (claimedCounts.get(r.plaid_account_id) ?? 0) + 1);
  }

  const itemList: ItemRow[] = (items ?? []).map((i) => ({
    ...i,
    scope: (i.scope ?? "personal") as "personal" | "business",
  }));
  const acctList: AccountRow[] = (accounts ?? []).map((a) => ({
    ...a,
    custom_name: a.custom_name ?? null,
    current_balance: a.current_balance != null ? Number(a.current_balance) : null,
    available_balance: a.available_balance != null ? Number(a.available_balance) : null,
    credit_limit:
      (a as { credit_limit?: number | null }).credit_limit != null
        ? Number((a as { credit_limit?: number | null }).credit_limit)
        : null,
    is_excluded: (a as { is_excluded?: boolean }).is_excluded ?? false,
    default_exclude_transactions: (a as { default_exclude_transactions?: boolean }).default_exclude_transactions ?? false,
    owner: (a as { owner?: string | null }).owner ?? null,
    scope: ((a as { scope?: string | null }).scope ?? null) as "personal" | "business" | "both" | null,
    balance_refresh_hours: balanceHoursById.get(a.id) ?? null,
    loc_paid_since_draw: null,
  }));
  // Same check the debt sync makes: a line whose bank says $0 while its
  // available credit lags a payoff shows $0 here too, not limit - available.
  const locPaid = await loadLocPaidSinceLastDraw(supabase, user.id, acctList);
  for (const a of acctList) a.loc_paid_since_draw = locPaid.get(a.id) ?? null;

  const accountsByItem = new Map<string, AccountRow[]>();
  for (const a of acctList) {
    if (!accountsByItem.has(a.item_id)) accountsByItem.set(a.item_id, []);
    accountsByItem.get(a.item_id)!.push(a);
  }

  // Each account can carry its own scope (personal/business/both) via the
  // per-row toggle, independent of the connection's (item's) default scope.
  // A tab should only show accounts that actually belong to it — not every
  // account under an institution just because the institution itself defaults
  // to that scope. Falls back to the item's scope when an account has none.
  function accountsForScope(accounts: AccountRow[], item: ItemRow, scope: "personal" | "business") {
    return accounts.filter((a) => {
      const effective = a.scope ?? item.scope;
      return effective === scope || effective === "both";
    });
  }

  const personalSections = itemList
    .map((item) => ({ item, accounts: accountsForScope(accountsByItem.get(item.id) ?? [], item, "personal") }))
    .filter((s) => s.accounts.length > 0);
  const businessSections = itemList
    .map((item) => ({ item, accounts: accountsForScope(accountsByItem.get(item.id) ?? [], item, "business") }))
    .filter((s) => s.accounts.length > 0);

  return (
    <AccountsCollapseProvider>
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Accounts</h2>
          <p className="text-sm text-muted mt-0.5">Manage your financial institutions and accounts</p>
        </div>
        <div className="flex items-center gap-2">
          <GlobalCollapseToggle />
          {PLAID_ENABLED && itemList.some((i) => !i.is_manual) && <SyncTransactionsButton />}
        </div>
      </div>

      {plaidUsage && (
        <PlaidUsagePanel current={plaidUsage.current} previous={plaidUsage.previous} />
      )}

      {!PLAID_ENABLED && (
        <div className="mb-5 rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">
          <p className="font-semibold">Plaid is not configured.</p>
          <p className="text-warn/90 mt-0.5">
            Add <code className="font-mono text-xs">PLAID_CLIENT_ID</code>,{" "}
            <code className="font-mono text-xs">PLAID_SECRET</code>, and{" "}
            <code className="font-mono text-xs">PLAID_ENV</code> in Vercel → Settings → Environment Variables, then redeploy to enable account linking.
          </p>
        </div>
      )}

      {/* Personal-only copy: no Personal / Business tabs — just the personal accounts. */}
      <div className="flex flex-wrap items-center justify-end gap-2 mb-4">
        <AddManualAccountModal variant="secondary" />
        {PLAID_ENABLED && (
          <PlaidLinkButton variant="primary" scope="personal">
            + Link Account
          </PlaidLinkButton>
        )}
      </div>
      <ScopeSection
        scope="personal"
        sections={personalSections}
        claimedCounts={claimedCounts}
        debtByPlaidId={debtByPlaidId}
        plaidEnabled={PLAID_ENABLED}
      />

    </div>
    </AccountsCollapseProvider>
  );
}

function ScopeSection({
  scope,
  sections,
  claimedCounts,
  debtByPlaidId,
  plaidEnabled,
}: {
  scope: "personal" | "business";
  sections: { item: ItemRow; accounts: AccountRow[] }[];
  claimedCounts: Map<string, number>;
  debtByPlaidId: Map<string, { id: string; scope: string }>;
  plaidEnabled: boolean;
}) {
  if (sections.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-ring bg-card p-8 text-center">
        <p className="text-sm font-semibold text-foreground">
          No {scope} accounts linked
        </p>
        <p className="text-xs text-muted mt-1 mb-4">
          {scope === "business"
            ? "Link your business checking, savings, or credit accounts via Plaid."
            : "Connect through Plaid, or add a manual account for things Plaid can't link."}
        </p>
        {plaidEnabled && (
          <PlaidLinkButton variant="primary" scope={scope}>
            Link via Plaid
          </PlaidLinkButton>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {sections.map(({ item, accounts }) => (
        <InstitutionCard
          key={item.id}
          item={item}
          accounts={accounts}
          claimedCounts={claimedCounts}
          debtByPlaidId={debtByPlaidId}
        />
      ))}
    </div>
  );
}

function InstitutionCard({
  item,
  accounts,
  claimedCounts,
  debtByPlaidId,
}: {
  item: ItemRow;
  accounts: AccountRow[];
  claimedCounts: Map<string, number>;
  debtByPlaidId: Map<string, { id: string; scope: string }>;
}) {
  const name = item.institution_name ?? (item.is_manual ? "Manual" : "Linked institution");
  const initial = name.charAt(0).toUpperCase();
  const needsAttention = !item.is_manual && item.status !== "good";
  // The exchange route writes this scope back onto the item, so a reconnect
  // must pass the item's own — the button's "personal" default would flip a
  // business bank to personal.
  const itemScope = item.scope === "business" ? "business" : "personal";

  const syncedAndActions = (
    <>
      {!item.is_manual && item.last_synced_at && (
        <span className="text-xs text-pos font-medium" title={new Date(item.last_synced_at).toLocaleString()}>
          Synced {timeAgo(item.last_synced_at)}
        </span>
      )}
      {/* Healthy links get a quiet "Update" too: a bank that reissues a card
          (new number) leaves the link "good" while the old account reads $0,
          and update mode is the only way to tick the new card. */}
      {!item.is_manual && !needsAttention && (
        <PlaidLinkButton itemId={item.id} scope={itemScope} variant="quiet">
          Update
        </PlaidLinkButton>
      )}
      <PlaidItemActions itemId={item.id} institutionName={name} isManual={item.is_manual} />
    </>
  );

  const header = (
    <>
      <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${item.is_manual ? "bg-surface" : "bg-surface"}`}>
        <span className="text-muted font-bold">{initial}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={item.scope === "business" ? "/business/accounts" : "/personal/accounts"}
            className="font-semibold text-foreground break-words hover:text-accent hover:underline transition-colors"
          >
            {name}
          </Link>
          {item.is_manual && (
            <span className="text-[10px] uppercase tracking-wider text-muted bg-surface px-1.5 py-0.5 rounded font-semibold">
              Manual
            </span>
          )}
          {item.scope === "business" && (
            <span className="text-[10px] uppercase tracking-wider text-warn bg-warn/10 px-1.5 py-0.5 rounded font-semibold">
              Business
            </span>
          )}
        </div>
        <p className="text-xs text-faint break-words">
          {accounts.length} account{accounts.length === 1 ? "" : "s"}
          {item.institution_id ? ` · ${item.institution_id}` : ""}
        </p>
      </div>
      <div className="hidden sm:flex items-center gap-3 shrink-0">
        {syncedAndActions}
      </div>
    </>
  );

  return (
    <CollapsibleInstitutionCard header={header} mobileActions={syncedAndActions}>
      {needsAttention && (
        <div className="px-5 py-3 border-b border-border bg-warn/10">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-2 min-w-0">
              <svg className="w-4 h-4 text-warn mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4a2 2 0 00-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" />
              </svg>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-warn">Account needs attention</p>
                <p className="text-xs text-warn/80">
                  {item.error_message ?? `Status: ${item.status}`}
                </p>
              </div>
            </div>
            <PlaidLinkButton itemId={item.id} scope={itemScope} variant="secondary">
              Reconnect
            </PlaidLinkButton>
          </div>
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="px-5 py-4 text-xs text-muted">No accounts under this item.</div>
      ) : (
        <ul className="divide-y divide-border">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="px-4 sm:px-5 py-3 sm:py-3.5 hover:bg-surface/60 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className={`text-sm font-medium flex items-start gap-1 ${a.is_hidden ? "text-faint" : "text-foreground"}`}>
                    <Link
                      href={(() => {
                        // debt_accounts links by Plaid's account id, not our row id.
                        const debt = debtByPlaidId.get(a.plaid_account_id);
                        if (debt) {
                          const prefix = debt.scope === "business" ? "/business" : "/personal";
                          return `${prefix}/debt/${encodeURIComponent(debt.id)}`;
                        }
                        return item.scope === "business" ? "/business/bank-feed" : `/personal/transactions?acct=${a.id}`;
                      })()}
                      className="break-words min-w-0 flex-1 hover:text-accent hover:underline transition-colors"
                    >
                      {a.custom_name ?? a.name}
                    </Link>
                    <span className="inline-flex items-center gap-1 shrink-0 mt-0.5">
                      {a.is_hidden && <span className="text-[10px] uppercase tracking-wider text-faint">hidden</span>}
                      <AccountNameEditor
                        accountId={a.id}
                        currentName={a.name}
                        customName={a.custom_name}
                      />
                    </span>
                  </div>
                  {a.custom_name && (
                    <p className="text-[11px] text-faint break-words">{a.name}</p>
                  )}
                  <p className="text-xs text-faint">
                    {labelForType(a.type, a.subtype)}
                    {a.mask ? ` ••••${a.mask}` : ""}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  {(() => {
                    const displayedBalance = isLineOfCredit(a)
                      ? effectiveOwedBalance(a, { paidSinceLastDraw: a.loc_paid_since_draw })
                      : a.current_balance;
                    return (
                      <span className={`text-sm font-semibold tabular-nums ${signColor(a.type, displayedBalance)}`}>
                        {fmtCurrency(displayedBalance, a.iso_currency_code ?? "USD")}
                      </span>
                    );
                  })()}
                  {a.available_balance != null && a.available_balance !== a.current_balance && (
                    <p className="text-[11px] text-accent font-medium">
                      avail {fmtCurrency(a.available_balance, a.iso_currency_code ?? "USD")}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between sm:justify-end flex-wrap gap-x-3 gap-y-2">
                {item.is_manual && <AccountExcludeToggle accountId={a.id} isExcluded={a.is_excluded} />}
                <AccountTxExcludeToggle accountId={a.id} defaultExcludeTransactions={a.default_exclude_transactions} />
                <AccountOwnerToggle accountId={a.id} currentOwner={a.owner} />
                <div className="flex items-center gap-3">
                  {!item.is_manual && (
                    <AccountScopeToggle
                      accountId={a.id}
                      currentScope={a.scope}
                      itemScope={item.scope}
                    />
                  )}
                  {!item.is_manual && (
                    <AccountRefreshFrequency
                      accountId={a.id}
                      hours={a.balance_refresh_hours}
                    />
                  )}
                  {item.is_manual && (
                    <ClaimTransactionsModal
                      accountId={a.id}
                      accountName={a.custom_name ?? a.name}
                      claimedCount={claimedCounts.get(a.id) ?? 0}
                    />
                  )}
                  {item.is_manual && (
                    <ManualBalanceEditor
                      accountId={a.id}
                      currentBalance={a.current_balance}
                      currency={a.iso_currency_code ?? "USD"}
                    />
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </CollapsibleInstitutionCard>
  );
}

function fmtCurrency(n: number | null, currency: string) {
  if (n == null) return "—";
  try {
    return n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    return `$${n.toFixed(2)}`;
  }
}

// Credit/loan balances are owed (negative net worth); render in rose.
function signColor(type: string, balance: number | null): string {
  if (balance == null) return "text-muted";
  if (type === "credit" || type === "loan") return "text-neg";
  if (balance < 0) return "text-neg";
  return "text-foreground";
}

function labelForType(type: string, subtype: string | null): string {
  const map: Record<string, string> = {
    depository: "Banking",
    credit: "Credit",
    loan: "Loan",
    investment: "Investment",
    other: "Other",
    brokerage: "Brokerage",
  };
  const head = map[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
  if (!subtype) return head;
  const pretty = subtype
    .split(/[\s_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  return `${head} · ${pretty}`;
}

function timeAgo(dateStr: string): string {
  const d = new Date(dateStr).getTime();
  if (!Number.isFinite(d)) return "recently";
  const diffMs = Date.now() - d;
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr${hr === 1 ? "" : "s"} ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} day${day === 1 ? "" : "s"} ago`;
  const mo = Math.floor(day / 30);
  return `${mo} month${mo === 1 ? "" : "s"} ago`;
}