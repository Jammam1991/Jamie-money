"use client";

import { useState, useEffect, useTransition, useRef } from "react";
import { useRouter } from "next/navigation";
import { startPersonalReconciliation, getLastPersonalReconciliationInfo, hasLaterPersonalReconciliation } from "./actions";
import { nextStatementDates, prevStatementDates, oneMonthAfter } from "./nextStatement";
import { StatementBalancePrompt } from "@/components/StatementBalancePrompt";

type Anchor = { start: string | null; end: string | null; clearedBalance: number | null } | null;

export function StartPersonalReconciliationForm({
  accounts,
  defaultAccount = "",
  anchor = null,
}: {
  accounts: { name: string; label: string }[];
  defaultAccount?: string;
  anchor?: Anchor;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [account, setAccount] = useState(defaultAccount);
  const [beginBalance, setBeginBalance] = useState("");
  const [balance, setBalance] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  // This form persists across Finish → redirect navigations (same route,
  // new search params — no remount), so track WHICH anchor was last used
  // by its own identity rather than a plain boolean; otherwise the second
  // finish-and-redirect in a row would never re-trigger the anchor branch.
  const lastAnchorKey = useRef<string | null>(null);
  // Ending-balance prompt: opens (once per account+period) whenever the form
  // auto-continues to the NEXT month, so the user can preset the new
  // statement's ending balance instead of hunting for the field.
  const [promptEnd, setPromptEnd] = useState<string | null>(null);
  const promptedKey = useRef<string | null>(null);
  const accountLabel = accounts.find((a) => a.name === account)?.label ?? account;
  const openBalancePrompt = (periodEnd: string) => {
    const key = `${account}|${periodEnd}`;
    if (promptedKey.current === key) return;
    promptedKey.current = key;
    setPromptEnd(periodEnd);
  };

  useEffect(() => {
    if (defaultAccount) setAccount(defaultAccount);
  }, [defaultAccount]);

  useEffect(() => {
    if (!account) { setBeginBalance(""); return; }
    let cancelled = false;
    // Fresh account/period → clear any previously typed ending balance so it
    // never bleeds from one statement (or account) into the next.
    setBalance("");
    const activeAnchor = anchor?.end ? anchor : null;
    const anchorKey = activeAnchor ? `${account}|${activeAnchor.start}|${activeAnchor.end}` : null;

    async function fill() {
      if (activeAnchor && anchorKey && anchorKey !== lastAnchorKey.current && account === defaultAccount) {
        lastAnchorKey.current = anchorKey;
        // Working backward through a history gap? If something later than
        // this statement is already reconciled, suggest the period BEFORE
        // it instead of after — that's the direction of the remaining gap.
        const laterExists = await hasLaterPersonalReconciliation(account, activeAnchor.end as string);
        if (cancelled) return;
        if (laterExists) {
          const prev = prevStatementDates(activeAnchor.start, activeAnchor.end);
          if (prev) { setStartDate(prev.start); setEndDate(prev.end); }
          setBeginBalance(""); // unknown — auto-calculate from ledger history
          return;
        }
        const next = nextStatementDates(activeAnchor.start, activeAnchor.end);
        if (next) { setStartDate(next.start); setEndDate(next.end); openBalancePrompt(next.end); }
        setBeginBalance(activeAnchor.clearedBalance !== null ? String(activeAnchor.clearedBalance) : "");
        return;
      }
      const info = await getLastPersonalReconciliationInfo(account);
      if (cancelled) return;
      setBeginBalance(info.clearedBalance !== null ? String(info.clearedBalance) : "");
      const next = nextStatementDates(info.lastStartDate, info.lastEndDate);
      if (next) {
        setStartDate(next.start);
        setEndDate(next.end);
      }
      // NOTE: no balance prompt here. This branch also runs on plain page load
      // (preselected account), and popping a modal then would be jarring. The
      // prompt only fires on the anchor branch above — i.e. right after you
      // Finish a statement and the form advances to the next month.
    }
    fill();
    return () => { cancelled = true; };
  // openBalancePrompt is a stable inline guard keyed by account+period; adding it
  // would re-run this effect every render without changing behavior.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, anchor, defaultAccount]);

  return (
    <>
    <StatementBalancePrompt
      open={promptEnd !== null}
      accountLabel={accountLabel}
      periodEnd={promptEnd ?? ""}
      onConfirm={(v) => { setBalance(v); setPromptEnd(null); }}
      onSkip={() => setPromptEnd(null)}
    />
    <form
      action={(fd) => {
        setErr(null);
        startTransition(async () => {
          const r = await startPersonalReconciliation(fd);
          if (!r.ok) setErr(r.message ?? "Failed");
          else if (r.id) router.push(`/personal/reconcile/${r.id}`);
        });
      }}
      className="bg-card rounded-2xl border border-border shadow-sm p-5 space-y-3"
    >
      <h3 className="text-sm font-semibold text-foreground">Start a new reconciliation</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block sm:col-span-2">
          <span className="text-xs font-medium text-foreground">Account *</span>
          {accounts.length > 0 ? (
            <select
              name="account"
              required
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
            >
              <option value="">— pick account —</option>
              {accounts.map((a) => <option key={a.name} value={a.name}>{a.label}</option>)}
            </select>
          ) : (
            <input
              type="text"
              name="account"
              required
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              placeholder="e.g. Chase Sapphire, Barclays"
              className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
            />
          )}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-foreground">Statement start date</span>
          <input
            type="date"
            name="statement_start_date"
            value={startDate}
            onChange={(e) => {
              const v = e.target.value;
              setStartDate(v);
              if (v) setEndDate(oneMonthAfter(v));
            }}
            className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
          />
          <span className="block mt-1 text-xs text-faint">Helps compute your opening balance.</span>
        </label>
        <label className="block">
          <span className="text-xs font-medium text-foreground">Statement end date *</span>
          <input
            type="date"
            name="statement_end_date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
          />
        </label>
        <label className="block sm:col-span-2">
          <span className="text-xs font-medium text-foreground">Statement beginning balance</span>
          <input
            type="number"
            step="0.01"
            name="statement_beginning_balance"
            value={beginBalance}
            onChange={(e) => setBeginBalance(e.target.value)}
            placeholder="Auto if blank"
            className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
          />
          <span className="block mt-1 text-xs text-faint">
            {beginBalance !== "" ? "From your last reconciliation — edit or clear to override." : "Leave blank to auto-calculate."}
          </span>
        </label>
        <label className="block sm:col-span-2">
          <span className="text-xs font-medium text-foreground">Statement ending balance *</span>
          <input
            type="number"
            step="0.01"
            name="statement_balance"
            required
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            placeholder="Ending balance from your bank statement"
            className="mt-1 block w-full px-3 py-1.5 text-sm border-2 border-accent/40 rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
          />
          <span className="block mt-1 text-xs text-faint">
            Bank/checking accounts: positive number. Credit cards: enter the amount you owe as a positive number.
          </span>
        </label>
      </div>
      {err && <p className="text-sm text-neg">{err}</p>}
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isPending}
          className="px-4 py-1.5 text-sm rounded-md bg-accent hover:opacity-90 text-white font-semibold disabled:opacity-50"
        >
          {isPending ? "Starting…" : "Start reconciling"}
        </button>
      </div>
    </form>
    </>
  );
}
