"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { TX_DETAIL_EVENT, type TxDetailPayload } from "@/app/personal/transactions/TransactionDetailShim";

// A row's href sometimes points at a single transaction's detail page
// (`/business/transactions/<id>` or `/personal/transactions?txId=...`), and
// sometimes at a filtered list, a debt account page, or some other page. Only
// the former should pop up in place — the rest are genuinely different pages
// and should keep navigating normally.
function singleTxFromHref(href: string): { kind: "personal" | "business"; txId: string } | null {
  const bizMatch = href.match(/^\/business\/transactions\/([^/?]+)$/);
  if (bizMatch) return { kind: "business", txId: bizMatch[1]! };
  if (href.startsWith("/personal/transactions")) {
    const txId = new URL(href, "http://x").searchParams.get("txId");
    if (txId) return { kind: "personal", txId };
  }
  const persMatch = href.match(/^\/personal\/transactions\/([^/?]+)$/);
  if (persMatch) return { kind: "personal", txId: persMatch[1]! };
  return null;
}

function parseAmountStr(s: string): number {
  const neg = /^[-−]/.test(s);
  const num = Number(s.replace(/[^0-9.]/g, "")) || 0;
  return neg ? -num : num;
}

function singleTxFor(item: ExpandItem): { kind: "personal" | "business"; txId: string } | null {
  if (item.children?.length) return null;
  if (item.href) return singleTxFromHref(item.href);
  if (item.txId) return { kind: "personal", txId: item.txId };
  return null;
}

function openTxDetail(item: ExpandItem) {
  const detail = singleTxFor(item);
  if (!detail) return false;

  const currentUrl = window.location.pathname + window.location.search;
  const amount = parseAmountStr(item.amount);

  // Personal-only copy: no Business transactions to open.
  if (detail.kind === "business") return false;
  const payload: TxDetailPayload = {
    txId: detail.txId,
    payee: item.label,
    amount,
    accountLabel: item.account ?? "",
    href: currentUrl,
  };
  window.dispatchEvent(new CustomEvent(TX_DETAIL_EVENT, { detail: payload }));
  return true;
}

export interface ExpandItem {
  label: string;
  amount: string;
  positive?: boolean;
  txId?: string;
  href?: string;         // explicit link — takes precedence over txId-based link
  date?: string;         // formatted for display, e.g. "May 4, 2026"
  account?: string;
  category?: string | null;
  tag?: string;
  // Underlying transactions behind an aggregate row (e.g. a P&L category).
  // Rows with children render a chevron and expand inline instead of linking.
  children?: ExpandItem[];
}

export interface ExpandGroup {
  label: string;
  total: string;
  items: ExpandItem[];
}

interface Props {
  label: string;
  value: string;
  sub: string;
  color: string;
  // Optional "≈ $X/mo" line shown just under the value, for multi-month
  // periods where an average-per-month reading is useful.
  avgPerMonth?: string;
  extra?: React.ReactNode;
  items?: ExpandItem[];
  groups?: ExpandGroup[];
  emptyText?: string;
  // Optional content pinned to the bottom of the expanded panel (below the
  // list / groups), e.g. a bold total row or an explanatory note. Stays
  // visible under the scroll area.
  footer?: React.ReactNode;
  fromPath?: string;
  // When true, opening the tile shows only the group headers + their
  // subtotals (collapsed), so the section breakdown reads at a glance before
  // drilling in. When false (default) every group auto-expands on open.
  summaryFirst?: boolean;
}

interface PopupState {
  item: ExpandItem;
  top: number;
  left: number;
}

