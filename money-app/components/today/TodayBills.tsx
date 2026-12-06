"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { TodayBill } from "@/lib/today";
import { ScopeTag } from "./ScopeTag";
import { SwipeActionsRow } from "@/components/SwipeActionsRow";
import { setTodayBillStatus, snoozeTodayBill } from "@/app/bills/actions";

// The rows of the Today tab's "Bills due" card. Tapping one opens a small
// summary on top of the page instead of leaving it; from there "Open in Bill
// Pay" goes to the full page, carrying `?back=` so Bill Pay can offer a
// Back button that lands here again. Swiping a row right shows "Paid"
// (dated on its due date), left shows "Snooze" (off the card for 5 days)
// and "Skip" (this month only); the pop-up has the other choices (paid
// today / on a picked day, submitted).

type Choice = { status: "paid" | "submitted" | "skipped" | "snoozed"; date?: string | null };

/** How long "Snooze" keeps a bill off the card. */
const SNOOZE_DAYS = 5;

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function money(n: number) {
  return "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
}

function shortDay(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

function longDay(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric",
  });
}

function relDay(iso: string, today: string): string {
  const off = Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  if (off === 1) return "tomorrow";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
}

function whenLabel(b: TodayBill, today: string) {
  if (b.dueDate === today) return "Due today";
  return b.dueDate < today ? `Was due ${shortDay(b.dueDate)}` : `Due ${relDay(b.dueDate, today)}`;
}

