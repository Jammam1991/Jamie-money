"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type TxSummaryRow = { label: string; value: string };

// Global state for tracking the currently open popup so only one can be visible at a time.
let openPopupId: string | null = null;

export function TxSummaryHover({
  title,
  rows,
  badges,
  children,
  className,
  width = 240,
  align = "right",
  onClick,
}: {
  title: string;
  rows: TxSummaryRow[];
  badges?: string[];
  children: ReactNode;
  className?: string;
  width?: number;
  align?: "left" | "right";
  onClick?: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const popupIdRef = useRef<string>(Math.random().toString(36));
  const [coords, setCoords] = useState<{ left: number; top: number; below: boolean } | null>(null);

  function show() {
    const el = ref.current;
    if (!el) return;

    // Close any other open popup
    if (openPopupId && openPopupId !== popupIdRef.current) {
      const others = document.querySelectorAll('[data-tx-popup-id]');
      others.forEach((p) => {
        if (p.getAttribute('data-tx-popup-id') !== popupIdRef.current) {
          p.remove();
        }
      });
    }
    openPopupId = popupIdRef.current;

    const r = el.getBoundingClientRect();
    const below = r.top < 200;
    setCoords({ left: align === "left" ? r.left : r.right, top: below ? r.bottom + 6 : r.top - 6, below });
  }

  function hide() {
    if (openPopupId === popupIdRef.current) {
      openPopupId = null;
    }
    setCoords(null);
  }

  // Close on scroll or outside click
  useEffect(() => {
    if (!coords) return;

    function handleScroll() {
      hide();
    }

    function handleClickOutside(e: MouseEvent | TouchEvent) {
      if (popupRef.current && !popupRef.current.contains(e.target as Node) &&
          ref.current && !ref.current.contains(e.target as Node)) {
        hide();
      }
    }

    document.addEventListener("scroll", handleScroll, true);
    document.addEventListener("click", handleClickOutside, true);
    document.addEventListener("touchstart", handleClickOutside, true);

    return () => {
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("click", handleClickOutside, true);
      document.removeEventListener("touchstart", handleClickOutside, true);
    };
  }, [coords]);

  return (
    <span
      ref={ref}
      className={className}
      onMouseEnter={show}
      onMouseLeave={hide}
      onClick={(e) => {
        // Always stop propagation so a tap on the amount/flag doesn't bubble
        // up to the row container and trigger navigation.
        e.stopPropagation();
        if (onClick) {
          onClick(e);
        } else {
          // No external handler: tap toggles the popup (makes it work on mobile).
          if (coords) hide();
          else show();
        }
      }}
    >
      {children}
      {coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popupRef}
            data-tx-popup-id={popupIdRef.current}
            style={{
              position: "fixed",
              left: coords.left,
              top: coords.top,
              width,
              transform: `translate(${align === "left" ? "0" : "-100%"}, ${coords.below ? "0" : "-100%"})`,
            }}
            className="z-[9999] rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-semibold text-foreground truncate leading-snug flex-1">{title}</p>
              <button
                type="button"
                onClick={hide}
                className="shrink-0 p-1 text-faint hover:text-foreground hover:bg-surface rounded transition-colors"
                aria-label="Close"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            {badges && badges.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1.5 mt-1.5">
                {badges.map((b) => (
                  <span
                    key={b}
                    className="text-[9px] font-bold px-1 py-0.5 rounded bg-accent/15 text-accent uppercase tracking-wide leading-none"
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}
            <div className="space-y-1">
              {rows.map((r) => (
                <div key={r.label} className="flex items-baseline justify-between gap-3 text-[11px] leading-snug">
                  <span className="text-faint shrink-0">{r.label}</span>
                  <span className="text-foreground text-right break-words">{r.value}</span>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
