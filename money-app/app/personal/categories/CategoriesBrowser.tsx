"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fmtMoney2 } from "@/lib/cashflow";
import { PeriodPicker } from "@/components/PeriodPicker";
import { HoverCard } from "@/components/HoverCard";
import type { PeriodValue } from "@/lib/period";
import { CategoryPicker } from "../transactions/CategoryPicker";

export type BrowseTx = {
  id: string;
  date: string;
  account: string;
  payee: string;
  category: string;
  amount: number;
  isSplit: boolean;
  isSplitParent: boolean;
};

type Category = { name: string; count: number };

// "Private Loans:Boxing RX Loans:Kinecta" → leaf "Kinecta" + breadcrumb
// "Private Loans › Boxing RX Loans". The leaf is the meaningful part, so show
// it in full and let the (muted) parent trail truncate instead.
function leafOf(path: string): string {
  return path.includes(":") ? path.split(":").pop()!.trim() : path;
}
function parentTrail(path: string): string {
  return path.split(":").slice(0, -1).join(" › ");
}

// "2026-07-10" → "07/10/2026" (MM/DD/YYYY, no timezone shift).
function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
}

// One label/value line inside a hover card.
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted shrink-0">{label}</span>
      <span className="text-right truncate">{children}</span>
    </div>
  );
}

