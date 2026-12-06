"use client";

import Link from "next/link";
import { useState } from "react";
import type { MonthDrill, MonthDrillGroup } from "@/lib/month-drill";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function money0(n: number) {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function money2(n: number) {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function dayLabel(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return m && d ? `${MONTHS[m - 1]} ${d}` : date;
}

function Chevron({ open, className = "" }: { open: boolean; className?: string }) {
  return (
    <svg
      className={`w-3.5 h-3.5 shrink-0 text-faint transition-transform duration-200 ${open ? "rotate-90" : ""} ${className}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  );
}

const ITEM_PAGE = 25;

function GroupRow({
  group,
  max,
  side,
}: {
  group: MonthDrillGroup;
  max: number;
  side: "income" | "spending";
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(ITEM_PAGE);
  const canOpen = group.items.length > 0 || !!group.note;
  const pct = max > 0 ? Math.max(2, (Math.max(0, group.amount) / max) * 100) : 0;
  const bar = side === "income" ? "bg-emerald-400/70" : "bg-red-400/60";
  return (
    <div>
      <button
        type="button"
        onClick={() => canOpen && setOpen((v) => !v)}
        aria-expanded={canOpen ? open : undefined}
        className="w-full text-left py-2 flex items-center gap-2 hover:bg-surface active:bg-surface rounded-lg -mx-1.5 px-1.5 transition-colors"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-foreground truncate">
              {group.label}
              {group.items.length > 0 && (
                <span className="text-faint"> · {group.items.length}</span>
              )}
            </span>
            <span className="text-xs font-semibold tabular-nums shrink-0 text-foreground">
              {money0(group.amount)}
            </span>
          </div>
          <div className="mt-1 h-1 rounded-full bg-foreground/5 overflow-hidden">
            <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
        {canOpen ? <Chevron open={open} /> : <span className="w-3.5 shrink-0" />}
      </button>
      {open && (
        <div className="ml-1 mb-2 mt-0.5 border-l-2 border-border pl-2.5">
          {group.note && <p className="text-[11px] text-faint py-1.5">{group.note}</p>}
          {group.items.slice(0, shown).map((it) => {
            const tone =
              it.amount < 0 ? (side === "spending" ? "text-pos" : "text-neg") : "text-foreground";
            const inner = (
              <>
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-foreground truncate">{it.label || "—"}</p>
                  <p className="text-[10px] text-faint truncate">
                    {dayLabel(it.date)}
                    {it.sub ? ` · ${it.sub}` : ""}
                  </p>
                </div>
                <span className={`text-xs font-semibold tabular-nums shrink-0 ${tone}`}>
                  {money2(it.amount)}
                </span>
              </>
            );
            return it.href ? (
              <Link
                key={it.id}
                href={it.href}
                className="flex items-center justify-between gap-3 py-1.5 -mx-1.5 px-1.5 rounded-md hover:bg-surface active:bg-surface transition-colors"
              >
                {inner}
              </Link>
            ) : (
              <div key={it.id} className="flex items-center justify-between gap-3 py-1.5">
                {inner}
              </div>
            );
          })}
          {group.items.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + ITEM_PAGE * 4)}
              className="text-[11px] font-medium text-accent py-1.5"
            >
              Show {group.items.length - shown} more
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SideRow({
  label,
  total,
  tone,
  groups,
  side,
}: {
  label: string;
  total: number;
  tone: string;
  groups?: MonthDrillGroup[];
  side: "income" | "spending";
}) {
  const [open, setOpen] = useState(false);
  const canOpen = !!groups && groups.length > 0;
  const max = Math.max(0, ...(groups ?? []).map((g) => g.amount));
  return (
    <div>
      <button
        type="button"
        onClick={() => canOpen && setOpen((v) => !v)}
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        className="w-full flex items-center justify-between gap-5 py-1 text-left disabled:cursor-default"
      >
        <span className="text-[11px] text-faint flex items-center gap-1">
          {label}
          {canOpen && <Chevron open={open} className="w-3 h-3" />}
        </span>
        <span className={`text-xs font-bold tabular-nums ${tone}`}>{money0(total)}</span>
      </button>
      {open && groups && (
        <div className="mt-0.5 mb-1.5 rounded-lg bg-surface/50 px-2.5 py-1">
          {groups.map((g) => (
            <GroupRow key={g.label} group={g} max={max} side={side} />
          ))}
        </div>
      )}
    </div>
  );
}

export function MonthDrillPanel({
  title,
  income,
  spending,
  net,
  drill,
  onClose,
}: {
  title: string;
  income: number;
  spending: number;
  net: number;
  drill?: MonthDrill;
  onClose: () => void;
}) {
  return (
    <div className="mx-1 mt-1 mb-2 bg-card border border-border rounded-xl px-3.5 py-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-xs font-semibold text-muted">{title}</p>
        <button type="button" onClick={onClose} aria-label="Close" className="text-faint p-0.5 -mr-1">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="space-y-0.5">
        <SideRow label="Income" total={income} tone="text-pos" groups={drill?.income} side="income" />
        <SideRow label="Spending" total={spending} tone="text-neg" groups={drill?.spending} side="spending" />
        <div className="flex items-center justify-between gap-5 pt-1 border-t border-border">
          <span className="text-[11px] text-faint">Net</span>
          <span className={`text-xs font-bold tabular-nums ${net >= 0 ? "text-pos" : "text-neg"}`}>
            {net >= 0 ? "+" : ""}
            {money0(net)}
          </span>
        </div>
      </div>
      {drill?.href && (
        <Link
          href={drill.href}
          className="mt-2 flex items-center justify-center gap-1 rounded-lg border border-border py-2 text-xs font-semibold text-foreground hover:bg-surface active:bg-surface transition-colors"
        >
          See all {title} transactions
          <Chevron open={false} />
        </Link>
      )}
    </div>
  );
}
