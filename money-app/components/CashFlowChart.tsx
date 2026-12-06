"use client";

import { useState } from "react";
import { TileExpandRow, type ExpandGroup, type ExpandItem } from "./ExpandableStatTile";

// A cash flow waterfall for the overview pages: Income is the full bar, every
// kind of spending bites a piece off it, and "Left Over" is what remains. Each
// row prints its own subtotal, and tapping a row opens what is inside it.
//
// "Reorder" lets the rows below Income be moved up and down; every "leaves"
// figure and subtotal follows the new order at once, since they're all worked
// out top to bottom. The order is saved per page in the same server-read
// cookie the Overview section order uses (`/api/dashboard-layout`), so the
// page renders in the saved order on the next load with no reshuffle.

export interface CashFlowChartRow {
  label: string;
  sub?: string;
  /** Magnitude in dollars (always positive for income / out rows). */
  amount: number;
  kind: "income" | "out" | "net";
  /**
   * Net rows only: names what the rows since the last subtotal add up to, and
   * that sum prints under the big number ("total spending −$X"). Worked out
   * here, top to bottom, so it follows a Reorder too.
   */
  totalLabel?: string;
  items?: ExpandItem[];
  groups?: ExpandGroup[];
  emptyText?: string;
}

function money(n: number): string {
  const abs = Math.abs(Math.round(n));
  return "$" + abs.toLocaleString("en-US");
}

/** A stable id per row: its label, with "#2", "#3"… if a label repeats. */
function rowKeys(rows: CashFlowChartRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = (seen.get(r.label) ?? 0) + 1;
    seen.set(r.label, n);
    return n === 1 ? r.label : `${r.label}#${n}`;
  });
}

/**
 * The rows below Income in the saved order. A row the saved order doesn't know
 * (new, or only there some months) keeps its place from the page's own order.
 */
function orderedKeys(defaultKeys: string[], saved: string[] | null | undefined): string[] {
  if (!saved || saved.length === 0) return defaultKeys;
  const present = new Set(defaultKeys);
  const out = saved.filter((k, i) => present.has(k) && saved.indexOf(k) === i);
  const known = new Set(out);
  defaultKeys.forEach((k, i) => {
    if (!known.has(k)) out.splice(Math.min(i, out.length), 0, k);
  });
  return out;
}

