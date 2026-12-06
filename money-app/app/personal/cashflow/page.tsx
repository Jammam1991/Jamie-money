import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { getSelectedPerson, isPerson, PERSON_LABELS, type Person } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { detectRecurring, normalizePayee, isInterestCharge, type CashflowTx, stepCadence } from "@/lib/cashflow";
import { SyncButton } from "@/components/cashflow/SyncButton";
import { CashflowShell } from "@/components/cashflow/CashflowShell";
import { getDashboardLayout } from "@/lib/dashboard-layout";
import type {
  CfAcctOption,
  CfAcctProjection,
  CfActions,
  CfDayEntry,
  CfHiddenAccount,
  CfMonthGroup,
  CfTransferAcctOption,
  CfTxItem,
} from "@/components/cashflow/types";
import { todayLocalISO } from "@/lib/date-utils";
import { nextOccurrenceOverrides } from "@/lib/recurring-planned";
import { alreadyOutSet, isAlreadyOutKey, markAlreadyOut } from "@/lib/cashflow-already-out";
import { markBankCleared } from "@/lib/cashflow-bank-cleared";
import { feedBaselineByAccount, type BalanceSnapshotRow } from "@/lib/balance-snapshots";
import { feedNameMatches } from "@/lib/bill-ledger-match";
import type { PersonalScope } from "@/lib/personal-recurring-scope";
import { updatePersonalRecurringAmountFor } from "@/app/personal/recurring/actions";
import {
  createPersonalOneOffEntryFor,
  createPersonalTransferFor,
  dismissCashflowEntry,
  restoreCashflowAccount,
  assignCashflowItem,
  clearCashflowAssignment,
  matchCashflowAmountFor,
  deletePersonalEntry,
} from "./actions";
import { rowsForSide } from "@/lib/recurring-side";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1 + n, 1);
  const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  dt.setDate(Math.min(d ?? 1, lastDay));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

