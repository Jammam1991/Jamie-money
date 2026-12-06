"use client";

import { useTransition } from "react";
import { deleteDebtHistory } from "@/lib/debt-actions";
import { fmtMoney, YTD_SNAPSHOT_NOTE, type DebtHistoryEntry, type DebtScope } from "@/lib/debt";

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

export function DebtHistoryTable({
  history,
  accountId,
  scope,
  readOnly = false,
}: {
  history: DebtHistoryEntry[];
  accountId: string;
  scope: DebtScope;
  /** Hide the delete buttons and the "Log payment" hint — a lawyer's view. */
  readOnly?: boolean;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-4 sm:px-5 py-3 border-b border-border">
        <p className="text-sm font-semibold text-foreground">Payment history</p>
        <p className="text-[11px] text-faint mt-0.5">
          {history.length} entr{history.length === 1 ? "y" : "ies"}
        </p>
      </div>

      {history.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm text-muted">No payments logged yet.</p>
          {!readOnly && (
            <p className="text-xs text-faint mt-1">
              Tap &ldquo;Log payment&rdquo; above to record one.
            </p>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="border-b border-border bg-surface/60">
                <Th>Date</Th>
                <Th align="right">Payment</Th>
                <Th align="right">Interest</Th>
                <Th align="right">Balance</Th>
                <Th align="left">Note</Th>
                <Th align="center">Missed</Th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.map((h) => (
                <Row key={h.id} h={h} accountId={accountId} scope={scope} readOnly={readOnly} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Th({ children, align = "left" }: { children: React.ReactNode; align?: "left" | "right" | "center" }) {
  const cls =
    align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";
  return (
    <th className={`text-[10px] font-semibold uppercase tracking-wider text-faint px-3 py-2 ${cls}`}>
      {children}
    </th>
  );
}

function Row({
  h,
  accountId,
  scope,
  readOnly,
}: {
  h: DebtHistoryEntry;
  accountId: string;
  scope: DebtScope;
  readOnly: boolean;
}) {
  const [isDeleting, startDelete] = useTransition();
  function onDelete() {
    if (!confirm("Delete this history entry? Account balance will not be re-synced.")) return;
    startDelete(async () => {
      await deleteDebtHistory(h.id, accountId, scope);
    });
  }
  // A statement's year-to-date interest row: dated Jan 1, carrying the running
  // total for the year and the statement's balance — neither is a Jan 1 fact.
  const isYtdSnapshot = h.note === YTD_SNAPSHOT_NOTE;
  return (
    <tr className="hover:bg-surface/60 transition-colors">
      <td className="px-3 py-2.5 text-foreground whitespace-nowrap">
        {isYtdSnapshot ? `${h.date.slice(0, 4)} to date` : fmtDate(h.date)}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums text-pos">
        {h.payment_made > 0 ? fmtMoney(h.payment_made) : "—"}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums text-neg">
        {h.interest_charged > 0 ? fmtMoney(h.interest_charged) : "—"}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-foreground">
        {isYtdSnapshot ? "—" : fmtMoney(h.balance)}
      </td>
      <td className="px-3 py-2.5 text-muted truncate max-w-[160px]">
        {isYtdSnapshot ? "Year-to-date interest from a statement" : h.note ?? ""}
      </td>
      <td className="px-3 py-2.5 text-center">
        {h.missed_payment && (
          <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-neg bg-neg/10 border border-neg/30 px-1.5 py-0.5 rounded">
            Missed
          </span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right">
        {!readOnly && (
          <button
            onClick={onDelete}
            disabled={isDeleting}
            className="text-faint hover:text-neg text-xs disabled:opacity-50"
            title="Delete entry"
          >
            ✕
          </button>
        )}
      </td>
    </tr>
  );
}