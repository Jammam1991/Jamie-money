"use client";

import Link from "next/link";
import { useState } from "react";

export interface MiniChartMonth {
  key: string;
  month: string;
  value: number;
}

export interface MiniChartExpandItem {
  label: string;
  amount: string;
  sublabel?: string;
  href?: string;
}

interface Props {
  title: string;
  subtitle: string;
  data: MiniChartMonth[];
  avgLabel: string;
  color: "emerald" | "red";
  expandItems: MiniChartExpandItem[];
  expandTitle: string;
}

function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function ExpandableMiniChartCard({
  title,
  subtitle,
  data,
  avgLabel,
  color,
  expandItems,
  expandTitle,
}: Props) {
  const [open, setOpen] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.value));
  const barColor = color === "emerald" ? "bg-emerald-400" : "bg-red-400";
  const textColor = color === "emerald" ? "text-pos" : "text-neg";

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left p-5 hover:bg-surface transition-colors rounded-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            <p className="text-xs text-faint">{subtitle}</p>
          </div>
          <svg
            className={`w-3.5 h-3.5 text-faint shrink-0 mt-1 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>

        <div className="flex items-end gap-1 h-20 mt-3">
          {data.map((d) => (
            <div key={d.key} className="flex-1 flex flex-col items-center gap-1">
              <div
                className={`w-full rounded-t ${barColor} transition-all`}
                style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }}
                title={`${d.month}: ${fmtShort(d.value)}`}
              />
              <span className="text-[9px] text-faint">{d.month}</span>
            </div>
          ))}
        </div>

        <p className={`mt-3 text-xl font-bold ${textColor}`}>
          {avgLabel}
          <span className="text-xs font-normal text-faint ml-1">avg/mo</span>
        </p>
      </button>

      {open && (
        <div className="border-t border-border px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
            {expandTitle}
          </p>
          {expandItems.length === 0 ? (
            <p className="text-xs text-faint">No data</p>
          ) : (
            <div className="divide-y divide-border">
              {expandItems.map((item, i) => {
                const inner = (
                  <>
                    <div className="min-w-0 flex-1">
                      <span className="text-xs text-muted block break-words">{item.label}</span>
                      {item.sublabel && (
                        <span className="text-[10px] text-faint block">{item.sublabel}</span>
                      )}
                    </div>
                    <span className={`text-xs font-semibold shrink-0 tabular-nums ${textColor}`}>
                      {item.amount}
                    </span>
                  </>
                );
                return item.href ? (
                  <Link
                    key={i}
                    href={item.href}
                    className="flex items-start justify-between gap-2 py-1.5 -mx-2 px-2 rounded hover:bg-surface active:bg-surface transition-colors"
                  >
                    {inner}
                  </Link>
                ) : (
                  <div key={i} className="flex items-start justify-between gap-2 py-1.5">
                    {inner}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}