import { Suspense } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getListPeriodRange, formatPeriodLabel } from "@/lib/period";
import {
  personalSearchClause,
} from "@/lib/search";
import { buildAccountLabel } from "@/lib/account-classify";
import { loadAllPersonalCategories, isBoxingRxTagCategory } from "@/lib/categories";
import { CATEGORY_CATALOG } from "@/lib/plaid-category";
import { payeeKey } from "@/lib/payee-key";
import { suggestFromPayee } from "@/lib/payee-category-keywords";
import { getSelectedPerson } from "@/lib/person";
import { ReviewLauncher } from "./ReviewLauncher";
import { lcScopeOr } from "@/lib/lc-isolation";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getDataAsOf } from "@/lib/data-freshness-server";
import { PersonalSwipeRow } from "./PersonalSwipeRow";
import { InfiniteScrollTrigger } from "@/components/InfiniteScrollTrigger";
import { MonthSection } from "./MonthSection";
import { MonthGroupProvider } from "@/components/MonthGroupContext";
import { TxVisibilityProvider, TxCountBadge } from "@/components/TxVisibility";
import { UndoReviewedButton } from "@/components/UndoReviewedButton";
import { FilteredTotalBadge } from "@/components/FilteredTotalBadge";
import { sumFilteredRows } from "@/lib/tx-filtered-total";
import { TransactionDetailShim } from "./TransactionDetailShim";
import { BulkSelectProvider } from "./BulkSelectContext";
import { BulkActionBar } from "./BulkActionBar";
import type { BusinessCategoryOpt } from "./actions";
import { loadBusinessCategories } from "@/lib/business-categories";
import { PersonalTransactionHeader } from "./PersonalTransactionHeader";
import { DateFilterBar } from "@/components/DateFilterBar";
import type { PeriodValue } from "@/lib/period";
import { fmtLocalDate, todayLocalISO, nowPacific } from "@/lib/date-utils";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { createPerfMarks } from "@/lib/perf-marks";

const BATCH_SIZE = 75;
const MAX_LIMIT = 1000;

// Columns the row list needs. Named so the filtered-total query can re-run the
// exact same filters while asking for `amount` alone.
const TX_SELECT_COLS =
  "id,date,account,payee,usage,category,category_source,exclusion,amount,status,reviewed,reviewed_at,is_split,is_split_parent,source_hash,notes,plaid_account_id,flagged,business_related,distribution_override,confidence,created_via";

function abbrevAccount(label: string): string {
  let leaf = label.trim();
  // Synthetic transfer accounts (e.g. loan payments booked with no Plaid feed)
  // are stored as "Transfer:<Account Name>". Show them as an arrow to the
  // abbreviated target so the name reads cleanly instead of being chopped
  // mid-word ("Transfer:Pen…").
  let prefix = "";
  const transfer = leaf.match(/^Transfer:\s*(.+)$/i);
  if (transfer) {
    prefix = "→ ";
    leaf = transfer[1].trim();
  }
  const d4 = leaf.match(/\b(\d{4})\b/)?.[1] ?? leaf.match(/(\d{4})$/)?.[1];
  const withMask = (base: string) => (d4 ? `${base} ${d4}` : base);
  const abbr = (() => {
    if (/bank of america/i.test(leaf)) return withMask("BOA");
    if (/capital one/i.test(leaf)) return withMask("Cap One");
    if (/business platinum/i.test(leaf)) return withMask("AMEX Biz");
    if (/platinum card/i.test(leaf)) return withMask("AMEX P");
    if (/chase/i.test(leaf)) return withMask("Chase");
    if (/wells fargo/i.test(leaf)) return withMask("WF");
    if (/american express|amex/i.test(leaf)) return withMask("AMEX");
    if (/citibank|citi /i.test(leaf)) return withMask("Citi");
    if (/discover/i.test(leaf)) return withMask("Disc");
    if (/sofi/i.test(leaf)) return withMask("SoFi");
    if (/u\.?s\.?\s*bank|usbank/i.test(leaf)) return withMask("US Bank");
    if (/penfed|pentagon federal/i.test(leaf)) {
      const kind = /line of credit|\bloc\b/i.test(leaf)
        ? "LOC"
        : /saving/i.test(leaf)
        ? "Sav"
        : /check/i.test(leaf)
        ? "Chk"
        : "";
      return withMask(kind ? `PenFed ${kind}` : "PenFed");
    }
    const stripped = leaf.replace(/[•·]+\s*/g, "").trim();
    if (stripped !== leaf) return stripped;
    return leaf.length > 13 ? leaf.slice(0, 12) + "…" : leaf;
  })();
  return prefix + abbr;
}

type SearchParams = {
  q?: string;
  limit?: string;
  perf?: string; // "1" → render the server phase-timing panel
  period?: string;
  month?: string; // "YYYY-MM" — narrows to one calendar month (e.g. drilling in from the Budget page)
  from?: string;
  to?: string;
  reviewed?: string;
  view?: string; // "all" | "excluded" | undefined
  split?: string; // "1" = show only split rows
  flagged?: string; // "1" = show only flagged rows
  biz?: string; // "1" = show only rows tagged "business related"
  conf?: string; // "high" | "medium" | "low" = filter by confidence
  sort?: string; // "date" | "amount" | "payee"
  dir?: string; // "asc" | "desc"
  acct?: string; // plaid_account_id for account register view
  txId?: string;
  back?: string; // optional return URL (e.g. "/personal") for in-page back link
  flat?: string; // "1" = flat list (no month grouping)
  category?: string; // exact category match (e.g. drilling into an income breakdown row)
  moved?: string; // "1" = only charges moved over from a business card
  mcard?: string; // when moved=1, narrow to one source card (matches the `account` text)
};

type Tx = {
  id: string;
  date: string;
  account: string;
  payee: string | null;
  usage: string | null;
  category: string | null;
  category_source: string | null;
  exclusion: boolean;
  amount: number;
  status: string | null;
  reviewed: boolean | null;
  reviewed_at: string | null;
  is_split: boolean;
  is_split_parent: boolean;
  source_hash: string | null;
  notes: string | null;
  plaid_account_id: string | null;
  flagged: boolean | null;
  business_related: boolean | null;
  confidence: string | null;
  created_via: string | null;
};

const INCOME_PATTERNS = [
  /\bincome\b/i,
  /paycheck|payroll/i,
  /\bsalary\b/i,
  /\bwages?\b/i,
  /\bgifts?\b/i,
  /dividend/i,
  /\bbonus\b/i,
  /social\s+security/i,
  /tax\s+refund/i,
  /rental\s+income/i,
];

// Date strings are "YYYY-MM-DD". Parse from the string directly — `new Date("2024-03-01")`
// is UTC midnight, which shifts to the previous day (and month) in negative-UTC zones,
// bucketing day-01 transactions into the wrong month.
function monthKey(dateStr: string) {
  return dateStr.slice(0, 7);
}

