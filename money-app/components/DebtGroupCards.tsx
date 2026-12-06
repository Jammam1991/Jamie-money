"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import { isRealEstateDebt, isSpendingDebt, type DebtAccount } from "@/lib/debt";
import type { RolledInCarDebt } from "@/lib/rolled-in-car-debt";
import { isHelocAccount } from "@/lib/heloc";
import type { Person } from "@/lib/person";
import { todayLocalISO } from "@/lib/date-utils";

function isPersonalBusinessUse(a: DebtAccount): boolean {
  return a.scope !== "business" && a.section === "Personal Loans (Business Use)";
}

/** Borrowing against a home (the Beacon HELOC) — its own card, not a mortgage
 *  and not unsecured, whichever of the two types it was saved as. */
function isHomeEquity(a: DebtAccount): boolean {
  return (a.type === "mortgage" || a.type === "line_of_credit") && isHelocAccount(a.name);
}

export function weightedAvgApr(accounts: DebtAccount[]): number {
  const total = accounts.reduce((s, a) => s + a.balance, 0);
  if (total === 0) return 0;
  return accounts.reduce((s, a) => s + a.interest_rate * a.balance, 0) / total;
}

export function monthlyInterest(accounts: DebtAccount[]): number {
  const today = todayLocalISO();
  return accounts.reduce((s, a) => {
    const rate =
      a.intro_rate !== null && a.intro_rate_expires && a.intro_rate_expires >= today
        ? a.intro_rate
        : a.interest_rate;
    return s + (a.balance * (rate / 100)) / 12;
  }, 0);
}

const fmtMoney = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);

const fmtApr = (n: number) => n.toFixed(2) + "%";

// ── Sortable table headers ──
// Tap a column header: numbers sort high → low first, text A → Z first;
// tap the same header again to flip the direction.
type SortDir = "desc" | "asc";
type SortState = { key: string; dir: SortDir };

function useTableSort(defaultSort: SortState) {
  const [sort, setSort] = useState<SortState>(defaultSort);
  const onSort = (key: string, text = false) =>
    setSort((cur) =>
      cur.key === key
        ? { key, dir: cur.dir === "desc" ? "asc" : "desc" }
        : { key, dir: text ? "asc" : "desc" },
    );
  const reset = () => setSort(defaultSort);
  return { sort, onSort, reset, setSort };
}

function applySort<T>(
  rows: T[],
  sort: SortState,
  getters: Record<string, (r: T) => number | string>,
): T[] {
  const get = getters[sort.key];
  if (!get) return rows;
  const mul = sort.dir === "desc" ? -1 : 1;
  return rows.slice().sort((a, b) => {
    const x = get(a);
    const y = get(b);
    const c =
      typeof x === "string" || typeof y === "string"
        ? String(x).localeCompare(String(y), undefined, { sensitivity: "base", numeric: true })
        : x - y;
    return c * mul;
  });
}

