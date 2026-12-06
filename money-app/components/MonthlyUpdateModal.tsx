"use client";

import { useState, useTransition } from "react";
import { bulkCreditReportUpdate } from "@/lib/debt-actions";
import { DEBT_TYPE_COLOR, fmtMoney, type DebtAccount } from "@/lib/debt";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function todayDisplay(): string {
  return new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

type RowState = {
  balance: string;
  minPayment: string;
  status: "on_time" | "late";
};

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

export function MonthlyUpdateModal({ accounts }: { accounts: DebtAccount[] }) {
  const [open, setOpen] = useState(false);
  const [cbDate, setCbDate] = useState(todayISO());
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      accounts.map((a) => [
        a.id,
        {
          balance: a.balance.toFixed(2),
          minPayment: a.min_monthly_payment.toFixed(2),
          status: "on_time" as const,
        },
      ])
    )
  );
  const [isPending, startTransition] = useTransition();

  function setField(id: string, field: keyof RowState, value: string) {
    setRows((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  }

  function handleOpen() {
    // Reset to current account values each time modal opens
    setRows(
      Object.fromEntries(
        accounts.map((a) => [
          a.id,
          {
            balance: a.balance.toFixed(2),
            minPayment: a.min_monthly_payment.toFixed(2),
            status: "on_time" as const,
          },
        ])
      )
    );
    setCbDate(todayISO());
    setOpen(true);
  }

  function handleSubmit() {
    // Validate that every account has a non-empty, non-zero balance before
    // submitting. Clearing a field produces || 0 which would record a $0
    // snapshot and make the account appear paid off in history.
    const missing = accounts.filter((a) => {
      const raw = rows[a.id]?.balance;
      const parsed = parseFloat(raw);
      return !raw?.trim() || !Number.isFinite(parsed) || parsed <= 0;
    });
    if (missing.length > 0) {
      alert(`Please enter a balance for: ${missing.map((a) => a.name).join(", ")}`);
      return;
    }

    const payload = accounts.map((a) => ({
      accountId: a.id,
      cbDate,
      balance: Math.abs(parseFloat(rows[a.id]?.balance)),
      minPayment: Math.abs(parseFloat(rows[a.id]?.minPayment) || 0),
      missed: rows[a.id]?.status === "late",
    }));

    startTransition(async () => {
      await bulkCreditReportUpdate(payload);
      setOpen(false);
    });
  }

  return (
    <>
      <button
        onClick={handleOpen}
        className="text-sm font-semibold px-4 py-2 rounded-lg bg-surface text-foreground hover:bg-surface transition-colors border border-border"
      >
        Monthly CR Update
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card rounded-xl w-full max-w-2xl shadow-xl max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-start justify-between px-5 py-4 border-b border-border shrink-0">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Monthly credit report update
                </h2>
                <p className="text-[11px] text-muted mt-0.5">
                  Recording on:{" "}
                  <span className="font-medium text-foreground">{todayDisplay()}</span>
                </p>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            {/* Shared CB date */}
            <div className="px-5 pt-4 pb-3 border-b border-border shrink-0">
              <label className={LABEL}>Date on credit report</label>
              <div className="flex items-center gap-3">
                <input
                  type="date"
                  value={cbDate}
                  onChange={(e) => setCbDate(e.target.value)}
                  className="w-44 bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
                />
                <p className="text-[11px] text-faint">
                  The date your credit report shows — may differ from today
                </p>
              </div>
            </div>

            {/* Account rows */}
            <div className="overflow-y-auto flex-1 p-5 space-y-3">
              {accounts.map((a) => {
                const row = rows[a.id];
                const changed =
                  row.balance !== a.balance.toFixed(2) ||
                  row.minPayment !== a.min_monthly_payment.toFixed(2) ||
                  row.status !== "on_time";

                return (
                  <div
                    key={a.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      changed
                        ? "border-accent/30 bg-accent/10"
                        : "border-border bg-surface"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <span
                        className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[a.type]}`}
                        aria-hidden
                      />
                      <p className="text-sm font-semibold text-foreground">{a.name}</p>
                      <p className="text-[11px] text-faint ml-auto">
                        was {fmtMoney(a.balance, { decimals: 0 })}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className={LABEL}>New balance ($)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.balance}
                          onChange={(e) => setField(a.id, "balance", e.target.value)}
                          className={INPUT}
                        />
                      </div>
                      <div>
                        <label className={LABEL}>Min payment due ($)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.minPayment}
                          onChange={(e) => setField(a.id, "minPayment", e.target.value)}
                          className={INPUT}
                        />
                      </div>
                      <div>
                        <label className={LABEL}>Status</label>
                        <select
                          value={row.status}
                          onChange={(e) =>
                            setField(a.id, "status", e.target.value as RowState["status"])
                          }
                          className={INPUT}
                        >
                          <option value="on_time">Paid / On time</option>
                          <option value="late">Late / Missed</option>
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div className="flex gap-3 px-5 py-4 border-t border-border shrink-0">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={isPending || !cbDate}
                className="flex-1 py-2 text-sm font-semibold bg-inverted text-white rounded-lg hover:bg-inverted disabled:opacity-50 transition-colors"
              >
                {isPending
                  ? "Saving…"
                  : `Save all ${accounts.length} account${accounts.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}