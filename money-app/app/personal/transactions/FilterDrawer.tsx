"use client";
import { useState } from "react";
import type { Tag } from "./actions";

interface Props {
  activeCount: number;
  view?: string;
  filter?: string;
  collapseSplits: boolean;
  reviewed_f?: string;
  status_f?: string;
  amount_f?: string;
  account?: string;
  tagFilter?: string;
  accounts: string[];
  /** Raw account string -> friendly display name (custom_name). */
  accountNameMap?: Record<string, string>;
  allTags: Tag[];
  categories: string[];
  q?: string;
  sort?: string;
  dir?: string;
  range?: string;
  from?: string;
  to?: string;
  hide?: string;
  month?: string;
  category?: string;
  usageOverride?: string;
}

export function PersonalFilterDrawer({
  activeCount,
  view,
  filter,
  collapseSplits,
  reviewed_f,
  status_f,
  amount_f,
  account,
  tagFilter,
  accounts,
  accountNameMap = {},
  allTags,
  categories,
  q,
  sort,
  dir,
  range,
  from,
  to,
  hide,
  month,
  category,
  usageOverride,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-border bg-card text-sm font-medium text-muted hover:bg-surface transition-colors shrink-0"
      >
        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 6h18M7 12h10M11 18h2" />
        </svg>
        Filters
        {activeCount > 0 && (
          <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-pos text-[10px] font-bold text-black">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <div className="fixed bottom-0 left-0 right-0 lg:left-14 z-[66] bg-card rounded-t-3xl border-t border-border shadow-2xl max-h-[88vh] flex flex-col">
            <div className="flex justify-center pt-3 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-border" />
            </div>
            <div className="flex items-center justify-between px-5 pt-2 pb-3 shrink-0">
              <span className="text-base font-bold text-foreground">Filters</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-surface text-muted text-sm"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto flex-1">
              <form
                method="GET"
                action="/personal/transactions"
                onSubmit={() => setOpen(false)}
              >
                {/* Preserved params */}
                {q && <input type="hidden" name="q" value={q} />}
                {sort && <input type="hidden" name="sort" value={sort} />}
                {dir && <input type="hidden" name="dir" value={dir} />}
                {range && range !== "allTime" && <input type="hidden" name="range" value={range} />}
                {from && <input type="hidden" name="from" value={from} />}
                {to && <input type="hidden" name="to" value={to} />}
                {hide && <input type="hidden" name="hide" value={hide} />}
                {month && <input type="hidden" name="month" value={month} />}
                {usageOverride && <input type="hidden" name="usage" value={usageOverride} />}

                <div className="px-5 space-y-5 pb-4">
                  <Section label="Show">
                    <div className="grid grid-cols-3 gap-2">
                      <PillRadio name="view" value="" current={view ?? ""} label="Included" />
                      <PillRadio name="view" value="excluded" current={view ?? ""} label="Excluded" />
                      <PillRadio name="view" value="all" current={view ?? ""} label="All" />
                    </div>
                  </Section>

                  <Section label="Review">
                    <div className="grid grid-cols-3 gap-2">
                      <PillRadio name="reviewed_f" value="" current={reviewed_f ?? ""} label="All" />
                      <PillRadio name="reviewed_f" value="no" current={reviewed_f ?? ""} label="Unreviewed" />
                      <PillRadio name="reviewed_f" value="yes" current={reviewed_f ?? ""} label="Reviewed" />
                    </div>
                  </Section>

                  <Section label="Type">
                    <div className="grid grid-cols-3 gap-2">
                      <PillRadio name="filter" value="" current={filter ?? ""} label="All" />
                      <PillRadio name="filter" value="transfers" current={filter ?? ""} label="Transfers" />
                      <PillRadio name="filter" value="moved" current={filter ?? ""} label="From Biz" />
                    </div>
                    <div className="mt-2">
                      <label className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-medium cursor-pointer transition-colors ${
                        collapseSplits
                          ? "border-violet-400/50 bg-violet-500/10 text-violet-700"
                          : "border-border bg-card text-muted"
                      }`}>
                        <input
                          type="checkbox"
                          name="splits"
                          value="collapse"
                          defaultChecked={collapseSplits}
                          className="sr-only"
                        />
                        Splits only
                      </label>
                    </div>
                  </Section>

                  <Section label="Status">
                    <div className="grid grid-cols-3 gap-2">
                      <PillRadio name="status_f" value="" current={status_f ?? ""} label="All" />
                      <PillRadio name="status_f" value="pending" current={status_f ?? ""} label="Pending" />
                      <PillRadio name="status_f" value="cleared" current={status_f ?? ""} label="Cleared" />
                    </div>
                  </Section>

                  <Section label="Amount">
                    <div className="grid grid-cols-3 gap-2">
                      <PillRadio name="amount_f" value="" current={amount_f ?? ""} label="All" />
                      <PillRadio name="amount_f" value="pos" current={amount_f ?? ""} label="Credits +" />
                      <PillRadio name="amount_f" value="neg" current={amount_f ?? ""} label="Debits −" />
                    </div>
                  </Section>

                  {accounts.length > 0 && (
                    <Section label="Account">
                      <select
                        name="account"
                        defaultValue={account ?? ""}
                        className="w-full px-3 py-2 rounded-xl border border-border bg-card text-sm text-foreground"
                      >
                        <option value="">All accounts</option>
                        {accounts.map((a) => (
                          <option key={a} value={a}>{accountNameMap[a] ?? a}</option>
                        ))}
                      </select>
                    </Section>
                  )}

                  {categories.length > 0 && (
                    <Section label="Category">
                      <select
                        name="category"
                        defaultValue={category ?? ""}
                        className="w-full px-3 py-2 rounded-xl border border-border bg-card text-sm text-foreground"
                      >
                        <option value="">All categories</option>
                        {categories.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </Section>
                  )}

                  {allTags.length > 0 && (
                    <Section label="Tags">
                      <div className="flex flex-wrap gap-2">
                        <PillRadio name="tag" value="" current={tagFilter ?? ""} label="All" />
                        {allTags.map((t) => (
                          <label
                            key={t.id}
                            className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-medium cursor-pointer transition-colors ${
                              tagFilter === t.id
                                ? "border-pos bg-pos/10 text-pos"
                                : "border-border bg-card text-muted"
                            }`}
                          >
                            <input
                              type="radio"
                              name="tag"
                              value={t.id}
                              defaultChecked={tagFilter === t.id}
                              className="sr-only"
                            />
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
                            {t.name}
                          </label>
                        ))}
                      </div>
                    </Section>
                  )}

                  <div className="h-1" />
                </div>

                <div className="sticky bottom-0 bg-card border-t border-border px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex gap-3 shrink-0">
                  <a
                    href="/personal/transactions"
                    onClick={() => setOpen(false)}
                    className="flex-1 py-3 rounded-2xl border border-border text-center text-sm font-semibold text-muted hover:bg-surface transition-colors"
                  >
                    Clear all
                  </a>
                  <button
                    type="submit"
                    className="flex-1 py-3 rounded-2xl bg-pos text-black text-sm font-bold active:opacity-80 transition-opacity"
                  >
                    Apply
                  </button>
                </div>
              </form>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-faint mb-2">{label}</p>
      {children}
    </div>
  );
}

function PillRadio({ name, value, current, label }: { name: string; value: string; current: string; label: string }) {
  const active = current === value;
  return (
    <label className={`flex items-center justify-center py-2.5 rounded-xl border text-sm font-medium cursor-pointer transition-colors ${
      active
        ? "border-pos bg-pos/10 text-pos"
        : "border-border bg-card text-muted"
    }`}>
      <input type="radio" name={name} value={value} defaultChecked={active} className="sr-only" />
      {label}
    </label>
  );
}