/** Bill Pay's address with `back` set to the page we're on now. */
export function useBillPayHref(href: string) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${pathname}?${search}` : pathname;
  return `${href}${href.includes("?") ? "&" : "?"}back=${encodeURIComponent(here)}`;
}

/** The "Bill Pay" link in the card header — same Back trip as the pop-up's. */
export function BillPayLink({ href }: { href: string }) {
  const to = useBillPayHref(href);
  return (
    <Link href={to} className="text-xs font-semibold" style={{ color: "#b23a2f" }}>
      Bill Pay
    </Link>
  );
}

export function TodayBillRows({ bills, today, href, mixed }: { bills: TodayBill[]; today: string; href: string; mixed: boolean }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [paidIds, setPaidIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const shown = bills.filter((b) => !paidIds.has(b.id));
  const open = shown.find((b) => b.id === openId) ?? null;

  function setStatus(b: TodayBill, c: Choice) {
    setError(null);
    setOpenId(null);
    setPaidIds((s) => new Set(s).add(b.id));
    const undo = () => setPaidIds((s) => { const n = new Set(s); n.delete(b.id); return n; });
    start(async () => {
      const r = await (c.status === "snoozed"
        ? snoozeTodayBill(b.id, b.dueDate, b.scope, addDays(today, SNOOZE_DAYS))
        : setTodayBillStatus(b.id, b.dueDate, b.scope, c.status, c.date)
      ).catch(() => ({ ok: false as const, message: "Couldn't save that." }));
      if (!r.ok) { undo(); setError(`${b.payee}: ${r.message}`); return; }
      router.refresh();
    });
  }

  if (shown.length === 0 && !error) {
    return <p className="px-4 py-3 border-t border-border text-sm text-muted">All paid.</p>;
  }

  return (
    <>
      <ul className="[&>li:first-child]:border-t-0">
        {shown.map((b) => {
          const late = b.dueDate < today;
          const paid = [{ label: "Paid", tone: "paid" as const, onClick: () => setStatus(b, { status: "paid" }) }];
          const skip = [
            { label: "Snooze", tone: "edit" as const, onClick: () => setStatus(b, { status: "snoozed" }) },
            { label: "Skip", tone: "muted" as const, onClick: () => setStatus(b, { status: "skipped" }) },
          ];
          return (
            <li key={b.id} className="border-t border-border">
              <SwipeActionsRow rounded="" leading={paid} actions={skip}>
                <button
                  type="button"
                  onClick={() => setOpenId(b.id)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-[15px] text-foreground truncate">{b.payee}</p>
                    <p className="text-xs mt-0.5 flex items-center gap-1.5">
                      {mixed && <ScopeTag scope={b.scope} />}
                      <span className={late ? "text-neg font-semibold" : b.dueDate === today ? "text-warn font-semibold" : "text-faint"}>
                        {whenLabel(b, today)}
                      </span>
                      {b.autopay && <span className="text-faint">· Autopay</span>}
                      {b.affectsCredit && !b.autopay && <span className="text-faint">· Affects credit</span>}
                    </p>
                  </div>
                  <p className="text-sm font-semibold tabular-nums text-foreground shrink-0">{money(b.amount)}</p>
                </button>
              </SwipeActionsRow>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="px-4 py-2 border-t border-border text-xs text-neg">{error}</p>}
      {open && <BillSummary bill={open} today={today} href={href} onClose={() => setOpenId(null)} onChoose={(c) => setStatus(open, c)} />}
    </>
  );
}

const OPT = "flex-1 px-3 py-2.5 rounded-lg border border-border text-sm font-semibold text-foreground hover:bg-surface";

function BillSummary({ bill, today, href, onClose, onChoose }: { bill: TodayBill; today: string; href: string; onClose: () => void; onChoose: (c: Choice) => void }) {
  const to = useBillPayHref(href);
  const late = bill.dueDate < today;
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(today);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows: [string, string][] = [
    ["Due", longDay(bill.dueDate)],
    ["Paid from", bill.payFrom || "Not set"],
    ["Autopay", bill.autopay ? "Yes" : "No"],
  ];
  if (bill.affectsCredit) rows.push(["Affects credit", "Yes — pay on time"]);

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${bill.payee} bill`}
        className="relative w-full sm:max-w-sm bg-card border border-border shadow-2xl rounded-t-2xl sm:rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-lg font-bold text-foreground truncate">{bill.payee}</p>
            <p className={`text-sm mt-0.5 ${late ? "text-neg font-semibold" : bill.dueDate === today ? "text-warn font-semibold" : "text-muted"}`}>
              {whenLabel(bill, today)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 p-1.5 -m-1 rounded-md text-muted hover:text-foreground">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <p className="text-3xl font-extrabold tabular-nums text-foreground mt-3">{money(bill.amount)}</p>

        <dl className="mt-4 divide-y divide-border border-t border-border">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <dt className="text-muted">{k}</dt>
              <dd className="text-foreground text-right">{v}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <dt className="text-muted">Side</dt>
            <dd><ScopeTag scope={bill.scope} /></dd>
          </div>
        </dl>

        <div className="mt-5 space-y-2">
          <button type="button" onClick={() => onChoose({ status: "paid" })} className="w-full px-3 py-2.5 rounded-lg text-sm font-semibold text-white" style={{ background: "var(--pos)" }}>
            Paid on due date · {shortDay(bill.dueDate)}
          </button>
          <div className="flex gap-2">
            {bill.dueDate !== today && (
              <button type="button" onClick={() => onChoose({ status: "paid", date: today })} className={OPT}>
                Paid today
              </button>
            )}
            <button type="button" onClick={() => setPicking((v) => !v)} className={OPT} aria-expanded={picking}>
              Paid on…
            </button>
          </div>
          {picking && (
            <div className="flex gap-2">
              <input
                type="date"
                value={picked}
                max={today}
                onChange={(e) => setPicked(e.target.value)}
                aria-label="Day it was paid"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border bg-card text-sm text-foreground"
              />
              <button type="button" disabled={!picked} onClick={() => onChoose({ status: "paid", date: picked })} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: "var(--pos)" }}>
                Save
              </button>
            </div>
          )}
          <button type="button" onClick={() => onChoose({ status: "snoozed" })} className={`${OPT} w-full`}>
            Not late — remind me in {SNOOZE_DAYS} days
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={() => onChoose({ status: "submitted" })} className={OPT}>
              Submitted
            </button>
            <button type="button" onClick={() => { if (confirm(`Skip ${bill.payee} this month?`)) onChoose({ status: "skipped" }); }} className={OPT}>
              Skip this month
            </button>
          </div>
          <Link href={to} className="block w-full px-3 py-2.5 rounded-lg text-sm font-semibold text-center" style={{ color: "#b23a2f" }}>
            Open in Bill Pay
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
