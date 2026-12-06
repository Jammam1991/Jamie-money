"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Hover tooltip that renders into document.body via a portal, so it is NOT
// clipped by ancestors with `overflow-hidden` or a CSS `transform` (e.g. the
// swipeable transaction rows). Positioned with `fixed` off the trigger's
// bounding rect: above the trigger normally, below it when the trigger sits
// near the top of the viewport. Right-aligned so triggers near the right edge
// stay on screen. Mouse-only (no touch) — matches native tooltip behavior.
export function HoverTip({
  text,
  children,
  className,
  width = 192,
}: {
  text: string;
  children: ReactNode;
  className?: string;
  width?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; below: boolean } | null>(null);

  function show() {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = r.top < 90; // not enough room above — drop it below instead
    setCoords({ left: r.right, top: below ? r.bottom + 6 : r.top - 6, below });
  }

  return (
    <span ref={ref} className={className} onMouseEnter={show} onMouseLeave={() => setCoords(null)}>
      {children}
      {coords &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            style={{
              position: "fixed",
              left: coords.left,
              top: coords.top,
              width,
              transform: `translate(-100%, ${coords.below ? "0" : "-100%"})`,
            }}
            className="pointer-events-none z-[9999] rounded-lg bg-inverted px-2 py-1 text-[11px] font-normal leading-snug normal-case tracking-normal text-left text-white shadow-lg"
          >
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}
