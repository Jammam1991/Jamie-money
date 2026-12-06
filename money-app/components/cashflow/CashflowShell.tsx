"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { CfAcctOption, CfAcctProjection, CfActions, CfHiddenAccount, CfTransferAcctOption } from "./types";
import { CfAccountSection } from "./CfAccountSection";
import { CfOutlook } from "./CfOutlook";
import { CfArrangePanel } from "./CfArrangePanel";
import { CfCombinedSection } from "./CfCombinedSection";
import { AddOneTxButton } from "@/components/AddOneTxButton";

/**
 * The Cash Flow page frame.
 *
 * Two things live here and nowhere else: WHICH accounts you're looking at (the
 * chip row) and HOW they're laid out (Arrange mode). Everything about a single
 * account — its balance, its rows, its edits — belongs to CfAccountSection.
 */

// The chosen account is remembered per side; Business and Personal have
// different account keys, so one shared slot would reset the other every visit.
const listeners = new Set<() => void>();

/** Stored value meaning "the user deliberately chose All accounts". */
const ALL_ACCOUNTS = "__all__";
/** Stored value meaning "show the merged Combined ledger". */
const COMBINED = "__combined__";

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function readRaw(key: string): string {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

function writeRaw(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

/** Merge a saved order with the accounts actually on screen: keep saved paths
 *  that still exist (in saved order), then append newly-connected accounts at
 *  the end so they never disappear. */
function reconcileOrder(saved: string[] | null | undefined, paths: string[]): string[] {
  if (!saved || saved.length === 0) return paths;
  const valid = saved.filter((p) => paths.includes(p));
  if (valid.length === 0) return paths;
  return [...valid, ...paths.filter((p) => !valid.includes(p))];
}

export function CashflowShell({
  accountProjections,
  acctOptions,
  transferAcctOptions,
  hiddenAccounts,
  actions,
  defaultPath,
  createEntry,
  createTransfer,
  searchEndpoint,
  badge,
  headerExtras,
  layoutKey,
  initialAccountOrder = null,
}: {
  accountProjections: CfAcctProjection[];
  acctOptions: CfAcctOption[];
  /** Every account a Transfer can move between — falls back to acctOptions when omitted. */
  transferAcctOptions?: CfTransferAcctOption[];
  hiddenAccounts: CfHiddenAccount[];
  actions: CfActions;
  defaultPath?: string;
  createEntry: (
    label: string,
    amount: number,
    cadence: string,
    date?: string,
    accountPath?: string,
  ) => Promise<void>;
  /** Two-legged move between two of this side's accounts. */
  createTransfer?: (
    label: string,
    amount: number,
    cadence: string,
    date: string | undefined,
    from: { path: string; label: string },
    to: { path: string; label: string },
  ) => Promise<void>;
  /** Endpoint the "Add transaction" dialog searches for past transactions. */
  searchEndpoint?: string;
  /** Small pill next to the title (e.g. the active person on Personal). */
  badge?: string;
  /** Side-specific header buttons (P&L link, Sync, …). */
  headerExtras?: ReactNode;
  /**
   * Cookie slot for the account order. Scoped per side (and per person on
   * Personal) so switching people doesn't overwrite another person's layout.
   * Omit to disable reordering.
   */
  layoutKey?: string;
  /**
   * Saved order read from the cookie on the server, so the first paint is
   * already in the user's order — no post-hydration reshuffle.
   */
  initialAccountOrder?: string[] | null;
}) {
  const storageKey = `cf_selected_account_path:${actions.side}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(storageKey), () => "");
  const [arranging, setArranging] = useState(false);

  // "All accounts" is stored as a sentinel, not "" — an empty string is
  // indistinguishable from "nothing saved yet", which made the picker snap back
  // to `defaultPath` every time All accounts was chosen.
  const selected =
    raw === ALL_ACCOUNTS
      ? ""
      : raw === COMBINED
        ? COMBINED
        : raw && accountProjections.some((a) => a.path === raw)
          ? raw
          : defaultPath && accountProjections.some((a) => a.path === defaultPath)
            ? defaultPath
            : "";

  // ── Account order ──────────────────────────────────────────────────────────
  const [savedOrder, setSavedOrder] = useState<string[] | null>(initialAccountOrder);
  // Switching person re-renders this component with a different layoutKey and a
  // different saved order; adopt the new one instead of keeping stale state.
  const [prevLayoutKey, setPrevLayoutKey] = useState(layoutKey);
  if (prevLayoutKey !== layoutKey) {
    setPrevLayoutKey(layoutKey);
    setSavedOrder(initialAccountOrder);
  }

  // Account paths contain spaces and colons, so key the memo on a separator
  // that cannot appear inside one.
  const pathKey = accountProjections.map((a) => a.path).join("\u0000");
  const order = useMemo(
    () => reconcileOrder(savedOrder, pathKey === "" ? [] : pathKey.split("\u0000")),
    [savedOrder, pathKey],
  );
  const byPath = new Map(accountProjections.map((a) => [a.path, a]));
  const ordered = order.map((p) => byPath.get(p)).filter(Boolean) as CfAcctProjection[];

  function saveOrder(next: string[]) {
    setSavedOrder(next);
    if (!layoutKey) return;
    // Persist to the same cookie store the dashboard uses so the SERVER renders
    // this order next load. A plain fetch (not a Server Action) avoids Next
    // re-rendering the tree and yanking the scroll position.
    void fetch("/api/dashboard-layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storageKey: layoutKey, order: next, collapsed: {} }),
    }).catch(() => {});
  }

  const visible = selected && selected !== COMBINED ? ordered.filter((a) => a.path === selected) : ordered;
  const canArrange = !!layoutKey || hiddenAccounts.length > 0;
  // Cards/LOCs carry debt, not cash — combining is bank-only. See lib/cashflow-combine.ts.
  const bankAccounts = ordered.filter((a) => a.type === "bank");

  return (
    <>
      <div className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between gap-3 flex-wrap pt-3 pb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-2xl font-bold text-foreground">Cash Flow</h1>
              {badge && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-accent/10 text-accent font-semibold">{badge}</span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {!arranging && (
                <AddOneTxButton
                  createEntry={createEntry}
                  createTransfer={createTransfer}
                  searchEndpoint={searchEndpoint}
                  acctOptions={acctOptions}
                  transferAcctOptions={transferAcctOptions}
                  selectedPath={selected && selected !== COMBINED ? selected : undefined}
                />
              )}
              {canArrange && (
                <button
                  type="button"
                  onClick={() => setArranging((v) => !v)}
                  className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                    arranging
                      ? "border-accent bg-accent text-white"
                      : "border-border bg-card text-muted hover:bg-surface"
                  }`}
                >
                  {!arranging && (
                    <svg width="10" height="12" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
                      <circle cx="4.5" cy="3" r="1.5" />
                      <circle cx="4.5" cy="8" r="1.5" />
                      <circle cx="4.5" cy="13" r="1.5" />
                      <circle cx="9.5" cy="3" r="1.5" />
                      <circle cx="9.5" cy="8" r="1.5" />
                      <circle cx="9.5" cy="13" r="1.5" />
                    </svg>
                  )}
                  {arranging ? "Done" : "Arrange"}
                  {!arranging && hiddenAccounts.length > 0 && (
                    <span className="rounded-full bg-warn/20 text-warn px-1.5 text-[10px] font-bold">
                      {hiddenAccounts.length}
                    </span>
                  )}
                </button>
              )}
              {headerExtras}
            </div>
          </div>

          {/* Account filter — one tap, no dropdown to open first. */}
          {!arranging && ordered.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto pb-2.5 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Chip active={selected === ""} onClick={() => writeRaw(storageKey, ALL_ACCOUNTS)}>
                All
              </Chip>
              {bankAccounts.length > 1 && (
                <Chip active={selected === COMBINED} onClick={() => writeRaw(storageKey, COMBINED)}>
                  Combined
                </Chip>
              )}
              {ordered.map((a) => (
                <Chip key={a.path} active={selected === a.path} onClick={() => writeRaw(storageKey, a.path)}>
                  {a.name}
                </Chip>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="p-4 sm:p-6 max-w-4xl mx-auto">
        {/* Every projected account, not just the selected one — the question
            is whether ANYTHING runs short, and the answer should not depend on
            which tab happens to be open. Hidden while arranging, where the
            page is about layout rather than the forecast. */}
        {!arranging && accountProjections.length > 0 && (
          <CfOutlook accounts={accountProjections} />
        )}
        {arranging ? (
          <CfArrangePanel
            accounts={accountProjections}
            order={order}
            onReorder={saveOrder}
            hidden={hiddenAccounts}
            actions={actions}
            onDone={() => setArranging(false)}
          />
        ) : accountProjections.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center">
            <p className="text-sm font-semibold text-foreground">No accounts to show</p>
            <p className="text-xs text-muted mt-1">
              {hiddenAccounts.length > 0
                ? "They're all hidden — tap Arrange to bring one back."
                : "Connect an account to see a forecast."}
            </p>
          </div>
        ) : selected === COMBINED ? (
          <CfCombinedSection
            accounts={bankAccounts}
            storageKey={`cf_combined_paths:${layoutKey ?? actions.side}`}
          />
        ) : (
          <div className="space-y-4">
            {visible.map((acct) => (
              <CfAccountSection
                key={acct.path}
                acct={acct}
                acctOptions={acctOptions}
                actions={actions}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
        active
          ? "border-accent bg-accent/15 text-accent"
          : "border-border bg-card text-muted hover:bg-surface"
      }`}
    >
      {children}
    </button>
  );
}
