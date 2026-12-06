"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { cfIsCardLike, cfTypeLabel, type CfAcctOption, type CfAcctProjection, type CfActions, type CfDayEntry, type CfTxItem } from "./types";
import { CfRowSheet, cfRowIsActionable, type CfRowContext } from "./CfRowSheet";
import { usePastDueExcluded, pastDueRowKey, adjustProjection } from "./pastDueExclusions";
import { todayLocalISO } from "@/lib/date-utils";
import { fmtDay, fmtMoney, fmtSigned, isInflow } from "./format";
import { useCollapsed, toggleCollapsed } from "./collapse";

/**
 * One account's 90-day forecast, as a single card.
 *
 * Design rules this file follows:
 *  • ONE row renderer. There used to be a phone copy and a desktop copy of every
 *    row, which is how they drifted apart. The grid just changes shape at `sm`.
 *  • ONE way to change a row: tap it. Everything (amount, date, move, match,
 *    remove, member breakdown) lives in CfRowSheet.
 *  • Colour means something. Green = money in, red = a negative balance, amber =
 *    expected but not cleared. Nothing else is coloured.
 */

const GRID = "grid grid-cols-[3.25rem_minmax(0,1fr)_auto] sm:grid-cols-[4.5rem_minmax(0,1fr)_8.5rem_7.5rem] gap-x-3 sm:gap-x-4";

