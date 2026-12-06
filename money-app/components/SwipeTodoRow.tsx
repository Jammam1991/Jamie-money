"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// A to-do row you can swipe on a phone: swipe right to mark it done, swipe
// left to reveal quick date buttons (Today, Tomorrow, +1 week, Pick…). Mouse
// and keyboard users keep the row's own checkbox and editor — this only adds
// touch gestures on top.

const DONE_PX = 120;         // a right swipe past this marks the to-do done
const SNAP_PX = 44;          // a left swipe past this snaps the date buttons open
const BTN_W = 64;            // width of each date button
const HORIZONTAL_START = 8;  // finger travel before we decide it's a swipe
const VERTICAL_GUARD = 12;   // ...or a scroll
// Fixed blue, not --accent: on Personal the accent is the same green as Done.
const DATE_BLUE = "#1f5fa8";

function plusDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
const short = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function SwipeTodoRow({ children, today, due, onDone, onMove, onPickDate, disabled, rounded = "rounded-lg" }: {
  children: ReactNode;
  today: string;
  /** current due date — a quick pick that matches it is left out */
  due: string | null;
  onDone: () => void;
  onMove: (date: string) => void;
  /** opens the full editor to choose any date */
  onPickDate: () => void;
  /** no gestures, e.g. while the row's edit form (with its own inputs) is open */
  disabled?: boolean;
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
  // also open the editor or tick the box.
  const swallowClick = useRef(false);

  const picks = [
    { label: "Today", date: today },
    { label: "Tmrw", date: plusDays(today, 1) },
    { label: "+1 wk", date: plusDays(today, 7) },
  ].filter((p) => p.date !== due);
  const revealPx = (picks.length + 1) * BTN_W;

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

  function onTouchStart(e: React.TouchEvent) {
    swallowClick.current = false;
    if (disabled) { locked.current = "v"; return; }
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
      // Only a clearly sideways drag counts, so a scroll can't tick a to-do.
      if (Math.abs(ax) <= HORIZONTAL_START || Math.abs(ax) < Math.abs(ay) * 2) return;
      locked.current = "h";
      setDragging(true);
    }
    if (locked.current !== "h") return;
    swallowClick.current = true;
    const raw = startDx.current + ax;
    // Rubber-band past the done point and past the last date button.
    move(raw > 0
      ? Math.min(raw, DONE_PX + (raw - DONE_PX) * 0.35)
      : Math.max(raw, -revealPx + (raw + revealPx) * 0.35));
  }

  function onTouchEnd() {
    const wasSwipe = locked.current === "h";
    locked.current = "none";
    setDragging(false);
    if (!wasSwipe) return;
    const end = dxRef.current;
    if (end >= DONE_PX) {
      close();
      onDone();
      return;
    }
    if (open && end - startDx.current >= SNAP_PX) return close();
    if (end <= -SNAP_PX) {
      move(-revealPx);
      setOpen(true);
      return;
    }
    close();
  }

  const pickBtn = "h-full flex flex-col items-center justify-center text-white text-xs font-semibold leading-tight cursor-pointer";
  const right = Math.max(dx, 0);
  return (
    <div ref={rowRef} className={`relative overflow-hidden ${rounded}`}>
      {/* Done — revealed under a right swipe, solid once a release would tick it */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 flex items-center pl-4 text-white text-xs font-semibold transition-colors"
        style={{ width: right, background: right >= DONE_PX ? "var(--pos)" : "color-mix(in srgb, var(--pos) 55%, var(--card))" }}
      >
        {right > 40 && (
          <span className="flex items-center gap-1 whitespace-nowrap">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
            Done
          </span>
        )}
      </div>
      {/* Date buttons — revealed under a left swipe */}
      <div className="absolute inset-y-0 right-0 flex" style={{ width: revealPx, visibility: dx < 0 ? "visible" : "hidden" }}>
        {picks.map((p) => (
          <button
            key={p.label}
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={() => { close(); onMove(p.date); }}
            className={pickBtn}
            style={{ width: BTN_W, background: DATE_BLUE }}
          >
            {p.label}
            <span className="font-normal opacity-80">{short(p.date)}</span>
          </button>
        ))}
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          onClick={() => { close(); onPickDate(); }}
          className={pickBtn}
          style={{ width: BTN_W, background: "var(--warn)" }}
        >
          <svg className="w-4 h-4 mb-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" strokeWidth={2} /><path strokeLinecap="round" strokeWidth={2} d="M3 10h18M8 3v4M16 3v4" /></svg>
          Pick
        </button>
      </div>
      <div
        className={`relative bg-card ${rounded}`}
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
