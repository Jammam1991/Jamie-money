"use client";

import { useEffect, useRef, useState } from "react";
import {
  buildPeriodStructure,
  labelForPeriod,
  type PeriodValue,
  type PeriodYearGroup,
} from "@/lib/period";

// ─── Icons ──────────────────────────────────────────────────────────────────

function ChevronDown() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="inline-block">
      <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRight() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="inline-block">
      <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ─── Shared item styles ──────────────────────────────────────────────────────

const ITEM_CLS =
  "w-full text-left px-3 py-1.5 text-sm rounded-lg transition-colors cursor-pointer flex items-center justify-between gap-2";
const ITEM_HOVER = "hover:bg-surface";
const ITEM_ACTIVE = "bg-surface text-foreground font-semibold";

// ─── Year row with flyout submenu ────────────────────────────────────────────

function YearRow({
  group,
  current,
  onSelect,
}: {
  group: PeriodYearGroup;
  current: PeriodValue;
  onSelect: (v: PeriodValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isActive = group.months.some((m) => m.value === current);

  function handleMouseEnter() {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    enterTimer.current = setTimeout(() => setOpen(true), 80);
  }
  function handleMouseLeave() {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    leaveTimer.current = setTimeout(() => setOpen(false), 120);
  }
  function handleClick() {
    setOpen((v) => !v);
  }

  return (
    <div
      className="relative"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        onClick={handleClick}
        className={`${ITEM_CLS} ${ITEM_HOVER} ${isActive ? "text-foreground font-semibold" : "text-muted"}`}
      >
        <span className="flex items-center gap-1.5">
          {group.isBudget && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-700 font-semibold leading-none">
              BUDGET
            </span>
          )}
          {group.label}
        </span>
        <ChevronRight />
      </button>

      {open && (
        <div
          className="absolute left-full top-0 ml-1 z-50 bg-card border border-border rounded-xl shadow-xl py-1.5 min-w-[130px]"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          {group.months.map((m) => (
            <button
              key={m.value}
              onClick={() => onSelect(m.value)}
              className={`${ITEM_CLS} ${m.value === current ? ITEM_ACTIVE : ITEM_HOVER} px-3 py-1.5`}
            >
              <span>{m.label}</span>
              {m.isBudget && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-700 font-semibold leading-none">
                  BUDGET
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main component ──────────────────────────────────────────────────────────

export function PeriodPicker({
  value,
  onChange,
  className = "",
}: {
  value: PeriodValue;
  onChange: (v: PeriodValue) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [structure, setStructure] = useState(() => buildPeriodStructure(new Date()));
  const ref = useRef<HTMLDivElement>(null);

  // Sync to local clock (same pattern as DateFilterBar)
  useEffect(() => {
    setStructure(buildPeriodStructure(new Date()));
  }, []);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  function select(v: PeriodValue) {
    onChange(v);
    setOpen(false);
  }

  const label = labelForPeriod(value);

  return (
    <div ref={ref} className={`relative ${className}`}>
      {/* Trigger */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-border bg-card text-foreground shadow-sm hover:bg-card/80 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-colors"
      >
        <span>{label}</span>
        <ChevronDown />
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute top-full mt-1.5 left-0 z-50 bg-card border border-border rounded-xl shadow-xl py-1.5 min-w-[190px]">
          {/* Quick options */}
          {structure.quickOptions.map((opt) => (
            <button
              key={opt.value}
              onClick={() => select(opt.value)}
              className={`${ITEM_CLS} ${opt.value === value ? ITEM_ACTIVE : ITEM_HOVER} text-foreground`}
            >
              {opt.label}
            </button>
          ))}

          {/* Divider */}
          <div className="my-1.5 border-t border-border" />

          {/* Year groups with flyout submenus */}
          {structure.yearGroups.map((group) => (
            <YearRow
              key={group.key}
              group={group}
              current={value}
              onSelect={select}
            />
          ))}

          {/* Divider */}
          <div className="my-1.5 border-t border-border" />

          {/* Bottom utility options */}
          {structure.bottomOptions.map((opt) => (
            <button
              key={opt.value}
              onClick={() => select(opt.value)}
              className={`${ITEM_CLS} ${opt.value === value ? ITEM_ACTIVE : ITEM_HOVER} text-muted`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
