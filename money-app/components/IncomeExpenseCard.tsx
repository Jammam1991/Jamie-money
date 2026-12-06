"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import type { ExpandItem } from "./ExpandableStatTile";
import { TX_DETAIL_EVENT, type TxDetailPayload } from "@/app/personal/transactions/TransactionDetailShim";

// A row's href sometimes points at a single transaction's detail page
// (`/business/transactions/<id>` or `/personal/transactions?txId=...`), and
// sometimes at a filtered list, a payee search, or a debt account page. Only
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

function openTxDetail(item: ExpandItem) {
  const detail = item.href
    ? singleTxFromHref(item.href)
    : item.txId
    ? ({ kind: "personal", txId: item.txId } as const)
    : null;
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

export interface CategoryGroup {
  category: string;        // display name
  count: number;
  totalAmount: string;     // pre-formatted, e.g. "$1,234"
  items: ExpandItem[];     // individual transactions in this category
}

export interface IncomeExpenseGroup {
  total: string;
  items: ExpandItem[];
  categoryGroups?: CategoryGroup[]; // when set, expenses render grouped
}

interface Props {
  title: string;
  net: { value: string; positive: boolean };
  netSub?: string;
  income?: IncomeExpenseGroup;
  expenses: IncomeExpenseGroup;
  fromPath?: string;
  chartContent?: React.ReactNode;
  defaultOpen?: boolean;
  cardId?: string;
}

export function IncomeExpenseCard({
  title,
  net,
  netSub,
  income,
  expenses,
  fromPath = "/personal",
  chartContent,
  defaultOpen = false,
  cardId,
}: Props) {
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // When cardId is provided, open state lives in the URL (?expanded=<cardId>)
  // so navigating away and back restores the expanded card automatically.
  const urlOpen = !!cardId && searchParams.get("expanded") === cardId;
  const [localOpen, setLocalOpen] = useState(cardId ? false : defaultOpen);
  const open = cardId ? urlOpen : localOpen;

  function toggle() {
    if (cardId) {
      const params = new URLSearchParams(searchParams.toString());
      if (open) {
        params.delete("expanded");
      } else {
        params.set("expanded", cardId);
      }
      const qs = params.toString();
      // A quiet address change, not a navigation: only this card reads
      // `expanded`, and router.replace re-ran the whole overview on the server
      // (staleTimes.dynamic is 0) just to open a card. It also dropped the
      // #hash, which closed the Overview panel this card sits in. Next keeps
      // useSearchParams in step with replaceState, so `urlOpen` still updates.
      window.history.replaceState(null, "", `${qs ? `${pathname}?${qs}` : pathname}${window.location.hash}`);
    } else {
      setLocalOpen((o) => !o);
    }
  }

  // Build the "from" URL that transaction links will return to.
  // When cardId is set, include ?expanded=<cardId> so the card re-opens on return.
  const effectiveFromPath = cardId
    ? (() => {
        const params = new URLSearchParams(searchParams.toString());
        params.set("expanded", cardId);
        return `${pathname}?${params.toString()}`;
      })()
    : fromPath;

  return (
    <div className="card-v3 overflow-hidden">
      {chartContent && (
        <div className="px-4 pt-3 pb-3 border-b border-border">
          {chartContent}
        </div>
      )}

      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 hover:bg-surface active:bg-surface transition-colors text-left select-none"
      >
        <span className="min-w-0 flex-1 text-sm sm:text-base font-bold uppercase tracking-wide text-foreground truncate">
          {title}
        </span>
        <div className="flex flex-col items-end shrink-0">
          <span className={`text-lg sm:text-xl font-extrabold tabular-nums leading-none ${net.positive ? "text-pos" : "text-neg"}`}>
            {net.value}
          </span>
          {netSub && <span className="text-[10px] text-faint leading-tight mt-1">{netSub}</span>}
        </div>
      </button>

      {open && (
        <div className="border-t border-border divide-y divide-border">
          {income && <Group label="Income" group={income} positive fromPath={effectiveFromPath} />}
          <Group label="Expenses" group={expenses} positive={false} fromPath={effectiveFromPath} />
        </div>
      )}
    </div>
  );
}

function Group({
  label,
  group,
  positive,
  fromPath,
}: {
  label: string;
  group: IncomeExpenseGroup;
  positive: boolean;
  fromPath: string;
}) {
  const showGrouped = !positive && group.categoryGroups && group.categoryGroups.length > 0;
  const [open, setOpen] = useState(true);

  return (
    <div className="px-5 py-4 bg-surface/50">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 mb-3 hover:bg-surface/60 -mx-2 px-2 py-1.5 rounded transition-colors text-left select-none"
      >
        <span className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wide text-foreground">
          <svg
            className={`w-3.5 h-3.5 text-muted shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          {label}
        </span>
        <span className={`text-base font-extrabold tabular-nums ${positive ? "text-pos" : "text-foreground"}`}>
          {/^[+\-−]/.test(group.total) ? group.total : (positive ? "+" : "-") + group.total}
        </span>
      </button>
      {open && (
        showGrouped ? (
          <div className="divide-y divide-border">
            {group.categoryGroups!.map((cg, i) => (
              <CategoryRow key={i} group={cg} fromPath={fromPath} />
            ))}
          </div>
        ) : group.items.length === 0 ? (
          <p className="text-xs text-faint py-1">No {label.toLowerCase()} this period</p>
        ) : (
          <div className="divide-y divide-border">
            {group.items.map((item, i) => (
              <ItemRow key={i} item={item} positive={positive} fromPath={fromPath} />
            ))}
          </div>
        )
      )}
    </div>
  );
}

function CategoryRow({
  group,
  fromPath,
}: {
  group: CategoryGroup;
  fromPath: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 py-2.5 text-left hover:bg-card -mx-2 px-2 rounded transition-colors select-none"
      >
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <svg
            className={`w-3 h-3 text-faint shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <p className="text-sm text-foreground truncate">
            {group.category}
            <span className="ml-1.5 text-[10px] font-semibold text-faint">
              {group.count}
            </span>
          </p>
        </div>
        <span className="text-sm font-semibold tabular-nums text-foreground shrink-0">
          {group.totalAmount}
        </span>
      </button>
      {open && (
        <div className="pl-5 pb-2 divide-y divide-border">
          {group.items.map((item, i) => (
            <ItemRow key={i} item={item} positive={false} fromPath={fromPath} />
          ))}
        </div>
      )}
    </div>
  );
}

function ItemRow({
  item,
  positive,
  fromPath,
}: {
  item: ExpandItem;
  positive: boolean;
  fromPath: string;
}) {
  const [open, setOpen] = useState(false);
  const hasChildren = !!item.children?.length;

  const href = hasChildren
    ? undefined
    : item.href
    ? item.href
    : item.txId
    ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
    : undefined;
  const singleTx = hasChildren
    ? null
    : item.href
    ? singleTxFromHref(item.href)
    : item.txId
    ? ({ kind: "personal", txId: item.txId } as const)
    : null;

  // Per-item positive overrides the group's positive — lets the expense group
  // surface refunds (positive non-income txns) as "+$X" in emerald alongside
  // regular spending rows so the items reconcile to the net headline total.
  const itemPositive = item.positive !== undefined ? item.positive : positive;

  const chevron = hasChildren && (
    <svg
      className={`w-3 h-3 text-faint shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  );

  const inner = (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0 flex-1 flex items-start gap-2">
        {hasChildren && chevron}
        <div className="min-w-0 flex-1">
          <p className="text-sm text-foreground truncate">
            {item.label}
            {item.tag && (
              <span className="ml-1.5 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint align-middle">
                {item.tag}
              </span>
            )}
          </p>
          <div className="flex gap-2 mt-0.5 flex-wrap">
            {item.date && <span className="text-[10px] text-faint">{item.date}</span>}
            {item.account && <span className="text-[10px] text-faint truncate">{item.account}</span>}
            {item.category && <span className="text-[10px] text-faint truncate">{item.category}</span>}
          </div>
        </div>
      </div>
      <span className={`text-sm font-semibold tabular-nums shrink-0 ${itemPositive ? "text-pos" : "text-foreground"}`}>
        {itemPositive ? "+" : ""}{item.amount}
      </span>
    </div>
  );

  if (hasChildren) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="w-full text-left hover:bg-card -mx-2 px-2 rounded transition-colors select-none"
        >
          {inner}
        </button>
        {open && (
          <div className="pl-5 pb-2 divide-y divide-border">
            {item.children!.map((child, i) =>
              // A child with its own children (category → sub-category →
              // transactions) drills down another level.
              child.children?.length ? (
                <ItemRow key={i} item={child} positive={false} fromPath={fromPath} />
              ) : (
                <ChildRow key={i} item={child} fromPath={fromPath} />
              ),
            )}
          </div>
        )}
      </div>
    );
  }

  if (singleTx) {
    return (
      <button
        type="button"
        onClick={() => openTxDetail(item)}
        className="w-full text-left block hover:bg-card -mx-2 px-2 rounded transition-colors"
      >
        {inner}
      </button>
    );
  }

  return href ? (
    <Link href={href} className="block hover:bg-card -mx-2 px-2 rounded transition-colors">
      {inner}
    </Link>
  ) : (
    <div>{inner}</div>
  );
}

function ChildRow({
  item,
  fromPath,
}: {
  item: ExpandItem;
  fromPath: string;
}) {
  const href = item.href
    ? item.href
    : item.txId
    ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
    : undefined;
  const singleTx = item.href
    ? singleTxFromHref(item.href)
    : item.txId
    ? ({ kind: "personal", txId: item.txId } as const)
    : null;

  const itemPositive = item.positive !== undefined ? item.positive : false;

  const childInner = (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground truncate">
          {item.label}
          {item.tag && (
            <span className="ml-1.5 inline-block px-1 py-0.5 rounded text-[10px] font-semibold bg-surface text-faint align-middle">
              {item.tag}
            </span>
          )}
        </p>
        <div className="flex gap-2 mt-0.5 flex-wrap">
          {item.date && <span className="text-[10px] text-faint">{item.date}</span>}
          {item.account && <span className="text-[10px] text-faint truncate">{item.account}</span>}
          {item.category && <span className="text-[10px] text-faint truncate">{item.category}</span>}
        </div>
      </div>
      <span className={`text-sm font-semibold tabular-nums shrink-0 ${itemPositive ? "text-pos" : "text-foreground"}`}>
        {itemPositive ? "+" : ""}{item.amount}
      </span>
    </div>
  );

  if (singleTx) {
    return (
      <button
        type="button"
        onClick={() => openTxDetail(item)}
        className="w-full text-left block hover:bg-card -mx-2 px-2 rounded transition-colors"
      >
        {childInner}
      </button>
    );
  }

  return href ? (
    <Link href={href} className="block hover:bg-card -mx-2 px-2 rounded transition-colors">
      {childInner}
    </Link>
  ) : (
    <div>{childInner}</div>
  );
}