function monthLabel(dateStr: string) {
  const d = new Date(dateStr.slice(0, 10) + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase();
}

// Start a load now, await it later. The empty catch only marks the promise as
// handled, so an early failure can't surface as an unhandled rejection before
// the await further down reaches it — that await still sees the error.
function startEarly<T>(p: PromiseLike<T>): Promise<T> {
  const started = Promise.resolve(p);
  started.catch(() => {});
  return started;
}

// Send-to-Business suggestions: for each payee, which business category was
// used most often when this payee was previously sent to the business side.
// Keyed by the NORMALIZED payee (payeeKey) so Zelle/Venmo-style payees with a
// unique confirmation code each time still match prior sends to the same
// person/merchant. Drives the "Suggested" row at the top of the picker.
//
// Needs nothing from the current page of rows, so the page starts it before
// the list query and only collects it at the end.
async function loadBusinessPayeeSuggestions(
  supabase: SupabaseClient,
  userId: string,
  businessCategoriesP: Promise<BusinessCategoryOpt[]>,
): Promise<Map<string, { id: string; path: string }>> {
  const businessPayeeSuggestions = new Map<string, { id: string; path: string }>();
  const [{ data: priorSends }, businessCategories] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("business_transactions")
        .select("id, name, source_hash")
        .eq("user_id", userId)
        .like("source_hash", "personal-to-biz:%")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    businessCategoriesP,
  ]);
  // Only suggest categories that are still a valid pickable option.
  const validBizCatIds = new Set(businessCategories.map((c) => c.id));
  const sends = (priorSends ?? []) as Array<{ id: string; name: string | null; source_hash: string | null }>;
  const bizIdToKey = new Map<string, string>();
  for (const s of sends) {
    const key = payeeKey(s.name);
    if (key) bizIdToKey.set(s.id, key);
  }
  if (bizIdToKey.size === 0) return businessPayeeSuggestions;
  // Every past send, 200 at a time (one id list for all of them is far too
  // long a request and failed, so no suggestions showed).
  const sendIds = [...bizIdToKey.keys()];
  const lineRows: Array<{ transaction_id: string; account_id: string | null; account_path: string | null }> = [];
  for (let i = 0; i < sendIds.length; i += 200) {
    const { data } = await supabase
      .from("business_transaction_lines")
      .select("transaction_id, account_id, account_path")
      .eq("user_id", userId)
      .in("transaction_id", sendIds.slice(i, i + 200))
      .eq("line_order", 0);
    lineRows.push(...((data ?? []) as typeof lineRows));
  }
  // key -> accountId -> { count, path }
  const tally = new Map<string, Map<string, { count: number; path: string }>>();
  for (const l of (lineRows ?? []) as Array<{ transaction_id: string; account_id: string | null; account_path: string | null }>) {
    const key = bizIdToKey.get(l.transaction_id);
    const accId = l.account_id;
    if (!key || !accId || !validBizCatIds.has(accId)) continue;
    if (!tally.has(key)) tally.set(key, new Map());
    const m = tally.get(key)!;
    const prev = m.get(accId);
    m.set(accId, { count: (prev?.count ?? 0) + 1, path: l.account_path ?? prev?.path ?? "" });
  }
  for (const [key, m] of tally) {
    let best: { id: string; count: number; path: string } | null = null;
    for (const [id, v] of m) {
      if (!best || v.count > best.count) best = { id, count: v.count, path: v.path };
    }
    if (best) businessPayeeSuggestions.set(key, { id: best.id, path: best.path });
  }
  return businessPayeeSuggestions;
}

