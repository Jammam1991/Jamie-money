"use client";

/**
 * "Bill changes to confirm" — the top-of-page card on Personal, Business and
 * Global Bill Pay. It lists what the scan (lib/bill-change-scan.ts) noticed in
 * the card and bank feeds and asks Yes / No for each. Nothing changes until a
 * button is pressed; "No" is remembered so the same item doesn't come back.
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BillSuggestion } from "@/lib/bill-change-scan";
import { applyBillSuggestion, dismissBillSuggestion } from "./bill-scan-actions";

type NewSuggestion = Extract<BillSuggestion, { kind: "new" }>;

function money(n: number) {
  return `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function ordinal(day: number) {
  const j = day % 10, k = day % 100;
  if (k >= 11 && k <= 13) return `${day}th`;
  return `${day}${j === 1 ? "st" : j === 2 ? "nd" : j === 3 ? "rd" : "th"}`;
}
function shortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "Charged $32.83 on Nov 23, 2026 · Oct 23, 2026 (Business Platinum Card®)". */
function Evidence({ s }: { s: BillSuggestion }) {
  if (s.seen.length === 0) return null;
  const accounts = [...new Set(s.seen.map((x) => x.account).filter(Boolean))];
  const sameAmount = s.seen.every((x) => Math.abs(x.amount - s.seen[0]!.amount) < 0.005);
  const parts = s.seen.map((x) => (sameAmount ? shortDate(x.date) : `${money(x.amount)} on ${shortDate(x.date)}`));
  return (
    <p className="text-xs text-faint mt-1">
      {s.kind === "stopped" ? "Last charges seen: " : sameAmount ? `Charged ${money(s.seen[0]!.amount)} on ` : "Charged "}
      {parts.join(" · ")}
      {accounts.length > 0 && <> ({accounts.join(", ")})</>}
    </p>
  );
}

function describe(s: BillSuggestion): { title: string; detail: string; yes: string; no: string } {
  switch (s.kind) {
    case "amount":
      return {
        title: `${s.payee}: the price changed`,
        detail: `Bill Pay says ${money(s.from)}. The last charges were ${money(s.to)}.`,
        yes: `Update to ${money(s.to)}`,
        no: `Keep ${money(s.from)}`,
      };
    case "day":
      return {
        title: `${s.payee}: it comes out on a different day`,
        detail: `Bill Pay says the ${ordinal(s.from)}. It has been coming out around the ${ordinal(s.to)}.`,
        yes: `Move to the ${ordinal(s.to)}`,
        no: "Keep it",
      };
    case "account":
      return {
        title: `${s.payee}: paid from a different card or bank`,
        detail: s.from
          ? `Bill Pay says "${s.from}". It's been coming out of "${s.to}".`
          : `Bill Pay doesn't say what it's paid from. It's been coming out of "${s.to}".`,
        yes: `Switch to ${s.to}`,
        no: "Keep it",
      };
    case "stopped":
      return {
        title: `${s.payee}: did this stop?`,
        detail: `No charge found for the last two months (it used to be ${money(s.amount)}). It may be cancelled, or the price or name changed.`,
        yes: "Remove from Bill Pay",
        no: "It's still active",
      };
    case "new":
      return {
        title: `New bill? ${s.name}`,
        detail: `${money(s.amount)} every month, around the ${ordinal(s.due_day)}${s.account ? `, from ${s.account}` : ""}. It's not on Bill Pay yet.`,
        yes: "Add to Bill Pay",
        no: "Not a bill",
      };
  }
}

const TAG: Record<BillSuggestion["kind"], { label: string; cls: string }> = {
  amount:  { label: "Price",   cls: "bg-warn/15 text-warn" },
  day:     { label: "Date",    cls: "bg-accent/10 text-accent" },
  account: { label: "Card",    cls: "bg-accent/10 text-accent" },
  stopped: { label: "Stopped", cls: "bg-neg/15 text-neg" },
  new:     { label: "New",     cls: "bg-pos/15 text-pos" },
};

const SHOW_FIRST = 4;

const SIDE: Record<BillSuggestion["scope"], { label: string; cls: string }> = {
  personal: { label: "Personal", cls: "bg-pos/15 text-pos" },
  business: { label: "Business", cls: "bg-accent/10 text-accent" },
};