export function CategoriesBrowser({
  categories,
  totalTx,
  selected,
  transactions,
  truncated,
  detailLimit,
  allCategoryNames,
  period,
  from,
  to,
}: {
  categories: Category[];
  totalTx: number;
  selected: string | null;
  transactions: BrowseTx[];
  truncated: boolean;
  detailLimit: number;
  allCategoryNames: string[];
  period: PeriodValue;
  from?: string;
  to?: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, search]);

  const detailTotal = transactions.reduce((s, t) => s + t.amount, 0);

  // Preserve the active period (and custom range) across category navigation.
  function periodParams(): string {
    const p = new URLSearchParams();
    if (period && period !== "all_time") p.set("period", period);
    if (period === "custom") {
      if (from) p.set("from", from);
      if (to) p.set("to", to);
    }
    return p.toString();
  }

  function categoryHref(name: string): string {
    const p = new URLSearchParams(periodParams());
    p.set("cat", name);
    return `/personal/categories?${p.toString()}`;
  }

  function setPeriod(next: PeriodValue) {
    const p = new URLSearchParams();
    if (selected) p.set("cat", selected);
    if (next && next !== "all_time") p.set("period", next);
    // Keep any existing custom range when switching to custom; the native date
    // inputs below refine it.
    if (next === "custom") {
      if (from) p.set("from", from);
      if (to) p.set("to", to);
    }
    router.push(`/personal/categories?${p.toString()}`, { scroll: false });
  }

  function setCustomRange(nextFrom: string, nextTo: string) {
    const p = new URLSearchParams();
    if (selected) p.set("cat", selected);
    p.set("period", "custom");
    if (nextFrom) p.set("from", nextFrom);
    if (nextTo) p.set("to", nextTo);
    router.push(`/personal/categories?${p.toString()}`, { scroll: false });
  }

  // A native <input type="date"> left-pads the year segment while you type, so
  // mid-typing "2026" the value briefly reads "0002-07-05". Committing that as
  // a range bound excludes every real transaction and collapses the page to $0.
  // Only treat a value as a real date once its year is in a sane window.
  function isSaneDate(v: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const yr = Number(v.slice(0, 4));
    return yr >= 2000 && yr <= 2100;
  }
  // The other bound may still hold a half-typed year that was never committed;
  // fall back to the URL value, which is sane by construction.
  function committable(local: string, url: string) {
    return isSaneDate(local) || local === "" ? local : url;
  }

  // The date inputs are driven by local state so half-typed values are never
  // snapped back; the URL is only updated once a value is a real date, or empty
  // (which clears that bound). Resync when the params change from elsewhere.
  const urlFrom = from ?? "";
  const urlTo = to ?? "";
  const [fromDate, setFromDate] = useState(urlFrom);
  const [toDate, setToDate] = useState(urlTo);
  useEffect(() => { setFromDate(urlFrom); }, [urlFrom]);
  useEffect(() => { setToDate(urlTo); }, [urlTo]);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Categories</h1>
          <p className="text-xs sm:text-sm text-muted mt-0.5">
            Browse every category and jump into its transactions — tap a category on the
            left, then edit any transaction on the right.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <PeriodPicker value={period} onChange={setPeriod} />
          {period === "custom" && (
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setFromDate(v);
                  if (isSaneDate(v) || v === "") setCustomRange(v, committable(toDate, urlTo));
                }}
                className="px-2 py-1 text-xs rounded-lg bg-card border border-border focus:outline-none focus:border-accent"
              />
              <span className="text-xs text-faint">–</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setToDate(v);
                  if (isSaneDate(v) || v === "") setCustomRange(committable(fromDate, urlFrom), v);
                }}
                className="px-2 py-1 text-xs rounded-lg bg-card border border-border focus:outline-none focus:border-accent"
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex gap-4">
        {/* ── Category list ─────────────────────────────────────────────── */}
        <aside
          className={`${selected ? "hidden md:flex" : "flex"} flex-col w-full md:w-72 shrink-0 bg-card rounded-xl border border-border overflow-hidden`}
        >
          <div className="p-2 border-b border-border">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search categories…"
              className="w-full px-3 py-2 text-sm rounded-lg bg-surface border border-border focus:outline-none focus:border-accent"
            />
            <p className="text-[11px] text-faint mt-1.5 px-1">
              {categories.length} categories · {totalTx.toLocaleString()} transactions
            </p>
          </div>
          <div className="overflow-y-auto max-h-[calc(100vh-220px)]">
            {filtered.length === 0 && (
              <p className="px-3 py-6 text-sm text-faint text-center">No matches.</p>
            )}
            {filtered.map((c) => {
              const isSel = c.name === selected;
              return (
                <Link
                  key={c.name}
                  href={categoryHref(c.name)}
                  scroll={false}
                  className={`flex items-center justify-between gap-2 px-3 py-2 text-sm border-b border-border/50 transition-colors ${
                    isSel
                      ? "bg-accent/10 text-accent font-semibold"
                      : "text-foreground hover:bg-surface"
                  }`}
                >
                  <span className="min-w-0 flex flex-col">
                    <span className="truncate">{leafOf(c.name)}</span>
                    {c.name.includes(":") && (
                      <span className="truncate text-[11px] text-muted font-normal">
                        {parentTrail(c.name)}
                      </span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] tabular-nums px-1.5 py-0.5 rounded-full ${
                      isSel ? "bg-accent/20 text-accent" : "bg-surface text-muted"
                    }`}
                  >
                    {c.count}
                  </span>
                </Link>
              );
            })}
          </div>
        </aside>

        {/* ── Transactions for selected category ─────────────────────────── */}
        <section
          className={`${selected ? "flex" : "hidden md:flex"} flex-col flex-1 min-w-0 bg-card rounded-xl border border-border overflow-hidden`}
        >
          {!selected ? (
            <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-faint">
              Pick a category to see its transactions.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border">
                <div className="min-w-0">
                  <Link
                    href={`/personal/categories${periodParams() ? `?${periodParams()}` : ""}`}
                    className="md:hidden text-xs text-accent mb-1 inline-flex items-center gap-1"
                  >
                    ← All categories
                  </Link>
                  <h2 className="text-base font-semibold text-foreground truncate">{selected}</h2>
                  <p className="text-[11px] text-muted">
                    {transactions.length}
                    {truncated ? `+ (showing first ${detailLimit})` : ""} transactions ·{" "}
                    <span className={detailTotal >= 0 ? "text-pos" : "text-neg"}>
                      {fmtMoney2(detailTotal)}
                    </span>
                  </p>
                </div>
              </div>

              <div className="overflow-y-auto max-h-[calc(100vh-220px)] divide-y divide-border/60">
                {transactions.length === 0 && (
                  <p className="px-4 py-8 text-sm text-faint text-center">
                    No transactions in this category.
                  </p>
                )}
                {transactions.map((t) => (
                  <HoverCard
                    key={t.id}
                    className="flex items-center gap-3 px-3 sm:px-4 py-2 hover:bg-surface/60 cursor-pointer"
                    onClick={() =>
                      window.open(
                        `/personal/transactions?txId=${t.id}`,
                        "_blank",
                        "noopener",
                      )
                    }
                    card={
                      <div className="space-y-1">
                        <div className="text-sm font-semibold truncate">
                          {t.payee || "—"}
                        </div>
                        <Row label="Amount">
                          <span
                            className={t.amount >= 0 ? "text-pos" : "text-neg"}
                          >
                            {fmtMoney2(t.amount)}
                          </span>
                        </Row>
                        <Row label="Date">{fmtDate(t.date)}</Row>
                        <Row label="Account">{t.account || "—"}</Row>
                        <Row label="Category">{t.category || "Uncategorized"}</Row>
                        {(t.isSplit || t.isSplitParent) && (
                          <Row label="Split">
                            {t.isSplitParent ? "Parent" : "Child"}
                          </Row>
                        )}
                        <div className="mt-2 pt-2 border-t border-border text-[11px] text-accent">
                          Click to open detail in a new tab ↗
                        </div>
                      </div>
                    }
                  >
                    <div className="w-16 shrink-0 text-[11px] text-faint tabular-nums">
                      {fmtDate(t.date)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground truncate">{t.payee || "—"}</p>
                      <div className="text-[11px] text-muted">
                        {t.account && <span className="truncate">{t.account} · </span>}
                        {/* Stop the row's new-tab click when interacting with the picker. */}
                        <span
                          className="inline-block max-w-full align-bottom"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <CategoryPicker
                            id={t.id}
                            category={t.category}
                            categories={allCategoryNames}
                            amount={t.amount}
                            account={t.account}
                            isSplit={t.isSplit}
                            isSplitParent={t.isSplitParent}
                          />
                        </span>
                      </div>
                    </div>
                    <div
                      className={`shrink-0 text-sm font-semibold tabular-nums ${
                        t.amount >= 0 ? "text-pos" : "text-foreground"
                      }`}
                    >
                      {fmtMoney2(t.amount)}
                    </div>
                  </HoverCard>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
