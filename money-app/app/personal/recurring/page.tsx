import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import {
  detectRecurring,
  normalizePayee,
  recurringSectionsBySign,
  isInterestCharge,
  CADENCE_DAYS,
  type CashflowTx,
  type RecurringItem,
} from "@/lib/cashflow";
import { ScanImportButton } from "@/components/ScanImportButton";
import { AddManualRecurringButton } from "@/components/AddManualRecurringButton";
import { RecurringPageContent } from "@/components/RecurringPageContent";
import { loadAllPersonalCategories } from "@/lib/categories";
import { buildAccountNameMap } from "@/lib/account-display";
import { effectiveScope } from "@/lib/transfer-detect";
import { splitNextDateRows } from "@/lib/recurring-planned";
import { parseLocalDate, todayLocalISO } from "@/lib/date-utils";
import { fetchUnlinkedDebts } from "@/lib/unlinked-debts";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { isOneOffEntry } from "@/lib/one-off-entry";
import { rowsForSide } from "@/lib/recurring-side";

// Stay in local time end-to-end — parsing as UTC and re-serializing via
// toISOString() drops a day when the span crosses a DST spring-forward.
function addDays(isoDate: string, days: number): string {
  const d = parseLocalDate(isoDate);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default async function PersonalRecurringPage() {
  const person = await getSelectedPerson();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Filter transactions by the selected person so each tab only detects
  // recurring items from accounts that belong to that person. Mirrors the
  // overview's usageFilter — without this, Chris's Comerica paycheck (usage
  // 'Personal') leaks into LC's recurring list.
  const usageFilter: string | string[] =
    person === "lennon"
      ? "Lennon Court"
      : person === "combined" || person === "joint" || person === "all"
      ? ["Personal", "Lennon Court", "Joint"]
      : "Personal";

  const [
    { data: txRawData },
    { data: labelRows },
    { data: groupRows },
    { data: exclusionRows },
    { data: manualRows },
    { data: accountRows },
    { data: nextDateRows },
    allCategories,
    { data: ownerRows },
    { data: allManualForDedup },
    { data: sectionOrderRow },
    unlinkedDebts,
  ] = await Promise.all([
    // PostgREST caps every response at 1,000 rows, so page through the full
    // set instead of asking for a limit it will silently ignore.
    fetchAllRows((from, to) => {
      let q = supabase
        .from("transactions")
        .select("date,payee,category,amount,account,plaid_account_id,distribution_override")
        .eq("exclusion", false)
        .eq("is_split_parent", false);
      q = Array.isArray(usageFilter) ? q.in("usage", usageFilter) : q.eq("usage", usageFilter);
      return q
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    }),
    supabase.from("recurring_labels").select("recurring_key,label").eq("user_id", user.id),
    supabase.from("recurring_groups").select("recurring_key,group_name").eq("user_id", user.id).eq("scope", "personal"),
    supabase.from("recurring_exclusions").select("recurring_key").eq("user_id", user.id),
    // Fetch every manual entry across profiles and filter in JS below — the
    // per-tab visibility (esp. Joint = chris+jamie+joint, Total = everyone
    // but biz) needs OR logic the supabase query builder can't express as a
    // chain of .not()/.like() calls.
    supabase.from("manual_recurring").select("*").eq("user_id", user.id),
    // Pull every non-hidden personal-scoped bank / credit card the user has
    // connected so the Edit modal can offer the full list across profiles
    // (not just the ones already showing on the current tab) without leaking
    // business-only cards. Account-level scope overrides item-level scope,
    // same rule as the sync path (lib/plaid-sync.ts).
    // Hidden accounts are fetched too: they can't be *offered*, but a hidden
    // business card still has to contribute its name to the exclusion list
    // below (the business Amex is linked twice, and the twin holding the
    // personal register is the hidden one — see the dual-connection setup).
    supabase
      .from("plaid_accounts")
      .select("name, custom_name, scope, is_hidden, plaid_items(scope)")
      .eq("user_id", user.id),
    supabase.from("recurring_next_dates").select("recurring_key,next_date").eq("user_id", user.id),
    loadAllPersonalCategories(supabase, user.id),
    supabase.from("plaid_accounts").select("id, owner").eq("user_id", user.id),
    // Fetch ALL manual entries across profiles so biz|/jm| items can suppress
    // their auto-detected counterparts on other person tabs.
    supabase.from("manual_recurring").select("payee_key,amount").eq("user_id", user.id),
    // Saved up/down order of the section cards for this side.
    supabase.from("recurring_section_order").select("keys").eq("user_id", user.id).eq("scope", "personal").maybeSingle(),
    // Credit-report cards and hand-entered loans have no plaid_accounts row, so
    // they'd otherwise be unpickable in the Edit modal's Account dropdown —
    // which for Jamie meant every account she owns. See lib/unlinked-debts.ts.
    fetchUnlinkedDebts(supabase, user.id, person),
  ]);

  // Lennon Court isolation by account owner — LC-owned rows only feed LC and
  // Combined recurring detection (usage is unreliable on the LC checking account).
  const lcKeep = makeLcFilter(ownerRows ?? [], person);
  const txData = (txRawData ?? []).filter(lcKeep);

  // Manual recurring items are prefix-tagged by profile (lc|/joint|/biz|/jm|,
  // or no prefix for chris). Mirrors makeLcFilter's owner visibility so each
  // tab's manual entries match its auto-detected ones: Joint = chris+jamie
  // (+explicit joint|), Total = everyone except biz, Personal = chris+lennon,
  // Jamie = her own items only (nothing auto-detects — she has no bank feed).
  const manualOwnerOf = (payeeKey: string): "lennon" | "jamie" | "joint" | "biz" | "chris" => {
    if (payeeKey.startsWith("lc|")) return "lennon";
    if (payeeKey.startsWith("jm|")) return "jamie";
    if (payeeKey.startsWith("joint|")) return "joint";
    if (payeeKey.startsWith("biz|")) return "biz";
    return "chris";
  };
  const manualVisible: Set<string> =
    person === "lennon" ? new Set(["lennon"]) :
    person === "jamie" ? new Set(["jamie"]) :
    person === "joint" ? new Set(["chris", "jamie", "joint"]) :
    person === "combined" ? new Set(["chris", "lennon"]) :
    person === "all" ? new Set(["chris", "lennon", "jamie", "joint"]) :
    new Set(["chris"]);
  // One-time Cash Flow entries live in manual_recurring too; they aren't
  // recurring (see lib/one-off-entry.ts).
  const manualRowsForPerson = (manualRows ?? []).filter((r) =>
    manualVisible.has(manualOwnerOf(r.payee_key as string)) && !isOneOffEntry(r),
  );

  // Hides, renames and dates are kept per side (lib/recurring-side.ts): only
  // Personal's own rows, plus older rows saved before the split.
  const sideLabelRows = rowsForSide(labelRows, "personal");

  // Fixed-section title overrides are stored as sentinel rows in recurring_labels
  // (recurring_key = "__section__|<key>") so renaming built-in sections needs no
  // new table. These keys never match a real recurring item, so they stay inert
  // everywhere else; strip them out of the per-item label map.
  const SECTION_TITLE_PREFIX = "__section__|";
  const sectionTitles: Record<string, string> = Object.fromEntries(
    sideLabelRows
      .filter((r) => (r.recurring_key as string).startsWith(SECTION_TITLE_PREFIX))
      .map((r) => [(r.recurring_key as string).slice(SECTION_TITLE_PREFIX.length), r.label]),
  );
  const labels: Record<string, string> = Object.fromEntries(
    sideLabelRows
      .filter((r) => !(r.recurring_key as string).startsWith(SECTION_TITLE_PREFIX))
      .map((r) => [r.recurring_key, r.label]),
  );
  const groups: Record<string, string> = Object.fromEntries((groupRows ?? []).map((r) => [r.recurring_key, r.group_name]));
  const allGroups = [...new Set((groupRows ?? []).map((r) => r.group_name))].sort();
  const allGroupSections = recurringSectionsBySign(groupRows ?? []);
  const excludedKeys = new Set<string>(rowsForSide(exclusionRows, "personal").map((r) => r.recurring_key));

  const cfTxs: CashflowTx[] = (txData ?? []).map((r) => ({
    date: r.date,
    payee: r.payee ?? "",
    category: r.category && r.category !== "NA" ? r.category : null,
    amount: Number(r.amount),
  }));

  const today = todayLocalISO();
  const autoDetected = detectRecurring(cfTxs, { lookbackDays: 365, referenceDate: today })
    .filter((r) => !excludedKeys.has(r.id));

  const manualItems: RecurringItem[] = manualRowsForPerson.map((r) => {
    const sign = r.amount >= 0 ? 1 : -1;
    // Strip all profile prefixes so the dedup ID matches auto-detected items
    const baseKey = (r.payee_key as string).replace(/^(?:lc|joint|biz|jm)\|/, "");
    const id = `${normalizePayee(baseKey)}|${sign}|${r.cadence}`;
    const cadenceDays = Math.round(CADENCE_DAYS[r.cadence as keyof typeof CADENCE_DAYS] ?? 30);
    return {
      id,
      payee: r.payee_raw,
      category: r.category ?? null,
      cadence: r.cadence,
      amount: Number(r.amount),
      occurrences: 1,
      lastDate: today,
      nextDate: addDays(today, cadenceDays),
      confidence: 1,
    };
  });

  const manualIds = new Set(manualItems.map((r) => r.id));
  const manualKeys = [...manualIds];
  // Map synthetic recurring id → manual_recurring.payee_key so the Remove
  // button can delete the right row.
  const manualPayeeKeys: Record<string, string> = Object.fromEntries(
    manualRowsForPerson.map((r) => {
      const sign = r.amount >= 0 ? 1 : -1;
      const baseKey = (r.payee_key as string).replace(/^(?:lc|joint|biz|jm)\|/, "");
      const id = `${normalizePayee(baseKey)}|${sign}|${r.cadence}`;
      return [id, r.payee_key];
    }),
  );
  // Pre-saved account/profile values per item so the Edit modal shows them.
  const manualAccountByItem: Record<string, string> = {};
  const manualProfileByItem: Record<string, string> = {};
  for (const r of manualRowsForPerson) {
    const sign = r.amount >= 0 ? 1 : -1;
    const baseKey = (r.payee_key as string).replace(/^(?:lc|joint|biz|jm)\|/, "");
    const id = `${normalizePayee(baseKey)}|${sign}|${r.cadence}`;
    const account = (r as { account?: string | null }).account;
    const profile = (r as { profile?: string | null }).profile;
    if (account) manualAccountByItem[id] = account;
    if (profile) manualProfileByItem[id] = profile;
  }
  // Dedupe auto-detected against manual by payee+sign only (NOT cadence). Use
  // ALL manual entries across profiles so biz|/jm| items suppress their
  // auto-detected counterparts even when the biz entry isn't shown on this tab.
  const crossProfileDedupKeys = new Set(
    (allManualForDedup ?? []).map((r) => {
      const sign = (r.amount as number) >= 0 ? 1 : -1;
      const base = (r.payee_key as string).replace(/^(?:lc|joint|biz|jm)\|/, "");
      return `${normalizePayee(base)}|${sign}`;
    }),
  );
  const autoFiltered = autoDetected.filter(
    (r) => !crossProfileDedupKeys.has(r.id.split("|").slice(0, 2).join("|")),
  );
  // Hide credit-card interest / finance-charge lines — interest is already
  // folded into each card payment, so listing it separately double-counts.
  const allRecurring = [...manualItems, ...autoFiltered]
    .filter((r) => !isInterestCharge(r.payee));

  const { nextDateOverrideByItem, plannedDateOverrideByItem } = splitNextDateRows(rowsForSide(nextDateRows, "personal"));

  if (cfTxs.length === 0 && manualItems.length === 0) {
    return (
      <div className="p-4 sm:p-6">
        <h1 className="text-xl font-bold text-foreground mb-4">Recurring</h1>
        <div className="bg-card rounded-2xl border border-border shadow-sm p-8 text-center">
          <p className="text-sm font-semibold text-foreground">No transactions yet</p>
          <p className="text-xs text-muted mt-1">Upload your CSV to start detecting recurring income and expenses.</p>
        </div>
      </div>
    );
  }

  // Re-group transactions on the (normalizedPayee, sign) key the detector
  // uses so we can attach per-item account and most-recent-payment date.
  // Auto-detected and manual items both share this key prefix in their ids
  // (`payee|sign|cadence`).
  type AccountCounts = Map<string, number>;
  const accountCountsByKey = new Map<string, AccountCounts>();
  const lastDateByKey = new Map<string, string>();
  for (const r of txData ?? []) {
    const payee = normalizePayee(r.payee);
    const amt = Number(r.amount);
    if (!payee || !amt) continue;
    const key = `${payee}|${amt >= 0 ? 1 : -1}`;
    const account = (r as { account?: string | null }).account?.trim();
    if (account) {
      let counts = accountCountsByKey.get(key);
      if (!counts) { counts = new Map(); accountCountsByKey.set(key, counts); }
      counts.set(account, (counts.get(account) ?? 0) + 1);
    }
    const prev = lastDateByKey.get(key);
    if (!prev || r.date > prev) lastDateByKey.set(key, r.date);
  }
  const accountByItem: Record<string, string> = {};
  const lastPaidByItem: Record<string, string> = {};
  for (const r of allRecurring) {
    const key = r.id.split("|").slice(0, 2).join("|");
    const counts = accountCountsByKey.get(key);
    if (counts) {
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (top) accountByItem[r.id] = top;
    }
    const last = lastDateByKey.get(key);
    if (last) lastPaidByItem[r.id] = last;
    else if (!manualIds.has(r.id)) lastPaidByItem[r.id] = r.lastDate;
  }
  const allAccounts = [...new Set(Object.values(accountByItem))].sort();

  // Fix manual items: compute nextDate from last transaction date instead of
  // today, so "due in 14 days" reflects when the item was last paid, not now.
  for (const r of manualItems) {
    const key = r.id.split("|").slice(0, 2).join("|");
    const lastTx = lastDateByKey.get(key);
    if (lastTx) {
      const cadenceDays = Math.round(CADENCE_DAYS[r.cadence as keyof typeof CADENCE_DAYS] ?? 30);
      let next = addDays(lastTx, cadenceDays);
      while (next <= today) next = addDays(next, cadenceDays);
      r.nextDate = next;
    }
  }

  // Build due-date map after nextDate corrections, then apply user overrides.
  const dueDateByItem: Record<string, string> = {};
  for (const r of allRecurring) {
    dueDateByItem[r.id] = r.nextDate;
    if (nextDateOverrideByItem[r.id]) r.nextDate = nextDateOverrideByItem[r.id];
  }

  // Exclude business-scoped cards/accounts from the personal picker.
  type ScopedAccount = { scope?: string | null; plaid_items?: { scope?: string | null } | { scope?: string | null }[] | null };
  const scopeOfAccount = (a: ScopedAccount) =>
    effectiveScope({
      scope: a.scope,
      plaid_items: Array.isArray(a.plaid_items) ? a.plaid_items[0] : a.plaid_items,
    });
  const personalAccountRows = (accountRows ?? []).filter((a) => !a.is_hidden && scopeOfAccount(a) === "personal");

  // Every name a business-scoped account answers to. The picker's second source
  // (`allAccounts`, derived from personal `transactions.account`) carries no
  // scope of its own, so a business card whose feed lands in the personal
  // register — the business Amex does exactly that — would otherwise slip past
  // the scope filter above and show up as a pickable personal account.
  const personalNames = new Set(
    personalAccountRows.flatMap((a) => [a.name?.trim(), a.custom_name?.trim()]).filter((s): s is string => !!s),
  );
  const businessAccountNames = new Set(
    (accountRows ?? [])
      .filter((a) => scopeOfAccount(a) === "business")
      .flatMap((a) => [a.name?.trim(), a.custom_name?.trim()])
      .filter((s): s is string => !!s && !personalNames.has(s)),
  );

  // Raw Plaid name -> friendly display name (custom_name). Used to label
  // accounts everywhere the raw `transactions.account` string surfaces, while
  // the raw string stays the stored / compared value.
  const accountNameMap = Object.fromEntries(buildAccountNameMap(personalAccountRows));

  // Full list of connected accounts (for the Edit modal Account dropdown).
  // Store the raw Plaid name as the value (so it matches transactions.account);
  // the friendly custom name is swapped in at render time via accountNameMap.
  const allAccountNames = [
    ...new Set([
      ...(personalAccountRows.map((a) => a.name?.trim()).filter((s): s is string => !!s)),
      ...allAccounts.filter((a) => !businessAccountNames.has(a)),
      ...unlinkedDebts.map((d) => d.name),
    ]),
  ].sort((a, b) => (accountNameMap[a] ?? a).localeCompare(accountNameMap[b] ?? b));

  const usageLabel =
    person === "lennon" ? "Lennon Court" :
    person === "joint" ? "Joint" : "Personal";

  return (
    <RecurringPageContent
      badge={PERSON_LABELS[person]}
      items={allRecurring}
      accountByItem={accountByItem}
      lastPaidByItem={lastPaidByItem}
      allAccounts={allAccounts}
      allAccountNames={allAccountNames}
      accountNameMap={accountNameMap}
      manualAccountByItem={manualAccountByItem}
      manualProfileByItem={manualProfileByItem}
      labels={labels}
      sectionTitles={sectionTitles}
      savedSectionOrder={(sectionOrderRow?.keys as string[] | undefined) ?? []}
      groups={groups}
      allGroups={allGroups}
      manualKeys={manualKeys}
      manualPayeeKeys={manualPayeeKeys}
      usage={usageLabel}
      dueDateByItem={dueDateByItem}
      nextDateOverrideByItem={nextDateOverrideByItem}
      plannedDateOverrideByItem={plannedDateOverrideByItem}
      action={
        <div className="flex items-center gap-2">
          <AddManualRecurringButton usage={usageLabel} defaultProfileValue={person === "jamie" ? "Jamie" : undefined} categories={allCategories} sections={allGroupSections} accounts={allAccountNames} />
          <ScanImportButton />
        </div>
      }
    />
  );
}