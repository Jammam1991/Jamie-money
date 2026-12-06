import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { nowPacific } from "@/lib/date-utils";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getPreferences } from "@/lib/preferences";
import { normalizePayee, cleanPayeeDisplay } from "@/lib/cashflow";
import { payeeKey } from "@/lib/payee-key";
import { buildAccountLabel, dedupeAccountNames, toTransferTarget } from "@/lib/account-classify";
import { buildAccountNameMap } from "@/lib/account-display";
import { LastSyncedBadge } from "@/components/LastSyncedBadge";
import { HoverTip } from "@/components/HoverTip";
import { MintBadge } from "@/components/MintBadge";
import { TransactionDetailModal, type ModalTx } from "./TransactionDetailModal";
import { type Tag } from "./actions";
import { loadBusinessCategories } from "@/lib/business-categories";
import { loadAllPersonalCategories, isBoxingRxTagCategory } from "@/lib/categories";
import { sanitizeSearchTerm } from "@/lib/search";
import { CATEGORY_CATALOG } from "@/lib/plaid-category";
import { DateRangeToggle } from "../DateRangeToggle";
import { BulkSelectProvider } from "./BulkSelectContext";
import { BulkCheckbox } from "./BulkCheckbox";
import { BulkSelectToggleButton, SelectAllButton } from "./BulkSelectHeader";
import { BulkActionBar, BulkActionBarSpacer } from "./BulkActionBar";
import { PersonalFilterDrawer } from "./FilterDrawer";
import { OverflowMenu, OverflowItem, OverflowDivider } from "./OverflowMenu";
import { InfiniteScrollTrigger } from "@/components/InfiniteScrollTrigger";
import { PendingMatchBanner } from "@/components/PendingMatchBanner";
import { getDataAsOf } from "@/lib/data-freshness-server";
import { findPendingMatches, replacePendingWithPosted, keepPendingSeparate } from "./pending-match-actions";

export type SearchParams = {
  view?: string;
  filter?: string;
  account?: string;
  q?: string;
  limit?: string;
  hide?: string;
  sort?: string;
  dir?: string;
  status_f?: string;
  reviewed_f?: string;
  amount_f?: string;
  txId?: string;
  category?: string;
  month?: string; // YYYY-MM (from budget drill-down)
  range?: string; // preset range id (from DateRangeToggle)
  from?: string;  // custom range start
  to?: string;    // custom range end
  usage?: string; // override cookie-based usage filter
  tag?: string;   // tag id filter
  splits?: string; // "collapse" = show parent totals instead of split rows
};

const PAGE_SIZE = 200;
const MAX_LIMIT = 1000;

