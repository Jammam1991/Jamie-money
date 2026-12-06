"use client";

/**
 * The one-line answer at the top of the overview.
 *
 * The dashboard below is twelve cards deep and every one of them is a detail.
 * None of them say the thing you open the app to find out — whether this month
 * is going well. So this sits above them and says it, as plain text — the
 * number's colour says ahead or behind.
 *
 * Deliberately NOT a "needs you" list as well: the alerts section renders
 * directly beneath this, and duplicating it here is the same mistake the old
 * cards made when every section printed its own title twice.
 *
 * Presentational only. Every figure is already computed by the page — the
 * numbers here are the same ones the page's Cash Flow card uses, so
 * this cannot disagree with them.
 *
 * Under the big number sits a short list that adds up to it, in plain words:
 *
 *     Money in            $4,297
 *     Spending          −$14,419
 *     Paying down loans  −$2,406
 *     ─────────────────────────
 *     Short             −$12,528   ← the big number
 *
 * It used to be two summary lines with two red totals ("−$10,122" on top,
 * "left over −$12,528" under it) and nothing to say how one became the other.
 * Now there is one headline and every step to it is on screen.
 *
 * Pages pass `below` + `leftOver` for cash that left the accounts but isn't
 * spending (loan principal, an owner's extra draw). By default the bottom line
 * — `leftOver` — is the big number. A P&L (Business) passes `headline="net"`
 * so profit stays the big number; it then appears as a subtotal in the list,
 * and the cash rows continue under it to the bottom line.
 *
 * The list always adds up on screen: if a page's `net` or `leftOver` doesn't
 * equal the rows above it (rounding, a bucket the page leaves out), the gap
 * gets its own "Other" row instead of a sum that silently doesn't work.
 *
 * Tapping the band opens the breakdown behind the two totals, when the page
 * supplies one (`inRows` / `outRows`). The rows are plain numbers, not
 * pre-formatted strings, precisely so this component can add them up and check
 * them against the headline it is already showing — anything the rows don't
 * account for lands in an honest "Other" row instead of silently making the
 * breakdown disagree with the total above it.
 */

import { useState, type ReactNode } from "react";
import { TileExpandRow, type ExpandItem } from "@/components/ExpandableStatTile";

export interface HeroRow {
  label: string;
  /** Dollars, signed. Normally positive — a net-negative bucket (refunds
   *  outweighing charges) is allowed and renders with a minus. */
  amount: number;
  /** Optional drill-down, same shape the stat tiles use. */
  items?: ExpandItem[];
}

function fmt0(n: number) {
  return Math.round(Math.abs(n)).toLocaleString("en-US");
}

function money(n: number) {
  return (n < 0 ? "−$" : "$") + fmt0(n);
}

/**
 * Rows come from category maps that filter out empty/negative buckets, so
 * their sum can fall a little short of the total the band prints. Rather than
 * show a breakdown that doesn't add up, name the remainder.
 */
function withResidual(rows: HeroRow[], total: number): HeroRow[] {
  const listed = rows.reduce((s, r) => s + r.amount, 0);
  const gap = total - listed;
  const sorted = [...rows].sort((a, b) => b.amount - a.amount);
  return Math.abs(gap) < 1 ? sorted : [...sorted, { label: "Other", amount: gap }];
}

function Side({
  heading,
  total,
  rows,
  positive,
  fromPath,
}: {
  heading: string;
  total: number;
  rows: HeroRow[];
  positive: boolean;
  fromPath: string;
}) {
  const withOther = withResidual(rows, total);
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 pb-1.5 mb-1 border-b border-border">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint">{heading}</p>
        <p className={`text-sm font-bold tabular-nums ${positive ? "text-pos" : "text-foreground"}`}>
          {money(total)}
        </p>
      </div>
      {withOther.length === 0 ? (
        <p className="text-xs text-faint py-2">Nothing in this period</p>
      ) : (
        withOther.map((r, i) => (
          <TileExpandRow
            key={`${r.label}-${i}`}
            item={{
              label: r.label,
              // A bucket that nets backwards (refunds outweighing charges, a
              // negative residual) prints its own minus — don't also stamp the
              // "+" the income side normally adds.
              amount: money(r.amount),
              positive: positive && r.amount >= 0,
              children: r.items,
            }}
            fromPath={fromPath}
            mobile
          />
        ))
      )}
    </div>
  );
}

