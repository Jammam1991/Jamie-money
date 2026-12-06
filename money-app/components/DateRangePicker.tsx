"use client";

import { useSearchParams, usePathname } from "next/navigation";
import { useState, useRef, useEffect, Suspense } from "react";
import { createPortal } from "react-dom";
import { useNavProgress } from "./NavProgress";

const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// No "NEW" badge — see the same note in app/business/components/DateFilterBar.tsx.
// It was hardcoded per-preset with nothing to expire it, so three presets here
// wore it permanently.
type Preset = { id: string; label: string };

const PRESETS: Preset[] = [
  { id: "today",       label: "Today" },
  { id: "thisWeek",    label: "This Week" },
  { id: "last7Days",   label: "Last 7 Days" },
  { id: "thisMonth",   label: "This Month" },
  { id: "lastMonth",   label: "Last Month" },
  { id: "last30Days",  label: "Last 30 Days" },
  { id: "currentQtr",  label: "Current QTR" },
  { id: "currentYear", label: "Current Year" },
  { id: "lastYear",    label: "Last Year" },
  { id: "allTime",     label: "All Time" },
  { id: "custom",      label: "Custom…" },
];

function pad2(n: number) { return String(n).padStart(2, "0"); }

// The star in the dropdown means "always open THIS page on this range". It is
// kept per page (the key carries the path) because the pages that share this
// picker want different things: starring Current Year on an Overview must not
// also make the Transactions list stop opening on All Time.
//
// "custom" can't be starred: it needs a from/to, and a pinned pair of dates
// goes stale the day after it's saved.
function starKey(pathname: string) { return `dateRangeStar:${pathname}`; }

function readStar(pathname: string): string | null {
  try {
    const v = localStorage.getItem(starKey(pathname));
    return v && v !== "custom" && PRESETS.some(p => p.id === v) ? v : null;
  } catch {
    return null;
  }
}

function writeStar(pathname: string, id: string | null) {
  try {
    if (id) localStorage.setItem(starKey(pathname), id);
    else localStorage.removeItem(starKey(pathname));
  } catch {
    // Storage blocked (private mode): the star just won't stick.
  }
}

function detectMonthRange(from?: string, to?: string): { year: number; month: number } | null {
  if (!from || !to || from.length < 10 || to.length < 10) return null;
  const fy = Number(from.slice(0, 4));
  const fm = Number(from.slice(5, 7));
  const fd = Number(from.slice(8, 10));
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  const td = Number(to.slice(8, 10));
  if (fy !== ty || fm !== tm || fd !== 1) return null;
  if (td !== new Date(fy, fm, 0).getDate()) return null;
  return { year: fy, month: fm };
}

function getButtonLabel(current: string, from?: string, to?: string): string {
  if (current === "custom") {
    const mr = detectMonthRange(from, to);
    if (mr) return `${MONTH_SHORT[mr.month - 1]} ${mr.year}`;
    if (from && to) return `${from.slice(5)} – ${to.slice(5)}`;
    return "Custom";
  }
  // "thisYear" is a legacy alias — show as "Current Year"
  if (current === "thisYear") return "Current Year";
  return PRESETS.find(p => p.id === current)?.label ?? "This Month";
}

