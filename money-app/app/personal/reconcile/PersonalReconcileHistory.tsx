"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { ACCOUNT_SECTIONS, type AccountCategory } from "@/lib/account-category";

type Recon = {
  id: string;
  account: string;
  statement_end_date: string;
  statement_balance: number;
  cleared_balance: number;
  status: string;
  method: string;
  completed_at: string | null;
};

type SortKey = "name" | "date";
type SortDir = "asc" | "desc";

function fmt2(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function fmtDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return `${MONTHS[m - 1]} ${day}, ${y}`;
}

function SortBtn({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-0.5 font-medium transition-colors ${active ? "text-accent" : "text-muted hover:text-foreground"}`}
    >
      {label}
      <span className="text-[10px] ml-0.5">
        {active ? (dir === "asc" ? "↑" : "↓") : <span className="text-faint">↕</span>}
      </span>
    </button>
  );
}

export function PersonalReconcileHistory({
  recons,
  nameToLabel = {},
  nameToCategory = {},
}: {
  recons: Recon[];
  nameToLabel?: Record<string, string>;
  nameToCategory?: Record<string, AccountCategory>;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [collapsedSections, setCollapsedSections] = useState<Set<AccountCategory>>(new Set());

  function toggleSection(cat: AccountCategory) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "date" ? "desc" : "asc");
    }
  }

  function toggleCollapse(account: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(account)) next.delete(account);
      else next.add(account);
      return next;
    });
  }

  const groups = useMemo(() => {
    // Group by the current canonical label (not the raw stored account) so the
    // History headers match the Account Reconciliation Status grid exactly, and
    // renaming an account instantly updates both lists.
    const map = new Map<string, Recon[]>();
    for (const r of recons) {
      const label = nameToLabel[r.account] ?? r.account;
      if (!map.has(label)) map.set(label, []);
      map.get(label)!.push(r);
    }
    for (const rows of map.values()) {
      rows.sort((a, b) => b.statement_end_date.localeCompare(a.statement_end_date));
    }
    const entries = Array.from(map.entries());
    entries.sort(([nameA, rowsA], [nameB, rowsB]) => {
      if (sortKey === "name") {
        const cmp = nameA.localeCompare(nameB);
        return sortDir === "asc" ? cmp : -cmp;
      }
      const latestA = rowsA[0]?.statement_end_date ?? "";
      const latestB = rowsB[0]?.statement_end_date ?? "";
      const cmp = latestA.localeCompare(latestB);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return entries;
  }, [recons, sortKey, sortDir, nameToLabel]);

  // Bucket the already-sorted groups into the four sections. Order within each
  // section is preserved from `groups`, so the Sort toggle still applies inside
  // a section (defaults to alphabetical by name).
  const sections = useMemo(() => {
    const byCat = new Map<AccountCategory, [string, Recon[]][]>();
    for (const entry of groups) {
      const [, rows] = entry;
      const cat = nameToCategory[rows[0]?.account ?? ""] ?? "other";
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat)!.push(entry);
    }
    return ACCOUNT_SECTIONS.map((s) => ({ ...s, entries: byCat.get(s.key) ?? [] })).filter(
      (s) => s.entries.length > 0,
    );
  }, [groups, nameToCategory]);

  const allCollapsed = sections.length > 0 && sections.every((s) => collapsedSections.has(s.key));

  function toggleAllSections() {
    setCollapsedSections(allCollapsed ? new Set() : new Set(sections.map((s) => s.key)));
  }

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 bg-surface border-b border-border flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-sm font-semibold text-foreground">History ({recons.length})</h2>
        <div className="flex items-center gap-2 text-xs">
          {sections.length > 0 && (
            <>
              <button
                onClick={toggleAllSections}
                className="font-medium text-muted hover:text-foreground transition-colors"
              >
                {allCollapsed ? "Expand all" : "Collapse all"}
              </button>
              <span className="text-border">·</span>
            </>
          )}
          <span className="text-faint">Sort:</span>
          <SortBtn label="Name" active={sortKey === "name"} dir={sortDir} onClick={() => toggleSort("name")} />
          <span className="text-border">·</span>
          <SortBtn label="Date" active={sortKey === "date"} dir={sortDir} onClick={() => toggleSort("date")} />
        </div>
      </div>

      {recons.length === 0 && (
        <div className="px-4 py-8 text-center text-faint text-sm">
          No reconciliations yet. Start one above.
        </div>
      )}

      <div className="divide-y divide-border">
        {sections.map((section) => {
          const sectionCollapsed = collapsedSections.has(section.key);
          return (
            <div key={section.key}>
              {/* Section header (Banking / Credit Cards / Loans / Other) */}
              <button
                onClick={() => toggleSection(section.key)}
                className="w-full flex items-center gap-2 px-4 py-2.5 bg-surface hover:bg-border/40 transition-colors"
                aria-expanded={!sectionCollapsed}
              >
                <span className="text-muted text-xs w-3 flex-shrink-0">{sectionCollapsed ? "▸" : "▾"}</span>
                <span className="font-semibold text-foreground text-xs uppercase tracking-wider">{section.label}</span>
                <span className="text-xs text-faint flex-shrink-0">
                  {section.entries.length} account{section.entries.length !== 1 ? "s" : ""}
                </span>
              </button>

              {!sectionCollapsed && (
                <div className="divide-y divide-border">
                  {section.entries.map(([account, rows]) => {
                    const isCollapsed = collapsed.has(account);
                    const inProgressCount = rows.filter((r) => r.status !== "complete").length;
                    const latestDate = rows[0]?.statement_end_date;

                    return (
                      <div key={account}>
                        <div className="flex items-center gap-2 pl-8 pr-4 py-2.5 bg-surface/50">
                          <button
                            onClick={() => toggleCollapse(account)}
                            className="w-5 h-5 flex-shrink-0 flex items-center justify-center rounded border border-border text-muted hover:text-foreground hover:border-accent transition-colors text-xs font-bold leading-none"
                            aria-label={isCollapsed ? "Expand" : "Collapse"}
                          >
                            {isCollapsed ? "+" : "−"}
                          </button>
                          <span className="font-semibold text-foreground text-sm flex-1 truncate">{account}</span>
                          <span className="text-xs text-faint flex-shrink-0">
                            {rows.length} statement{rows.length !== 1 ? "s" : ""}
                          </span>
                          {latestDate && (
                            <span className="hidden sm:inline text-xs text-muted tabular-nums flex-shrink-0">{fmtDate(latestDate)}</span>
                          )}
                          {inProgressCount > 0 && (
                            <span className="inline-block px-2 py-0.5 rounded-md bg-warn/10 text-warn text-xs font-semibold flex-shrink-0">
                              {inProgressCount} in progress
                            </span>
                          )}
                        </div>

                        {!isCollapsed && (
                          <div className="overflow-x-auto no-scrollbar">
                            <table className="w-full min-w-[520px] text-sm">
                              <thead className="text-[10px] uppercase tracking-wider text-faint bg-surface/30">
                                <tr>
                                  <th className="text-left px-4 sm:px-10 py-1.5 font-semibold whitespace-nowrap">Statement date</th>
                                  <th className="text-right px-4 py-1.5 font-semibold whitespace-nowrap">Statement balance</th>
                                  <th className="text-right px-4 py-1.5 font-semibold whitespace-nowrap">Reconciled</th>
                                  <th className="text-left px-4 py-1.5 font-semibold whitespace-nowrap">Status</th>
                                  <th className="text-right px-4 py-1.5"></th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border">
                                {rows.map((r) => (
                                  <tr key={r.id} className="hover:bg-surface">
                                    <td className="px-4 sm:px-10 py-2 text-muted tabular-nums whitespace-nowrap">{fmtDate(r.statement_end_date)}</td>
                                    <td className="px-4 py-2 text-right tabular-nums text-foreground whitespace-nowrap">
                                      ${fmt2(r.statement_balance)}
                                    </td>
                                    <td className="px-4 py-2 text-right tabular-nums text-foreground whitespace-nowrap">
                                      {r.status === "complete" ? `$${fmt2(r.cleared_balance)}` : "—"}
                                    </td>
                                    <td className="px-4 py-2">
                                      {r.status === "complete" ? (
                                        r.method === "auto" ? (
                                          <span
                                            className="inline-flex items-center gap-1 text-pos text-xs font-semibold whitespace-nowrap"
                                            title="Reconciled for you by Claude against the real statement — worth a spot-check."
                                          >
                                            ✓ Reconciled (auto)
                                          </span>
                                        ) : (
                                        <span className="inline-block px-2 py-0.5 rounded-md bg-pos/10 text-pos text-xs font-semibold whitespace-nowrap">
                                          ✓ Complete
                                        </span>
                                        )
                                      ) : (
                                        <span className="inline-block px-2 py-0.5 rounded-md bg-warn/10 text-warn text-xs font-semibold whitespace-nowrap">
                                          In progress
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                      <Link
                                        href={`/personal/reconcile/${r.id}`}
                                        className="text-xs font-medium text-accent hover:text-accent"
                                      >
                                        Open
                                      </Link>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
