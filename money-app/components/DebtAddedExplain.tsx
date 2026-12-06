"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import type { DebtAddedCashExplain, DebtAddedExplain, DebtAddedExplainTx } from "@/lib/debt-added";

// "How this account's debt was added" — the panel a By account row opens to on
// the Debt Added card (Personal and Global). Kept deliberately short:
//   1. one line: the balance move that makes the row's figure. Under "No
//      severance" that's the balance without the severance-funded payments,
//      with a faint note saying what was left out — no severance math on show
//      (Chris, 2026-11-30: "Why is this still showing severance calculations
//      when the toggle is clearly no severance");
//   2. everything else (charges, payments, balances) behind "Show details".

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function longDate(d: string) {
  return `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
}
function shortDate(d: string, refYear: string) {
  const md = `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
  return d.slice(0, 4) === refYear ? md : `${md}, ${d.slice(0, 4)}`;
}
function slashDate(d: string) {
  return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
}
function usd0(n: number) {
  return `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}
function usd2(n: number) {
  return `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function signed0(n: number) {
  const r = Math.round(n);
  return `${r < 0 ? "−" : r > 0 ? "+" : ""}${usd0(r)}`;
}
function withBack(href: string, back: string) {
  return `${href}${href.includes("?") ? "&" : "?"}back=${encodeURIComponent(back)}`;
}

/** The numbers that matter, in bold. */
function B({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-foreground">{children}</span>;
}

/**
 * Start → end. Under "No severance" the end is the balance as if the
 * severance-funded payments never happened (real end + what was put back), so
 * the line moves by exactly the row's figure and no severance math shows.
 */
function balanceLine(e: DebtAddedExplain, refYear: string) {
  const start =
    e.start.how === "before-open"
      ? "$0 before it opened"
      : `${usd0(e.start.balance)} on ${shortDate(e.start.date, refYear)}${e.start.how === "first-record" ? " (first on record)" : ""}`;
  const end = `${usd0(e.end.balance + e.addedBackTotal)} on ${shortDate(e.end.date, refYear)}`;
  const est = e.start.how === "estimated" || e.end.how === "estimated";
  return `${start} → ${end}${est ? " · estimated" : ""}`;
}

function MathRow({
  label,
  sub,
  value,
  valueClass = "text-foreground",
  strong = false,
}: {
  label: string;
  sub?: string;
  value: string;
  valueClass?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <p className={`text-xs ${strong ? "font-bold text-foreground" : "text-muted"}`}>{label}</p>
        {sub && <p className="text-[10px] text-faint leading-snug mt-0.5">{sub}</p>}
      </div>
      <p className={`text-xs tabular-nums shrink-0 ${strong ? "font-extrabold text-sm" : "font-semibold"} ${valueClass}`}>
        {value}
      </p>
    </div>
  );
}

function TxList({
  title,
  hint,
  rows,
  count,
  total,
  back,
  refYear,
}: {
  title: string;
  hint: string;
  rows: DebtAddedExplainTx[];
  count: number;
  total: number;
  back: string;
  refYear: string;
}) {
  const [all, setAll] = useState(false);
  const SHOW = 6;
  const shown = all ? rows : rows.slice(0, SHOW);
  const up = total > 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-faint">{title}</p>
        <p className={`text-xs font-semibold tabular-nums ${up ? "text-neg" : "text-pos"}`}>
          {up ? "+" : "−"}
          {usd2(total)}
        </p>
      </div>
      <p className="text-[10px] text-faint mb-1">
        {count} {count === 1 ? "transaction" : "transactions"} · {hint} · biggest first
      </p>
      <div className="divide-y divide-border/60">
        {shown.map((tx, i) => {
          const inner = (
            <>
              <span className="text-[11px] text-faint tabular-nums w-12 shrink-0">{shortDate(tx.date, refYear)}</span>
              <span className="text-xs text-muted truncate min-w-0 flex-1">{tx.payee || "—"}</span>
              {tx.severance && (
                <span
                  className="shrink-0 rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide"
                  style={{ background: "rgba(124,58,237,0.12)", color: "#8b5cf6" }}
                  title="Paid with severance money — put back on the balance while severance is left out"
                >
                  Severance
                </span>
              )}
              <span className={`text-xs font-semibold tabular-nums shrink-0 ${tx.amount > 0 ? "text-neg" : "text-pos"}`}>
                {tx.amount > 0 ? "+" : "−"}
                {usd2(tx.amount)}
              </span>
            </>
          );
          const cls = "flex items-center gap-2 py-1.5 -mx-1 px-1 rounded";
          return tx.href ? (
            <Link key={i} href={withBack(tx.href, back)} className={`${cls} hover:bg-accent/10 transition-colors`}>
              {inner}
            </Link>
          ) : (
            <div key={i} className={cls}>
              {inner}
            </div>
          );
        })}
      </div>
      {(rows.length > SHOW || count > rows.length) && (
        <div className="flex items-center gap-3 pt-1">
          {rows.length > SHOW && (
            <button
              type="button"
              onClick={() => setAll((a) => !a)}
              className="text-[11px] font-semibold text-accent hover:underline"
            >
              {all ? "Show fewer" : `Show all ${rows.length}`}
            </button>
          )}
          {all && count > rows.length && (
            <span className="text-[10px] text-faint">
              + {count - rows.length} smaller — open the account to see every one
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Readings({ e }: { e: DebtAddedExplain }) {
  const [all, setAll] = useState(false);
  const rows = e.readings;
  if (rows.length === 0) return null;
  const SHOW = 6;
  // Long ranges carry dozens of readings: show the ends, which are the ones
  // the start and end balances were read from.
  const shown = all || rows.length <= SHOW ? rows : [...rows.slice(0, 3), ...rows.slice(-3)];
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wider text-faint">Balances this is based on</p>
      {e.addedBackTotal > 0 && (
        <p className="text-[10px] text-faint">Real balances, before the severance payments are left out</p>
      )}
      <div className="mt-1 divide-y divide-border/60">
        {shown.map((r, i) => (
          <div key={`${r.date}-${i}`} className="flex items-center gap-2 py-1">
            <span className="text-[11px] text-faint tabular-nums w-[4.6rem] shrink-0">{slashDate(r.date)}</span>
            <span className="text-xs text-muted truncate flex-1">{r.source}</span>
            <span className="text-xs font-semibold tabular-nums text-foreground shrink-0">{usd2(r.balance)}</span>
          </div>
        ))}
      </div>
      {rows.length > SHOW && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="text-[11px] font-semibold text-accent hover:underline pt-1"
        >
          {all ? "Show fewer" : `Show all ${rows.length} balances`}
        </button>
      )}
    </div>
  );
}

export function DebtAddedExplainPanel({
  name,
  explain: e,
  back,
}: {
  name: string;
  explain: DebtAddedExplain;
  back: string;
}) {
  const [details, setDetails] = useState(false);
  const refYear = e.end.date.slice(0, 4);
  // e.total is the row's figure: the balance change, plus (under "No
  // severance") the severance-funded payments put back.
  const changeLabel = e.openedInPeriod
    ? "New loan"
    : Math.round(e.total) < 0
      ? "Balance went down"
      : Math.round(e.total) > 0
        ? "Balance went up"
        : "Balance didn’t change";
  const hasSeverance = e.addedBackTotal > 0;
  const p = e.postings;

  return (
    <div className="mb-3 mt-1 space-y-3 rounded-xl border border-border bg-card px-3 py-3">
      {/* One line, equal to the row's figure. */}
      <div>
        <MathRow
          label={changeLabel}
          sub={e.openedInPeriod ? `Opened ${shortDate(e.openedInPeriod, refYear)}` : balanceLine(e, refYear)}
          value={signed0(e.total)}
          valueClass={e.total > 0 ? "text-neg" : e.total < 0 ? "text-pos" : "text-muted"}
        />
        {hasSeverance && (
          <p className="text-[10px] text-faint leading-snug">
            Leaves out the {usd0(e.addedBackTotal)} paid with severance.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setDetails((d) => !d)}
          className="text-[11px] font-semibold text-accent hover:underline"
        >
          {details ? "Hide details" : "Show details"}
        </button>
        <Link href={withBack(e.href, back)} className="text-[11px] font-semibold text-accent hover:underline truncate">
          Open {name} →
        </Link>
      </div>

      {details && (
        <div className="space-y-4 border-t border-border pt-3">
          {p == null ? (
            <p className="text-[11px] text-faint leading-snug">
              {e.noPostingsReason === "business-ledger"
                ? "Transactions for this account are on the Business side."
                : "No bank feed for this account — the number comes from its balances."}
            </p>
          ) : p.chargesCount === 0 && p.paymentsCount === 0 ? (
            <p className="text-[11px] text-faint leading-snug">No transactions in this period.</p>
          ) : (
            <>
              {p.chargesCount > 0 && (
                <TxList
                  title="Charges"
                  hint="added to what you owe"
                  rows={p.charges}
                  count={p.chargesCount}
                  total={p.chargesTotal}
                  back={back}
                  refYear={refYear}
                />
              )}
              {p.paymentsCount > 0 && (
                <TxList
                  title="Payments"
                  hint="brought it down"
                  rows={p.payments}
                  count={p.paymentsCount}
                  total={p.paymentsTotal}
                  back={back}
                  refYear={refYear}
                />
              )}
              <p className="text-[10px] text-faint leading-snug">
                The number comes from the balances, so these won’t match it to the penny.
              </p>
            </>
          )}
          <Readings e={e} />
        </div>
      )}
    </div>
  );
}

/**
 * The panel behind a "short without severance" row: the account the severance
 * landed in, rebuilt as if it never arrived. The debt payments it made are
 * already back on the debt rows, so they come back here too; everything else
 * it paid for stays spent, and the overdraft that leaves is money that would
 * have had to be borrowed.
 */
export function CashShortfallPanel({ explain: e, back }: { explain: DebtAddedCashExplain; back: string }) {
  const shortEnd = Math.max(0, -e.without);
  const hasDeductions = e.realShort > 0.005 || e.shortBefore > 0.005;
  return (
    <div className="mb-3 mt-1 space-y-4 rounded-xl border border-border bg-card px-3 py-3">
      <div className="rounded-xl bg-surface px-3 py-2.5 text-xs leading-relaxed text-muted">
        {e.total >= 0 ? (
          <p>
            Without the severance, <B>{e.account}</B> would have run <B>{usd0(e.total)} short</B>. The severance
            paid for more than debt (rent, bills, payments the cards haven’t shown yet), and without it that money
            would have had to be borrowed. So it counts as debt added.
          </p>
        ) : (
          <p>
            Without the severance, <B>{e.account}</B> would have been short going into this period, and money
            coming in since would have paid <B>{usd0(e.total)}</B> of that back.
          </p>
        )}
      </div>

      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-faint">How the number is figured</p>
        <div className="mt-1">
          <MathRow label={`Balance on ${longDate(e.date)}`} sub="The real balance" value={usd2(e.balance)} />
          <MathRow label="Severance deposited" sub="Taken out" value={`−${usd2(e.severance)}`} />
          <MathRow
            label="Debt payments it made"
            sub="Already put back on the cards and loans above, so it comes back here too"
            value={`+${usd2(e.putBack)}`}
          />
          <div className="border-t border-border" />
          <MathRow
            label="Balance without the severance"
            value={`${e.without < 0 ? "−" : ""}${usd2(e.without)}`}
            valueClass={e.without < 0 ? "text-neg" : "text-foreground"}
          />
          {hasDeductions && (
            <>
              <MathRow label="Short by" value={usd2(shortEnd)} />
              {e.realShort > 0.005 && (
                <MathRow
                  label="Overdrawn for real that day"
                  sub="Not the severance’s doing, so not counted"
                  value={`−${usd2(e.realShort)}`}
                />
              )}
              {e.shortBefore > 0.005 && (
                <MathRow
                  label="Already short before this period"
                  sub="Counted in the period it happened"
                  value={`−${usd2(e.shortBefore)}`}
                />
              )}
            </>
          )}
          <div className="border-t border-border" />
          <MathRow
            label="Counted as debt added"
            sub="Estimated"
            value={signed0(e.total)}
            valueClass={e.total > 0 ? "text-neg" : e.total < 0 ? "text-pos" : "text-muted"}
            strong
          />
        </div>
      </div>

      <Link href={withBack(e.href, back)} className="inline-block text-[11px] font-semibold text-accent hover:underline">
        See {e.account} transactions →
      </Link>
    </div>
  );
}
