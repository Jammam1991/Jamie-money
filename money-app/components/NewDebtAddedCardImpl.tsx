"use client";

import { useState } from "react";
import { DebtAccountList, type DebtTxsByAccount } from "./DebtAccountList";
import type { DebtAddedCashExplain, DebtAddedExplain } from "@/lib/debt-added";

export type NewDebtMonthBar = { month: string; amount: number; total: number };
export type NewDebtAccountRow = { name: string; amount: number; href?: string };
export type NewDebtSeries = { key: string; color: string };
export type NewDebtStackRow = Record<string, number | string>;

interface Props {
  totalInPeriod: number;
  monthBars: NewDebtMonthBar[];
  accounts: NewDebtAccountRow[];
  /** Per-account borrowing transactions in the period (drill-down). */
  txsByAccount?: DebtTxsByAccount;
  /**
   * Per-account "how this was added" breakdown (lib/debt-added.ts). When an
   * account has one, its row opens to that instead of the txsByAccount list.
   */
  explainByAccount?: Record<string, DebtAddedExplain>;
  /** Breakdown behind a "short without severance" row (lib/debt-added.ts). */
  cashExplainByAccount?: Record<string, DebtAddedCashExplain>;
  /** Accounts as coloured stack series (top N + "Other"). */
  series?: NewDebtSeries[];
  /** Monthly new-debt rows keyed by series name, for the stacked chart. */
  stack?: NewDebtStackRow[];
  periodLabel: string;
  /** Card heading. Personal uses "Debt Added" since its number is balance growth, not borrowing. */
  title?: string;
  /** Small caveat line under the chart. */
  note?: string;
  /**
   * The slice of the total that only moved between accounts — borrowed here to
   * pay off there, per the recorded refinance links. Shown as a caveat under
   * the headline so a shuffle can't read as new money owed.
   */
  movedInPeriod?: number;
  /**
   * What was actually taken on, from computeDebtAdded. It knows which moves
   * the total already nets (the paid-off account is in the list), so it must
   * win over "total minus moved", which subtracts those twice.
   */
  newMoneyInPeriod?: number;
  /**
   * How many of the scope's accounts had a balance reading covering the
   * selected period. Anything unmeasured contributed $0, so without this line
   * a period predating most of the statement history reads as "barely
   * borrowed" when it simply was never recorded.
   */
  coverage?: { measured: number; total: number; unmeasuredBalance: number };
  /** Debt added in the month before the period — the small up/down figure. */
  trend?: { label: string; amount: number } | null;
  /** Latest FICO score and its change over the last 30 days (null = no older score). */
  fico?: { score: number; change: number | null } | null;
  /**
   * With the "S" switch on: debt payments the severance made in the period,
   * already put back into the total (lib/severance-debt.ts). Said on the card
   * because it's an estimate, not a measured balance.
   */
  severancePaidDown?: number;
  /**
   * With the "S" switch on: how far the account the severance landed in would
   * have run short without it, already in the total as a row of its own.
   */
  severanceShortfall?: number;
}

/** A tiny up/down figure. `goodWhenUp` decides the colour of the arrow chip. */
function Trend({ value, text, goodWhenUp }: { value: number; text: string; goodWhenUp: boolean }) {
  const up = value > 0;
  const flat = Math.round(value) === 0;
  const good = flat ? null : up === goodWhenUp;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <span
        className="inline-flex items-center justify-center rounded px-1 text-[10px] font-extrabold leading-[14px]"
        style={{
          background: good == null ? "rgba(255,255,255,0.22)" : good ? "rgba(255,255,255,0.95)" : "rgba(0,0,0,0.22)",
          color: good ? "#2f6f4e" : "#fff",
        }}
        aria-hidden
      >
        {flat ? "–" : up ? "▲" : "▼"}
      </span>
      {text}
    </span>
  );
}

function fmt0(n: number) {
  return Math.round(Math.abs(n)).toLocaleString("en-US");
}

