"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

// A row you can swipe on a phone to show buttons behind it, like the iPhone's
// own lists: swipe left for `actions` (Edit, Delete…) on the right edge, swipe
// right for `leading` ones on the left edge. Mouse and keyboard users keep the
// row's own buttons — this only adds the touch gesture on top. Same feel as
// SwipeTodoRow.

const SNAP_PX = 44;          // a swipe past this snaps the buttons open
const BTN_W = 68;            // width of each button
const HORIZONTAL_START = 8;  // finger travel before we decide it's a swipe
const VERTICAL_GUARD = 12;   // ...or a scroll

export type SwipeAction = { label: string; onClick: () => void; tone: "edit" | "delete" | "muted" | "paid" };

const TONE: Record<SwipeAction["tone"], string> = { edit: "#1f5fa8", delete: "var(--neg)", muted: "#6b7280", paid: "var(--pos)" };

export function SwipeActionsRow({ children, actions, leading = [], className = "", style, rounded = "rounded-lg" }: {
  children: ReactNode;
  /** Shown by a left swipe, on the right edge. No actions on either side = a plain row, no gesture. */
  actions: SwipeAction[];
  /** Shown by a right swipe, on the left edge. */
  leading?: SwipeAction[];
  /** for the outer box, e.g. a calendar block's position */
  className?: string;
  style?: CSSProperties;
  rounded?: string;
}) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const dxRef = useRef(0);
  const startX = useRef(0);
  const startY = useRef(0);
  const startDx = useRef(0);
  const locked = useRef<"none" | "h" | "v">("none");
  // Set by a real swipe so the click the browser fires after touchend doesn't
  // also open the row.
  const swallowClick = useRef(false);
  const revealPx = actions.length * BTN_W;   // how far a left swipe opens (dx goes negative)
  const leadPx = leading.length * BTN_W;     // how far a right swipe opens (dx goes positive)

  const move = (v: number) => { dxRef.current = v; setDx(v); };
  const close = () => { move(0); setOpen(false); };

  // A touch anywhere else closes an open row.
  useEffect(() => {
    if (!open) return;
    const outside = (e: TouchEvent | MouseEvent) => {
      if (rowRef.current && !rowRef.current.contains(e.target as Node)) { dxRef.current = 0; setDx(0); setOpen(false); }
    };
    document.addEventListener("touchstart", outside, { passive: true });
    document.addEventListener("mousedown", outside, { passive: true });
    return () => {
      document.removeEventListener("touchstart", outside);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  if (actions.length === 0 && leading.length === 0) return <div className={className} style={style}>{children}</div>;

  function onTouchStart(e: React.TouchEvent) {
    swallowClick.current = false;
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    startDx.current = dxRef.current;
    locked.current = "none";
  }

  function onTouchMove(e: React.TouchEvent) {
    const ax = e.touches[0].clientX - startX.current;
    const ay = e.touches[0].clientY - startY.current;
    if (locked.current === "none") {
      if (Math.abs(ay) > VERTICAL_GUARD && Math.abs(ax) < Math.abs(ay) * 2) {
        locked.current = "v";
        if (open) close();
        return;
      }
      // Only a clearly sideways drag counts, so a scroll can't open the buttons.
      if (Math.abs(ax) <= HORIZONTAL_START || Math.abs(ax) < Math.abs(ay) * 2) return;
      locked.current = "h";
      setDragging(true);
    }
    if (locked.current !== "h") return;
    swallowClick.current = true;
    // A side with no buttons doesn't move; rubber-band past the last button.
    const raw = Math.max(revealPx ? -Infinity : 0, Math.min(leadPx ? Infinity : 0, startDx.current + ax));
    if (raw < 0) move(Math.max(raw, -revealPx + (raw + revealPx) * 0.35));
    else move(Math.min(raw, leadPx + (raw - leadPx) * 0.35));
  }

  function onTouchEnd() {
    const wasSwipe = locked.current === "h";
    locked.current = "none";
    setDragging(false);
    if (!wasSwipe) return;
    const end = dxRef.current;
    // Open, and dragged back toward the middle: close.
    if (open && Math.abs(end) < Math.abs(startDx.current) && Math.abs(end - startDx.current) >= SNAP_PX) return close();
    if (end <= -SNAP_PX && revealPx) { move(-revealPx); setOpen(true); return; }
    if (end >= SNAP_PX && leadPx) { move(leadPx); setOpen(true); return; }
    close();
  }

  const buttons = (list: SwipeAction[], shown: boolean) =>
    list.map((a) => (
      <button
        key={a.label}
        type="button"
        tabIndex={open && shown ? 0 : -1}
        onClick={() => { close(); a.onClick(); }}
        className="h-full flex items-center justify-center text-white text-xs font-semibold cursor-pointer"
        style={{ width: BTN_W, background: TONE[a.tone] }}
      >
        {a.label}
      </button>
    ));

  return (
    <div ref={rowRef} className={`relative overflow-hidden ${rounded} ${className}`} style={style}>
      {leadPx > 0 && (
        <div className="absolute inset-y-0 left-0 flex" style={{ width: leadPx, visibility: dx > 0 ? "visible" : "hidden" }}>
          {buttons(leading, dx > 0)}
        </div>
      )}
      {revealPx > 0 && (
        <div className="absolute inset-y-0 right-0 flex" style={{ width: revealPx, visibility: dx < 0 ? "visible" : "hidden" }}>
          {buttons(actions, dx < 0)}
        </div>
      )}
      <div
        className={`relative h-full bg-card ${rounded}`}
        style={{ transform: `translateX(${dx}px)`, transition: dragging ? "none" : "transform 0.2s ease", touchAction: "pan-y" }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClickCapture={(e) => {
          // After a swipe, or while the buttons are showing, a tap only closes the row.
          if (swallowClick.current || open) {
            e.preventDefault();
            e.stopPropagation();
            swallowClick.current = false;
            if (open) close();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
