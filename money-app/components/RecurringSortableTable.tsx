"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { CADENCE_LABEL, monthlyImpact, type Cadence, type RecurringItem } from "@/lib/cashflow";
import { RecurringNameCell } from "@/components/RecurringNameCell";
import { RecurringGroupCell } from "@/components/RecurringGroupCell";
import { RecurringFrequencyCell } from "@/components/RecurringFrequencyCell";
import { RecurringAmountCell } from "@/components/RecurringAmountCell";
import { EditRecurringButton } from "@/components/EditRecurringButton";
import { SetNextDateCell } from "@/components/SetNextDateCell";
import { SetPlannedDateCell } from "@/components/SetPlannedDateCell";
import { SwipeableRecurringRow } from "@/components/SwipeableRecurringRow";
import { shortAccountLabel, splitAccountMask } from "@/lib/account-display";
import { sideFromUsage } from "@/lib/recurring-side";

// Display order: most common cadences first, then less common.
const CADENCE_RANK: Record<Cadence, number> = {
  monthly: 0,
  biweekly: 1,
  weekly: 2,
  quarterly: 3,
  yearly: 4,
};

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function fmtMoney(n: number) {
  const abs = Math.abs(n);
  return `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

type SortKey = "default" | "name" | "account" | "frequency" | "amount" | "lastPaid" | "next" | "planned";
type SortDir = "asc" | "desc";

type Props = {
  items: RecurringItem[];
  labels: Record<string, string>;
  groups: Record<string, string>;
  allGroups: string[];
  manualKeys: string[];
  manualPayeeKeys: Record<string, string>;
  usage: string;
  accountByItem: Record<string, string>;
  lastPaidByItem: Record<string, string>;
  allAccountNames: string[];
  accountNameMap?: Record<string, string>;
  manualAccountByItem: Record<string, string>;
  manualProfileByItem: Record<string, string>;
  dueDateByItem: Record<string, string>;
  nextDateOverrideByItem: Record<string, string>;
  /** User override for the "Next Payment Planned" column, per item id. */
  plannedDateOverrideByItem: Record<string, string>;
  /** Forecast breakdown (e.g. projected Stripe member charges) per item id. */
  forecastMembersByItem?: Record<string, ForecastMember[]>;
  /** Renamed built-in section titles, keyed by section id ("credit-cards" → …). */
  sectionTitles?: Record<string, string>;
};

export type ForecastMember = { name: string; amount: number; date: string; chargeDate?: string };

export function RecurringSortableTable({
  items, labels, groups, allGroups, manualKeys, manualPayeeKeys, usage, accountByItem, lastPaidByItem,
  allAccountNames, accountNameMap = {}, manualAccountByItem, manualProfileByItem, dueDateByItem, nextDateOverrideByItem,
  plannedDateOverrideByItem, forecastMembersByItem, sectionTitles = {},
}: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("default");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const manualSet = useMemo(() => new Set(manualKeys), [manualKeys]);

  const onHeaderClick = (key: Exclude<SortKey, "default">) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir(key === "name" || key === "frequency" || key === "next" || key === "planned" ? "asc" : "desc");
    } else {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    }
  };

  const cmp = useMemo(() => {
    return (a: RecurringItem, b: RecurringItem) => {
      const dir = sortDir === "asc" ? 1 : -1;
      if (sortKey === "default") {
        const rank = CADENCE_RANK[a.cadence] - CADENCE_RANK[b.cadence];
        if (rank !== 0) return rank;
        return Math.abs(b.amount) - Math.abs(a.amount);
      }
      if (sortKey === "name") {
        return dir * titleCase(a.payee).localeCompare(titleCase(b.payee));
      }
      if (sortKey === "account") {
        return dir * (accountByItem[a.id] ?? "").localeCompare(accountByItem[b.id] ?? "");
      }
      if (sortKey === "frequency") {
        const rank = CADENCE_RANK[a.cadence] - CADENCE_RANK[b.cadence];
        if (rank !== 0) return dir * rank;
        return Math.abs(b.amount) - Math.abs(a.amount);
      }
      if (sortKey === "amount") {
        return dir * (Math.abs(a.amount) - Math.abs(b.amount));
      }
      if (sortKey === "lastPaid") {
        return dir * (lastPaidByItem[a.id] ?? "").localeCompare(lastPaidByItem[b.id] ?? "");
      }
      if (sortKey === "planned") {
        const pa = plannedDateOverrideByItem[a.id] ?? dueDateByItem[a.id] ?? a.nextDate;
        const pb = plannedDateOverrideByItem[b.id] ?? dueDateByItem[b.id] ?? b.nextDate;
        return dir * pa.localeCompare(pb);
      }
      // next
      return dir * a.nextDate.localeCompare(b.nextDate);
    };
  }, [sortKey, sortDir, accountByItem, lastPaidByItem, plannedDateOverrideByItem, dueDateByItem]);

  if (items.length === 0) {
    return <p className="text-sm text-faint py-6 text-center">None detected yet.</p>;
  }

  const byGroup = new Map<string, RecurringItem[]>();
  const ungrouped: RecurringItem[] = [];
  for (const r of items) {
    const g = groups[r.id];
    if (g) {
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(r);
    } else {
      ungrouped.push(r);
    }
  }
  const sortedGroups = [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  // Hide the inner blue group header when every row belongs to one shared
  // group: the outer collapsible section header (RecurringSection) already
  // displays that group's name, so repeating it inside is just noise.
  const hideGroupHeader = byGroup.size === 1 && ungrouped.length === 0;

  const arrow = (key: Exclude<SortKey, "default">) =>
    sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  const thBtn = "inline-flex items-center gap-0.5 cursor-pointer hover:text-muted transition-colors";

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm table-fixed">
        <colgroup>
          <col className="w-[38%] sm:w-[28%]" />
          <col className="hidden sm:table-column w-40" />
          <col className="hidden sm:table-column w-20" />
          <col className="w-[24%] sm:w-24" />
          <col className="hidden sm:table-column w-20" />
          <col className="hidden sm:table-column w-20" />
          <col className="hidden sm:table-column w-24" />
          <col className="w-14" />
        </colgroup>
        <thead>
          <tr className="border-b border-border">
            <th className="text-left py-2 px-2 sm:px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("name")}>Name{arrow("name")}</button>
            </th>
            <th className="hidden sm:table-cell text-left py-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("account")}>Account{arrow("account")}</button>
            </th>
            <th className="hidden sm:table-cell text-left py-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("frequency")}>Frequency{arrow("frequency")}</button>
            </th>
            <th className="text-right py-2 px-2 sm:px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("amount")}>Amount{arrow("amount")}</button>
            </th>
            <th className="hidden sm:table-cell text-right py-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("lastPaid")}>Last Paid{arrow("lastPaid")}</button>
            </th>
            <th className="hidden sm:table-cell text-right py-2 px-2 sm:px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("next")}>Due{arrow("next")}</button>
            </th>
            <th className="hidden sm:table-cell text-right py-2 px-2 sm:px-3 text-[10px] font-semibold uppercase tracking-wider text-faint">
              <button type="button" className={thBtn} onClick={() => onHeaderClick("planned")}>Next Payment Planned{arrow("planned")}</button>
            </th>
            <th className="sticky right-0 bg-card w-8" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {sortedGroups.map(([groupName, groupItems]) => (
            <Fragment key={groupName}>
              {!hideGroupHeader && (
                <tr className="bg-accent/10 border-t-2 border-accent/30">
                  <td colSpan={8} className="px-3 py-2 text-sm font-bold uppercase tracking-wider text-accent">
                    {groupName}
                  </td>
                </tr>
              )}
              {[...groupItems].sort(cmp).map((r) => (
                <Row key={r.id} r={r} labels={labels} groups={groups} allGroups={allGroups} isManual={manualSet.has(r.id)} manualPayeeKey={manualPayeeKeys[r.id]} usage={usage} account={accountByItem[r.id]} lastPaid={lastPaidByItem[r.id]} allAccountNames={allAccountNames} accountNameMap={accountNameMap} savedAccount={manualAccountByItem[r.id]} savedProfile={manualProfileByItem[r.id]} dueDate={dueDateByItem[r.id] ?? r.nextDate} overrideDate={nextDateOverrideByItem[r.id] ?? null} plannedOverride={plannedDateOverrideByItem[r.id] ?? null} forecastMembers={forecastMembersByItem?.[r.id]} sectionTitles={sectionTitles} />
              ))}
            </Fragment>
          ))}
          {[...ungrouped].sort(cmp).map((r) => (
            <Row key={r.id} r={r} labels={labels} groups={groups} allGroups={allGroups} isManual={manualSet.has(r.id)} manualPayeeKey={manualPayeeKeys[r.id]} usage={usage} account={accountByItem[r.id]} lastPaid={lastPaidByItem[r.id]} allAccountNames={allAccountNames} accountNameMap={accountNameMap} savedAccount={manualAccountByItem[r.id]} savedProfile={manualProfileByItem[r.id]} dueDate={dueDateByItem[r.id] ?? r.nextDate} overrideDate={nextDateOverrideByItem[r.id] ?? null} plannedOverride={plannedDateOverrideByItem[r.id] ?? null} forecastMembers={forecastMembersByItem?.[r.id]} sectionTitles={sectionTitles} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({
  r, labels, groups, allGroups, isManual, manualPayeeKey, usage, account, lastPaid,
  allAccountNames, accountNameMap, savedAccount, savedProfile, dueDate, overrideDate, plannedOverride, forecastMembers,
  sectionTitles,
}: {
  r: RecurringItem;
  labels: Record<string, string>;
  groups: Record<string, string>;
  allGroups: string[];
  isManual: boolean;
  manualPayeeKey: string | undefined;
  usage: string;
  account: string | undefined;
  lastPaid: string | undefined;
  allAccountNames: string[];
  accountNameMap: Record<string, string>;
  savedAccount: string | undefined;
  savedProfile: string | undefined;
  dueDate: string;
  overrideDate: string | null;
  plannedOverride: string | null;
  forecastMembers?: ForecastMember[];
  sectionTitles: Record<string, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  // Raw account string is the stored value; show the friendly custom name.
  const rawAccount = savedAccount ?? account;
  const accountLabel = rawAccount ? (accountNameMap[rawAccount] ?? rawAccount) : undefined;
  const accountShort = splitAccountMask(shortAccountLabel(accountLabel));
  // Keep the Business/Personal context when drilling into the detail page.
  // Without this the link always went to /personal, dumping Business users on
  // the wrong side (and showing no data, since P13 etc. live in business tables).
  const detailBase = usage === "Business" ? "/business/recurring/detail" : "/personal/recurring/detail";
  return (
    <>
      <SwipeableRecurringRow
        recurringKey={r.id}
        side={sideFromUsage(usage)}
        isManual={isManual}
        manualPayeeKey={manualPayeeKey}
        editButton={
          <EditRecurringButton
            recurringKey={r.id}
            payeeRaw={r.payee}
            initialAmount={r.amount}
            initialCadence={r.cadence}
            initialCategory={r.category}
            currentGroup={groups[r.id] ?? null}
            allGroups={allGroups}
            usage={usage}
            manualPayeeKey={manualPayeeKey}
            allAccountNames={allAccountNames}
            accountNameMap={accountNameMap}
            initialAccount={savedAccount ?? account ?? null}
            initialProfile={savedProfile ?? null}
            dueDate={dueDate}
            overrideDate={overrideDate}
            plannedOverride={plannedOverride}
            sectionTitles={sectionTitles}
          />
        }
      >
        <td className="py-2 px-2 sm:px-3 max-w-0">
          <div className="min-w-0">
            <RecurringNameCell recurringKey={r.id} side={sideFromUsage(usage)} originalName={titleCase(r.payee)} label={labels[r.id] ?? null} expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
            <p className="text-[10px] text-faint mt-0.5 leading-tight sm:hidden">
              {CADENCE_LABEL[r.cadence]} · Due {fmtDate(overrideDate ?? dueDate)}
              {" · Next "}{fmtDate(plannedOverride ?? dueDate)}
              {account ? ` · ${shortAccountLabel(accountNameMap[account] ?? account)}` : ""}
            </p>
            {r.category && <p className="text-[10px] text-faint mt-0.5 leading-tight truncate">{r.category}</p>}
            <RecurringGroupCell recurringKey={r.id} currentGroup={groups[r.id] ?? null} allGroups={allGroups} scope={usage === "Business" ? "business" : "personal"} sectionTitles={sectionTitles} />
          </div>
        </td>
        <td className="hidden sm:table-cell py-2 px-3 text-[11px] text-muted">
          {accountLabel ? (
            // Pin the ••••1234 mask and let only the wordy part truncate: the
            // mask is what tells two cards on the same bank apart.
            <span className="flex items-baseline gap-1 min-w-0">
              <span className="truncate">{accountShort.name}</span>
              {accountShort.mask && <span className="shrink-0 tabular-nums">{accountShort.mask}</span>}
            </span>
          ) : (
            <span className="text-faint">—</span>
          )}
        </td>
        <td className="hidden sm:table-cell py-2 px-3 text-xs text-faint whitespace-nowrap">
          <RecurringFrequencyCell payeeRaw={r.payee} manualPayeeKey={manualPayeeKey} cadence={r.cadence} amount={r.amount} category={r.category ?? null} usage={usage} />
        </td>
        <td className="py-2 px-2 sm:px-3 whitespace-nowrap">
          <RecurringAmountCell payeeRaw={r.payee} manualPayeeKey={manualPayeeKey} amount={r.amount} cadence={r.cadence} category={r.category ?? null} usage={usage} />
        </td>
        <td className="hidden sm:table-cell py-2 px-3 text-right text-xs text-faint whitespace-nowrap">{lastPaid ? fmtDate(lastPaid) : <span className="text-faint">—</span>}</td>
        <td className="hidden sm:table-cell py-2 px-2 sm:px-3 text-right whitespace-nowrap">
          <SetNextDateCell recurringKey={r.id} side={sideFromUsage(usage)} dueDate={dueDate} overrideDate={overrideDate} />
        </td>
        <td className="hidden sm:table-cell py-2 px-2 sm:px-3 text-right whitespace-nowrap">
          <SetPlannedDateCell recurringKey={r.id} side={sideFromUsage(usage)} autoDate={dueDate} overrideDate={plannedOverride} />
        </td>
      </SwipeableRecurringRow>

      {expanded && (
        <tr className="bg-surface/30">
          <td colSpan={8} className="px-3 sm:px-4 py-3 border-b border-border">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
              <DetailField label="Account" value={accountLabel ?? "—"} />
              <DetailField label="Category" value={r.category ?? "—"} />
              <DetailField label="Frequency" value={CADENCE_LABEL[r.cadence]} />
              <DetailField
                label="Amount"
                value={<span className={r.amount >= 0 ? "text-pos" : "text-neg"}>{r.amount >= 0 ? "+" : "−"}{fmtMoney(r.amount)}</span>}
              />
              <DetailField
                label="Per month"
                value={<span className={r.amount >= 0 ? "text-pos" : "text-neg"}>{r.amount >= 0 ? "+" : "−"}{fmtMoney(Math.abs(monthlyImpact(r)))}</span>}
              />
              <DetailField label="Last paid" value={lastPaid ? fmtDate(lastPaid) : "—"} />
              <DetailField label="Due" value={fmtDate(overrideDate ?? dueDate)} />
              <DetailField label="Next payment planned" value={fmtDate(plannedOverride ?? dueDate)} />
            </div>
            {forecastMembers && forecastMembers.length > 0 && (
              <div className="mt-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                  Forecast breakdown · {forecastMembers.length} {forecastMembers.length === 1 ? "charge" : "charges"}
                </p>
                <div className="mt-1.5 max-h-56 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                  {forecastMembers.map((m, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-3 px-2.5 py-1.5">
                      <span className="text-xs text-foreground truncate min-w-0">{m.name}</span>
                      <span className="text-[10px] text-faint whitespace-nowrap shrink-0">
                        {m.chargeDate && m.chargeDate !== m.date
                          ? <>charged {fmtDate(m.chargeDate)} → lands {fmtDate(m.date)}</>
                          : <>lands {fmtDate(m.date)}</>}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-pos whitespace-nowrap shrink-0">+{fmtMoney(m.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <Link
              href={`${detailBase}?key=${encodeURIComponent(r.id)}`}
              className="inline-flex mt-3 text-xs font-semibold text-accent hover:underline"
            >
              View transaction history →
            </Link>
          </td>
        </tr>
      )}
    </>
  );
}

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</p>
      <p className="text-xs font-medium text-foreground mt-0.5 break-words">{value}</p>
    </div>
  );
}