"use client";

/**
 * The P&L lens bar, on the Tax Centers.
 *
 * Same three re-cuts of the same ledger that Reports and the Budget screen
 * offer (see lib/pnl-lens.ts), and the same URL params, so a lensed tax view is
 * bookmarkable and the Business/Personal/Global pages all agree:
 *
 *   Actual / No Mistakes → subtract dollars flagged as start-up mistakes
 *   Full   / Seller      → drop "Remove from P&L" rows and hidden account trees
 *   FED                  → drop transactions carrying the "FED" tag
 *
 * ONE deliberate difference from the P&L version: **FED starts ON here.** The
 * tag marks money that is not in the federal picture, so the unfiltered ledger
 * is the wrong opening position for a page that prices a return. Off is
 * therefore the state written into the URL (`?fed=show`) — see `readTaxLens`.
 *
 * Display only. The books keep the full amounts so they still tie to the bank.
 */

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Suspense, useTransition } from "react";

const SEG_WRAP = "flex items-center gap-0.5 rounded-lg border border-border p-0.5";
const SEG_ON = "bg-accent text-white shadow-sm";
const SEG_ON_WARN = "bg-warn text-background shadow-sm";
const SEG_OFF = "text-muted hover:text-foreground hover:bg-foreground/5";
const BTN = "px-3 py-1.5 text-xs font-semibold rounded-md transition-colors disabled:cursor-wait";

function Inner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const noMistakes = searchParams.get("mistakes") === "none";
  const slim = searchParams.get("trim") === "slim";
  // Absent means ON, the opposite of the P&L screens.
  const hideFed = searchParams.get("fed") !== "show";

  /** `null` clears the param, which is how each toggle returns to its default. */
  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (value === null) params.delete(key);
    else params.set(key, value);
    startTransition(() => router.push(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-3" data-export-ignore>
      <div className="flex flex-wrap items-center gap-3">
        {/* Actual / No Mistakes */}
        <div className={`${SEG_WRAP} ${pending ? "opacity-60" : ""}`}>
          <button
            onClick={() => setParam("mistakes", null)}
            disabled={pending}
            className={`${BTN} ${!noMistakes ? SEG_ON : SEG_OFF}`}
          >
            Actual
          </button>
          <button
            onClick={() => setParam("mistakes", "none")}
            disabled={pending}
            className={`${BTN} ${noMistakes ? SEG_ON_WARN : SEG_OFF}`}
          >
            No Mistakes
          </button>
        </div>

        {/* Full / Seller */}
        <div className={`${SEG_WRAP} ${pending ? "opacity-60" : ""}`}>
          <button
            onClick={() => setParam("trim", null)}
            disabled={pending}
            className={`${BTN} ${!slim ? SEG_ON : SEG_OFF}`}
          >
            Full
          </button>
          <button
            onClick={() => setParam("trim", "slim")}
            disabled={pending}
            className={`${BTN} ${slim ? SEG_ON : SEG_OFF}`}
          >
            Seller
          </button>
        </div>

        {/* FED / All — a pair rather than one button, because the default being
            ON makes a lone highlighted toggle read as "something is switched
            on here" without saying what the other position even is. */}
        <div className={`${SEG_WRAP} ${pending ? "opacity-60" : ""}`}>
          <button
            onClick={() => setParam("fed", null)}
            disabled={pending}
            title="Leave transactions tagged FED out — the cut you file against"
            className={`${BTN} ${hideFed ? SEG_ON_WARN : SEG_OFF}`}
          >
            FED
          </button>
          <button
            onClick={() => setParam("fed", "show")}
            disabled={pending}
            title="Count every transaction, including the ones tagged FED"
            className={`${BTN} ${!hideFed ? SEG_ON : SEG_OFF}`}
          >
            All
          </button>
        </div>

        <span className="text-[11px] text-faint">
          {pending
            ? "Loading…"
            : [
                hideFed ? "FED-tagged left out" : "every transaction counted",
                slim ? "removed items hidden" : null,
                noMistakes ? "mistake dollars removed" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
      </div>

      <p className="text-[10px] text-faint mt-2 leading-relaxed">
        These re-cut the business profit these numbers are priced from — the same three filters as
        the P&amp;L. FED is on by default here because it is the cut you file against. The books
        always keep the full amounts.
      </p>
    </div>
  );
}

export function TaxLensBar() {
  return (
    <Suspense fallback={<div className="h-20 bg-surface rounded-2xl animate-pulse" />}>
      <Inner />
    </Suspense>
  );
}