// A single breakdown row that can drill deeper. When the item carries
// `children` (e.g. a monthly loan subtotal → its transactions) the row
// becomes a toggle that expands the nested rows inline, recursively, until it
// bottoms out at leaf rows that link to the transaction. Leaf rows without
// children just link out.
export function TileExpandRow({
  item,
  fromPath,
  mobile,
  onNavigate,
}: {
  item: ExpandItem;
  fromPath: string;
  mobile: boolean;
  onNavigate?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const hasChildren = !!item.children?.length;
  const expandable = hasChildren;
  const href = hasChildren
    ? undefined
    : item.href
    ? item.href
    : item.txId
    ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
    : undefined;
  const singleTx = singleTxFor(item);

  const chevron = expandable ? (
    <svg
      className={`${mobile ? "w-4 h-4" : "w-3 h-3"} text-faint shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
      fill="none" stroke="currentColor" viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  ) : href ? (
    <svg
      className={`${mobile ? "w-3.5 h-3.5" : "w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity duration-150"} text-faint shrink-0`}
      fill="none" stroke="currentColor" viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  ) : null;

  const rowInner = mobile ? (
    <div className="py-3 pl-1 flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground break-words leading-snug text-left">{item.label}</p>
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          {item.date && <p className="text-xs text-faint">{item.date}</p>}
          {item.account && <p className="text-xs text-faint">{item.account}</p>}
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-1.5">
        <p className={`text-sm font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>
          {item.positive ? "+" : ""}{item.amount}
        </p>
        {chevron}
      </div>
    </div>
  ) : (
    <div className="flex items-center justify-between gap-2 group min-w-0 py-1 rounded-lg hover:bg-surface -mx-1 px-1 transition-colors">
      <span className="text-xs text-muted truncate min-w-0">
        {item.label}
        {item.tag && <span className="ml-1 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint">{item.tag}</span>}
        {item.date && <span className="ml-1.5 text-[10px] text-faint">{item.date}</span>}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <span className={`text-xs font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>{item.amount}</span>
        {chevron}
      </div>
    </div>
  );

  if (hasChildren) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={`w-full block ${mobile ? "active:bg-surface" : ""}`}
        >
          {rowInner}
        </button>
        {open && item.children && (
          <div className="border-l-2 border-accent/30 pl-2 ml-1">
            {item.children.map((c, ci) => (
              <TileExpandRow key={ci} item={c} fromPath={fromPath} mobile={mobile} onNavigate={onNavigate} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (singleTx) {
    return (
      <button type="button" onClick={() => openTxDetail(item)} className={mobile ? "w-full block active:bg-surface" : "w-full block"}>
        {rowInner}
      </button>
    );
  }

  return href ? (
    <Link href={href} className={mobile ? "block active:bg-surface" : "block"} onClick={onNavigate}>
      {rowInner}
    </Link>
  ) : (
    <div>{rowInner}</div>
  );
}

export function ExpandableStatTile({
  label,
  value,
  sub,
  color,
  avgPerMonth,
  extra,
  items,
  groups,
  emptyText,
  footer,
  fromPath = "/personal",
  summaryFirst = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [isTouch, setIsTouch] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Default: all groups start collapsed. Tap a group header to expand it.
  const allGroupLabels = (groups ?? []).map((g) => g.label);
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const expandRef = useRef<HTMLDivElement>(null);
  const canExpand = !!(items || groups);
  // Group header buttons, keyed by label — used to scroll a just-opened
  // group into view. The list box is short (max-h-72 / a capped portal
  // height), so a group near the bottom can open with its rows landing
  // entirely below the visible area, reading as "no transactions" even
  // though they rendered.
  const groupButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  function toggleGroup(groupLabel: string) {
    const opening = !openGroups.has(groupLabel);
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupLabel)) next.delete(groupLabel);
      else next.add(groupLabel);
      return next;
    });
    if (opening) {
      // Double rAF: wait for the newly-opened rows to actually paint before
      // scrolling, otherwise scrollIntoView measures the pre-open layout.
      // "nearest" (not "start") — the button already visible near the top of
      // the panel doesn't need to be forced to the very top of the viewport;
      // "start" was yanking the whole page down on every expand even when the
      // group's rows already fit on screen. "nearest" only moves the page
      // when the newly-opened rows would otherwise land off-screen, which is
      // the actual problem this was written to solve.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          groupButtonRefs.current.get(groupLabel)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
      });
    }
  }

  useEffect(() => {
    setMounted(true);
    setIsTouch(window.matchMedia("(pointer: coarse)").matches);
  }, []);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      const insideCard = cardRef.current?.contains(target);
      const insideExpand = expandRef.current?.contains(target);
      // The transaction detail popup this tile opens is a full-screen overlay
      // mounted at the page root, so every click in it — including its own
      // Close button and backdrop — reads as "outside". Collapsing here meant
      // closing the popup dumped you back on the bare Overview instead of the
      // breakdown you opened it from.
      const insideTxDetail =
        target instanceof Element
          ? !!target.closest("[data-tx-detail-modal]")
          : !!(target.parentElement as Element | null)?.closest("[data-tx-detail-modal]");
      if (!insideCard && !insideExpand && !insideTxDetail) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  function scheduleHide() {
    hideTimer.current = setTimeout(() => setPopup(null), 120);
  }

  function cancelHide() {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }

  function handleRowEnter(e: React.MouseEvent<HTMLElement>, item: ExpandItem) {
    cancelHide();
    if (!item.txId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const popupW = 248;
    const spaceRight = window.innerWidth - rect.right - 12;
    const left = spaceRight >= popupW ? rect.right + 10 : rect.left - popupW - 10;
    const top = Math.min(rect.top, window.innerHeight - 200);
    setPopup({ item, top: Math.max(8, top), left: Math.max(8, left) });
  }

  function handleCardClick() {
    if (!canExpand) return;
    // Re-expand every group on each open so the two-level view shows the
    // full breakdown immediately. Closing the card is the only state we
    // don't touch — that keeps the next open fresh.
    // summaryFirst tiles open collapsed (headers + subtotals only); others
    // auto-expand every group so the full breakdown shows immediately.
    const initialGroups = summaryFirst ? new Set<string>() : new Set(allGroupLabels);
    if (isTouch) {
      setOpenGroups(initialGroups);
      setFullscreen(true);
    } else {
      setOpen((o) => {
        if (!o) setOpenGroups(initialGroups);
        return !o;
      });
    }
  }

  return (
    <>
      {/* self-start: in a grid/flex row, only the expanded tile grows — the
          siblings keep their own height instead of stretching to match. */}
      <div ref={cardRef} className="card-v3 relative self-start">
        {/* Card header */}
        <div
          role={canExpand ? "button" : undefined}
          tabIndex={canExpand ? 0 : undefined}
          onClick={handleCardClick}
          onKeyDown={(e) =>
            canExpand && (e.key === "Enter" || e.key === " ") && handleCardClick()
          }
          className={`p-5 rounded-[var(--radius-card)] ${canExpand ? "cursor-pointer hover:bg-surface transition-colors select-none" : ""}`}
        >
          <div className="flex items-start justify-between gap-2">
            {/* Figure first. The label used to sit on top in small caps, which
                made every tile announce its category before its number — the
                number is the reason the tile exists. */}
            <div className="min-w-0">
              <p className={`text-3xl font-extrabold tracking-[-0.02em] tabular-nums ${color}`}>{value}</p>
              <p className="text-[13px] font-bold text-foreground mt-1.5 truncate">{label}</p>
              {avgPerMonth && (
                <p className="text-[11px] font-medium text-muted mt-0.5 tabular-nums truncate">{avgPerMonth}</p>
              )}
              <p className="text-xs text-faint mt-0.5 truncate">{sub}</p>
              {extra}
            </div>
            {canExpand && (
              <svg
                className={`w-3.5 h-3.5 text-faint shrink-0 mt-1 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            )}
          </div>
        </div>

        {/* Desktop expansion — renders in normal flow directly under the card
            header, so the tile simply grows instead of floating a fixed panel
            over whatever happens to sit below it. */}
        {open && !isTouch && (items || groups) && (
          <div ref={expandRef} className="border-t border-border px-4 pb-3 pt-2.5 rounded-b-[1.25rem]">
            {groups ? (
              groups.length === 0 ? (
                <p className="text-xs text-faint py-1">{emptyText ?? "No data"}</p>
              ) : (
                <div className="max-h-[32rem] overflow-y-auto space-y-0.5">
                  {groups.map((group) => (
                    <div key={group.label}>
                      <button
                        ref={(el) => { if (el) groupButtonRefs.current.set(group.label, el); }}
                        onClick={() => toggleGroup(group.label)}
                        className="flex items-center justify-between w-full py-1.5 rounded-lg hover:bg-surface -mx-1 px-1 transition-colors"
                      >
                        <span className="text-xs font-semibold text-muted">{group.label}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-xs font-semibold tabular-nums text-foreground">{group.total}</span>
                          <svg
                            className={`w-3 h-3 text-faint transition-transform duration-200 ${openGroups.has(group.label) ? "rotate-180" : ""}`}
                            fill="none" stroke="currentColor" viewBox="0 0 24 24"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                          </svg>
                        </div>
                      </button>
                      {openGroups.has(group.label) && (
                        <div className="pl-3 pb-1 space-y-0">
                          {group.items.map((item, i) => {
                            if (item.children?.length) {
                              return <TileExpandRow key={i} item={item} fromPath={fromPath} mobile={false} />;
                            }
                            const href = item.href
                              ? item.href
                              : item.txId
                              ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
                              : undefined;
                            const singleTx = singleTxFor(item);
                            const inner = (
                              <div
                                className="flex items-center justify-between gap-2 group min-w-0 py-1 rounded-lg hover:bg-surface -mx-1 px-1 transition-colors"
                                onMouseEnter={(e) => handleRowEnter(e, item)}
                                onMouseLeave={scheduleHide}
                              >
                                <span className="text-xs text-muted truncate min-w-0">{item.label}{item.tag && <span className="ml-1 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint">{item.tag}</span>}</span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className={`text-xs font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>{item.amount}</span>
                                  {href && (
                                    <svg className="w-3 h-3 text-faint opacity-0 group-hover:opacity-100 transition-opacity duration-150 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                    </svg>
                                  )}
                                </div>
                              </div>
                            );
                            if (singleTx) {
                              return <button key={i} type="button" onClick={() => openTxDetail(item)} className="w-full block">{inner}</button>;
                            }
                            return href ? (
                              <Link key={i} href={href} className="block">{inner}</Link>
                            ) : (
                              <div key={i}>{inner}</div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            ) : items ? (
              items.length === 0 ? (
                <p className="text-xs text-faint py-1">{emptyText ?? "No data"}</p>
              ) : (
                <div className="space-y-0 max-h-[28rem] overflow-y-auto">
                  {items.map((item, i) => {
                    if (item.children?.length) {
                      return <TileExpandRow key={i} item={item} fromPath={fromPath} mobile={false} />;
                    }
                    const href = item.href
                      ? item.href
                      : item.txId
                      ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
                      : undefined;
                    const singleTx = singleTxFor(item);

                    const inner = (
                      <div
                        className="flex items-center justify-between gap-2 group min-w-0 py-1.5 rounded-lg hover:bg-surface -mx-1 px-1 transition-colors"
                        onMouseEnter={(e) => handleRowEnter(e, item)}
                        onMouseLeave={scheduleHide}
                      >
                        <span className="text-xs text-muted truncate min-w-0">{item.label}{item.tag && <span className="ml-1 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint">{item.tag}</span>}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className={`text-xs font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>{item.amount}</span>
                          {href && (
                            <svg className="w-3 h-3 text-faint opacity-0 group-hover:opacity-100 transition-opacity duration-150 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                          )}
                        </div>
                      </div>
                    );

                    if (singleTx) {
                      return <button key={i} type="button" onClick={() => openTxDetail(item)} className="w-full block">{inner}</button>;
                    }
                    return href ? (
                      <Link key={i} href={href} className="block">{inner}</Link>
                    ) : (
                      <div key={i}>{inner}</div>
                    );
                  })}
                </div>
              )
            ) : null}
            {footer}
          </div>
        )}

        {/* Desktop hover popup */}
        {popup && !isTouch && (() => {
          const popupHref = popup.item.href
            ? popup.item.href
            : popup.item.txId
            ? `/personal/transactions?txId=${popup.item.txId}&from=${encodeURIComponent(fromPath)}`
            : undefined;
          const popupSingleTx = singleTxFor(popup.item);
          const content = (
            <>
              <p className="text-sm font-semibold text-foreground leading-snug">
                {popup.item.label}
              </p>
              {popup.item.date && (
                <p className="text-[11px] text-faint mt-0.5">{popup.item.date}</p>
              )}
              <div className="mt-3 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-0.5">Amount</p>
                  <p className={`text-base font-bold tabular-nums ${popup.item.positive ? "text-pos" : "text-foreground"}`}>
                    {popup.item.positive ? "+" : popup.item.amount.startsWith("-") ? "" : "−"}{popup.item.amount}
                  </p>
                </div>
                {popup.item.account && (
                  <div className="text-right min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-0.5">Account</p>
                    <p className="text-xs text-foreground truncate">{popup.item.account}</p>
                  </div>
                )}
              </div>
              {popup.item.category && (
                <div className="mt-2.5 pt-2.5 border-t border-border">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-0.5">Category</p>
                  <p className="text-xs text-foreground">{popup.item.category}</p>
                </div>
              )}
              {popupHref && (
                <p className="text-[10px] text-faint mt-3">Click to open full detail</p>
              )}
            </>
          );
          const style: React.CSSProperties = { position: "fixed", top: popup.top, left: popup.left, width: 248, zIndex: 9999 };
          return popupSingleTx ? (
            <button
              type="button"
              style={style}
              className="block w-full text-left bg-card border border-border rounded-2xl shadow-2xl p-4 hover:border-accent/50 transition-colors"
              onMouseEnter={cancelHide}
              onMouseLeave={scheduleHide}
              onClick={() => { openTxDetail(popup.item); setPopup(null); }}
            >
              {content}
            </button>
          ) : popupHref ? (
            <Link
              href={popupHref}
              style={style}
              className="block bg-card border border-border rounded-2xl shadow-2xl p-4 hover:border-accent/50 transition-colors"
              onMouseEnter={cancelHide}
              onMouseLeave={scheduleHide}
              onClick={() => setPopup(null)}
            >
              {content}
            </Link>
          ) : (
            <div
              style={style}
              className="bg-card border border-border rounded-2xl shadow-2xl p-4 pointer-events-none"
              onMouseEnter={cancelHide}
              onMouseLeave={scheduleHide}
            >
              {content}
            </div>
          );
        })()}
      </div>

      {/* Mobile full-screen modal — portaled to body to escape any parent transform.
          z-[68]: above the app nav (z-60) and drawers (z-65/66), but BELOW the
          transaction detail popup (z-70) that its rows open. At z-[9999] the
          popup opened hidden behind this sheet, so tapping a transaction
          looked like it did nothing. Closing the popup lands back here. */}
      {mounted && fullscreen && (items || groups) && createPortal(
        <div className="fixed inset-0 z-[68] bg-card flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-[max(3rem,calc(env(safe-area-inset-top)_+_1rem))] pb-4 border-b border-border shrink-0">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-faint">{label}</p>
              <p className={`text-2xl font-bold mt-0.5 ${color}`}>{value}</p>
              {avgPerMonth && (
                <p className="text-xs font-medium text-muted mt-0.5 tabular-nums">{avgPerMonth}</p>
              )}
              <p className="text-xs text-faint mt-0.5">{sub}</p>
            </div>
            <button
              className="w-9 h-9 flex items-center justify-center rounded-full bg-surface active:bg-surface transition-colors"
              onClick={() => setFullscreen(false)}
            >
              <svg className="w-5 h-5 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Scrollable list */}
          <div className="flex-1 overflow-y-auto px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {groups ? (
              groups.length === 0 ? (
                <p className="text-sm text-faint py-4 text-center">{emptyText ?? "No data"}</p>
              ) : (
                <div className="divide-y divide-border">
                  {groups.map((group) => (
                    <div key={group.label}>
                      <button
                        ref={(el) => { if (el) groupButtonRefs.current.set(group.label, el); }}
                        onClick={() => toggleGroup(group.label)}
                        className="w-full flex items-center justify-between py-4 active:bg-surface"
                      >
                        <span className="text-sm font-semibold text-foreground">{group.label}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm font-semibold tabular-nums text-foreground">{group.total}</span>
                          <svg
                            className={`w-4 h-4 text-faint transition-transform duration-200 ${openGroups.has(group.label) ? "rotate-180" : ""}`}
                            fill="none" stroke="currentColor" viewBox="0 0 24 24"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                          </svg>
                        </div>
                      </button>
                      {openGroups.has(group.label) && (
                        <div className="pb-2 divide-y divide-border">
                          {group.items.map((item, i) => {
                            if (item.children?.length) {
                              return <TileExpandRow key={i} item={item} fromPath={fromPath} mobile onNavigate={() => setFullscreen(false)} />;
                            }
                            const href = item.href
                              ? item.href
                              : item.txId
                              ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
                              : undefined;
                            const singleTx = singleTxFor(item);
                            const row = (
                              <div className="py-3 pl-3 flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium text-foreground break-words leading-snug">{item.label}</p>
                                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                    {item.date && <p className="text-xs text-faint">{item.date}</p>}
                                    {item.account && <p className="text-xs text-faint">{item.account}</p>}
                                    {item.category && <p className="text-xs text-faint">{item.category}</p>}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  <p className={`text-sm font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>
                                    {item.positive ? "+" : ""}{item.amount}
                                  </p>
                                  {href && (
                                    <svg className="w-3.5 h-3.5 text-faint ml-auto mt-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                    </svg>
                                  )}
                                </div>
                              </div>
                            );
                            if (singleTx) {
                              return <button key={i} type="button" onClick={() => openTxDetail(item)} className="w-full block text-left active:bg-surface">{row}</button>;
                            }
                            return href ? (
                              <Link key={i} href={href} className="block active:bg-surface" onClick={() => setFullscreen(false)}>{row}</Link>
                            ) : (
                              <div key={i}>{row}</div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            ) : items ? (
              items.length === 0 ? (
                <p className="text-sm text-faint py-4 text-center">{emptyText ?? "No data"}</p>
              ) : (
                <div className="divide-y divide-border">
                  {items.map((item, i) => {
                    if (item.children?.length) {
                      return <TileExpandRow key={i} item={item} fromPath={fromPath} mobile onNavigate={() => setFullscreen(false)} />;
                    }
                    const href = item.href
                      ? item.href
                      : item.txId
                      ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
                      : undefined;

                    const singleTx = singleTxFor(item);
                    const row = (
                      <div className="py-3.5 flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground break-words leading-snug">{item.label}</p>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {item.date && <p className="text-xs text-faint">{item.date}</p>}
                            {item.account && <p className="text-xs text-faint">{item.account}</p>}
                            {item.category && <p className="text-xs text-faint">{item.category}</p>}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className={`text-sm font-semibold tabular-nums ${item.positive ? "text-pos" : "text-foreground"}`}>
                            {item.positive ? "+" : ""}{item.amount}
                          </p>
                          {href && (
                            <svg className="w-3.5 h-3.5 text-faint ml-auto mt-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                          )}
                        </div>
                      </div>
                    );

                    if (singleTx) {
                      return <button key={i} type="button" onClick={() => openTxDetail(item)} className="w-full block text-left active:bg-surface">{row}</button>;
                    }
                    return href ? (
                      <Link key={i} href={href} className="block active:bg-surface" onClick={() => setFullscreen(false)}>{row}</Link>
                    ) : (
                      <div key={i}>{row}</div>
                    );
                  })}
                </div>
              )
            ) : null}
            {footer}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}