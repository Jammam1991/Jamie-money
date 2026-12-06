"use client";
import { Suspense, useState, useRef, useEffect } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { createPortal } from "react-dom";

type SortOption = { col: string; label: string };

function Inner({ options, defaultCol }: { options: SortOption[]; defaultCol: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sortCol = searchParams.get("sort") ?? defaultCol;
  const ascending = searchParams.get("dir") === "asc";

  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<React.CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const currentOption = options.find((o) => o.col === sortCol) ?? options[0]!;
  const arrow = ascending ? " ↑" : " ↓";

  function openDropdown() {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    setStyle({ position: "fixed", top: rect.bottom + 4, left: rect.left, minWidth: 130, zIndex: 9999 });
    setOpen(true);
  }

  function select(col: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (col === defaultCol) {
      params.delete("sort");
      params.delete("flat"); // return to grouped view when back on date
    } else {
      params.set("sort", col);
      params.set("flat", "1"); // non-date sort → flat list automatically
    }
    if (col === sortCol) {
      if (ascending) params.delete("dir");
      else params.set("dir", "asc");
    } else {
      params.delete("dir");
    }
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (triggerRef.current?.contains(e.target as Node) || dropdownRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    function onScroll() { setOpen(false); }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { capture: true, once: true });
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const dropdown = open ? (
    <div ref={dropdownRef} style={style} className="bg-card border border-border rounded-lg shadow-xl py-1">
      {options.map((opt) => {
        const active = opt.col === sortCol;
        return (
          <button key={opt.col} type="button" onClick={() => select(opt.col)}
            className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between gap-4 ${active ? "font-semibold text-foreground" : "text-muted hover:bg-surface"}`}
          >
            {opt.label}
            {active && <span className="text-faint tabular-nums text-[10px]">{arrow}</span>}
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <>
      <button ref={triggerRef} type="button" onClick={openDropdown}
        className="px-2 py-0.5 rounded-md border border-border bg-card text-[10px] font-medium text-muted hover:bg-surface flex items-center gap-1 shrink-0"
      >
        {currentOption.label}{arrow}
        <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="2,4 6,8 10,4" />
        </svg>
      </button>
      {typeof window !== "undefined" && dropdown && createPortal(dropdown, document.body)}
    </>
  );
}

export function SortDropdown({ options, defaultCol }: { options: SortOption[]; defaultCol: string }) {
  return (
    <Suspense fallback={<div className="h-5 w-16 bg-surface rounded animate-pulse" />}>
      <Inner options={options} defaultCol={defaultCol} />
    </Suspense>
  );
}
