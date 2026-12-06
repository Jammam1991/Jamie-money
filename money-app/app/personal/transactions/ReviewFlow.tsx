"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { updateTransaction } from "./actions";

/**
 * Filing uncategorized transactions, one at a time.
 *
 * Doing this on the transactions table means finding the row, opening it,
 * hunting a category in a small control, and going back for the next one. The
 * work is repetitive, so it should be a loop: one transaction filling the
 * screen, the category list right under it, and the next one already queued.
 *
 * Two deliberate constraints:
 *
 *  - It takes its rows as a PROP from the transactions page rather than
 *    querying. That page's scoping is ~100 lines of owner isolation, Lennon
 *    Court rules, distribution overrides and NULL semantics, each comment
 *    describing a bug it already fixed. Re-deriving that here to save a prop
 *    risks filing a transaction under the wrong profile.
 *  - It files through updateTransaction({ category }), the same action the
 *    overview's uncategorized card uses, which stamps category_source="human"
 *    on its own. No new write path.
 *
 * Suggestions come in as a prop from the same map the swipe rows use — filing
 * history for that payee, augmented with keyword matches. They are offered as
 * chips, never pre-selected: the whole category list stays open underneath, so
 * a wrong suggestion costs a glance rather than a tap.
 */

export type ReviewTx = {
  id: string;
  date: string;
  payee: string | null;
  amount: number;
  account: string | null;
  /**
   * Categories this payee has been filed as before, plus keyword matches —
   * the map the swipe rows already use. Not a second opinion computed here:
   * two suggestion engines in one app would eventually disagree about the
   * same transaction. Empty when the payee is new.
   */
  suggestions?: string[];
};

function initials(payee: string | null): string {
  const words = (payee ?? "").replace(/[^A-Za-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return (words[0][0] + (words[1]?.[0] ?? "")).toUpperCase();
}

function money(n: number) {
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : "+"}$${s}`;
}

function prettyDate(iso: string) {
  // Parsed as parts, not `new Date(iso)` — that reads a bare yyyy-mm-dd as UTC
  // and renders the day before for anyone behind it.
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function ReviewFlow({
  txs,
  categories,
  onClose,
}: {
  txs: ReviewTx[];
  categories: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [search, setSearch] = useState("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [filed, setFiled] = useState(0);

  const tx = txs[i];
  const remaining = txs.length - i;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories.slice(0, 60);
    return categories.filter((c) => c.toLowerCase().includes(q)).slice(0, 60);
  }, [categories, search]);

  function advance() {
    setSearch("");
    setError(null);
    setI((n) => n + 1);
  }

  function file(category: string) {
    if (!tx) return;
    setError(null);
    startTransition(async () => {
      const res = await updateTransaction(tx.id, { category });
      if (res?.error) {
        setError(res.error);
        return;
      }
      setFiled((n) => n + 1);
      advance();
    });
  }

  function done() {
    // Only refresh if something actually changed — a refresh on the heaviest
    // list in the app is not free.
    if (filed > 0) router.refresh();
    onClose();
  }

  if (typeof document === "undefined") return null;

  const body = (
    <div
      className="fixed inset-0 z-[90] flex flex-col"
      style={{ background: "var(--accent)", color: "#fff" }}
      role="dialog"
      aria-label="Review uncategorized transactions"
    >
      <div className="flex items-center justify-between px-4 pt-3 pb-2 shrink-0"
           style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
        <button
          type="button"
          onClick={done}
          aria-label="Close review"
          className="w-11 h-11 -ml-2 grid place-items-center rounded-full"
          style={{ color: "rgba(255,255,255,0.9)" }}
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden>
            <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <span className="text-[13px] font-bold" style={{ color: "rgba(255,255,255,0.9)" }}>
          {tx ? `${remaining} left` : "All done"}
        </span>
      </div>

      {!tx ? (
        <div className="flex-1 flex flex-col items-center justify-center px-8 text-center gap-3">
          <div className="w-14 h-14 rounded-full grid place-items-center" style={{ background: "rgba(255,255,255,0.18)" }}>
            <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
            </svg>
          </div>
          <p className="text-2xl font-extrabold tracking-tight">
            {filed > 0 ? `${filed} filed` : "Nothing to review"}
          </p>
          <p className="text-[13px]" style={{ color: "rgba(255,255,255,0.85)" }}>
            {filed > 0 ? "That's everything in this view." : "No uncategorized transactions here."}
          </p>
          <button
            type="button"
            onClick={done}
            className="mt-3 px-5 py-2.5 rounded-xl text-[15px] font-bold bg-card"
            style={{ color: "var(--accent)" }}
          >
            Done
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] gap-3">
          {/* The transaction, big enough to decide from without squinting. */}
          <div className="bg-card rounded-2xl px-5 pt-5 pb-4 shrink-0" style={{ color: "var(--foreground)" }}>
            <div className="flex items-start gap-3">
              <span className="w-11 h-11 rounded-xl shrink-0 grid place-items-center text-[13px] font-extrabold bg-surface text-muted" aria-hidden>
                {initials(tx.payee)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[17px] font-bold leading-snug break-words">{tx.payee?.trim() || "Unknown"}</p>
                <p className="text-xs text-faint mt-0.5">
                  {prettyDate(tx.date)}
                  {tx.account ? ` · ${tx.account}` : ""}
                </p>
              </div>
            </div>
            <p className={`text-3xl font-extrabold tabular-nums tracking-tight mt-3 ${tx.amount < 0 ? "text-neg" : "text-pos"}`}>
              {money(tx.amount)}
            </p>
          </div>

          {/* The category list, already open. Nothing to tap to reveal it. */}
          <div className="bg-card rounded-2xl flex-1 min-h-0 flex flex-col overflow-hidden" style={{ color: "var(--foreground)" }}>
            {(tx.suggestions?.length ?? 0) > 0 && (
              <div className="px-3 pt-3 pb-1 shrink-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint mb-2">
                  Suggested
                </p>
                <div className="flex flex-wrap gap-2">
                  {tx.suggestions!.slice(0, 4).map((c) => (
                    <button
                      key={c}
                      type="button"
                      disabled={isPending}
                      onClick={() => file(c)}
                      // Offered, never pre-selected — and the full list is still
                      // right below, so a wrong suggestion costs a glance.
                      className="min-h-[44px] px-3.5 py-2 rounded-xl text-[14px] font-bold disabled:opacity-50"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="p-3 shrink-0 border-b border-border">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search categories…"
                aria-label="Search categories"
                // 16px on phones: anything smaller and iOS zooms the page on focus.
                className="w-full text-[16px] sm:text-sm bg-surface border border-border rounded-xl px-3 py-2.5 text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent/40"
              />
            </div>
            {error && (
              <p className="px-4 py-2 text-xs text-neg shrink-0">{error}</p>
            )}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-border">
              {shown.length === 0 ? (
                <p className="px-4 py-4 text-sm text-faint">No category matches “{search.trim()}”.</p>
              ) : (
                shown.map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={isPending}
                    onClick={() => file(c)}
                    className="w-full text-left px-4 py-3.5 text-[15px] text-foreground hover:bg-surface disabled:opacity-50 min-h-[48px]"
                  >
                    {c}
                  </button>
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={advance}
            disabled={isPending}
            className="shrink-0 py-3 text-[14px] font-bold rounded-xl disabled:opacity-50"
            style={{ background: "rgba(255,255,255,0.16)", color: "#fff" }}
          >
            Skip for now
          </button>
        </div>
      )}
    </div>
  );

  return createPortal(body, document.body);
}
