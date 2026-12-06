"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";

const TOGGLEABLE = [
  { key: "status", label: "Status" },
  { key: "reviewed", label: "Reviewed" },
  { key: "account", label: "Account" },
  { key: "usage", label: "Usage" },
  { key: "exclusion", label: "Exclusion" },
] as const;

type Props = {
  hidden: string[];
  baseParams: Record<string, string>;
};

function buildUrl(baseParams: Record<string, string>, hidden: string[]) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(baseParams)) {
    if (v) params.set(k, v);
  }
  if (hidden.length > 0) params.set("hide", hidden.join(","));
  const q = params.toString();
  return `/personal/transactions${q ? `?${q}` : ""}`;
}

export function ColumnPicker({ hidden, baseParams }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-card hover:bg-surface text-muted"
        title="Columns"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
          />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-56 bg-card border border-border rounded-xl shadow-lg z-20 py-1">
          <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
            Columns
          </p>
          {TOGGLEABLE.map((c) => {
            const visible = !hidden.includes(c.key);
            const nextHidden = visible
              ? [...hidden, c.key]
              : hidden.filter((h) => h !== c.key);
            return (
              <Link
                key={c.key}
                href={buildUrl(baseParams, nextHidden)}
                scroll={false}
                onClick={() => setOpen(false)}
                className="w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-surface"
              >
                <span
                  className={`inline-flex w-4 h-4 rounded border ${
                    visible ? "bg-green-600 border-green-600 text-white" : "border-ring bg-card"
                  } items-center justify-center`}
                >
                  {visible && (
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </span>
                <span className={visible ? "text-foreground" : "text-muted"}>{c.label}</span>
              </Link>
            );
          })}
          <div className="border-t border-border mt-1 pt-1">
            <Link
              href={buildUrl(baseParams, [])}
              scroll={false}
              onClick={() => setOpen(false)}
              className="block w-full text-left px-3 py-2 text-xs text-muted hover:bg-surface"
            >
              Reset to defaults
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

export const TOGGLEABLE_KEYS = TOGGLEABLE.map((c) => c.key);