"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVisiblePoll } from "./useVisiblePoll";
import { usePathname, useRouter } from "next/navigation";

type QuarantinedTx = {
  id: string;
  date: string;
  payee: string;
  amount: number;
  status: string;
  category: string | null;
  plaid_account_id_raw: string;
};

type PlaidAccount = {
  id: string;
  label: string;
  scope: string;
};

export function QuarantineBadge() {
  const router = useRouter();
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [txs, setTxs] = useState<QuarantinedTx[]>([]);
  const [accounts, setAccounts] = useState<PlaidAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Poll count every 60s, but only while the tab is in front (useVisiblePoll).
  useVisiblePoll(
    useCallback(async () => {
      try {
        const res = await fetch("/api/quarantine", { cache: "no-store" });
        if (!res.ok) return;
        const j = await res.json();
        setCount(j.count ?? 0);
      } catch {}
    }, []),
    60_000,
    [pathname],
  );

  // Close on outside click / Escape
  useEffect(() => {
    if (!open) return;
    function onMouse(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onMouse);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function handleOpen() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setLoading(true);
    try {
      const [txRes, acctRes] = await Promise.all([
        fetch("/api/quarantine", { cache: "no-store" }),
        fetch("/api/quarantine/accounts", { cache: "no-store" }),
      ]);
      if (txRes.ok) {
        const j = await txRes.json();
        setTxs(j.transactions ?? []);
        setCount(j.count ?? 0);
      }
      if (acctRes.ok) {
        const j = await acctRes.json();
        setAccounts(j.accounts ?? []);
      }
    } catch {}
    setLoading(false);
  }

  async function handleAssign(txId: string) {
    const accountId = selectedAccount[txId];
    if (!accountId) return;
    setBusy(txId);
    try {
      const res = await fetch(`/api/quarantine/${txId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      if (res.ok) {
        setTxs((prev) => prev.filter((t) => t.id !== txId));
        setCount((c) => Math.max(0, c - 1));
        router.refresh();
      }
    } catch {}
    setBusy(null);
  }

  async function handleDismiss(txId: string) {
    setBusy(txId);
    try {
      const res = await fetch(`/api/quarantine/${txId}`, { method: "DELETE" });
      if (res.ok) {
        setTxs((prev) => prev.filter((t) => t.id !== txId));
        setCount((c) => Math.max(0, c - 1));
      }
    } catch {}
    setBusy(null);
  }

  if (count === 0 && !open) return null;

  const badge = count > 99 ? "99+" : count > 0 ? String(count) : null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={handleOpen}
        title="Transactions needing attention"
        aria-label="Quarantined transactions"
        aria-haspopup="true"
        aria-expanded={open}
        className={`relative p-2 rounded-md transition-colors hover:bg-surface ${open ? "bg-surface" : ""}`}
        style={{ color: "var(--sidebar-muted)" }}
      >
        {/* Warning triangle icon */}
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        </svg>
        {badge && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* Mobile backdrop — taps to dismiss */}
          <div
            className="fixed inset-0 bg-black/40 z-[55] sm:hidden"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            role="dialog"
            aria-label="Transactions needing attention"
            className="fixed left-2 right-2 top-14 max-h-[calc(100dvh-4.5rem)] rounded-xl shadow-2xl overflow-hidden z-[60] flex flex-col sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:max-h-none sm:z-50"
            style={{ background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
          >
          {/* Header */}
          <div className="flex items-center justify-between px-4 pt-3.5 pb-2.5 gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold truncate" style={{ color: "var(--sidebar-text)" }}>
                Unrecognized account transactions
              </p>
              <p className="text-[11px] mt-0.5" style={{ color: "var(--sidebar-muted)" }}>
                These came from Plaid but the account isn&apos;t set up yet
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href="/settings/accounts"
                className="text-[11px] font-semibold hover:underline whitespace-nowrap"
                style={{ color: "var(--sidebar-muted)" }}
                onClick={() => setOpen(false)}
              >
                + Add account
              </a>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="sm:hidden p-1 rounded-md hover:bg-surface"
                style={{ color: "var(--sidebar-muted)" }}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--sidebar-border)" }} />

          {loading ? (
            <div className="px-4 py-8 text-center text-xs" style={{ color: "var(--sidebar-muted)" }}>
              Loading…
            </div>
          ) : txs.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-xl mb-1">✓</p>
              <p className="text-xs font-semibold" style={{ color: "var(--sidebar-text)" }}>All clear</p>
            </div>
          ) : (
            <ul className="flex-1 overflow-y-auto divide-y sm:max-h-[420px]" style={{ borderColor: "var(--sidebar-border)" }}>
              {txs.map((tx) => (
                <li key={tx.id} className="px-4 py-3 space-y-2">
                  {/* Transaction info */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate" style={{ color: "var(--sidebar-text)" }}>
                        {tx.payee}
                      </p>
                      <p className="text-[11px]" style={{ color: "var(--sidebar-muted)" }}>
                        {tx.date} · {tx.status}
                      </p>
                      <p className="text-[10px] mt-0.5 font-mono truncate" style={{ color: "var(--sidebar-muted)", opacity: 0.6 }}>
                        Plaid acct: {tx.plaid_account_id_raw}
                      </p>
                    </div>
                    <p className={`text-xs font-bold shrink-0 ${tx.amount < 0 ? "text-neg" : "text-pos"}`}>
                      {tx.amount < 0 ? "-" : "+"}${Math.abs(tx.amount).toFixed(2)}
                    </p>
                  </div>

                  {/* Assign to account */}
                  <div className="flex gap-2 items-center">
                    <select
                      className="flex-1 text-[11px] rounded-md px-2 py-1.5 min-w-0"
                      style={{
                        background: "var(--sidebar-active)",
                        color: "var(--sidebar-text)",
                        border: "1px solid var(--sidebar-border)",
                      }}
                      value={selectedAccount[tx.id] ?? ""}
                      onChange={(e) => setSelectedAccount((s) => ({ ...s, [tx.id]: e.target.value }))}
                    >
                      <option value="">Pick an account…</option>
                      {(["business", "personal"] as const).map((scope) => {
                        const group = accounts.filter((a) => a.scope === scope);
                        if (!group.length) return null;
                        return (
                          <optgroup key={scope} label={scope === "business" ? "Business" : "Personal"}>
                            {group.map((a) => (
                              <option key={a.id} value={a.id}>{a.label}</option>
                            ))}
                          </optgroup>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedAccount[tx.id] || busy === tx.id}
                      onClick={() => handleAssign(tx.id)}
                      className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md transition-opacity disabled:opacity-40"
                      style={{ background: "var(--accent)", color: "#fff" }}
                    >
                      {busy === tx.id ? "…" : "Assign"}
                    </button>
                    <button
                      type="button"
                      disabled={busy === tx.id}
                      onClick={() => handleDismiss(tx.id)}
                      className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md transition-opacity disabled:opacity-40 hover:bg-surface"
                      style={{ color: "var(--sidebar-muted)" }}
                    >
                      Dismiss
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </div>
        </>
      )}
    </div>
  );
}