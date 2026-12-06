"use client";

import { useSearchParams, usePathname } from "next/navigation";
import { useNavProgress } from "@/components/NavProgress";
import { Suspense, useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { type PeriodValue, formatPeriodLabel } from "@/lib/period";

export type { PeriodValue };

const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// No "NEW" badge: it was hardcoded per-preset with nothing to expire it, so
// "Current QTR" wore it forever. "DEFAULT" stays — that one is a permanent,
// still-true statement about which preset loads with no ?period= in the URL.
type Preset = { value: PeriodValue; label: string; badge?: "DEFAULT" };

const TOP_PRESETS: Preset[] = [
  { value: "this_month",   label: "This Month",   badge: "DEFAULT" },
  { value: "last_month",   label: "Last Month" },
  { value: "next_month",   label: "Next Month" },
  { value: "this_quarter", label: "Current QTR" },
  { value: "ytd",          label: "Current Year" },
  { value: "last_year",    label: "Last Year" },
  { value: "all_time",     label: "All Time" },
  { value: "custom",       label: "Custom…" },
];

const BOXINGRX_PRESET: Preset = { value: "boxingrx", label: "BoxingRX" };

function Inner({ defaultPeriod, showBoxingRx }: { defaultPeriod: PeriodValue; showBoxingRx: boolean }) {
  // `navigate` defaults to scroll:false and raises the shared progress bar.
  const { navigate: navigate } = useNavProgress();
  // Every navigation below goes through `navigate` (scroll:false). Changing the period
  // must leave you exactly where you were on the page — Next scrolls to
  // the top by default, which loses your place when you flip between
  // date ranges to compare a card partway down the dashboard.
  const pathname  = usePathname();
  const searchParams = useSearchParams();
  const hasInitedRef = useRef(false);

  // The displayed period must always match what the server actually rendered,
  // so it comes only from the URL (or the page's own default) — never from
  // localStorage. Otherwise a stale preference from another page (they all
  // share the key below) can show e.g. "YTD" on the button while the page
  // below it rendered "This Month" data, because the label updated on the
  // client but the server-rendered numbers didn't.
  //
  // A Budget drill-in's ?month=YYYY-MM beats `period` on both transaction
  // pages, so when it's present the button must name that month — otherwise
  // it can read "July" over a list the server filtered to October.
  const pinnedMonth = searchParams.get("month");
  const current: PeriodValue =
    pinnedMonth && /^\d{4}-\d{2}$/.test(pinnedMonth)
      ? `m:${pinnedMonth}`
      : ((searchParams.get("period") as PeriodValue) ?? defaultPeriod);

  // This bar is shared by BOTH the personal and business transaction pages, so
  // the remembered period is stored per side — a single key let each side
  // clobber the other's default. (Business keeps the legacy key; personal
  // values stored under it are simply ignored from now on.)
  const storageKey = pathname.startsWith("/personal")
    ? "personal-transactions-period"
    : "biz-transactions-period";

  // If URL has no explicit period but localStorage has a saved preference, sync it to URL
  // This ensures the server-side page filter matches what the client expects to show.
  // Use a ref to ensure this only runs once (on true initial mount), not on every remount
  // if the Suspense boundary resets — prevents losing other filter params like "reviewed"
  // due to stale useSearchParams() during the race condition.
  useEffect(() => {
    if (hasInitedRef.current) return;
    hasInitedRef.current = true;

    const urlPeriod = searchParams.get("period");
    const saved = localStorage.getItem(storageKey) as PeriodValue | null;
    // Only sync saved period if:
    // 1. No period is in the URL yet
    // 2. There's a saved period in localStorage
    // 3. It's not the default "all_time"
    // 4. There are no other search params (to avoid wiping out filters like "reviewed")
    if (!urlPeriod && saved && saved !== "all_time") {
      const hasOtherParams = Array.from(searchParams.keys()).some(k => k !== "period");
      if (!hasOtherParams) {
        const params = new URLSearchParams(searchParams.toString());
        params.set("period", saved);
        navigate(`${pathname}?${params.toString()}`);
      }
    }
  }, []);

  const [open, setOpen]           = useState(false);
  const [monthOpen, setMonthOpen] = useState(false);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());
  const triggerRef  = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Sync picker year to match the selected month period
  useEffect(() => {
    const isMonthPick = /^m:\d{4}-\d{2}$/.test(current);
    if (isMonthPick) {
      const match = current.match(/^m:(\d{4})-/);
      if (match) {
        const year = parseInt(match[1]!, 10);
        setPickerYear(year);
      }
    }
  }, [current]);

  const urlFrom = searchParams.get("from") ?? "";
  const urlTo   = searchParams.get("to")   ?? "";
  const [fromDate, setFromDate] = useState(urlFrom);
  const [toDate,   setToDate]   = useState(urlTo);
  useEffect(() => { setFromDate(urlFrom); }, [urlFrom]);
  useEffect(() => { setToDate(urlTo); },   [urlTo]);

  const now = new Date();
  const buttonLabel = formatPeriodLabel(current, now);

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

  function setPeriod(value: string) {
    localStorage.setItem(storageKey, value);
    const params = new URLSearchParams(searchParams.toString());
    params.set("period", value);
    // A Budget drill-in pins the page with ?month=YYYY-MM, and the page lets
    // that pin beat `period` — so picking July left the list stuck on October.
    // Choosing a period yourself replaces the pin.
    params.delete("month");
    if (value !== "custom") {
      params.delete("from");
      params.delete("to");
    }
    navigate(`${pathname}?${params.toString()}`);
    setOpen(false);
  }

  function selectMonth(year: number, month: number) {
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const value: PeriodValue = `m:${year}-${pad2(month)}`;
    setPeriod(value);
  }

  // A native <input type="date"> left-pads the year segment while you type, so
  // mid-typing "2026" the value briefly reads "0002-07-05". Committing that as
  // the `to` bound pushes the range end into year 2, which excludes every real
  // transaction and collapses the whole P&L to $0. Only treat a value as a real
  // date once its year is in a sane window.
  function isSaneDate(v: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const yr = Number(v.slice(0, 4));
    return yr >= 2000 && yr <= 2100;
  }

  // Commit both bounds together from the current input state (not the possibly
  // stale `searchParams` closure) so setting one field never drops the other.
  function commitCustomRange(nextFrom: string, nextTo: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("period", "custom");
    params.delete("month");
    if (nextFrom) params.set("from", nextFrom);
    else params.delete("from");
    if (nextTo) params.set("to", nextTo);
    else params.delete("to");
    navigate(`${pathname}?${params.toString()}`);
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
    function onScroll() { setOpen(false); }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  // Determine if current is a specific month selection (m:YYYY-MM)
  const isMonthPick = /^m:\d{4}-\d{2}$/.test(current);
  const monthPickYear  = isMonthPick ? Number(current.slice(2, 6)) : null;
  const monthPickMonth = isMonthPick ? Number(current.slice(7, 9)) : null;

  const presets = showBoxingRx
    ? [...TOP_PRESETS.slice(0, -2), BOXINGRX_PRESET, ...TOP_PRESETS.slice(-2)]
    : TOP_PRESETS;

  const dropdown = open ? (
    <div
      ref={dropdownRef}
      style={dropdownStyle}
      className="bg-card border border-border rounded-xl shadow-2xl"
    >
      <div className="py-1">
        {presets.map(({ value, label, badge }) => {
          const isActive = value === current;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setPeriod(value)}
              className={`w-full text-left px-4 py-2.5 text-sm flex items-center gap-2 transition-colors ${
                isActive
                  ? "bg-surface text-foreground font-semibold"
                  : "text-muted hover:bg-surface hover:text-foreground"
              }`}
            >
              <span className="flex-1">{label}</span>
              {badge === "DEFAULT" && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-700/30 text-emerald-700 shrink-0">
                  DEFAULT
                </span>
              )}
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
                const isSelected = isMonthPick && monthPickYear === pickerYear && monthPickMonth === i + 1;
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
    <div className="flex flex-wrap items-center gap-2">
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? () => setOpen(false) : openDropdown}
        className="px-3 py-1.5 rounded-lg text-sm font-semibold border border-border bg-card text-foreground shadow-sm hover:bg-surface focus:ring-2 focus:ring-emerald-500 focus:outline-none cursor-pointer flex items-center gap-1.5 uppercase tracking-wide"
      >
        {buttonLabel}
        <svg
          className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        >
          <polyline points="2,4 6,8 10,4" />
        </svg>
      </button>

      {typeof window !== "undefined" && dropdown && createPortal(dropdown, document.body)}

      {current === "custom" && (
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              const v = e.target.value;
              setFromDate(v);
              if (isSaneDate(v)) commitCustomRange(v, toDate);
            }}
            className="text-sm border border-border rounded-lg px-2 py-1.5 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <span className="text-sm text-faint">–</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              const v = e.target.value;
              setToDate(v);
              if (isSaneDate(v)) commitCustomRange(fromDate, v);
            }}
            className="text-sm border border-border rounded-lg px-2 py-1.5 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      )}
    </div>
  );
}

export function DateFilterBar({
  defaultPeriod = "all_time",
  showBoxingRx = false,
}: {
  defaultPeriod?: PeriodValue;
  /** Show the "BoxingRX" preset (since the 11/27/2024 gym acquisition). Business pages only. */
  showBoxingRx?: boolean;
}) {
  return (
    <Suspense fallback={<div className="h-9 bg-surface rounded-lg animate-pulse w-36" />}>
      <Inner defaultPeriod={defaultPeriod} showBoxingRx={showBoxingRx} />
    </Suspense>
  );
}
