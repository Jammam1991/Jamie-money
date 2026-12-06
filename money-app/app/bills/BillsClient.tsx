"use client";

import { SwipeActionsRow, type SwipeAction } from "@/components/SwipeActionsRow";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useState, useTransition, useRef, useMemo, useEffect } from "react";
import { BackLink } from "@/components/BackLink";
import { type PaymentStatus, type BillCategory } from "./actions";
import type { BillMatchInfo } from "@/lib/bill-ledger-match";
import { BillModal, type BillForm, type BillSavePayload } from "./BillModal";
import { CategoryModal } from "./CategoryModal";
import { BillChangesCard } from "./BillChangesCard";
import { dismissBillSuggestion } from "./bill-scan-actions";
import type { BillSuggestion } from "@/lib/bill-change-scan";

type NewBillSuggestion = Extract<BillSuggestion, { kind: "new" }>;

/** The Add bill form, filled in from a "New bill?" suggestion. */
function formFromSuggestion(s: NewBillSuggestion): BillForm {
  return {
    payee_name: s.name,
    amount: s.amount,
    due_day_of_month: s.due_day,
    // Same day, same amount, every month: almost always charged automatically.
    autopay: true,
    affects_credit: false,
    notes: "",
    pay_from_account: s.account ?? "",
    category_id: null,
  };
}
import { HIDE_PAID_COOKIE } from "@/lib/bill-pay-prefs";
import { dueTodayLabel, effectiveDueDate, isSnoozed, unpaidBillStatus } from "@/lib/bill-status";
import { todayLocalISO } from "@/lib/date-utils";

export type BillsActions = {
  setBillStatus: (id: string, status: PaymentStatus, draftDate?: string | null, paidDate?: string | null) => Promise<void>;
  setPaidDate: (id: string, date: string) => Promise<void>;
  setBillPaymentAmount: (id: string, amount: number | null, note: string | null) => Promise<{ ok: boolean; message?: string }>;
  setBillSnooze: (id: string, until: string | null) => Promise<{ ok: boolean; message?: string }>;
  deleteBill: (id: string) => Promise<void>;
  reorderBills: (ids: string[]) => Promise<void>;
  importAllRecurringToBills: () => Promise<{ created: number; skipped: number }>;
  assignBillCategory: (billId: string, categoryId: string | null) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  reorderCategories: (ids: string[]) => Promise<void>;
  createBill: (payload: BillSavePayload) => Promise<void>;
  updateBill: (id: string, payload: BillSavePayload) => Promise<void>;
  createCategory: (name: string, color: string) => Promise<void>;
  updateCategory: (id: string, name: string, color: string) => Promise<void>;
};

export type BillRow = {
  bill_id: string;
  payment_id: string | null;
  payee_name: string;
  /** What's actually due this month — the per-month amount when one is set. */
  amount: number;
  /** The bill's normal amount. Differs from `amount` on a one-month change. */
  base_amount: number;
  /** Why this month differs ("late in July, paying two"). Null when it doesn't. */
  month_note: string | null;
  due_day_of_month: number;
  due_date: string | null;
  autopay: boolean;
  affects_credit: boolean;
  notes: string | null;
  pay_from_account: string | null;
  payment_status: PaymentStatus;
  paid_at: string | null;
  /**
   * What really went out for this month, saved when the ledger match ticks
   * the bill (or finds the posting behind one ticked by hand). Null when the
   * bill isn't paid or no posting was found — then `amount` is all we know.
   */
  paid_amount: number | null;
  draft_date: string | null;
  /** This month's snooze: no Due/Overdue flag until this date (YYYY-MM-DD). */
  snoozed_until: string | null;
  row_status: "overdue" | "due_today" | "upcoming" | "submitted" | "paid" | "skipped";
  sort_order: number;
  category_id: string | null;
  /**
   * The posting the ledger matcher found behind this month's bill, when there
   * is one. Null means nothing in the feed looks like this bill yet — which is
   * also what a bill paid from an account with no feed always looks like.
   */
  ledger_match?: BillMatchInfo | null;
};

type Totals = {
  totalDue: number; totalPaid: number; paidCount: number;
  totalCount: number; overdueCount: number; creditReportUnpaid: number;
};

