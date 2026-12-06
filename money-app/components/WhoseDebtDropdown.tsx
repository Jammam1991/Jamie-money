"use client";

import { useEffect, useRef, useState } from "react";
import { fmtMoney } from "@/lib/debt";
import { PLAN_OWNER_LABEL, type PlanOwner } from "@/lib/refinance-plan";

type Preset = { label: string; owners: PlanOwner[] };
type Stat = { count: number; balance: number };

const money = (n: number) => fmtMoney(n, { decimals: 0 });

/**
 * "Whose debt" as one dropdown instead of a wall of pills and checkboxes.
 * Closed, it reads as the current pick ("Everyone", "Chris only", or the names
 * when it's a custom mix) plus how much debt that covers. Open, quick picks
 * come first (one tap, then it closes) and each owner below has its own
 * checkbox for any other mix (stays open so several can be ticked).
 *
 * The panel opens in place, pushing what's below down, rather than floating:
 * the card it sits in clips overflow, and a floating panel on a phone tends to
 * slide off-screen or close the moment the page scrolls.
 */
export function WhoseDebtDropdown({
  owners,
  availableOwners,
  presets,
  ownerStats,
  summary,
  onPick,
  onToggle,
}: {
  owners: PlanOwner[];
  availableOwners: PlanOwner[];
  presets: Preset[];
  ownerStats: Map<PlanOwner, Stat>;
  /** How the pick reads when it matches no preset — "Chris + Jamie". */
  summary: string;
  onPick: (owners: PlanOwner[]) => void;
  onToggle: (owner: PlanOwner) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const sameAs = (list: PlanOwner[]) =>
    list.length === owners.length && list.every((o, i) => o === owners[i]);
  const activePreset = presets.find((p) => sameAs(p.owners));

  const total = owners.reduce(
    (acc, o) => {
      const s = ownerStats.get(o);
      return s ? { count: acc.count + s.count, balance: acc.balance + s.balance } : acc;
    },
    { count: 0, balance: 0 },
  );

  return (
    <div ref={rootRef}>
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
        Whose debt
      </span>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`w-full flex items-center gap-2 px-3 py-2 border bg-surface text-left transition-colors ${
          open ? "rounded-t-lg border-indigo-500/60" : "rounded-lg border-border hover:border-indigo-500/40"
        }`}
      >
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          {activePreset?.label ?? summary}
        </span>
        <span className="shrink-0 text-[11px] text-faint tabular-nums">
          {total.count} {total.count === 1 ? "debt" : "debts"} · {money(total.balance)}
        </span>
        <svg
          className={`w-3.5 h-3.5 shrink-0 text-faint transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="border border-t-0 border-indigo-500/60 rounded-b-lg bg-card divide-y divide-border">
          <div role="listbox" aria-label="Quick picks" className="py-1">
            <span className="block px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
              Quick picks
            </span>
            {presets.map((p) => {
              const active = p === activePreset;
              return (
                <button
                  key={p.label}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onPick(p.owners);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left text-sm ${
                    active ? "font-semibold text-indigo-600" : "text-foreground hover:bg-surface"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{p.label}</span>
                  {active && (
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>

          <div className="py-1">
            <span className="block px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
              Or pick people
            </span>
            {availableOwners.map((o) => {
              const on = owners.includes(o);
              const stat = ownerStats.get(o);
              return (
                <label
                  key={o}
                  className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-surface"
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => onToggle(o)}
                    className="w-4 h-4 shrink-0 rounded accent-indigo-600"
                  />
                  <span className={`min-w-0 flex-1 truncate text-sm ${on ? "text-foreground" : "text-muted"}`}>
                    {PLAN_OWNER_LABEL[o] ?? o}
                  </span>
                  <span className="shrink-0 text-[11px] text-faint tabular-nums">
                    {stat ? `${stat.count} · ${money(stat.balance)}` : "none"}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
