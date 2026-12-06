"use client";

import { useState, useRef, useEffect, useCallback, useTransition } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { TransactionFilterDrawer } from "@/components/TransactionFilterDrawer";
import { DateFilterBar } from "@/components/DateFilterBar";
import AccountSearchSelect from "@/components/AccountSearchSelect";
import { LastSyncedBadge } from "@/components/LastSyncedBadge";
import SearchInput from "@/components/SearchInput";
import { UndoStackButton } from "@/components/UndoStackButton";
import { MonthGroupControls } from "@/components/MonthGroupContext";
import { SelectMenuItem, BulkSelectHeader } from "./BulkSelectHeader";
import { describeSearchQuery } from "@/lib/search";
import { CashTransactionDialog } from "./AddManualTransactionModal";
import { PersonalReconcileStarter } from "../reconcile/PersonalReconcileStarter";

interface AccountOpt {
  id: string;
  displayName: string;
  type: string | null;
}

interface Props {
  accountOptions: AccountOpt[];
  activeCount: number;
  exportHref: string;
  lastSyncedAt: string | null;
  dataAsOf?: string | null;
  txCount: number;
  periodLabel: string;
  hasMore: boolean;
  backUrl: string | null;
  category: string | undefined;
  basePath: string;
  categories: string[];
  plaidAccounts: { id: string; name: string; label?: string }[];
  reconcilableAccounts: { name: string; label: string }[];
  currentAccount: string | null;
  todayISO: string;
}

// Active-filter pills. 36px tall on phones (the header's other controls are
// 36px too), natural height from sm up. The pill IS the clear button, so at the
// old ~27px it had to be aimed at rather than tapped. min-h-9 is a core
// utility on purpose: an arbitrary min-h-[32px] silently failed to compile in a
// standalone preview and would be just as easy to lose in a future refactor.
const PILL_BASE =
  "flex items-center gap-1 px-2.5 py-1.5 sm:py-1 min-h-9 sm:min-h-0 rounded-full text-xs sm:text-[11px] font-medium transition-colors";
const PILL_CLASS = {
  q: `${PILL_BASE} bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20`,
  category: `${PILL_BASE} bg-sky-500/10 border border-sky-500/30 text-sky-700 hover:bg-sky-500/20`,
  acct: `${PILL_BASE} bg-blue-500/10 border border-blue-400/40 text-blue-700 hover:bg-blue-500/20`,
};

const PRESERVED_PARAMS = [
  "period", "from", "to", "reviewed", "view", "split",
  "flagged", "biz", "conf", "sort", "dir", "flat", "acct", "category", "moved", "mcard",
];