export function NewDebtAddedCard({ totalInPeriod, accounts, txsByAccount, explainByAccount, cashExplainByAccount, periodLabel, title = "New Debt Added", note, movedInPeriod = 0, newMoneyInPeriod, coverage, trend, fico, severancePaidDown = 0, severanceShortfall = 0 }: Props) {
  // Open by default: the by-account list IS the answer to "what was added",
  // and a collapsed card behind a small chevron read as "no breakdown".
  const [open, setOpen] = useState(true);
  const hasAccounts = accounts.length > 0;
  const moved = Math.round(movedInPeriod);
  const newMoney = newMoneyInPeriod != null
    ? Math.round(newMoneyInPeriod)
    : Math.max(0, Math.round(totalInPeriod) - moved);
  // The band carries the verdict. Debt falling is the good outcome, so it goes
  // green; debt growing goes red. A single green card under every reading was
  // the old behaviour and it quietly congratulated you for borrowing.
  const fell = totalInPeriod < 0;
  const band = fell ? "var(--accent)" : "var(--neg)";

  return (
    <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: "0 1px 3px rgba(60,40,20,0.07)" }}>
      {/* Header — a filled band, so the figure leads instead of the label. */}
      <button
        onClick={() => hasAccounts && setOpen((o) => !o)}
        className={`w-full text-left px-5 pt-5 pb-4 flex items-start justify-between gap-3 ${hasAccounts ? "cursor-pointer" : "cursor-default"}`}
        style={{ background: band, color: "#fff" }}
        disabled={!hasAccounts}
      >
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "rgba(255,255,255,0.85)" }}>
            {title} · {periodLabel}
          </p>
          <p className="text-[2.5rem] sm:text-5xl leading-none font-extrabold tabular-nums tracking-[-0.03em] mt-2.5">
            {fell ? "−" : ""}${fmt0(totalInPeriod)}
          </p>
          {(trend || fico) && (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold" style={{ color: "rgba(255,255,255,0.92)" }}>
              {trend && (
                <Trend
                  value={trend.amount}
                  goodWhenUp={false}
                  text={`${Math.round(trend.amount) < 0 ? "−" : ""}$${fmt0(trend.amount)} in ${trend.label}`}
                />
              )}
              {fico &&
                (fico.change == null ? (
                  <span className="tabular-nums">FICO {fico.score}</span>
                ) : (
                  <Trend
                    value={fico.change}
                    goodWhenUp
                    text={`FICO ${fico.score} (${fico.change > 0 ? "+" : fico.change < 0 ? "−" : "±"}${Math.abs(fico.change)} in 30 days)`}
                  />
                ))}
            </p>
          )}
          {(Math.round(severancePaidDown) > 0 || Math.round(severanceShortfall) > 0) && (
            <p className="text-[11px] mt-2.5 leading-snug" style={{ color: "rgba(255,255,255,0.88)" }}>
              {Math.round(severancePaidDown) > 0 && (
                <>
                  Without the <span className="font-bold text-white">${fmt0(severancePaidDown)}</span> the
                  severance paid toward debt
                </>
              )}
              {Math.round(severancePaidDown) > 0 && Math.round(severanceShortfall) > 0 && ", plus "}
              {Math.round(severanceShortfall) > 0 && (
                <>
                  <span className="font-bold text-white">${fmt0(severanceShortfall)}</span> your checking
                  would have run short without it
                </>
              )}{" "}
              (estimated)
            </p>
          )}
          {/* Gross growth answers "what grew" but overstates what you took on:
              a line paid off with borrowed money grew on both sides. Suppressed
              when the period ended DOWN — there is no new debt left to explain
              away, and "$0 new money" under a negative headline reads as though
              something still grew. */}
          {moved > 0 && Math.round(totalInPeriod) > 0 && (
            <p className="text-[11px] mt-2.5" style={{ color: "rgba(255,255,255,0.85)" }}>
              <span className="font-bold text-white">${fmt0(newMoney)}</span> new money ·{" "}
              ${fmt0(moved)} moved between accounts
            </p>
          )}
          {/* A period older than the statement history measures only the few
              accounts that have readings, so the total reads far too low.
              Say so on the face of the card rather than under the chart. */}
          {coverage && coverage.measured < coverage.total && (
            <p className="text-[11px] mt-2.5 leading-snug" style={{ color: "rgba(255,255,255,0.88)" }}>
              Only {coverage.measured} of {coverage.total} accounts have balance history for this
              period — ${fmt0(coverage.unmeasuredBalance)}{" "}
              of balances couldn&apos;t be measured, so the real figure is higher.
            </p>
          )}
        </div>
        {hasAccounts && (
          <svg
            className={`w-4 h-4 shrink-0 mt-1 ml-2 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            style={{ color: "rgba(255,255,255,0.85)" }}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>

      {/* The per-account bar chart used to sit here; removed 10/03/2026 at
          Chris's request. The tap-to-open account list below covers it. */}
      {note && (
        <div className="px-4 pb-4 pt-3">
          <p className="text-[10px] text-faint px-1 leading-snug">{note}</p>
        </div>
      )}

      {/* Expandable per-account breakdown */}
      {open && hasAccounts && (
        <div className="border-t border-border px-5 pb-4 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            By account
          </p>
          <p className="text-[11px] text-muted mb-2">
            Tap an account to see how its debt was added.
          </p>
          <DebtAccountList
            rows={accounts.map((acct) => ({
              name: acct.name,
              value: `${acct.amount < 0 ? "−" : "+"}$${fmt0(acct.amount)}`,
              valueClass: acct.amount < 0 ? "text-pos" : "text-neg",
              ...(acct.href ? { href: acct.href } : {}),
            }))}
            txsByAccount={txsByAccount}
            explainByAccount={explainByAccount}
            cashExplainByAccount={cashExplainByAccount}
          />
        </div>
      )}
    </div>
  );
}