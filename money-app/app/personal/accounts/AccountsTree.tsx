"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useState, useCallback } from "react";
import type { AccountNode, GroupNode, SectionNode, SubgroupNode } from "./page";

function fmt(n: number) {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`w-4 h-4 text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg className="w-3.5 h-3.5 text-warn shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
    </svg>
  );
}

function BriefcaseIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M20 7H4a2 2 0 00-2 2v10a2 2 0 002 2h16a2 2 0 002-2V9a2 2 0 00-2-2z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2" />
    </svg>
  );
}

export function AccountsTree({
  sections,
  excludedAccounts,
  selectedAccountId,
}: {
  sections: SectionNode[];
  excludedAccounts: AccountNode[];
  selectedAccountId?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(
    Object.fromEntries(
      sections.flatMap((s) => s.groups.map((g) => [`${s.name}/${g.name}`, true])),
    ),
  );
  const [openExcluded, setOpenExcluded] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  function selectAccount(accountId: string) {
    if (selectedAccountId === accountId) {
      router.push(pathname);
    } else {
      router.push(`${pathname}?aid=${accountId}`);
    }
  }

  const toggleExclude = useCallback(
    async (accountId: string, currentlyExcluded: boolean) => {
      setTogglingId(accountId);
      try {
        await fetch("/api/accounts/exclude", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account_id: accountId, is_excluded: !currentlyExcluded }),
        });
        router.refresh();
      } finally {
        setTogglingId(null);
      }
    },
    [router],
  );

  return (
    <div className="px-4 pb-6 space-y-6">
      {sections.map((section) => (
        <div key={section.name}>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted mb-3 px-1">
            {section.name}
          </p>

          <div className="space-y-2">
            {section.groups.map((group) => {
              const key = `${section.name}/${group.name}`;
              const isOpen = openGroups[key] ?? true;
              const hasAccounts = group.subgroups.some((s) => s.accounts.length > 0);
              const multiSub = group.subgroups.filter((s) => s.accounts.length > 0).length > 1;

              return (
                <div key={key} className="rounded-xl border border-border bg-card overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpenGroups((p) => ({ ...p, [key]: !p[key] }))}
                    className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface/60 transition-colors"
                  >
                    <span className="font-semibold text-foreground text-sm">{group.name}</span>
                    <div className="flex items-center gap-3">
                      <span
                        className={`font-bold text-sm tabular-nums ${
                          group.balance < 0 ? "text-neg" : "text-foreground"
                        }`}
                      >
                        {fmt(group.balance)}
                      </span>
                      {hasAccounts && <ChevronIcon open={isOpen} />}
                    </div>
                  </button>

                  {isOpen && hasAccounts && (
                    <div className="border-t border-border">
                      {multiSub
                        ? group.subgroups
                            .filter((sub) => sub.accounts.length > 0)
                            .map((sub) => (
                              <div key={sub.name}>
                                <p className="px-4 py-1.5 text-xs text-muted bg-surface/40 border-b border-border">
                                  {sub.name}
                                </p>
                                <div className="divide-y divide-border">
                                  {sub.accounts.map((acct) => (
                                    <AccountRow
                                      key={acct.id}
                                      acct={acct}
                                      selected={selectedAccountId === acct.id}
                                      isExcluded={false}
                                      isToggling={togglingId === acct.id}
                                      onSelect={selectAccount}
                                      onToggleExclude={toggleExclude}
                                    />
                                  ))}
                                </div>
                              </div>
                            ))
                        : (() => {
                            const accounts = group.subgroups.flatMap((s) => s.accounts);
                            return (
                              <div className="divide-y divide-border">
                                {accounts.map((acct) => (
                                  <AccountRow
                                    key={acct.id}
                                    acct={acct}
                                    selected={selectedAccountId === acct.id}
                                    isExcluded={false}
                                    isToggling={togglingId === acct.id}
                                    onSelect={selectAccount}
                                    onToggleExclude={toggleExclude}
                                  />
                                ))}
                              </div>
                            );
                          })()}
                    </div>
                  )}

                  {isOpen && !hasAccounts && (
                    <div className="border-t border-border px-4 py-3">
                      <p className="text-xs text-muted">No accounts</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {excludedAccounts.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenExcluded((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface/60 transition-colors"
          >
            <span className="font-semibold text-muted text-sm">Excluded Accounts</span>
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted tabular-nums">{excludedAccounts.length}</span>
              <ChevronIcon open={openExcluded} />
            </div>
          </button>
          {openExcluded && (
            <div className="border-t border-border divide-y divide-border">
              {excludedAccounts.map((acct) => (
                <AccountRow
                  key={acct.id}
                  acct={acct}
                  selected={selectedAccountId === acct.id}
                  isExcluded
                  isToggling={togglingId === acct.id}
                  onSelect={selectAccount}
                  onToggleExclude={toggleExclude}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AccountRow({
  acct,
  selected,
  isExcluded,
  isToggling,
  onSelect,
  onToggleExclude,
}: {
  acct: AccountNode;
  selected: boolean;
  isExcluded: boolean;
  isToggling: boolean;
  onSelect: (id: string) => void;
  onToggleExclude: (id: string, isExcluded: boolean) => Promise<void>;
}) {
  const body = (
    <>
      {acct.needsAttention && <WarnIcon />}
      <span className="flex-1 min-w-0">
        <span
          className={`block text-sm truncate ${
            selected ? "text-pos font-medium" : "text-foreground"
          }`}
        >
          {acct.name}
          {acct.mask && <span className="ml-1.5 text-xs text-muted">••{acct.mask}</span>}
        </span>
        {acct.note && <span className="block text-xs text-faint truncate">{acct.note}</span>}
      </span>
      <span
        className={`tabular-nums text-sm font-medium ${
          acct.href ? "" : "transition-opacity group-hover/row:opacity-0"
        } ${acct.balance < 0 ? "text-neg" : "text-foreground"}`}
      >
        {fmt(acct.balance)}
      </span>
    </>
  );

  // Debt-only rows have no transaction register to open and nothing to
  // exclude — they're a link straight to the Debt page. Using a real <a> also
  // keeps the tap working on iOS, where onClick handlers lose to the scroller.
  if (acct.href) {
    return (
      <div className="group/row relative transition-colors hover:bg-surface/60">
        <Link href={acct.href} className="w-full flex items-center gap-2.5 px-4 py-3 text-left">
          {body}
        </Link>
      </div>
    );
  }

  return (
    <div
      className={`group/row relative transition-colors ${
        selected ? "bg-pos/10" : "hover:bg-surface/60"
      } ${isExcluded ? "opacity-50" : ""}`}
    >
      <button
        type="button"
        onClick={() => onSelect(acct.id)}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-left"
      >
        {body}
      </button>

      <button
        type="button"
        onClick={() => void onToggleExclude(acct.id, isExcluded)}
        disabled={isToggling}
        title={isExcluded ? "Move back to main accounts" : "Mark as business / exclude from totals"}
        className={`absolute right-3 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded opacity-0 group-hover/row:opacity-100 transition-opacity ${
          isExcluded
            ? "text-muted hover:text-foreground hover:bg-surface"
            : "text-muted hover:text-warn hover:bg-surface"
        } ${isToggling ? "animate-pulse opacity-100" : ""}`}
      >
        <BriefcaseIcon />
      </button>
    </div>
  );
}
