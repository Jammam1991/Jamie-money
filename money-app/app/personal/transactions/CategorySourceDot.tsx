"use client";

import { HoverTip } from "@/components/HoverTip";

// Tiny provenance dot shown next to a transaction's category. Tells you at a
// glance whether a person set the category or the computer did. Deliberately
// subtle — a 6px dot with a hover explanation (native `title` tooltips are
// unreliable, so we use HoverTip like the rest of the row).
//
// 'human' = a person picked it (brighter sky dot, filled).
// A known machine source = the computer set it (faint gray dot, filled).
// null/unrecognized = origin can't be traced (hollow gray ring). We still show
//   a dot so every categorized row has one — a blank would read as "broken".

const SOURCE_META: Record<string, { human: boolean; label: string; short: string }> = {
  human: { human: true, label: "You set this category.", short: "You" },
  plaid: { human: false, label: "Category set automatically from the bank feed.", short: "Bank feed" },
  rule: { human: false, label: "Category set automatically by one of your rules.", short: "A rule" },
  ai: {
    human: false,
    label: "Category guessed from what this merchant sells. Worth a look.",
    short: "Merchant lookup",
  },
  csv: { human: false, label: "Category imported from a CSV file.", short: "CSV import" },
  "auto-split": { human: false, label: "Category set automatically when the app split this payment.", short: "Auto-split" },
  paycheck: { human: false, label: "Category set automatically by the paycheck importer.", short: "Paycheck importer" },
  system: { human: false, label: "Category set automatically by the app.", short: "The app" },
};

const UNKNOWN_LABEL = "The app can't tell who set this category.";

// Short human-readable label for who/what set the category. Never null now —
// an untraceable origin reads as "Unknown" so the row's "Set by …" summary
// always has something to show.
export function categorySourceLabel(source: string | null | undefined): string {
  if (!source) return "Unknown";
  return SOURCE_META[source]?.short ?? "Unknown";
}

export function CategorySourceDot({ source }: { source: string | null | undefined }) {
  const meta = source ? SOURCE_META[source] : undefined;

  // Untraceable (null or an unrecognized source): a hollow gray ring.
  if (!meta) {
    return (
      <HoverTip
        text={UNKNOWN_LABEL}
        className="inline-flex shrink-0 items-center cursor-help"
      >
        <span
          aria-label="Category origin unknown"
          className="inline-block w-1.5 h-1.5 rounded-full border border-faint/50"
        />
      </HoverTip>
    );
  }

  return (
    <HoverTip
      text={meta.label}
      className="inline-flex shrink-0 items-center cursor-help"
    >
      <span
        aria-label={meta.human ? "Category set by a person" : "Category set by the computer"}
        className={`inline-block w-1.5 h-1.5 rounded-full ${
          meta.human ? "bg-sky-400/80" : "bg-faint/60"
        }`}
      />
    </HoverTip>
  );
}