export default async function PersonalTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const q = sp.q;
  const reviewed = sp.reviewed === "true" ? "true" : sp.reviewed === "false" ? "false" : undefined;
  // Default (All): every real transaction for the active person — owner
  // isolation always applies (a tx from another person's account never shows),
  // but All keeps null-owner / CSV-only rows and rows from the person's
  // excluded accounts. Excluded rows stay hidden (explicit user/dedup choices
  // to suppress). Included narrows further to my-accounts + the usage fallback
  // and skips excluded-account rows. Excluded is the only chip that surfaces
  // exclusion=true rows.
  const showExcluded = sp.view === "excluded";
  const showIncluded = sp.view === "included";
  const showAll = !showExcluded && !showIncluded;
  const splitOnly = sp.split === "1";
  const flagOnly = sp.flagged === "1";
  const bizRelatedOnly = sp.biz === "1";
  const confFilter = (["high", "medium", "low"] as const).find((v) => v === sp.conf) ?? null;
  const backUrl = sp.back && sp.back.startsWith("/") ? sp.back : null;
  // Exact category drilldown (e.g. clicking a "Personal Income:Paycheck" row on
  // the overview). The synthetic "Other" bucket on the overview rolls up
  // null/NA-category income — there's no real category named "Other" to match,
  // so we ignore it rather than show an empty list.
  const category = sp.category && sp.category !== "Other" ? sp.category : undefined;

  const acct = sp.acct;

  const SORT_COLS = ["date", "amount", "payee"] as const;
  type SortCol = typeof SORT_COLS[number];
  const sortCol: SortCol = SORT_COLS.includes(sp.sort as SortCol) ? (sp.sort as SortCol) : "date";
  const ascending = sp.dir === "asc";
  const flatView = sp.flat !== "0"; // flat is the default; grouped requires explicit flat=0
  // "From Business": personal copies created by Move to Personal (server actions
  // stamp created_via='biz-personal').
  const movedOnly = sp.moved === "1";
  const movedCard = movedOnly ? sp.mcard : undefined;

  // "Did the user narrow the list?" — the period and person chips don't count;
  // they're always on, and a total for "every transaction ever" is noise. Any of
  // these means the header total is worth computing and showing.
  const hasNarrowingFilter = Boolean(
    q || category || acct || reviewed || splitOnly || flagOnly ||
    bizRelatedOnly || confFilter || movedOnly || showIncluded || showExcluded,
  );

  const limit = Math.min(Math.max(BATCH_SIZE, Number(sp.limit ?? BATCH_SIZE) || BATCH_SIZE), MAX_LIMIT);
  // `?perf=1` — server phase timings in the corner. Off unless asked for.
  const showPerf = sp.perf === "1";

  // A "YYYY-MM" month param (e.g. drilling in from the Budget page) pins the
  // list to that single calendar month, overriding period/from/to. Mirrors the
  // business transactions page so the Budget → Transactions drilldown lands on
  // the same month the budget row was summing.
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : undefined;
  const period: PeriodValue = month ? "custom" : ((sp.period as PeriodValue | undefined) ?? "all_time");
  const monthFrom = month ? `${month}-01` : undefined;
  const monthTo = month
    ? `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`
    : undefined;
  const now = nowPacific();
  const range = getListPeriodRange(period, now, monthFrom ?? sp.from, monthTo ?? sp.to);
  const periodLabel = formatPeriodLabel(period, now);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Everything keyed on user.id alone starts NOW, before the list query even
  // knows which accounts to scope to. These used to start only after the rows
  // came back, so their latency stacked on top of the list query on every
  // render — and every edit re-renders this page. Query builders only fire
  // once something awaits them, hence the .then() on each.
  //
  // `?perf=1` renders the phase breakdown in the corner — see lib/perf-marks.
  const perf = createPerfMarks(showPerf);
  const { mark, timed } = perf;
  mark("auth");

  // Only `user.id` is needed, so this no longer waits behind the cookie reads
  // below — it goes out with the rest of the early loads. The list query still
  // has to wait for it (the account and exclusion filters are built from it),
  // so every round trip removed from in front of it is removed from the
  // critical path.
  const acctOwnerRowsP = startEarly(
    timed(
      "accounts",
      supabase
        .from("plaid_accounts")
        .select(
          "id, owner, name, custom_name, type, is_excluded, is_hidden, scope, plaid_items(institution_name)",
        )
        .eq("user_id", user.id)
        .then((r) => r.data),
    ),
  );

  // Full category list — used by both the detail modal AND the swipe-left
  // quick picker. Deliberately the same list everywhere so a user who learns a
  // category exists in the modal can also find it via swipe.
  //
  // This is the page's most expensive load by a wide margin whenever the
  // `distinct_personal_categories` function is missing from the database: the
  // fallback reads the `category` column of EVERY transaction row. fetch-all.ts
  // measured 9,705 such rows at 705ms even 4-wide. `?perf=1` shows what it
  // actually costs here — if this line dominates, apply
  // supabase/distinct_personal_categories.sql and it becomes one round trip.
  const swipeCategoriesP = startEarly(
    timed("categories (all personal)", loadAllPersonalCategories(supabase, user.id)),
  );
  const businessCategoriesP = startEarly(
    timed("categories (business)", loadBusinessCategories(supabase, user.id)),
  );
  const incomeCatRowsP = startEarly(
    supabase
      .from("income_categories")
      .select("name")
      .eq("user_id", user.id)
      .then((r) => r.data ?? []),
  );
  const topCatRawsP = startEarly(
    supabase
      .from("transactions")
      .select("category")
      .eq("user_id", user.id)
      .not("category", "is", null)
      .neq("category", "NA")
      .order("date", { ascending: false })
      .limit(1000)
      .then((r) => r.data ?? []),
  );
  // Badge shows how old the DATA is, not when we last asked Plaid.
  const dataAsOfP = startEarly(getDataAsOf(supabase, "personal"));
  const lastSyncedAtP = startEarly(
    supabase
      .from("plaid_items")
      .select("last_synced_at")
      .eq("is_manual", false)
      .order("last_synced_at", { ascending: false })
      .limit(1)
      .then(
        (r) =>
          (r.data as Array<{ last_synced_at: string | null }> | null)?.[0]?.last_synced_at ?? null,
      ),
  );
  const businessPayeeSuggestionsP = startEarly(
    loadBusinessPayeeSuggestions(supabase, user.id, businessCategoriesP),
  );

  // Cookie-driven owner filter (sidebar CM/JM/Joint/LC/Business toggle).
  // `activePerson` is the source of truth for which accounts/transactions to show.
  const [topMode, globalSub, sidebarPerson] = await Promise.all([
    getTopMode(),
    getGlobalSub(),
    getSelectedPerson(),
  ]);
  mark("cookies");
  type ActivePerson = "chris" | "jamie" | "joint" | "lennon" | "combined" | "all" | "business";
  // Global "Chris only" is Chris + the rental, no joint, no Jamie — the owner
  // set the "combined" tab already uses (and the Global Overview's own rule).
  // It used to fall back to whatever profile was last picked, so "Chris only"
  // on top of the Total profile listed everyone.
  const activePerson: ActivePerson =
    topMode === "personal" ? sidebarPerson : (globalSub === "chrisonly" ? "combined" : globalSub as ActivePerson);

  // Pull every plaid_account's owner once so we can route txs by the
  // explicit account-owner assignment from the accounts page. Owner WINS
  // when set: a tx from an account assigned to JM never shows under CM.
  const acctOwnerRows = await acctOwnerRowsP;
  type PlaidAcctRow = { id: string; owner: string | null; name: string | null; custom_name: string | null; type: string | null; is_excluded: boolean | null; is_hidden: boolean | null; scope: string | null; plaid_items: { institution_name?: string | null } | null };
  const acctOwnerList = (acctOwnerRows ?? []) as PlaidAcctRow[];
  // Per-tab ownership set (person slug → accounts shown):
  //   Chris    → chris only
  //   Rental   → lennon only
  //   Personal → chris + lennon (all personal, no joint)
  //   Jamie    → (no accounts, empty query)
  //   Joint    → joint only
  //   Total    → chris + lennon + jamie + joint
  const ownersForActive: string[] =
    activePerson === "all" ? ["chris", "lennon", "jamie", "joint"] :
    activePerson === "combined" ? ["chris", "lennon"] :
    activePerson === "joint" ? ["joint"] :
    activePerson === "lennon" ? ["lennon"] :
    [activePerson];  // For "chris", this is just ["chris"]
  const ownerSet = new Set(ownersForActive);
  const myAcctIds = acctOwnerList.filter((a) => a.owner && ownerSet.has(a.owner)).map((a) => a.id);
  const otherAcctIds = acctOwnerList.filter((a) => a.owner && !ownerSet.has(a.owner)).map((a) => a.id);
  // In Personal tabs, exclude business-scoped accounts (which should never appear
  // regardless of owner, since they're marked as business in plaid_accounts.scope).
  // This prevents a business card owned by 'joint' from leaking into Personal.
  const businessScopedAcctIds = topMode === "personal"
    ? acctOwnerList.filter((a) => a.scope === "business").map((a) => a.id)
    : [];
  /**
   * Owner / Lennon-Court / business scoping — the rules deciding WHOSE
   * transactions these are.
   *
   * Hoisted out of buildTxQuery, unchanged, so the payee-history lookup that
   * feeds category suggestions runs under exactly the same rules as the list.
   * It used to be scoped only by user_id, so a suggestion could come from how
   * a payee was filed under a different profile — and it is accepted in one
   * tap, both here and on the swipe rows.
   *
   * `narrow` is buildTxQuery's `!showAll`. The history lookup always passes
   * true: a suggestion should come from your own accounts, never the All
   * view's wider net.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyPersonScope = (query: any, narrow: boolean) => {
    const showAll = !narrow;
    // Step 2: person filter.
    //
    // LC is a discrete entity — only rows from LC-owned accounts (the Lennon
    // Court checking + TD/Beacon mortgages + Rental Property) ever surface
    // there, regardless of view (All / Included / Excluded). CSV-only rows
    // (plaid_account_id IS NULL) explicitly tagged usage='Lennon Court' also
    // qualify — those are Simplifi imports of the LC checking statement that
    // pre-date the Plaid link. The bare usage='Lennon Court' tag is NOT a
    // fallback: previously it pulled mis-tagged AMEX/Citi rows into LC.
    //
    // Other tabs keep their existing behavior: the person filter applies on
    // Included and Excluded but not on All (which intentionally shows every
    // owner). The !showAll block also previously sat inside an else-if so
    // selecting CM/JM + Excluded skipped person filtering — that fix stays.
    if (activePerson === "lennon") {
      if (myAcctIds.length > 0) {
        // Shared with the dashboard (app/personal/page.tsx) so the list and the
        // Cash Flow tiles can never disagree about what belongs to LC — see
        // lcScopeOr for why unlinked rows carrying an LC label must come along.
        query = query.or(lcScopeOr(myAcctIds));
      } else {
        query = query.eq("id", "00000000-0000-0000-0000-000000000000");
      }
    } else if (activePerson === "business") {
      // Business routes by `usage`, not by account owner (the business cards are
      // owned by 'joint'/'jamie'/null), so the owner-isolation filter below must
      // not apply here. Only narrow on the filtered views; All still shows all.
      if (!showAll) query = query.eq("usage", "Business");
    } else {
      // Owner isolation applies on EVERY view (All / Included / Excluded), not
      // just the filtered ones. A tx from an account assigned to another person
      // — e.g. the LC checking account (owner='lennon') — must never surface
      // under CM, even on the default All chip. Previously this exclusion sat
      // inside the `!showAll` block, so the All view leaked LC-owned rows (and
      // every other owner's rows) into CM/JM. Owner WINS when set.
      //
      // PostgreSQL semantics: `NULL NOT IN (...)` is NULL (not true), which
      // wrongly drops rows with no plaid_account_id. CSV-only entries (e.g.
      // a Zelle payment imported from Simplifi without a Plaid link) belong
      // on the CM tab via the usage fallback, so we OR in the IS NULL case.
      //
      // distribution_override='chris' is a deliberate, per-transaction escape
      // hatch (see lib/lc-isolation.ts effectiveOwner): a paycheck slice that
      // cleared through Jamie's Joint Household account but is explicitly
      // Chris's money must still surface on CM/P. The dashboard (app/personal/
      // page.tsx) already honors this via makeLcFilter; this list query didn't,
      // so those rows were silently dropped by the owner exclusion below even
      // though they carry the correct category and amount.
      const rescueOverride: string | null =
        activePerson === "chris" || activePerson === "combined" ? "chris" : null;
      const excludedAcctIdsList = [...otherAcctIds, ...businessScopedAcctIds];
      if (excludedAcctIdsList.length > 0) {
        const ownerOrParts = [
          "plaid_account_id.is.null",
          `plaid_account_id.not.in.(${excludedAcctIdsList.join(",")})`,
          "created_via.eq.biz-personal",
        ];
        if (rescueOverride) ownerOrParts.push(`distribution_override.eq.${rescueOverride}`);
        query = query.or(ownerOrParts.join(","));
      }

      if (!showAll) {
        // Among the rest, include txs assigned to my accounts OR matching the
        // legacy usage fallback (for accounts that have no owner column set yet).
        // Jamie has no legacy usage value, so it's owner-only. The All view skips
        // this narrowing (it keeps null-owner / CSV-only rows) but still honors
        // the owner-isolation exclusion above.
        // "Lennon Court" is intentionally NOT a usage fallback here: LC rows are
        // routed purely by account owner (the otherAcctIds exclusion above), so a
        // stray usage='Lennon Court' tag can never pull an LC row onto P/Joint.
        const usageFallback: string[] =
          activePerson === "chris" ? ["Personal", "Business"] :
          activePerson === "combined" ? ["Personal", "Business", "Lennon Court"] :
          activePerson === "joint" ? ["Personal", "Business", "Joint"] :
          [];

        const orParts: string[] = [];
        if (myAcctIds.length > 0) {
          orParts.push(`plaid_account_id.in.(${myAcctIds.join(",")})`);
        }
        if (usageFallback.length > 0) {
          // PostgREST: quote values containing spaces (e.g. "Lennon Court").
          const quoted = usageFallback.map((v) => `"${v}"`).join(",");
          orParts.push(`usage.in.(${quoted})`);
        }
        if (orParts.length === 0) {
          // No matching accounts or usage values → empty result deterministically.
          query = query.eq("id", "00000000-0000-0000-0000-000000000000");
        } else {
          query = query.or(orParts.join(","));
        }
      }
    }
    return query;
  };

  // Accounts the user has marked as excluded on the accounts page. Their
  // transactions should not appear in the aggregated list (e.g. a business
  // credit card a user excludes from personal totals). Drilling directly into
  // an excluded account via ?acct=… still shows its register.
  const excludedAcctIds = acctOwnerList.filter((a) => a.is_excluded === true).map((a) => a.id);
  const accountOpts = acctOwnerList
    .filter((a) => a.owner && ownerSet.has(a.owner))
    .map((a) => ({ id: a.id, displayName: buildAccountLabel(a), rawName: a.name ?? "", type: a.type ?? null }));

  // Canonical label per plaid_account so transactions that link to the same
  // account share the same displayed name. Without this, a Simplifi-imported
  // row with `account = 'Cash'` and a modal-added row with `account = 'Cash
  // on Hand'` looked like different accounts even though they're both linked
  // to the same plaid_accounts row.
  const accountLabelById = new Map(acctOwnerList.map((a) => [a.id, buildAccountLabel(a)]));
  const accountScopeById = new Map(acctOwnerList.map((a) => [a.id, a.scope]));

  // Source-card options for the "From Business" view: the distinct cards behind
  // the personal copies (created_via='biz-personal'), so the list can be narrowed
  // to one card instead of lumping every business card together.
  const movedCardOpts: { value: string; label: string }[] = [];
  if (movedOnly) {
    const { data: movedRows } = await fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("account")
        .eq("user_id", user.id)
        .eq("created_via", "biz-personal")
        .order("id", { ascending: true })
        .range(from, to),
    );
    const seen = new Set<string>();
    for (const r of (movedRows ?? []) as { account: string | null }[]) {
      const a = r.account;
      if (!a || seen.has(a)) continue;
      seen.add(a);
      movedCardOpts.push({ value: a, label: a.replace(/\s*\(personal\)\s*$/i, "").trim() });
    }
    movedCardOpts.sort((x, y) => x.label.localeCompare(y.label));
  }

  function makeParams(opts: { q?: string; reviewed?: string; view?: string; split?: string; flagged?: string; biz?: string; conf?: string; sort?: string; dir?: string; acct?: string | null; flat?: string; moved?: string; mcard?: string } = {}) {
    const p: Record<string, string> = { period };
    if (month) {
      // month drives the (custom) range; carry it so filter chips keep the
      // single-month window instead of collapsing to an empty custom range.
      p.month = month;
    } else if (period === "custom") {
      if (sp.from) p.from = sp.from;
      if (sp.to) p.to = sp.to;
    }
    if (opts.q !== undefined ? opts.q : q) p.q = opts.q !== undefined ? opts.q : (q as string);
    const rv = opts.reviewed !== undefined ? opts.reviewed : reviewed;
    if (rv) p.reviewed = rv;
    const vw = opts.view !== undefined ? opts.view : (showExcluded ? "excluded" : showIncluded ? "included" : undefined);
    if (vw) p.view = vw;
    const sp2 = opts.split !== undefined ? opts.split : (splitOnly ? "1" : undefined);
    if (sp2) p.split = sp2;
    const fl = opts.flagged !== undefined ? opts.flagged : (flagOnly ? "1" : undefined);
    if (fl) p.flagged = fl;
    const bz = opts.biz !== undefined ? opts.biz : (bizRelatedOnly ? "1" : undefined);
    if (bz) p.biz = bz;
    const cf = opts.conf !== undefined ? opts.conf : (confFilter ?? undefined);
    if (cf) p.conf = cf;
    const sc = opts.sort !== undefined ? opts.sort : (sortCol !== "date" ? sortCol : undefined);
    if (sc) p.sort = sc;
    const sd = opts.dir !== undefined ? opts.dir : (ascending ? "asc" : undefined);
    if (sd) p.dir = sd;
    if (backUrl) p.back = backUrl;
    if (category) p.category = category;
    const selectedAcct = opts.acct === null ? undefined : (opts.acct ?? acct);
    if (selectedAcct) p.acct = selectedAcct;
    const flatParam = opts.flat !== undefined ? opts.flat : (flatView ? undefined : "0");
    if (flatParam) p.flat = flatParam;
    const mv = opts.moved !== undefined ? opts.moved : (movedOnly ? "1" : undefined);
    if (mv) p.moved = mv;
    const mc = opts.mcard !== undefined ? opts.mcard : (movedCard ?? undefined);
    if (mv && mc) p.mcard = mc;
    return new URLSearchParams(p).toString();
  }

  let txData: any[] = [];
  let count: number | null = null;
  let filteredTotal: number | null = null;

  // Jamie has no linked accounts — leave the list empty without querying.
  if (activePerson !== "jamie") {
    // One place that knows the filters, so the row query and the
    // filtered-total query can never disagree about what "matching" means.
    // Kept sync (no awaits inside) so it can be re-run per page of the sum.
    const buildTxQuery = (selectCols: string, withCount: boolean) => {
      let query = supabase
        .from("transactions")
        .select(
          selectCols,
          withCount ? { count: "exact" } : undefined,
        )
        // Split parents are always hidden — their child rows already represent
        // the full amount, and showing both double-counts. Use the Split filter
        // (which surfaces is_split=true children) if you want to see split rows.
        .eq("is_split_parent", false)
        .gte("date", range.start)
        .lte("date", range.end)
        .order(sortCol, { ascending })
        .order("source_hash", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true });

      // Step 1: exclusion filter.
      // Excluded → only excluded rows. All and Included → only non-excluded.
      // Excluded rows are deliberate suppressions (a reissued card's old copy,
      // a pending charge whose posted twin arrived, a dedup) and the phone rows
      // draw them exactly like counted ones, so showing them on All read as
      // duplicate charges. The Excluded chip is the one place they surface.
      if (showExcluded) {
        query = query.eq("exclusion", true);
      } else {
        query = query.eq("exclusion", false);
      }

      query = applyPersonScope(query, !showAll);
      if (splitOnly) query = query.eq("is_split", true);
      if (flagOnly) query = query.eq("flagged", true);
      if (bizRelatedOnly) query = query.eq("business_related", true);
      if (confFilter) query = query.eq("confidence", confFilter);
      if (category) {
        if (category === "Uncategorized") {
          // Mirror the Budget page's "Uncategorized" bucket, which rolls up rows
          // whose category is NULL, "", "NA", or the literal "Uncategorized"
          // (see app/personal/budget/page.tsx). A bare .eq would only return the
          // handful literally stored as "Uncategorized" and miss the null/NA rows
          // that make up most of the budget's Uncategorized total.
          query = query.or("category.is.null,category.eq.NA,category.eq.,category.eq.Uncategorized");
        } else {
          query = query.eq("category", category);
        }
      }
      if (movedOnly) query = query.eq("created_via", "biz-personal");
      if (movedCard) query = query.eq("account", movedCard);
      // Shared with the CSV download (lib/search.ts), which used to match the
      // payee only and so held different rows from the list.
      if (q) {
        const searchClause = personalSearchClause(q);
        if (searchClause) query = query.or(searchClause);
      }
      // Filter on `reviewed` (the boolean the checkbox actually writes), not
      // `reviewed_at` alone — a handful of rows have historically had the two
      // drift out of sync (e.g. a bulk script setting one but not the other),
      // which left rows permanently stuck in the Unreviewed view.
      if (reviewed === "true") query = query.eq("reviewed", true);
      if (reviewed === "false") query = query.or("reviewed.is.null,reviewed.eq.false");
      if (acct) {
        // Account drilldown: include CSV-only rows whose `account` text matches a
        // known alias of the selected Plaid account (last-4 digits, plus the
        // "Lennon Court" label for LC). Pre-Plaid Simplifi imports never got their
        // plaid_account_id backfilled, so a strict eq() filter misses them.
        const selectedAcct = acctOwnerList.find((a) => a.id === acct);
        const aliasParts: string[] = [];
        if (selectedAcct) {
          const label = selectedAcct.custom_name || selectedAcct.name || "";
          const digits = label.match(/(\d{4})/)?.[1];
          if (digits) aliasParts.push(`account.ilike.%${digits}%`);
          if (/lennon court/i.test(label)) aliasParts.push(`account.ilike.%Lennon Court%`);
        }
        if (aliasParts.length > 0) {
          query = query.or(
            `plaid_account_id.eq.${acct},and(plaid_account_id.is.null,or(${aliasParts.join(",")}))`,
          );
        } else {
          query = query.eq("plaid_account_id", acct);
        }
      } else if (showIncluded && excludedAcctIds.length > 0) {
        // Hide rows from accounts the user excluded on the accounts page — only on
        // the Included view. The Excluded tab must still surface exclusion=true
        // rows from those accounts (e.g. a personal charge on a business AMEX the
        // user moved out of the personal accounts list), and showAll keeps them
        // visible too. CSV-only entries (plaid_account_id IS NULL) must still
        // show — `NULL NOT IN (...)` is NULL in PostgREST and would drop them, so
        // we OR in the NULL case.
        query = query.or(
          `plaid_account_id.is.null,plaid_account_id.not.in.(${excludedAcctIds.join(",")})`,
        );
      }

      return query;
    };

    const { data: txDataResult, count: countResult } = await buildTxQuery(TX_SELECT_COLS, true).range(0, limit - 1);
    txData = txDataResult ?? [];
    count = countResult ?? null;
    mark("list query");

    // Running total beside the "N txns" pill — sums the WHOLE match set, not
    // just the rows this page loaded, so it agrees with the count next to it.
    // Most searches match fewer rows than one page holds, and then the rows in
    // hand ARE the whole match set — no extra round-trip needed.
    if (hasNarrowingFilter) {
      filteredTotal =
        count !== null && txData.length >= count
          ? txData.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
          : await sumFilteredRows(
              (from, to) => buildTxQuery("amount", false).range(from, to),
              count ?? 0,
              (r: { amount: number | string | null }) => Number(r.amount),
            );
    }
  }

  const txs: Tx[] = (txData ?? []).map((t) => ({ ...t, amount: Number(t.amount) }));

  // Split children carry no reconciliation_id of their own — the lock lives on
  // the (hidden) split parent. Map each displayed child to its parent id, which
  // is embedded in source_hash as "split:<parentId>:<uuid>", so a reconciled
  // parent can light up the lock on its children too.
  const parentIdByChildId = new Map<string, string>();
  for (const t of txs) {
    if (t.is_split && t.source_hash?.startsWith("split:")) {
      const parentId = t.source_hash.split(":")[1];
      if (parentId) parentIdByChildId.set(t.id, parentId);
    }
  }
  const splitParentIds = [...new Set(parentIdByChildId.values())];

  // Collect unique payees on this page to batch-fetch category history in one query.
  const uniquePayees = [...new Set(txs.map((t) => t.payee).filter((p): p is string => !!p))];

  // Per-page lookups. These need the rows in hand, so they can't start any
  // earlier; one round for all of them.
  // The list grows up to 1,000 rows as you scroll, and one lookup holding
  // every row id (or payee) makes the request address too long past a few
  // hundred: it failed, and a failed lookup read as "nothing found", so lock
  // icons and "sent to Business" badges vanished. Ask in pieces instead.
  const inPieces = async <T,>(
    values: string[],
    size: number,
    run: (chunk: string[]) => PromiseLike<T[]>,
  ): Promise<T[]> => {
    const parts: Promise<T[]>[] = [];
    for (let i = 0; i < values.length; i += size) parts.push(Promise.resolve(run(values.slice(i, i + size))));
    return (await Promise.all(parts)).flat();
  };
  const [payeeHistoryRows, reconciledRows, sentToBusinessRows] = await Promise.all([
    inPieces(uniquePayees, 80, (chunk) =>
      fetchAllRows((from, to) =>
        // Same person scoping as the list — see applyPersonScope. Without it
        // this was user-wide, so Chris could be offered the category Jamie's
        // profile uses for the same payee.
        applyPersonScope(
          supabase
            .from("transactions")
            .select("payee,category")
            .eq("user_id", user.id)
            .in("payee", chunk)
            .not("category", "is", null)
            .neq("category", "NA"),
          true,
        )
          .order("id", { ascending: true })
          .range(from, to),
      ).then((r) => {
        if (r.error) console.error("[transactions] payee history lookup failed", r.error.message);
        return (r.data ?? []) as Array<{ payee: string | null; category: string | null }>;
      }),
    ),
    // Which of the rows on this page are locked into a COMPLETED reconciliation
    // (reconciliation_id is set). Include split-parent ids so a reconciled
    // parent marks its children.
    inPieces([...txs.map((t) => t.id), ...splitParentIds], 200, (chunk) =>
      supabase
        .from("transactions")
        .select("id")
        .in("id", chunk)
        .not("reconciliation_id", "is", null)
        .then((r) => {
          if (r.error) console.error("[transactions] reconciled lookup failed", r.error.message);
          return (r.data ?? []) as Array<{ id: string }>;
        }),
    ),
    inPieces(txs.map((t) => `personal-to-biz:${t.id}`), 200, (chunk) =>
      supabase
        .from("business_transactions")
        .select("id, source_hash")
        .eq("user_id", user.id)
        .in("source_hash", chunk)
        .then((r) => {
          if (r.error) console.error("[transactions] sent-to-Business lookup failed", r.error.message);
          return (r.data ?? []) as Array<{ id: string; source_hash: string | null }>;
        }),
    ),
  ]);
  mark("per-page lookups");
  // The user-wide loads that were started before the list query (see above).
  const [swipeCategories, incomeCatRows, businessCategories, topCatRaws, dataAsOf, lastSyncedAt] =
    await Promise.all([
      swipeCategoriesP,
      incomeCatRowsP,
      businessCategoriesP,
      topCatRawsP,
      dataAsOfP,
      lastSyncedAtP,
    ]);
  mark("early loads joined");
  // Business chart-of-accounts paths can bleed into custom_categories (no scope
  // column ties a category string to personal vs business). Strip them so the
  // personal category picker never shows business-only options like "Business
  // Income:Sales". businessCategories is passed separately wherever a row needs
  // its own explicit "Send to Business" picker.
  const bizPathSet = new Set(businessCategories.map((b) => b.path));
  // Business-scoped bank/card accounts must never be offered as personal transfer
  // targets either. Personal money paying the business Amex is a contribution/loan,
  // not "Transfer:Business Platinum Card®" — and once one row is mislabeled that
  // way, the string seeds the distinct-category list and becomes re-pickable. Strip
  // business account names too, with or without the "Transfer:" prefix the picker
  // stores.
  const bizAccountNames = new Set(
    acctOwnerList
      .filter((a) => a.scope === "business")
      .flatMap((a) => [a.name, a.custom_name])
      .filter((n): n is string => !!n),
  );
  // Many generic names live in BOTH taxonomies — the business chart of accounts
  // has "Travel", "Entertainment", "Insurance", "Rent", etc., and so does the
  // built-in personal catalog. A built-in personal category is always a valid
  // personal pick, so never strip it just because a business account shares its
  // name — otherwise it silently vanishes from the personal picker. Only
  // genuinely business-only strings (leaked into custom_categories, e.g.
  // "Business Income:Sales") should be removed.
  const personalCatalogSet = new Set(CATEGORY_CATALOG);
  const isBizCategory = (c: string): boolean => {
    if (personalCatalogSet.has(c)) return false;
    if (isBoxingRxTagCategory(c)) return true;
    const bare = c.startsWith("Transfer:") ? c.slice("Transfer:".length) : c;
    return bizPathSet.has(c) || bizPathSet.has(bare) || bizAccountNames.has(bare);
  };
  // Transfers store the counterparty account name in the `category` column, so a
  // *bare* account name (no "Transfer:" prefix) leaks into the distinct-category
  // list and shows up as a pickable "category" (e.g. "American Express Platinum
  // Card®" matching a search for "res" inside "Exp-res-s"). A legit transfer is
  // always prefixed "Transfer:…", so only strip the un-prefixed bare names —
  // personal AND business accounts, since neither is a real category.
  const allAccountNames = new Set(
    acctOwnerList
      .flatMap((a) => [a.name, a.custom_name])
      .filter((n): n is string => !!n),
  );
  const isBareAccountName = (c: string): boolean =>
    !c.startsWith("Transfer:") && allAccountNames.has(c);
  const personalOnlyCategories = swipeCategories.filter(
    (c) => !isBizCategory(c) && !isBareAccountName(c),
  );
  const topCatCounts = new Map<string, number>();
  for (const r of topCatRaws ?? []) {
    const c = r.category as string | null;
    if (c) topCatCounts.set(c, (topCatCounts.get(c) ?? 0) + 1);
  }
  const topCategories = [...topCatCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c)
    .filter((c) => !isBizCategory(c) && !isBareAccountName(c))
    .slice(0, 5);
  // Rows (or split parents) that are locked into a completed reconciliation.
  const reconciledRowIds = new Set((reconciledRows as Array<{ id: string }>).map((r) => r.id));
  // A displayed row shows the lock if it's reconciled itself OR it's a split
  // child whose (hidden) parent is reconciled.
  const reconciledIds = new Set(
    txs
      .filter(
        (t) =>
          reconciledRowIds.has(t.id) ||
          (parentIdByChildId.has(t.id) && reconciledRowIds.has(parentIdByChildId.get(t.id)!)),
      )
      .map((t) => t.id),
  );
  const sentToBusinessIds = new Set(
    (sentToBusinessRows as Array<{ id: string; source_hash: string | null }>)
      .map((r) => r.source_hash?.replace("personal-to-biz:", "") ?? "")
      .filter(Boolean),
  );
  // For rows sent to Business, look up the category they were given on the
  // business side (business_transaction_lines.account_path, line_order=0 is the
  // expense leg) so the personal view can show the business category instead of
  // the stale personal one. Maps personal txId -> business category leaf.
  const bizCategoryByTxId = new Map<string, string>();
  {
    const bizRows = sentToBusinessRows as Array<{ id: string; source_hash: string | null }>;
    const bizIdToTxId = new Map<string, string>();
    for (const r of bizRows) {
      const txId = r.source_hash?.replace("personal-to-biz:", "");
      if (txId) bizIdToTxId.set(r.id, txId);
    }
    if (bizIdToTxId.size > 0) {
      const bizIds = [...bizIdToTxId.keys()];
      const lineRows: Array<{ transaction_id: string; account_path: string | null }> = [];
      for (let i = 0; i < bizIds.length; i += 200) {
        const { data } = await supabase
          .from("business_transaction_lines")
          .select("transaction_id, account_path")
          .eq("user_id", user.id)
          .in("transaction_id", bizIds.slice(i, i + 200))
          .eq("line_order", 0);
        lineRows.push(...((data ?? []) as typeof lineRows));
      }
      for (const l of lineRows) {
        const txId = bizIdToTxId.get(l.transaction_id);
        const path = l.account_path ?? "";
        if (!txId || !path) continue;
        const leaf = path.includes(":") ? path.split(":").pop()!.trim() : path.trim();
        if (leaf) bizCategoryByTxId.set(txId, leaf);
      }
    }
  }

  // Started before the list query — see loadBusinessPayeeSuggestions.
  const businessPayeeSuggestions = await businessPayeeSuggestionsP;

  const explicitIncomeCats = new Set((incomeCatRows as Array<{ name: string }>).map((r) => r.name));
  const isIncomeCategory = (category: string | null): boolean => {
    if (!category || category === "NA") return false;
    if (explicitIncomeCats.has(category)) return true;
    return INCOME_PATTERNS.some((p) => p.test(category));
  };

  // Build a Map<payee, top-3 categories> from history for swipe-picker suggestions.
  // History-based suggestions are then augmented with keyword matches so payees
  // like "MEDPLUS PHARMACY 650TORRA..." surface "Health & Medical:Pharmacy" even
  // if the user has never categorized that payee before.
  const payeeSuggestions = new Map<string, string[]>();
  {
    const counts = new Map<string, Map<string, number>>();
    for (const r of payeeHistoryRows as Array<{ payee: string | null; category: string | null }>) {
      if (!r.payee || !r.category) continue;
      if (!counts.has(r.payee)) counts.set(r.payee, new Map());
      const c = counts.get(r.payee)!;
      c.set(r.category, (c.get(r.category) ?? 0) + 1);
    }
    for (const [payee, catCounts] of counts) {
      const top = [...catCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([cat]) => cat);
      payeeSuggestions.set(payee, top);
    }
    // Augment every current transaction's payee with keyword suggestions.
    // These are merged after history so history-based suggestions stay first.
    for (const t of txs) {
      if (!t.payee) continue;
      const keywordSuggestions = suggestFromPayee(t.payee);
      if (!keywordSuggestions.length) continue;
      const existing = payeeSuggestions.get(t.payee) ?? [];
      const existingSet = new Set(existing);
      const merged = [...existing, ...keywordSuggestions.filter((s) => !existingSet.has(s))].slice(0, 5);
      payeeSuggestions.set(t.payee, merged);
    }
  }

  // Cap at MAX_LIMIT so the sentinel stops once the render is capped — otherwise
  // bumping `limit` past the cap loads no new rows but keeps re-firing (runaway).
  const hasMore = txs.length < (count ?? 0) && txs.length < MAX_LIMIT;

  const groups = new Map<string, { label: string; txs: Tx[]; total: number }>();
  for (const t of txs) {
    const key = monthKey(t.date);
    if (!groups.has(key)) groups.set(key, { label: monthLabel(t.date), txs: [], total: 0 });
    const g = groups.get(key)!;
    g.txs.push(t);
    g.total += t.amount;
  }
  const groupList = [...groups.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  // When the active period spans more than one month, start each month
  // collapsed so the user can scan monthly totals at a glance and expand
  // whichever month they want to drill into. Single-month filters stay
  // expanded as before.
  const multiMonth = groupList.length > 1;

  const baseHref = "/personal/transactions";

  const activeCount =
    (period !== "all_time" ? 1 : 0) +
    (acct ? 1 : 0) +
    (reviewed ? 1 : 0) +
    (flagOnly ? 1 : 0) +
    (bizRelatedOnly ? 1 : 0) +
    (confFilter ? 1 : 0) +
    ((showIncluded || showExcluded) ? 1 : 0) +
    (q ? 1 : 0) +
    (category ? 1 : 0) +
    (splitOnly ? 1 : 0) +
    (movedOnly ? 1 : 0);

  const exportHref = `/api/personal/transactions/export?${makeParams()}`;

  // Personal reconcilable accounts — non-business, non-hidden, identified by
  // custom_name ?? name. Matches the logic in /personal/reconcile/page.tsx so
  // the names align with what reconciliation sessions store.
  const seenReconNames = new Set<string>();
  const reconcilableAccounts: { name: string; label: string }[] = [];
  for (const a of acctOwnerList) {
    if (a.is_hidden || a.scope === "business") continue;
    const name = ((a.name) || "").trim();
    const label = ((a.custom_name ?? a.name) || "").trim();
    if (!name || seenReconNames.has(label)) continue;
    seenReconNames.add(label);
    reconcilableAccounts.push({ name, label });
  }
  reconcilableAccounts.sort((a, b) => a.label.localeCompare(b.label));

  // Pre-select the current account (when ?acct= is set) by converting its UUID
  // to the display name used by the reconcile system.
  const currentAccountRow = acct ? acctOwnerList.find((a) => a.id === acct) : null;
  // Use plaid name (not custom_name) so preselection matches the reconcile dropdown value.
  const currentAccountName = currentAccountRow
    ? ((currentAccountRow.name || "").trim() || null)
    : null;

  const todayISO = todayLocalISO();

  // ── Day headers ───────────────────────────────────────────────────────────
  // The default list is flat (grouping by month needs an explicit flat=0), so
  // out of the box a few hundred rows arrive with no date structure at all —
  // each row states its own date and nothing marks where one day ends.
  //
  // Only when sorted by date. Sorted by amount or payee the rows are not in day
  // order, and a "Sep 18" header above a run that isn't all Sep 18 would be a
  // lie rather than a nicety.
  const dayTotals = new Map<string, number>();
  for (const t of txs) dayTotals.set(t.date, (dayTotals.get(t.date) ?? 0) + t.amount);

  const yesterdayISO = (() => {
    const [y, m, d] = todayISO.split("-").map(Number);
    const dt = new Date(y, (m ?? 1) - 1, (d ?? 1) - 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  })();

  function dayLabel(iso: string): string {
    if (iso === todayISO) return "Today";
    if (iso === yesterdayISO) return "Yesterday";
    return fmtLocalDate(iso, { weekday: "short", month: "short", day: "numeric" });
  }

  function DayHeader({ iso }: { iso: string }) {
    const total = dayTotals.get(iso) ?? 0;
    return (
      <div className="px-4 py-1.5 bg-surface flex items-center justify-between gap-3">
        <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-faint">
          {dayLabel(iso)}
        </span>
        <span className={`text-[11px] font-bold tabular-nums ${total >= 0 ? "text-pos" : "text-faint"}`}>
          {total >= 0 ? "+" : "−"}${Math.abs(total).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      </div>
    );
  }

  /** Rows with a header dropped in wherever the date changes. */
  function rowsWithDays(list: Tx[]) {
    if (sortCol !== "date") return list.map((t) => mkRow(t));
    const nodes: React.ReactNode[] = [];
    let prev: string | null = null;
    for (const t of list) {
      if (t.date !== prev) {
        prev = t.date;
        nodes.push(<DayHeader key={`day-${t.date}`} iso={t.date} />);
      }
      nodes.push(mkRow(t));
    }
    return nodes;
  }


  function mkRow(t: Tx) {
    const dateLabel = fmtLocalDate(t.date, { month: "short", day: "numeric", year: "numeric" });
    const acctDisplay =
      (t.plaid_account_id && accountLabelById.get(t.plaid_account_id)) ||
      t.account ||
      "";
    const abbrevAcct = acctDisplay ? abbrevAccount(acctDisplay) : "";
    const rowParams = new URLSearchParams();
    rowParams.set("period", period);
    if (month) {
      rowParams.set("month", month);
    } else if (period === "custom") {
      if (sp.from) rowParams.set("from", sp.from);
      if (sp.to) rowParams.set("to", sp.to);
    }
    if (q) rowParams.set("q", q);
    if (reviewed) rowParams.set("reviewed", reviewed);
    if (showExcluded) rowParams.set("view", "excluded");
    else if (showIncluded) rowParams.set("view", "included");
    if (splitOnly) rowParams.set("split", "1");
    if (bizRelatedOnly) rowParams.set("biz", "1");
    if (sortCol !== "date") rowParams.set("sort", sortCol);
    if (ascending) rowParams.set("dir", "asc");
    if (backUrl) rowParams.set("back", backUrl);
    if (category) rowParams.set("category", category);
    if (limit > BATCH_SIZE) rowParams.set("limit", String(limit));
    if (acct) rowParams.set("acct", acct);
    if (flatView) rowParams.set("flat", "1");
    rowParams.set("txId", t.id);
    return (
      <PersonalSwipeRow
        key={t.id}
        txId={t.id}
        dateLabel={dateLabel}
        payee={t.payee}
        amount={t.amount}
        accountLabel={abbrevAcct}
        accountFullLabel={acctDisplay}
        ownAccountNames={[acctDisplay, t.account]}
        category={t.category}
        categorySource={t.category_source}
        notes={t.notes}
        status={t.status}
        reviewed={t.reviewed}
        reviewedAt={t.reviewed_at}
        reconciled={reconciledIds.has(t.id)}
        fromMint={t.created_via === "mint-import"}
        flagged={t.flagged ?? false}
        businessRelated={t.business_related ?? false}
        isSplit={t.is_split}
        isExcluded={t.exclusion ?? false}
        movedFromBusiness={t.created_via === "biz-personal" || accountScopeById.get(t.plaid_account_id ?? "") === "business"}
        sentToBusiness={sentToBusinessIds.has(t.id)}
        businessCategory={bizCategoryByTxId.get(t.id) ?? null}
        isIncomeCategory={isIncomeCategory(t.category)}
        categories={personalOnlyCategories}
        businessCategories={businessCategories}
        businessSuggestion={t.payee ? (businessPayeeSuggestions.get(payeeKey(t.payee)) ?? null) : null}
        suggestions={t.payee ? (payeeSuggestions.get(t.payee) ?? []) : []}
        topCategories={topCategories}
        detailHref={`${baseHref}?${rowParams.toString()}`}
        reviewedFilter={reviewed}
        confidence={(t.confidence as "high" | "medium" | "low" | null) ?? null}
        confidenceFilter={confFilter ?? undefined}
        businessRelatedFilter={bizRelatedOnly}
      />
    );
  }


  return (
    <TxVisibilityProvider>
    <BulkSelectProvider allIds={txs.map((t) => t.id)}>
    <MonthGroupProvider>
      {/* Both bars share ONE sticky container so they pin as a single stacked
          unit. Previously each was independently `sticky top-0`, so the date
          bar (z-40) rendered ON TOP of the header (z-20) instead of stacking
          when the list scrolled. Keeping them in one sticky wrapper — with the
          inner bars no longer sticky themselves — makes them freeze together. */}
      <div className="sticky top-0 z-40 bg-background shadow-sm">
        {/* Title lives on the date-picker row so the header row below keeps its
            full width for the search bar + action buttons (was squeezed on mobile). */}
        <div className="px-3 sm:px-5 pt-3 pb-1 border-b border-border flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Suspense fallback={<div className="h-9 rounded-lg animate-pulse w-36" />}>
            <DateFilterBar defaultPeriod={period} />
          </Suspense>
          <h1 className="text-lg font-bold text-foreground shrink-0 leading-none">
            Transactions{showExcluded ? " - Excluded" : showIncluded ? " - Included" : ""}
          </h1>
          <TxCountBadge total={count ?? txs.length} />
          <UndoReviewedButton />
          <FilteredTotalBadge total={filteredTotal} />
        </div>
        <Suspense fallback={<div className="h-14 bg-surface" />}>
          <PersonalTransactionHeader
          accountOptions={accountOpts}
          activeCount={activeCount}
          exportHref={exportHref}
          lastSyncedAt={lastSyncedAt}
          dataAsOf={dataAsOf}
          txCount={txs.length}
          periodLabel={periodLabel}
          hasMore={hasMore}
          backUrl={backUrl}
          category={category}
          basePath={baseHref}
          categories={personalOnlyCategories}
          plaidAccounts={acctOwnerList
            .filter((a) => !a.is_excluded && !a.is_hidden && (a.scope as string | null) !== "business" && a.owner !== "lennon" && a.owner !== "jamie")
            .map((a) => ({ id: a.id as string, name: a.name ?? "", label: buildAccountLabel(a) }))}
          reconcilableAccounts={reconcilableAccounts}
          currentAccount={currentAccountName}
          todayISO={todayISO}
        />
        </Suspense>
      </div>
      <div className="px-3 sm:px-5 pb-3 sm:pb-5 pt-2">

        {/* Filing loop. Fed from `txs` — the rows this page already fetched
            under its own scoping — rather than a query of its own, so it can
            never disagree with the list about whose transactions these are. */}
        <ReviewLauncher
          txs={txs
            .filter((t) => !t.category || t.category === "NA" || t.category === "" || t.category === "Uncategorized")
            .map((t) => ({
              id: t.id as string,
              date: t.date as string,
              payee: (t.payee as string | null) ?? null,
              amount: Number(t.amount ?? 0),
              account: (t.account as string | null) ?? null,
              // The SAME suggestions the swipe row shows for this payee — the
              // map built above from your filing history, then augmented with
              // keyword matches. Reusing it rather than deriving a second
              // opinion is the point: two suggestion engines in one app would
              // eventually disagree about the same transaction, and this one is
              // already scoped, already paged, and already targeted at exactly
              // the payees on this page.
              suggestions: t.payee ? (payeeSuggestions.get(t.payee) ?? []) : [],
            }))}
          categories={personalOnlyCategories}
        />

        {/* Transactions list */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div>
            {txs.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-faint">
                {activePerson === "jamie"
                  ? "No transactions — Jamie has no linked accounts."
                  : "No transactions found."}
              </div>
            ) : flatView ? (
              <div className="divide-y divide-border">
                {rowsWithDays(txs)}
              </div>
            ) : (
              <div>
                {groupList.map(([key, g]) => (
                  <MonthSection
                    key={key}
                    label={g.label}
                    total={g.total}
                    initialCollapsed={multiMonth}
                  >
                    {rowsWithDays(g.txs)}
                  </MonthSection>
                ))}
              </div>
            )}

            <InfiniteScrollTrigger hasMore={hasMore} />
          </div>
        </div>
      </div>

      {showPerf && (
        <div className="fixed bottom-2 right-2 z-[9999] rounded-lg border border-border bg-card/95 px-3 py-2 font-mono text-[10px] leading-relaxed text-muted shadow-lg backdrop-blur">
          <div className="mb-1 font-semibold text-foreground">
            server {perf.total()}ms · {txs.length} rows
          </div>
          {perf
            .list()
            .map((m, i, all) => (
              <div key={`${m.label}-${i}`} className="flex justify-between gap-4">
                <span>{m.label}</span>
                <span className="tabular-nums text-foreground">
                  {m.ms}ms
                  {i > 0 && <span className="text-faint"> (+{m.ms - all[i - 1].ms})</span>}
                </span>
              </div>
            ))}
          <div className="mt-1 text-faint">?perf=1 · remove to hide</div>
        </div>
      )}

      <TransactionDetailShim categories={personalOnlyCategories} />

      <BulkActionBar categories={personalOnlyCategories} businessCategories={businessCategories} topCategories={topCategories} />
    </MonthGroupProvider>
    </BulkSelectProvider>
    </TxVisibilityProvider>
  );
}