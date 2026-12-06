import { redirect } from "next/navigation";
import { effectiveDueDate, unpaidBillStatus } from "@/lib/bill-status";
import { cookies } from "next/headers";
import { HIDE_PAID_COOKIE } from "@/lib/bill-pay-prefs";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, ownersForPerson } from "@/lib/person";
import { BillsClient, type BillRow, type BillsActions } from "./BillsClient";
import {
  ensureMonthGenerated, fetchCategories,
  setBillStatus, setPaidDate, setBillPaymentAmount, setBillSnooze, deleteBill, reorderBills, importAllRecurringToBills,
  assignBillCategory, deleteCategory, reorderCategories,
  createBill, updateBill, createCategory, updateCategory,
} from "./actions";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";
import { autoMatchBillPayments } from "@/lib/bill-auto-match";
import { fetchUnlinkedDebts } from "@/lib/unlinked-debts";
import { loadBillSuggestions } from "@/lib/bill-change-scan-load";

export const dynamic = "force-dynamic";

const ML = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export default async function BillsPage({
  searchParams,
}: {
  searchParams: Promise<{ ym?: string; add?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // This is a server component: on Vercel the runtime clock is UTC, so plain
  // new Date() getters give the UTC day. On the last evening of a month that
  // opened Bill Pay on the NEXT month.
  const now = nowPacific();
  const sp = await searchParams;
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  if (sp.ym && /^\d{4}-\d{2}$/.test(sp.ym)) {
    const [yStr, mStr] = sp.ym.split("-");
    year = Number(yStr);
    month = Number(mStr);
  }

  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  if (isCurrentMonth) await ensureMonthGenerated(year, month, "personal");

  // Same reason as above — a UTC "today" flipped bills to Overdue a day early
  // every evening after 5pm Pacific.
  const todayIso = todayLocalISO();

  // Most of these bills are paid from an account that's already on a live feed,
  // so the ledger knows whether they went out. This ticks off the ones it's
  // sure about and returns every match so each row can show where it was found. Runs BEFORE
  // the payments are read, so the rows below already reflect it.
  //
  // New bills and changed amounts / dates / cards, read off the same feeds,
  // start alongside it: the scan only reads, and a bill the tick-off is about
  // to mark paid is one the scan sees a charge for anyway. Current month
  // only — it's about the bills, not any one month. It never throws (a failed
  // scan is just an empty list).
  const suggestionsP = isCurrentMonth
    ? loadBillSuggestions(supabase, user.id, "personal", todayIso)
    : Promise.resolve([]);
  const ledgerMatches = await autoMatchBillPayments(supabase, user.id, "personal", year, month, todayIso);

  const [categories, allSuggestions] = await Promise.all([fetchCategories(), suggestionsP]);

  // ── fetch bills — try with all post-migration columns, fall back gracefully
  let bills: Array<{
    id: string; payee_name: string; amount: number; due_day_of_month: number;
    autopay: boolean; affects_credit: boolean; notes: string | null;
    active: boolean; sort_order: number | null; pay_from_account: string | null;
    category_id: string | null;
  }> | null = null;

  {
    const { data, error } = await supabase
      .from("recurring_bills")
      .select("id, payee_name, amount, due_day_of_month, autopay, affects_credit, notes, active, sort_order, pay_from_account, category_id")
      .eq("user_id", user.id)
      .eq("active", true)
      .eq("scope", "personal")
      .order("sort_order", { ascending: true })
      .order("payee_name", { ascending: true });

    if (error?.code === "42703") {
      // scope column not yet added — fall back without it (personal bills are default)
      const { data: fallback } = await supabase
        .from("recurring_bills")
        .select("id, payee_name, amount, due_day_of_month, autopay, affects_credit, notes, active")
        .eq("user_id", user.id)
        .eq("active", true)
        .order("payee_name", { ascending: true });
      bills = (fallback ?? []).map((b) => ({ ...b, sort_order: null, pay_from_account: null, category_id: null }));
    } else {
      bills = (data ?? []).map((b) => ({
        ...b,
        pay_from_account: (b as { pay_from_account?: string | null }).pay_from_account ?? null,
        category_id: (b as { category_id?: string | null }).category_id ?? null,
      }));
    }
  }

  // ── account names for the "paid from" dropdown — every connected,
  //    non-hidden bank / card across profiles
  const { data: acctRows } = await supabase
    .from("plaid_accounts")
    .select("name, custom_name, owner")
    .eq("user_id", user.id)
    .eq("is_hidden", false);

  // Debts with no bank feed behind them (Jamie's credit-report cards) have no
  // plaid_accounts row, so without this their minimum payments could not be
  // billed to anyone — the picker had nothing to tag them with, and an
  // untagged bill defaults to Chris.
  const unlinkedDebts = await fetchUnlinkedDebts(supabase, user.id, "all");

  const accountNames = [
    ...new Set([
      ...(acctRows ?? [])
        .map((a) => (a.custom_name?.trim() || a.name?.trim() || ""))
        .filter((s): s is string => !!s),
      ...unlinkedDebts.map((d) => d.name),
    ]),
  ].sort((a, b) => a.localeCompare(b));

  // ── person → account-owner routing (mirrors the Personal transactions page).
  //   A bill's "person" is the owner of the bank it's paid from. Bills with no
  //   linked bank (or an unmatched name) default to 'chris' — the vast majority
  //   are Chris's personal bills, and any genuinely Rental/Joint bill has an
  //   explicit pay_from_account set. The person tabs then filter on that owner.
  const activePerson = await getSelectedPerson();
  const ownerSet = new Set(ownersForPerson(activePerson));
  // Map both the raw name and the custom (display) name to the account owner,
  // since pay_from_account stores whichever string the bill was tagged with.
  const nameToOwner = new Map<string, string>();
  for (const a of acctRows ?? []) {
    if (!a.owner) continue;
    const raw = a.name?.trim();
    const custom = a.custom_name?.trim();
    if (raw) nameToOwner.set(raw, a.owner);
    if (custom) nameToOwner.set(custom, a.owner);
  }
  // A real linked account always wins the name — only fill gaps from debts.
  for (const d of unlinkedDebts) {
    if (!nameToOwner.has(d.name)) nameToOwner.set(d.name, d.owner);
  }
  const ownerForBill = (payFrom: string | null): string =>
    (payFrom && nameToOwner.get(payFrom.trim())) || "chris";

  // ── fetch payments — try with payment_status/draft_date, fall back to paid boolean
  let payments: Array<{
    id: string; bill_id: string; due_date: string | null; amount: number;
    paid: boolean; paid_at: string | null; paid_amount: number | null;
    payment_status: string | null; draft_date: string | null;
    note: string | null; snoozed_until: string | null;
  }> | null = null;

  {
    const { data, error } = await supabase
      .from("bill_payments")
      .select("id, bill_id, due_date, amount, paid, paid_at, paid_amount, payment_status, draft_date, note, snoozed_until")
      .eq("user_id", user.id)
      .eq("year", year)
      .eq("month", month);

    if (error?.code === "42703") {
      // payment_status/draft_date columns not yet added
      const { data: fallback } = await supabase
        .from("bill_payments")
        .select("id, bill_id, due_date, amount, paid, paid_at")
        .eq("user_id", user.id)
        .eq("year", year)
        .eq("month", month);
      payments = (fallback ?? []).map((p) => ({ ...p, paid_amount: null, payment_status: null, draft_date: null, note: null, snoozed_until: null }));
    } else {
      payments = data ?? [];
    }
  }

  const paymentByBillId = new Map<string, NonNullable<typeof payments>[number]>();
  for (const p of payments ?? []) paymentByBillId.set(p.bill_id, p);

  const rows: BillRow[] = (bills ?? []).map((b) => {
    const p = paymentByBillId.get(b.id);
    const dueDate = p?.due_date ?? null;
    // Derive payment_status from the new column if present, otherwise from the legacy paid boolean
    const payStatus = (
      p?.payment_status === "paid" || p?.payment_status === "submitted" || p?.payment_status === "unpaid" || p?.payment_status === "skipped"
        ? p.payment_status
        : p?.paid ? "paid" : "unpaid"
    ) as BillRow["payment_status"];

    let rowStatus: BillRow["row_status"] = "upcoming";
    if (payStatus === "paid") rowStatus = "paid";
    else if (payStatus === "submitted") rowStatus = "submitted";
    else if (payStatus === "skipped") rowStatus = "skipped";
    // A snoozed bill's Due/Overdue clock runs from the snooze date instead.
    else rowStatus = unpaidBillStatus(effectiveDueDate(dueDate, p?.snoozed_until), todayIso);

    return {
      bill_id: b.id,
      payment_id: p?.id ?? null,
      payee_name: b.payee_name,
      amount: Number(p?.amount ?? b.amount) || 0,
      // The plan's amount, kept alongside so the row can say "one-time — normally
      // $90" when this month has been changed on its own.
      base_amount: Number(b.amount) || 0,
      month_note: (p?.note as string | null) ?? null,
      due_day_of_month: b.due_day_of_month,
      due_date: dueDate,
      autopay: !!b.autopay,
      affects_credit: !!b.affects_credit,
      notes: b.notes,
      pay_from_account: b.pay_from_account ?? null,
      payment_status: payStatus,
      paid_at: p?.paid_at ?? null,
      paid_amount: payStatus === "paid" && p?.paid_amount != null ? Number(p.paid_amount) : null,
      draft_date: p?.draft_date ?? null,
      snoozed_until: p?.snoozed_until ?? null,
      row_status: rowStatus,
      sort_order: b.sort_order ?? 0,
      category_id: b.category_id ?? null,
      ledger_match: ledgerMatches.get(b.id) ?? null,
    };
  }).filter((r) => ownerSet.has(ownerForBill(r.pay_from_account)));

  // Same person tabs as the rows: a change to a bill shows where that bill
  // does, and a new one where the card it was charged to belongs (no owner →
  // Chris, the same default bills use).
  const visibleBillIds = new Set(rows.map((r) => r.bill_id));
  const suggestions = allSuggestions.filter((s) =>
    s.kind === "new" ? ownerSet.has(s.owner ?? "chris") : visibleBillIds.has(s.bill_id),
  );
  // Global's "Add to Bill Pay" (?add=<key>) — found in the full list, not the
  // person-tab one, so a bill on another person's card still opens.
  const openAddSuggestion =
    allSuggestions.find((s): s is Extract<typeof s, { kind: "new" }> => s.kind === "new" && s.key === sp.add) ?? null;

  const prev = month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  const prevHref = `/bills?ym=${prev.y}-${String(prev.m).padStart(2,"0")}`;
  const nextHref = `/bills?ym=${next.y}-${String(next.m).padStart(2,"0")}`;

  const totalDue   = rows.filter(r => r.payment_status !== "paid" && r.payment_status !== "skipped").reduce((s,r)=>s+r.amount, 0);
  // What really went out where it's known, the planned amount where it isn't.
  const totalPaid  = rows.filter(r => r.payment_status === "paid").reduce((s,r)=>s+(r.paid_amount ?? r.amount), 0);
  const paidCount  = rows.filter(r => r.payment_status === "paid").length;
  const overdueCount = rows.filter(r => r.row_status === "overdue").length;
  const creditReportUnpaid = rows.filter(r => r.affects_credit && r.payment_status !== "paid").length;

  const actions: BillsActions = {
    setBillStatus,
    setPaidDate,
    setBillPaymentAmount,
    setBillSnooze,
    deleteBill,
    reorderBills,
    importAllRecurringToBills,
    assignBillCategory,
    deleteCategory,
    reorderCategories,
    createBill,
    updateBill,
    createCategory,
    updateCategory,
  };

  return (
    <BillsClient
      initialHidePaid={(await cookies()).get(HIDE_PAID_COOKIE)?.value === "1"}
      rows={rows}
      accountNames={accountNames}
      categories={categories}
      year={year}
      month={month}
      monthLabel={`${ML[month - 1]} ${year}`}
      prevHref={prevHref}
      nextHref={nextHref}
      isCurrentMonth={isCurrentMonth}
      totals={{ totalDue, totalPaid, paidCount, totalCount: rows.length, overdueCount, creditReportUnpaid }}
      actions={actions}
      basePath="/bills"
      txBasePath="/personal/transactions"
      suggestions={suggestions}
      openAddSuggestion={openAddSuggestion}
    />
  );
}
