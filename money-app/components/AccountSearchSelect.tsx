"use client";
import { useState, useRef, useEffect } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";

type Option = { value: string; label: string; type: string | null };

interface Props {
  options: Option[];
  selectedValue: string;
  paramName: string;
  bankTypes: string[];
  cardTypes: string[];
  allLabel?: string;
}

export default function AccountSearchSelect({ options, selectedValue, paramName, bankTypes, cardTypes, allLabel = "All Accounts" }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedLabel = selectedValue
    ? (options.find(o => o.value === selectedValue)?.label ?? selectedValue)
    : allLabel;

  useEffect(() => {
    if (open) {
      setSearch("");
      setTimeout(() => searchRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  function select(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) {
      params.set(paramName, value);
    } else {
      params.delete(paramName);
    }
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
    setOpen(false);
  }

  const q = search.toLowerCase();

  function filterAndSort(opts: Option[]) {
    return opts
      .filter(o => !q || o.label.toLowerCase().includes(q))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  const banks = filterAndSort(options.filter(o => bankTypes.includes(o.type ?? "")));
  const cards = filterAndSort(options.filter(o => cardTypes.includes(o.type ?? "")));
  const others = filterAndSort(
    options.filter(o => !bankTypes.includes(o.type ?? "") && !cardTypes.includes(o.type ?? ""))
  );
  const showAll = !q || allLabel.toLowerCase().includes(q);
  const hasResults = showAll || banks.length > 0 || cards.length > 0 || others.length > 0;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border bg-card text-foreground flex items-center gap-1 max-w-[160px] ${
          selectedValue ? "border-accent/30 text-accent" : "border-border"
        }`}
      >
        <span className="truncate">{selectedLabel}</span>
        <span className="text-faint shrink-0">▾</span>
      </button>

      {open && (
        <div className="absolute top-full mt-1 left-0 z-50 w-[min(calc(100vw-1rem),22rem)] bg-card border border-border rounded-md shadow-lg">
          <div className="p-2 border-b border-border">
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search accounts…"
              className="w-full text-xs px-2 py-1.5 rounded border border-border outline-none focus:border-accent/30"
            />
          </div>
          <div className="max-h-[min(calc(100vh-10rem),500px)] overflow-y-auto py-1">
            {showAll && (
              <button
                type="button"
                onClick={() => select("")}
                className={`w-full text-left px-3 py-2.5 text-xs whitespace-normal break-words leading-snug hover:bg-surface ${
                  !selectedValue ? "font-semibold text-foreground" : "text-muted"
                }`}
              >
                {allLabel}
              </button>
            )}
            {banks.length > 0 && (
              <>
                <div className="px-3 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-wide text-faint">
                  Bank
                </div>
                {banks.map(o => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => select(o.value)}
                    className={`w-full text-left px-3 py-2.5 text-xs whitespace-normal break-words leading-snug hover:bg-surface ${
                      selectedValue === o.value ? "font-semibold text-foreground" : "text-muted"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </>
            )}
            {cards.length > 0 && (
              <>
                <div className="px-3 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-wide text-faint">
                  Credit Card
                </div>
                {cards.map(o => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => select(o.value)}
                    className={`w-full text-left px-3 py-2.5 text-xs whitespace-normal break-words leading-snug hover:bg-surface ${
                      selectedValue === o.value ? "font-semibold text-foreground" : "text-muted"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </>
            )}
            {others.length > 0 && (
              <>
                <div className="px-3 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-wide text-faint">
                  Other
                </div>
                {others.map(o => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => select(o.value)}
                    className={`w-full text-left px-3 py-2.5 text-xs whitespace-normal break-words leading-snug hover:bg-surface ${
                      selectedValue === o.value ? "font-semibold text-foreground" : "text-muted"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </>
            )}
            {!hasResults && (
              <div className="px-3 py-2.5 text-xs text-faint italic">No accounts match</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}