export function PersonalTransactionHeader({
  accountOptions,
  activeCount,
  exportHref,
  lastSyncedAt,
  dataAsOf,
  txCount,
  periodLabel,
  hasMore,
  backUrl,
  category,
  basePath,
  categories,
  plaidAccounts,
  reconcilableAccounts,
  currentAccount,
  todayISO,
}: Props) {
  const sp = useSearchParams();
  const router = useRouter();
  // On Global the search stays on the Global page, which hands `q` to both of
  // its sections; everywhere else it searches this side's own page.
  const pathname = usePathname();
  const searchPath = pathname.startsWith("/global/transactions") ? pathname : basePath;
  const [isPending, startTransition] = useTransition();
  const [pendingSearch, setPendingSearch] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement>(null);

  // While a filter navigation is in flight, reflect the *target* params so the
  // tapped chip highlights instantly instead of waiting for the server round-trip.
  const eff = new URLSearchParams(
    isPending && pendingSearch !== null ? pendingSearch : sp.toString(),
  );

  function makeUrl(overrides: Record<string, string | undefined>) {
    const p = new URLSearchParams(eff.toString());
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined || v === "") {
        p.delete(k);
      } else {
        p.set(k, v);
      }
    }
    p.delete("limit");
    return `${basePath}?${p.toString()}`;
  }

  // Optimistic client navigation: mark the target active immediately, then push.
  // The server still fetches the filtered page, but the UI responds on the tap.
  function navigate(url: string) {
    const qs = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
    setPendingSearch(qs);
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  // When the payee search filter clears, restore the full-list scroll position
  // saved when it was applied (see TxTitleFilter), so the user lands back on the
  // row they were looking at instead of the top. Consumes the value so a later
  // plain visit doesn't jump. Double rAF waits for the restored list to lay out.
  useEffect(() => {
    if (sp.get("q")) return;
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(`txScroll:${basePath}`);
      if (raw !== null) sessionStorage.removeItem(`txScroll:${basePath}`);
    } catch {}
    if (raw === null) return;
    const y = Number(raw);
    if (!Number.isFinite(y)) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => window.scrollTo(0, y));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [sp, basePath]);

  const handleCloseDrawer = useCallback(() => setDrawerOpen(false), []);

  // Compact tappable column header. Same toggle logic as the "Sort By" chips in
  // the filter drawer: default is Date/desc; tapping the active column flips
  // asc↔desc, tapping a new column sorts it desc. `sort=date` and `dir=desc`
  // are the defaults so we drop them from the URL to keep it clean.
  function SortHeader({ col, label, align = "left" }: { col: "date" | "amount" | "payee"; label: string; align?: "left" | "right" }) {
    const isActive = (eff.get("sort") ?? "date") === col;
    const currentDir = eff.get("dir");
    const newDir = isActive ? (currentDir === "asc" ? "desc" : "asc") : "desc";
    return (
      <button
        onClick={() =>
          navigate(
            makeUrl({
              sort: col === "date" ? undefined : col,
              dir: isActive && newDir === "asc" ? "asc" : undefined,
            }),
          )
        }
        className={`inline-flex items-center gap-0.5 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
          align === "right" ? "ml-auto" : ""
        } ${isActive ? "text-foreground" : "text-faint hover:text-muted"}`}
      >
        {label}
        <span className="text-[9px] leading-none w-2 inline-block">
          {isActive ? (currentDir === "asc" ? "▲" : "▼") : ""}
        </span>
      </button>
    );
  }

  useEffect(() => {
    if (!overflowOpen) return;
    function handleClick(e: MouseEvent | TouchEvent) {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    }
    function handleScroll() {
      setOverflowOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("touchstart", handleClick);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("touchstart", handleClick);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [overflowOpen]);

  const currentPeriod = (sp.get("period") ?? "all_time") as any;

  return (
    <>
      <div className="bg-surface relative">
        {isPending && (
          <div className="absolute top-0 left-0 right-0 h-0.5 bg-emerald-500/70 animate-pulse" />
        )}
        {/* The "Transactions" title lives on the date-picker row above
            (page.tsx), so search + actions get the full width here. */}
        {/* Phones: the search field gets its own full-width line and the action
            buttons wrap under it. Inline beside them there is only ~44px of
            usable text room on a 375px screen, and the last button falls off
            the edge. From sm up it is one row again. */}
        <div className="px-3 sm:px-5 pt-3 pb-2 flex flex-wrap sm:flex-nowrap items-center gap-3">
          <form action={searchPath} className="w-full sm:w-auto sm:flex-1 relative">
            {PRESERVED_PARAMS.map((key) => {
              const val = sp.get(key);
              return val ? <input key={key} type="hidden" name={key} value={val} /> : null;
            })}
            <SearchInput
              scope="personal"
              categories={categories}
              basePath={searchPath}
            />
          </form>

          {/* + New Transaction */}
          <button
            onClick={() => setQuickEntryOpen(true)}
            className="w-9 h-9 rounded-lg border border-border bg-card hover:bg-surface flex items-center justify-center transition-colors shrink-0"
            aria-label="New transaction"
          >
            <svg className="w-[18px] h-[18px] text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="10" y1="3" x2="10" y2="17" />
              <line x1="3" y1="10" x2="17" y2="10" />
            </svg>
          </button>

          <button
            onClick={() => setDrawerOpen(true)}
            className="relative flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-card hover:bg-surface transition-colors shrink-0"
            aria-label="Open filters"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              className="text-muted"
            >
              <line x1="2" y1="5" x2="16" y2="5" />
              <circle cx="6" cy="5" r="1.5" fill="currentColor" stroke="none" />
              <line x1="2" y1="9" x2="16" y2="9" />
              <circle cx="12" cy="9" r="1.5" fill="currentColor" stroke="none" />
              <line x1="2" y1="13" x2="16" y2="13" />
              <circle cx="7" cy="13" r="1.5" fill="currentColor" stroke="none" />
            </svg>
            {activeCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] rounded-full bg-emerald-500 text-white text-[9px] font-bold flex items-center justify-center px-0.5">
                {activeCount}
              </span>
            )}
          </button>

          {/* Review-status quick filter: All → Unreviewed → Reviewed → All */}
          <button
            onClick={() => {
              const cur = eff.get("reviewed");
              const next = cur == null ? "false" : cur === "false" ? "true" : undefined;
              navigate(makeUrl({ reviewed: next }));
            }}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
              eff.get("reviewed") === "true"
                ? "border-emerald-500/40 bg-emerald-500/10 text-pos"
                : eff.get("reviewed") === "false"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-800"
                  : "border-border bg-card hover:bg-surface text-muted"
            }`}
            aria-label={
              eff.get("reviewed") === "true"
                ? "Showing reviewed only — tap to show all"
                : eff.get("reviewed") === "false"
                  ? "Showing unreviewed only — tap to show reviewed"
                  : "Filter by review status — tap to show unreviewed"
            }
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="10" cy="10" r="7" />
              {eff.get("reviewed") === "true" && <path d="M6.5 10l2.25 2.25L13.5 7.5" />}
              {eff.get("reviewed") === "false" && (
                <circle cx="10" cy="10" r="2.25" fill="currentColor" stroke="none" />
              )}
            </svg>
          </button>

          <div className="relative shrink-0" ref={overflowRef}>
            <button
              onClick={() => setOverflowOpen((o) => !o)}
              className="w-9 h-9 rounded-lg border border-border bg-card hover:bg-surface flex items-center justify-center transition-colors"
              aria-label="More options"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                className="text-muted"
              >
                <circle cx="9" cy="4" r="1" fill="currentColor" stroke="none" />
                <circle cx="9" cy="9" r="1" fill="currentColor" stroke="none" />
                <circle cx="9" cy="14" r="1" fill="currentColor" stroke="none" />
              </svg>
            </button>

            {overflowOpen && (
              <div className="absolute right-0 top-full mt-1 bg-card border border-border rounded-xl shadow-lg z-30 py-1 min-w-[180px]">
                <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
                  <LastSyncedBadge lastSyncedAt={lastSyncedAt} dataAsOf={dataAsOf} />
                  <button
                    type="button"
                    onClick={() => setOverflowOpen(false)}
                    className="shrink-0 w-5 h-5 flex items-center justify-center rounded-md text-faint hover:text-foreground hover:bg-surface transition-colors"
                    aria-label="Close menu"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <SelectMenuItem onChosen={() => setOverflowOpen(false)} />
                <button
                  onClick={() => {
                    setOverflowOpen(false);
                    navigate(makeUrl({ reviewed: eff.get("reviewed") === "false" ? undefined : "false" }));
                  }}
                  className={`w-full text-left flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                    eff.get("reviewed") === "false"
                      ? "bg-emerald-500/10 text-pos"
                      : "text-foreground hover:bg-surface"
                  }`}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="shrink-0"
                  >
                    <circle cx="7" cy="7" r="5.5" />
                    {eff.get("reviewed") === "false" && <path d="M4.5 7l1.75 1.75L9.5 5.5" />}
                  </svg>
                  Unreviewed
                </button>
                <a
                  href={exportHref}
                  className="flex items-center gap-2 px-3 py-2.5 text-sm text-foreground hover:bg-surface transition-colors"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-muted shrink-0"
                  >
                    <path d="M7 1v8M4 6l3 3 3-3" />
                    <path d="M1 11h12v2H1z" />
                  </svg>
                  CSV Export
                </a>
                <div className="px-3 py-2.5 border-t border-border">
                  <PersonalReconcileStarter
                    accounts={reconcilableAccounts}
                    currentAccount={currentAccount}
                    todayISO={todayISO}
                  />
                </div>
                <div className="px-3 py-2 border-t border-border">
                  <UndoStackButton />
                </div>
                <span className="px-3 py-2 text-[10px] text-faint tabular-nums block">
                  {txCount.toLocaleString()}{hasMore ? "+" : ""} txs · {periodLabel}
                </span>
              </div>
            )}
          </div>
        </div>

        {backUrl && (
          <div className="px-3 sm:px-5 pb-1">
            <Link href={backUrl} className="text-xs text-pos hover:text-pos/80 transition-colors">
              ← Back
            </Link>
          </div>
        )}

        {/* Active-filter pills.
            Read from `eff`, not `sp`: `eff` is the optimistic view of the
            params, so a tapped pill disappears on the tap instead of sitting
            there until the server has re-rendered the (heavy) list. That round
            trip is what read as "the ✕ is delayed" — the tap always landed.
            The whole pill is the clear button, and it is 36px tall on phones —
            the same height as the search field and the icon buttons — so it can
            be hit with a thumb instead of aimed at. */}
        {(eff.get("q") || eff.get("category") || eff.get("acct")) && (
          <div className="px-3 sm:px-5 pb-2 flex items-center gap-1.5 flex-wrap">
            {eff.get("q") && (
              <button
                type="button"
                onClick={() => navigate(makeUrl({ q: undefined }))}
                className={PILL_CLASS.q}
                aria-label={`Clear search filter: ${describeSearchQuery(eff.get("q") ?? "")}`}
              >
                <span className="opacity-70">Search:</span>
                {/* What the filter DOES, not the keystrokes that produced it —
                    picking "$100.00 – $100.99" used to leave a pill reading
                    "100", which looks identical to the exact-amount reading. */}
                <span className="max-w-[220px] truncate">
                  {describeSearchQuery(eff.get("q") ?? "")}
                </span>
                <span className="text-xs leading-none opacity-70 shrink-0">✕</span>
              </button>
            )}
            {eff.get("category") && (
              <button
                type="button"
                onClick={() => navigate(makeUrl({ category: undefined }))}
                className={PILL_CLASS.category}
                aria-label={`Clear category filter: ${eff.get("category")}`}
              >
                <span className="opacity-70">Category:</span>
                <span className="max-w-[200px] truncate">{eff.get("category")}</span>
                <span className="text-xs leading-none opacity-70 shrink-0">✕</span>
              </button>
            )}
            {eff.get("acct") && (
              // Previously missing, which left an empty padded strip whenever an
              // account drilldown was the only active filter.
              <button
                type="button"
                onClick={() => navigate(makeUrl({ acct: undefined }))}
                className={PILL_CLASS.acct}
                aria-label="Clear account filter"
              >
                <span className="opacity-70">Account:</span>
                <span className="max-w-[160px] truncate">
                  {accountOptions.find((a) => a.id === eff.get("acct"))?.displayName ??
                    "Selected"}
                </span>
                <span className="text-xs leading-none opacity-70 shrink-0">✕</span>
              </button>
            )}
          </div>
        )}

        {/* Sortable column headers — compact, part of the sticky area so they
            stay pinned while the list scrolls. px-4 lines the labels up with
            the row content below. */}
        <div className="px-4 py-1.5 flex items-center gap-4 border-t border-border bg-surface">
          <BulkSelectHeader />
          <SortHeader col="date" label="Date" />
          <SortHeader col="payee" label="Payee" />
          <SortHeader col="amount" label="Amount" align="right" />
        </div>
      </div>

      {/* New Transaction modal. CashTransactionDialog portals itself to
          <body> with its own backdrop — wrapping it in a second portal +
          backdrop stacked that dark layer ON TOP of the form (same z-70,
          later in the DOM), greying it out and swallowing every tap. */}
      <CashTransactionDialog
        open={quickEntryOpen}
        onClose={() => setQuickEntryOpen(false)}
        categories={categories}
        accountSuggestions={plaidAccounts.map((a) => a.name)}
        plaidAccounts={plaidAccounts}
      />


      <TransactionFilterDrawer
        open={drawerOpen}
        onClose={handleCloseDrawer}
        resetHref={`${basePath}?period=all_time`}
      >
        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Date Range</h3>
          <DateFilterBar defaultPeriod={currentPeriod} />
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Sort By</h3>
          <div className="flex gap-2 flex-wrap">
            {(
              [
                ["date", "Date"],
                ["amount", "Amount"],
                ["payee", "Payee"],
              ] as const
            ).map(([col, label]) => {
              const isActive = (eff.get("sort") ?? "date") === col;
              const currentDir = eff.get("dir");
              const newDir = isActive ? (currentDir === "asc" ? "desc" : "asc") : "desc";
              return (
                <button
                  key={col}
                  onClick={() =>
                    navigate(
                      makeUrl({
                        sort: col === "date" ? undefined : col,
                        dir: isActive && newDir === "asc" ? "asc" : undefined,
                      }),
                    )
                  }
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    isActive
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "border-border bg-card text-muted hover:bg-surface"
                  }`}
                >
                  {label}
                  {isActive ? (eff.get("dir") === "asc" ? " ↑" : " ↓") : ""}
                </button>
              );
            })}
          </div>
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Show Transactions</h3>
          <div className="flex gap-2 flex-wrap">
            {[
              { label: "All", view: "" },
              { label: "Included", view: "included" },
              { label: "Excluded", view: "excluded" },
            ].map(({ label, view }) => {
              const current = eff.get("view") ?? "";
              const isActive = current === view;
              const cls = isActive
                ? view === "excluded"
                  ? "bg-rose-600 border-rose-600 text-white"
                  : "bg-emerald-600 border-emerald-600 text-white"
                : "border-border bg-card text-muted hover:bg-surface";
              return (
                <button
                  key={label}
                  onClick={() => navigate(makeUrl({ view: view || undefined }))}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${cls}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Status</h3>
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => navigate(makeUrl({ reviewed: eff.get("reviewed") === "false" ? undefined : "false" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("reviewed") === "false"
                  ? "bg-amber-500/20 border-amber-500/40 text-amber-800"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Unreviewed
            </button>
            <button
              onClick={() => navigate(makeUrl({ flagged: eff.get("flagged") === "1" ? undefined : "1" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("flagged") === "1"
                  ? "bg-amber-500/20 border-amber-500/40 text-amber-800"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Flagged
            </button>
            <button
              onClick={() => navigate(makeUrl({ biz: eff.get("biz") === "1" ? undefined : "1" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("biz") === "1"
                  ? "bg-indigo-500/20 border-indigo-500/40 text-indigo-700"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Business related
            </button>
            <button
              onClick={() => navigate(makeUrl({ split: eff.get("split") === "1" ? undefined : "1" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("split") === "1"
                  ? "bg-violet-500/20 border-violet-400/40 text-violet-700"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Split only
            </button>
            <button
              onClick={() => navigate(makeUrl({ moved: eff.get("moved") === "1" ? undefined : "1" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("moved") === "1"
                  ? "bg-sky-500/20 border-sky-500/40 text-sky-700"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              From Business
            </button>
          </div>
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Confidence</h3>
          <div className="flex gap-2 flex-wrap">
            {(
              [
                ["", "All"],
                ["high", "High"],
                ["medium", "Medium"],
                ["low", "Low"],
              ] as const
            ).map(([val, label]) => {
              const isActive = (eff.get("conf") ?? "") === val;
              const dotColor =
                val === "high"
                  ? "bg-emerald-400"
                  : val === "medium"
                  ? "bg-amber-400"
                  : val === "low"
                  ? "bg-rose-400"
                  : "";
              return (
                <button
                  key={val}
                  onClick={() => navigate(makeUrl({ conf: val || undefined }))}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    isActive
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "border-border bg-card text-muted hover:bg-surface"
                  }`}
                >
                  {val && <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />}
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Account</h3>
          <AccountSearchSelect
            options={accountOptions.map((a) => ({
              value: a.id,
              label: a.displayName,
              type: a.type,
            }))}
            selectedValue={sp.get("acct") ?? ""}
            paramName="acct"
            bankTypes={["depository"]}
            cardTypes={["credit"]}
          />
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">Category</h3>
          <select
            onChange={(e) => navigate(makeUrl({ category: e.target.value || undefined }))}
            value={eff.get("category") ?? ""}
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-card text-sm text-foreground hover:bg-surface transition-colors cursor-pointer"
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </section>

        <section className="px-5 py-4 border-b border-border">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-faint mb-3">View</h3>
          <div className="flex gap-2 items-center flex-wrap">
            <button
              onClick={() => navigate(makeUrl({ flat: undefined }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("flat") !== "0"
                  ? "bg-emerald-600 border-emerald-600 text-white"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Flat list
            </button>
            <button
              onClick={() => navigate(makeUrl({ flat: "0" }))}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                eff.get("flat") === "0"
                  ? "bg-emerald-600 border-emerald-600 text-white"
                  : "border-border bg-card text-muted hover:bg-surface"
              }`}
            >
              Grouped by month
            </button>
            {eff.get("flat") === "0" && <MonthGroupControls small />}
          </div>
        </section>

        <div className="h-8" />
      </TransactionFilterDrawer>
    </>
  );
}
