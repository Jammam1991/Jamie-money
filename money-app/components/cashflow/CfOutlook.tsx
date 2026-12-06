"use client";

import { fmtDay } from "./format";
import { adjustProjection, usePastDueExcludedMany } from "./pastDueExclusions";
import type { CfAcctProjection } from "./types";

/**
 * The forecast's verdict, at the top of the page.
 *
 * A cash-flow page exists to answer one question — does anything run short,
 * and when. That answer was already computed per account and then buried in a
 * 12px line inside each account's header, so finding it meant opening every
 * account and reading them.
 *
 * Two things it does NOT do:
 *
 *  - It does not total "coming in" and "committed" across accounts. Moving
 *    money from checking to a card appears on both sides of the forecast, so
 *    a naive cross-account sum double-counts every transfer. The per-account
 *    running balances already handle that correctly; a headline that
 *    re-derived it would not.
 *  - It does not recompute the verdict. It calls the same adjustProjection()
 *    the account sections call, reading the same past-due exclusion store, so
 *    unchecking a row updates this banner and that account together. Reading
 *    the raw projection fields instead would let this say "runs short Oct 14"
 *    while the account below it said otherwise.
 *
 * Banks only: "negative" on a card or LOC means available credit, not a
 * shortfall, which is why adjustProjection gates on type === "bank" too.
 */
export function CfOutlook({ accounts }: { accounts: CfAcctProjection[] }) {
  const excludedByPath = usePastDueExcludedMany(accounts.map((a) => a.path));

  const short = accounts
    .map((acct) => {
      const { overallNegative, firstNegativeDate } = adjustProjection(
        acct,
        excludedByPath.get(acct.path) ?? new Set<string>(),
      );
      return { name: acct.name, negative: overallNegative, date: firstNegativeDate };
    })
    .filter((s): s is { name: string; negative: true; date: string } =>
      Boolean(s.negative && s.date),
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const bankCount = accounts.filter((a) => a.type === "bank").length;
  if (bankCount === 0) return null;

  const first = short[0];
  const others = short.length - 1;

  return (
    <div
      className="rounded-2xl overflow-hidden mb-4"
      style={{ background: first ? "var(--neg)" : "var(--accent)", color: "#fff" }}
    >
      <div className="px-5 sm:px-7 py-5">
        <p
          className="text-[11px] font-bold uppercase tracking-[0.14em]"
          style={{ color: "rgba(255,255,255,0.85)" }}
        >
          {first ? `${first.name} runs short` : "Cash flow"}
        </p>
        <p className="text-[2.5rem] sm:text-5xl leading-[1.05] font-extrabold tracking-[-0.03em] mt-2.5">
          {first ? fmtDay(first.date) : "All clear"}
        </p>
        <p className="text-[12px] mt-2.5" style={{ color: "rgba(255,255,255,0.85)" }}>
          {first
            ? others > 0
              ? `and ${others} other account${others === 1 ? "" : "s"} in this forecast`
              : "on this forecast, before anything else lands"
            : `No account runs short across ${bankCount} account${bankCount === 1 ? "" : "s"}`}
        </p>
      </div>
    </div>
  );
}