function SortTh({
  label,
  sortKey,
  sort,
  onSort,
  text = false,
  className = "",
}: {
  label: string;
  sortKey: string;
  sort: SortState;
  onSort: (key: string, text?: boolean) => void;
  text?: boolean;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <th
      aria-sort={active ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}
      className={`py-2 ${text ? "text-left" : "text-right"} text-[10px] font-bold uppercase tracking-widest ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey, text)}
        className={`uppercase tracking-widest font-bold ${text ? "text-left" : "text-right"} ${
          active ? "text-foreground" : "text-faint hover:text-muted"
        } focus:outline-none focus-visible:underline`}
      >
        {label}
        <span className={`ml-0.5 ${active ? "" : "opacity-0"}`} aria-hidden>
          {active && sort.dir === "asc" ? "↑" : "↓"}
        </span>
      </button>
    </th>
  );
}

/** APR shown/used for an account today — the promo rate while it's active. */
function currentRate(a: DebtAccount, today: string): number {
  return a.intro_rate !== null && a.intro_rate_expires && a.intro_rate_expires >= today
    ? a.intro_rate
    : a.interest_rate;
}

type NestedGroupDef = { label: string; filter: (a: DebtAccount) => boolean };

const GROUPS: {
  key: string;
  label: string;
  filter: (a: DebtAccount) => boolean;
  color: string;
  hiddenFor?: Person[];
  /** Optional subtitle shown under the group's account count. */
  subtitle?: string;
  /** Split this group's rows into labelled sub-sections instead of one flat list. */
  nestedGroups?: NestedGroupDef[];
}[] = [
  {
    key: "credit_card",
    label: "Personal Credit Cards",
    filter: (a: DebtAccount) =>
      a.type === "credit_card" && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-rose-600",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "personal_loan",
    label: "Personal Unsecured Loans",
    filter: (a: DebtAccount) =>
      (a.type === "personal_loan" || a.type === "line_of_credit") &&
      !isHomeEquity(a) &&
      a.scope !== "business" &&
      !isPersonalBusinessUse(a),
    color: "bg-violet-600",
    hiddenFor: ["lennon"],
  },
  {
    key: "auto_loan",
    label: "Auto Loans",
    filter: (a: DebtAccount) =>
      a.type === "auto_loan" && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-amber-600",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "mortgage",
    label: "Mortgages",
    filter: (a: DebtAccount) =>
      a.type === "mortgage" && !isHomeEquity(a) && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-emerald-700",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "home_equity",
    label: "Home Equity",
    filter: (a: DebtAccount) => isHomeEquity(a) && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-lime-700",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "student_loan",
    label: "Student Loans",
    filter: (a: DebtAccount) =>
      a.type === "student_loan" && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-teal-600",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "other_debt",
    label: "Other Debt",
    filter: (a: DebtAccount) =>
      a.type === "other" && a.scope !== "business" && !isPersonalBusinessUse(a),
    color: "bg-slate-600",
    hiddenFor: ["lennon"] as Person[],
  },
  {
    key: "boxingrx_personal",
    label: "BoxingRX Personal Debt",
    filter: isPersonalBusinessUse,
    color: "bg-blue-700",
    hiddenFor: ["jamie", "lennon"],
  },
  {
    key: "boxingrx_biz_cards",
    label: "BoxingRX Business Cards",
    filter: (a: DebtAccount) => a.scope === "business" && a.type === "credit_card",
    color: "bg-indigo-600",
    hiddenFor: ["jamie", "lennon"],
  },
  {
    key: "boxingrx_biz_loans",
    label: "BoxingRX Business Loans",
    filter: (a: DebtAccount) => a.scope === "business" && a.type !== "credit_card",
    color: "bg-sky-700",
    hiddenFor: ["jamie", "lennon"],
  },
];

function AccountRow({
  account: a,
  baseHref,
  indented = false,
}: {
  account: DebtAccount;
  baseHref: string;
  indented?: boolean;
}) {
  const router = useRouter();
  const href = `${baseHref}/${encodeURIComponent(a.id)}`;
  return (
    <tr
      onClick={() => router.push(href)}
      className="border-b border-border last:border-0 hover:bg-surface transition-colors cursor-pointer"
    >
      <td className={`${indented ? "pl-5 pr-2 sm:px-8" : "pl-3 pr-2 sm:px-5"} py-2.5 font-medium text-foreground`}>
        <Link href={href} onClick={(e) => e.stopPropagation()}>
          {a.name}
        </Link>
      </td>
      <td className="px-2 sm:px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-neg font-semibold">
        {fmtMoney(a.balance)}
      </td>
      <td className="px-2 sm:px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-muted">
        {a.intro_rate !== null && a.intro_rate_expires
          ? `${fmtApr(a.intro_rate)} promo`
          : fmtApr(a.interest_rate)}
      </td>
      <td className="px-2 sm:px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-muted">
        {a.min_monthly_payment > 0 ? fmtMoney(a.min_monthly_payment) : "—"}
      </td>
    </tr>
  );
}

function GroupCard({
  label,
  color,
  accounts,
  baseHref,
  subtitle,
  nested,
}: {
  label: string;
  color: string;
  accounts: DebtAccount[];
  baseHref: string;
  subtitle?: string;
  nested?: { label: string; accounts: DebtAccount[] }[];
}) {
  const [collapsed, setCollapsed] = useState(true);
  const { sort, onSort } = useTableSort({ key: "balance", dir: "desc" });
  const sortAccounts = (rows: DebtAccount[]) =>
    applySort(rows, sort, {
      name: (a) => a.name,
      balance: (a) => a.balance,
      // Same rate the row shows.
      apr: (a) => (a.intro_rate !== null && a.intro_rate_expires ? a.intro_rate : a.interest_rate),
      min: (a) => a.min_monthly_payment ?? 0,
    });
  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const totalMin = accounts.reduce((s, a) => s + (a.min_monthly_payment ?? 0), 0);
  const avgApr = weightedAvgApr(accounts);
  const moInterest = monthlyInterest(accounts);
  const empty = accounts.length === 0;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Clickable header — shows balance inline when collapsed */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className={`w-full ${color} px-5 py-3 text-left flex items-center justify-between gap-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40`}
      >
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wide text-white">
            {label}
          </h3>
          {!empty && (
            <p className="text-xs text-white/70 mt-0.5">
              {accounts.length} account{accounts.length !== 1 ? "s" : ""}
              {subtitle ? ` · ${subtitle}` : ""}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {collapsed && !empty && (
            <span className="text-lg font-bold tabular-nums text-white">
              {fmtMoney(totalBalance)}
            </span>
          )}
          <svg
            className={`w-4 h-4 text-white/70 transition-transform ${collapsed ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {!collapsed && (
        <>
          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y divide-border">
            <Stat label="Balance" value={empty ? "—" : fmtMoney(totalBalance)} red={!empty} />
            <Stat label="Avg APR" value={empty ? "—" : fmtApr(avgApr)} />
            <Stat label="Min / Mo" value={empty ? "—" : fmtMoney(totalMin)} />
            <Stat label="Interest / Mo" value={empty ? "—" : fmtMoney(moInterest)} />
          </div>

          {/* Account rows — nested groups or flat list */}
          {!empty && (
            <div className="border-t border-border">
              <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="bg-surface border-b border-border">
                    <SortTh label="Account" sortKey="name" text sort={sort} onSort={onSort} className="pl-3 pr-2 sm:px-5" />
                    <SortTh label="Balance" sortKey="balance" sort={sort} onSort={onSort} className="px-2 sm:px-4" />
                    <SortTh label="APR" sortKey="apr" sort={sort} onSort={onSort} className="px-2 sm:px-4" />
                    <SortTh label="Min / Mo" sortKey="min" sort={sort} onSort={onSort} className="px-2 sm:px-4" />
                  </tr>
                </thead>
                <tbody>
                  {nested && nested.length > 0
                    ? // Sub-sections: each label sits directly above its own
                      // accounts, so the header and its rows stay together.
                      nested
                        .filter((group) => group.accounts.length > 0)
                        .map((group) => {
                          const groupBalance = group.accounts.reduce((s, a) => s + a.balance, 0);
                          return (
                            <Fragment key={group.label}>
                              <tr className="bg-surface">
                                <td colSpan={4} className="pl-3 pr-2 sm:px-5 py-2.5 font-semibold text-foreground text-xs sm:text-sm">
                                  {group.label}
                                  <span className="text-muted ml-2 font-normal">{fmtMoney(groupBalance)}</span>
                                </td>
                              </tr>
                              {sortAccounts(group.accounts)
                                .map((a) => (
                                  <AccountRow key={a.id} account={a} baseHref={baseHref} indented />
                                ))}
                            </Fragment>
                          );
                        })
                    : sortAccounts(accounts)
                        .map((a) => (
                          <AccountRow key={a.id} account={a} baseHref={baseHref} />
                        ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {empty && (
            <div className="px-5 py-6 text-sm text-faint text-center border-t border-border">
              No accounts
            </div>
          )}
        </>
      )}
    </div>
  );
}

type TotalStatKey = "balance" | "apr" | "min" | "interest";

/** Rows the Total Spending Debt card adds for old-car debt rolled into a
 *  newer car loan. Not real accounts — they're a slice of the car loan — so
 *  they get their own line in the breakdowns instead of a group. */
const ROLLED_IN_ID_PREFIX = "rolled-in:";
const isRolledInRow = (a: DebtAccount) => a.id.startsWith(ROLLED_IN_ID_PREFIX);

function TotalCard({ accounts, visibleGroups, title = "Total Debt", subtitleSuffix = "across all groups", headerAction }: { accounts: DebtAccount[]; visibleGroups: typeof GROUPS; title?: string; subtitleSuffix?: string; headerAction?: ReactNode }) {
  const [openStat, setOpenStat] = useState<TotalStatKey | null>(null);
  const today = todayLocalISO();

  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const totalMin = accounts.reduce((s, a) => s + (a.min_monthly_payment ?? 0), 0);
  const avgApr = weightedAvgApr(accounts);
  const moInterest = monthlyInterest(accounts);
  const accountCount = accounts.filter((a) => !isRolledInRow(a)).length;

  // Each breakdown opens sorted by its own headline column (high → low);
  // tapping a column header re-sorts it.
  const DEFAULT_SORT: Record<TotalStatKey, string> = {
    balance: "balance",
    apr: "balance",
    min: "min",
    interest: "interest",
  };
  const { sort, onSort, setSort } = useTableSort({ key: "balance", dir: "desc" });

  const toggle = (key: TotalStatKey) => {
    setSort({ key: DEFAULT_SORT[key], dir: "desc" });
    setOpenStat((cur) => (cur === key ? null : key));
  };

  const rows = accounts.map((a) => {
    const rate = currentRate(a, today);
    const weight = totalBalance > 0 ? a.balance / totalBalance : 0;
    return {
      ...a,
      rate,
      weight,
      contribution: weight * rate,
      interest: (a.balance * (rate / 100)) / 12,
      isPromo: a.intro_rate !== null && !!a.intro_rate_expires && a.intro_rate_expires >= today,
    };
  });
  const minGetters: Record<string, (a: (typeof rows)[number]) => number | string> = {
    name: (a) => a.name,
    balance: (a) => a.balance,
    min: (a) => a.min_monthly_payment ?? 0,
  };

  const captionCls = "px-3 sm:px-5 pt-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-faint";
  const firstCol = "pl-3 pr-2 sm:px-5";
  const numCol = "px-2 sm:px-4";
  const numCell = "text-right tabular-nums whitespace-nowrap";

  return (
    <div className="bg-card rounded-2xl border-2 border-ring shadow-sm overflow-hidden">
      <div className="bg-inverted px-5 py-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold uppercase tracking-wide text-white">{title}</h3>
          <p className="text-xs text-faint mt-0.5">
            {accountCount} account{accountCount !== 1 ? "s" : ""} {subtitleSuffix} · click a stat to see the breakdown
          </p>
        </div>
        {headerAction}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y divide-border">
        {(
          [
            { key: "balance" as const, label: "Total Balance", value: fmtMoney(totalBalance), red: true },
            { key: "apr" as const, label: "Weighted Avg APR", value: fmtApr(avgApr), red: false },
            { key: "min" as const, label: "Total Min / Mo", value: fmtMoney(totalMin), red: false },
            { key: "interest" as const, label: "Interest / Mo", value: fmtMoney(moInterest), red: false },
          ] as const
        ).map(({ key, label, value, red }) => (
          <button
            key={key}
            type="button"
            onClick={() => toggle(key)}
            className={`px-5 py-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
              openStat === key ? "bg-surface" : "hover:bg-surface/60"
            }`}
          >
            <p className="text-[10px] font-bold uppercase tracking-widest text-faint mb-1 flex items-center gap-1">
              {label}
              <svg className={`w-3 h-3 transition-transform ${openStat === key ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </p>
            <p className={`text-2xl sm:text-3xl font-bold tabular-nums ${red ? "text-neg" : "text-foreground"}`}>
              {value}
            </p>
          </button>
        ))}
      </div>

      {/* ── Balance breakdown: group subtotals (or per-account when no groups apply) ── */}
      {openStat === "balance" && (
        <div className="border-t border-border">
          <p className={captionCls}>
            {visibleGroups.length > 0 ? "Balance by group" : "Balance by account"}
          </p>
          <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-surface border-y border-border">
                <SortTh label={visibleGroups.length > 0 ? "Group" : "Account"} sortKey="name" text sort={sort} onSort={onSort} className={firstCol} />
                <SortTh label="Balance" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="% of total" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
              </tr>
            </thead>
            <tbody>
              {applySort(
                visibleGroups.length > 0
                  ? [
                      ...visibleGroups
                        .map((g) => ({
                          id: g.key,
                          name: g.label,
                          balance: accounts
                            .filter((a) => !isRolledInRow(a) && g.filter(a))
                            .reduce((s, a) => s + a.balance, 0),
                        }))
                        // Drop groups with nothing in this account set so the breakdown
                        // only lists real, populated categories (and still sums to 100%).
                        .filter((r) => r.balance !== 0),
                      // Rolled-in old-car debt isn't in any group — its own line.
                      ...accounts
                        .filter(isRolledInRow)
                        .map((a) => ({ id: a.id, name: a.name, balance: a.balance })),
                    ]
                  : accounts.map((a) => ({ id: a.id, name: a.name, balance: a.balance })),
                sort,
                { name: (r) => r.name, balance: (r) => r.balance },
              ).map((r) => {
                const pct = totalBalance > 0 ? (r.balance / totalBalance) * 100 : 0;
                return (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className={`${firstCol} py-2.5 font-medium text-foreground`}>{r.name}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-neg font-semibold`}>{fmtMoney(r.balance)}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{pct.toFixed(1)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* ── APR breakdown: per-account weighted contribution ── */}
      {openStat === "apr" && (
        <div className="border-t border-border">
          <p className={captionCls}>
            How the weighted avg is calculated — (balance ÷ total) × APR, summed
          </p>
          <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-surface border-y border-border">
                <SortTh label="Account" sortKey="name" text sort={sort} onSort={onSort} className={firstCol} />
                <SortTh label="Balance" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="APR" sortKey="apr" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="Weight" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="Contribution" sortKey="contribution" sort={sort} onSort={onSort} className={numCol} />
              </tr>
            </thead>
            <tbody>
              {applySort(rows, sort, {
                name: (a) => a.name,
                balance: (a) => a.balance,
                apr: (a) => a.rate,
                contribution: (a) => a.contribution,
              }).map((a) => (
                <tr key={a.id} className="border-b border-border last:border-0">
                  <td className={`${firstCol} py-2.5 font-medium text-foreground`}>
                    {a.name}
                    {a.isPromo && <span className="ml-1.5 text-[10px] font-semibold text-violet-700 bg-violet-50 px-1.5 py-0.5 rounded-full">promo</span>}
                  </td>
                  <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{fmtMoney(a.balance)}</td>
                  <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{fmtApr(a.rate)}</td>
                  <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{(a.weight * 100).toFixed(1)}%</td>
                  <td className={`${numCol} py-2.5 ${numCell} text-foreground font-medium`}>{a.contribution.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-surface border-t border-border">
                <td colSpan={4} className={`${firstCol} py-2.5 text-xs font-semibold text-muted`}>Weighted average (sum of contributions)</td>
                <td className={`${numCol} py-2.5 ${numCell} text-foreground font-bold`}>{fmtApr(avgApr)}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      )}

      {/* ── Min payment breakdown: per-account ── */}
      {openStat === "min" && (
        <div className="border-t border-border">
          <p className={captionCls}>Minimum payment by account</p>
          <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-surface border-y border-border">
                <SortTh label="Account" sortKey="name" text sort={sort} onSort={onSort} className={firstCol} />
                <SortTh label="Balance" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="Min / Mo" sortKey="min" sort={sort} onSort={onSort} className={numCol} />
              </tr>
            </thead>
            <tbody>
              {/* Accounts with no minimum set always sit at the bottom. */}
              {[
                ...applySort(rows.filter((a) => a.min_monthly_payment > 0), sort, minGetters),
                ...applySort(rows.filter((a) => !(a.min_monthly_payment > 0)), sort, minGetters),
              ].map((a) =>
                a.min_monthly_payment > 0 ? (
                  <tr key={a.id} className="border-b border-border last:border-0">
                    <td className={`${firstCol} py-2.5 font-medium text-foreground`}>{a.name}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{fmtMoney(a.balance)}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-foreground font-semibold`}>{fmtMoney(a.min_monthly_payment)}</td>
                  </tr>
                ) : (
                  <tr key={a.id} className="border-b border-border last:border-0 opacity-50">
                    <td className={`${firstCol} py-2.5 font-medium text-muted`}>{a.name}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-faint`}>{fmtMoney(a.balance)}</td>
                    <td className={`${numCol} py-2.5 ${numCell} text-faint`}>
                      {isRolledInRow(a) ? "in car pmt" : "not set"}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
            <tfoot>
              <tr className="bg-surface border-t border-border">
                <td colSpan={2} className={`${firstCol} py-2.5 text-xs font-semibold text-muted`}>Total</td>
                <td className={`${numCol} py-2.5 ${numCell} text-foreground font-bold`}>{fmtMoney(totalMin)}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      )}

      {/* ── Interest breakdown: per-account monthly accrual ── */}
      {openStat === "interest" && (
        <div className="border-t border-border">
          <p className={captionCls}>Monthly interest accrual — balance × (APR ÷ 12)</p>
          <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-surface border-y border-border">
                <SortTh label="Account" sortKey="name" text sort={sort} onSort={onSort} className={firstCol} />
                <SortTh label="Balance" sortKey="balance" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="APR" sortKey="apr" sort={sort} onSort={onSort} className={numCol} />
                <SortTh label="Interest / Mo" sortKey="interest" sort={sort} onSort={onSort} className={numCol} />
              </tr>
            </thead>
            <tbody>
              {applySort(rows, sort, {
                name: (a) => a.name,
                balance: (a) => a.balance,
                apr: (a) => a.rate,
                interest: (a) => a.interest,
              }).map((a) => (
                <tr key={a.id} className="border-b border-border last:border-0">
                  <td className={`${firstCol} py-2.5 font-medium text-foreground`}>
                    {a.name}
                    {a.isPromo && <span className="ml-1.5 text-[10px] font-semibold text-violet-700 bg-violet-50 px-1.5 py-0.5 rounded-full">promo</span>}
                  </td>
                  <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{fmtMoney(a.balance)}</td>
                  <td className={`${numCol} py-2.5 ${numCell} text-muted`}>{fmtApr(a.rate)}</td>
                  <td className={`${numCol} py-2.5 ${numCell} text-foreground font-semibold`}>{fmtMoney(a.interest)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-surface border-t border-border">
                <td colSpan={3} className={`${firstCol} py-2.5 text-xs font-semibold text-muted`}>Total monthly interest</td>
                <td className={`${numCol} py-2.5 ${numCell} text-foreground font-bold`}>{fmtMoney(moInterest)}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  red = false,
  large = false,
}: {
  label: string;
  value: string;
  red?: boolean;
  large?: boolean;
}) {
  return (
    <div className="px-5 py-4">
      <p className="text-[10px] font-bold uppercase tracking-widest text-faint mb-1">{label}</p>
      <p className={`${large ? "text-2xl sm:text-3xl" : "text-lg sm:text-xl"} font-bold tabular-nums ${red ? "text-neg" : "text-foreground"}`}>
        {value}
      </p>
    </div>
  );
}

export type DebtGroupView = { person?: Person; businessOnly?: boolean };

const BIZ_ONLY_KEYS = new Set(["boxingrx_biz_cards", "boxingrx_biz_loans"]);

/** The groups a debt page shows. Shared with DebtPrintExport so a printout
 *  buckets accounts exactly the way the cards on screen do. */
export function visibleDebtGroups({ person, businessOnly }: DebtGroupView): typeof GROUPS {
  return businessOnly
    ? GROUPS.filter((g) => BIZ_ONLY_KEYS.has(g.key))
    : person
      ? GROUPS.filter((g) => !g.hiddenFor?.includes(person) && !BIZ_ONLY_KEYS.has(g.key))
      : GROUPS; // Global view: show all groups including business loans and personal-business-use
}

/** "Total Spending Debt": everything except the TD Bank house loans and the
 *  car loans. The small "Include Neg Equity" switch adds back the old-car debt
 *  that was rolled into a current car loan — Chris counts that as spending,
 *  since it pays for a car he no longer has. */
function SpendingDebtCard({
  active,
  visibleGroups,
  rolledInCarDebt,
}: {
  active: DebtAccount[];
  visibleGroups: typeof GROUPS;
  rolledInCarDebt: RolledInCarDebt[];
}) {
  const [includeNegEquity, setIncludeNegEquity] = useState(false);

  // Only car loans that are on this page count — a profile that doesn't see
  // the Taycan loan shouldn't see its rolled-in debt either. Capped at what's
  // still owed on the loan, so it can never add more than the loan itself.
  const negEquityRows: DebtAccount[] = rolledInCarDebt.flatMap((r) => {
    const loan = active.find((a) => a.id === r.debtAccountId);
    if (!loan) return [];
    const balance = Math.min(r.amount, loan.balance);
    if (balance <= 0) return [];
    return [
      {
        ...loan,
        id: `${ROLLED_IN_ID_PREFIX}${loan.id}`,
        name: `Neg equity in ${r.vehicle} loan${r.from ? ` (from ${r.from})` : ""}`,
        type: "other",
        balance,
        // Paid inside the car payment — no payment of its own.
        min_monthly_payment: 0,
        plaid_account_id: null,
        rate_tiers: null,
      },
    ];
  });
  const negEquityTotal = negEquityRows.reduce((s, a) => s + a.balance, 0);

  const spending = active.filter(isSpendingDebt);
  const accounts = includeNegEquity ? [...spending, ...negEquityRows] : spending;

  return (
    <TotalCard
      accounts={accounts}
      visibleGroups={visibleGroups}
      title="Total Spending Debt"
      subtitleSuffix={`· excludes TD Bank and car loans${
        includeNegEquity && negEquityTotal > 0 ? ` · incl. ${fmtMoney(negEquityTotal)} neg equity` : ""
      }`}
      headerAction={
        negEquityRows.length > 0 ? (
          <button
            type="button"
            role="switch"
            aria-checked={includeNegEquity}
            onClick={() => setIncludeNegEquity((v) => !v)}
            title="Add the old-car debt that was rolled into the current car loan"
            className="shrink-0 mt-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/70 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-full"
          >
            Include Neg Equity
            <span
              aria-hidden
              className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ${
                includeNegEquity ? "bg-emerald-500" : "bg-white/25"
              }`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
                  includeNegEquity ? "translate-x-3" : "translate-x-0.5"
                }`}
              />
            </span>
          </button>
        ) : undefined
      }
    />
  );
}

export function DebtGroupCards({ accounts, person, businessOnly, baseHref = "/personal/debt", rolledInCarDebt = [] }: { accounts: DebtAccount[]; person?: Person; businessOnly?: boolean; baseHref?: string; rolledInCarDebt?: RolledInCarDebt[] }) {
  const active = accounts.filter((a) => a.balance > 0);
  const visibleGroups = visibleDebtGroups({ person, businessOnly });

  // Real-estate rule lives in lib/debt.ts so this card and the
  // "Total Personal (No RE)" tile in DebtSummary always agree.
  const hasRealEstate = active.some(isRealEstateDebt);
  const nonRealEstateAccounts = active.filter((a) => !isRealEstateDebt(a));

  // Spending card only when it differs from the Total card (something is
  // left out) and still has something in it.
  const spendingCount = active.filter(isSpendingDebt).length;
  const showSpending = spendingCount > 0 && spendingCount < active.length;

  return (
    <div className="space-y-4">
      {/* Total first */}
      <TotalCard accounts={active} visibleGroups={visibleGroups} />
      {hasRealEstate && (
        <TotalCard
          accounts={nonRealEstateAccounts}
          visibleGroups={visibleGroups}
          title="Total Non Real Estate Debt"
          subtitleSuffix="· excludes real estate"
        />
      )}
      {showSpending && (
        <SpendingDebtCard
          active={active}
          visibleGroups={visibleGroups}
          rolledInCarDebt={rolledInCarDebt}
        />
      )}

      {/* Group cards — one per populated group; empty categories are skipped so
          the grid shows only debts that actually exist. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {visibleGroups
          .map((g) => ({ g, groupAccounts: active.filter(g.filter) }))
          .filter(({ groupAccounts }) => groupAccounts.length > 0)
          .map(({ g, groupAccounts }) => {
            const nestedGroups = g.nestedGroups
              ? g.nestedGroups.map((ng) => ({
                  label: ng.label,
                  accounts: groupAccounts.filter(ng.filter),
                }))
              : undefined;
            return (
              <GroupCard
                key={g.key}
                label={g.label}
                color={g.color}
                accounts={groupAccounts}
                baseHref={baseHref}
                subtitle={g.subtitle}
                nested={nestedGroups}
              />
            );
          })}
      </div>
    </div>
  );
}