function fmtMoney(n: number) {
  return `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fmtDueDay(day: number) {
  const j = day % 10, k = day % 100;
  let s = "th";
  if (k < 11 || k > 13) { if (j === 1) s = "st"; else if (j === 2) s = "nd"; else if (j === 3) s = "rd"; }
  return `${day}${s}`;
}
function fmtDate(iso: string | null) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const ROW_STYLE: Record<BillRow["row_status"], { ring: string; pill: string; label: string }> = {
  overdue:   { ring: "border-l-2 border-l-neg",         pill: "bg-neg/15 text-neg",       label: "Overdue"   },
  due_today: { ring: "border-l-2 border-l-warn",        pill: "bg-warn/15 text-warn",     label: "Due today" },
  upcoming:  { ring: "border-l-2 border-l-transparent", pill: "bg-surface text-muted",    label: "Upcoming"  },
  submitted: { ring: "border-l-2 border-l-accent",      pill: "bg-accent/15 text-accent", label: "Submitted" },
  paid:      { ring: "border-l-2 border-l-pos",         pill: "bg-pos/15 text-pos",       label: "Paid"      },
  skipped:   { ring: "border-l-2 border-l-slate-400",   pill: "bg-slate-500/15 text-muted", label: "Skipped" },
};

// Quick status filters. "Unpaid" is everything still owed (upcoming, due today
// and overdue); "Overdue" is the subset at least OVERDUE_AFTER_DAYS (lib/bill-status)
// past their due date, so the two counts deliberately overlap.
type StatusFilter = "all" | "unpaid" | "overdue" | "submitted" | "paid" | "skipped";

// Sentinel for "no Paid from account set" in the account filter + grouping.
const NO_ACCOUNT = "__none__";
const accountLabel = (key: string) => (key === NO_ACCOUNT ? "No account set" : key);

const STATUS_FILTERS: Array<{ key: StatusFilter; label: string; on: string }> = [
  { key: "all",       label: "All",       on: "bg-card text-foreground border-border shadow-sm" },
  { key: "unpaid",    label: "Unpaid",    on: "bg-warn/15 text-warn border-warn/40" },
  { key: "overdue",   label: "Overdue",   on: "bg-neg/15 text-neg border-neg/40" },
  { key: "submitted", label: "Submitted", on: "bg-accent/15 text-accent border-accent/40" },
  { key: "paid",      label: "Paid",      on: "bg-pos/15 text-pos border-pos/40" },
  { key: "skipped",   label: "Skipped",   on: "bg-slate-500/15 text-muted border-ring/40" },
];

function matchesStatus(rowStatus: BillRow["row_status"], filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "unpaid") return rowStatus === "overdue" || rowStatus === "due_today" || rowStatus === "upcoming";
  return rowStatus === filter;
}

// Category color is now used only as a small identity dot — no rainbow backgrounds.
const CAT_DOTS: Record<string, string> = {
  slate: "bg-slate-400", sky: "bg-sky-500", emerald: "bg-emerald-500",
  violet: "bg-violet-500", rose: "bg-rose-500", amber: "bg-amber-500", pink: "bg-pink-500",
};
function catDot(color: string) { return CAT_DOTS[color] ?? CAT_DOTS.slate; }

/**
 * Native date fields sat on dark cards with nothing but a hairline underline,
 * so an empty one was invisible — you couldn't tell there was a field to tap.
 * They now get a real surface: filled background, full border, tappable padding.
 *
 * The calendar glyph and the picker popup are handled separately by
 * `color-scheme: dark` in globals.css — without that the browser draws them in
 * light mode and the icon vanishes into the background.
 */
/** `iso` plus `days` calendar days, as YYYY-MM-DD (local, no timezone drift). */
function addDaysLocal(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, (d ?? 1) + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

const DATE_FIELD =
  "rounded-lg border bg-surface px-2 py-1 text-xs tabular-nums cursor-pointer outline-none transition-colors";

/**
 * A date box that never saves on its own. Changing it shows ✓ Save / ✕ Cancel,
 * and only Save commits — so spinning the iOS date wheel can't change a paid
 * or draft date by accident (Chris, 2026-11-17).
 */
function ConfirmDate({ saved, onSave, allowEmpty = false, className, ...rest }: {
  saved: string;
  onSave: (date: string) => void;
  allowEmpty?: boolean;
  className: string;
  "aria-label": string;
  title?: string;
}) {
  const [value, setValue] = useState(saved);
  // Follow the saved value when it changes underneath us (after a refresh).
  const [prevSaved, setPrevSaved] = useState(saved);
  if (prevSaved !== saved) { setPrevSaved(saved); setValue(saved); }
  const dirty = value !== saved && (allowEmpty || value !== "");
  return (
    <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <input type="date" value={value} onChange={(e) => setValue(e.target.value)} className={className} {...rest} />
      {dirty && (
        <>
          <button type="button" onClick={() => onSave(value)}
            className="rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white">
            Save
          </button>
          <button type="button" onClick={() => setValue(saved)} aria-label="Cancel date change"
            className="rounded-lg px-1.5 py-1 text-xs text-faint hover:text-foreground">
            ✕
          </button>
        </>
      )}
    </span>
  );
}

/**
 * Deep-link to the posting behind a bill.
 *
 * A bare number in the transactions search is read as an amount and nothing
 * else, and a leading "=" pins it to the cent — so amount + that one day lands
 * on the row itself. Never put a name in here: `q` is sanitized, and a payee
 * with parentheses in it would silently return nothing.
 */
function matchHref(base: string, m: BillMatchInfo): string {
  const p = new URLSearchParams({
    period: "custom",
    from: m.date,
    to: m.date,
    q: `=${m.amount.toFixed(2)}`,
  });
  return `${base}?${p.toString()}`;
}

/**
 * What a paid bill really cost: the saved charge, or — for a bill ticked on
 * this screen a moment ago, before the page reloads — the posting the match
 * line already shows. Null for a bill that isn't paid.
 */
function chargedAmount(r: BillRow, status: PaymentStatus): number | null {
  if (status !== "paid") return null;
  if (r.paid_amount != null) return r.paid_amount;
  if (r.ledger_match && !r.ledger_match.ignored) return r.ledger_match.amount;
  return null;
}

function ReceiptIcon({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4M7.8 21h8.4a2 2 0 002-2V5a2 2 0 00-2-2H7.8a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  );
}

/**
 * What the ledger found, under the bill it belongs to.
 *
 * Two shapes. A bill that is already ticked off gets a quiet confirmation —
 * the point is to show the day the money actually moved, not to decorate. A
 * bill that is NOT ticked off but has a match (a month marked skipped, say)
 * gets a Mark paid button, so the person can settle it on the day it cleared.
 */
function LedgerMatchLine({
  match, href, payeeName, onConfirm,
}: {
  match: BillMatchInfo;
  href: string;
  payeeName: string;
  onConfirm?: () => void;
}) {
  const found = `${fmtDate(match.date)} · ${fmtMoney(match.amount)}`;

  if (!onConfirm) {
    return (
      <Link
        href={href}
        onClick={(e) => e.stopPropagation()}
        title={match.name ? `Matched "${match.name}" in your transactions` : "Matched in your transactions"}
        className="mt-1 inline-flex items-center gap-1.5 text-xs text-pos/80 hover:text-pos"
      >
        <ReceiptIcon />
        <span className="tabular-nums">Found in transactions {found}</span>
      </Link>
    );
  }

  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2 py-1.5">
      <Link
        href={href}
        onClick={(e) => e.stopPropagation()}
        title={match.name ? `Matched "${match.name}" in your transactions` : "Matched in your transactions"}
        className="inline-flex min-w-0 items-center gap-1.5 text-xs text-violet-700 hover:underline"
      >
        <ReceiptIcon className="w-3.5 h-3.5" />
        {/* "Cleared", not "Found in transactions": the amount is the half that
            matters and the longer wording pushed it off a 375px screen. */}
        <span className="truncate tabular-nums">Cleared {found}</span>
      </Link>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onConfirm(); }}
        title="Mark this bill paid on the day it cleared"
        aria-label={`Mark ${payeeName} paid on ${fmtDate(match.date)}`}
        className="ml-auto shrink-0 rounded-md bg-violet-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-violet-100 hover:bg-violet-500/40 transition-colors"
      >
        Mark paid
      </button>
    </div>
  );
}

function StatusCycler({ row, onCycle }: { row: BillRow; onCycle: (next: PaymentStatus) => void }) {
  const s = row.payment_status;
  const disabled = !row.payment_id;
  if (s === "skipped") return (
    <button type="button" disabled={disabled} onClick={() => onCycle("unpaid")} title="Skipped — click to restore"
      className="shrink-0 w-7 h-7 rounded-full bg-slate-500 flex items-center justify-center shadow-sm hover:bg-slate-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
      <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14" />
      </svg>
    </button>
  );
  if (s === "paid") return (
    <button type="button" disabled={disabled} onClick={() => onCycle("unpaid")} title="Mark unpaid"
      className="shrink-0 w-7 h-7 rounded-full bg-emerald-500 flex items-center justify-center shadow-sm hover:bg-emerald-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
      <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
      </svg>
    </button>
  );
  if (s === "submitted") return (
    <button type="button" disabled={disabled} onClick={() => onCycle("paid")} title="Mark paid"
      className="shrink-0 w-7 h-7 rounded-full bg-sky-500 flex items-center justify-center shadow-sm hover:bg-sky-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
      <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </button>
  );
  return (
    <button type="button" disabled={disabled} onClick={() => onCycle("submitted")} title="Mark submitted for payment"
      className="shrink-0 w-7 h-7 rounded-full border-2 border-ring bg-card hover:border-sky-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" />
  );
}

export function BillsClient({
  rows: initialRows,
  accountNames,
  categories: initialCategories,
  monthLabel,
  prevHref,
  nextHref,
  isCurrentMonth,
  totals,
  actions,
  basePath = "/bills",
  txBasePath = "/personal/transactions",
  initialHidePaid = false,
  suggestions = [],
  openAddSuggestion = null,
}: {
  rows: BillRow[];
  accountNames: string[];
  categories: BillCategory[];
  year: number;
  month: number;
  monthLabel: string;
  prevHref: string;
  nextHref: string;
  isCurrentMonth: boolean;
  totals: Totals;
  actions: BillsActions;
  basePath?: string;
  /** Where "found in transactions" links to — the matching ledger's page. */
  txBasePath?: string;
  /** Saved "Hide paid" choice, read from its cookie on the server. */
  initialHidePaid?: boolean;
  /**
   * What the card/bank scan noticed (lib/bill-change-scan.ts) — new bills and
   * changed amounts, dates or accounts, each waiting for a Yes / No.
   */
  suggestions?: BillSuggestion[];
  /**
   * A "New bill?" suggestion to open the Add bill form with on arrival — Global
   * Bill Pay's "Add to Bill Pay" lands here as ?add=<key>.
   */
  openAddSuggestion?: NewBillSuggestion | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Arriving from Global's "Add to Bill Pay" opens the filled-in form at once.
  const openOnArrival = isCurrentMonth ? openAddSuggestion : null;
  const [modalOpen, setModalOpen] = useState(!!openOnArrival);
  const [editing, setEditing] = useState<BillForm | null>(() => (openOnArrival ? formFromSuggestion(openOnArrival) : null));
  // Set while the Add bill form was opened from a "New bill?" suggestion, so
  // saving it also retires that suggestion (whatever the bill ends up named).
  const [fromSuggestion, setFromSuggestion] = useState<string | null>(openOnArrival?.key ?? null);
  // Drop ?add= so a refresh or Back doesn't open the form again.
  useEffect(() => {
    if (!openAddSuggestion) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("add")) return;
    url.searchParams.delete("add");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [openAddSuggestion]);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<BillCategory | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [quickCatBillId, setQuickCatBillId] = useState<string | null>(null);
  const [dragHighlight, setDragHighlight] = useState<string | null>(null); // catId or "uncategorized"
  const [sortBy, setSortBy] = useState<"default" | "due_date" | "name" | "amount" | "account">("default");
  const [accountFilter, setAccountFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // "Hide paid" tucks away every bill that's done for the month (paid or
  // skipped). It's saved in a cookie for a year so it sticks after you leave
  // the app, on both Personal and Business.
  const [hidePaid, setHidePaid] = useState(initialHidePaid);
  // Bills whose status you changed on this visit (keyed by payment id). They
  // stay on screen even when "Hide paid" or a status chip would now filter
  // them out — otherwise tapping the circle makes the row vanish mid-tap, which
  // reads as the app clearing it, and leaves no way to see or undo the change.
  // Picking a filter again is a deliberate re-sort, so that resets the list.
  const [justChanged, setJustChanged] = useState<Set<string>>(() => new Set());
  function keepVisible(paymentId: string) {
    setJustChanged((prev) => (prev.has(paymentId) ? prev : new Set(prev).add(paymentId)));
  }
  function pickStatusFilter(key: StatusFilter) {
    setJustChanged(new Set());
    setStatusFilter(key);
  }
  function toggleHidePaid() {
    const next = !hidePaid;
    setJustChanged(new Set());
    setHidePaid(next);
    document.cookie = `${HIDE_PAID_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }
  const [expandedName, setExpandedName] = useState<Set<string>>(new Set());
  const [actionRowId, setActionRowId] = useState<string | null>(null);
  const [catActionId, setCatActionId] = useState<string | null>(null);
  // When marking a bill paid or submitted, ask which date to record (today vs
  // a chosen day) — Chris, 2026-11-15.
  const [datePrompt, setDatePrompt] = useState<{ id: string; status: "paid" | "submitted" } | null>(null);
  // The date picked in that prompt — held until Save, so spinning the iOS
  // wheel doesn't save the first day it passes. Cleared each time it opens.
  const [promptDate, setPromptDate] = useState<string | null>(null);
  // bill_id whose one-month amount is being edited, plus any save error.
  const [amountEditId, setAmountEditId] = useState<string | null>(null);
  const [amountErr, setAmountErr] = useState<string | null>(null);

  function toggleExpandName(id: string) {
    setExpandedName((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  }

  // The sidebar's red Bill Pay count only re-reads on navigation. Fresh rows
  // from the server (a bill ticked paid/skipped, a due date moved, the ledger
  // auto-match on open) mean the count may have changed, so ask it to re-read.
  useEffect(() => {
    window.dispatchEvent(new Event("money-alerts:refresh"));
  }, [initialRows]);

  // ── Auto-sync from Recurring ───────────────────────────────────────────
  // The Recurring page is the source of truth for what repeats each month, so
  // Bill Pay pulls from it on every visit instead of behind a button. The import
  // is idempotent (it skips anything already here, including deleted bills), so
  // the normal outcome is a silent no-op — we only speak up when it adds
  // something. Past months are left alone.
  const syncedRef = useRef(false);
  useEffect(() => {
    if (!isCurrentMonth || syncedRef.current) return;
    syncedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const r = await actions.importAllRecurringToBills();
        if (cancelled || r.created === 0) return;
        setImportMsg(`Added ${r.created} new bill${r.created !== 1 ? "s" : ""} from your recurring list.`);
        router.refresh();
      } catch {
        // Best-effort — a failed sync shouldn't interrupt paying bills.
      }
    })();
    return () => { cancelled = true; };
  }, [isCurrentMonth, actions, router]);

  // Sync rows from server
  const [rows, setRows] = useState<BillRow[]>(initialRows);
  const prevInitialRows = useRef(initialRows);
  if (prevInitialRows.current !== initialRows) { prevInitialRows.current = initialRows; setRows(initialRows); }

  // Sync categories from server
  const [cats, setCats] = useState<BillCategory[]>(initialCategories);
  const prevInitialCats = useRef(initialCategories);
  if (prevInitialCats.current !== initialCategories) { prevInitialCats.current = initialCategories; setCats(initialCategories); }

  // Optimistic payment-status overrides
  const [optimistic, setOptimistic] = useState<Record<string, { status: PaymentStatus; draftDate: string | null }>>({});
  function getStatus(r: BillRow): PaymentStatus { return optimistic[r.payment_id ?? r.bill_id]?.status ?? r.payment_status; }
  function getDraftDate(r: BillRow): string | null { return optimistic[r.payment_id ?? r.bill_id]?.draftDate ?? r.draft_date; }

  // Optimistic snooze overrides (payment id → snooze date, or null = woken).
  const [snoozeOverride, setSnoozeOverride] = useState<Record<string, string | null>>({});
  const [snoozeId, setSnoozeId] = useState<string | null>(null); // bill_id whose snooze sheet is open
  const [snoozeErr, setSnoozeErr] = useState<string | null>(null);
  const [snoozePick, setSnoozePick] = useState<string | null>(null); // date chosen in that sheet, held until Save
  function getSnooze(r: BillRow): string | null {
    return r.payment_id && r.payment_id in snoozeOverride ? snoozeOverride[r.payment_id] : r.snoozed_until;
  }
  // Status of an unpaid bill. The server already folds the snooze into
  // row_status; it only needs redoing here after a snooze changed on this visit.
  function unpaidRowStatus(r: BillRow): BillRow["row_status"] {
    if (!r.payment_id || !(r.payment_id in snoozeOverride)) return r.row_status;
    return unpaidBillStatus(effectiveDueDate(r.due_date, getSnooze(r)), todayLocalISO());
  }
  function snoozeBill(r: BillRow, until: string | null) {
    if (!r.payment_id) return;
    const k = r.payment_id;
    const prev = getSnooze(r);
    setSnoozeErr(null);
    keepVisible(k);
    setSnoozeOverride((o) => ({ ...o, [k]: until }));
    startTransition(async () => {
      const res = await actions.setBillSnooze(k, until).catch(() => ({ ok: false, message: "Couldn't save the snooze." }));
      if (!res.ok) {
        setSnoozeOverride((o) => ({ ...o, [k]: prev }));
        setSnoozeErr(res.message ?? "Couldn't save the snooze.");
        return;
      }
      setSnoozeId(null);
      router.refresh();
    });
  }

  function cycleStatus(r: BillRow, next: PaymentStatus) {
    if (!r.payment_id) return;
    // Marking paid or submitted → ask whether to record today or a chosen date first.
    if (next === "paid" || next === "submitted") { setPromptDate(null); setDatePrompt({ id: r.bill_id, status: next }); return; }
    const k = r.payment_id;
    keepVisible(k);
    setOptimistic((o) => ({ ...o, [k]: { status: next, draftDate: null } }));
    startTransition(async () => {
      try { await actions.setBillStatus(r.payment_id!, next, null); router.refresh(); }
      catch { setOptimistic((o) => { const c = { ...o }; delete c[k]; return c; }); }
    });
  }
  // Commit a bill to "paid" with an explicit paid date (undefined = server "now").
  function commitPaid(r: BillRow, date?: string) {
    if (!r.payment_id) return;
    const k = r.payment_id;
    setDatePrompt(null);
    keepVisible(k);
    setOptimistic((o) => ({ ...o, [k]: { status: "paid", draftDate: null } }));
    startTransition(async () => {
      try { await actions.setBillStatus(r.payment_id!, "paid", null, date ?? null); router.refresh(); }
      catch { setOptimistic((o) => { const c = { ...o }; delete c[k]; return c; }); }
    });
  }
  // Commit a bill to "submitted" with the day it leaves the bank.
  function commitSubmitted(r: BillRow, date: string) {
    if (!r.payment_id) return;
    const k = r.payment_id;
    setDatePrompt(null);
    keepVisible(k);
    setOptimistic((o) => ({ ...o, [k]: { status: "submitted", draftDate: date } }));
    startTransition(async () => {
      try { await actions.setBillStatus(r.payment_id!, "submitted", date); router.refresh(); }
      catch { setOptimistic((o) => { const c = { ...o }; delete c[k]; return c; }); }
    });
  }
  function setDraftDate(r: BillRow, date: string) {
    if (!r.payment_id) return;
    const k = r.payment_id;
    setOptimistic((o) => ({ ...o, [k]: { status: "submitted", draftDate: date || null } }));
    startTransition(async () => {
      try { await actions.setBillStatus(r.payment_id!, "submitted", date || null); router.refresh(); }
      catch { setOptimistic((o) => { const c = { ...o }; delete c[k]; return c; }); }
    });
  }
  function setPaidDate(r: BillRow, date: string) {
    if (!r.payment_id || !date) return;
    startTransition(async () => {
      try { await actions.setPaidDate(r.payment_id!, date); router.refresh(); }
      catch { router.refresh(); }
    });
  }
  // Skip this month's payment (e.g. forbearance) — reversible via the same menu item.
  function setSkipped(r: BillRow, skip: boolean) {
    if (!r.payment_id) return;
    const k = r.payment_id;
    const next: PaymentStatus = skip ? "skipped" : "unpaid";
    keepVisible(k);
    setOptimistic((o) => ({ ...o, [k]: { status: next, draftDate: null } }));
    startTransition(async () => {
      try { await actions.setBillStatus(r.payment_id!, next, null); router.refresh(); }
      catch { setOptimistic((o) => { const c = { ...o }; delete c[k]; return c; }); }
    });
  }

  function openAdd() { setEditing(null); setFromSuggestion(null); setModalOpen(true); }
  function openAddFromSuggestion(s: NewBillSuggestion) {
    setEditing(formFromSuggestion(s));
    setFromSuggestion(s.key);
    setModalOpen(true);
  }
  function openEdit(r: BillRow) {
    setFromSuggestion(null);
    setEditing({ id: r.bill_id, payee_name: r.payee_name, amount: r.amount, due_day_of_month: r.due_day_of_month, autopay: r.autopay, affects_credit: r.affects_credit, notes: r.notes ?? "", pay_from_account: r.pay_from_account ?? "", category_id: r.category_id });
    setModalOpen(true);
  }
  async function onDelete(r: BillRow) {
    if (!confirm(`Delete bill "${r.payee_name}"? Past payment history will also be removed.`)) return;
    await actions.deleteBill(r.bill_id);
    router.refresh();
  }

  // ── Category management ────────────────────────────────────────────────
  function openAddCat() { setEditingCat(null); setCatModalOpen(true); }
  function openEditCat(cat: BillCategory) { setEditingCat(cat); setCatModalOpen(true); }
  async function onDeleteCat(cat: BillCategory) {
    // Personal groups live per profile (Chris / Rental / Jamie / Joint), so a
    // delete there only clears the profile you're standing in. Business has a
    // single list.
    const msg = basePath === "/bills"
      ? `Delete group "${cat.name}" from this profile? Bills in it become uncategorized here — other profiles keep theirs.`
      : `Delete group "${cat.name}"? Bills in it become uncategorized.`;
    if (!confirm(msg)) return;
    await actions.deleteCategory(cat.id);
    router.refresh();
  }
  function toggleCollapse(catId: string) {
    setCollapsed((prev) => { const next = new Set(prev); next.has(catId) ? next.delete(catId) : next.add(catId); return next; });
  }
  function moveCat(id: string, dir: -1 | 1) {
    const fi = cats.findIndex((c) => c.id === id);
    const ti = fi + dir;
    if (fi === -1 || ti < 0 || ti >= cats.length) return;
    const nc = [...cats];
    [nc[fi], nc[ti]] = [nc[ti], nc[fi]];
    setCats(nc);
    startTransition(async () => { await actions.reorderCategories(nc.map((c) => c.id)); });
  }

  // ── Category quick-assign (iOS) ────────────────────────────────────────
  function handleAssignCategory(billId: string, catId: string | null) {
    setQuickCatBillId(null);
    const nr = rows.map((r) => r.bill_id === billId ? { ...r, category_id: catId } : r);
    setRows(nr);
    startTransition(async () => { await actions.assignBillCategory(billId, catId); router.refresh(); });
  }

  // ── Drag-to-reorder / move between groups ─────────────────────────────
  const dragId = useRef<string | null>(null);
  const dragOverId = useRef<string | null>(null);

  function onDragStart(id: string) { dragId.current = id; }
  function onDragOver(e: React.DragEvent, id: string) { e.preventDefault(); dragOverId.current = id; }
  function onDrop() {
    const from = dragId.current, to = dragOverId.current;
    dragId.current = null; dragOverId.current = null;
    if (!from || !to || from === to) return;
    const nr = [...rows];
    const fi = nr.findIndex((r) => r.bill_id === from);
    const ti = nr.findIndex((r) => r.bill_id === to);
    if (fi === -1 || ti === -1) return;
    const toCatId = nr[ti].category_id;
    const hadCatChange = nr[fi].category_id !== toCatId;
    const [moved] = nr.splice(fi, 1);
    nr.splice(ti, 0, { ...moved, category_id: toCatId });
    setRows(nr);
    const ids = nr.map((r) => r.bill_id);
    startTransition(async () => {
      if (hadCatChange) await actions.assignBillCategory(from, toCatId);
      await actions.reorderBills(ids);
      router.refresh();
    });
  }
  function onDropOnCategory(catId: string | null) {
    const from = dragId.current;
    dragId.current = null; setDragHighlight(null);
    if (!from) return;
    const fromRow = rows.find((r) => r.bill_id === from);
    if (!fromRow || fromRow.category_id === catId) return;
    setRows(rows.map((r) => r.bill_id === from ? { ...r, category_id: catId } : r));
    startTransition(async () => { await actions.assignBillCategory(from, catId); router.refresh(); });
  }

  // ── Tap-based reorder within group (iOS) ──────────────────────────────
  function moveRow(id: string, dir: -1 | 1) {
    const fi = rows.findIndex((r) => r.bill_id === id);
    if (fi === -1) return;
    const catId = rows[fi].category_id;
    const idxs = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.category_id === catId).map(({ i }) => i);
    const pos = idxs.indexOf(fi);
    const tp = pos + dir;
    if (tp < 0 || tp >= idxs.length) return;
    const nr = [...rows];
    [nr[fi], nr[idxs[tp]]] = [nr[idxs[tp]], nr[fi]];
    setRows(nr);
    startTransition(async () => { await actions.reorderBills(nr.map((r) => r.bill_id)); });
  }

  // ── Apply bank filter, then status filter, then sort ───────────────────
  // The optimistic override wins over the server's row_status so a bill you
  // just ticked off moves between filters immediately.
  const effectiveStatus = (r: BillRow): BillRow["row_status"] => {
    const s = optimistic[r.payment_id ?? r.bill_id]?.status ?? r.payment_status;
    return s === "paid" ? "paid" : s === "submitted" ? "submitted" : s === "skipped" ? "skipped" : unpaidRowStatus(r);
  };

  // "__none__" is the sentinel for bills with no "Paid from" set — without it
  // untagged bills are only reachable by clearing the filter entirely.
  const bankRows = useMemo(
    () =>
      !accountFilter
        ? rows
        : accountFilter === NO_ACCOUNT
          ? rows.filter((r) => !r.pay_from_account?.trim())
          : rows.filter((r) => r.pay_from_account === accountFilter),
    [rows, accountFilter],
  );

  const statusCounts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: bankRows.length, unpaid: 0, overdue: 0, submitted: 0, paid: 0, skipped: 0 };
    for (const r of bankRows) {
      const e = effectiveStatus(r);
      if (e === "paid") c.paid++;
      else if (e === "submitted") c.submitted++;
      else if (e === "skipped") c.skipped++;
      else { c.unpaid++; if (e === "overdue") c.overdue++; }
    }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankRows, optimistic, snoozeOverride]);

  const doneCount = statusCounts.paid + statusCounts.skipped;

  const displayRows = useMemo(() => {
    const pinned = (r: BillRow) => !!r.payment_id && justChanged.has(r.payment_id);
    let result = statusFilter === "all" ? bankRows : bankRows.filter((r) => pinned(r) || matchesStatus(effectiveStatus(r), statusFilter));
    // Picking the Paid or Skipped chip is asking to see them, so it wins.
    if (hidePaid && statusFilter !== "paid" && statusFilter !== "skipped") {
      result = result.filter((r) => { if (pinned(r)) return true; const e = effectiveStatus(r); return e !== "paid" && e !== "skipped"; });
    }
    if (sortBy !== "default") {
      result = [...result].sort((a, b) => {
        if (sortBy === "name") return a.payee_name.localeCompare(b.payee_name);
        if (sortBy === "amount") return b.amount - a.amount;
        if (sortBy === "account") {
          // Untagged bills sort last, then by due date inside each account.
          const aa = a.pay_from_account?.trim(), ba = b.pay_from_account?.trim();
          if (!!aa !== !!ba) return aa ? -1 : 1;
          const byAcct = (aa ?? "").localeCompare(ba ?? "");
          if (byAcct !== 0) return byAcct;
          const xa = a.due_date ?? "9999-12-31", xb = b.due_date ?? "9999-12-31";
          return xa < xb ? -1 : xa > xb ? 1 : a.sort_order - b.sort_order;
        }
        const da = a.due_date ?? "9999-12-31", db = b.due_date ?? "9999-12-31";
        return da < db ? -1 : da > db ? 1 : a.sort_order - b.sort_order;
      });
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankRows, sortBy, statusFilter, hidePaid, optimistic, justChanged, snoozeOverride]);

  // ── Bank filter options — every connected account, not just the ones already
  //    tagged on a bill (otherwise a bank with no bills yet, e.g. US Bank, is
  //    invisible here). Legacy tags that no longer match an account are kept so
  //    those bills stay reachable. Options a bill uses get a count suffix.
  const accountOptions = useMemo(() => {
    const used = new Map<string, number>();
    for (const r of rows) {
      const a = r.pay_from_account?.trim();
      if (a) used.set(a, (used.get(a) ?? 0) + 1);
    }
    const names = [...new Set([...accountNames, ...used.keys()])].sort((a, b) => a.localeCompare(b));
    return names.map((name) => ({ name, count: used.get(name) ?? 0 }));
  }, [rows, accountNames]);

  const untaggedCount = useMemo(() => rows.filter((r) => !r.pay_from_account?.trim()).length, [rows]);

  // ── Group bills by account/card (used when sorting by account) ─────────
  //    displayRows is already account-ordered, so a single pass keeps the
  //    sections in the same order as the list.
  const accountGroups = useMemo(() => {
    const map = new Map<string, BillRow[]>();
    for (const r of displayRows) {
      const key = r.pay_from_account?.trim() || NO_ACCOUNT;
      const list = map.get(key);
      if (list) list.push(r);
      else map.set(key, [r]);
    }
    return [...map.entries()];
  }, [displayRows]);

  // ── Group bills by category ────────────────────────────────────────────
  const catIds = useMemo(() => new Set(cats.map((c) => c.id)), [cats]);
  const grouped = useMemo(() => {
    const map = new Map<string, BillRow[]>();
    for (const cat of cats) map.set(cat.id, []);
    const uncategorized: BillRow[] = [];
    for (const row of displayRows) {
      if (row.category_id && catIds.has(row.category_id)) map.get(row.category_id)!.push(row);
      else uncategorized.push(row);
    }
    return { map, uncategorized };
  }, [displayRows, cats, catIds]);

  // ── Live stats ─────────────────────────────────────────────────────────
  const live = rows.reduce(
    (a, r) => {
      const s = getStatus(r);
      if (s === "paid") { a.paid++; a.totalPaid += chargedAmount(r, s) ?? r.amount; }
      else if (s === "skipped") { if (r.affects_credit) a.creditUnpaid++; }
      else { a.totalDue += r.amount; if (effectiveStatus(r) === "overdue") a.overdue++; if (r.affects_credit) a.creditUnpaid++; }
      return a;
    },
    { paid: 0, totalDue: 0, totalPaid: 0, overdue: 0, creditUnpaid: 0 },
  );
  const pctPaid = totals.totalCount > 0 ? Math.round((live.paid / totals.totalCount) * 100) : 0;
  const hasCats = cats.length > 0;

  // ── Render a single bill row ───────────────────────────────────────────
  function renderRow(r: BillRow, groupRows: BillRow[]) {
    const payStatus = getStatus(r);
    const draftDate = getDraftDate(r);
    const rowStatus: BillRow["row_status"] =
      payStatus === "paid" ? "paid" : payStatus === "submitted" ? "submitted" : payStatus === "skipped" ? "skipped" : unpaidRowStatus(r);
    const style = ROW_STYLE[rowStatus];
    const snoozedUntil = getSnooze(r);
    // Only worth saying when it actually pushes the clock past the due date.
    const snoozed = payStatus === "unpaid" && isSnoozed(snoozedUntil, todayLocalISO())
      && (!r.due_date || snoozedUntil! > r.due_date);
    const isPaid = payStatus === "paid";
    const isSkipped = payStatus === "skipped";
    const isExpanded = expandedName.has(r.bill_id);
    // This month's amount was changed on its own — the plan still says
    // base_amount. Compared in cents so 90 vs 90.00 isn't a "change".
    const isOneOffAmount =
      Math.round(r.amount * 100) !== Math.round(r.base_amount * 100) || !!r.month_note;
    // Paid at a different price than planned: show the real one, planned under it.
    const charged = chargedAmount(r, payStatus);
    const chargedDiffers = charged != null && Math.round(charged * 100) !== Math.round(r.amount * 100);
    const swipe: SwipeAction[] = !r.payment_id ? []
      : isPaid || isSkipped
        ? [{ label: "Unpaid", tone: "muted", onClick: () => cycleStatus(r, "unpaid") }]
        : [{ label: "Paid", tone: "paid", onClick: () => commitPaid(r, r.due_date ?? todayLocalISO()) }];
    const swipeLeft: SwipeAction[] = !r.payment_id || isPaid || isSkipped ? swipe
      : [{ label: "Skip", tone: "muted", onClick: () => cycleStatus(r, "skipped") }];

    return (
      <li
        key={r.bill_id}
        draggable
        onDragStart={() => onDragStart(r.bill_id)}
        onDragOver={(e) => onDragOver(e, r.bill_id)}
        onDrop={onDrop}
        // A paid bill gets a soft green wash so "done" reads at a glance.
        className={`bg-card ${isPaid ? "border-pos/30" : "border-border"} rounded-xl border shadow-sm ${style.ring} transition-colors`}
      >
        {/* An open bill: swipe right for "Paid" (dated on its due date),
            left for "Skip". A paid or skipped one shows "Unpaid" either way. */}
        <SwipeActionsRow rounded="rounded-xl" leading={swipe} actions={swipeLeft}>
        <div className={`flex items-start gap-2.5 p-3 ${isPaid ? "bg-pos/10" : ""}`}>
          <div className="pt-0.5 shrink-0">
            <StatusCycler row={{ ...r, payment_status: payStatus }} onCycle={(next) => cycleStatus(r, next)} />
          </div>

          {/* Name + amount + meta */}
          <div className="min-w-0 flex-1">
            {/* Row 1: name (tap to expand) + amount */}
            <div className="flex items-start justify-between gap-2">
              <button type="button" onClick={() => toggleExpandName(r.bill_id)}
                aria-label={isExpanded ? undefined : `Show full name: ${r.payee_name}`}
                className={`min-w-0 flex-1 text-left text-sm font-semibold leading-snug ${isPaid ? "text-faint line-through" : isSkipped ? "text-faint" : "text-foreground"} ${isExpanded ? "break-words" : "line-clamp-2"}`}>
                {r.payee_name}
              </button>
              <span className={`shrink-0 text-sm tabular-nums text-right ${isPaid ? "text-faint" : isSkipped ? "text-faint" : "text-foreground font-semibold"}`}>
                {/* The strike sits on the number alone: a parent's line-through
                    can't be switched off by a child, and "planned" isn't done. */}
                <span className={isPaid ? "line-through" : undefined}>{fmtMoney(charged ?? r.amount)}</span>
                {chargedDiffers ? (
                  <span
                    className="block text-[10px] font-normal text-faint"
                    title={`Planned ${fmtMoney(r.amount)}, really charged ${fmtMoney(charged!)}`}
                  >
                    planned {fmtMoney(r.amount)}
                  </span>
                ) : isOneOffAmount && (
                  /* A one-month amount is easy to forget you set, so the usual
                     amount stays visible right under it. */
                  <span className="block text-[10px] font-normal text-faint line-through">
                    {fmtMoney(r.base_amount)}
                  </span>
                )}
              </span>
            </div>

            {/* Row 2: status badge + due/meta + overflow menu */}
            <div className="mt-1 flex items-center gap-x-2 gap-y-1 flex-wrap">
              {snoozed ? (
                <button type="button" onClick={() => { setSnoozeErr(null); setSnoozePick(null); setSnoozeId(r.bill_id); }}
                  title="Snoozed — tap to change"
                  className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 inline-flex items-center gap-1">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
                  Snoozed to {fmtDate(snoozedUntil)}
                </button>
              ) : (
                <span className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${style.pill}`}>{rowStatus === "due_today" ? dueTodayLabel(effectiveDueDate(r.due_date, snoozedUntil), todayLocalISO()) : style.label}</span>
              )}
              <span className="text-xs text-muted">Due {r.due_date ? fmtDate(r.due_date) : `the ${fmtDueDay(r.due_day_of_month)}`}</span>
              {r.pay_from_account && (
                <span className="inline-flex items-center gap-1 text-xs text-muted min-w-0">
                  <svg className="w-3 h-3 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M3 10l2-5h14l2 5M3 10v8a1 1 0 001 1h16a1 1 0 001-1v-8" />
                  </svg>
                  <span className="truncate">{r.pay_from_account}</span>
                </span>
              )}
              {r.affects_credit && (
                <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 inline-flex items-center gap-1">
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M10 2l2.39 4.84L18 7.62l-4 3.9.94 5.48L10 14.4l-4.94 2.6L6 11.52l-4-3.9 5.61-.78L10 2z" /></svg>
                  Credit
                </span>
              )}
              {r.autopay && <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/10 text-accent">Autopay</span>}
              {isPaid && (
                <span className="inline-flex items-center gap-1 text-xs text-pos" onClick={(e) => e.stopPropagation()}>
                  Paid
                  <ConfirmDate
                    saved={r.paid_at ? r.paid_at.slice(0, 10) : ""}
                    onSave={(d) => setPaidDate(r, d)}
                    title="Edit paid date"
                    aria-label={`Paid date for ${r.payee_name}`}
                    className={`${DATE_FIELD} w-32 text-pos border-pos/40 hover:border-pos focus:border-pos`}
                  />
                </span>
              )}
              {isOneOffAmount && (
                <span
                  className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800"
                  title={r.month_note ?? `Just this month — normally ${fmtMoney(r.base_amount)}`}
                >
                  This month only
                </span>
              )}
              {r.month_note && (
                <span className="text-xs text-amber-800/80 truncate max-w-[14rem]" title={r.month_note}>
                  {r.month_note}
                </span>
              )}
              {r.notes && <span className="text-xs text-faint truncate max-w-[12rem]">{r.notes}</span>}

              {/* Overflow menu trigger — pushed to the right */}
              <button type="button" onClick={() => setActionRowId(r.bill_id)}
                className="ml-auto shrink-0 p-1 -my-1 rounded-md text-faint hover:text-foreground hover:bg-surface" title="More actions" aria-label="More actions">
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10 6a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM10 11.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM10 17a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" />
                </svg>
              </button>
            </div>

            {/* What the ledger says — the day the money actually moved. */}
            {r.ledger_match && !r.ledger_match.ignored && (isPaid || r.payment_status !== "paid") && (
              <LedgerMatchLine
                match={r.ledger_match}
                href={matchHref(txBasePath, r.ledger_match)}
                payeeName={r.payee_name}
                onConfirm={isPaid ? undefined : () => commitPaid(r, r.ledger_match!.date)}
              />
            )}

            {/* Submitted draft date */}
            {payStatus === "submitted" && (
              <div className="mt-1 flex items-center gap-1.5 text-xs text-accent">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">Draft</span>
                <ConfirmDate saved={draftDate ?? ""} onSave={(d) => setDraftDate(r, d)} allowEmpty
                  aria-label={`Draft date for ${r.payee_name}`}
                  title="The day this payment is scheduled to leave the bank"
                  className={`${DATE_FIELD} w-32 text-accent border-accent/40 hover:border-accent focus:border-accent`} />
              </div>
            )}
          </div>
        </div>
        </SwipeActionsRow>
      </li>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-4xl">
      <Suspense fallback={null}><BackLink /></Suspense>
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Bill Pay</h1>
          <p className="text-sm text-muted mt-0.5">Monthly checklist of your recurring bills — kept in step with your Recurring page.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={openAddCat}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card hover:bg-surface text-muted text-sm font-medium shadow-sm transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
            </svg>
            Add group
          </button>
          <button type="button" onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold shadow-sm transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Add bill
          </button>
        </div>
      </div>

      {importMsg && (
        <div className="bg-accent/10 border border-accent/30 rounded-lg px-4 py-2.5 text-sm text-accent flex items-center justify-between gap-3">
          <span>{importMsg}</span>
          <button type="button" onClick={() => setImportMsg(null)} className="text-accent hover:text-accent text-xs shrink-0">Dismiss</button>
        </div>
      )}

      {isCurrentMonth && suggestions.length > 0 && (
        <BillChangesCard suggestions={suggestions} onAddNew={openAddFromSuggestion} />
      )}

      {/* Summary card */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5 sm:p-6 space-y-5">
        {/* Month nav + progress */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Link href={prevHref} className="p-1.5 rounded-md hover:bg-surface text-muted" aria-label="Previous month">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
              </Link>
              <h2 className="text-base font-semibold text-foreground px-1">{monthLabel}</h2>
              <Link href={nextHref} className="p-1.5 rounded-md hover:bg-surface text-muted" aria-label="Next month">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
              </Link>
              {!isCurrentMonth && <Link href={basePath} className="text-xs px-2 py-1 rounded-md text-accent hover:bg-accent/10 font-medium">Today</Link>}
            </div>
            <div className="text-sm text-muted font-medium tabular-nums">{live.paid} of {totals.totalCount} paid</div>
          </div>
          <div className="h-1.5 rounded-full bg-surface overflow-hidden">
            <div className="h-full bg-pos transition-all" style={{ width: `${pctPaid}%` }} />
          </div>
        </div>

        {/* Stat strip — larger numbers, consistent dividers, no boxes */}
        <div className="grid grid-cols-2 sm:grid-cols-4 sm:divide-x divide-border gap-y-4">
          <Stat label="Still due" value={fmtMoney(live.totalDue)} tone="neg" />
          <Stat label="Paid so far" value={fmtMoney(live.totalPaid)} tone="pos" />
          <Stat label="Overdue" value={String(live.overdue)} tone={live.overdue > 0 ? "neg" : "muted"} />
          <Stat label="Credit-report unpaid" value={String(live.creditUnpaid)} tone={live.creditUnpaid > 0 ? "warn" : "muted"} />
        </div>
      </div>

      {/* Filter + sort controls */}
      {rows.length > 0 && (
      <div className="space-y-2">
        {/* Status chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map(({ key, label, on }) => {
            const count = statusCounts[key];
            // Keep the bar tidy: hide buckets that are empty, unless it's "All"
            // or the one currently selected (so you can always get back out).
            if (count === 0 && key !== "all" && key !== statusFilter) return null;
            const selected = statusFilter === key;
            return (
              <button key={key} type="button" onClick={() => pickStatusFilter(key)}
                aria-pressed={selected}
                className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-full border transition-colors ${
                  selected ? on : "bg-transparent border-border text-muted hover:text-foreground hover:bg-surface"
                }`}>
                {label}
                <span className="tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
          {doneCount > 0 && (
            <button type="button" onClick={toggleHidePaid}
              aria-pressed={hidePaid}
              className={`ml-auto inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-full border transition-colors ${
                hidePaid ? "bg-pos/15 text-pos border-pos/40" : "bg-card border-border text-muted hover:text-foreground hover:bg-surface"
              }`}>
              {hidePaid ? `Show paid (${doneCount})` : "Hide paid"}
            </button>
          )}
        </div>

        {/* Sort + bank */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg bg-surface p-0.5">
            {(["default", "due_date", "name", "amount", "account"] as const).map((key) => (
              <button key={key} type="button" onClick={() => setSortBy(key)}
                className={`text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${sortBy === key ? "bg-card text-foreground shadow-sm" : "text-muted hover:text-foreground"}`}>
                {key === "default" ? "Default" : key === "due_date" ? "Date" : key === "name" ? "Name" : key === "amount" ? "Amount" : "Account"}
              </button>
            ))}
          </div>
          {accountOptions.length > 0 && (
            <select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}
              aria-label="Filter by account or card"
              className="text-xs border border-border rounded-lg px-2.5 py-1.5 text-muted bg-card focus:outline-none focus:ring-1 focus:ring-accent">
              <option value="">All accounts &amp; cards</option>
              {accountOptions.map(({ name, count }) => (
                <option key={name} value={name}>{count > 0 ? `${name} (${count})` : `${name} — no bills`}</option>
              ))}
              {untaggedCount > 0 && <option value={NO_ACCOUNT}>No account set ({untaggedCount})</option>}
            </select>
          )}
          {(sortBy !== "default" || accountFilter || statusFilter !== "all") && (
            <button type="button" onClick={() => { setSortBy("default"); setAccountFilter(""); pickStatusFilter("all"); }}
              className="text-xs text-faint hover:text-muted px-2 py-1">Clear</button>
          )}
        </div>
      </div>
      )}

      {/* Bill list */}
      {rows.length === 0 ? (
        <div className="bg-card rounded-2xl border border-dashed border-border p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-foreground">No bills yet</p>
          <p className="text-xs text-muted">Monthly expenses on your Recurring page land here on their own. You can also add one by hand.</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
            <button type="button" onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold shadow-sm transition-colors">
              Add manually
            </button>
          </div>
        </div>
      ) : displayRows.length === 0 ? (
        /* Filters matched nothing — offer the quickest way back to a full list */
        <div className="bg-card rounded-2xl border border-dashed border-border p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-foreground">
            {statusFilter === "all" && !accountFilter && hidePaid
              ? "Every bill is paid for this month"
              : statusFilter !== "all"
              ? `No ${STATUS_FILTERS.find((s) => s.key === statusFilter)!.label.toLowerCase()} bills${accountFilter ? ` for ${accountLabel(accountFilter)}` : ""}`
              : accountFilter === NO_ACCOUNT
                ? "No bills without an account"
                : `No bills paid from ${accountFilter}`}
          </p>
          <p className="text-xs text-muted">
            {statusFilter === "all" && !accountFilter && hidePaid
              ? "Paid bills are hidden. Tap “Show paid” to see them."
              : statusFilter !== "all" || hidePaid
              ? "Nothing in this bucket right now."
              : "Open a bill and set its “Paid from” to this account, or add a new one."}
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
            <button type="button" onClick={() => { pickStatusFilter("all"); setAccountFilter(""); if (hidePaid) toggleHidePaid(); }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold shadow-sm transition-colors">
              Show all bills
            </button>
            <button type="button" onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-border bg-card hover:bg-surface text-foreground text-sm font-semibold shadow-sm transition-colors">
              Add bill
            </button>
          </div>
        </div>
      ) : sortBy === "account" ? (
        /* Sorting by account replaces the category groups with one section per
           bank/card, so "what leaves this card this month" reads at a glance. */
        <div className="space-y-3">
          {accountGroups.map(([key, acctBills]) => {
            const total = acctBills.reduce((s, r) => s + r.amount, 0);
            return (
              <div key={key} className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="border-b border-border bg-accent/[0.07] flex items-center gap-2.5 px-3.5 py-3">
                  <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
                  </svg>
                  <div className="min-w-0 flex-1">
                    <div className={`font-semibold text-sm break-words ${key === NO_ACCOUNT ? "text-muted" : "text-foreground"}`}>
                      {accountLabel(key)}
                    </div>
                    <div className="text-xs text-faint tabular-nums mt-0.5">
                      {acctBills.length} bill{acctBills.length !== 1 ? "s" : ""} · {fmtMoney(total)}
                    </div>
                  </div>
                </div>
                <ul className="p-2 space-y-2">
                  {acctBills.map((r) => renderRow(r, acctBills))}
                </ul>
              </div>
            );
          })}
        </div>
      ) : !hasCats ? (
        /* Flat list when no groups exist */
        <ul className="space-y-2">
          {displayRows.map((r) => renderRow(r, displayRows))}
        </ul>
      ) : (
        /* Grouped display */
        <div className="space-y-3">
          {cats.map((cat) => {
            const catBills = grouped.map.get(cat.id) ?? [];
            // While filtering, a group with nothing left to show is just noise —
            // and its "drag bills here" drop zone would be misleading.
            if (catBills.length === 0 && (statusFilter !== "all" || accountFilter || hidePaid)) return null;
            const isCollapsed = collapsed.has(cat.id);
            const isDragOver = dragHighlight === cat.id;
            const catTotal = catBills.reduce((s, r) => s + r.amount, 0);

            return (
              <div key={cat.id}
                className={`rounded-xl border border-border bg-card overflow-hidden transition-all ${isDragOver ? "ring-2 ring-inset ring-accent" : ""}`}>
                {/* Group header — tap anywhere to collapse; actions tucked into ⋯ menu */}
                <div
                  role="button"
                  onClick={() => toggleCollapse(cat.id)}
                  className={`${!isCollapsed && catBills.length > 0 ? "border-b border-border" : ""} bg-accent/[0.07] hover:bg-accent/[0.12] flex items-center gap-2.5 px-3.5 py-3 cursor-pointer transition-colors`}
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragHighlight(cat.id); }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragHighlight(null); }}
                  onDrop={(e) => { e.stopPropagation(); onDropOnCategory(cat.id); }}
                >
                  {/* +/− expand toggle */}
                  <span className="shrink-0 w-5 h-5 rounded-md border border-border bg-surface flex items-center justify-center text-muted" aria-hidden="true">
                    <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
                      <path strokeLinecap="round" d="M5 12h14" />
                      {isCollapsed && <path strokeLinecap="round" d="M12 5v14" />}
                    </svg>
                  </span>
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${catDot(cat.color)}`} />
                  {/* Name + count/total stacked so the name never truncates */}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm break-words text-foreground">{cat.name}</div>
                    <div className="text-xs text-faint tabular-nums mt-0.5">
                      {catBills.length} bill{catBills.length !== 1 ? "s" : ""} · {fmtMoney(catTotal)}
                    </div>
                  </div>

                  <button type="button" onClick={(e) => { e.stopPropagation(); setCatActionId(cat.id); }}
                    className="p-1.5 -my-1 rounded-md text-faint hover:text-foreground hover:bg-surface shrink-0" title="Group actions" aria-label="Group actions">
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M10 6a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM10 11.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM10 17a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" />
                    </svg>
                  </button>
                </div>

                {/* Bills */}
                {!isCollapsed && (
                  catBills.length > 0 ? (
                    <ul className="p-2 space-y-2">
                      {catBills.map((r) => renderRow(r, catBills))}
                    </ul>
                  ) : (
                    <div
                      className="py-6 text-center text-xs text-faint border-t border-dashed border-border"
                      onDragOver={(e) => { e.preventDefault(); setDragHighlight(cat.id); }}
                      onDrop={() => onDropOnCategory(cat.id)}
                    >
                      Drag bills here
                    </div>
                  )
                )}
              </div>
            );
          })}

          {/* Uncategorized */}
          {grouped.uncategorized.length > 0 && (
            <div className={`rounded-xl border border-border bg-card overflow-hidden ${dragHighlight === "uncategorized" ? "ring-2 ring-inset ring-accent" : ""}`}>
              <div
                className="border-b border-border bg-accent/[0.07] flex items-center gap-2.5 px-3.5 py-3"
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragHighlight("uncategorized"); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragHighlight(null); }}
                onDrop={(e) => { e.stopPropagation(); onDropOnCategory(null); }}
              >
                <span className="w-5 shrink-0" aria-hidden="true" />
                <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-inverted" />
                <span className="font-semibold text-sm flex-1 text-muted">Uncategorized</span>
                <span className="text-xs text-faint tabular-nums">{grouped.uncategorized.length} bill{grouped.uncategorized.length !== 1 ? "s" : ""}</span>
              </div>
              <ul className="p-2 space-y-2">
                {grouped.uncategorized.map((r) => renderRow(r, grouped.uncategorized))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Row action menu — iOS-friendly bottom sheet */}
      {actionRowId && (() => {
        const ar = rows.find((r) => r.bill_id === actionRowId);
        if (!ar) return null;
        const close = () => setActionRowId(null);
        return (
          <div className="fixed inset-0 z-[70] bg-black/30" onClick={close}>
            <div
              className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/3 sm:rounded-2xl sm:max-w-xs sm:w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 pt-4 pb-3 border-b border-border">
                <p className="text-sm font-semibold text-foreground truncate">{ar.payee_name}</p>
                <p className="text-xs text-muted tabular-nums mt-0.5">{fmtMoney(ar.amount)}</p>
              </div>
              <div className="p-2">
                <button type="button" onClick={() => { close(); moveRow(ar.bill_id, -1); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" /></svg>
                  Move up
                </button>
                <button type="button" onClick={() => { close(); moveRow(ar.bill_id, 1); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                  Move down
                </button>
                {hasCats && (
                  <button type="button" onClick={() => { close(); setQuickCatBillId(ar.bill_id); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" /></svg>
                    Move to group
                  </button>
                )}
                {getStatus(ar) === "unpaid" && ar.payment_id && (
                  <button type="button" onClick={() => { close(); setSnoozeErr(null); setSnoozePick(null); setSnoozeId(ar.bill_id); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
                    {isSnoozed(getSnooze(ar), todayLocalISO()) ? `Snoozed to ${fmtDate(getSnooze(ar))} — change` : "Snooze (not late yet)"}
                  </button>
                )}
                {getStatus(ar) === "submitted" && (
                  <button type="button" onClick={() => { close(); cycleStatus(ar, "unpaid"); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5" /></svg>
                    Not submitted — undo
                  </button>
                )}
                {getStatus(ar) !== "paid" && (
                  <button type="button" onClick={() => { close(); setSkipped(ar, getStatus(ar) !== "skipped"); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                    {getStatus(ar) === "skipped" ? "Restore payment" : "Skip payment (forbearance)"}
                  </button>
                )}
                {ar.payment_id && (
                  <button type="button" onClick={() => { close(); setAmountEditId(ar.bill_id); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 9v1m0-1c-1.11 0-2.08-.402-2.599-1" /></svg>
                    Change amount for this month
                  </button>
                )}
                <button type="button" onClick={() => { close(); openEdit(ar); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  Edit bill
                  <span className="ml-auto text-[10px] text-faint">every month</span>
                </button>
                <button type="button" onClick={() => { close(); onDelete(ar); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-neg/10 active:bg-neg/10 text-sm flex items-center gap-3 text-neg">
                  <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" /></svg>
                  Delete bill
                </button>
              </div>
              <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2" />
            </div>
          </div>
        );
      })()}

      {/* One-month amount change — never touches the repeating bill */}
      {amountEditId && (() => {
        const ar = rows.find((r) => r.bill_id === amountEditId);
        if (!ar || !ar.payment_id) return null;
        const close = () => { setAmountEditId(null); setAmountErr(null); };
        const isOverridden =
          Math.round(ar.amount * 100) !== Math.round(ar.base_amount * 100) || !!ar.month_note;

        async function commit(amount: number | null, note: string | null) {
          if (!ar?.payment_id) return;
          setAmountErr(null);
          const res = await actions.setBillPaymentAmount(ar.payment_id, amount, note);
          if (!res.ok) { setAmountErr(res.message ?? "Could not save."); return; }
          close();
          router.refresh();
        }

        return (
          <div className="fixed inset-0 z-[70] bg-black/30" onClick={close}>
            <div
              className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/4 sm:rounded-2xl sm:max-w-sm sm:w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 pt-4 pb-3 border-b border-border">
                <p className="text-sm font-semibold text-foreground truncate">Change amount for this month</p>
                <p className="text-xs text-muted truncate mt-0.5">{ar.payee_name}</p>
              </div>

              <form
                className="p-4 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const raw = String(fd.get("amt") ?? "").trim();
                  const parsed = parseFloat(raw);
                  if (!raw || isNaN(parsed) || parsed < 0) { setAmountErr("Enter a valid amount."); return; }
                  void commit(parsed, String(fd.get("note") ?? ""));
                }}
              >
                <div>
                  <label htmlFor="bill-one-off-amt" className="block text-[11px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                    Paying this month
                  </label>
                  <div className="flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 focus-within:border-accent">
                    <span className="text-sm text-faint">$</span>
                    <input
                      id="bill-one-off-amt"
                      name="amt"
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      autoFocus
                      defaultValue={ar.amount.toFixed(2)}
                      className="w-full min-w-0 bg-transparent py-2.5 text-base text-foreground tabular-nums outline-none"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-faint">
                    Normally {fmtMoney(ar.base_amount)} · the repeating bill stays at that.
                  </p>
                </div>

                <div>
                  <label htmlFor="bill-one-off-note" className="block text-[11px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                    Why <span className="font-normal normal-case tracking-normal">(optional)</span>
                  </label>
                  <input
                    id="bill-one-off-note"
                    name="note"
                    type="text"
                    maxLength={120}
                    defaultValue={ar.month_note ?? ""}
                    placeholder="Late last month — paying two"
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-base text-foreground outline-none focus:border-accent"
                  />
                </div>

                {amountErr && <p className="text-xs text-neg">{amountErr}</p>}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 rounded-xl bg-accent text-white text-sm font-semibold py-2.5 hover:opacity-90 transition-opacity"
                  >
                    Save for this month
                  </button>
                  {isOverridden && (
                    <button
                      type="button"
                      onClick={() => void commit(null, null)}
                      title={`Go back to ${fmtMoney(ar.base_amount)}`}
                      className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-muted hover:text-foreground transition-colors"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </form>
              <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2" />
            </div>
          </div>
        );
      })()}

      {/* Snooze sheet — hold off the Due/Overdue flag until a later day */}
      {snoozeId && (() => {
        const sr = rows.find((r) => r.bill_id === snoozeId);
        if (!sr) return null;
        const close = () => { setSnoozeId(null); setSnoozeErr(null); };
        const today = todayLocalISO();
        const current = getSnooze(sr);
        const snoozedNow = isSnoozed(current, today);
        const [yy, mm] = (sr.due_date ?? today).split("-").map(Number);
        const monthEnd = `${yy}-${String(mm).padStart(2, "0")}-${String(new Date(yy, mm, 0).getDate()).padStart(2, "0")}`;
        const choices = [
          { label: "3 days", date: addDaysLocal(today, 3) },
          { label: "1 week", date: addDaysLocal(today, 7) },
          { label: "2 weeks", date: addDaysLocal(today, 14) },
          ...(monthEnd > addDaysLocal(today, 14) ? [{ label: "End of month", date: monthEnd }] : []),
        ];
        return (
          <div className="fixed inset-0 z-[70] bg-black/30" onClick={close}>
            <div
              className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/3 sm:rounded-2xl sm:max-w-xs sm:w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 pt-4 pb-3 border-b border-border">
                <p className="text-sm font-semibold text-foreground truncate">Snooze {sr.payee_name}</p>
                <p className="text-xs text-muted mt-0.5">
                  Not flagged due or overdue until the day you pick. It stays due {sr.due_date ? fmtDate(sr.due_date) : `the ${fmtDueDay(sr.due_day_of_month)}`}, and it&apos;s still marked paid when the payment shows up.
                </p>
              </div>
              <div className="p-2">
                {choices.map((c) => (
                  <button key={c.label} type="button" disabled={isPending} onClick={() => snoozeBill(sr, c.date)}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground disabled:opacity-50">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
                    {c.label}
                    <span className="ml-auto text-xs text-faint tabular-nums">{fmtDate(c.date)}</span>
                  </button>
                ))}
                {/* Picking a date only fills the box — Save commits it. */}
                <div className="px-3 py-2 flex items-center gap-2">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><rect x="3" y="4" width="18" height="18" rx="2" /><path strokeLinecap="round" d="M16 2v4M8 2v4M3 10h18" /></svg>
                  <input
                    type="date"
                    min={addDaysLocal(today, 1)}
                    value={snoozePick ?? (snoozedNow && current ? current : addDaysLocal(today, 7))}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setSnoozePick(e.target.value)}
                    aria-label="Snooze until"
                    className="flex-1 min-w-0 rounded-lg border border-border bg-surface px-2 py-2 text-sm text-foreground tabular-nums cursor-pointer outline-none transition-colors hover:border-accent focus:border-accent"
                  />
                  {(() => {
                    const pick = snoozePick ?? (snoozedNow && current ? current : addDaysLocal(today, 7));
                    return (
                      <button type="button" disabled={isPending || !pick || pick <= today} onClick={() => snoozeBill(sr, pick)}
                        className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                        Save
                      </button>
                    );
                  })()}
                </div>
                {current && (
                  <button type="button" disabled={isPending} onClick={() => snoozeBill(sr, null)}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground disabled:opacity-50">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5" /></svg>
                    {snoozedNow ? "Unsnooze" : "Clear old snooze"}
                  </button>
                )}
                {snoozeErr && <p className="px-3 py-2 text-xs text-neg">{snoozeErr}</p>}
              </div>
              <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2" />
            </div>
          </div>
        );
      })()}

      {/* Mark paid / submitted date prompt — Today vs Choose a date */}
      {datePrompt && (() => {
        const pr = rows.find((r) => r.bill_id === datePrompt.id);
        if (!pr) return null;
        const close = () => setDatePrompt(null);
        const asPaid = datePrompt.status === "paid";
        const now = new Date();
        const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        const commit = (date?: string) => asPaid ? commitPaid(pr, date) : commitSubmitted(pr, date ?? todayIso);
        return (
          <div className="fixed inset-0 z-[70] bg-black/30" onClick={close}>
            <div
              className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/3 sm:rounded-2xl sm:max-w-xs sm:w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 pt-4 pb-3 border-b border-border">
                <p className="text-sm font-semibold text-foreground truncate">{asPaid ? "Mark paid" : "Mark submitted"}</p>
                <p className="text-xs text-muted truncate mt-0.5">
                  {pr.payee_name} · {asPaid ? "what day was it paid?" : "what day does it leave the bank?"}
                </p>
              </div>
              <div className="p-2">
                <button type="button" onClick={() => commit()}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  {asPaid ? "Paid today" : "Today"}
                  <span className="ml-auto text-xs text-faint tabular-nums">{fmtDate(todayIso)}</span>
                </button>
                {/* Picking a date only fills the box — nothing saves until Save.
                    (iOS fires change while the wheel spins, so saving on change
                    stored the first day it landed on — Chris, 2026-11-17.) */}
                <div className="px-3 py-2 flex items-center gap-2">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><rect x="3" y="4" width="18" height="18" rx="2" /><path strokeLinecap="round" d="M16 2v4M8 2v4M3 10h18" /></svg>
                  <input
                    type="date"
                    value={promptDate ?? todayIso}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPromptDate(e.target.value)}
                    aria-label={asPaid ? "Paid date" : "Draft date"}
                    className="flex-1 min-w-0 rounded-lg border border-border bg-surface px-2 py-2 text-sm text-foreground tabular-nums cursor-pointer outline-none transition-colors hover:border-accent focus:border-accent"
                  />
                  <button type="button" disabled={!(promptDate ?? todayIso)} onClick={() => commit(promptDate ?? todayIso)}
                    className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    Save
                  </button>
                </div>
                {/* Tapping the circle once marks it submitted — easy to do by
                    mistake, so the way back lives right here too. */}
                {asPaid && getStatus(pr) === "submitted" && (
                  <button type="button" onClick={() => { close(); cycleStatus(pr, "unpaid"); }}
                    className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                    <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5" /></svg>
                    Not submitted — undo
                  </button>
                )}
              </div>
              <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2" />
            </div>
          </div>
        );
      })()}

      {/* Group action menu — iOS-friendly bottom sheet */}
      {catActionId && (() => {
        const ci = cats.findIndex((c) => c.id === catActionId);
        const cat = cats[ci];
        if (!cat) return null;
        const close = () => setCatActionId(null);
        const catBills = grouped.map.get(cat.id) ?? [];
        return (
          <div className="fixed inset-0 z-[70] bg-black/30" onClick={close}>
            <div
              className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/3 sm:rounded-2xl sm:max-w-xs sm:w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 pt-4 pb-3 border-b border-border flex items-center gap-2.5">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${catDot(cat.color)}`} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{cat.name}</p>
                  <p className="text-xs text-faint tabular-nums mt-0.5">{catBills.length} bill{catBills.length !== 1 ? "s" : ""}</p>
                </div>
              </div>
              <div className="p-2">
                <button type="button" onClick={() => { close(); moveCat(cat.id, -1); }} disabled={ci === 0 || isPending}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground disabled:opacity-30 disabled:cursor-not-allowed">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" /></svg>
                  Move group up
                </button>
                <button type="button" onClick={() => { close(); moveCat(cat.id, 1); }} disabled={ci === cats.length - 1 || isPending}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground disabled:opacity-30 disabled:cursor-not-allowed">
                  <svg className="w-4 h-4 text-faint shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                  Move group down
                </button>
                <button type="button" onClick={() => { close(); openEditCat(cat); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  Edit group
                </button>
                <button type="button" onClick={() => { close(); onDeleteCat(cat); }}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-neg/10 active:bg-neg/10 text-sm flex items-center gap-3 text-neg">
                  <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" /></svg>
                  Delete group
                </button>
              </div>
              <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-2" />
            </div>
          </div>
        );
      })()}

      {/* Quick category picker — iOS-friendly bottom sheet */}
      {quickCatBillId && (
        <div className="fixed inset-0 z-[70] bg-black/30" onClick={() => setQuickCatBillId(null)}>
          <div
            className="fixed bottom-0 left-0 right-0 bg-card rounded-t-2xl shadow-2xl max-h-[70vh] overflow-y-auto sm:absolute sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:top-1/3 sm:rounded-2xl sm:max-w-xs sm:w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-border sticky top-0 bg-card rounded-t-2xl sm:rounded-t-2xl">
              <p className="text-sm font-semibold text-foreground">Move to group</p>
              <button type="button" onClick={() => setQuickCatBillId(null)} className="text-faint hover:text-foreground p-1">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="p-2">
              <button type="button" onClick={() => handleAssignCategory(quickCatBillId, null)}
                className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface text-sm flex items-center gap-3 text-muted active:bg-surface">
                <span className="w-4 h-4 rounded-full bg-surface shrink-0" />
                No group (Uncategorized)
              </button>
              {cats.map((cat) => (
                <button key={cat.id} type="button" onClick={() => handleAssignCategory(quickCatBillId, cat.id)}
                  className="w-full text-left px-3 py-3 rounded-xl hover:bg-surface active:bg-surface text-sm flex items-center gap-3 text-foreground">
                  <span className={`w-3 h-3 rounded-full shrink-0 ${catDot(cat.color)}`} />
                  {cat.name}
                </button>
              ))}
            </div>
            <div className="pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-0" />
          </div>
        </div>
      )}

      <BillModal
        open={modalOpen}
        initial={editing}
        accountNames={accountNames}
        categories={cats}
        onSave={async (id, payload) => {
          if (id) {
            await actions.updateBill(id, payload);
          } else {
            await actions.createBill(payload);
            if (fromSuggestion) await dismissBillSuggestion(fromSuggestion);
          }
        }}
        onClose={() => { setModalOpen(false); setFromSuggestion(null); }}
      />
      <CategoryModal
        key={editingCat?.id ?? "new"}
        open={catModalOpen}
        initial={editingCat}
        onSave={async (id, name, color) => {
          if (id) {
            await actions.updateCategory(id, name, color);
          } else {
            await actions.createCategory(name, color);
          }
        }}
        onClose={() => setCatModalOpen(false)}
      />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: "neg" | "pos" | "warn" | "muted" }) {
  const cls = tone === "neg" ? "text-neg" : tone === "pos" ? "text-pos" : tone === "warn" ? "text-warn" : "text-foreground";
  return (
    <div className="sm:px-5 sm:first:pl-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{label}</div>
      <div className={`text-xl sm:text-2xl font-bold tabular-nums mt-1 ${cls}`}>{value}</div>
    </div>
  );
}