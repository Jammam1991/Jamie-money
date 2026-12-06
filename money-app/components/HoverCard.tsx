"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// A lightweight hover tooltip that follows the cursor. Rendered through a
// portal to document.body so it's never clipped by a scroll container, and
// pointer-events-none so it never blocks the clicks underneath. Deliberately
// NOT the native `title` attribute (project rule: use CSS/JS hover, not the
// browser's built-in tooltip).
export function HoverCard({
  children,
  card,
  onClick,
  className = "",
  width = 300,
}: {
  children: ReactNode;
  card: ReactNode;
  onClick?: () => void;
  className?: string;
  width?: number;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const CARD_H = 210;

  return (
    <div
      className={className}
      onClick={onClick}
      onMouseMove={(e) => setPos({ x: e.clientX, y: e.clientY })}
      onMouseLeave={() => setPos(null)}
    >
      {children}
      {pos &&
        typeof window !== "undefined" &&
        createPortal(
          <div
            style={{
              position: "fixed",
              left: Math.min(pos.x + 16, window.innerWidth - width - 8),
              top: Math.min(pos.y + 16, window.innerHeight - CARD_H - 8),
              zIndex: 60,
              width,
            }}
            className="pointer-events-none rounded-xl border border-border bg-popover shadow-2xl p-3 text-xs text-foreground"
          >
            {card}
          </div>,
          document.body,
        )}
    </div>
  );
}
