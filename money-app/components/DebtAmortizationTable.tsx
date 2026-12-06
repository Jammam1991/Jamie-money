"use client";

import { useMemo, useState } from "react";
import {
  fmtMoney,
  fmtPayoff,
  YTD_SNAPSHOT_NOTE,
  type DebtAccount,
  type DebtHistoryEntry,
} from "@/lib/debt";

type AmortRow = {
  month: string; // "2024-03"
  label: string; // "Mar 2024"
  payment: number;
  interest: number;
  principal: number;
  balance: number;
  isPast: boolean;
  isCurrent: boolean;
  isActual: boolean;
};

const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function nextYM(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

function buildSchedule(
  account: DebtAccount,
  history: DebtHistoryEntry[],
  now: Date,
  scheduledPayment: number,
): AmortRow[] {
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  // One row per month: payments and interest add up across every entry that
  // month, the balance is the latest one. Keeping only the latest entry let a
  // month-end balance check ($0 paid, $0 interest) hide the statement row.
  // YTD snapshots are skipped: a fake Jan-1 balance and cumulative interest.
  const histByMonth = new Map<
    string,
    { date: string; balance: number; payment_made: number; interest_charged: number }
  >();
  for (const h of history) {
    if (h.note === YTD_SNAPSHOT_NOTE) continue;
    const month = h.date.slice(0, 7);
    const existing = histByMonth.get(month);
    if (!existing) {
      histByMonth.set(month, {
        date: h.date,
        balance: h.balance,
        payment_made: h.payment_made,
        interest_charged: h.interest_charged,
      });
      continue;
    }
    existing.payment_made += h.payment_made;
    existing.interest_charged += h.interest_charged;
    if (h.date >= existing.date) {
      existing.date = h.date;
      existing.balance = h.balance;
    }
  }

  const rows: AmortRow[] = [];

  // Past rows from actual payment history
  const pastMonths = [...histByMonth.keys()].filter((m) => m < currentMonth).sort();
  for (const month of pastMonths) {
    const h = histByMonth.get(month)!;
    rows.push({
      month,
      label: monthLabel(month),
      payment: h.payment_made,
      interest: h.interest_charged,
      principal: Math.max(0, h.payment_made - h.interest_charged),
      balance: h.balance,
      isPast: true,
      isCurrent: false,
      isActual: true,
    });
  }

  // Project forward from current balance through payoff (cap at 480 months = 40 years)
  const monthlyRate = account.interest_rate / 100 / 12;
  let balance = account.balance;
  let ym = currentMonth;

  // No payment on file means no schedule, not 40 years of a flat balance.
  for (let i = 0; scheduledPayment > 0 && i < 480 && balance > 0.005; i++) {
    const interest = monthlyRate > 0 ? balance * monthlyRate : 0;
    const payment = Math.min(scheduledPayment, balance + interest);
    const principal = Math.max(0, payment - interest);
    balance = Math.max(0, balance - principal);

    rows.push({
      month: ym,
      label: monthLabel(ym),
      payment,
      interest,
      principal,
      balance,
      isPast: false,
      isCurrent: ym === currentMonth,
      isActual: histByMonth.has(ym),
    });

    ym = nextYM(ym);
  }

  return rows;
}

export function DebtAmortizationTable({
  account,
  history,
}: {
  account: DebtAccount;
  history: DebtHistoryEntry[];
}) {
  const now = useMemo(() => new Date(), []);
  const [paymentStr, setPaymentStr] = useState(() =>
    account.min_monthly_payment > 0 ? String(account.min_monthly_payment) : "",
  );
  const payment = Math.max(0, parseFloat(paymentStr.replace(/[$,]/g, "")) || 0);
  const rows = useMemo(() => buildSchedule(account, history, now, payment), [account, history, now, payment]);
  const [showAll, setShowAll] = useState(false);

  const paidOff = account.balance <= 0.005;
  const noPayment = payment <= 0 && !paidOff;

  // Nothing owed and no history: the only way to reach here with no rows.
  if (rows.length === 0 && !noPayment) {
    return (
      <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
          Amortization Schedule
        </p>
        <p className="text-sm text-faint">Paid off — nothing left to schedule.</p>
      </div>
    );
  }

  const isRevolvingLoc = account.type === "line_of_credit";
  const pastRows = rows.filter((r) => r.isPast);
  const futureRows = rows.filter((r) => !r.isPast);

  const monthlyInterestNow = account.balance * (account.interest_rate / 100 / 12);
  // Read off the schedule itself: a payment a hair over the interest (the
  // Fathers Loan) still never reaches zero inside the 40-year cap.
  const reachesZero = futureRows.length > 0 && futureRows[futureRows.length - 1].balance <= 0.005;
  const neverPaysOff = payment > 0 && !paidOff && !reachesZero;
  const totalProjectedInterest = futureRows.reduce((s, r) => s + r.interest, 0);
  const totalProjectedPayments = futureRows.reduce((s, r) => s + r.payment, 0);

  // Show last 6 past months + first 12 future months by default
  const visiblePast = showAll ? pastRows : pastRows.slice(-6);
  const visibleFuture = showAll ? futureRows : futureRows.slice(0, 12);
  const hiddenPast = pastRows.length - visiblePast.length;
  const hiddenFuture = futureRows.length - visibleFuture.length;

  const tableTitle = isRevolvingLoc ? "Payoff Projection" : "Amortization Schedule";

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            {tableTitle}
          </p>
          <p className="text-[10px] text-faint mt-0.5">
            {account.interest_rate > 0 ? `${account.interest_rate}% APR · ` : ""}
            {paidOff
              ? "paid off"
              : noPayment
                ? "no monthly payment on file"
                : neverPaysOff
                  ? "won't pay off at this amount"
                  : `${futureRows.length} months to payoff`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-[10px] font-semibold text-muted uppercase tracking-wider whitespace-nowrap">
            Monthly payment
          </label>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-faint pointer-events-none">$</span>
            <input
              type="number"
              min="0"
              step="50"
              value={paymentStr}
              onChange={(e) => setPaymentStr(e.target.value)}
              className="w-28 pl-6 pr-2 py-1.5 text-sm tabular-nums text-right border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-400 bg-card"
            />
          </div>
        </div>
      </div>

      {neverPaysOff && (
        <div className="mb-3 flex items-center gap-2 bg-neg/10 border border-neg/30 rounded-lg px-3 py-2 text-xs text-neg">
          <span>⚠</span>
          <span>
            {payment <= monthlyInterestNow
              ? <>Monthly interest is {fmtMoney(monthlyInterestNow)} — your payment doesn&apos;t cover it. Increase to at least {fmtMoney(Math.ceil(monthlyInterestNow / 10) * 10 + 1)} to make progress.</>
              : <>Monthly interest is {fmtMoney(monthlyInterestNow)} — only {fmtMoney(payment - monthlyInterestNow)} of this payment comes off the balance, so it isn&apos;t paid off within 40 years.</>}
          </span>
        </div>
      )}

      {noPayment && (
        <p className="mb-3 text-xs text-faint">
          Enter a monthly payment to see when this pays off.
        </p>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-xs min-w-[480px]">
            <thead>
              <tr className="text-faint border-b border-border">
                <th className="text-left px-2 py-1.5 font-semibold">Month</th>
                <th className="text-right px-2 py-1.5 font-semibold">Payment</th>
                <th className="text-right px-2 py-1.5 font-semibold">Interest</th>
                <th className="text-right px-2 py-1.5 font-semibold">Principal</th>
                <th className="text-right px-2 py-1.5 font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody>
              {hiddenPast > 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-1.5 text-center text-faint">
                    <button
                      type="button"
                      onClick={() => setShowAll(true)}
                      className="hover:text-muted transition-colors"
                    >
                      ↑ {hiddenPast} earlier {hiddenPast === 1 ? "payment" : "payments"} — show all
                    </button>
                  </td>
                </tr>
              )}

              {visiblePast.map((row) => (
                <tr
                  key={row.month}
                  className="border-b border-border bg-pos/10"
                >
                  <td className="px-2 py-1.5 text-muted font-medium flex items-center gap-1.5">
                    <span className="text-pos text-[10px]">✓</span>
                    {row.label}
                    {row.isActual && (
                      <span className="text-[9px] text-pos bg-pos/10 px-1 py-0.5 rounded font-semibold">actual</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right text-foreground tabular-nums">{fmtMoney(row.payment)}</td>
                  <td className="px-2 py-1.5 text-right text-warn tabular-nums">{fmtMoney(row.interest)}</td>
                  <td className="px-2 py-1.5 text-right text-pos tabular-nums">{fmtMoney(row.principal)}</td>
                  <td className="px-2 py-1.5 text-right text-foreground tabular-nums font-medium">{fmtMoney(row.balance)}</td>
                </tr>
              ))}

              {pastRows.length > 0 && futureRows.length > 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-faint bg-surface border-y border-border">
                    Projected — starting from current balance of {fmtMoney(account.balance)}
                  </td>
                </tr>
              )}

              {visibleFuture.map((row) => (
                <tr
                  key={row.month}
                  className={`border-b border-border ${row.isCurrent ? "bg-warn/10 font-semibold" : ""}`}
                >
                  <td className="px-2 py-1.5 text-muted">
                    {row.label}
                    {row.isCurrent && (
                      <span className="ml-1.5 text-[9px] text-warn bg-warn/10 px-1 py-0.5 rounded font-semibold">current</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right text-foreground tabular-nums">{fmtMoney(row.payment)}</td>
                  <td className="px-2 py-1.5 text-right text-warn tabular-nums">{fmtMoney(row.interest)}</td>
                  <td className="px-2 py-1.5 text-right text-accent tabular-nums">{fmtMoney(row.principal)}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums font-medium ${row.balance === 0 ? "text-pos" : "text-foreground"}`}>
                    {row.balance === 0 ? "Paid off" : fmtMoney(row.balance)}
                  </td>
                </tr>
              ))}

              {hiddenFuture > 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-1.5 text-center text-faint">
                    <button
                      type="button"
                      onClick={() => setShowAll(true)}
                      className="hover:text-muted transition-colors"
                    >
                      ↓ {hiddenFuture} more projected {hiddenFuture === 1 ? "month" : "months"} — show all
                    </button>
                  </td>
                </tr>
              )}

              {showAll && (hiddenPast > 0 || hiddenFuture > 0) && (
                <tr>
                  <td colSpan={5} className="px-2 py-1.5 text-center text-faint">
                    <button
                      type="button"
                      onClick={() => setShowAll(false)}
                      className="hover:text-muted transition-colors text-xs"
                    >
                      Show less
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {!neverPaysOff && futureRows.length > 0 && (
        <div className="mt-4 pt-4 border-t border-border grid grid-cols-3 gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-0.5">Total interest</p>
            <p className="text-base font-bold tabular-nums text-warn">{fmtMoney(totalProjectedInterest)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-0.5">Total payments</p>
            <p className="text-base font-bold tabular-nums text-foreground">{fmtMoney(totalProjectedPayments)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-0.5">Payoff in</p>
            <p className="text-base font-bold text-pos">{fmtPayoff(futureRows.length)}</p>
          </div>
        </div>
      )}
    </div>
  );
}