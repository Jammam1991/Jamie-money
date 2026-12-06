"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startPersonalReconciliation, getLastPersonalReconciliationInfo, getOpenPersonalReconciliation } from "./actions";
import { nextStatementDates, oneMonthAfter } from "./nextStatement";

export function PersonalReconcileStarter({
  accounts,
  currentAccount,
  todayISO,
}: {
  accounts: { name: string; label: string }[];
  currentAccount: string | null;
  todayISO: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [openRecon, setOpenRecon] = useState<{ id: string; account: string; endDate: string } | null | "loading">("loading");

  const preselect = currentAccount && accounts.some((a) => a.name === currentAccount) ? currentAccount : "";
  const [account, setAccount] = useState(preselect);
  const [endDate, setEndDate] = useState(todayISO);
  const [startDate, setStartDate] = useState("");
  const [beginBalance, setBeginBalance] = useState("");
  const [balance, setBalance] = useState("");

  useEffect(() => {
    if (!account) { setBeginBalance(""); return; }
    let cancelled = false;
    getLastPersonalReconciliationInfo(account).then((info) => {
      if (cancelled) return;
      setBeginBalance(info.clearedBalance !== null ? String(info.clearedBalance) : "");
      const next = nextStatementDates(info.lastStartDate, info.lastEndDate);
      if (next) {
        setStartDate(next.start);
        setEndDate(next.end);
      }
    });
    return () => { cancelled = true; };
  }, [account]);

  useEffect(() => {
    let cancelled = false;
    getOpenPersonalReconciliation(currentAccount ?? undefined).then((r) => {
      if (!cancelled) setOpenRecon(r);
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit() {
    if (!account) { setErr("Pick an account."); return; }
    if (!endDate) { setErr("Statement end date is required."); return; }
    const fd = new FormData();
    fd.set("account", account);
    fd.set("statement_end_date", endDate);
    if (startDate) fd.set("statement_start_date", startDate);
    if (beginBalance) fd.set("statement_beginning_balance", beginBalance);
    fd.set("statement_balance", balance);
    start(async () => {
      const r = await startPersonalReconciliation(fd);
      if (r.ok && r.id) router.push(`/personal/reconcile/${r.id}`);
      else setErr(r.message ?? "Could not start.");
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-border bg-card text-[10px] font-medium text-muted hover:bg-surface"
        title="Reconcile an account against a statement"
      >
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
        Reconcile
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 z-30 w-80 bg-card border border-border rounded-xl shadow-xl p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">Start reconciliation</span>
            <button type="button" onClick={() => setOpen(false)} className="text-faint hover:text-foreground text-sm leading-none">✕</button>
          </div>

          {openRecon && openRecon !== "loading" && (
            <div className="rounded-lg border border-accent/40 bg-accent/10 p-2.5 space-y-1.5">
              <p className="text-[11px] font-semibold text-accent">In-progress reconciliation</p>
              <p className="text-[11px] text-muted leading-snug">
                {openRecon.account} · through {openRecon.endDate}
              </p>
              <button
                type="button"
                onClick={() => { setOpen(false); router.push(`/personal/reconcile/${openRecon.id}`); }}
                className="w-full px-3 py-1.5 text-xs rounded-md bg-accent hover:bg-accent/90 text-white font-semibold"
              >
                Continue →
              </button>
            </div>
          )}

          <p className="text-[10px] text-faint font-medium uppercase tracking-wider">
            {openRecon && openRecon !== "loading" ? "Or start a new one" : "New reconciliation"}
          </p>

          {err && <div className="bg-neg/10 border border-neg/30 text-neg text-[11px] rounded-md p-1.5">{err}</div>}

          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-faint">Account</span>
            <select
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-foreground"
            >
              <option value="">— pick —</option>
              {accounts.map((a) => (
                <option key={a.name} value={a.name}>{a.label}</option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-faint">Start (auto)</span>
              <input type="date" value={startDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setStartDate(v);
                  if (v) setEndDate(oneMonthAfter(v));
                }}
                className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-foreground" />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-faint">End date *</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-foreground" />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-faint">Statement beginning balance</span>
            <input type="text" inputMode="decimal" value={beginBalance} onChange={(e) => setBeginBalance(e.target.value)}
              placeholder="Auto if blank"
              className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-foreground" />
            <span className="text-[10px] text-faint">
              {beginBalance !== "" ? "From your last reconciliation — edit or clear to override." : "Leave blank to auto-calculate."}
            </span>
          </label>

          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-faint">Statement ending balance *</span>
            <input type="text" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)}
              placeholder="From your statement"
              className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-xs text-foreground" />
          </label>

          <p className="text-[10px] text-faint leading-snug">
            Leave <span className="font-medium">Start</span> blank — it auto-continues from your last finished statement on this account.
          </p>

          <button
            type="button"
            disabled={pending}
            onClick={submit}
            className="w-full px-3 py-1.5 text-xs rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
          >
            {pending ? "Starting…" : "Start reconciling →"}
          </button>
        </div>
      )}
    </div>
  );
}
