/**
 * Feeds `scanBillChanges` (lib/bill-change-scan.ts) from the database.
 *
 * Every query names the user explicitly, so the same loader works from a page
 * (user client, RLS) and from the daily cron (service client, no RLS).
 *
 * Read-only. The only writes are the Yes / No actions in
 * app/bills/bill-scan-actions.ts.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { normalizePayee } from "@/lib/cashflow";
import { normalizeAccountName } from "@/lib/bill-ledger-match";
import type { NewNotification } from "@/lib/notifications";
import {
  BILL_SCAN_DISMISS_PREFIX,
  SCAN_MONTHS,
  scanBillChanges,
  sortSuggestions,
  type BillSuggestion,
  type ScanBill,
  type ScanInput,
  type ScanLedgerRow,
  type ScanPayment,
} from "@/lib/bill-change-scan";
import { rowsForSide } from "@/lib/recurring-side";

export type { BillSuggestion };

/** Personal categories that are a move between your own accounts. */
const PERSONAL_TRANSFER_RX = /\btransfer|credit card payment|card payment|owner (draw|contribution)|distribution|private loans/i;
/** Plaid's own words for the same thing on the business feed. */
const PLAID_TRANSFER_RX = /TRANSFER|CREDIT_CARD_PAYMENT/i;

type AccountRow = {
  id: string; name: string | null; custom_name: string | null;
  is_hidden: boolean | null; owner: string | null;
};

/**
 * One key per account NAME — the same rule Bill Pay's matcher uses, so a
 * re-linked card (old hidden row + new row, same name) counts as one card.
 */
function accountMaps(rows: AccountRow[]) {
  const ordered = [...rows].sort((a, b) => Number(!!a.is_hidden) - Number(!!b.is_hidden));
  const keyByName = new Map<string, string>();
  const canon = new Map<string, string>();
  const display = new Map<string, string>();
  const owner = new Map<string, string>();
  for (const a of ordered) {
    const names = [a.custom_name, a.name].map(normalizeAccountName).filter(Boolean);
    const key = names.map((n) => keyByName.get(n)).find(Boolean) ?? a.id;
    canon.set(a.id, key);
    for (const n of names) if (!keyByName.has(n)) keyByName.set(n, key);
    // The visible row names the key — it's what "Paid from" offers.
    if (!display.has(key)) {
      const shown = a.custom_name?.trim() || a.name?.trim();
      if (shown) display.set(key, shown);
    }
    if (a.owner && !owner.has(key)) owner.set(key, a.owner);
  }
  return { keyByName, canon, display, owner };
}

