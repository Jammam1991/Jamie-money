"use client";

import { useRouter } from "next/navigation";
import { useState, useRef, useEffect } from "react";

type FilterOption = { label: string; paramKey: string; paramValue: string };

type Props = {
  colKey: string;
  label: string;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  currentSort: string;
  currentDir: string;
  allParams: Record<string, string>;
  filterOptions?: FilterOption[];
};

export function ColumnHeader({
  colKey,
  label,
  align,
  sortable = false,
  currentSort,
  currentDir,
  allParams,
  filterOptions,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isActive = currentSort === colKey;
  const hasMenu = sortable || (filterOptions && filterOptions.length > 0);
  const hasActiveFilter = filterOptions?.some((opt) => allParams[opt.paramKey] === opt.paramValue);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const go = (params: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
    const q = p.toString();
    router.push(`/personal/transactions${q ? `?${q}` : ""}`, { scroll: false });
    setOpen(false);
  };

  const handleSortClick = () => {
    if (!sortable) return;
    const nextDir = isActive && currentDir === "desc" ? "asc" : "desc";
    go({ ...allParams, sort: colKey, dir: nextDir });
  };

  return (
    <div
      ref={ref}
      className={`relative group flex items-center gap-0.5 ${
        align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""
      }`}
    >
      <button
        type="button"
        onClick={handleSortClick}
        className={`flex items-center gap-0.5 min-w-0 ${sortable ? "cursor-pointer" : "cursor-default"}`}
      >
        <span className="truncate">{label}</span>
        {isActive ? (
          <span className="text-pos text-[10px] leading-none flex-shrink-0">
            {currentDir === "asc" ? "↑" : "↓"}
          </span>
        ) : (
          sortable && (
            <span className="opacity-0 group-hover:opacity-25 text-[10px] leading-none flex-shrink-0">↕</span>
          )
        )}
      </button>

      {hasMenu && (
        <button
          type="button"
          aria-label="Column options"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          className={`flex-shrink-0 p-0.5 rounded text-faint hover:text-muted hover:bg-surface/60 transition-opacity opacity-0 group-hover:opacity-100 ${
            open || hasActiveFilter ? "!opacity-100" : ""
          } ${hasActiveFilter ? "text-pos" : ""}`}
        >
          <svg className="w-2.5 h-2.5" fill="currentColor" viewBox="0 0 24 24">
            <circle cx="12" cy="4" r="2.5" />
            <circle cx="12" cy="12" r="2.5" />
            <circle cx="12" cy="20" r="2.5" />
          </svg>
        </button>
      )}

      {open && (
        <div
          className={`absolute top-full mt-1.5 w-48 bg-card border border-border rounded-xl shadow-xl z-40 py-1 normal-case tracking-normal font-normal text-foreground ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {sortable && (
            <>
              <button
                type="button"
                onClick={() => go({ ...allParams, sort: colKey, dir: "asc" })}
                className={`w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-surface ${
                  isActive && currentDir === "asc" ? "text-pos font-semibold" : ""
                }`}
              >
                <svg
                  className="w-3.5 h-3.5 flex-shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M5 15l7-7 7 7"
                  />
                </svg>
                Ascending
              </button>
              <button
                type="button"
                onClick={() => go({ ...allParams, sort: colKey, dir: "desc" })}
                className={`w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-surface ${
                  isActive && currentDir === "desc" ? "text-pos font-semibold" : ""
                }`}
              >
                <svg
                  className="w-3.5 h-3.5 flex-shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
                Descending
              </button>
              {isActive && (
                <>
                  <div className="border-t border-border my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      const p = { ...allParams };
                      delete p.sort;
                      delete p.dir;
                      go(p);
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-faint hover:bg-surface"
                  >
                    Clear sort
                  </button>
                </>
              )}
            </>
          )}

          {filterOptions && filterOptions.length > 0 && (
            <>
              <div className={`border-t border-border ${sortable ? "my-1" : "mb-1"}`} />
              <p className="px-3 pt-0.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                Filter
              </p>
              {filterOptions.map((opt) => {
                const active = allParams[opt.paramKey] === opt.paramValue;
                return (
                  <button
                    key={opt.paramValue}
                    type="button"
                    onClick={() =>
                      go({
                        ...allParams,
                        [opt.paramKey]: active ? "" : opt.paramValue,
                        page: "",
                      })
                    }
                    className={`w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-surface ${
                      active ? "text-pos font-semibold" : ""
                    }`}
                  >
                    <span
                      className={`flex-shrink-0 w-3.5 h-3.5 rounded border flex items-center justify-center ${
                        active ? "bg-green-600 border-green-600" : "border-ring"
                      }`}
                    >
                      {active && (
                        <svg
                          className="w-2.5 h-2.5 text-white"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={3}
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                      )}
                    </span>
                    {opt.label}
                  </button>
                );
              })}
              {hasActiveFilter && (
                <>
                  <div className="border-t border-border my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      const p = { ...allParams };
                      for (const opt of filterOptions) delete p[opt.paramKey];
                      go({ ...p, page: "" });
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-faint hover:bg-surface"
                  >
                    Clear filter
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}