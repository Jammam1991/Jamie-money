import { OVERDUE_AFTER_DAYS, daysPastDue } from "./bill-status";
import type { SupabaseClient } from "@supabase/supabase-js";
import { insertNotifications, type NewNotification, type NotificationSeverity } from "@/lib/notifications";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { budgetNotifications, personalBudgetUse } from "@/lib/money-alerts";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const LARGE_TX_THRESHOLD_PERSONAL = 500;
const LARGE_TX_THRESHOLD_BUSINESS = 2500;
const SPIKE_THRESHOLD_PCT = 50; // categorywise >50% MoM increase

function isoDate(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function topCategoryOfPath(path: string): string {
  return path.split(":")[0]?.trim() || path;
}

function fmt0(n: number) {
  return Math.round(n).toLocaleString("en-US");
}

function aggregateSpending(rows: Array<{ category: string | null; amount: number }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.amount >= 0) continue; // outflows only
    const cat = topCategoryOfPath(r.category ?? "Uncategorized");
    out.set(cat, (out.get(cat) ?? 0) + Math.abs(Number(r.amount) || 0));
  }
  return out;
}

function aggregateBusinessSpending(
  lines: Array<{ classification: string; account_path: string; debit: number | string; credit: number | string }>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    const amt = (Number(l.debit) || 0) - (Number(l.credit) || 0);
    if (amt <= 0) continue;
    const cat = topCategoryOfPath(l.account_path);
    out.set(cat, (out.get(cat) ?? 0) + amt);
  }
  return out;
}