export function BillChangesCard({
  suggestions,
  onAddNew,
  addNewHref,
  showSide = false,
}: {
  suggestions: BillSuggestion[];
  /** Opens the Add bill form filled in from the suggestion. */
  onAddNew?: (s: NewSuggestion) => void;
  /**
   * Instead of onAddNew: where "Add to Bill Pay" goes (Global has no Add bill
   * form, so it opens the right side's page with the form filled in).
   */
  addNewHref?: (s: NewSuggestion) => string;
  /** Label each item Personal / Business (Global shows both sides). */
  showSide?: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // Hidden locally the moment a button is pressed, so the list doesn't wait
  // on the server to shrink.
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);

  const live = suggestions.filter((s) => !done.has(s.key));
  if (live.length === 0) return null;
  const shown = showAll ? live : live.slice(0, SHOW_FIRST);

  function run(s: BillSuggestion, act: () => Promise<{ ok: boolean; message?: string }>) {
    setBusy(s.key);
    setError(null);
    startTransition(async () => {
      try {
        const r = await act();
        if (!r.ok) { setError(r.message ?? "That didn't save. Try again."); return; }
        setDone((d) => new Set(d).add(s.key));
        router.refresh();
      } catch {
        setError("That didn't save. Try again.");
      } finally {
        setBusy(null);
      }
    });
  }

  function yes(s: BillSuggestion) {
    if (s.kind === "new") { onAddNew?.(s); return; }
    run(s, async () => {
      const r =
        s.kind === "amount" ? await applyBillSuggestion({ kind: "amount", billId: s.bill_id, to: s.to })
        : s.kind === "day" ? await applyBillSuggestion({ kind: "day", billId: s.bill_id, to: s.to })
        : s.kind === "account" ? await applyBillSuggestion({ kind: "account", billId: s.bill_id, to: s.to })
        : await applyBillSuggestion({ kind: "stopped", billId: s.bill_id });
      if (!r.ok) return r;
      // Remember it too: an amount/day/card can drift back for a month, and the
      // same suggestion shouldn't reappear just because of that.
      await dismissBillSuggestion(s.key);
      return r;
    });
  }

  function no(s: BillSuggestion) {
    run(s, () => dismissBillSuggestion(s.key));
  }

  return (
    <section className="bg-card rounded-2xl border border-warn/40 shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left"
        aria-expanded={open}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full bg-warn/15 text-warn">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">
              Bill changes to confirm <span className="text-warn tabular-nums">({live.length})</span>
            </h2>
            <p className="text-xs text-muted mt-0.5">
              We checked your cards and banks against this list. Nothing changes until you say yes.
            </p>
          </div>
        </div>
        <svg className={`w-4 h-4 text-faint shrink-0 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="border-t border-border">
          {error && <p className="px-5 pt-3 text-xs text-neg">{error}</p>}
          <ul className="divide-y divide-border">
            {shown.map((s) => {
              const d = describe(s);
              const tag = TAG[s.kind];
              const side = SIDE[s.scope];
              const isBusy = busy === s.key;
              const yesCls = "px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50";
              return (
                <li key={s.key} className="px-5 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <div className="shrink-0 mt-0.5 flex flex-col items-start gap-1">
                      <span className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${tag.cls}`}>
                        {tag.label}
                      </span>
                      {showSide && (
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${side.cls}`}>
                          {side.label}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground break-words">{d.title}</p>
                      <p className="text-xs text-muted mt-0.5">{d.detail}</p>
                      <Evidence s={s} />
                      <div className="flex flex-wrap gap-2 mt-2.5">
                        {s.kind === "new" && addNewHref ? (
                          <Link href={addNewHref(s)} className={yesCls}>
                            {d.yes}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => yes(s)}
                            className={yesCls}
                          >
                            {isBusy ? "Saving…" : d.yes}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => no(s)}
                          className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-surface text-muted text-xs font-medium disabled:opacity-50"
                        >
                          {d.no}
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {live.length > SHOW_FIRST && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="w-full px-5 py-2.5 border-t border-border text-xs font-medium text-accent hover:bg-surface rounded-b-2xl"
            >
              {showAll ? "Show fewer" : `Show ${live.length - SHOW_FIRST} more`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
