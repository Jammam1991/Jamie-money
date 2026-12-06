"use client";

import { useState } from "react";
import Link from "next/link";

export type KPIRow = { label: string; value: string; positive?: boolean; divider?: boolean; href?: string };

interface Props {
  label: string;
  value: string;
  tone: "emerald" | "rose" | "indigo";
  sub?: string;
  rows?: KPIRow[];
  detailTitle?: string;
  /** Controlled mode — parent owns open state */
  open?: boolean;
  onToggle?: () => void;
}

export function KPICard({ label, value, tone, sub, rows, detailTitle, open: controlledOpen, onToggle }: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = onToggle !== undefined ? (controlledOpen ?? false) : internalOpen;
  const handleToggle = onToggle ?? (() => setInternalOpen((o) => !o));
  const toneClass =
    tone === "emerald" ? "text-pos" : tone === "rose" ? "text-neg" : "text-accent";
  const hasDetail = rows && rows.length > 0;

  return (
    <div className="bg-card rounded-2xl overflow-hidden">
      <button
        onClick={() => hasDetail && handleToggle()}
        className={`w-full text-left p-5 ${hasDetail ? "cursor-pointer hover:bg-surface transition-colors" : "cursor-default"}`}
        disabled={!hasDetail}
      >
        <div className="flex items-start justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-faint mb-1.5">{label}</p>
            <p className={`text-2xl sm:text-3xl font-bold tracking-tight ${toneClass}`}>{value}</p>
            {sub && <p className="text-[11px] text-faint mt-0.5 truncate">{sub}</p>}
          </div>
          {hasDetail && (
            <svg
              className={`w-4 h-4 text-faint shrink-0 mt-1 ml-2 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </div>
      </button>

      {hasDetail && open && (
        <div className="border-t border-border px-4 pb-4 pt-3">
          {detailTitle && (
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">{detailTitle}</p>
          )}
          <div className="space-y-1.5">
            {rows!.map((row) => {
              const inner = (
                <>
                  {row.divider && <hr className="border-border mb-1.5" />}
                  <div className="flex items-center justify-between">
                    <span className={`text-xs truncate ${row.divider ? "font-semibold text-muted" : "text-muted"}`}>{row.label}</span>
                    <span
                      className={`text-xs ml-3 shrink-0 ${row.divider ? "font-bold" : "font-semibold"} ${
                        row.positive === true
                          ? "text-pos"
                          : row.positive === false
                          ? "text-neg"
                          : "text-foreground"
                      }`}
                    >
                      {row.value}
                    </span>
                  </div>
                </>
              );
              return row.href ? (
                <Link key={row.label} href={row.href} className="block rounded hover:bg-surface -mx-1 px-1 transition-colors">
                  {inner}
                </Link>
              ) : (
                <div key={row.label}>{inner}</div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}