function isoMonthStart(today: string, back: number): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) - back;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}-01`;
}

/**
 * Every suggestion for one side of Bill Pay, sorted for display. Never
 * throws: a scan that can't run returns nothing rather than breaking the page.
 */
export async function loadBillSuggestions(
  supabase: SupabaseClient,
  userId: string,
  scope: "personal" | "business",
  today: string,
): Promise<BillSuggestion[]> {
  try {
    return sortSuggestions(scanBillChanges(await loadBillScanInput(supabase, userId, scope, today)));
  } catch (err) {
    console.error("[bill-change-scan]", err);
    return [];
  }
}

/** Everything the scan reads, for one side. Throws on a failed bills read. */
export async function loadBillScanInput(
  supabase: SupabaseClient,
  userId: string,
  scope: "personal" | "business",
  today: string,
): Promise<ScanInput> {
  // A week before the oldest month's first day: early postings for it count.
  const from = isoMonthStart(today, SCAN_MONTHS);

  const [billsRes, acctRes, overridesRes, exclRes] = await Promise.all([
    supabase
      .from("recurring_bills")
      .select("id, scope, payee_name, amount, due_day_of_month, autopay, pay_from_account, source_recurring_key, active, created_at")
      .eq("user_id", userId),
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, is_hidden, owner")
      .eq("user_id", userId),
    supabase
      .from("cashflow_instance_overrides")
      .select("item_key")
      .eq("user_id", userId)
      .like("item_key", `${BILL_SCAN_DISMISS_PREFIX}%`),
    supabase.from("recurring_exclusions").select("recurring_key").eq("user_id", userId),
  ]);
  if (billsRes.error) throw billsRes.error;

  const toBill = (b: Record<string, unknown>): ScanBill => ({
    id: String(b.id),
    scope: b.scope === "business" ? "business" : "personal",
    payee_name: String(b.payee_name ?? ""),
    amount: Math.abs(Number(b.amount) || 0),
    due_day_of_month: Number(b.due_day_of_month) || 1,
    autopay: !!b.autopay,
    pay_from_account: (b.pay_from_account as string | null) ?? null,
    source_recurring_key: (b.source_recurring_key as string | null) ?? null,
    active: b.active !== false,
    created_on: typeof b.created_at === "string" ? b.created_at.slice(0, 10) : null,
  });
  const allBills = (billsRes.data ?? []).map((b) => toBill(b as Record<string, unknown>));
  const bills = allBills.filter((b) => b.scope === scope);
  const otherBills = allBills.filter((b) => b.scope !== scope && b.active);

  const activeIds = bills.filter((b) => b.active).map((b) => b.id);
  const payments: ScanPayment[] = [];
  if (activeIds.length > 0) {
    const { data } = await supabase
      .from("bill_payments")
      .select("bill_id, year, month, paid, payment_status, due_date")
      .eq("user_id", userId)
      .in("bill_id", activeIds)
      .gte("due_date", from);
    for (const p of data ?? []) {
      const st = p.payment_status as string | null;
      payments.push({
        bill_id: String(p.bill_id),
        year: Number(p.year),
        month: Number(p.month),
        status:
          st === "paid" || st === "submitted" || st === "skipped" || st === "unpaid"
            ? st
            : p.paid ? "paid" : "unpaid",
      });
    }
  }

  const maps = accountMaps((acctRes.data ?? []) as AccountRow[]);

  const dismissed = new Set(
    (overridesRes.data ?? [])
      .map((r) => String(r.item_key))
      .filter((k) => k.startsWith(BILL_SCAN_DISMISS_PREFIX))
      .map((k) => k.slice(BILL_SCAN_DISMISS_PREFIX.length)),
  );

  // Recurring-page dismissals look like "netflix|-1|monthly" or
  // "cf|<account>|netflix" — keep the payee part of each.
  const excludedPayees = new Set<string>();
  // Only this side's hides (lib/recurring-side.ts), with the side prefix off.
  for (const r of rowsForSide(exclRes.data, scope)) {
    const parts = String(r.recurring_key ?? "").split("|");
    if (parts.length >= 3 && /^-?1$/.test(parts[parts.length - 2]!)) {
      excludedPayees.add(normalizePayee(parts.slice(0, -2).join("|").replace(/^(biz|lc)\|/, "")));
    } else if (parts.length >= 3 && parts[0]!.startsWith("cf")) {
      excludedPayees.add(normalizePayee(parts[parts.length - 1]));
    }
  }

  const ledger = scope === "personal"
    ? await personalLedger(supabase, userId, from, today, maps)
    : await businessLedger(supabase, userId, from, today, maps);

  return {
    scope,
    today,
    bills,
    otherBills,
    payments,
    ledger,
    accountName: maps.display,
    accountKeyByName: maps.keyByName,
    accountOwner: maps.owner,
    excludedPayees,
    dismissed,
  };
}

async function personalLedger(
  supabase: SupabaseClient,
  userId: string,
  from: string,
  to: string,
  maps: ReturnType<typeof accountMaps>,
): Promise<ScanLedgerRow[]> {
  const { data } = await fetchAllRows<{
    id: string; date: string; payee: string | null; statement_name: string | null;
    amount: number; account: string | null; plaid_account_id: string | null; category: string | null;
    is_split: boolean | null; is_split_parent: boolean | null;
  }>((lo, hi) =>
    supabase
      .from("transactions")
      .select("id, date, payee, statement_name, amount, account, plaid_account_id, category, is_split, is_split_parent")
      .eq("user_id", userId)
      .eq("exclusion", false)
      // Same rule as the Bill Pay matcher: business money never counts here,
      // and the NULL-usage rows are personal.
      .or("usage.is.null,usage.neq.Business")
      .gte("date", from)
      .lte("date", to)
      .lt("amount", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(lo, hi),
  );
  return (data ?? []).map((t) => ({
    id: String(t.id),
    date: String(t.date),
    name: t.payee,
    description: t.statement_name,
    amount: Number(t.amount),
    accountKey:
      (t.plaid_account_id ? maps.canon.get(t.plaid_account_id) ?? t.plaid_account_id : null) ??
      maps.keyByName.get(normalizeAccountName(t.account)) ??
      null,
    isTransfer: PERSONAL_TRANSFER_RX.test(t.category ?? ""),
    splitParent: !!t.is_split_parent,
    splitChild: !!t.is_split && !t.is_split_parent,
  }));
}

async function businessLedger(
  supabase: SupabaseClient,
  userId: string,
  from: string,
  to: string,
  maps: ReturnType<typeof accountMaps>,
): Promise<ScanLedgerRow[]> {
  const { data } = await fetchAllRows<{
    id: string; date: string; name: string | null; merchant_name: string | null;
    amount: number; plaid_account_id: string | null; plaid_category: string | null;
  }>((lo, hi) =>
    supabase
      .from("business_bank_feed")
      .select("id, date, name, merchant_name, amount, plaid_account_id, plaid_category")
      .eq("user_id", userId)
      .neq("status", "excluded")
      .gte("date", from)
      .lte("date", to)
      .lt("amount", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(lo, hi),
  );
  return (data ?? []).map((r) => ({
    id: String(r.id),
    date: String(r.date),
    name: r.merchant_name ?? r.name,
    description: r.name,
    amount: Number(r.amount),
    accountKey: r.plaid_account_id ? maps.canon.get(r.plaid_account_id) ?? r.plaid_account_id : null,
    isTransfer: PLAID_TRANSFER_RX.test(r.plaid_category ?? ""),
  }));
}

const KIND_WORDS: Record<BillSuggestion["kind"], string> = {
  amount: "price changed",
  day: "date changed",
  account: "card or bank changed",
  stopped: "may have stopped",
  new: "new bill?",
};

function suggestionLabel(s: BillSuggestion): string {
  return `${s.kind === "new" ? s.name : s.payee}: ${KIND_WORDS[s.kind]}`;
}

/**
 * The daily bell alert for one side: "3 bill changes to confirm".
 *
 * Speaks only when something NEW turned up — every suggestion it has ever
 * announced is kept in the alert's `meta.keys`, and a day whose suggestions
 * were all announced before writes nothing. So answering two of five doesn't
 * re-alert about the other three the next morning.
 */
export async function billChangeNotifications(
  supabase: SupabaseClient,
  userId: string,
  today: string,
): Promise<NewNotification[]> {
  const out: NewNotification[] = [];
  for (const scope of ["personal", "business"] as const) {
    const list = await loadBillSuggestions(supabase, userId, scope, today);
    if (list.length === 0) continue;

    const prefix = `${scope}:bill-changes:`;
    const { data: past } = await supabase
      .from("notifications")
      .select("meta")
      .eq("user_id", userId)
      .like("dedup_key", `${prefix}%`);
    const announced = new Set<string>();
    for (const p of past ?? []) {
      const keys = (p.meta as { keys?: unknown } | null)?.keys;
      if (Array.isArray(keys)) for (const k of keys) if (typeof k === "string") announced.add(k);
    }
    if (list.every((s) => announced.has(s.key))) continue;

    const n = list.length;
    const lines = list.slice(0, 4).map(suggestionLabel);
    if (n > 4) lines.push(`and ${n - 4} more`);
    out.push({
      scope,
      kind: "bill_change",
      severity: "info",
      title: `${scope === "business" ? "Business: " : ""}${n} bill change${n === 1 ? "" : "s"} to confirm`,
      body: `${lines.join("; ")}. Open Bill Pay to say yes or no to each.`,
      link_url: scope === "business" ? "/business/bill-pay" : "/bills",
      dedup_key: `${prefix}${today}`,
      meta: { keys: list.map((s) => s.key) },
    });
  }
  return out;
}
