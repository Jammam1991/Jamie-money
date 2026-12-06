"use client";

import { useState } from "react";
import { EditDebtAccountForm } from "@/components/EditDebtAccountForm";
import { DEBT_TYPE_LABEL, type DebtAccount } from "@/lib/debt";

function scopeLabel(s: string): string {
  if (s === "chris") return "Chris";
  if (s === "jamie") return "Jamie";
  if (s === "joint") return "Joint";
  if (s === "lennon") return "Lennon";
  if (s === "business") return "Business";
  return s;
}

function fmtMoney(n: number) {
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function AccountEditToggle({
  account,
  sections,
}: {
  account: DebtAccount;
  sections?: string[];
}) {
  const [editing, setEditing] = useState(false);

  const chips = [
    DEBT_TYPE_LABEL[account.type],
    scopeLabel(account.scope),
    account.min_monthly_payment > 0 ? `Min ${fmtMoney(account.min_monthly_payment)}/mo` : null,
    account.opened_date
      ? `Opened ${new Date(account.opened_date + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" })}`
      : null,
    account.credit_report_day != null ? `Reports day ${account.credit_report_day}` : null,
    account.section ? `${account.section}` : null,
  ].filter(Boolean) as string[];

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm px-4 py-3 sm:px-5">
      <div className="flex items-center justify-between gap-3">
        {/* Compact summary */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          {chips.map((chip, i) => (
            <span key={i} className="flex items-center gap-2">
              {i > 0 && <span className="text-faint text-xs select-none">·</span>}
              <span className="text-xs text-muted">{chip}</span>
            </span>
          ))}
          {account.notes && (
            <span className="flex items-center gap-2">
              <span className="text-faint text-xs select-none">·</span>
              <span className="text-xs text-faint italic truncate max-w-[200px]">{account.notes}</span>
            </span>
          )}
        </div>

        {/* Pencil / close toggle */}
        <button
          type="button"
          onClick={() => setEditing((e) => !e)}
          title={editing ? "Close" : "Edit account"}
          className="shrink-0 p-1.5 rounded-lg text-faint hover:text-muted hover:bg-surface transition-colors"
        >
          {editing ? (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
          )}
        </button>
      </div>

      {editing && (
        <div className="mt-4 pt-4 border-t border-border">
          <EditDebtAccountForm account={account} sections={sections} />
        </div>
      )}
    </div>
  );
}