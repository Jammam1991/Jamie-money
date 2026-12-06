// Headroom across every revolving account: what's left in total, on cards, and
// on lines of credit (the only bucket that draws as actual cash).
//
// Built from ExpandableStatTile so it reads as the same object as the At a
// Glance strip directly above it on all three overview pages.

import { ExpandableStatTile, type ExpandItem } from "./ExpandableStatTile";
import type { AvailableCredit, CreditLineRow, NoLimitRow } from "@/lib/available-credit";

function fmt(n: number) {
  return "$" + Math.round(n).toLocaleString("en-US");
}

/** "2026-08-04" → "08/04/2026". Split by hand: `new Date()` on a plain date
 *  reads it as UTC and renders the day before in Pacific time. */
function fmtDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
}

/** Percent of a line already drawn, for the "62% used" tag on each row. */
function usedPct(r: CreditLineRow) {
  return r.limit > 0 ? Math.round((r.balance / r.limit) * 100) : 0;
}

function rowsToItems(rows: CreditLineRow[], href: (r: CreditLineRow) => string): ExpandItem[] {
  return rows.map((r) => ({
    label: r.name,
    amount: fmt(r.available),
    positive: true as const,
    // The drill-down is about headroom, so the secondary line carries the two
    // numbers it came from — otherwise "available" is unauditable at a glance.
    // Where the ceiling came from matters: a credit-report limit is a monthly
    // snapshot, not the live figure a linked bank reports.
    account:
      `${fmt(r.balance)} of ${fmt(r.limit)} used` +
      (r.source === "report" && r.asOf
        ? ` · limit from ${fmtDate(r.asOf)} report`
        : r.derived
          ? " · estimated"
          : ""),
    tag: `${usedPct(r)}%`,
    href: href(r),
  }));
}

export function AvailableCreditCard({
  credit,
  sub,
  detailHref = "/personal/debt",
}: {
  credit: AvailableCredit;
  /** Period/scope caption under each number, matching the neighbouring tiles. */
  sub: string;
  /** Where a drill-down row links — the debt page for the relevant side. */
  detailHref?: string;
}) {
  const href = (r: CreditLineRow) => `${detailHref}/${r.id}`;

  // Accounts nobody reported a ceiling for. They can't contribute headroom, but
  // they must still be visible — otherwise whole people (Jamie's credit-report
  // imports carry no Plaid limit) look like they have no cards at all.
  const noLimitItems: ExpandItem[] = credit.noLimit.map((r: NoLimitRow) => ({
    label: r.name,
    amount: "—",
    account: `${fmt(r.balance)} owed · no limit reported`,
    href: `${detailHref}/${r.id}`,
  }));

  // No linked account reports a limit — say so plainly instead of rendering a
  // wall of $0 tiles that reads like the credit is actually gone.
  if (credit.rows.length === 0 && credit.noLimit.length === 0) {
    return (
      <div className="card-v3 p-5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">
          Available Credit
        </p>
        <p className="text-sm text-muted mt-2">
          No revolving accounts in scope. Limits come from the bank via Plaid, or
          from the newest monthly credit report where there&apos;s no feed.
        </p>
      </div>
    );
  }

  const hasOther = credit.other.length > 0;

  return (
    <div
      className={`grid grid-cols-2 gap-3 ${hasOther ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}
    >
      <ExpandableStatTile
        label="Total Available"
        value={fmt(credit.totalAvailable)}
        sub={`${Math.round(credit.utilizationPct)}% of ${fmt(credit.totalLimit)} used`}
        color="text-pos"
        groups={[
          { label: "With a reported limit", total: fmt(credit.totalAvailable), items: rowsToItems(credit.rows, href) },
          ...(noLimitItems.length > 0
            ? [
                {
                  label: `No limit reported (${noLimitItems.length})`,
                  total: `${fmt(credit.noLimitBalance)} owed`,
                  items: noLimitItems,
                },
              ]
            : []),
        ]}
        summaryFirst
        emptyText="No credit limits reported"
        footer={
          <div className="px-4 py-2.5 border-t border-border text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-muted">Total limit</span>
              <span className="font-bold tabular-nums text-foreground">
                {fmt(credit.totalLimit)}
              </span>
            </div>
            {credit.reportSourced > 0 && credit.reportAsOf && (
              <p className="text-faint leading-snug">
                {credit.reportSourced} limit{credit.reportSourced === 1 ? "" : "s"} came from the{" "}
                {fmtDate(credit.reportAsOf)} credit report rather than a live bank feed, so{" "}
                {credit.reportSourced === 1 ? "it's" : "they're"} as of that date.
              </p>
            )}
            {noLimitItems.length > 0 && (
              <p className="text-faint leading-snug">
                {noLimitItems.length} account{noLimitItems.length === 1 ? "" : "s"} carrying{" "}
                {fmt(credit.noLimitBalance)} {noLimitItems.length === 1 ? "has" : "have"} no
                limit on file, so {noLimitItems.length === 1 ? "it isn't" : "they aren't"} in
                the total. Limits come from the bank via Plaid, or from the newest
                monthly credit report — {noLimitItems.length === 1 ? "this one is" : "these are"}{" "}
                in neither.
              </p>
            )}
          </div>
        }
      />
      <ExpandableStatTile
        label="Cards"
        value={fmt(credit.cardsAvailable)}
        sub={credit.cardsLimit > 0 ? `of ${fmt(credit.cardsLimit)} limit` : sub}
        color="text-pos"
        items={rowsToItems(credit.cards, href)}
        emptyText="No credit cards with a reported limit"
      />
      <ExpandableStatTile
        label="Lines (cash available)"
        value={fmt(credit.linesAvailable)}
        sub={credit.linesLimit > 0 ? `of ${fmt(credit.linesLimit)} limit` : sub}
        color="text-pos"
        items={rowsToItems(credit.lines, href)}
        emptyText="No lines of credit with a reported limit"
      />
      {hasOther && (
        <ExpandableStatTile
          label="Other Loans"
          value={fmt(credit.otherAvailable)}
          sub="Limit-bearing loans"
          color="text-pos"
          items={rowsToItems(credit.other, href)}
          emptyText="No other limit-bearing loans"
        />
      )}
    </div>
  );
}
