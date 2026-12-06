"use client";
import Link from "next/link";
import { useState, useRef, useEffect, useTransition } from "react";
import { createPortal } from "react-dom";
import { useKeyboardOffset } from "@/lib/useKeyboardOffset";

export type AlertItem = {
  label: string;
  amount: string;
  date?: string;
  txId?: string;
  positive?: boolean;
  /**
   * The amount is a balance, not a flow — render it with no +/− in front.
   * Every other item here is money that moved, so the sign is meaningful. An
   * "available credit" row is a standing figure, and forcing a sign on it made
   * $450 of headroom render as "−$450.16", which reads like an overdraft.
   */
  neutral?: boolean;
};

export type AlertSection = {
  heading: string;
  total: string;
  positive?: boolean;
  items: AlertItem[];
};

/** A postable business account the row can be sent to. */
export type BizCategory = { id: string; path: string; classification: string };

type Props = {
  type: "danger" | "warning" | "info";
  title: string;
  amount?: string;
  body: string;
  sections?: AlertSection[];
  fromPath?: string;
  defaultOpen?: boolean;
  categories?: string[];
  onCategorize?: (txId: string, category: string) => Promise<void>;
  /** Business accounts a row can be sent to; enables the per-row "→ Biz" button. */
  businessCategories?: BizCategory[];
  /** Send a personal row to the business books, booked to the picked category. */
  onSendToBusiness?: (txId: string, categoryAccountId: string) => Promise<void>;
  /** Given → the card shows an × that hides it (and persists that via this call). */
  onDismiss?: () => Promise<void>;
  /** @deprecated No longer used — expand/collapse is now instant via local state */
  cardId?: string;
};

const BIZ_CLASS_LABELS: Record<string, string> = {
  income: "Income",
  other_income: "Other Income",
  cogs: "Cost of Goods Sold",
  expense: "Expense",
  other_expense: "Other Expense",
  asset: "Bank & Credit Cards",
  liability: "Liabilities",
  equity: "Equity",
};
const BIZ_CLASS_ORDER = ["income", "other_income", "cogs", "expense", "other_expense", "asset", "liability", "equity"];

function leafOf(path: string): string {
  return path.includes(":") ? path.split(":").pop()!.trim() : path;
}

/* The old card led with a 4px coloured stripe down its left edge and an
   all-caps title, which put the LABEL first and the number second. These cards
   exist to say "two transactions need filing" — so the row now reads like a
   list item: a tinted icon for the kind of alert, the thing itself in sentence
   case, and the figure right-aligned where the eye already looks for money. */
const TYPE_CHIP: Record<Props["type"], string> = {
  danger: "bg-neg/10 text-neg",
  warning: "bg-warn/10 text-warn",
  info: "bg-accent/10 text-accent",
};

