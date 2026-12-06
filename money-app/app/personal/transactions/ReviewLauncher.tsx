"use client";

import { useState } from "react";
import { ReviewFlow, type ReviewTx } from "./ReviewFlow";

/**
 * The way into the review loop.
 *
 * Deliberately NOT another icon in the transactions header — that row already
 * holds five 36px buttons and the search field, and at 375px the field only
 * gets about 120px of typing room. Anything added there comes straight out of
 * it. This sits above the list instead, where it has room to say what it does
 * and how much there is to do, and it only appears when there is something to
 * review.
 */
export function ReviewLauncher({
  txs,
  categories,
}: {
  txs: ReviewTx[];
  categories: string[];
}) {
  const [open, setOpen] = useState(false);
  if (txs.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full mb-3 flex items-center gap-3 rounded-2xl px-4 py-3 text-left transition-opacity hover:opacity-95"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        <span
          className="w-9 h-9 rounded-xl shrink-0 grid place-items-center"
          style={{ background: "rgba(255,255,255,0.18)" }}
          aria-hidden
        >
          <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 8h14M5 12h14M5 16h8" />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">
            {txs.length} to file
          </span>
          <span className="block text-[12px]" style={{ color: "rgba(255,255,255,0.85)" }}>
            Go through them one at a time
          </span>
        </span>
        <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="m9 6 6 6-6 6" />
        </svg>
      </button>

      {open && (
        <ReviewFlow txs={txs} categories={categories} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