type Line = {
  label: string;
  amount: number;
  /** A total gets a rule above it and bold type. */
  total?: boolean;
  /** The total that is also the big number — the only one that gets colour. */
  headline?: boolean;
};

export function TodayHero({
  net,
  income,
  out,
  periodLabel,
  daysLeft,
  aheadSentence = "More came in than went out.",
  behindSentence = "More went out than came in.",
  inRows,
  outRows,
  fromPath = "/personal",
  note,
  noteAction,
  outHeading = "Money out",
  below,
  leftOver,
  headline = "end",
  netLabels = ["Profit", "Loss"],
  sides,
  updating = false,
}: {
  /** income − out. */
  net: number;
  income: number;
  out: number;
  periodLabel: string;
  /** Days remaining in the period, when the period is still running. */
  daysLeft: number | null;
  /** The plain-words line under the big number, by its sign. */
  aheadSentence?: string;
  behindSentence?: string;
  /** What made up `income` / `out`. Omit both and the band stays static. */
  inRows?: HeroRow[];
  outRows?: HeroRow[];
  /** Where a drilled-into transaction should return to. */
  fromPath?: string;
  /** One short line under the list — e.g. that severance is left out. */
  note?: string;
  /** A control that undoes what `note` describes (e.g. "Add it back"). */
  noteAction?: ReactNode;
  /** Label for the out row and the out side of the breakdown. */
  outHeading?: string;
  /** Cash out that isn't spending, e.g. [{ label: "Paying down loans", amount }].
   *  Positive = money that left. */
  below?: { label: string; amount: number }[];
  /** net minus every `below` amount — the bottom line. */
  leftOver?: number;
  /** Which number is big: the bottom line ("end", default) or income − out
   *  ("net", for a P&L where that is the profit). */
  headline?: "end" | "net";
  /** List labels for `net` when it is the headline and `below` follows it. */
  netLabels?: [string, string];
  /** Each side's own bottom line (Global: Personal, Business). With two or
   *  more, the list under the big number becomes these plus a Total, and the
   *  money-in/out steps move into Details. */
  sides?: { label: string; amount: number }[];
  /** The figures are a preview while the page re-renders (the severance
   *  switch, components/SeveranceView.tsx): say so, and dim the breakdown,
   *  which still lists the old rows. */
  updating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hasSides = !!sides && sides.length > 1;
  const canExpand = !!(inRows || outRows) || hasSides;

  // ── The list, top to bottom ───────────────────────────────────────────────
  const lines: Line[] = [
    { label: "Money in", amount: income },
    { label: outHeading, amount: -out },
  ];
  const netGap = net - (income - out);
  if (Math.abs(netGap) >= 1) lines.push({ label: "Other", amount: netGap });

  const shortOrLeft = (n: number) => (n >= 0 ? "Left over" : "Short");
  let big = net;
  if (leftOver === undefined) {
    lines.push({ label: shortOrLeft(net), amount: net, total: true, headline: true });
  } else {
    const steps = (below ?? []).filter((b) => Math.abs(b.amount) >= 0.5);
    if (headline === "net") {
      lines.push({ label: net >= 0 ? netLabels[0] : netLabels[1], amount: net, total: true, headline: true });
    }
    for (const b of steps) lines.push({ label: b.label, amount: -b.amount });
    const leftGap = leftOver - (net - steps.reduce((s, b) => s + b.amount, 0));
    if (Math.abs(leftGap) >= 1) lines.push({ label: "Other", amount: leftGap });
    // With profit as the big number and nothing under it, a second total
    // would just repeat the first.
    const nothingAfterNet = steps.length === 0 && Math.abs(leftGap) < 1;
    if (headline === "end" || !nothingAfterNet) {
      lines.push({ label: shortOrLeft(leftOver), amount: leftOver, total: true, headline: headline === "end" });
    }
    if (headline === "end") big = leftOver;
  }
  const ahead = big >= 0;

  // Per-side summary: each side, then the total (the big number). Anything the
  // sides don't add up to gets its own "Other" row, same as the list above.
  let sideLines: Line[] | null = null;
  if (hasSides) {
    sideLines = sides!.map((s) => ({ label: s.label, amount: s.amount }));
    const sideGap = big - sides!.reduce((t, s) => t + s.amount, 0);
    if (Math.abs(sideGap) >= 1) sideLines.push({ label: "Other", amount: sideGap });
    sideLines.push({ label: "Total", amount: big, total: true, headline: true });
  }

  const list = (ls: Line[], className = "") => (
    <dl className={`max-w-xs text-[13px] tabular-nums ${className}`}>
      {ls.map((l, i) => (
        <div
          key={`${l.label}-${i}`}
          className={`flex items-baseline justify-between gap-4 ${
            l.total ? "border-t border-border mt-1 pt-1 font-semibold" : "py-px"
          }`}
        >
          <dt className={l.total ? "text-foreground" : "text-muted"}>{l.label}</dt>
          <dd
            className={
              l.headline ? (l.amount >= 0 ? "text-pos" : "text-neg") : l.total ? "text-foreground" : "text-muted"
            }
          >
            {money(l.amount)}
          </dd>
        </div>
      ))}
    </dl>
  );

  const daysText =
    daysLeft === null ? null : daysLeft === 0 ? "last day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`;

  // Plain text on the page background — no coloured band, no bar. The
  // number's colour carries ahead/behind on its own.
  const band = (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">
          {periodLabel}
          {daysText && ` · ${daysText}`}
          {updating && <span className="normal-case tracking-normal font-semibold text-muted animate-pulse"> · Updating…</span>}
        </p>
        {canExpand && (
          <span className="flex items-center gap-1 text-[12px] font-semibold text-muted shrink-0">
            {open ? "Hide" : "Details"}
            <svg
              className={`w-3.5 h-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </span>
        )}
      </div>
      <p
        className={`text-3xl leading-tight font-extrabold tabular-nums tracking-[-0.02em] mt-1 ${
          ahead ? "text-pos" : "text-neg"
        }`}
      >
        {money(big)}
      </p>
      <p className="text-sm text-muted mt-0.5">{ahead ? aheadSentence : behindSentence}</p>

      {list(sideLines ?? lines, "mt-3")}
    </div>
  );

  return (
    <div className="mb-5">
      {canExpand ? (
        <div
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpen((o) => !o);
            }
          }}
          className="cursor-pointer select-none"
        >
          {band}
        </div>
      ) : (
        band
      )}

      {/* Outside the tap-to-expand area, so its button doesn't also open the
          breakdown. */}
      {note && (
        // A <div>, not a <p>: noteAction can be a <form>, which a <p> can't hold.
        <div className="text-[12px] text-muted mt-2 flex flex-wrap items-center gap-x-1.5">
          <span>{note}</span>
          {noteAction}
        </div>
      )}

      {canExpand && open && (
        <div className="mt-3 pt-3 border-t border-border">
          {sideLines && list(lines, "mb-4")}
          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 transition-opacity ${updating ? "opacity-40" : ""}`}>
            <Side
              heading="Money in"
              total={income}
              rows={inRows ?? []}
              positive
              fromPath={fromPath}
            />
            <Side
              heading={outHeading}
              total={out}
              rows={outRows ?? []}
              positive={false}
              fromPath={fromPath}
            />
          </div>
        </div>
      )}
    </div>
  );
}