function AlertIcon({ type }: { type: Props["type"] }) {
  if (type === "danger") {
    return (
      <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      </svg>
    );
  }
  if (type === "warning") {
    return (
      <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v5m0 3h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 16v-5m0-3h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    </svg>
  );
}

const AMOUNT_COLOR: Record<Props["type"], string> = {
  danger: "text-neg",
  warning: "text-warn",
  info: "text-accent",
};

function CategoryPicker({
  categories,
  onClose,
  onPicked,
}: {
  categories: string[];
  onClose: () => void;
  onPicked: (category: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardOffset = useKeyboardOffset();

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [search]);

  const lower = search.trim().toLowerCase();
  const filtered = lower
    ? categories
        .filter((c) => c.toLowerCase().includes(lower))
        .sort((a, b) => {
          const aL = a.toLowerCase();
          const bL = b.toLowerCase();
          if (aL === lower && bL !== lower) return -1;
          if (bL === lower && aL !== lower) return 1;
          const aStarts = aL.startsWith(lower);
          const bStarts = bL.startsWith(lower);
          if (aStarts !== bStarts) return aStarts ? -1 : 1;
          return a.localeCompare(b);
        })
    : categories;

  const sheetStyle: React.CSSProperties = {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: keyboardOffset,
    maxHeight: `calc(100dvh - ${keyboardOffset}px - max(24px, env(safe-area-inset-top)))`,
    // The sheet runs to the bottom of the screen, so this is what holds the
    // last rows off the home indicator.
    paddingBottom: `max(1rem, env(safe-area-inset-bottom))`,
    zIndex: 70,
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[65] bg-black/20"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        style={sheetStyle}
        className="bg-card rounded-t-2xl shadow-2xl border-t border-border overflow-hidden flex flex-col"
      >
        <div className="flex justify-center pt-2 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-surface" aria-hidden="true" />
        </div>
        <div className="px-3 pb-2 border-b border-border shrink-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mb-1.5">
            Categorize
          </p>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search or type new…"
            className="w-full text-base border border-border rounded-lg px-3 py-2 bg-surface text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div
          ref={listRef}
          style={{ maxHeight: "min(60dvh, 420px)" }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1"
        >
          {filtered.length === 0 && search.trim() ? (
            <button
              type="button"
              onClick={() => { startTransition(() => {}); onPicked(search.trim()); }}
              className="w-full text-left px-4 py-3 text-base text-foreground hover:bg-surface"
            >
              Use &ldquo;{search.trim()}&rdquo;
            </button>
          ) : (
            filtered.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => { startTransition(() => {}); onPicked(c); }}
                className="w-full text-left px-4 py-3 text-base text-foreground hover:bg-surface"
              >
                {c}
              </button>
            ))
          )}
        </div>
        <div className="shrink-0 px-3 py-2.5 border-t border-border flex items-center justify-end bg-card">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-sm font-medium text-muted hover:text-foreground hover:bg-surface rounded-lg"
          >
            Cancel
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

function BusinessCategoryPicker({
  categories,
  onClose,
  onPicked,
}: {
  categories: BizCategory[];
  onClose: () => void;
  onPicked: (categoryAccountId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardOffset = useKeyboardOffset();

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [search]);

  const lower = search.trim().toLowerCase();
  const filtered = lower
    ? categories.filter(
        (c) => c.path.toLowerCase().includes(lower) || leafOf(c.path).toLowerCase().includes(lower),
      )
    : categories;

  const sheetStyle: React.CSSProperties = {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: keyboardOffset,
    maxHeight: `calc(100dvh - ${keyboardOffset}px - max(24px, env(safe-area-inset-top)))`,
    // The sheet runs to the bottom of the screen, so this is what holds the
    // last rows off the home indicator.
    paddingBottom: `max(1rem, env(safe-area-inset-bottom))`,
    zIndex: 70,
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[65] bg-black/20"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        style={sheetStyle}
        className="bg-card rounded-t-2xl shadow-2xl border-t border-border overflow-hidden flex flex-col"
      >
        <div className="flex justify-center pt-2 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-surface" aria-hidden="true" />
        </div>
        <div className="px-3 pb-2 border-b border-border shrink-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mb-1.5">
            Send to business — pick a category
          </p>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search categories… (e.g. Supplies, Rent)"
            className="w-full text-base border border-border rounded-lg px-3 py-2 bg-surface text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div
          ref={listRef}
          style={{ maxHeight: "min(60dvh, 420px)" }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1"
        >
          {filtered.length === 0 ? (
            <p className="px-4 py-3 text-sm text-faint">No matching categories.</p>
          ) : (
            BIZ_CLASS_ORDER.flatMap((cls) => {
              const group = filtered.filter((c) => c.classification === cls);
              if (!group.length) return [];
              return [
                <p
                  key={`hdr-${cls}`}
                  className="px-4 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint bg-surface sticky top-0"
                >
                  {BIZ_CLASS_LABELS[cls] ?? cls}
                </p>,
                ...group.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { startTransition(() => {}); onPicked(c.id); }}
                    className="w-full text-left px-4 py-3 text-base text-foreground hover:bg-surface"
                  >
                    <span className="font-medium">{leafOf(c.path)}</span>
                    {c.path.includes(":") && (
                      <span className="text-[11px] text-faint ml-2">{c.path.split(":").slice(0, -1).join(" › ")}</span>
                    )}
                  </button>
                )),
              ];
            })
          )}
        </div>
        <div className="shrink-0 px-3 py-2.5 border-t border-border flex items-center justify-end bg-card">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-sm font-medium text-muted hover:text-foreground hover:bg-surface rounded-lg"
          >
            Cancel
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

export function AlertCard({
  type,
  title,
  amount,
  body,
  sections,
  fromPath = "/personal",
  defaultOpen = false,
  categories,
  onCategorize,
  businessCategories,
  onSendToBusiness,
  onDismiss,
}: Props) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const [hidden, setHidden] = useState(false);
  const open = localOpen;
  const hasDetails = (sections?.length ?? 0) > 0;
  const [activeTxId, setActiveTxId] = useState<string | null>(null);
  const [bizTxId, setBizTxId] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());

  function toggle() {
    if (!hasDetails) return;
    setLocalOpen((o) => !o);
  }

  async function handleDismiss() {
    setHidden(true);
    try {
      await onDismiss?.();
    } catch {
      setHidden(false);
    }
  }

  async function handlePick(txId: string, category: string) {
    setActiveTxId(null);
    setDismissedIds((prev) => new Set([...prev, txId]));
    await onCategorize?.(txId, category);
  }

  async function handleSendToBiz(txId: string, categoryAccountId: string) {
    setBizTxId(null);
    setDismissedIds((prev) => new Set([...prev, txId]));
    await onSendToBusiness?.(txId, categoryAccountId);
  }

  if (hidden) return null;

  return (
    <div className="card-v3 overflow-hidden">
      {activeTxId && categories && (
        <CategoryPicker
          categories={categories}
          onClose={() => setActiveTxId(null)}
          onPicked={(cat) => handlePick(activeTxId, cat)}
        />
      )}
      {bizTxId && businessCategories && (
        <BusinessCategoryPicker
          categories={businessCategories}
          onClose={() => setBizTxId(null)}
          onPicked={(id) => handleSendToBiz(bizTxId, id)}
        />
      )}
      <div className="flex items-center">
      <button
        onClick={toggle}
        className={`min-w-0 flex-1 flex items-center gap-3 text-left pl-4 py-3.5 ${onDismiss ? "pr-1" : "pr-4"} ${hasDetails ? "" : "cursor-default"}`}
      >
        <span
          className={`w-9 h-9 rounded-xl shrink-0 grid place-items-center ${TYPE_CHIP[type]}`}
          aria-hidden
        >
          <AlertIcon type={type} />
        </span>
        <span className="min-w-0 flex-1">
          {/* Wrap, never cut off: the body is the explanation of the number
              (e.g. "$4,297 in, $13,906 spending and … for November"), and a
              truncated one hides exactly the part that adds it up. */}
          <span className="block text-[15px] font-bold text-foreground wrap-break-word">{title}</span>
          <span className="block text-xs text-faint mt-0.5 wrap-break-word">{body}</span>
        </span>
        {amount && (
          <span className={`text-[15px] font-extrabold tabular-nums shrink-0 ${AMOUNT_COLOR[type]}`}>
            {amount}
          </span>
        )}
        {hasDetails && (
          <svg
            viewBox="0 0 24 24"
            className={`w-4 h-4 shrink-0 text-faint transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
          </svg>
        )}
      </button>
      {onDismiss && (
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss alert"
          title="Dismiss"
          className="shrink-0 mr-2 w-9 h-9 grid place-items-center rounded-lg text-faint hover:text-foreground hover:bg-surface"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
      </div>
      {open && hasDetails && (
        <div className="px-5 pb-4 pt-3 text-xs text-muted border-t border-border space-y-3">
          {hasDetails &&
            sections!.map((s, i) => (
              <div key={i}>
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {s.heading}
                  </p>
                  <p
                    className={`text-xs font-bold tabular-nums ${
                      s.positive ? "text-pos" : "text-foreground"
                    }`}
                  >
                    {s.total}
                  </p>
                </div>
                <div className="max-h-72 overflow-y-auto rounded-lg border border-border bg-surface">
                  {s.items.filter((item) => !item.txId || !dismissedIds.has(item.txId)).length === 0 ? (
                    <p className="text-xs text-faint px-3 py-2">All categorized!</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {s.items
                        .filter((item) => !item.txId || !dismissedIds.has(item.txId))
                        .map((item, j) => {
                          const href = item.txId
                            ? `/personal/transactions?txId=${item.txId}&from=${encodeURIComponent(fromPath)}`
                            : undefined;
                          const showCategorize = !!(item.txId && categories && onCategorize);
                          const showSendToBiz = !!(item.txId && businessCategories && onSendToBusiness);
                          return (
                            <div key={j} className="flex items-start gap-2 px-3 py-2 hover:bg-card transition-colors">
                              {href ? (
                                <Link href={href} className="min-w-0 flex-1">
                                  <p className="text-xs font-medium text-foreground wrap-anywhere">
                                    {item.label}
                                  </p>
                                  {item.date && (
                                    <p className="text-[10px] text-faint">{item.date}</p>
                                  )}
                                </Link>
                              ) : (
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-medium text-foreground wrap-anywhere">
                                    {item.label}
                                  </p>
                                  {item.date && (
                                    <p className="text-[10px] text-faint">{item.date}</p>
                                  )}
                                </div>
                              )}
                              {showSendToBiz && (
                                <button
                                  type="button"
                                  onClick={() => setBizTxId(item.txId!)}
                                  aria-label="Send to business and categorize"
                                  className="shrink-0 px-2 py-0.5 text-[10px] font-semibold rounded-full border border-emerald-400/50 text-emerald-700 hover:bg-emerald-400/10 active:bg-emerald-400/20 transition-colors whitespace-nowrap"
                                >
                                  → Biz
                                </button>
                              )}
                              {showCategorize && (
                                <button
                                  type="button"
                                  onClick={() => setActiveTxId(item.txId!)}
                                  className="shrink-0 px-2 py-0.5 text-[10px] font-semibold rounded-full border border-blue-400/50 text-blue-700 hover:bg-blue-400/10 active:bg-blue-400/20 transition-colors whitespace-nowrap"
                                >
                                  Categorize
                                </button>
                              )}
                              <p
                                className={`text-xs font-semibold tabular-nums shrink-0 ${
                                  item.positive ? "text-pos" : "text-foreground"
                                }`}
                              >
                                {item.neutral ? "" : item.positive ? "+" : "−"}
                                {item.amount}
                              </p>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
