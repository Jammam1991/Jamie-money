"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { DebtAddedCashExplain, DebtAddedExplain } from "@/lib/debt-added";
import { CashShortfallPanel, DebtAddedExplainPanel } from "./DebtAddedExplain";

export type DebtTx = { date: string; name: string | null; amount: number; href: string };
/** Per-account drill-down transactions; `more` = older rows beyond the server cap. */
export type DebtTxsByAccount = Record<string, { txs: DebtTx[]; more: number }>;

// Debt histories span years (all-time balances), so dates carry the year.
function fmtDate(d: string) {
  return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
}
function fmt2(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Tack the "where I came from" marker onto a row's link.
 *
 * The hrefs arriving here are a mix: the business fallback below already
 * carries a query string, while a personal Debt Added row is a bare
 * `/personal/debt/<id>`. Hard-coding `&` glued `back=` straight onto the id
 * for the bare ones — `/personal/debt/<id>&back=%2Fpersonal` — so the route
 * looked up an account id that doesn't exist and rendered a 404. Every
 * paid-down account on the personal card hit it, since those are exactly the
 * rows with no drill-down, and a row without drill-down is the one rendered
 * as a plain link.
 */
function withBack(href: string, back: string) {
  return `${href}${href.includes("?") ? "&" : "?"}back=${encodeURIComponent(back)}`;
}

/**
 * "By account" rows for the Business Debt / New Debt Added cards. Each row
 * with drill-down data expands (chevron) to the individual journal
 * transactions behind its number — positive amounts grew the debt (rose),
 * negative ones paid it down (green). Same pattern as the budget/expense
 * category drill-downs.
 *
 * A row with an entry in `explainByAccount` (the personal/global Debt Added
 * card) opens to the full "how this was added" breakdown instead — start and
 * end balance, severance put back, and the charges behind it.
 */
export function DebtAccountList({
  rows,
  txsByAccount,
  explainByAccount,
  cashExplainByAccount,
}: {
  rows: { name: string; value: string; valueClass: string; href?: string }[];
  txsByAccount?: DebtTxsByAccount;
  explainByAccount?: Record<string, DebtAddedExplain>;
  /** "Short without severance" rows open to their own breakdown. */
  cashExplainByAccount?: Record<string, DebtAddedCashExplain>;
}) {
  const [openAcct, setOpenAcct] = useState<string | null>(null);
  const pathname = usePathname();

  return (
    <div className="space-y-0.5">
      {rows.map((row) => {
        const detail = txsByAccount?.[row.name];
        const txs = detail?.txs ?? [];
        const explain = explainByAccount?.[row.name];
        const cashExplain = cashExplainByAccount?.[row.name];
        const expandable = !!explain || !!cashExplain || txs.length > 0;
        const isOpen = openAcct === row.name;
        // Rows without drill-down data used to render dead (no chevron, no
        // click). They now link straight to the account's transaction history
        // so every row leads somewhere. Callers outside the business dashboard
        // (e.g. the personal Debt Added card) pass an explicit per-row href —
        // without it those rows would deep-link into /business/transactions.
        const fallbackHref =
          row.href ?? `/business/transactions?category=${encodeURIComponent(row.name)}&period=all_time`;
        const rowInner = (
          <>
            <span className="text-xs text-muted truncate text-left">{row.name}</span>
            <span className="flex items-center gap-1.5 ml-3 shrink-0">
              <span className={`text-xs font-semibold tabular-nums ${row.valueClass}`}>
                {row.value}
              </span>
              <svg
                className={`w-3.5 h-3.5 text-muted transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d={expandable ? "M19 9l-7 7-7-7" : "M9 5l7 7-7 7"}
                />
              </svg>
            </span>
          </>
        );
        const rowClass =
          "w-full flex items-center justify-between -mx-2 px-2 py-1.5 rounded-lg transition-colors hover:bg-surface cursor-pointer";
        return (
          <div key={row.name}>
            {expandable ? (
              <button
                type="button"
                onClick={() => setOpenAcct(isOpen ? null : row.name)}
                className={rowClass}
              >
                {rowInner}
              </button>
            ) : (
              <Link href={withBack(fallbackHref, pathname)} className={rowClass}>
                {rowInner}
              </Link>
            )}

            {isOpen && explain && (
              <DebtAddedExplainPanel name={row.name} explain={explain} back={pathname} />
            )}

            {isOpen && cashExplain && <CashShortfallPanel explain={cashExplain} back={pathname} />}

            {isOpen && !explain && !cashExplain && (
              <div className="mb-2 mt-0.5 border-l-2 border-accent/30 pl-3 max-h-44 overflow-y-auto overscroll-contain">
                <p className="text-[10px] text-faint pt-1">
                  {txs.length + (detail?.more ?? 0)}{" "}
                  {txs.length + (detail?.more ?? 0) === 1 ? "transaction" : "transactions"} behind this number ·
                  tap one to open it
                </p>
                <div className="space-y-1 py-1">
                  {txs.map((tx, i) => (
                    <Link
                      key={i}
                      href={withBack(tx.href, pathname)}
                      className="flex items-center justify-between gap-2 -mx-1 px-1 py-0.5 rounded hover:bg-accent/10 transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-xs text-muted truncate block">{tx.name || "—"}</span>
                        <span className="text-[10px] text-faint">{fmtDate(tx.date)}</span>
                      </div>
                      <span
                        className={`text-xs font-semibold shrink-0 tabular-nums ${
                          tx.amount > 0 ? "text-neg" : "text-pos"
                        }`}
                      >
                        {tx.amount > 0 ? "+" : "−"}${fmt2(Math.abs(tx.amount))}
                      </span>
                    </Link>
                  ))}
                  {detail && detail.more > 0 && (
                    <p className="text-[10px] text-faint pt-0.5">
                      + {detail.more} earlier transaction{detail.more === 1 ? "" : "s"}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