function Inner({ current, from, to }: { current: string; from?: string; to?: string }) {
  // Every navigation below passes `scroll: false` (the default `navigate`
  // applies). Changing the period must leave you exactly where you were on
  // the page — Next scrolls to the top by default, which loses your place
  // when you flip between date ranges to compare a card partway down the
  // dashboard.
  //
  // `navigate` also runs the push inside a transition, which is what raises
  // the global progress bar: these pages re-render on the server, so there's
  // a real gap where the old numbers are still on screen under the new
  // period label. See components/NavProgress.tsx.
  const { navigate: pushWithProgress, isNavigating } = useNavProgress();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [open, setOpen] = useState(false);
  const [monthOpen, setMonthOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => {
    const mr = detectMonthRange(from, to);
    return mr?.year ?? new Date().getFullYear();
  });
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const [fromVal, setFromVal] = useState(from ?? "");
  const [toVal, setToVal] = useState(to ?? "");
  // null = nothing starred on this page, so it opens on the last range picked.
  // Only read inside the dropdown, which never renders on the server.
  const [starred, setStarred] = useState<string | null>(() =>
    typeof window !== "undefined" ? readStar(pathname) : null,
  );

  // On arrival with no range in the URL, decide what to open on:
  //   1. this page's starred range, if there is one — it always wins;
  //   2. otherwise the last range picked (shared by every page on this picker).
  useEffect(() => {
    // A link that names its own range is left alone.
    if (searchParams.get("range") || searchParams.get("from") || searchParams.get("to")) return;

    const star = readStar(pathname);
    if (star) {
      // Already showing it (the star matches this page's built-in default):
      // navigating to the same view would only re-run the whole server page.
      if (star === current || (star === "currentYear" && current === "thisYear")) return;
      const params = new URLSearchParams(searchParams.toString());
      params.set("range", star);
      pushWithProgress(`${pathname}?${params.toString()}`);
      return;
    }

    const savedRange = localStorage.getItem("dateRangePreference");
    const savedFrom = localStorage.getItem("dateRangeFrom");
    const savedTo = localStorage.getItem("dateRangeTo");

    if (savedRange) {
      const params = new URLSearchParams(searchParams.toString());
      params.set("range", savedRange);
      params.delete("from");
      params.delete("to");
      if (savedFrom && savedRange === "custom") {
        params.set("from", savedFrom);
      }
      if (savedTo && savedRange === "custom") {
        params.set("to", savedTo);
      }
      pushWithProgress(`${pathname}?${params.toString()}`);
    }
  }, []);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setFromVal(from ?? ""); }, [from]);
  useEffect(() => { setToVal(to ?? ""); }, [to]);

  const buttonLabel = getButtonLabel(current, from, to);
  const monthRange = detectMonthRange(from, to);

  function navigate(range: string, newFrom?: string, newTo?: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", range);
    params.delete("month");
    params.delete("from");
    params.delete("to");
    if (newFrom) params.set("from", newFrom);
    if (newTo) params.set("to", newTo);
    pushWithProgress(`${pathname}?${params.toString()}`);
    setOpen(false);

    // Save preference to localStorage
    localStorage.setItem("dateRangePreference", range);
    if (newFrom) localStorage.setItem("dateRangeFrom", newFrom);
    if (newTo) localStorage.setItem("dateRangeTo", newTo);
  }

  function selectPreset(id: string) {
    navigate(id);
  }

  function selectMonth(year: number, month: number) {
    const f = `${year}-${pad2(month)}-01`;
    const t = `${year}-${pad2(month)}-${pad2(new Date(year, month, 0).getDate())}`;
    navigate("custom", f, t);
  }

  function applyCustom() {
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", "custom");
    params.delete("month");
    if (fromVal) params.set("from", fromVal); else params.delete("from");
    if (toVal) params.set("to", toVal); else params.delete("to");
    pushWithProgress(`${pathname}?${params.toString()}`);

    // Save preference to localStorage
    localStorage.setItem("dateRangePreference", "custom");
    if (fromVal) localStorage.setItem("dateRangeFrom", fromVal);
    if (toVal) localStorage.setItem("dateRangeTo", toVal);
  }

  function openDropdown() {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceRight = window.innerWidth - rect.left;
    const dropW = Math.min(Math.max(rect.width, 240), spaceRight - 8);
    setDropdownStyle({
      position: "fixed",
      top: rect.bottom + 4,
      left: rect.left,
      width: dropW,
      zIndex: 9999,
      maxHeight: `${window.innerHeight - rect.bottom - 12}px`,
      overflowY: "auto",
    });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        dropdownRef.current?.contains(e.target as Node)
      ) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const isCustomNonMonth = current === "custom" && !monthRange;

  const dropdown = open ? (
    <div
      ref={dropdownRef}
      style={dropdownStyle}
      className="bg-card border border-border rounded-xl shadow-2xl"
    >
      <div className="py-1">
        {PRESETS.map((p) => {
          const isActive =
            (p.id === current || (p.id === "currentYear" && current === "thisYear")) &&
            !(p.id === "custom" && monthRange);
          const canStar = p.id !== "custom";
          const isStarred = starred === p.id;
          return (
            <div
              key={p.id}
              className={`flex items-center gap-0 transition-colors ${
                isActive
                  ? "bg-surface text-foreground"
                  : "text-muted hover:bg-surface hover:text-foreground"
              }`}
            >
              <button
                type="button"
                onClick={() => selectPreset(p.id)}
                className={`flex-1 text-left px-4 py-2.5 text-sm flex items-center gap-2 ${
                  isActive ? "font-semibold" : ""
                }`}
              >
                <span className="flex-1">{p.label}</span>
                {isActive && (
                  <svg
                    className="w-3 h-3 text-emerald-700 shrink-0"
                    viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"
                    strokeLinecap="round" strokeLinejoin="round"
                  >
                    <polyline points="2,6 5,9 10,3" />
                  </svg>
                )}
              </button>
              {canStar && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = isStarred ? null : p.id;
                    setStarred(next);
                    writeStar(pathname, next);
                  }}
                  className="px-3 py-2.5 text-muted hover:text-foreground transition-colors shrink-0"
                  title={
                    isStarred
                      ? `This page always opens on ${p.label}. Tap to turn that off.`
                      : `Always open this page on ${p.label}`
                  }
                  aria-label={
                    isStarred
                      ? `Stop always opening this page on ${p.label}`
                      : `Always open this page on ${p.label}`
                  }
                  aria-pressed={isStarred}
                >
                  <svg
                    className={`w-4 h-4 ${isStarred ? "fill-amber-400 text-amber-800" : ""}`}
                    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                    strokeLinecap="round" strokeLinejoin="round"
                  >
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Month picker accordion */}
      <div className="border-t border-border">
        <button
          type="button"
          onClick={() => setMonthOpen(v => !v)}
          className="w-full px-4 py-2.5 text-sm text-muted hover:bg-surface hover:text-foreground flex items-center justify-between transition-colors"
        >
          <span className="font-medium">Month</span>
          <svg
            className={`w-3.5 h-3.5 transition-transform duration-150 ${monthOpen ? "rotate-180" : ""}`}
            viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
            strokeLinecap="round" strokeLinejoin="round"
          >
            <polyline points="2,4 6,8 10,4" />
          </svg>
        </button>
        {monthOpen && (
          <div className="px-3 pb-3">
            {/* Year nav */}
            <div className="flex items-center justify-between py-1 px-1 mb-1">
              <button
                type="button"
                onClick={() => setPickerYear(y => y - 1)}
                className="p-1.5 rounded hover:bg-surface text-muted hover:text-foreground transition-colors"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="8,2 4,6 8,10" />
                </svg>
              </button>
              <span className="text-xs font-bold text-foreground">{pickerYear}</span>
              <button
                type="button"
                onClick={() => setPickerYear(y => y + 1)}
                className="p-1.5 rounded hover:bg-surface text-muted hover:text-foreground transition-colors"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="4,2 8,6 4,10" />
                </svg>
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {MONTH_SHORT.map((m, i) => {
                const isSelected =
                  !!monthRange &&
                  monthRange.year === pickerYear &&
                  monthRange.month === i + 1;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => selectMonth(pickerYear, i + 1)}
                    className={`text-xs py-2 rounded-lg font-medium transition-colors ${
                      isSelected
                        ? "bg-emerald-700 text-white"
                        : "hover:bg-surface text-muted hover:text-foreground"
                    }`}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? () => setOpen(false) : openDropdown}
        className="px-3 py-1.5 rounded-lg text-sm font-semibold border border-border bg-card text-foreground shadow-sm hover:bg-surface focus:ring-2 focus:ring-emerald-500 focus:outline-none cursor-pointer flex items-center gap-1.5 uppercase tracking-wide"
      >
        {buttonLabel}
        {/* While the new period is loading the figures on screen still belong
            to the OLD one. The top bar says the page is busy; this says it's
            this control's doing, so the stale numbers can't be misread as the
            new period's. */}
        {isNavigating ? (
          <span
            className="inline-block w-3.5 h-3.5 shrink-0 rounded-full border-2 border-emerald-400/30 border-t-emerald-400 animate-spin"
            aria-hidden="true"
          />
        ) : (
          <svg
            className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          >
            <polyline points="2,4 6,8 10,4" />
          </svg>
        )}
      </button>

      {typeof window !== "undefined" && dropdown && createPortal(dropdown, document.body)}

      {isCustomNonMonth && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <input
            type="date"
            value={fromVal}
            onChange={(e) => setFromVal(e.target.value)}
            className="text-sm border border-border rounded-lg px-2 py-1.5 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <span className="text-faint text-sm">–</span>
          <input
            type="date"
            value={toVal}
            onChange={(e) => setToVal(e.target.value)}
            className="text-sm border border-border rounded-lg px-2 py-1.5 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            onClick={applyCustom}
            className="text-xs font-semibold px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors"
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}

export function DateRangePicker(props: { current: string; from?: string; to?: string }) {
  return (
    <Suspense fallback={<div className="h-9 bg-surface rounded-lg animate-pulse w-36" />}>
      <Inner {...props} />
    </Suspense>
  );
}
