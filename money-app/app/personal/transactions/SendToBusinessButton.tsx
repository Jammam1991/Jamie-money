"use client";

import { useState, useRef, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  getBusinessCategoryHints,
  sendPersonalToBusiness,
  undoSendPersonalToBusiness,
  type BusinessCategoryOpt,
} from "./actions";

const CLASS_LABELS: Record<string, string> = {
  income: "Income",
  other_income: "Other Income",
  cogs: "Cost of Goods Sold",
  expense: "Expense",
  other_expense: "Other Expense",
  asset: "Bank & Credit Cards",
  liability: "Liabilities",
  equity: "Equity",
};
const CLASS_ORDER = ["income", "other_income", "cogs", "expense", "other_expense", "asset", "liability", "equity"];

function leafOf(path: string): string {
  return path.includes(":") ? path.split(":").pop()!.trim() : path;
}

function fmt(n: number) {
  return Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface Props {
  txId: string;
  amount: number;
  categories: BusinessCategoryOpt[];
  alreadySent: boolean;
  sentCategory?: string | null;
  /**
   * Fires after a send or an undo. `applied` is what the server just wrote to
   * the personal row (absent when an undo had nothing to restore), so a caller
   * holding its own copy of the row's fields can adopt it.
   */
  onSent?: (applied?: { category: string | null; reviewed: boolean }) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SendToBusinessButton({ txId, amount, categories, alreadySent, sentCategory, onSent, open, onOpenChange }: Props) {
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [blockedId, setBlockedId] = useState<string | null>(null);
  const [done, setDone] = useState(alreadySent);
  const [hints, setHints] = useState<{ top: string[]; suggested: string | null; suggestedReason: string | null }>(
    { top: [], suggested: null, suggestedReason: null },
  );
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Guards a second send while the first is still in flight — `isPending`
  // doesn't flip until React flushes the transition, which is too late.
  const busyRef = useRef(false);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    // The picker opens at the very bottom of the transaction modal, where the
    // footer clips it. Bring it into view before anything else.
    panelRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    // Auto-focus is a nicety on a desktop keyboard, but on a phone it throws
    // up the on-screen keyboard, which covers the very list Chris is trying to
    // pick from. Only focus when there's a real keyboard.
    if (!window.matchMedia("(pointer: coarse)").matches) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
    let cancelled = false;
    getBusinessCategoryHints(txId).then((h) => {
      if (!cancelled) setHints(h);
    });
    return () => {
      cancelled = true;
    };
  }, [open, txId]);

  const isRefund = amount > 0;

  const filtered = categories.filter((a) => {
    if (!search) return true;
    const lower = search.toLowerCase();
    return a.path.toLowerCase().includes(lower) || leafOf(a.path).toLowerCase().includes(lower);
  });

  const byId = new Map(categories.map((a) => [a.id, a]));
  const suggested = hints.suggested ? byId.get(hints.suggested) ?? null : null;
  const topUsed = hints.top
    .map((id) => byId.get(id))
    .filter((a): a is BusinessCategoryOpt => !!a && a.id !== hints.suggested)
    .slice(0, 5);

  function pick(categoryAccountId: string, allowDuplicate = false) {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBlockedId(null);
    startTransition(async () => {
      try {
        const res = await sendPersonalToBusiness(txId, categoryAccountId, { allowDuplicate });
        if (res.error) {
          setError(res.error);
          // The books already hold a same-day, same-amount charge. Chris can
          // still override — same-day repeat charges are real.
          if (res.duplicateWarning) setBlockedId(categoryAccountId);
          return;
        }
        setDone(true);
        onOpenChange(false);
        router.refresh();
        onSent?.({ category: res.category ?? null, reviewed: true });
      } finally {
        busyRef.current = false;
      }
    });
  }

  function undo() {
    if (isPending) return;
    setError(null);
    startTransition(async () => {
      const res = await undoSendPersonalToBusiness(txId);
      if (res.error) {
        setError(res.error);
        return;
      }
      setDone(false);
      router.refresh();
      onSent?.(res.category === undefined ? undefined : { category: res.category, reviewed: false });
    });
  }

  if (!open) {
    return null;
  }

  return (
    <div ref={panelRef} className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 space-y-2">
      {done && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/30 -mx-3 -mt-3 px-3 py-2 mb-2">
          <svg className="w-4 h-4 text-blue-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="text-xs font-semibold text-blue-700 flex-1">
            Sent to business{sentCategory ? ` — ${leafOf(sentCategory)}` : ""} — booked to the P&L, offset to Due to Chris.
          </span>
          <button
            type="button"
            onClick={undo}
            disabled={isPending}
            className="shrink-0 text-xs font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-700 disabled:opacity-50"
          >
            {isPending ? "Undoing…" : "Undo"}
          </button>
        </div>
      )}
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-foreground">
          Pick a business category for {isRefund ? "this refund" : "this"} ${fmt(amount)}
        </p>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="text-faint hover:text-muted"
          aria-label="Cancel"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <p className="text-[11px] text-muted leading-snug">
        Stays on your personal card, re-tagged <span className="font-semibold">Boxing RX:…</span>.
        On the business side it books{" "}
        {isRefund ? "Dr Due to Chris / Cr the category" : "Dr the category / Cr Due to Chris"} so the
        business owes you back.
      </p>

      {/* Shortcuts — only while the list is unfiltered, so they never compete
          with what Chris is actively typing. */}
      {!search && (suggested || topUsed.length > 0) && (
        <div className="space-y-2">
          {suggested && (
            <div>
              <p className="text-[10px] font-semibold text-faint uppercase tracking-wide mb-1">Best guess</p>
              <button
                type="button"
                onPointerDown={(e) => { e.preventDefault(); pick(suggested.id); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(suggested.id); } }}
                disabled={isPending}
                className="w-full text-left px-3 py-2 rounded-lg border border-blue-400/50 bg-blue-500/10 hover:bg-blue-500/20 active:bg-blue-500/25 transition-colors disabled:opacity-50"
              >
                <span className="block text-sm font-semibold text-foreground">{leafOf(suggested.path)}</span>
                {hints.suggestedReason && (
                  <span className="block text-[10px] text-blue-700 mt-0.5">{hints.suggestedReason}</span>
                )}
              </button>
            </div>
          )}
          {topUsed.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold text-faint uppercase tracking-wide mb-1">Most used</p>
              <div className="flex flex-wrap gap-1.5">
                {topUsed.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onPointerDown={(e) => { e.preventDefault(); pick(a.id); }}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(a.id); } }}
                    disabled={isPending}
                    title={a.path}
                    className="px-2.5 py-1.5 rounded-full text-xs font-medium border border-border bg-card text-foreground hover:bg-blue-500/10 active:bg-blue-500/20 transition-colors disabled:opacity-50"
                  >
                    {leafOf(a.path)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <input
        ref={inputRef}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onOpenChange(false);
          if (e.key === "Enter" && filtered.length > 0) pick(filtered[0].id);
        }}
        placeholder="Search categories… (e.g. Supplies, Software, Rent)"
        className="w-full text-sm px-3 py-2 rounded-lg border border-border bg-card text-foreground focus:outline-none focus:border-blue-500"
        disabled={isPending}
      />

      {/* Status sits ABOVE the list: the picker lives at the bottom of the
          transaction modal, so anything below the list scrolls out of sight
          and a failed send looked like nothing happened at all. */}
      {isPending && <p className="text-xs text-blue-700">Sending…</p>}
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 space-y-2">
          <p className="text-xs text-rose-700 leading-snug">{error}</p>
          {blockedId && (
            <button
              type="button"
              onClick={() => pick(blockedId, true)}
              disabled={isPending}
              className="text-xs font-semibold text-rose-700 underline underline-offset-2 disabled:opacity-50"
            >
              Send anyway — it&apos;s a separate charge
            </button>
          )}
        </div>
      )}

      <div className="max-h-[260px] overflow-y-auto overscroll-contain rounded-lg border border-border bg-card divide-y divide-border/50">
        {CLASS_ORDER.flatMap((cls) => {
          const group = filtered.filter((a) => a.classification === cls);
          if (!group.length) return [];
          return [
            <div
              key={`hdr-${cls}`}
              className="px-3 pt-2 pb-1 text-[10px] font-semibold text-faint uppercase tracking-wide bg-surface sticky top-0"
            >
              {CLASS_LABELS[cls] ?? cls}
            </div>,
            ...group.map((a) => (
              <button
                key={a.id}
                // Fire on pointerdown, not click. The picker used to auto-focus
                // its search box, so on iOS the tap first blurred the input,
                // closed the keyboard and reflowed the modal — Safari's
                // synthesized click then landed on whatever had moved into that
                // spot, or was dropped. The row highlighted and nothing
                // happened. pointerdown lands before the blur; preventDefault
                // stops the focus shift. Same trick the main category dropdown
                // in TransactionDetailModal uses with onMouseDown.
                type="button"
                onPointerDown={(e) => { e.preventDefault(); pick(a.id); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(a.id); } }}
                disabled={isPending}
                className="block w-full text-left px-3 py-2 text-sm hover:bg-blue-500/10 active:bg-blue-500/20 text-foreground disabled:opacity-50"
              >
                <span className="font-medium">{leafOf(a.path)}</span>
                {a.path.includes(":") && (
                  <span className="text-[10px] text-faint ml-2">{a.path.split(":").slice(0, -1).join(" › ")}</span>
                )}
              </button>
            )),
          ];
        })}
        {filtered.length === 0 && (
          <div className="px-3 py-4 text-xs text-faint text-center">No matching categories.</div>
        )}
      </div>
    </div>
  );
}

interface IconButtonProps {
  alreadySent: boolean;
  onClick: () => void;
  disabled?: boolean;
}

export function SendToBusinessIconButton({ alreadySent, onClick, disabled = false }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={alreadySent ? "Already sent to business" : "Send to business"}
      className={`flex items-center justify-center w-9 h-9 rounded-full transition-colors shrink-0 ${
        alreadySent
          ? "bg-blue-500/15 text-blue-700 hover:bg-blue-500/25"
          : "bg-surface/80 text-muted hover:text-foreground hover:bg-surface"
      } disabled:opacity-50`}
    >
      <span className="text-xs font-bold">→B</span>
    </button>
  );
}
