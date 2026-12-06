"use client";

// Small count bubble pinned to the top-right of the select-mode toolbar button
// on the Personal and Business transaction pages. The toolbar is sticky, so this
// stays on screen while the list scrolls — that's the point: you can see how many
// rows are picked without scrolling back to the top.
//
// The parent must be `relative`. The fill comes from the mode accent, so it reads
// green on Personal and blue on Business without any per-page styling. The halo
// ring has to match whatever the toolbar sits on (Personal = bg-surface,
// Business = bg-card), so the caller passes it in.
export function SelectionCountBubble({
  count,
  ringClass = "ring-card",
}: {
  count: number;
  ringClass?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[10px] font-bold leading-none flex items-center justify-center ring-2 ${ringClass} pointer-events-none tabular-nums`}
    >
      {count > 999 ? "999+" : count}
    </span>
  );
}