type Tx = {
  id: string;
  date: string;
  account: string;
  payee: string | null;
  usage: string | null;
  category: string | null;
  exclusion: boolean;
  amount: number;
  status: string | null;
  reviewed: boolean | null;
  flagged: boolean;
  tax_flagged: boolean;
  is_split: boolean;
  is_split_parent: boolean;
  source_hash: string | null;
  notes: string | null;
  plaid_account_id: string | null;
  created_via: string | null;
};

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function monthLabel(dateStr: string) {
  // "T00:00:00" keeps the date in local time — bare YYYY-MM-DD parses as UTC
  // midnight and shifts day-01 rows into the previous month on negative-offset
  // timezones.
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function monthKey(dateStr: string) {
  return dateStr.slice(0, 7);
}

function pad2(n: number) { return String(n).padStart(2, "0"); }
function ymd(d: Date) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

function computeDateRange(range: string, from?: string, to?: string): { start: string | null; end: string | null } {
  const now = nowPacific();
  switch (range) {
    case "today": { const s = ymd(now); return { start: s, end: s }; }
    case "thisWeek": {
      const day = now.getDay();
      const diff = day === 0 ? -6 : 1 - day;
      const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
      return { start: ymd(weekStart), end: ymd(now) };
    }
    case "thisMonth":
      return { start: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-01`, end: ymd(now) };
    case "last7Days": {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      return { start: ymd(d), end: ymd(now) };
    }
    case "lastMonth": {
      const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lme = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: ymd(lm), end: ymd(lme) };
    }
    case "last30Days": {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      return { start: ymd(d), end: ymd(now) };
    }
    case "currentQtr": {
      const qStart = now.getMonth() - (now.getMonth() % 3);
      const qEnd = qStart + 2;
      return {
        start: `${now.getFullYear()}-${pad2(qStart + 1)}-01`,
        end: `${now.getFullYear()}-${pad2(qEnd + 1)}-${pad2(new Date(now.getFullYear(), qEnd + 1, 0).getDate())}`,
      };
    }
    case "currentYear":
    case "thisYear": return { start: `${now.getFullYear()}-01-01`, end: ymd(now) };
    case "lastYear": return { start: `${now.getFullYear() - 1}-01-01`, end: `${now.getFullYear() - 1}-12-31` };
    case "custom": return { start: from ?? null, end: to ?? null };
    default: return { start: null, end: null }; // allTime — no filter
  }
}

export async function TransactionsContent({ params }: { params: SearchParams }) {
  const { view, filter, account, q, limit: limitParam, hide, sort, dir, status_f, reviewed_f, amount_f, txId, category, month, range, from, to, usage: usageOverride, tag: tagFilter, splits } = params;
  const collapseSplits = splits === "collapse";
  const showExcluded = view === "excluded";
  const showAll = view === "all";
  const showSplits = view === "splits";

  // Usage filter comes from sidebar cookies; url ?usage= param overrides it (e.g. from budget drill-down)
  const [topMode, globalSub, sidebarPerson, prefs] = await Promise.all([getTopMode(), getGlobalSub(), getSelectedPerson(), getPreferences()]);
  const cookieUsage =
    topMode === "personal" && sidebarPerson === "lennon" ? "Lennon Court" :
    topMode === "global" && globalSub === "business" ? "Business" :
    topMode === "global" && globalSub === "joint" ? "Joint" :
    "Personal";
  const VALID_USAGES = new Set(["Personal", "Joint", "Business", "Lennon Court", "Split"]);
  const usageFilter = usageOverride && VALID_USAGES.has(usageOverride) ? usageOverride : cookieUsage;

  const showUncategorized = filter === "uncategorized";
  const showTransfers = filter === "transfers";
  // "Moved from Business": personal copies created when a business-card charge
  // is flagged Move to Personal (server actions stamp created_via='biz-personal').
  const showMoved = filter === "moved";
  // Infinite scroll: a growing `limit` param replaces classic page/offset. Each
  // pull-down bumps limit by one batch; the register always renders from the top.
  const limit = Math.min(Math.max(PAGE_SIZE, Number(limitParam ?? PAGE_SIZE) || PAGE_SIZE), MAX_LIMIT);

  // Month range from ?month=YYYY-MM
  let monthStart: string | null = null;
  let monthEnd: string | null = null;
  let monthDisplayLabel: string | null = null;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
    const next = new Date(y!, m!, 1);
    monthEnd = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
    monthDisplayLabel = new Date(y!, m! - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }

  const hiddenCols = (hide ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const isVisible = (key: string) => !hiddenCols.includes(key);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Distinct account names across ALL rows, paged past the ~1000-row server
  // cap (same pattern as the category fetch below). A truncated sample here
  // silently dropped accounts from the Transfers filter and the account
  // dropdown. Used for the transfers query and the accounts list further down.
  const { count: acctRowTotal } = await supabase
    .from("transactions")
    .select("account", { count: "exact", head: true })
    .eq("user_id", user.id);
  const ACCT_PAGE = 1000;
  const acctPages = await Promise.all(
    Array.from({ length: Math.max(1, Math.ceil((acctRowTotal ?? 0) / ACCT_PAGE)) }, (_, i) =>
      supabase
        .from("transactions")
        .select("account")
        .eq("user_id", user.id)
        .order("id", { ascending: true })
        .range(i * ACCT_PAGE, (i + 1) * ACCT_PAGE - 1)
    )
  );
  const allAccountNames = [
    ...new Set(
      acctPages.flatMap(({ data }) => (data ?? []).map((r) => r.account as string).filter(Boolean))
    ),
  ];
  const transferAccountNames: string[] = showTransfers ? allAccountNames : [];

  const person = sidebarPerson;
  const effectivePerson = topMode === "global"
    ? (globalSub === "business" ? "chris" : globalSub)
    : person;

  // Fetch all plaid accounts with institution name for display + owner routing.
  const { data: allAccountRows } = await supabase
    .from("plaid_accounts")
    .select("id, owner, scope, is_excluded, name, custom_name, type, subtype, mask, plaid_items(institution_name)")
    .eq("user_id", user.id);

  // Raw Plaid account name -> friendly custom name, for labeling the raw
  // `transactions.account` strings shown in filters and the transfer picker
  // without changing the stored/compared value.
  const accountNameMap = Object.fromEntries(buildAccountNameMap(allAccountRows ?? []));

  // Structured transfer targets (real Plaid type + last-4 mask) so the detail
  // modal can hide cards/loans and rank the "transfer to CHK 6138" account first.
  // Filter out business-scoped accounts so they don't appear in the personal profile's transfer picker.
  const transferTargets = (allAccountRows ?? [])
    .filter((a) => a.scope !== "business" && !a.is_excluded)
    .map((a) => {
      const items = a.plaid_items;
      return toTransferTarget({
        name: a.name as string | null,
        custom_name: a.custom_name as string | null,
        type: a.type as string | null,
        subtype: a.subtype as string | null,
        mask: a.mask as string | null,
        plaid_items: (Array.isArray(items) ? items[0] ?? null : items) as
          | { institution_name?: string | null }
          | null,
      });
    });

  // Map plaid_account_id → resolved display label for the Account column.
  const acctLabelMap = new Map<string, string>();
  for (const a of allAccountRows ?? []) {
    acctLabelMap.set(
      a.id as string,
      buildAccountLabel({
        name: a.name as string | null,
        custom_name: a.custom_name as string | null,
        plaid_items: a.plaid_items as { institution_name?: string | null } | null,
      }),
    );
  }

  const accountsByOwner = new Map<string, string[]>();
  for (const a of allAccountRows ?? []) {
    if (!a.owner) continue;
    if (!accountsByOwner.has(a.owner as string)) accountsByOwner.set(a.owner as string, []);
    accountsByOwner.get(a.owner as string)!.push(a.id as string);
  }

  // For the JM (jamie) tab, exclude business-scoped accounts so their transactions
  // don't leak into the personal view (those belong under the Business profile only).
  const myAccountIds = (accountsByOwner.get(effectivePerson) ?? []).filter((id) => {
    const a = (allAccountRows ?? []).find((r) => r.id === id);
    return a?.scope !== "business" && !a?.is_excluded;
  });
  // IDs explicitly owned by someone OTHER than the current person.
  const otherOwnedIds = (allAccountRows ?? [])
    .filter((a) => a.owner !== null && a.owner !== effectivePerson)
    .map((a) => a.id as string);

  // Lennon Court isolation by account owner: LC-owned accounts surface ONLY
  // under LC ('lennon') and Combined ('all'). On CM/JM/Joint/P we exclude them
  // from EVERY view (All/Splits/Excluded too) — query-level so pagination stays
  // correct. Drilling into a specific account (?account=) is exempt: opening an
  // account's register explicitly should always show that account's rows.
  const lcAccountIds = (allAccountRows ?? [])
    .filter((a) => a.owner === "lennon")
    .map((a) => a.id as string);
  const profileExcludesLc = effectivePerson !== "lennon" && effectivePerson !== "all" && effectivePerson !== "combined";

  // Jamie tab: only show transactions from accounts assigned to her.
  // If none are assigned yet, show an empty state with instructions.
  if (effectivePerson === "jamie" && myAccountIds.length === 0) {
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <Link href="/personal" className="text-xs text-pos hover:text-pos mb-1 inline-block">
              ← Dashboard
            </Link>
            <h1 className="text-xl sm:text-2xl font-bold text-foreground">Transactions</h1>
          </div>
        </div>
        <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center">
          <p className="text-sm font-semibold text-foreground">No transactions for Jamie</p>
          <p className="text-xs text-muted mt-1">
            Go to{" "}
            <Link href="/settings/accounts" className="text-pos underline">
              Account Settings
            </Link>{" "}
            and assign an account to JM to see transactions here.
          </p>
        </div>
      </div>
    );
  }

  const SORTABLE = new Set(["date", "payee", "category", "account", "usage", "amount", "status", "reviewed"]);
  const effectiveSort = sort && SORTABLE.has(sort) ? sort : "date";
  const sortAsc = dir === "asc";

  const TX_COLS =
    "id,date,account,payee,usage,category,exclusion,amount,status,reviewed,flagged,tax_flagged,is_split,is_split_parent,source_hash,notes,plaid_account_id,distribution_override,created_via" as const;
  let query = supabase
    .from("transactions")
    // A tag filter joins the tag link table here (inner join = only rows with
    // that tag). It used to fetch the tagged ids first (only the first 1,000)
    // and pass them all in one id list, which is too long a request for a tag
    // used on a few hundred rows, so the list came back empty or short.
    .select(
      (TX_COLS + (tagFilter ? ",tag_link:transaction_tags!inner(tag_id)" : "")) as typeof TX_COLS,
      { count: "exact" },
    );

  if (collapseSplits) {
    // Split filter on: show only the split line-item rows (is_split=true).
    // These are the individual portions from a Simplifi split transaction.
    query = query.eq("is_split", true).eq("is_split_parent", false);
    if (effectivePerson === "jamie") {
      // Include NULL plaid_account_id (unlinked/manual) — matches other-tab behaviour.
      query = myAccountIds.length > 0
        ? query.or(`plaid_account_id.is.null,plaid_account_id.in.(${myAccountIds.join(",")})`)
        : query.is("plaid_account_id", null);
    } else {
      query = usageFilter === "Personal"
        ? query.in("usage", ["Personal", "Business"])
        : query.eq("usage", usageFilter);
      if (otherOwnedIds.length > 0) {
        query = query.or(
          `plaid_account_id.is.null,plaid_account_id.not.in.(${otherOwnedIds.join(",")})`
        );
      }
    }
  } else {
    // Every non-collapse view hides split parents — their amount is already
    // represented by their split-children rows, so showing both double-counts.
    query = query.eq("is_split_parent", false);

    if (showSplits) {
      query = query.eq("is_split", true);
    } else if (showExcluded) {
      query = query.eq("exclusion", true);
    } else if (!showAll) {
      query = query.eq("exclusion", false);
      if (effectivePerson === "jamie") {
        // Jamie tab: only transactions from her assigned accounts.
        // NULL plaid_account_id = unlinked/manual rows — always include (matches other tabs).
        query = myAccountIds.length > 0
          ? query.or(`plaid_account_id.is.null,plaid_account_id.in.(${myAccountIds.join(",")})`)
          : query.is("plaid_account_id", null);
      } else {
        query = usageFilter === "Personal"
          ? query.in("usage", ["Personal", "Business"])
          : query.eq("usage", usageFilter);
        // Exclude transactions from accounts explicitly owned by someone else
        // (NULL plaid_account_id rows are unlinked/manual — always included).
        if (otherOwnedIds.length > 0) {
          query = query.or(
            `plaid_account_id.is.null,plaid_account_id.not.in.(${otherOwnedIds.join(",")})`
          );
        }
      }
    }
    // showAll falls through with just is_split_parent=false applied.
  }
  // LC isolation on every view (unless drilling into a specific account).
  // NULL plaid_account_id rows (unlinked/manual) are never LC-owned, so the
  // IS NULL OR NOT IN form keeps them visible.
  if (profileExcludesLc && !account && lcAccountIds.length > 0) {
    query = query.or(
      `plaid_account_id.is.null,plaid_account_id.not.in.(${lcAccountIds.join(",")})`,
    );
  }
  if (showTransfers) {
    if (transferAccountNames.length > 0) {
      query = query.in("category", transferAccountNames);
    }
  } else if (category === "Uncategorized") {
    // The budget's "Uncategorized" bucket collapses three distinct values —
    // literal "Uncategorized", "NA", and null (see personal/budget/page.tsx) —
    // so the drill-down must match all three, not just the literal string.
    query = query.or("category.eq.Uncategorized,category.eq.NA,category.is.null");
  } else if (category) {
    query = query.eq("category", category);
  } else if (showUncategorized) {
    query = query.or("category.eq.Uncategorized,category.eq.NA,category.is.null");
  }
  if (showMoved) {
    query = query.eq("created_via", "biz-personal");
  }
  if (monthStart && monthEnd) {
    query = query.gte("date", monthStart).lt("date", monthEnd);
  } else if (range) {
    const dr = computeDateRange(range, from, to);
    if (dr.start) query = query.gte("date", dr.start);
    if (dr.end) query = query.lte("date", dr.end);
  }
  if (account) {
    query = query.eq("account", account);
  }
  if (q) {
    // A numeric term also matches the dollar amount (both signs), so "$1,356"
    // or "1356" finds a −$1,356 row whose payee text doesn't contain "1356".
    // A leading "$", commas and spaces are stripped before parsing. Mirrors the
    // Business search (app/business/transactions/page.tsx).
    // Only when the WHOLE term is a number: "7 eleven" or "24 hour fitness"
    // used to pull in every $7 / $24 row as well.
    const bare = q.replace(/[$,\s]/g, "");
    const parsed = /^-?\d+(\.\d+)?$/.test(bare) ? parseFloat(bare) : NaN;
    const term = sanitizeSearchTerm(q);
    if (!isNaN(parsed) && term) {
      query = query.or(`payee.ilike.%${term}%,amount.eq.${parsed},amount.eq.${-parsed}`);
    } else {
      query = query.ilike("payee", `%${q}%`);
    }
  }
  if (status_f === "pending") {
    query = query.eq("status", "Pending");
  } else if (status_f === "cleared") {
    query = query.or("status.is.null,status.neq.Pending");
  } else if (!prefs.showPending) {
    // Hide pending transactions unless the preference is enabled or user explicitly filters for them
    query = query.or("status.is.null,status.neq.Pending");
  }
  if (reviewed_f === "yes") {
    query = query.eq("reviewed", true);
  } else if (reviewed_f === "no") {
    query = query.or("reviewed.is.null,reviewed.eq.false");
  }
  if (amount_f === "pos") {
    query = query.gt("amount", 0);
  } else if (amount_f === "neg") {
    query = query.lt("amount", 0);
  }

  // Tag filter: through the inner join in the select above.
  if (tagFilter) {
    query = query.eq("tag_link.tag_id", tagFilter);
  }

  query = query
    .order(effectiveSort, { ascending: sortAsc })
    .order("source_hash", { ascending: true, nullsFirst: false })
    .order("id", { ascending: true }); // unique, non-null tiebreaker → stable pagination
  query = query.range(0, limit - 1);

  const [{ data: txData, count }, { data: manualRecurringRows }, swipeCategories, { data: allTagsRaw }, plaidBalResult, allAmtsResult, { data: plaidItemsRaw }, { data: topCatRaws }, dataAsOf, businessCategories] =
    await Promise.all([
      query,
      supabase.from("manual_recurring").select("payee_key,cadence").eq("user_id", user.id),
      // Full personal category list — seeds the built-in CATEGORY_CATALOG on top
      // of every category actually used, so the bulk/"Move to Category" picker
      // offers the complete set (e.g. "Restaurants") even when no row uses it yet.
      loadAllPersonalCategories(supabase, user.id),
      supabase.from("tags").select("id,name,color").eq("user_id", user.id).eq("side", "personal").order("name"),
      account
        ? supabase.from("plaid_accounts").select("current_balance").eq("user_id", user.id).ilike("name", account).maybeSingle()
        : Promise.resolve({ data: null }),
      // Every non-excluded row on the account, used to anchor the running
      // balance. Paged: an account with >1,000 rows otherwise came back as an
      // arbitrary 1,000-row subset and every "Balance" cell was off by the
      // missing rows. Split parents stay out — their children carry the amount.
      account
        ? fetchAllRows<{ date: string; amount: number | string }>((from, to) =>
            supabase
              .from("transactions")
              .select("date,amount")
              .eq("user_id", user.id)
              .eq("account", account)
              .eq("exclusion", false)
              .eq("is_split_parent", false)
              .order("date", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          )
        : Promise.resolve({ data: null }),
      supabase.from("plaid_items").select("last_synced_at").eq("is_manual", false).order("last_synced_at", { ascending: false }).limit(1),
      supabase.from("transactions").select("category").eq("user_id", user.id).not("category", "is", null).neq("category", "NA").order("date", { ascending: false }).limit(1000),
      // Badge shows how old the DATA is, not when we last asked Plaid. Both of
      // these used to run one after the other AFTER this batch; they only need
      // the user, so they ride along in the same round.
      getDataAsOf(supabase, "personal"),
      loadBusinessCategories(supabase, user.id),
    ]);
  const lastSyncedAt = (plaidItemsRaw as Array<{ last_synced_at: string | null }> | null)?.[0]?.last_synced_at ?? null;
  const manualRecurringMap = new Map<string, string>(
    (manualRecurringRows ?? []).map((r) => [
      (r.payee_key as string).replace(/^(?:lc|joint)\|/, ""),
      (r.cadence as string) ?? "monthly",
    ]),
  );
  const manualPayeeKeys = new Set<string>(manualRecurringMap.keys());

  const txs: Tx[] = (txData ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  const accounts = dedupeAccountNames(allAccountNames);
  const allTags: Tag[] = (allTagsRaw ?? []) as Tag[];
  const allTagsById = new Map(allTags.map((t) => [t.id, t]));

  // Find transfer transactions on this page that have no matching other side.
  // A match = a transaction in the target account with opposite-sign amount (within $1) within 5 days.
  const accountsSet = new Set(accounts);
  const transfersOnPage = txs.filter(
    (t) => t.category && t.category !== "NA" && accountsSet.has(t.category),
  );
  const unmatchedTransferIds = new Set<string>();
  if (transfersOnPage.length > 0) {
    const targetAccts = [...new Set(transfersOnPage.map((t) => t.category!))];
    const dates = transfersOnPage.map((t) => t.date).sort();
    const minD = new Date(dates[0] + "T00:00:00");
    const maxD = new Date(dates[dates.length - 1] + "T00:00:00");
    minD.setDate(minD.getDate() - 5);
    maxD.setDate(maxD.getDate() + 5);
    const { data: matchCandidates } = await supabase
      .from("transactions")
      .select("account,amount,date")
      .eq("user_id", user.id)
      .in("account", targetAccts)
      .gte("date", ymd(minD))
      .lte("date", ymd(maxD));
    for (const t of transfersOnPage) {
      const matched = (matchCandidates ?? []).some(
        (c: { account: string; amount: string | number; date: string }) =>
          c.account === t.category &&
          Math.abs(Number(c.amount) + t.amount) < 1 &&
          Math.abs(
            new Date(c.date + "T00:00:00").getTime() -
              new Date(t.date + "T00:00:00").getTime(),
          ) <=
            5 * 86400000,
      );
      if (!matched) unmatchedTransferIds.add(t.id);
    }
  }

  // Fetch tags for transactions on this page
  const txIds = txs.map((t) => t.id);

  // Reconciled lock: reconciliation_id is stamped on the (hidden) split parent,
  // never on the children shown here, so map each displayed child to its parent
  // id (embedded in source_hash as "split:<parentId>:<uuid>") and light the lock
  // on a child whose parent is reconciled — mirroring the transactions page.
  const parentIdByChildId = new Map<string, string>();
  for (const t of txs) {
    if (t.is_split && t.source_hash?.startsWith("split:")) {
      const parentId = t.source_hash.split(":")[1];
      if (parentId) parentIdByChildId.set(t.id, parentId);
    }
  }
  const reconciledIds = new Set<string>();
  if (txIds.length > 0) {
    const lookupIds = [...txIds, ...new Set(parentIdByChildId.values())];
    // GUARDED: reconciliation_id only exists once the one-time personal-reconcile
    // migration has run. If the column is missing the query errors — swallow it
    // and show no locks.
    const { data: reconRows, error: reconErr } = await supabase
      .from("transactions")
      .select("id")
      .in("id", lookupIds)
      .not("reconciliation_id", "is", null);
    if (!reconErr) {
      const reconciledRowIds = new Set((reconRows ?? []).map((r) => r.id));
      for (const t of txs) {
        if (
          reconciledRowIds.has(t.id) ||
          (parentIdByChildId.has(t.id) && reconciledRowIds.has(parentIdByChildId.get(t.id)!))
        ) {
          reconciledIds.add(t.id);
        }
      }
    }
  }
  const txTagsMap = new Map<string, Tag[]>();
  if (txIds.length > 0) {
    const { data: txTagRows } = await supabase
      .from("transaction_tags")
      .select("transaction_id,tag_id")
      .in("transaction_id", txIds);
    for (const row of txTagRows ?? []) {
      const tag = allTagsById.get(row.tag_id);
      if (!tag) continue;
      const list = txTagsMap.get(row.transaction_id) ?? [];
      list.push(tag);
      txTagsMap.set(row.transaction_id, list);
    }
  }

  // Business chart-of-accounts paths (and business-scoped account names) can bleed
  // into the personal category strings, so strip them from the picker — a personal
  // payment to the business Amex is a contribution/loan, not "Transfer:Business
  // Platinum Card®". But a built-in personal category is ALWAYS a valid personal
  // pick, so never strip it just because a business account shares its name
  // (e.g. "Travel", "Entertainment") — otherwise it silently vanishes.
  const bizPathSet = new Set(businessCategories.map((b) => b.path));
  const bizAccountNames = new Set(
    (allAccountRows ?? [])
      .filter((a) => a.scope === "business")
      .flatMap((a) => [a.name as string | null, a.custom_name as string | null])
      .filter((n): n is string => !!n),
  );
  const personalCatalogSet = new Set(CATEGORY_CATALOG);
  const isBizCategory = (c: string): boolean => {
    if (personalCatalogSet.has(c)) return false;
    if (isBoxingRxTagCategory(c)) return true;
    const bare = c.startsWith("Transfer:") ? c.slice("Transfer:".length) : c;
    return bizPathSet.has(c) || bizPathSet.has(bare) || bizAccountNames.has(bare);
  };
  const categories = swipeCategories.filter((c) => !isBizCategory(c)).sort();

  const catCounts = new Map<string, number>();
  for (const r of topCatRaws ?? []) {
    const c = r.category as string | null;
    if (c) catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
  }
  const topCategories = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c)
    .filter((c) => !isBizCategory(c))
    .slice(0, 5);

  // Fetch the selected transaction (may not be on the current page)
  let selectedTx: ModalTx | null = null;
  let selectedTxTags: Tag[] = [];
  if (txId) {
    const found = txs.find((t) => t.id === txId);
    if (found) {
      selectedTx = found;
    } else {
      const { data } = await supabase
        .from("transactions")
        .select("id,date,account,payee,usage,category,exclusion,amount,status,reviewed,flagged,tax_flagged,is_split,is_split_parent,notes,plaid_account_id,distribution_override")
        .eq("id", txId)
        .eq("user_id", user.id)
        .single();
      if (data) selectedTx = { ...data, amount: Number(data.amount) };
    }
    if (selectedTx) {
      selectedTxTags = txTagsMap.get(selectedTx.id) ?? [];
      // If not already fetched (tx was off-page), do a targeted lookup
      if (selectedTxTags.length === 0 && !txIds.includes(selectedTx.id)) {
        const { data: offPageTagRows } = await supabase
          .from("transaction_tags")
          .select("tag_id")
          .eq("transaction_id", selectedTx.id);
        selectedTxTags = (offPageTagRows ?? [])
          .map((r: { tag_id: string }) => allTagsById.get(r.tag_id))
          .filter((t): t is Tag => !!t);
      }

      // Resolve a friendly account label (custom_name or institution+name) for the modal
      if (selectedTx.plaid_account_id) {
        const { data: acct } = await supabase
          .from("plaid_accounts")
          .select("id, custom_name, name, item_id, scope")
          .eq("id", selectedTx.plaid_account_id)
          .single();
        if (acct) {
          let label = acct.custom_name ?? null;
          if (!label) {
            const { data: item } = await supabase
              .from("plaid_items")
              .select("institution_name")
              .eq("id", acct.item_id)
              .single();
            const inst = (item as { institution_name?: string | null } | null)?.institution_name;
            label = inst ? `${inst} ${acct.name}` : acct.name;
          }
          selectedTx = { ...selectedTx, account_label: label, account_scope: (acct as any).scope ?? null };
        }
      }

      // Hydrate recurring state from manual_recurring (keyed on normalized payee).
      const selKey = normalizePayee(selectedTx.payee);
      if (selKey && manualRecurringMap.has(selKey)) {
        const c = manualRecurringMap.get(selKey)!;
        const cadence: "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly" =
          c === "weekly" || c === "biweekly" || c === "quarterly" || c === "yearly" ? c : "monthly";
        selectedTx = { ...selectedTx, is_recurring: true, recurring_cadence: cadence };
      } else {
        selectedTx = { ...selectedTx, is_recurring: false, recurring_cadence: null };
      }

      // Refund tracker
      const { data: refundTrackerRow } = await supabase
        .from("refund_trackers")
        .select("*")
        .eq("transaction_id", selectedTx.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (refundTrackerRow) {
        selectedTx = { ...selectedTx, refund_tracker: refundTrackerRow };
      }
    }
  }

  // Suggest the most common category for this payee from past transactions.
  // Skip the suggestion if the transaction is already a Transfer.
  let suggestedCategory: string | null = null;
  if (selectedTx?.payee) {
    // Collect all account names to check if current category is a Transfer.
    const allAccountNamesList = new Set<string>();
    if (transferAccountNames.length > 0) {
      transferAccountNames.forEach(n => allAccountNamesList.add(n));
    }
    (allAccountRows ?? []).forEach(a => {
      if (a.name) allAccountNamesList.add(a.name as string);
      if (a.custom_name) allAccountNamesList.add(a.custom_name as string);
    });

    const isCurrentlyTransfer = selectedTx.category && (
      selectedTx.category.startsWith("Transfer") ||
      selectedTx.category.startsWith("Transfer:") ||
      allAccountNamesList.has(selectedTx.category)
    );

    if (!isCurrentlyTransfer) {
      const key = payeeKey(selectedTx.payee);
      const historyQuery = supabase
        .from("transactions")
        .select("category")
        .eq("user_id", user.id)
        .neq("id", selectedTx.id)
        .not("category", "is", null)
        .neq("category", "NA")
        .limit(30);
      // Zelle/Venmo-style payees carry a unique confirmation code, so an exact
      // match never repeats — match on the extracted recipient name instead.
      const { data: payeeHistory } = key
        ? await historyQuery.ilike("payee", `%${key}%`)
        : await historyQuery.eq("payee", selectedTx.payee);
      if (payeeHistory && payeeHistory.length > 0) {
        const counts = new Map<string, number>();
        for (const row of payeeHistory) {
          if (row.category) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
        }
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        if (top) suggestedCategory = top[0];
      }
    }
  }

  const groups = new Map<string, { label: string; txs: Tx[]; total: number }>();
  for (const t of txs) {
    const key = monthKey(t.date);
    if (!groups.has(key)) {
      groups.set(key, { label: monthLabel(t.date), txs: [], total: 0 });
    }
    const g = groups.get(key)!;
    g.txs.push(t);
    g.total += t.amount;
  }
  const groupList = [...groups.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));

  // Anchor to real Plaid balance when a single account is filtered
  const plaidCurrentBalance: number | null =
    plaidBalResult.data?.current_balance != null ? Number(plaidBalResult.data.current_balance) : null;
  const allAccountAmounts: { date: string; amount: number }[] =
    (allAmtsResult.data ?? []).map((r: { date: string; amount: number | string }) => ({ date: r.date, amount: Number(r.amount) }));

  // Starting balance for each month = currentBalance − sum(all txs on or after that month's first day)
  const startBalByKey = new Map<string, number>();
  if (plaidCurrentBalance !== null) {
    for (const [key] of groups) {
      const monthStart = `${key}-01`;
      const sumAfter = allAccountAmounts
        .filter((t) => t.date >= monthStart)
        .reduce((s, t) => s + t.amount, 0);
      startBalByKey.set(key, plaidCurrentBalance - sumAfter);
    }
  }

  // Running balance per row — anchored to real balance if available, otherwise relative
  const txsForBalance = [...txs].sort((a, b) => (a.date < b.date ? -1 : 1));
  const balanceByTxId = new Map<string, number>();
  if (plaidCurrentBalance !== null) {
    // For each tx: balance after it = currentBalance − sum(all txs with date > tx.date)
    // We approximate by working forward through the sorted page txs and anchoring at the end.
    const pageSum = txsForBalance.reduce((s, t) => s + t.amount, 0);
    const sumAfterPage = allAccountAmounts
      .filter((t) => txsForBalance.length > 0 && t.date > txsForBalance[txsForBalance.length - 1].date)
      .reduce((s, t) => s + t.amount, 0);
    // balance after the newest tx on this page
    const balAtPageEnd = plaidCurrentBalance - sumAfterPage;
    let runningBal = balAtPageEnd - pageSum;
    for (const t of txsForBalance) {
      runningBal += t.amount;
      balanceByTxId.set(t.id, runningBal);
    }
  } else {
    let runningBal = 0;
    for (const t of txsForBalance) {
      runningBal += t.amount;
      balanceByTxId.set(t.id, runningBal);
    }
  }

  // Stop at MAX_LIMIT: once the render is capped, bumping `limit` further loads
  // no new rows but keeps re-firing the sentinel (a runaway). Older rows stay
  // reachable via the date/account/search filters.
  const hasMore = txs.length < (count ?? 0) && txs.length < MAX_LIMIT;

  const activeFilterCount = (
    (view ? 1 : 0) +
    (filter ? 1 : 0) +
    (collapseSplits ? 1 : 0) +
    (reviewed_f ? 1 : 0) +
    (status_f ? 1 : 0) +
    (amount_f ? 1 : 0) +
    (account ? 1 : 0) +
    (tagFilter ? 1 : 0)
  );

  const allParams: Record<string, string> = {};
  if (view) allParams.view = view;
  if (filter) allParams.filter = filter;
  if (account) allParams.account = account;
  if (q) allParams.q = q;
  if (hide) allParams.hide = hide;
  if (sort) allParams.sort = sort;
  if (dir) allParams.dir = dir;
  if (status_f) allParams.status_f = status_f;
  if (reviewed_f) allParams.reviewed_f = reviewed_f;
  if (amount_f) allParams.amount_f = amount_f;
  if (category) allParams.category = category;
  if (month) allParams.month = month;
  if (range) allParams.range = range;
  if (from) allParams.from = from;
  if (to) allParams.to = to;
  if (usageOverride && VALID_USAGES.has(usageOverride)) allParams.usage = usageOverride;
  if (tagFilter) allParams.tag = tagFilter;
  if (collapseSplits) allParams.splits = "collapse";

  // Hand-entered "pending" rows whose real bank counterpart looks like it has
  // now arrived. Dead-on matches are absorbed during the Plaid sync itself;
  // what surfaces here is the close-but-not-identical case, which needs a call.
  const pendingMatches = await findPendingMatches();

  return (
    <BulkSelectProvider allIds={txs.map((t) => t.id)}>
      {/* ── Sticky header ── */}
      <div className="sticky top-0 z-20 bg-surface shadow-sm">
        {/* Row 1: title + actions */}
        <div className="flex items-center justify-between px-4 pt-4 pb-2 gap-3">
          <h1 className="text-xl font-bold text-foreground">Transactions</h1>
          <div className="flex items-center gap-2">
            <LastSyncedBadge lastSyncedAt={lastSyncedAt} dataAsOf={dataAsOf} />
            <OverflowMenu>
              <OverflowItem href={`/api/export/personal-transactions?${new URLSearchParams(allParams).toString()}`}>
                <svg className="w-4 h-4 text-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Export CSV
              </OverflowItem>
              <OverflowDivider />
              <div className="px-2 py-1 flex flex-col gap-0.5">
                <BulkSelectToggleButton />
                <SelectAllButton count={txs.length} />
              </div>
            </OverflowMenu>
          </div>
        </div>

        {/* Row 2: date range */}
        {!month && (
          <div className="px-4 pb-2">
            <DateRangeToggle current={range ?? "allTime"} from={from} to={to} />
          </div>
        )}

        {/* Row 3: search */}
        <div className="px-4 pb-2">
          <form method="GET" action="/personal/transactions">
            {view && <input type="hidden" name="view" value={view} />}
            {filter && <input type="hidden" name="filter" value={filter} />}
            {hide && <input type="hidden" name="hide" value={hide} />}
            {range && range !== "allTime" && <input type="hidden" name="range" value={range} />}
            {from && <input type="hidden" name="from" value={from} />}
            {to && <input type="hidden" name="to" value={to} />}
            {status_f && <input type="hidden" name="status_f" value={status_f} />}
            {reviewed_f && <input type="hidden" name="reviewed_f" value={reviewed_f} />}
            {amount_f && <input type="hidden" name="amount_f" value={amount_f} />}
            {account && <input type="hidden" name="account" value={account} />}
            {tagFilter && <input type="hidden" name="tag" value={tagFilter} />}
            {collapseSplits && <input type="hidden" name="splits" value="collapse" />}
            {usageOverride && VALID_USAGES.has(usageOverride) && <input type="hidden" name="usage" value={usageOverride} />}
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-faint pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search"
                name="q"
                defaultValue={q ?? ""}
                placeholder="Search payees or $amount…"
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-border bg-card text-[16px] sm:text-sm text-foreground placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-pos"
              />
            </div>
          </form>
        </div>

        {/* Row 4: filter button + active-context pills */}
        <div className="px-4 pb-3 flex items-center gap-2 flex-wrap min-h-[44px]">
          <PersonalFilterDrawer
            activeCount={activeFilterCount}
            view={view}
            filter={filter}
            collapseSplits={collapseSplits}
            reviewed_f={reviewed_f}
            status_f={status_f}
            amount_f={amount_f}
            account={account}
            tagFilter={tagFilter}
            accounts={accounts}
            accountNameMap={accountNameMap}
            allTags={allTags}
            categories={categories}
            q={q}
            sort={sort}
            dir={dir}
            range={range}
            from={from}
            to={to}
            hide={hide}
            month={month}
            category={category}
            usageOverride={usageOverride && VALID_USAGES.has(usageOverride) ? usageOverride : undefined}
          />

          {category && (
            <span className="flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-pos/10 border border-pos/30 text-pos text-xs font-medium">
              {category}
              <Link href={buildHref({ view, hide, sort, dir })} className="w-4 h-4 flex items-center justify-center rounded-full hover:bg-pos/20 text-pos/60">✕</Link>
            </span>
          )}
          {monthDisplayLabel && (
            <span className="flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-pos/10 border border-pos/30 text-pos text-xs font-medium">
              {monthDisplayLabel}
              <Link href={buildHref({ view, hide, sort, dir })} className="w-4 h-4 flex items-center justify-center rounded-full hover:bg-pos/20 text-pos/60">✕</Link>
            </span>
          )}
          {tagFilter && (() => {
            const activeTag = allTags.find((t) => t.id === tagFilter);
            return activeTag ? (
              <span className="flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-full bg-pos/10 border border-pos/30 text-pos text-xs font-medium">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: activeTag.color }} />
                {activeTag.name}
                <Link href={buildHref({ view, hide, sort, dir, range, from, to, reviewed_f })} className="w-4 h-4 flex items-center justify-center rounded-full hover:bg-pos/20 text-pos/60">✕</Link>
              </span>
            ) : null;
          })()}
          {showUncategorized && (
            <span className="px-2.5 py-1 rounded-full bg-warn/10 border border-warn/30 text-warn text-xs font-medium">
              Uncategorized
            </span>
          )}
        </div>
      </div>

      {pendingMatches.length > 0 && (
        <div className="px-3 pt-3">
          <PendingMatchBanner
            pairs={pendingMatches}
            onReplace={replacePendingWithPosted}
            onKeepBoth={keepPendingSeparate}
          />
        </div>
      )}

      {/* ── Transaction list ── */}
      <div className="px-3 pb-4 pt-1">
        {txs.length === 0 ? (
          <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-12 text-center">
            <p className="text-sm text-faint">No transactions match.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {groupList.map(([key, g]) => (
              <div key={key} className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
                {/* Month header */}
                <div className="px-4 py-2.5 bg-surface border-b border-border flex items-center justify-between">
                  <p className="text-xs font-bold text-foreground uppercase tracking-wide">{g.label}</p>
                  <p className={`text-xs font-semibold tabular-nums ${g.total >= 0 ? "text-pos" : "text-neg"}`}>
                    {g.total >= 0 ? "+" : ""}${fmt(Math.abs(g.total))}
                  </p>
                </div>
                {/* Rows */}
                <div className="divide-y divide-border">
                  {g.txs.map((t) => {
                    const pk = normalizePayee(t.payee);
                    return (
                      <TxRow
                        key={t.id}
                        t={t}
                        payeeKey={pk}
                        allParams={allParams}
                        selected={t.id === txId}
                        reconciled={reconciledIds.has(t.id)}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <InfiniteScrollTrigger hasMore={hasMore} basePath="/personal/accounts" batchSize={PAGE_SIZE} />

        {/* Clears the floating BulkActionBar so the last rows stay tappable */}
        <BulkActionBarSpacer />
      </div>

      {selectedTx && (
        <TransactionDetailModal
          tx={selectedTx}
          categories={categories}
          allTags={allTags}
          txTags={selectedTxTags}
          suggestedCategory={suggestedCategory ?? undefined}
          accountNames={accounts}
          transferTargets={transferTargets}
          hasTransferWarning={unmatchedTransferIds.has(selectedTx.id)}
        />
      )}

      <BulkActionBar categories={categories} businessCategories={businessCategories} topCategories={topCategories} />
    </BulkSelectProvider>
  );
}

function ReconciledLock() {
  return (
    <span className="relative group shrink-0 inline-flex align-middle ml-1" aria-label="Reconciled">
      <svg className="w-3 h-3 text-pos" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
      </svg>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 rounded-lg bg-inverted px-2 py-1 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 whitespace-nowrap">
        Reconciled
      </span>
    </span>
  );
}

function TxRow({
  t,
  payeeKey: _payeeKey,
  allParams,
  selected,
  reconciled,
}: {
  t: Tx;
  payeeKey: string;
  allParams: Record<string, string>;
  selected: boolean;
  reconciled: boolean;
}) {
  const positive = t.amount > 0;
  const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
  const isPending = !t.is_split_parent && t.status?.toLowerCase() === "pending";
  const dateLabel = new Date(t.date + "T00:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const rowParams = new URLSearchParams(allParams);
  rowParams.set("txId", t.id);
  const rowHref = `/personal/transactions?${rowParams.toString()}`;

  return (
    <div className={`relative transition-colors ${selected ? "bg-pos/10" : isPending ? "bg-warn/5" : "hover:bg-surface"}`}>
      <Link
        href={rowHref}
        scroll={false}
        className="absolute inset-0"
        aria-label={`Open ${t.payee ?? "transaction"} details`}
      />
      <div className="flex items-center px-4 py-3 gap-3">
        {/* Bulk checkbox — only visible in select mode */}
        <div className="relative z-10 pointer-events-auto shrink-0">
          <BulkCheckbox id={t.id} />
        </div>
        <div className="flex-1 min-w-0">
          {/* Line 1: Payee | Amount */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className={`font-semibold text-sm truncate ${isPending ? "text-warn" : "text-foreground"}`}>
                {cleanPayeeDisplay(t.payee)}
              </p>
              {isPending && (
                <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-warn/15 text-warn">
                  Pending
                </span>
              )}
              {reconciled && <ReconciledLock />}
            </div>
            <p className={`text-sm font-bold tabular-nums shrink-0 ${positive ? "text-pos" : "text-foreground"}`}>
              {positive ? "+" : "−"}${fmt(Math.abs(t.amount))}
            </p>
          </div>
          {/* Line 2: Category | Date */}
          <div className="flex items-center justify-between gap-2 mt-0.5">
            <p className="text-xs text-muted truncate">{cat}</p>
            <div className="flex items-center gap-1 shrink-0">
              {t.created_via === "mint-import" && (
                <span className="relative z-10 pointer-events-auto inline-flex shrink-0">
                  <MintBadge />
                </span>
              )}
              {t.created_via === "biz-personal" && (
                <HoverTip
                  text="Personal purchase made on a business card — moved here from the business side."
                  className="relative z-10 pointer-events-auto inline-flex shrink-0 cursor-help"
                >
                  <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-blue-500/20 text-blue-700 border border-blue-500/30 uppercase tracking-wide leading-none">
                    BIZ
                  </span>
                </HoverTip>
              )}
              <p className="text-xs text-faint">{dateLabel}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function buildHref({ view, hide, sort, dir, range, from, to, reviewed_f }: { view?: string; hide?: string; sort?: string; dir?: string; range?: string; from?: string; to?: string; reviewed_f?: string }) {
  const params = new URLSearchParams();
  if (view) params.set("view", view);
  if (hide) params.set("hide", hide);
  if (sort) params.set("sort", sort);
  if (dir) params.set("dir", dir);
  if (range) params.set("range", range);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (reviewed_f) params.set("reviewed_f", reviewed_f);
  const q = params.toString();
  return `/personal/transactions${q ? `?${q}` : ""}`;
}