export function CfAccountSection({
  acct,
  acctOptions,
  actions,
}: {
  acct: CfAcctProjection;
  acctOptions: CfAcctOption[];
  actions: CfActions;
}) {
  const isCard = cfIsCardLike(acct.type);
  const creditLimit = acct.creditLimit;
  const canToggle = isCard && creditLimit != null && creditLimit > 0;
  const [showAvailable, setShowAvailable] = useState(false);
  const [sheet, setSheet] = useState<CfRowContext | null>(null);
  const collapsed = useCollapsed(acct.path);

  // Prefer Plaid's available_balance (it accounts for pending charges); fall
  // back to credit_limit − balance.
  const todayAvailable = canToggle ? (acct.availableBalance ?? creditLimit! - acct.balance) : null;
  const ccHasCredit = isCard && acct.balance < 0;

  // ── Past-due "count this?" toggles ─────────────────────────────────────────
  // Unchecking an expected row pulls it out of the running balance (and the
  // forecast that follows) without deleting anything — a reversible what-if.
  const excluded = usePastDueExcluded(acct.path);
  const { adjustedPastDue, adjustedMonths, overallNegative, firstNegativeDate } =
    useMemo(() => adjustProjection(acct, excluded), [acct, excluded]);

  // Anything dated before today is genuinely late; anything dated TODAY simply
  // hasn't cleared yet. They share one group — both are "expected, not cleared".
  const attention: CfDayEntry[] = adjustedPastDue;

  const displayBalance = showAvailable && todayAvailable != null ? todayAvailable : acct.balance;
  const balanceIsBad = showAvailable && todayAvailable != null
    ? todayAvailable <= 0
    : !ccHasCredit && acct.balance < 0;

  function openRow(item: CfTxItem, date: string, countKey?: string) {
    if (!cfRowIsActionable(item)) return;
    setSheet({ item, date, accountPath: acct.path, isCard, countKey });
  }

  return (
    <section className="rounded-2xl border border-border bg-card overflow-hidden">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5">
        <button
          type="button"
          onClick={() => toggleCollapsed(acct.path)}
          aria-expanded={!collapsed}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            className={`w-4 h-4 shrink-0 text-faint group-hover:text-muted transition-transform ${collapsed ? "-rotate-90" : ""}`}
            aria-hidden="true"
          >
            <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
          </svg>
          <span className="min-w-0">
            <span className="flex items-baseline gap-2">
              <span className="text-base font-bold text-foreground truncate">{acct.name}</span>
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-faint">
                {cfTypeLabel(acct.type)}
              </span>
            </span>
            {!isCard && (
              <span className={`block text-xs mt-0.5 ${overallNegative ? "text-neg font-semibold" : "text-muted"}`}>
                {overallNegative && firstNegativeDate
                  ? `Runs out ${fmtDay(firstNegativeDate)}`
                  : "Stays positive for 90 days"}
              </span>
            )}
          </span>
        </button>

        <div className="shrink-0 text-right">
          <p className={`text-xl font-bold tabular-nums leading-tight ${balanceIsBad ? "text-neg" : "text-foreground"}`}>
            {fmtMoney(displayBalance)}
          </p>
          {canToggle ? (
            <button
              type="button"
              onClick={() => setShowAvailable((v) => !v)}
              className="text-[11px] text-faint hover:text-muted transition-colors"
            >
              {showAvailable
                ? `available${acct.balanceEstimated ? " (est.)" : ""} · show owed`
                : "owed · show available"}
            </button>
          ) : (
            <p className="text-[11px] text-faint">
              {isCard ? (ccHasCredit ? "credit" : "owed") : "today"}
            </p>
          )}
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      {!collapsed && (
        !acct.hasActivity ? (
          <div className="px-5 py-10 text-center border-t border-border">
            <p className="text-sm text-faint mb-2">Nothing coming up.</p>
            <Link href={actions.recurringHref} className="text-xs font-semibold text-accent underline underline-offset-2">
              Add a repeating item →
            </Link>
          </div>
        ) : (
          <div className="border-t border-border">
            {/* Expected but not cleared */}
            {attention.length > 0 && (
              <WaitingGroup
                days={attention}
                isCard={isCard}
                excluded={excluded}
                onOpen={openRow}
              />
            )}

            {/* Column labels — desktop only; the phone layout is self-evident. */}
            <div className={`${GRID} hidden sm:grid px-5 py-1.5 border-b border-border/70`}>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">Date</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">What</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-faint text-right">Amount</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-faint text-right">
                {showAvailable ? "Available" : "Balance"}
              </span>
            </div>

            {/* The forecast */}
            {adjustedMonths.map((month) => (
              <div key={month.key}>
                <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2 bg-surface/60 border-b border-border/70">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted">{month.label}</span>
                  {month.goesNegative && <span className="text-[11px] font-semibold text-neg">goes negative</span>}
                </div>
                {month.days.map((day, dayIndex) => {
                  const bal = showAvailable && canToggle ? creditLimit! - day.endingBalance : day.endingBalance;
                  const bad = showAvailable && canToggle ? bal <= 0 : day.endingBalance < 0;
                  return (
                    <div key={day.date} className={dayIndex > 0 ? "border-t border-border/50" : ""}>
                      {day.items.map((item, i) => (
                        <Row
                          key={`${day.date}-${i}`}
                          item={item}
                          date={day.date}
                          showDate={i === 0}
                          isCard={isCard}
                          balance={i === day.items.length - 1 ? bal : null}
                          balanceBad={bad}
                          onOpen={() => openRow(item, day.date)}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )
      )}

      {sheet && (
        <CfRowSheet ctx={sheet} acctOptions={acctOptions} actions={actions} onClose={() => setSheet(null)} />
      )}
    </section>
  );
}

// ─── Waiting to clear ───────────────────────────────────────────────────────
//
// Money the forecast expected by today that the bank feed hasn't shown yet.
// Kept deliberately plain: one total, one line per payment saying when it was
// due, one balance at the end. The old version packed a date column, a
// truncated name, a Late/Today chip, a chevron, a filled ✓ box (which read as
// "done" when it meant "counted") and a running balance into every row.
// "Don't count this one" now lives in the row sheet with everything else.

function daysBetween(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

function WaitingGroup({
  days,
  isCard,
  excluded,
  onOpen,
}: {
  days: CfDayEntry[];
  isCard: boolean;
  excluded: Set<string>;
  onOpen: (item: CfTxItem, date: string, countKey?: string) => void;
}) {
  const today = todayLocalISO();
  const rows = days.flatMap((day) =>
    day.items.map((item) => {
      const key = pastDueRowKey(item, day.date);
      return { item, dayDate: day.date, key, off: !item.alreadyOut && excluded.has(key) };
    }),
  );
  // What's still pending and counted — already-out money is in today's balance,
  // left-out rows are a what-if the user switched off.
  const pending = rows.filter((r) => !r.item.alreadyOut && !r.off);
  const total = pending.reduce((n, r) => n + r.item.amount, 0);
  const balanceAfter = days[days.length - 1].endingBalance;
  const anyLate = rows.some((r) => r.item.pastDue && !r.item.alreadyOut);

  return (
    <div className="border-b border-border bg-warn/[0.05]">
      <div className="flex items-start justify-between gap-3 px-4 sm:px-5 pt-3 pb-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-foreground">
            {anyLate ? "Not cleared yet" : "Due today"}
          </p>
          <p className="text-xs text-muted mt-0.5">
            {pending.length === 0
              ? "None of these are counted below"
              : `${pending.length} ${pending.length === 1 ? "payment" : "payments"} · already counted below`}
          </p>
        </div>
        {pending.length > 0 && (
          <p className="shrink-0 text-sm font-bold tabular-nums text-foreground">
            {fmtSigned(total, isCard)}
          </p>
        )}
      </div>

      <ul>
        {rows.map(({ item, dayDate, key, off }, i) => {
          const due = item.expectedDate ?? dayDate;
          const late = daysBetween(due, today);
          const actionable = cfRowIsActionable(item);
          const inflow = isInflow(item.amount, isCard);
          const status = item.bankCleared
            ? `Due ${fmtDay(due)} · bank balance already shows it`
            : item.alreadyOut
            ? `Due ${fmtDay(due)} · marked as already out`
            : off
              ? `Due ${fmtDay(due)} · not counted`
              : late > 0
                ? `Due ${fmtDay(due)} · ${late} ${late === 1 ? "day" : "days"} late`
                : "Due today";
          const quiet = item.alreadyOut || off;
          return (
            <li key={`${key}-${i}`}>
              <button
                type="button"
                disabled={!actionable}
                onClick={() => onOpen(item, dayDate, item.alreadyOut ? undefined : key)}
                className="w-full flex items-center gap-3 px-4 sm:px-5 py-2.5 text-left enabled:hover:bg-warn/[0.06] transition-colors"
              >
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm leading-snug break-words ${quiet ? "text-faint" : "text-foreground"}`}>
                    {item.label}
                  </span>
                  <span className={`block text-xs mt-0.5 ${!quiet && late > 0 ? "text-warn font-medium" : "text-faint"}`}>
                    {status}
                  </span>
                </span>
                <span className={`shrink-0 text-sm font-semibold tabular-nums ${
                  quiet ? "text-faint line-through" : inflow ? "text-pos" : "text-foreground"
                }`}>
                  {fmtSigned(item.amount, isCard)}
                </span>
                {actionable && (
                  <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden className="w-4 h-4 shrink-0 text-faint">
                    <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.168 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z" clipRule="evenodd" />
                  </svg>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5 border-t border-warn/20">
        <span className="text-xs text-muted">Balance once these clear</span>
        <span className={`text-sm font-bold tabular-nums ${!isCard && balanceAfter < 0 ? "text-neg" : "text-foreground"}`}>
          {fmtMoney(balanceAfter)}
        </span>
      </div>
    </div>
  );
}

// ─── One projected row ───────────────────────────────────────────────────────

function Row({
  item,
  date,
  showDate,
  isCard,
  balance,
  balanceBad,
  onOpen,
}: {
  item: CfTxItem;
  date: string;
  /** Only the first row of a day prints the date. */
  showDate: boolean;
  isCard: boolean;
  /** Running balance, printed on the last row of a day only. */
  balance: number | null;
  balanceBad: boolean;
  onOpen: () => void;
}) {
  const actionable = cfRowIsActionable(item);
  const inflow = isInflow(item.amount, isCard);
  const extras = (item.members?.length ?? 0) + (item.coaches?.length ?? 0);

  return (
    <div
      role={actionable ? "button" : undefined}
      tabIndex={actionable ? 0 : undefined}
      onClick={actionable ? onOpen : undefined}
      onKeyDown={actionable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } } : undefined}
      className={`${GRID} items-center px-4 sm:px-5 py-2.5 ${
        actionable ? "cursor-pointer hover:bg-surface/70 transition-colors" : ""
      }`}
    >
      <span className={`text-xs font-medium tabular-nums text-faint ${showDate ? "" : "opacity-0"}`}>
        {fmtDay(date)}
      </span>

      <span className="min-w-0 flex items-center gap-2">
        <span className="truncate text-sm text-foreground" title={item.label}>{item.label}</span>
        {extras > 0 && (
          <span className="shrink-0 text-[10px] text-faint">{extras} items</span>
        )}
        {item.hasOverride && (
          <span className="shrink-0 text-[10px] text-faint" title="Changed just for this date">edited</span>
        )}
        {/* Rows open a sheet with edit / skip / hide. Nothing on screen said so,
            so "there's no way to remove this line" was a fair reading. */}
        {actionable && (
          <span aria-hidden className="shrink-0 text-[11px] leading-none text-faint">&rsaquo;</span>
        )}
      </span>

      <span className="flex items-center justify-end gap-2 text-right">
        <span className="min-w-0">
          <span className={`block text-sm font-semibold tabular-nums ${
            inflow ? "text-pos" : "text-foreground"
          }`}>
            {fmtSigned(item.amount, isCard)}
          </span>
          {/* Phones stack the running balance under the amount. */}
          {balance != null && (
            <span className={`sm:hidden block text-[11px] tabular-nums ${balanceBad ? "text-neg" : "text-faint"}`}>
              {fmtMoney(balance)}
            </span>
          )}
        </span>
      </span>

      <span className="hidden sm:block text-right">
        {balance != null && (
          <span className={`text-sm font-semibold tabular-nums ${balanceBad ? "text-neg" : "text-muted"}`}>
            {fmtMoney(balance)}
          </span>
        )}
      </span>
    </div>
  );
}
