"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type UnclaimedRow = { account: string; count: number };

type Props = {
  accountId: string;
  accountName: string;
  claimedCount: number;
};

// "Claim transactions" affordance shown next to each account on
// /settings/accounts. Lets the user attach legacy CSV-imported transactions
// (whose `account` is a free-text string) to a real plaid_accounts row.
export function ClaimTransactionsModal({ accountId, accountName, claimedCount }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unclaimed, setUnclaimed] = useState<UnclaimedRow[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await fetch("/api/accounts/claim", { method: "GET" });
        const j = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          setError(j.error ?? "Failed to load");
          setUnclaimed([]);
          return;
        }
        setUnclaimed(j.unclaimed ?? []);
        // Pre-tick any string that exactly matches the account name (case-ins).
        const auto = new Set<string>();
        for (const row of j.unclaimed ?? []) {
          if (row.account.trim().toLowerCase() === accountName.trim().toLowerCase()) {
            auto.add(row.account);
          }
        }
        setPicked(auto);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, accountName]);

  function togglePick(account: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(account)) next.delete(account);
      else next.add(account);
      return next;
    });
  }

  async function claim() {
    if (picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/accounts/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          account_strings: [...picked],
        }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Claim failed");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Claim failed");
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (!confirm(`Release ${claimedCount} transaction${claimedCount === 1 ? "" : "s"} from ${accountName}? They'll go back to unclaimed.`)) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/accounts/claim", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Release failed");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Release failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[10px] uppercase tracking-wider text-muted hover:text-accent font-semibold"
        title="Attach CSV transactions to this account"
      >
        {claimedCount > 0 ? `${claimedCount} tx` : "Link tx"}
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card border border-border rounded-xl w-full max-w-lg shadow-xl flex flex-col max-h-[80vh]">
            <div className="flex items-start justify-between px-5 py-4 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Link transactions to {accountName}</h2>
                <p className="text-xs text-muted mt-0.5">
                  Picks transactions whose CSV &ldquo;Account&rdquo; column matches one you check below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none ml-3"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3">
              {loading ? (
                <p className="text-sm text-muted py-6 text-center">Loading…</p>
              ) : unclaimed.length === 0 ? (
                <p className="text-sm text-muted py-6 text-center">
                  No unclaimed transactions. All imported rows are already linked to an account.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {unclaimed.map((row) => {
                    const isPicked = picked.has(row.account);
                    return (
                      <li key={row.account}>
                        <label className="flex items-center gap-3 py-2.5 cursor-pointer hover:bg-surface rounded-md px-2">
                          <input
                            type="checkbox"
                            checked={isPicked}
                            onChange={() => togglePick(row.account)}
                            className="w-4 h-4 accent-indigo-600"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">{row.account}</p>
                          </div>
                          <span className="text-xs text-faint tabular-nums">
                            {row.count} tx
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}

              {error && (
                <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2 mt-3">
                  {error}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-border bg-surface/60">
              <div>
                {claimedCount > 0 && (
                  <button
                    type="button"
                    onClick={release}
                    disabled={busy}
                    className="text-xs font-semibold text-neg hover:text-neg px-2 py-1 rounded-md hover:bg-neg/10 disabled:opacity-50"
                    title={`Release ${claimedCount} currently-attached transactions`}
                  >
                    Release {claimedCount}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3.5 py-1.5 text-sm text-muted border border-border rounded-lg hover:bg-surface"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={claim}
                  disabled={busy || picked.size === 0}
                  className="px-3.5 py-1.5 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busy ? "Linking…" : `Link ${picked.size || ""}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}