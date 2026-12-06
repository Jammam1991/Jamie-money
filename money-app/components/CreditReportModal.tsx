"use client";

import { useRef, useState, useTransition } from "react";
import { logCreditReportUpdate } from "@/lib/debt-actions";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

export function CreditReportModal({
  accountId,
  currentBalance,
  currentApr,
  currentMinPayment,
  creditReportDay,
}: {
  accountId: string;
  currentBalance: number;
  currentApr: number;
  currentMinPayment: number;
  creditReportDay: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [missed, setMissed] = useState(false);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  function handleSubmit(formData: FormData) {
    formData.set("missed_payment", String(missed));
    startTransition(async () => {
      await logCreditReportUpdate(formData);
      formRef.current?.reset();
      setMissed(false);
      setOpen(false);
    });
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="text-sm font-semibold px-4 py-2 rounded-lg bg-inverted text-white hover:bg-inverted transition-colors shadow-sm"
      >
        Credit report update
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Credit report update</h2>
                {creditReportDay && (
                  <p className="text-[11px] text-faint mt-0.5">
                    Reports on the {ordinal(creditReportDay)} of each month
                  </p>
                )}
              </div>
              <button
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form ref={formRef} action={handleSubmit} className="p-5 space-y-4">
              <input type="hidden" name="account_id" value={accountId} />

              <p className="text-[11px] text-faint">
                Recording update on:{" "}
                <span className="font-medium text-muted">{todayISO()}</span>
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Date on credit report *</label>
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={todayISO()}
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>New balance ($) *</label>
                  <input
                    name="balance"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    defaultValue={currentBalance.toFixed(2)}
                    className={INPUT}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Min payment due ($)</label>
                  <input
                    name="min_monthly_payment"
                    type="number"
                    min="0"
                    step="0.01"
                    defaultValue={currentMinPayment.toFixed(2)}
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>Status</label>
                  <select
                    value={missed ? "late" : "on_time"}
                    onChange={(e) => setMissed(e.target.value === "late")}
                    className={INPUT}
                  >
                    <option value="on_time">Paid / On time</option>
                    <option value="late">Late / Missed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Interest charged ($)</label>
                  <input
                    name="interest_charged"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>APR (%)</label>
                  <input
                    name="interest_rate"
                    type="number"
                    min="0"
                    step="0.01"
                    defaultValue={currentApr.toString()}
                    className={INPUT}
                  />
                </div>
              </div>

              <div>
                <label className={LABEL}>Note</label>
                <input name="note" type="text" placeholder="Optional" className={INPUT} />
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 py-2 text-sm font-semibold bg-inverted text-white rounded-lg hover:bg-inverted disabled:opacity-50 transition-colors"
                >
                  {isPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}