export async function generateNotificationsForUser(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ generated: number; inserted: number }> {
  // California time: the server runs on UTC, so from about 4-5pm Pacific
  // new Date() was already tomorrow — a bill due tomorrow said "due today"
  // (and never alerted on the real day), and on a month's last evening its
  // summary went out before the month was over.
  const now = nowPacific();
  const y = now.getFullYear();
  const m = now.getMonth();
  const thisMonthStart = isoDate(new Date(y, m, 1));
  const thisMonthEnd = isoDate(new Date(y, m + 1, 0));
  const lastMonthStart = isoDate(new Date(y, m - 1, 1));
  const lastMonthEnd = isoDate(new Date(y, m, 0));
  const lastMonthLabel = `${MONTH_NAMES[(m + 11) % 12]} ${m === 0 ? y - 1 : y}`;
  const lastMonthKey = `${(m === 0 ? y - 1 : y)}-${String(((m + 11) % 12) + 1).padStart(2, "0")}`;

  const todayIso = isoDate(now);
  const inSevenDays = isoDate(new Date(y, m, now.getDate() + 7));
  const tomorrowIso = isoDate(new Date(y, m, now.getDate() + 1));

  const personalTxPage = (start: string, end: string) => (from: number, to: number) =>
    supabase
      .from("transactions")
      .select("id, date, payee, category, amount, exclusion")
      .eq("user_id", userId)
      .eq("is_split_parent", false)
      .gte("date", start)
      .lte("date", end)
      .order("id", { ascending: true })
      .range(from, to);

  // Every read this generator needs, in one round instead of ten. None of them
  // feeds another — the notification rules are all built from the raw rows.
  const [
    { data: prefRows },
    { data: pThis },
    { data: pLast },
    { data: bThis },
    { data: bLast },
    { data: unpaidBills },
    { data: invoices },
    { data: creditAccounts },
    { data: pendingRefunds },
  ] = await Promise.all([
    supabase.from("notification_preferences").select("kind, enabled").eq("user_id", userId),
    fetchAllRows(personalTxPage(thisMonthStart, thisMonthEnd)),
    fetchAllRows(personalTxPage(lastMonthStart, lastMonthEnd)),
    fetchAllRows((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select("transaction_id, classification, account_path, debit, credit, business_transactions!inner(date, name, id)")
        .eq("user_id", userId)
        .gte("business_transactions.date", thisMonthStart)
        .lte("business_transactions.date", thisMonthEnd)
        .in("classification", ["expense", "other_expense", "cogs"])
        .order("id", { ascending: true })
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select("classification, account_path, debit, credit, business_transactions!inner(date)")
        .eq("user_id", userId)
        .gte("business_transactions.date", lastMonthStart)
        .lte("business_transactions.date", lastMonthEnd)
        .in("classification", ["expense", "other_expense", "cogs"])
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("bill_payments")
      .select("id, due_date, amount, snoozed_until, payment_status, recurring_bills!inner(payee_name, affects_credit)")
      .eq("user_id", userId)
      .eq("paid", false)
      .lte("due_date", todayIso)
      .order("due_date", { ascending: true }),
    supabase
      .from("vendor_invoice_uploads")
      .select("id, vendor_name, amount, due_date, status")
      .eq("user_id", userId)
      .in("status", ["pending", "matched"])
      .not("due_date", "is", null)
      .lte("due_date", inSevenDays)
      .order("due_date", { ascending: true }),
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, mask, available_balance, scope")
      .eq("type", "credit")
      .eq("is_hidden", false)
      .eq("is_excluded", false)
      .not("available_balance", "is", null)
      .lt("available_balance", 500),
    supabase
      .from("refund_trackers")
      .select("id, transaction_id, expected_date, expected_amount, transactions(payee)")
      .eq("user_id", userId)
      .eq("status", "pending")
      .lte("expected_date", tomorrowIso),
  ]);

  const disabled = new Set((prefRows ?? []).filter((p) => !p.enabled).map((p) => p.kind as string));
  const on = (kind: string) => !disabled.has(kind);

  const rows: NewNotification[] = [];

  const pThisRows = (pThis ?? []).filter((t) => !t.exclusion);
  const pLastRows = (pLast ?? []).filter((t) => !t.exclusion);

  // ─── Personal: spending-spike per category ────────────────────────
  const pThisByCat = aggregateSpending(pThisRows);
  const pLastByCat = aggregateSpending(pLastRows);
  for (const [cat, thisSpend] of on("spending_spike") ? pThisByCat.entries() : []) {
    const lastSpend = pLastByCat.get(cat) ?? 0;
    if (thisSpend < 100 || lastSpend < 50) continue;
    const pct = Math.round(((thisSpend - lastSpend) / lastSpend) * 100);
    if (pct >= SPIKE_THRESHOLD_PCT) {
      rows.push({
        scope: "personal",
        kind: "spending_spike",
        severity: pct >= 100 ? "danger" : "warning",
        title: `${cat} spending up ${pct}% vs last month`,
        body: `You've spent $${fmt0(thisSpend)} on ${cat} this month, compared to $${fmt0(lastSpend)} last month.`,
        amount: thisSpend,
        link_url: "/personal/budget",
        dedup_key: `personal:spike:${cat}:${y}-${String(m + 1).padStart(2, "0")}`,
        meta: { category: cat, this_amount: thisSpend, last_amount: lastSpend, pct },
      });
    }
  }

  // ─── Personal: large transactions ────────────────────────────────
  for (const t of on("large_transaction") ? pThisRows : []) {
    if (t.amount < 0 && Math.abs(t.amount) >= LARGE_TX_THRESHOLD_PERSONAL) {
      const amt = Math.abs(t.amount);
      rows.push({
        scope: "personal",
        kind: "large_transaction",
        severity: amt >= 2000 ? "warning" : "info",
        title: `Large transaction: $${fmt0(amt)}`,
        body: `${t.payee ?? "Unknown payee"} on ${t.date}${t.category ? ` — ${t.category}` : ""}`,
        amount: amt,
        link_url: "/personal/transactions",
        dedup_key: `personal:large:${t.id}`,
        meta: { tx_id: t.id, payee: t.payee, date: t.date, category: t.category },
      });
    }
  }

  // ─── Personal: uncategorized transactions (current month) ────────
  const uncatPersonal = pThisRows.filter(
    (t) => !t.category || t.category === "" || t.category === "NA",
  ).length;
  if (on("uncategorized") && uncatPersonal >= 5) {
    rows.push({
      scope: "personal",
      kind: "uncategorized",
      severity: uncatPersonal >= 20 ? "warning" : "info",
      title: `${uncatPersonal} uncategorized transactions`,
      body: `You have ${uncatPersonal} transactions this month that need a category.`,
      link_url: "/personal/transactions?filter=uncategorized",
      dedup_key: `personal:uncat:${y}-${String(m + 1).padStart(2, "0")}`,
      meta: { count: uncatPersonal },
    });
  }

  // ─── Personal: budget threshold warnings ─────────────────────────
  // Shared with the daily money-alerts cron so both write the same alert under
  // the same dedup key. Budgets are matched to the exact category, the way the
  // Budget page does — not to the top-level group the spike rule uses above.
  if (on("budget_warning")) {
    try {
      rows.push(...budgetNotifications(await personalBudgetUse(supabase, userId, todayLocalISO()), todayLocalISO()));
    } catch {
      // A budget read failure must not cost the user every other alert.
    }
  }

  // ─── Personal: monthly summary ready (on day 1+ of new month) ────
  if (on("monthly_summary") && now.getDate() <= 7 && pLastRows.length > 0) {
    rows.push({
      scope: "personal",
      kind: "monthly_summary",
      severity: "info",
      title: `Your ${lastMonthLabel} summary is ready`,
      body: `Review last month's income, expenses, and top categories.`,
      link_url: "/personal/reports",
      dedup_key: `personal:summary:${lastMonthKey}`,
      meta: { month: lastMonthKey },
    });
  }

  type BizJoined = {
    transaction_id: string;
    classification: string;
    account_path: string;
    debit: number | string;
    credit: number | string;
    business_transactions: { date: string; name?: string | null; id?: string } | { date: string; name?: string | null; id?: string }[];
  };

  // Business: spending-spike per top-level category
  const bThisByCat = aggregateBusinessSpending((bThis ?? []) as BizJoined[]);
  const bLastByCat = aggregateBusinessSpending((bLast ?? []) as BizJoined[]);
  for (const [cat, thisSpend] of on("spending_spike") ? bThisByCat.entries() : []) {
    const lastSpend = bLastByCat.get(cat) ?? 0;
    if (thisSpend < 500 || lastSpend < 250) continue;
    const pct = Math.round(((thisSpend - lastSpend) / lastSpend) * 100);
    if (pct >= SPIKE_THRESHOLD_PCT) {
      rows.push({
        scope: "business",
        kind: "spending_spike",
        severity: pct >= 100 ? "danger" : "warning",
        title: `${cat} expenses up ${pct}% vs last month`,
        body: `Your business spent $${fmt0(thisSpend)} on ${cat} this month, vs $${fmt0(lastSpend)} last month.`,
        amount: thisSpend,
        link_url: "/business/reports",
        dedup_key: `business:spike:${cat}:${y}-${String(m + 1).padStart(2, "0")}`,
        meta: { category: cat, this_amount: thisSpend, last_amount: lastSpend, pct },
      });
    }
  }

  // Business: large transactions (per business_transactions row)
  const bThisLines = (bThis ?? []) as BizJoined[];
  const txTotals = new Map<string, { amount: number; date: string; name: string | null }>();
  for (const l of bThisLines) {
    const txid = l.transaction_id;
    if (!txid) continue;
    const debit = Number(l.debit) || 0;
    const credit = Number(l.credit) || 0;
    const tx = Array.isArray(l.business_transactions) ? l.business_transactions[0] : l.business_transactions;
    const prev = txTotals.get(txid) ?? { amount: 0, date: tx?.date ?? "", name: tx?.name ?? null };
    prev.amount += debit - credit; // expense direction
    txTotals.set(txid, prev);
  }
  for (const [txid, t] of on("large_transaction") ? txTotals.entries() : []) {
    if (t.amount >= LARGE_TX_THRESHOLD_BUSINESS) {
      rows.push({
        scope: "business",
        kind: "large_transaction",
        severity: t.amount >= 10000 ? "warning" : "info",
        title: `Large expense: $${fmt0(t.amount)}`,
        body: `${t.name ?? "Unknown vendor"} on ${t.date}`,
        amount: t.amount,
        link_url: "/business/transactions",
        dedup_key: `business:large:${txid}`,
        meta: { tx_id: txid, name: t.name, date: t.date },
      });
    }
  }

  // Business: monthly summary ready (within first 7 days of month)
  if (on("monthly_summary") && now.getDate() <= 7 && bLastByCat.size > 0) {
    rows.push({
      scope: "business",
      kind: "monthly_summary",
      severity: "info",
      title: `Your ${lastMonthLabel} business summary is ready`,
      body: `Review last month's revenue, expenses, and net income.`,
      link_url: "/business/reports?period=last_month",
      dedup_key: `business:summary:${lastMonthKey}`,
      meta: { month: lastMonthKey },
    });
  }

  // ─── Personal: bill-pay tracker — unpaid bills on/after their due date ──
  type BillJoined = {
    id: string;
    due_date: string;
    amount: number | string;
    snoozed_until: string | null;
    payment_status: string | null;
    recurring_bills:
      | { payee_name: string; affects_credit: boolean }
      | { payee_name: string; affects_credit: boolean }[];
  };

  for (const row of on("bill_due") ? (unpaidBills ?? []) as BillJoined[] : []) {
    const bill = Array.isArray(row.recurring_bills) ? row.recurring_bills[0] : row.recurring_bills;
    if (!bill) continue;
    // paid stays false on Sent (not cleared yet) and Skipped (nothing due this
    // month) — neither is a bill to chase, same as the Bill Pay page.
    if (row.payment_status === "submitted" || row.payment_status === "skipped") continue;
    // Snoozed on Bill Pay: quiet until the snooze date, then counted from it.
    const snoozed = !!row.snoozed_until && row.snoozed_until > row.due_date;
    if (snoozed && row.snoozed_until! > todayIso) continue;
    const due = snoozed ? row.snoozed_until! : row.due_date;
    const amt = Number(row.amount) || 0;
    // Same grace as the Bill Pay page: a bill a day or two late is still just "due".
    const overdue = daysPastDue(due, todayIso) >= OVERDUE_AFTER_DAYS;
    const affectsCredit = !!bill.affects_credit;
    const severity: NotificationSeverity = affectsCredit
      ? "danger"
      : overdue
      ? "warning"
      : "info";
    const creditTag = affectsCredit ? " (affects credit report)" : "";
    rows.push({
      scope: "personal",
      kind: "bill_due",
      severity,
      title: overdue
        ? `${bill.payee_name} overdue — $${fmt0(amt)}${creditTag}`
        : `${bill.payee_name} ${due < todayIso ? `was due ${due}` : "due today"} — $${fmt0(amt)}${creditTag}`,
      body: overdue
        ? `This bill was due ${due} and hasn't been marked paid.`
        : `Mark it paid on the Bills page once you've sent payment.`,
      amount: amt,
      link_url: "/bills",
      // Snoozing dismisses the old alert, so a snoozed bill that's still unpaid
      // afterwards needs its own key to be able to alert again.
      dedup_key: `personal:bill:${row.id}:${overdue ? "overdue" : "today"}${snoozed ? `:snoozed-${row.snoozed_until}` : ""}`,
      meta: {
        payment_id: row.id,
        payee: bill.payee_name,
        due_date: due,
        amount: amt,
        affects_credit: affectsCredit,
      },
    });
  }

  // Business: bill due reminders (vendor_invoice_uploads pending, due within 7d)
  if (on("bill_due") && invoices) {
    for (const inv of invoices) {
      const due = inv.due_date as string | null;
      if (!due) continue;
      const overdue = due < isoDate(now);
      const amt = Number(inv.amount) || 0;
      rows.push({
        scope: "business",
        kind: "bill_due",
        severity: overdue ? "danger" : "warning",
        title: overdue
          ? `${inv.vendor_name ?? "Bill"} overdue — $${fmt0(amt)}`
          : `${inv.vendor_name ?? "Bill"} due ${due} — $${fmt0(amt)}`,
        body: overdue
          ? `This vendor invoice was due ${due} and is still pending.`
          : `Vendor invoice due in the next 7 days.`,
        amount: amt,
        link_url: "/business",
        dedup_key: `business:bill:${inv.id}:${overdue ? "overdue" : "soon"}`,
        meta: { invoice_id: inv.id, vendor: inv.vendor_name, due_date: due, amount: amt },
      });
    }
  }

  // ─── Credit card low available balance (<$500) ────────────────────
  for (const acct of on("low_credit") ? (creditAccounts ?? []) : []) {
    const label = acct.custom_name || acct.name || `Credit Card ••••${acct.mask}`;
    const avail = Number(acct.available_balance);
    const scope = acct.scope === "business" ? "business" : "personal";
    rows.push({
      scope,
      kind: "low_credit",
      severity: avail < 100 ? "danger" : "warning",
      title: `Low available credit: ${label}`,
      body: `Only $${fmt0(avail)} available on this card.`,
      amount: avail,
      link_url: "/settings/accounts",
      dedup_key: `${scope}:low_credit:${acct.id}:${y}-${String(m + 1).padStart(2, "0")}`,
      meta: { account_id: acct.id, available: avail },
    });
  }

  // ─── Refund tracker reminders ────────────────────────────────────────────
  type RefundJoined = {
    id: string;
    transaction_id: string;
    expected_date: string;
    expected_amount: number | string | null;
    transactions: { payee: string | null } | { payee: string | null }[] | null;
  };

  for (const r of on("refund_due") ? (pendingRefunds ?? []) as RefundJoined[] : []) {
    const txRow = Array.isArray(r.transactions) ? r.transactions[0] : r.transactions;
    const payee = txRow?.payee ?? "Unknown";
    const amt = r.expected_amount != null ? Number(r.expected_amount) : null;
    const overdue = r.expected_date < todayIso;
    const dueToday = r.expected_date === todayIso;
    rows.push({
      scope: "personal",
      kind: "refund_due",
      severity: overdue ? "warning" : "info",
      title: overdue
        ? `Refund overdue — ${payee}`
        : dueToday
        ? `Refund expected today — ${payee}`
        : `Refund expected tomorrow — ${payee}`,
      body: overdue
        ? `You expected a refund${amt ? ` of $${fmt0(amt)}` : ""} from ${payee} by ${r.expected_date}. Mark it received once it lands.`
        : dueToday
        ? `You're expecting a refund${amt ? ` of $${fmt0(amt)}` : ""} from ${payee} today.`
        : `You're expecting a refund${amt ? ` of $${fmt0(amt)}` : ""} from ${payee} tomorrow.`,
      amount: amt ?? undefined,
      link_url: `/personal/transactions?txId=${r.transaction_id}`,
      dedup_key: `personal:refund:${r.id}:${overdue ? "overdue" : "today"}`,
      meta: { tracker_id: r.id, transaction_id: r.transaction_id, expected_date: r.expected_date },
    });
  }

  const { inserted } = await insertNotifications(supabase, userId, rows);
  return { generated: rows.length, inserted };
}