// Inverse of stepCadence — the previous on-phase occurrence before `iso`.
// Used to surface a just-missed payment under "Past due".
function stepCadenceBack(iso: string, cadence: string): string {
  switch (cadence) {
    case "weekly":    return addDays(iso, -7);
    case "biweekly":  return addDays(iso, -14);
    case "monthly":   return addMonths(iso, -1);
    case "quarterly": return addMonths(iso, -3);
    case "yearly":    return addMonths(iso, -12);
    default:          return addDays(iso, -30);
  }
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

// ─── Data builder ─────────────────────────────────────────────────────────────
// Extracted so the Global (merged) cash-flow page can reuse the exact same
// personal projections. The dedicated /personal/cashflow page below renders
// what this returns, through the SAME components the Business page uses.

export type PersonalCashflowData =
  | { kind: "jamie" }
  | { kind: "empty" }
  | {
      kind: "ok";
      effectivePerson: Person;
      accountProjections: CfAcctProjection[];
      acctOptions: CfAcctOption[];
      transferAcctOptions: CfTransferAcctOption[];
      hiddenAccounts: CfHiddenAccount[];
      dataAsOf: string | null;
    };

export async function buildPersonalCashflowData(): Promise<PersonalCashflowData> {
  const [person, topMode, globalSub] = await Promise.all([
    getSelectedPerson(),
    getTopMode(),
    getGlobalSub(),
  ]);

  // Global "Chris only" = Chris + the rental (the "combined" scope); it used to
  // fall through to whatever profile was last picked.
  const effectivePerson = topMode === "global"
    ? (globalSub === "business" ? "chris" : globalSub === "chrisonly" ? "combined" : isPerson(globalSub) ? globalSub : person)
    : person;

  if (effectivePerson === "jamie") return { kind: "jamie" };

  const usageFilter: string | string[] =
    effectivePerson === "lennon" ? "Lennon Court"
    : effectivePerson === "combined" ? ["Personal", "Lennon Court"]
    : effectivePerson === "all" ? ["Personal", "Lennon Court", "Joint"]
    : effectivePerson === "joint" ? ["Personal", "Joint"]
    : topMode === "global" && globalSub === "business" ? "Business"
    : topMode === "global" && globalSub === "joint" ? "Joint"
    : "Personal";

  const ownerSet: string[] =
    effectivePerson === "lennon" ? ["lennon"] :
    effectivePerson === "combined" ? ["chris", "lennon"] :
    effectivePerson === "all" ? ["chris", "lennon", "jamie", "joint"] :
    effectivePerson === "joint" ? ["chris", "jamie", "joint"] :
    ["chris", "joint"];

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Built as a factory, not a single builder: PostgREST query builders are
  // thenable and single-use, so each page of `fetchAllRows` needs a fresh one.
  const buildTxQuery = () => {
    let q = supabase
      .from("transactions")
      .select("date,account,payee,usage,category,exclusion,amount,plaid_account_id,distribution_override")
      .eq("exclusion", false)
      .eq("is_split_parent", false);
    if (Array.isArray(usageFilter)) {
      q = q.in("usage", usageFilter);
    } else {
      q = q.eq("usage", usageFilter);
    }
    return q;
  };

  // The last month's EXCLUDED rows, for the "did it go through?" check only.
  // `exclusion` means "leave out of spending totals", not "didn't happen":
  // transfer pairing stamps BOTH legs of an account-to-account transfer
  // excluded. Without these, a planned transfer that had already left the bank
  // could never match its posting, so it sat under "Not cleared yet" as "late"
  // and was subtracted a second time from a balance that already showed it
  // (the $20,000 BOA 5788 → Kinecta LOC transfer of 11/2026).
  const buildExcludedRecentQuery = () => {
    let q = supabase
      .from("transactions")
      .select("date,account,payee,amount,plaid_account_id,distribution_override,status")
      .eq("exclusion", true)
      .eq("is_split_parent", false)
      .gte("date", addDays(todayLocalISO(), -31));
    if (Array.isArray(usageFilter)) {
      q = q.in("usage", usageFilter);
    } else {
      q = q.eq("usage", usageFilter);
    }
    return q.order("date", { ascending: false }).limit(2000);
  };

  const [
    { data: txData },
    { data: accountsRaw },
    { data: manualRows },
    { data: assignmentRows },
    { data: exclusionRows },
    { data: nextDateRows },
    { data: ownerRows },
    { data: instanceOverrideRows },
    { data: billRows },
    { data: billPaymentRows },
    { data: snapshotRows },
    { data: excludedRecentData },
  ] = await Promise.all([
    fetchAllRows((from, to) =>
      buildTxQuery()
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, mask, current_balance, available_balance, credit_limit, type, subtype, owner, item_id, scope, last_updated, plaid_account_id, plaid_items(id, institution_name, last_synced_at, scope)")
      .eq("is_hidden", false)
      // `loan` is pulled in only for lines of credit — filtered down in
      // `allEligible` below. Term loans have no revolving balance to forecast.
      .in("type", ["depository", "credit", "loan"]),
    (() => {
      // Scope by usage prefix so each tab only sees its own manual recurring
      // items (mirrors /personal/recurring/page.tsx). Without this, LC's
      // "Venmo Rent" (payee_key 'lc|...') leaks into CM's cash flow.
      const q = supabase.from("manual_recurring").select("*").eq("user_id", user.id);
      if (effectivePerson === "lennon") return q.like("payee_key", "lc|%");
      if (effectivePerson === "joint") return q.like("payee_key", "joint|%");
      if (effectivePerson === "all") return q.not("payee_key", "like", "biz|%");
      if (effectivePerson === "combined") return q.not("payee_key", "like", "biz|%").not("payee_key", "like", "joint|%");
      return q.not("payee_key", "like", "biz|%").not("payee_key", "like", "lc|%").not("payee_key", "like", "joint|%");
    })(),
    supabase.from("cashflow_item_assignments").select("item_key, account_path").eq("user_id", user.id),
    supabase.from("recurring_exclusions").select("recurring_key").eq("user_id", user.id),
    supabase.from("recurring_next_dates").select("recurring_key,next_date,updated_at").eq("user_id", user.id),
    supabase.from("plaid_accounts").select("id, owner").eq("user_id", user.id),
    supabase.from("cashflow_instance_overrides").select("item_key, occ_date, amount, new_date, skipped").eq("user_id", user.id),
    // Bill Pay lets you change ONE month's amount ("late in July, paying two").
    // That lives on bill_payments and the forecast used to never see it, so a
    // doubled payment showed here at the usual amount. These two feed
    // `billMonthAmounts` below. Personal only — business bills carry no
    // source_recurring_key, so there is nothing to join them on.
    supabase.from("recurring_bills").select("id, amount, source_recurring_key")
      .eq("user_id", user.id).eq("active", true).eq("scope", "personal"),
    supabase.from("bill_payments").select("bill_id, year, month, amount").eq("user_id", user.id),
    // Balance history: lets the forecast tell when the bank has already taken
    // out a late payment the transaction list hasn't shown yet.
    supabase.from("plaid_balance_snapshots")
      .select("plaid_account_id, current_balance, source, feed_rows, recorded_at")
      .eq("user_id", user.id)
      .gte("recorded_at", new Date(Date.now() - 14 * 86_400_000).toISOString())
      .order("recorded_at", { ascending: false })
      .limit(5000),
    buildExcludedRecentQuery(),
  ]);
  const feedBaseline = feedBaselineByAccount(snapshotRows as BalanceSnapshotRow[] | null);

  // Lennon Court isolation: a tx from an LC-owned account only feeds LC and
  // Combined cash flow — route by account owner, not usage (usage is unreliable;
  // ~half the LC checking account's rows are tagged usage='Personal').
  const lcKeep = makeLcFilter(ownerRows ?? [], effectivePerson);
  const allTxs = (txData ?? [])
    .map((r) => ({ ...r, amount: Number(r.amount) }))
    .filter(lcKeep);

  // Excluded postings the "did it go through?" check may use (see
  // buildExcludedRecentQuery). One exception: when a posted copy arrives, the
  // sync excludes the old PENDING row, which is the same payment, not a second
  // one. Drop a pending row when its account has another row of the same
  // amount within a week, so one payment can't clear two expected items.
  const excludedRecent = (() => {
    const rows = (excludedRecentData ?? [])
      .map((r) => ({ ...r, amount: Number(r.amount) }))
      .filter(lcKeep);
    const floor = addDays(todayLocalISO(), -40);
    const others = [
      ...allTxs.filter((t) => t.date >= floor),
      ...rows.filter((r) => r.status !== "Pending"),
    ];
    return rows.filter((r) => {
      if (r.status !== "Pending") return true;
      const from = addDays(r.date, -7);
      const to = addDays(r.date, 7);
      const cents = Math.round(r.amount * 100);
      return !others.some((o) =>
        o !== r &&
        Math.round(o.amount * 100) === cents &&
        o.date >= from && o.date <= to &&
        ((!!r.plaid_account_id && o.plaid_account_id === r.plaid_account_id) ||
          (!!r.account && o.account === r.account)));
    });
  })();

  // normalizePayee is a dozen-plus regexes and this page used to run it on every
  // transaction (~15k, back to 2012) once per recurring item per account —
  // millions of calls, several seconds of server CPU before the Plan tab could
  // render. Payee strings repeat heavily, so normalize each distinct one once.
  const payeeNormCache = new Map<string, string>();
  const normPayee = (p: string | null | undefined): string => {
    if (!p) return "";
    let n = payeeNormCache.get(p);
    if (n === undefined) {
      n = normalizePayee(p);
      payeeNormCache.set(p, n);
    }
    return n;
  };

  // "Due" and "Next Payment Planned" both answer "when is this next paid", so
  // the forecast honours whichever the user set last — see nextOccurrenceOverrides.
  // Recurring-page dates are kept per side (lib/recurring-side.ts).
  const nextDateOverrides = nextOccurrenceOverrides(rowsForSide(nextDateRows, "personal"));

  // Per-occurrence overrides (edit one projected row without touching the
  // series). Keyed by the manual_recurring.payee_key → occDate → { amount, newDate }.
  const instanceOverrides = new Map<string, Map<string, { amount: number | null; newDate: string | null; skipped: boolean }>>();
  // "Already came out" marks share this table under an `out|` key namespace —
  // they're notes about the bank, not edits, so they're pulled out separately.
  const alreadyOut = alreadyOutSet(instanceOverrideRows as { item_key: string; occ_date: string }[] | null);
  for (const r of instanceOverrideRows ?? []) {
    if (isAlreadyOutKey(r.item_key as string)) continue;
    const inner = instanceOverrides.get(r.item_key as string) ?? new Map();
    inner.set(r.occ_date as string, {
      amount: r.amount == null ? null : Number(r.amount),
      newDate: (r.new_date as string | null) ?? null,
      skipped: !!(r as { skipped?: boolean }).skipped,
    });
    instanceOverrides.set(r.item_key as string, inner);
  }

  /**
   * Bill Pay's one-month amounts, as `payee_key → "YYYY-MM" → amount`.
   *
   * Only months where the bill differs from its own template are recorded. When
   * they agree the template already produces the right number, and storing it
   * would let a stale bill row start dictating the forecast. Magnitudes only —
   * bills are always stored positive, so the sign comes from the recurring row
   * at the point of use.
   *
   * Ranks BELOW a per-occurrence override: editing a row in Cash Flow is the
   * more specific statement, so it keeps winning.
   */
  const billMonthAmounts = new Map<string, Map<string, number>>();
  {
    const billById = new Map(
      (billRows ?? [])
        .filter((b) => b.source_recurring_key)
        .map((b) => [b.id as string, b as { amount: number; source_recurring_key: string }]),
    );
    for (const p of billPaymentRows ?? []) {
      const bill = billById.get(p.bill_id as string);
      if (!bill) continue;
      const monthAmt = Math.abs(Number(p.amount));
      if (Math.round(monthAmt * 100) === Math.round(Math.abs(Number(bill.amount)) * 100)) continue;
      const key = bill.source_recurring_key;
      const inner = billMonthAmounts.get(key) ?? new Map<string, number>();
      inner.set(`${p.year}-${String(p.month).padStart(2, "0")}`, monthAmt);
      billMonthAmounts.set(key, inner);
    }
  }

  // Recurring-page hides are kept per side (lib/recurring-side.ts): a hide
  // made on Business no longer drops the Personal item of the same name.
  const sideExclusionRows = rowsForSide(exclusionRows, "personal");
  const excludedAcctIds = new Set(
    sideExclusionRows
      .filter((e) => e.recurring_key.startsWith("cf_acct|"))
      .map((e) => e.recurring_key.slice("cf_acct|".length))
  );

  // Every non-account exclusion key, checked as-is. Covers the three shapes in
  // play: `cf|<acct>|<payeeKey>` (× on a projected row), `cf_auto|<acct>|<payee>`
  // (dismissed auto-detection) and `<payee>|<sign>|<cadence>` (× on the
  // Recurring page — honoured here so a hide there also hides here).
  const excludedItems = new Set(
    sideExclusionRows
      .map((e) => e.recurring_key as string)
      .filter((k) => !k.startsWith("cf_acct|"))
  );

  const assignmentMap = new Map<string, string>();
  for (const row of assignmentRows ?? []) {
    assignmentMap.set(row.item_key, row.account_path);
  }

  type ManualRow = {
    id: string; payee_raw: string; payee_key: string; cadence: string;
    amount: string | number; account?: string | null; category?: string | null;
  };
  // Drop credit-card interest / finance-charge lines: interest is already
  // included in each card payment, so projecting it separately double-counts.
  const allManualRecurring = ((manualRows as unknown as ManualRow[]) ?? [])
    .filter((mr) => !isInterestCharge(mr.payee_raw));

  type PlaidItem = { id: string; institution_name: string | null; last_synced_at: string | null; scope: string | null };
  type PlaidAcct = {
    id: string; name: string; custom_name: string | null; mask: string | null;
    current_balance: number | null; available_balance: number | null; credit_limit: number | null;
    type: string; subtype: string | null; owner: string | null;
    item_id: string | null; scope: string | null;
    last_updated: string | null; plaid_account_id: string | null; plaid_items: PlaidItem | null;
  };

  const rawAccts = (accountsRaw as unknown as PlaidAcct[]) ?? [];

  // Build set of business Plaid item IDs (same logic as personal/accounts page)
  const businessItemIds = new Set(
    rawAccts
      .map((a) => a.plaid_items)
      .filter((pi): pi is PlaidItem => pi !== null && pi.scope === "business")
      .map((pi) => pi.id)
  );

  // A line of credit revolves like a card — you draw, carry a balance and pay
  // it down — so it belongs in the forecast, and its remaining availability is
  // the reason to look. Every other loan (mortgage, auto, personal, SBA) is a
  // fixed schedule with no headroom to track, so it stays out.
  const isLineOfCredit = (a: PlaidAcct) => a.type === "loan" && a.subtype === "line of credit";
  const isCardLike = (a: PlaidAcct) => a.type === "credit" || isLineOfCredit(a);
  const cfTypeOf = (a: PlaidAcct): CfAcctProjection["type"] =>
    a.type === "credit" ? "credit_card" : isLineOfCredit(a) ? "loc" : "bank";

  // Ownership/scope eligibility shared by the forecast list and the (broader)
  // transfer list below — everything except the forecast's own term-loan drop.
  //
  // Lennon Court accounts are NOT hard-excluded here. `ownerSet` already keeps
  // them off CM/Joint (their arrays never include "lennon"), and Combined/Total
  // deliberately DO include "lennon" — that's the whole point of "Personal"
  // being Chris's whole world (Rental included), not just his own accounts. An
  // institution-name block used to sit here too, left over from when this page
  // computed one summed cash balance and had to skip LC's balance to avoid
  // double-counting it. That balance-only concern doesn't apply to the current
  // per-account design, but the block still ran — hiding the LC checking
  // account (and every bill assigned to it: HOA Dues, the Beacon Bank HELOC,
  // City Of Boston, Travelers) from Combined and Total, even though the
  // manual_recurring query and the transaction filter (makeLcFilter) both
  // already intended them to show there.
  const isOwnerScopeEligible = (a: PlaidAcct) => {
    if (a.item_id && businessItemIds.has(a.item_id) && a.scope !== "personal") return false;
    if (a.scope === "business") return false;
    if (a.owner === null) return effectivePerson === "chris" || effectivePerson === "combined" || effectivePerson === "all";
    return ownerSet.includes(a.owner);
  };

  // All eligible accounts — exclude business-scoped unless account itself has scope=personal
  const allEligible = rawAccts.filter((a) => (a.type !== "loan" || isLineOfCredit(a)) && isOwnerScopeEligible(a));

  const accounts = allEligible.filter((a) => !excludedAcctIds.has(a.id));

  const hiddenAccounts: CfHiddenAccount[] = allEligible
    .filter((a) => excludedAcctIds.has(a.id))
    .map((a) => ({ exclusionKey: `cf_acct|${a.id}`, name: a.custom_name ?? a.name }));

  // Individual rows dismissed with the × ("cf|<acctId>|<payeeKey>" for a
  // recurring/manual item, "cf_auto|<acctId>|<payee>" for an auto-detected
  // one). These belong in the same restore menu as hidden accounts: without
  // them, one stray × silently drops a real bill or paycheck out of the
  // forecast forever with nothing on screen to explain the gap.
  const manualLabelByKey = new Map(allManualRecurring.map((mr) => [mr.payee_key, mr.payee_raw]));
  const acctLabelById = new Map(allEligible.map((a) => [a.id, a.custom_name ?? a.name]));
  const hiddenItems: CfHiddenAccount[] = [...excludedItems]
    .flatMap((key): CfHiddenAccount[] => {
      const [prefix, acctId, ...rest] = key.split("|");
      if (prefix !== "cf" && prefix !== "cf_auto") return [];
      // Business/legacy keys use an account *name* here — they belong to the
      // other side's page, so only keep keys pointing at an account we render.
      const acctLabel = acctLabelById.get(acctId ?? "");
      if (!acctLabel || rest.length === 0) return [];
      const payeeKey = rest.join("|");
      return [{
        exclusionKey: key,
        name: titleCase(manualLabelByKey.get(payeeKey) ?? payeeKey),
        kind: "item",
        sub: acctLabel,
      }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const acctOptions: CfAcctOption[] = accounts.map((a) => ({
    path: a.id,
    label: a.custom_name ?? a.name,
    type: cfTypeOf(a),
  }));

  // Transfer targets: every depository/credit/loan account the user can see —
  // including term loans (mortgage, auto, personal, student) that `allEligible`
  // drops for the forecast, since they carry no running balance to project but
  // are still valid transfer endpoints.
  const transferAcctOptions: CfTransferAcctOption[] = rawAccts
    .filter((a) => a.type === "depository" || a.type === "credit" || a.type === "loan")
    .filter(isOwnerScopeEligible)
    .filter((a) => !excludedAcctIds.has(a.id))
    .map((a) => ({
      path: a.id,
      label: a.custom_name ?? a.name,
      isCreditCard: a.type === "credit",
    }));

  // How current the numbers on this page actually are. NOT plaid_items.
  // last_synced_at — that only says when we last asked Plaid, and it bumps even
  // when Plaid returns the same day-old snapshot (which is how the header read
  // "Synced 7m ago" over a balance missing that afternoon's holds).
  // `last_updated` is stamped whenever a sync brings data back, and we take the
  // OLDEST account so one stale bank can't hide behind the fresh ones. Manual
  // accounts (plaid_account_id "manual:…" — Cash on Hand, Pension, Rental
  // Property, etc.) have no bank to sync and only move on a hand edit, so they
  // sit out here too (Business already does this — see plaidUpdatedByMask).
  // Without this, one manually-entered balance last touched months ago pins
  // the badge to that date forever, even with every real bank synced today.
  let dataAsOf: string | null = null;
  for (const a of accounts) {
    if (a.plaid_account_id?.startsWith("manual:")) continue;
    const ts = a.last_updated ?? null;
    if (ts && (!dataAsOf || ts < dataAsOf)) dataAsOf = ts;
  }

  if (accounts.length === 0 && hiddenAccounts.length === 0 && allTxs.length === 0) {
    return { kind: "empty" };
  }

  // For each manual recurring item without an explicit account assignment,
  // infer one: prefer the account that historically posts that payee most
  // often; fall back to the largest depository (primary checking). Without
  // this, items defined on /personal/recurring (Venmo rent, Berkshire
  // mortgage, etc.) never feed into the cash flow projection because no
  // account claims them.
  function resolveAccountId(mr: ManualRow, visibleAccts: PlaidAcct[], txs: typeof allTxs): string | null {
    const assigned = assignmentMap.get(mr.payee_key);
    if (assigned) {
      if (visibleAccts.some((a) => a.id === assigned)) return assigned;
      // Target account exists but is deliberately hidden — suppress this item
      // instead of falling back to the checking account. Without this, interest
      // charges for a hidden credit card bleed onto the checking section.
      if (allEligible.some((a) => a.id === assigned)) return null;
    }
    // User explicitly tagged an account in the recurring edit modal — honour it.
    if (mr.account) {
      // Strip trailing "••••XXXX" mask so "Barclays Mastercard® ••••1445" matches
      // custom_name "Barclays Mastercard®" without needing an exact stored string.
      const accountNoMask = mr.account.replace(/\s*[•·]+\d{4}\s*$/, "").trim();
      const explicit = visibleAccts.find((a) => {
        const dispName = a.custom_name ?? a.name;
        return dispName === mr.account || a.name === mr.account ||
               dispName === accountNoMask || a.name === accountNoMask;
      });
      if (explicit) return explicit.id;
      // The named account exists but isn't on screen in this tab — either the
      // user hid it, or it belongs to another person (Lennon Court, Joint).
      // Suppress the item instead of falling through to the payee-history
      // guess. Without this, the $200 Comerica slice tagged "Lennon Court
      // 7793" matched the Comerica payroll rows on 5788 and projected there,
      // inventing income on an account it never lands in.
      const knownElsewhere = rawAccts.find((a) => {
        const dispName = a.custom_name ?? a.name;
        return dispName === mr.account || a.name === mr.account ||
               dispName === accountNoMask || a.name === accountNoMask;
      });
      if (knownElsewhere) return null;
    }
    // An `lc|` item is Lennon Court's by definition, so every guess below may
    // only land it on an LC-owned account. Without this, LC's Venmo rent (no
    // account set) followed the payee-history count — and Chris's own small
    // Venmo cashouts on 5788 outnumber the monthly rent deposits on 7793, so
    // the rent projected (and showed "Late") on Personal 5788.
    if (mr.payee_key.startsWith("lc|")) {
      visibleAccts = visibleAccts.filter((a) => a.owner === "lennon");
    }
    // Interest charges belong on the issuing card, not on the primary checking
    // account. Extract the institution name from payees like "Barclays Interest
    // (Balance Transfer)" or "Citibank Interest" and match against credit card
    // account names. Fall through only if no card name matches.
    if (/interest/i.test(mr.payee_raw)) {
      const instMatch = mr.payee_raw.match(/^([A-Za-z ]+?)\s+interest/i);
      if (instMatch) {
        const instName = instMatch[1].trim().toLowerCase();
        const card = visibleAccts.find(
          (a) => isCardLike(a) && (a.custom_name ?? a.name).toLowerCase().includes(instName),
        );
        if (card) return card.id;
      }
    }
    const target = normalizePayee(mr.payee_raw);
    if (target) {
      const acctCounts = new Map<string, number>();
      for (const tx of txs) {
        const txNorm = normPayee(tx.payee);
        if (!txNorm) continue;
        const match = txNorm === target || txNorm.includes(target) || target.includes(txNorm);
        if (!match) continue;
        const acct = visibleAccts.find((a) => a.name === tx.account);
        if (!acct) continue;
        acctCounts.set(acct.id, (acctCounts.get(acct.id) ?? 0) + 1);
      }
      let bestId: string | null = null;
      let bestCount = 0;
      for (const [id, count] of acctCounts) {
        if (count > bestCount) { bestId = id; bestCount = count; }
      }
      if (bestId) return bestId;
    }
    // Fallback: largest depository (the primary checking is where unassigned
    // recurring will most likely draw from / land in).
    const fallback = visibleAccts
      .filter((a) => a.type === "depository")
      .sort((a, b) => (b.current_balance ?? 0) - (a.current_balance ?? 0))[0];
    return fallback?.id ?? null;
  }

  // The answer depends only on the item (accounts and history are fixed for the
  // render), so work it out once per item rather than once per item per account.
  const resolvedAccountCache = new Map<ManualRow, string | null>();
  const resolvedAccountFor = (mr: ManualRow): string | null => {
    if (!resolvedAccountCache.has(mr)) resolvedAccountCache.set(mr, resolveAccountId(mr, accounts, allTxs));
    return resolvedAccountCache.get(mr)!;
  };

  const today = todayLocalISO();
  const DAYS = 90;
  const endDate = addDays(today, DAYS);

  // ── "Did it go through?" matching against real postings ────────────────────
  // Only surface a miss if its expected date is within the last LOOKBACK_DAYS —
  // older items are assumed cleared/stale, not perpetually past due. Mirrors the
  // Business engine, which checks business_bank_feed instead.
  const LOOKBACK_DAYS = 12;
  const pastDueFloor = addDays(today, -LOOKBACK_DAYS);
  // A real posting, once used to satisfy an expected item, can't satisfy
  // another. Shared across accounts, same as Business.
  const usedTxKeys = new Set<string>();

  const accountProjections: CfAcctProjection[] = [];

  // Recurring-page hides ("<payee>|<sign>|<cadence>") suppress rows here too
  // (see the projection loop below), but that page has no restore UI of its
  // own. Collect every id the forecast actually knows about so the hidden ones
  // can be offered back under Arrange instead of vanishing for good.
  const recurringLabelById = new Map<string, string>();

  for (const acct of accounts) {
    const isCard = isCardLike(acct);
    const isLoc = isLineOfCredit(acct);
    // Business convention: a card's "balance" is the amount OWED (positive).
    // Personal Plaid rows store the same thing in current_balance.
    const owed = Math.abs(acct.current_balance ?? 0);
    const creditLimit = acct.credit_limit != null && acct.credit_limit > 0 ? acct.credit_limit : undefined;
    // Cards: trust Plaid's available_balance — it nets pending charges the
    // posted balance hasn't caught up with. LOCs: don't. Both KeyBank 3503 and
    // PenFed 6774 report an available_balance that can't be reconciled with
    // limit − drawn (as of 08/2026: $167.79 against a $14,500 limit with $54
    // drawn), so a credit line derives its headroom from the limit, which is a
    // fixed contractual number.
    const useReportedAvailable = !isLoc && acct.available_balance != null;
    // Only estimate available credit when the account has a real limit (charge
    // cards report limit 0/null — estimating there produces a nonsense
    // negative "available").
    const balanceEstimated = isCard && !useReportedAvailable && creditLimit != null;
    const availableBalance = isCard
      ? (useReportedAvailable
          ? acct.available_balance!
          : (creditLimit != null ? creditLimit - owed : undefined))
      : undefined;
    const balance = isCard
      ? owed
      : (acct.available_balance ?? acct.current_balance ?? 0);

    const acctTxs = allTxs.filter((t) =>
      t.plaid_account_id === acct.id || t.account === acct.name
    );
    // What the "did it go through?" check searches: this account's normal
    // postings first, then its excluded ones (transfer legs; see
    // buildExcludedRecentQuery). Only the check uses these. Recurring
    // detection and anchoring stay on the normal rows.
    const acctMatchTxs = [
      ...acctTxs,
      ...excludedRecent.filter((t) => t.plaid_account_id === acct.id || t.account === acct.name),
    ];

    // True when a real posting on this account matches an expected occurrence in
    // direction, amount, and date ([expectedDate − 3d, today]). Consumes the
    // matched row so it can't satisfy a second expectation.
    //
    // Amount alone only counts within a tight band (±8%/$5). Wider than that, a
    // posting only "clears" the expectation when its payee actually names it
    // (feedNameMatches) — so a paycheck that lands lighter than the number typed
    // into Recurring (a bonus/OT/withholding swing) still gets recognized as
    // "already came through" instead of sitting in Past Due forever, without
    // letting an unrelated same-week posting silently swallow a real bill.
    const matchedInHistory = (
      signedAmount: number,
      expectedDate: string,
      payees: (string | null | undefined)[] = [],
    ): boolean => {
      if (signedAmount === 0) return false;
      const absExp = Math.abs(signedAmount);
      const from = addDays(expectedDate, -3);
      const band = Math.max(absExp * 0.08, 5);
      const wideBand = Math.max(absExp * 0.3, 25);
      const hitIdx = acctMatchTxs.findIndex((t, idx) => {
        if (usedTxKeys.has(`${acct.id}|${idx}`)) return false;
        if (signedAmount > 0 ? t.amount <= 0 : t.amount >= 0) return false;
        if (t.date < from || t.date > today) return false;
        const diff = Math.abs(Math.abs(t.amount) - absExp);
        if (diff <= band) return true;
        return diff <= wideBand && feedNameMatches(payees, t.payee);
      });
      if (hitIdx === -1) return false;
      usedTxKeys.add(`${acct.id}|${hitIdx}`);
      return true;
    };

    const forecastByDate = new Map<string, CfTxItem[]>();
    const addItem = (date: string, item: CfTxItem) => {
      const arr = forecastByDate.get(date) ?? [];
      arr.push(item);
      forecastByDate.set(date, arr);
    };

    const pastDueByDate = new Map<string, CfTxItem[]>();
    const addPastDue = (date: string, item: Omit<CfTxItem, "pastDue" | "expectedDate" | "dueToday">) => {
      const arr = pastDueByDate.get(date) ?? [];
      // Dated today = due today, not late — it renders in its own neutral group
      // rather than the amber "Past due" one (see CfTxItem.dueToday).
      arr.push({ ...item, pastDue: date < today, dueToday: date === today, expectedDate: date });
      pastDueByDate.set(date, arr);
    };

    // ── Items to project on this account ──────────────────────────────────────
    // Manual entries claimed by this account, plus anything auto-detected from
    // its own history. Business projects auto-detected items too — before this
    // they were only offered as "suggestions" on Personal and never forecast.
    type ProjRow = {
      payeeRaw: string;
      /** cashflow_item_assignments / manual_recurring key. */
      payeeKey: string;
      amount: number;
      cadence: string;
      category: string | null;
      /** Auto-detected rows have no manual_recurring row behind them. */
      auto: boolean;
      /**
       * The row's own manual_recurring.payee_key — what a delete targets.
       * Null on auto-detected rows: there's nothing stored to delete, and the
       * same bank history would re-detect it on the next render.
       */
      manualKey: string | null;
      /** Recurring-page id (`payee|sign|cadence`) so a hide there hides here. */
      recurringId: string;
    };

    const manualForAcct = allManualRecurring.filter(
      (mr) => resolvedAccountFor(mr) === acct.id
    );

    const projRows: ProjRow[] = manualForAcct.map((mr) => {
      const amount = Number(mr.amount);
      const sign = amount >= 0 ? 1 : -1;
      const baseKey = (mr.payee_key as string).replace(/^(?:lc|joint)\|/, "");
      return {
        payeeRaw: mr.payee_raw,
        payeeKey: mr.payee_key,
        amount,
        cadence: mr.cadence,
        category: mr.category ?? null,
        auto: false,
        manualKey: mr.payee_key,
        recurringId: `${normalizePayee(baseKey)}|${sign}|${mr.cadence}`,
      };
    });

    if (acctTxs.length >= 5) {
      const cfTxs: CashflowTx[] = acctTxs.map((t) => ({
        date: t.date,
        payee: t.payee ?? "",
        category: t.category && t.category !== "NA" ? t.category : null,
        amount: t.amount,
      }));
      const manualPayeeKeys = new Set(manualForAcct.map((m) => m.payee_key as string));
      // detectRecurring() reports the NORMALIZED payee ("comerica mgmt"), so
      // every shape a manual row can carry has to be normalized before the
      // comparison. `payee_raw` is the user's label ("Comerica Payroll") and
      // `payee_key` is usually the raw bank string ("COMERICA MGMT CO
      // DES:PAYROLL ID:…") — neither matches on its own, so without
      // normalizing the key the same paycheck projects twice: once as the
      // manual row and once as the auto-detected one.
      const manualPayeeNorms = new Set(
        manualForAcct.flatMap((m) => [
          normalizePayee(m.payee_raw),
          normalizePayee((m.payee_key as string).replace(/^(?:lc|joint|biz)\|/, "")),
        ])
      );
      for (const r of detectRecurring(cfTxs, { lookbackDays: 365, referenceDate: today })) {
        if (manualPayeeKeys.has(r.payee)) continue;
        if (manualPayeeNorms.has(normalizePayee(r.payee))) continue;
        if (isInterestCharge(r.payee)) continue; // interest is folded into payments
        projRows.push({
          payeeRaw: r.payee,
          payeeKey: normalizePayee(r.payee),
          amount: r.amount,
          cadence: r.cadence,
          category: r.category,
          auto: true,
          manualKey: null,
          recurringId: r.id,
        });
      }
    }

    for (const row of projRows) {
      recurringLabelById.set(row.recurringId, row.payeeRaw);
      // Exclusion keys, in the three shapes the app writes them.
      const itemKey = `cf|${acct.id}|${row.payeeKey}`;
      const autoKey = `cf_auto|${acct.id}|${row.payeeRaw}`;
      if (excludedItems.has(itemKey) || excludedItems.has(row.recurringId)) continue;
      if (row.auto && excludedItems.has(autoKey)) continue;

      // Auto-detected rows are dismissed under the legacy `cf_auto|` key so the
      // suggestion-dismissals users already made keep working.
      const recurringKey = row.auto ? autoKey : itemKey;
      // Instance overrides for manual items have always been keyed by the bare
      // payee_key — keep that so existing per-row edits survive this rewrite.
      const overrideKey = row.auto ? itemKey : row.payeeKey;
      const occOverrides = instanceOverrides.get(overrideKey);

      const rawAmt = row.amount;
      // A Bill Pay one-month amount for the month this occurrence falls in,
      // re-signed to the recurring row's direction (bills are stored positive).
      const billMonths = billMonthAmounts.get(row.payeeKey);
      const billAmtFor = (iso: string): number | undefined => {
        const v = billMonths?.get(iso.slice(0, 7));
        return v === undefined ? undefined : (rawAmt < 0 ? -v : v);
      };
      // Card: an expense (negative) flips positive — a charge increases what's owed.
      const flip = isCard ? -1 : 1;
      const label = titleCase(row.payeeRaw);

      const editBase = {
        recurringKey,
        overrideKey,
        payeeKey: row.payeeKey,
        cadence: row.cadence,
        nextDateKey: row.recurringId,
        payeeRaw: row.payeeRaw,
        manualKey: row.manualKey ?? undefined,
        // Auto-detected rows are found in this account's own history, so a
        // saved move can't take them anywhere. "Match to a real transaction"
        // saves the row, and a saved row moves.
        moveBlockedHint: row.auto ? "Match it to a real transaction first, then move it" : undefined,
      } as const;

      // ── One-time entries (category = "oneoff:YYYY-MM-DD") ──────────────────
      const oneOffDate = row.category?.startsWith("oneoff:") ? row.category.slice(7) : null;
      if (oneOffDate) {
        const ov = occOverrides?.get(oneOffDate);
        if (ov?.skipped) continue;
        const effRaw = ov?.amount ?? billAmtFor(oneOffDate) ?? rawAmt;
        const placeDate = ov?.newDate ?? oneOffDate;
        const oneOffItem = {
          ...editBase,
          label,
          amount: effRaw * flip,
          occDate: oneOffDate,
          editRaw: effRaw,
          hasOverride: !!ov,
          oneOff: true,
        };
        if (placeDate > today && placeDate <= endDate) {
          addItem(placeDate, oneOffItem);
        } else if (placeDate <= today && placeDate >= pastDueFloor) {
          // Dated today (the dialog's default) or in the last few days: it hasn't
          // been seen clearing yet, so it belongs in the "Due today / Past due"
          // group above the forecast. Previously these were silently dropped and
          // the entry looked like it never saved.
          //
          // …but only until the feed shows it landed. Without this guard the row
          // kept projecting for the full 12-day window after Plaid had already
          // moved the balance, so the money was counted twice — and an "it already
          // came out" mark on top counted it a third time, in the headline balance.
          // Same guard the recurring branch below uses. (Same fix as Business.)
          if (isCard || !matchedInHistory(oneOffItem.amount, placeDate, [row.payeeRaw, row.payeeKey])) {
            addPastDue(placeDate, oneOffItem);
          }
        }
        continue; // Don't also project as a recurring series
      }

      // Anchor the first projection on the last actual posting of this payee so
      // the result is lastPosting + one period, not today + one period. Without
      // this a biweekly item last paid June 18 shows July 8 (today + 14) instead
      // of July 2. Falls back to today when no matching transaction exists.
      const payeeNorm = normalizePayee(row.payeeRaw);
      // Also normalize the key — when it's a raw ACH string like "COMERICA MGMT
      // CO DES:PAYROLL ID:…" normalizePayee strips the variable addenda to
      // "comerica mgmt", which matches the real transaction payee; payee_raw
      // ("Comerica Payroll") normalises to something that would miss entirely.
      const payeeKeyNorm = normalizePayee(row.payeeKey.replace(/^(?:lc|joint)\|/, ""));
      const txMatches = (tn: string) => {
        if (payeeNorm && (tn === payeeNorm || tn.includes(payeeNorm) || payeeNorm.includes(tn))) return true;
        if (payeeKeyNorm && payeeKeyNorm !== payeeNorm &&
            (tn === payeeKeyNorm || tn.includes(payeeKeyNorm) || payeeKeyNorm.includes(tn))) return true;
        return false;
      };
      // Only same-direction postings can be this item (a Zelle FROM the landlord
      // isn't rent). Among those, prefer ones near the expected amount: one payee
      // often carries both the bill and small one-offs — rent to Hector plus a
      // $50 "dog food" Zelle — and anchoring on the latest of ANY of them moved
      // November's rent to the 12th, so the real Nov 3 payment fell outside the
      // "did it clear?" window and the row sat in Waiting to clear. Falls back to
      // any same-direction posting when nothing near the amount landed in the
      // last three periods (card payments etc. vary every month).
      const payeePostings = (payeeNorm || payeeKeyNorm)
        ? acctTxs.filter((t) =>
            !!t.payee &&
            (rawAmt < 0 ? t.amount < 0 : t.amount > 0) &&
            txMatches(normPayee(t.payee)))
        : [];
      const absRaw = Math.abs(rawAmt);
      const nearBand = Math.max(absRaw * 0.3, 25);
      const recentFloor = stepCadenceBack(stepCadenceBack(stepCadenceBack(today, row.cadence), row.cadence), row.cadence);
      const nearAmount = payeePostings.filter((t) =>
        t.date >= recentFloor && Math.abs(Math.abs(t.amount) - absRaw) <= nearBand);
      const lastPosted = (nearAmount.length > 0 ? nearAmount : payeePostings)
        .map((t) => t.date)
        .sort()
        .at(-1);
      const anchor = lastPosted
        ? stepCadence(lastPosted, row.cadence)
        : stepCadence(today, row.cadence);
      const override = nextDateOverrides.get(row.recurringId);
      // A Due/Planned override is only useful for a cycle that HASN'T happened
      // yet. Once a real posting lands on or after the override's date, the
      // override was a guess for that same cycle and is now stale — anchoring
      // on it instead of the real posting drags the "was this already paid"
      // check (below, via matchedInHistory) back to a date outside its 12-day
      // lookback window, so a bill that already cleared never gets checked and
      // just keeps re-projecting at the old guessed date. Prefer reality.
      const overrideStale = override != null && lastPosted != null && override <= lastPosted;
      let d = (override && !overrideStale) ? override : anchor;
      while (d <= today) d = stepCadence(d, row.cadence);

      // Past due: the on-phase occurrence just before the first future one. If
      // it landed inside the lookback window and never posted, flag it as late.
      // Bank accounts only — a card charge can't be confirmed the same way.
      //
      // Only when the schedule is actually known: a user-set due date, a real
      // last posting to phase from, or a monthly item. For other cadences with
      // no anchor the date is a guess (today + one period), and stepping back
      // would land on today and falsely read "due today".
      if (!isCard && (override || lastPosted || row.cadence === "monthly")) {
        const prev = stepCadenceBack(d, row.cadence);
        const prevOv = occOverrides?.get(prev);
        if (!prevOv?.skipped && prev >= pastDueFloor && prev <= today) {
          const prevEffRaw = prevOv?.amount ?? billAmtFor(prev) ?? rawAmt;
          const prevAmt = prevEffRaw * flip;
          // A moved occurrence keeps `prev` as its override key but has to RENDER
          // on the day the user picked — including forward, out of "past due" and
          // into the forecast. Without this the row snapped back every render and
          // the date edit looked like it never saved. (Same fix as Business.)
          const prevPlace = prevOv?.newDate ?? prev;
          const prevItem = {
            ...editBase,
            label,
            amount: prevAmt,
            occDate: prev,
            editRaw: prevEffRaw,
            hasOverride: !!prevOv,
          };
          if (prevPlace > today) {
            if (prevPlace <= endDate) addItem(prevPlace, prevItem);
          } else if (!matchedInHistory(prevAmt, prevPlace, [row.payeeRaw, row.payeeKey])) {
            addPastDue(prevPlace, prevItem);
          }
        }
      }

      let s = 0;
      while (d <= endDate && s++ < 500) {
        const ov = occOverrides?.get(d);
        if (ov?.skipped) { d = stepCadence(d, row.cadence); continue; }
        const effRaw = ov?.amount ?? billAmtFor(d) ?? rawAmt;
        const placeDate = ov?.newDate ?? d;
        if (placeDate > today && placeDate <= endDate) {
          addItem(placeDate, {
            ...editBase,
            label,
            amount: effRaw * flip,
            occDate: d,
            editRaw: effRaw,
            hasOverride: !!ov,
          });
        }
        d = stepCadence(d, row.cadence);
      }
    }

    // Rows the user marked "it already came out": the money has left the bank,
    // the synced balance just doesn't know yet. Fold those into TODAY'S balance
    // and stop subtracting them ahead of it — same end state, honest header.
    const alreadyOutNet = markAlreadyOut(pastDueByDate, alreadyOut);
    // Late rows the bank balance already includes (bank ahead of its feed).
    // Banks only: card balances move on charges and payments alike.
    if (!isCard && acct.plaid_account_id) {
      markBankCleared(pastDueByDate, feedBaseline.get(acct.plaid_account_id), acct.current_balance);
    }
    const todayBalance = Math.round((balance + alreadyOutNet) * 100) / 100;

    // Past-due entries first, with a running balance from today's actual
    // balance. The late money still moves, so it becomes the baseline the
    // forward projection starts from.
    const pastDue: CfDayEntry[] = [];
    {
      let bal = todayBalance;
      for (const date of [...pastDueByDate.keys()].sort()) {
        const items = pastDueByDate.get(date)!;
        const net = items.reduce((s, x) => s + (x.alreadyOut ? 0 : x.amount), 0);
        bal = Math.round((bal + net) * 100) / 100;
        pastDue.push({ date, items, endingBalance: bal });
      }
    }
    const baseBalance = pastDue.length > 0 ? pastDue[pastDue.length - 1].endingBalance : todayBalance;

    // Day entries with running balance.
    const days: CfDayEntry[] = [];
    {
      let bal = baseBalance;
      let cursor = addDays(today, 1);
      while (cursor <= endDate) {
        const items = forecastByDate.get(cursor);
        if (items?.length) {
          bal = Math.round((bal + items.reduce((s, x) => s + x.amount, 0)) * 100) / 100;
          days.push({ date: cursor, items, endingBalance: bal });
        }
        cursor = addDays(cursor, 1);
      }
    }

    const monthMap = new Map<string, CfMonthGroup>();
    for (const day of days) {
      const key = day.date.slice(0, 7);
      if (!monthMap.has(key)) {
        const [y, m] = key.split("-").map(Number);
        const label = new Date(y, (m ?? 1) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
        monthMap.set(key, { key, label, days: [], goesNegative: false });
      }
      const g = monthMap.get(key)!;
      g.days.push(day);
      if (day.endingBalance < 0) g.goesNegative = true;
    }

    const months = [...monthMap.values()];
    const overallNegative = !isCard && days.some((day) => day.endingBalance < 0);
    const firstNegativeDate = overallNegative ? days.find((day) => day.endingBalance < 0)?.date : undefined;

    accountProjections.push({
      path: acct.id,
      name: acct.custom_name ?? acct.name,
      type: cfTypeOf(acct),
      mask: acct.mask,
      subtype: acct.subtype,
      balance: todayBalance,
      creditLimit,
      availableBalance,
      balanceEstimated,
      months,
      pastDue,
      hasActivity: days.length > 0 || pastDue.length > 0,
      overallNegative,
      firstNegativeDate,
    });
  }

  // Banks first, then cards, then credit lines; biggest balance first within
  // each group — same ordering the Business page uses. Ranked rather than
  // compared pairwise so the three-way ordering stays consistent.
  const typeRank = (t: CfAcctProjection["type"]) => (t === "bank" ? 0 : t === "credit_card" ? 1 : 2);
  const hiddenRecurring: CfHiddenAccount[] = [...excludedItems]
    .filter((key) => recurringLabelById.has(key))
    .map((key) => ({
      exclusionKey: key,
      name: titleCase(recurringLabelById.get(key)!),
      kind: "item" as const,
      sub: "Hidden on Recurring",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  accountProjections.sort((a, b) => {
    if (a.type !== b.type) return typeRank(a.type) - typeRank(b.type);
    return Math.abs(b.balance) - Math.abs(a.balance);
  });

  return {
    kind: "ok",
    effectivePerson,
    accountProjections,
    acctOptions,
    transferAcctOptions,
    hiddenAccounts: [...hiddenAccounts, ...hiddenItems, ...hiddenRecurring],
    dataAsOf,
  };
}

// ─── Main page ────────────────────────────────────────────────────────────────

// Built per request, not once at module load: the two actions that can CREATE a
// manual_recurring row need this tab's person bound in, or the row they write
// lands under a key this tab filters out and the edit reads as a no-op.
function personalCfActions(scope: PersonalScope): CfActions {
  return {
    side: "personal",
    recurringHref: "/personal/recurring",
    nearbyTxEndpoint: "/api/personal/cashflow/nearby-txs",
    dismissEntry: dismissCashflowEntry,
    restoreAccount: restoreCashflowAccount,
    assignItem: assignCashflowItem,
    clearAssignment: clearCashflowAssignment,
    matchAmount: matchCashflowAmountFor.bind(null, scope),
    setSeriesAmount: updatePersonalRecurringAmountFor.bind(null, scope),
    deleteEntry: deletePersonalEntry,
  };
}

export default async function PersonalCashflowPage() {
  const data = await buildPersonalCashflowData();
  if (data.kind === "jamie") return <JamieEmptyState />;
  if (data.kind === "empty") return <EmptyState />;
  const { effectivePerson, accountProjections, acctOptions, transferAcctOptions, hiddenAccounts, dataAsOf } = data;
  const scope: PersonalScope =
    effectivePerson === "lennon" ? "lc" : effectivePerson === "joint" ? "joint" : "personal";

  // Drag-to-reorder layout is per person — each tab shows a different set of
  // accounts, so one shared slot would keep clobbering the others.
  const layoutKey = `cf-accts-personal-${effectivePerson}`;
  const { order: accountOrder } = await getDashboardLayout(layoutKey);

  return (
    <CashflowShell
      layoutKey={layoutKey}
      initialAccountOrder={accountOrder}
      accountProjections={accountProjections}
      acctOptions={acctOptions}
      transferAcctOptions={transferAcctOptions}
      hiddenAccounts={hiddenAccounts}
      actions={personalCfActions(scope)}
      defaultPath={accountProjections.find((a) => a.type === "bank")?.path}
      createEntry={createPersonalOneOffEntryFor.bind(null, scope)}
      createTransfer={createPersonalTransferFor.bind(null, scope)}
      searchEndpoint="/api/personal/cashflow/search-txs"
      badge={PERSON_LABELS[effectivePerson] ?? effectivePerson}
      headerExtras={<SyncButton dataAsOf={dataAsOf} />}
    />
  );
}

// ─── Empty states ─────────────────────────────────────────────────────────────

function JamieEmptyState() {
  return (
    <div>
      <div className="px-6 py-4 border-b border-border">
        <h1 className="text-xl font-bold text-foreground">Cash Flow</h1>
      </div>
      <div className="p-6">
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
          <p className="text-sm font-semibold text-foreground">No accounts connected</p>
          <p className="text-xs text-muted mt-1">Jamie&rsquo;s transactions aren&rsquo;t tracked here.</p>
        </div>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="p-6">
      <div className="bg-card rounded-xl border border-border p-8 text-center">
        <h2 className="text-lg font-bold text-foreground mb-1">No transactions yet</h2>
        <p className="text-sm text-muted">Upload transaction history to see your cash flow projection.</p>
      </div>
    </div>
  );
}
