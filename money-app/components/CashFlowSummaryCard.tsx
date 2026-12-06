"use client";

import Link from "next/link";
import { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { ExpandItem } from "./ExpandableStatTile";

export interface SummarySection {
  label: string;
  value: string;
  sub?: string;
  color?: string;
  extra?: React.ReactNode;
  items?: ExpandItem[];
  emptyText?: string;
  /** "−" subtracts from the running total, "+" adds to it (e.g. money borrowed in). */
  prefix?: "−" | "+";
  isNet?: boolean;
  isFinal?: boolean;
  group?: string;
  hidden?: boolean;
  // Render this (non-deduction) row as a bold milestone: tinted background +
  // bold value, matching the labeled subtotal / final rows. Used for a starting
  // total like Gross Profit that should stand out.
  emphasize?: boolean;
}

interface Props {
  title: string;
  sections: SummarySection[];
  fromPath?: string;
  chartContent?: React.ReactNode;
  /** Optional control rendered top-right inside the card (e.g. a view toggle). */
  headerAccessory?: React.ReactNode;
}

type ModalData = {
  label: string;
  value: string;
  color?: string;
  sub?: string;
  items: ExpandItem[];
  emptyText?: string;
  extra?: React.ReactNode;
};

type WaterfallStep = {
  deduction: { section: SummarySection; idx: number };
  net: { section: SummarySection; idx: number };
};

function parseWaterfall(sections: SummarySection[]) {
  const incomeSections: { section: SummarySection; idx: number }[] = [];
  const steps: WaterfallStep[] = [];
  let pendingDeduction: { section: SummarySection; idx: number } | null = null;

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.hidden) continue;
    if (!s.prefix && !s.isNet) {
      incomeSections.push({ section: s, idx: i });
    } else if (s.prefix) {
      // Both "−" and "+" are waterfall steps — each is paired with the net row
      // that follows it. Only the sign it renders with differs.
      pendingDeduction = { section: s, idx: i };
    } else if (s.isNet && pendingDeduction) {
      steps.push({ deduction: pendingDeduction, net: { section: s, idx: i } });
      pendingDeduction = null;
    }
  }

  return { incomeSections, steps };
}