export function CashFlowChart({
  rows: pageRows,
  periodLabel,
  fromPath = "/personal",
  orderKey,
  savedOrder,
}: {
  rows: CashFlowChartRow[];
  periodLabel: string;
  fromPath?: string;
  /** Where this page's row order is saved (cashFlowChartOrderKey in lib/dashboard-layout). No key, no Reorder. */
  orderKey?: string;
  /** The order saved last time, read from its cookie on the server. */
  savedOrder?: string[] | null;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  // Income stays on top — it's what everything below is taken out of.
  const allKeys = rowKeys(pageRows);
  const byKey = new Map(allKeys.map((k, i) => [k, pageRows[i]!]));
  const pinned = allKeys.filter((k) => byKey.get(k)!.kind === "income");
  const movableDefault = allKeys.filter((k) => byKey.get(k)!.kind !== "income");
  const [order, setOrder] = useState<string[] | null>(savedOrder ?? null);
  const movable = orderedKeys(movableDefault, order);
  const keys = [...pinned, ...movable];
  const rows = keys.map((k) => byKey.get(k)!);
  const isCustom = !!order && movable.join("\u0000") !== movableDefault.join("\u0000");

  function save(next: string[] | null) {
    setOrder(next);
    if (!orderKey) return;
    // A plain fetch, not a Server Action: it only sets the cookie, and doesn't
    // make the page re-render underneath you (see DraggableDashboard).
    void fetch("/api/dashboard-layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storageKey: orderKey, order: next ?? [], collapsed: {} }),
    }).catch(() => {});
  }

  function move(key: string, dir: -1 | 1) {
    const i = movable.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= movable.length) return;
    const next = [...movable];
    [next[i], next[j]] = [next[j]!, next[i]!];
    save(next);
  }

  // Lay each bar on one shared dollar scale: income runs 0 → total, each cost
  // runs from the running balance down by its amount, and the final net bar
  // runs from 0 to what is left (it can point left of zero when overspent).
  let running = 0;
  // Balance left after each row, so the reader can follow the money down.
  const after: number[] = [];
  // For each net row: what the "out" rows since the previous subtotal add up to.
  const sectionOut: number[] = [];
  let sinceSubtotal = 0;
  const bars = rows.map((r) => {
    let bar: { from: number; to: number };
    if (r.kind === "income") {
      bar = { from: 0, to: r.amount };
      running = r.amount;
    } else if (r.kind === "out") {
      bar = { from: running - r.amount, to: running };
      running -= r.amount;
      sinceSubtotal += r.amount;
    } else {
      bar = { from: Math.min(0, running), to: Math.max(0, running) };
    }
    after.push(running);
    sectionOut.push(r.kind === "net" ? sinceSubtotal : 0);
    if (r.kind === "net") sinceSubtotal = 0;
    return bar;
  });
  const lo = Math.min(0, ...bars.map((b) => b.from));
  const hi = Math.max(1, ...bars.map((b) => b.to));
  const span = hi - lo;
  const pct = (n: number) => ((n - lo) / span) * 100;

  return (
    <div className="card-v3 overflow-hidden">
      <div className="px-4 sm:px-5 pt-3 pb-2 flex items-center justify-between gap-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-faint">Where the money went</p>
        <div className="flex items-center gap-2 shrink-0">
          {reordering ? (
            <>
              {isCustom && (
                <button
                  type="button"
                  onClick={() => save(null)}
                  className="text-xs font-medium text-muted hover:text-foreground px-2 py-1 rounded-md hover:bg-surface"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setReordering(false)}
                className="text-xs font-semibold text-white bg-accent hover:bg-accent-hover px-2.5 py-1 rounded-md"
              >
                Done
              </button>
            </>
          ) : (
            <>
              <p className="text-xs text-faint">{periodLabel}</p>
              {orderKey && (
                <button
                  type="button"
                  onClick={() => { setOpenKey(null); setReordering(true); }}
                  className="text-xs font-medium text-accent hover:bg-accent/10 px-2 py-1 rounded-md"
                >
                  Reorder
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {reordering && (
        <p className="px-4 sm:px-5 pb-2 text-xs text-muted">
          Move a row up or down. Each &ldquo;leaves&rdquo; amount and subtotal updates right away, and the order is saved.
        </p>
      )}
      <div className="divide-y divide-border">
        {rows.map((r, i) => {
          const bar = bars[i]!;
          const key = keys[i]!;
          const expandable = !reordering && !!(r.items || r.groups);
          const open = !reordering && openKey === key;
          const mi = movable.indexOf(key);
          // A net row reads the balance at ITS point in the list, so a
          // subtotal mid-way ("After Spending") and the final "Left Over"
          // each show their own figure.
          const balance = after[i]!;
          const color =
            r.kind === "income"
              ? "var(--pos)"
              : r.kind === "net"
              ? balance >= 0 ? "var(--pos)" : "var(--neg)"
              : "var(--neg)";
          const sign = r.kind === "income" ? "+" : r.kind === "out" ? "−" : balance >= 0 ? "+" : "−";
          const shown = r.kind === "net" ? Math.abs(balance) : r.amount;
          const share =
            r.kind === "out" && rows[0]?.kind === "income" && rows[0].amount > 0
              ? Math.round((r.amount / rows[0].amount) * 100)
              : null;
          const panelItems: ExpandItem[] = [
            ...(r.groups ?? []).map((g) => ({ label: g.label, amount: g.total, positive: false, children: g.items })),
            ...(r.items ?? []),
          ];
          return (
            <div key={key} className={`flex items-stretch ${r.kind === "net" ? (balance >= 0 ? "bg-green-500/5" : "bg-red-500/10") : ""}`}>
              {reordering && (
                <div className="flex flex-col justify-center gap-1 pl-3 sm:pl-4 shrink-0">
                  {mi >= 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => move(key, -1)}
                        disabled={mi === 0}
                        aria-label={`Move ${r.label} up`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-border bg-card text-muted hover:text-foreground hover:bg-surface disabled:opacity-30"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => move(key, 1)}
                        disabled={mi === movable.length - 1}
                        aria-label={`Move ${r.label} down`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-border bg-card text-muted hover:text-foreground hover:bg-surface disabled:opacity-30"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                      </button>
                    </>
                  ) : (
                    <span className="w-8" aria-hidden />
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1">
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpenKey(open ? null : key)}
                className={`w-full text-left px-4 sm:px-5 py-3 ${expandable ? "hover:bg-surface active:bg-surface transition-colors" : "cursor-default"}`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`leading-snug ${r.kind === "net" ? "text-[11px] font-bold uppercase tracking-wider text-muted" : "text-sm font-medium text-foreground"}`}>
                      {r.label}
                    </p>
                    {r.sub && <p className="text-[11px] text-faint leading-snug">{r.sub}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {share !== null && <span className="text-[11px] text-faint tabular-nums">{share}%</span>}
                    <span
                      className={`tabular-nums ${r.kind === "net" ? "text-xl font-extrabold" : "text-sm font-semibold"}`}
                      style={{ color }}
                    >
                      {sign}
                      {money(shown)}
                    </span>
                    {expandable ? (
                      <svg className={`w-3.5 h-3.5 text-faint transition-transform duration-200 ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    ) : (
                      <span className="w-3.5" aria-hidden />
                    )}
                  </div>
                </div>
                {r.kind === "net" && r.totalLabel && (
                  <p className="text-[11px] text-faint tabular-nums mt-0.5 text-right">
                    {r.totalLabel}{" "}
                    <span className="font-semibold" style={{ color: sectionOut[i]! > 0 ? "var(--neg)" : "var(--pos)" }}>
                      {sectionOut[i]! > 0 ? "−" : sectionOut[i]! < 0 ? "+" : ""}
                      {money(sectionOut[i]!)}
                    </span>
                  </p>
                )}
                {r.kind !== "net" && (
                  <p className="text-[11px] text-faint tabular-nums mt-0.5 text-right">
                    {r.kind === "income" ? "starting balance " : "leaves "}
                    <span className="font-semibold" style={{ color: after[i]! >= 0 ? "var(--pos)" : "var(--neg)" }}>
                      {after[i]! < 0 ? "−" : ""}
                      {money(after[i]!)}
                    </span>
                  </p>
                )}
                <div className="relative h-3 mt-1.5 rounded-full bg-surface overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 rounded-full"
                    style={{
                      left: `${pct(bar.from)}%`,
                      width: `${Math.max(0.8, pct(bar.to) - pct(bar.from))}%`,
                      background: color,
                      opacity: r.kind === "net" ? 1 : 0.85,
                    }}
                  />
                  {lo < 0 && <div className="absolute top-0 bottom-0 w-px bg-border" style={{ left: `${pct(0)}%` }} />}
                </div>
              </button>
              {open && expandable && (
                <div className="px-5 pb-4 bg-surface/60 border-t border-border">
                  <div className="pt-3 max-h-72 overflow-y-auto">
                    {panelItems.length === 0 ? (
                      <p className="text-xs text-faint py-1">{r.emptyText ?? "Nothing here"}</p>
                    ) : (
                      panelItems.map((it, k) => (
                        <TileExpandRow key={k} item={it} fromPath={fromPath} mobile={false} />
                      ))
                    )}
                  </div>
                </div>
              )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
