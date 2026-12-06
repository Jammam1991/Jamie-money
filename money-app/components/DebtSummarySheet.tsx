"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  DEBT_TYPE_COLOR,
  DEBT_TYPE_LABEL,
  fmtApr,
  fmtMoney,
  isIntroActive,
  type DebtAccount,
} from "@/lib/debt";
import {
  getDebtSummaryData,
  type DebtSummaryData,
} from "@/lib/debt-summary-actions";
import { fmtLocalDate } from "@/lib/date-utils";

type Props = {
  account: DebtAccount;
  detailHref: string;
  open: boolean;
  onClose: () => void;
};

export function DebtSummarySheet({ account, detailHref, open, onClose }: Props) {
  const [data, setData] = useState<DebtSummaryData | null>(null);
  const [loading, setLoading] = useState(false);

  // Lock body scroll while open and load data on first open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    setLoading(true);
    let cancelled = false;
    getDebtSummaryData(account.id)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      document.body.style.overflow = prev;
    };
  }, [open, account.id]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const introActive = isIntroActive(account); // calendar days, not a day early
  const displayApr = introActive ? account.intro_rate! : account.interest_rate;
  const expiresLabel =
    introActive && account.intro_rate_expires
      ? fmtLocalDate(account.intro_rate_expires, {
          month: "short",
          year: "numeric",
        })
      : null;

  const utilization =
    data?.creditLimit && data.creditLimit > 0
      ? (account.balance / data.creditLimit) * 100
      : null;
  const utilizationTone =
    utilization == null
      ? "text-faint"
      : utilization >= 80
      ? "text-neg"
      : utilization >= 30
      ? "text-warn"
      : "text-pos";

  const showCreditLimit =
    account.type === "credit_card" || account.type === "line_of_credit";

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-modal="true"
      role="dialog"
    >
      <div
        className="bg-card w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl shadow-xl max-h-[90vh] overflow-y-auto animate-slide-up sm:animate-none"
        style={{
          animation: "slideUp 0.2s ease-out",
        }}
      >
        {/* Drag handle (mobile) */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-surface" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between px-5 pt-4 pb-3 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`inline-block w-3 h-3 rounded-full shrink-0 ${DEBT_TYPE_COLOR[account.type]}`}
              aria-hidden
            />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-foreground truncate">
                {account.name}
              </h2>
              <p className="text-[11px] text-muted truncate">
                {DEBT_TYPE_LABEL[account.type]}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-faint hover:text-foreground text-xl leading-none ml-2"
          >
            ✕
          </button>
        </div>

        {/* Big balance */}
        <div className="px-5 pt-4 pb-2 text-center">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            Current balance
          </p>
          <p className="text-3xl font-bold tabular-nums text-neg mt-1">
            {fmtMoney(account.balance)}
          </p>
        </div>

        {/* Stat grid */}
        <div className="grid grid-cols-2 gap-3 px-5 pt-3 pb-2">
          {/* APR */}
          <StatBox label="APR">
            {account.interest_rate > 0 || introActive ? (
              <div>
                <p className="text-base font-bold tabular-nums text-foreground">
                  {fmtApr(displayApr)}
                </p>
                {introActive && (
                  <p className="text-[10px] text-warn mt-0.5">
                    promo · then {fmtApr(account.interest_rate)} {expiresLabel}
                  </p>
                )}
                {!introActive && account.rate_type === "variable" && (
                  <p className="text-[10px] text-faint mt-0.5">variable</p>
                )}
              </div>
            ) : (
              <NotSet detailHref={detailHref} label="Add APR" />
            )}
          </StatBox>

          {/* Min payment */}
          <StatBox label="Min payment">
            {account.min_monthly_payment > 0 ? (
              <p className="text-base font-bold tabular-nums text-foreground">
                {fmtMoney(account.min_monthly_payment, { decimals: 0 })}
                <span className="text-[11px] font-medium text-faint">
                  /mo
                </span>
              </p>
            ) : (
              <NotSet detailHref={detailHref} label="Add min" />
            )}
          </StatBox>

          {/* Total interest */}
          <StatBox label="Interest paid (lifetime)">
            {loading ? (
              <Skeleton />
            ) : (
              <p className="text-base font-bold tabular-nums text-warn">
                {fmtMoney(data?.totalInterestPaid ?? 0, { decimals: 0 })}
              </p>
            )}
          </StatBox>

          {/* Total paid */}
          <StatBox label="Total paid">
            {loading ? (
              <Skeleton />
            ) : (
              <p className="text-base font-bold tabular-nums text-pos">
                {fmtMoney(data?.totalPaid ?? 0, { decimals: 0 })}
              </p>
            )}
          </StatBox>

          {/* Credit limit + utilization (cards / LOCs only) */}
          {showCreditLimit && (
            <>
              <StatBox label="Credit limit">
                {loading ? (
                  <Skeleton />
                ) : data?.creditLimit != null ? (
                  <p className="text-base font-bold tabular-nums text-foreground">
                    {fmtMoney(data.creditLimit, { decimals: 0 })}
                  </p>
                ) : (
                  <p className="text-sm text-faint">Not set</p>
                )}
              </StatBox>

              <StatBox label="Utilization">
                {loading ? (
                  <Skeleton />
                ) : utilization != null ? (
                  <div>
                    <p
                      className={`text-base font-bold tabular-nums ${utilizationTone}`}
                    >
                      {utilization.toFixed(0)}%
                    </p>
                    <div className="mt-1.5 h-1.5 w-full bg-surface rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          utilization >= 80
                            ? "bg-rose-500"
                            : utilization >= 30
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.min(100, utilization)}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-faint">—</p>
                )}
              </StatBox>
            </>
          )}
        </div>

        {/* Last payment */}
        <div className="px-5 pt-3 pb-1">
          <StatBox label="Last payment">
            {loading ? (
              <Skeleton />
            ) : data?.lastPayment ? (
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-base font-bold tabular-nums text-foreground">
                  {fmtMoney(data.lastPayment.amount, { decimals: 0 })}
                </p>
                <p className="text-xs text-muted">
                  {new Date(
                    data.lastPayment.date + "T12:00:00",
                  ).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </p>
              </div>
            ) : (
              <p className="text-sm text-faint">No payments logged yet</p>
            )}
          </StatBox>
        </div>

        {/* CTA */}
        <div className="px-5 pt-4 pb-5">
          <Link
            href={detailHref}
            onClick={onClose}
            className="flex items-center justify-center gap-1 w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors shadow-sm"
          >
            View Full Details
            <span aria-hidden>→</span>
          </Link>
        </div>
      </div>

      <style>{`
        @keyframes slideUp {
          from { transform: translateY(20px); opacity: 0.6; }
          to   { transform: translateY(0);    opacity: 1; }
        }
      `}</style>
    </div>
  );
}

function StatBox({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-surface border border-border rounded-xl px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
        {label}
      </p>
      {children}
    </div>
  );
}

function NotSet({
  detailHref,
  label,
}: {
  detailHref: string;
  label: string;
}) {
  return (
    <Link
      href={detailHref}
      className="text-sm text-pos font-semibold hover:underline"
    >
      {label} →
    </Link>
  );
}

function Skeleton() {
  return <div className="h-5 w-16 bg-surface rounded animate-pulse" />;
}