// item.amount is a display string ("$1,234"); parse its magnitude for sorting.
function parseAmountStr(s: string): number {
  const n = parseFloat(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// item.date is a display string ("Jun 13, 2026"); items without a date sort last.
function parseDateStr(s: string | undefined): number {
  if (!s) return 0;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

function ItemList({
  items,
  emptyText,
  fromPath,
  onNavigate,
  mobile = false,
  depth = 0,
}: {
  items: ExpandItem[];
  emptyText?: string;
  fromPath: string;
  onNavigate?: () => void;
  mobile?: boolean;
  // Nesting level — depth 0 is the section drill-down; deeper levels are the
  // recursive transaction drill-downs behind an aggregate row.
  depth?: number;
}) {
  // Sections can concatenate several pre-sorted lists (e.g. BoxingRX =
  // expenses + contributions), so the combined list arrives interleaved —
  // always re-sort here. Default: amount descending; toggle to date (newest
  // first) when the items carry dates.
  const [sortBy, setSortBy] = useState<"amount" | "date">("amount");
  // Rows with children (e.g. monthly loan subtotals, P&L categories) expand
  // inline to their underlying transactions — same chevron pattern all the
  // way down, so a subtotal keeps expanding until it reaches real tx rows.
  const [openChild, setOpenChild] = useState<string | null>(null);
  const hasDates = items.some((it) => it.date);
  const sorted = useMemo(() => {
    const arr = [...items];
    if (sortBy === "date" && hasDates) {
      arr.sort((a, b) => parseDateStr(b.date) - parseDateStr(a.date));
    } else {
      arr.sort((a, b) => parseAmountStr(b.amount) - parseAmountStr(a.amount));
    }
    return arr;
  }, [items, sortBy, hasDates]);

  if (items.length === 0) {
    return (
      <p className={`text-faint ${mobile ? "text-sm py-4 text-center" : "text-xs py-1"}`}>
        {emptyText ?? "No data"}
      </p>
    );
  }
  const sortBtn = (key: "amount" | "date", label: string, title: string) => (
    <button
      type="button"
      title={title}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); setSortBy(key); }}
      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
        sortBy === key ? "bg-accent/15 text-accent" : "text-faint hover:text-muted hover:bg-surface"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div>
      {items.length > 1 && hasDates && (
        <div className={`flex items-center justify-end gap-1 ${mobile ? "py-2" : "pb-1.5"}`}>
          {sortBtn("amount", "$", "Sort by amount (largest first)")}
          {sortBtn("date", "Date", "Sort by date (newest first)")}
        </div>
      )}
      {/* Only the top level owns the scroll box; nested lists flow so the
          parent scroll area handles overflow (avoids nested scroll traps). */}
      <div className={mobile ? "divide-y divide-border" : depth === 0 ? "max-h-52 overflow-y-auto" : ""}>
      {sorted.map((item, i) => {
        const hasChildren = !!item.children?.length;
        const childOpen = hasChildren && openChild === item.label;
        const href = hasChildren
          ? undefined
          : item.href
          ? item.href
          : item.txId
          ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
          : undefined;

        const chevron = hasChildren && (
          <svg
            className={`${mobile ? "w-4 h-4 text-muted" : "w-3.5 h-3.5 text-muted"} transition-transform duration-150 shrink-0 ${childOpen ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        );

        const inner = mobile ? (
          <div className="py-3.5 flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground break-words leading-snug text-left">{item.label}</p>
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                {item.date && <p className="text-xs text-faint">{item.date}</p>}
                {item.account && <p className="text-xs text-faint">{item.account}</p>}
                {item.category && <p className="text-xs text-faint">{item.category}</p>}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <p className={`text-sm font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>
                {item.positive ? "+" : ""}{item.amount}
              </p>
              {chevron}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 group min-w-0 py-1.5 rounded-lg hover:bg-surface -mx-1 px-1 transition-colors">
            <span className="text-xs text-muted truncate min-w-0 text-left">
              {item.label}
              {item.tag && (
                <span className="ml-1 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint">
                  {item.tag}
                </span>
              )}
              {item.date && !mobile && <span className="ml-1.5 text-[10px] text-faint">{item.date}</span>}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <span className={`text-xs font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>
                {item.amount}
              </span>
              {chevron}
              {href && (
                <svg className="w-3 h-3 text-faint opacity-0 group-hover:opacity-100 transition-opacity duration-150 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              )}
            </div>
          </div>
        );

        // Children render through the same list (recursively), so any nested
        // subtotal keeps expanding until it bottoms out at real transactions.
        const childList = childOpen && item.children && (
          <div className={`border-l-2 border-accent/30 pl-3 mb-1 ${mobile ? "" : ""}`}>
            <ItemList
              items={item.children}
              fromPath={fromPath}
              onNavigate={onNavigate}
              mobile={mobile}
              depth={depth + 1}
            />
          </div>
        );

        if (hasChildren) {
          return (
            <div key={i}>
              <button
                type="button"
                onClick={() => setOpenChild(childOpen ? null : item.label)}
                className={`w-full block ${mobile ? "active:bg-surface/80 transition-colors" : ""}`}
              >
                {inner}
              </button>
              {childList}
            </div>
          );
        }
        return href ? (
          <Link key={i} href={href} className={mobile ? "block active:bg-surface" : "block"} onClick={onNavigate}>
            {inner}
          </Link>
        ) : (
          <div key={i}>{inner}</div>
        );
      })}
      </div>
    </div>
  );
}

export function CashFlowSummaryCard({ title, sections, fromPath = "/personal", chartContent, headerAccessory }: Props) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalData | null>(null);
  const [isTouch, setIsTouch] = useState(false);
  const [mounted, setMounted] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    setIsTouch(window.matchMedia("(pointer: coarse)").matches);
  }, []);

  useEffect(() => {
    if (openKey === null) return;
    function handleOutside(e: MouseEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setOpenKey(null);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openKey]);

  function handleRowClick(key: string, s: SummarySection) {
    if (!s.items) return;
    if (isTouch) {
      setModal({ label: s.label, value: s.value, color: s.color, sub: s.sub, items: s.items, emptyText: s.emptyText, extra: s.extra });
    } else {
      setOpenKey((prev) => (prev === key ? null : key));
    }
  }

  const { incomeSections, steps } = parseWaterfall(sections);
  const finalNet = steps.find(step => step.net.section.isFinal)?.net.section
    ?? sections.find(s => s.isFinal && s.isNet && !s.hidden);
  const isNegative = finalNet?.color === "text-neg";

  return (
    <>
      <div ref={cardRef} className="card-v3 overflow-hidden">
        {headerAccessory && (
          <div className="flex items-center justify-end px-4 sm:px-5 pt-3 pb-1">
            {headerAccessory}
          </div>
        )}
        {chartContent && (
          <div className="px-4 pt-3 pb-3 border-b border-border">
            {chartContent}
          </div>
        )}

        <div className="divide-y divide-border">

          {/* Income rows */}
          {incomeSections.map(({ section: s, idx }) => {
            const key = String(idx);
            const canExpand = !!s.items;
            const isOpen = openKey === key;
            // Emphasized milestone rows (e.g. Gross Profit) get the tinted
            // background + bold value used by the labeled subtotals below.
            const emphBg = s.emphasize ? (s.color === "text-neg" ? "bg-red-500/10" : "bg-green-500/5") : "";
            return (
              <div key={key}>
                <div
                  role={canExpand ? "button" : undefined}
                  tabIndex={canExpand ? 0 : undefined}
                  onClick={() => canExpand && handleRowClick(key, s)}
                  onKeyDown={(e) => canExpand && (e.key === "Enter" || e.key === " ") && handleRowClick(key, s)}
                  className={`flex items-center gap-4 sm:gap-6 px-4 sm:px-5 ${s.emphasize ? "py-3" : "py-2.5"} ${emphBg} ${canExpand ? "cursor-pointer hover:bg-surface active:bg-surface transition-colors select-none" : ""}`}
                >
                  <div className="min-w-0 flex-1">
                    {s.emphasize ? (
                      <p className="text-[11px] font-bold uppercase tracking-wider text-muted leading-snug sm:truncate">{s.label}</p>
                    ) : (
                      <p className="text-sm font-medium text-foreground leading-snug sm:truncate">{s.label}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    <span className={`tabular-nums ${s.emphasize ? "text-lg font-bold" : "text-sm font-semibold"} ${s.color ?? "text-pos"}`}>
                      {s.emphasize
                        ? s.value
                        : /^[+\-−]/.test(s.value) ? s.value : `+${s.value}`}
                    </span>
                    {canExpand ? (
                      <svg className={`w-3.5 h-3.5 text-faint transition-transform duration-200 shrink-0 ${isOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    ) : (
                      <span className="w-3.5 shrink-0" aria-hidden />
                    )}
                  </div>
                </div>
                {isOpen && !isTouch && s.items && (
                  <div className="px-5 pb-4 bg-surface/60 border-t border-border">
                    <div className="pt-3">
                      <ItemList items={s.items} emptyText={s.emptyText} fromPath={fromPath} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Waterfall deduction steps */}
          {steps.map((step, si) => {
            const { deduction, net } = step;
            const s = deduction.section;
            const n = net.section;
            const isFinal = !!n.isFinal;
            const key = String(deduction.idx);
            const canExpand = !!s.items;
            const isOpen = openKey === key;

            return (
              <div key={si}>
                <div
                  role={canExpand ? "button" : undefined}
                  tabIndex={canExpand ? 0 : undefined}
                  onClick={() => canExpand && handleRowClick(key, s)}
                  onKeyDown={(e) => canExpand && (e.key === "Enter" || e.key === " ") && handleRowClick(key, s)}
                  className={`flex items-center gap-4 sm:gap-6 px-4 sm:px-5 py-2.5 ${canExpand ? "cursor-pointer hover:bg-surface active:bg-surface transition-colors select-none" : ""}`}
                >
                  {/* Label */}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground leading-snug sm:truncate">{s.label}</p>
                  </div>

                  {/* Amount, with the running balance as a quiet trailing note.
                      A labeled subtotal (e.g. "Gross Profit") gets its own row
                      below instead of showing up here. */}
                  <div className="text-right shrink-0 ml-auto">
                    <p className={`text-sm font-semibold tabular-nums ${s.prefix === "+" ? "text-pos" : "text-foreground"}`}>{s.prefix ?? "−"}{s.value}</p>
                    {!isFinal && n.label === "net" && (
                      <p className="text-[11px] tabular-nums text-faint mt-0.5">{n.value}</p>
                    )}
                  </div>

                  {canExpand ? (
                    <svg className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  ) : (
                    <span className="w-3.5 shrink-0" aria-hidden />
                  )}
                </div>

                {/* Inline drill-down */}
                {isOpen && !isTouch && s.items && (
                  <div className="px-5 pb-4 bg-surface/60 border-t border-border">
                    <div className="pt-3">
                      {s.extra && <div className="mb-2">{s.extra}</div>}
                      <ItemList items={s.items} emptyText={s.emptyText} fromPath={fromPath} />
                    </div>
                  </div>
                )}

                {/* Labeled intermediate subtotal (e.g. "Gross Profit") — shown
                    as its own emphasized row so the label is visible, unlike the
                    generic "net" running total which stays inline above. */}
                {!isFinal && n.label !== "net" && (
                  <div className={`flex items-center gap-4 sm:gap-6 px-4 sm:px-5 py-3 border-t border-border ${n.color === "text-neg" ? "bg-red-500/10" : "bg-green-500/5"}`}>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-muted leading-snug sm:truncate">{n.label}</p>
                    </div>
                    <span className={`text-lg font-bold tabular-nums shrink-0 ml-auto ${n.color ?? "text-foreground"}`}>
                      {n.value}
                    </span>
                    <span className="w-3.5 shrink-0" aria-hidden />
                  </div>
                )}
              </div>
            );
          })}

          {/* Bottom-line net */}
          {finalNet && (
            <div className={`px-4 sm:px-5 py-4 sm:py-5 ${isNegative ? "bg-red-500/10" : "bg-green-500/5"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-faint block">
                    {finalNet.label === "net" ? "Net Cash Flow" : finalNet.label}
                  </span>
                </div>
                <div className="text-right shrink-0 flex items-start gap-2">
                  <span className={`text-2xl sm:text-3xl font-extrabold tabular-nums block ${finalNet.color ?? "text-foreground"}`}>
                    {finalNet.value}
                  </span>
                  <span className="w-3.5 shrink-0" aria-hidden />
                </div>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Mobile fullscreen modal */}
      {mounted && modal && createPortal(
        <div className="fixed inset-0 z-[9999] bg-card flex flex-col">
          <div className="flex items-center justify-between px-5 pt-[max(3rem,calc(env(safe-area-inset-top)_+_1rem))] pb-4 border-b border-border shrink-0">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-faint">{title}</p>
              <p className={`text-2xl font-bold mt-0.5 ${modal.color ?? "text-foreground"}`}>
                {modal.value}
              </p>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted mt-0.5">
                {modal.label}
              </p>
            </div>
            <button
              className="w-9 h-9 flex items-center justify-center rounded-full bg-surface active:bg-surface transition-colors"
              onClick={() => setModal(null)}
            >
              <svg className="w-5 h-5 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {modal.extra && <div className="mb-3">{modal.extra}</div>}
            <ItemList
              items={modal.items}
              emptyText={modal.emptyText}
              fromPath={fromPath}
              onNavigate={() => setModal(null)}
              mobile
            />
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
