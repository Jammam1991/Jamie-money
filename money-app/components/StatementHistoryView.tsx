"use client";

import { useState } from "react";

type TxRow = {
  id: string;
  date: string;
  payee: string | null;
  amount: number;
  category: string | null;
  account: string;
};

type Session = {
  sessionId: string;
  account: string;
  accountLabel: string;
  uploadedAt: string;
  transactions: TxRow[];
  totalDebits: number;
  totalCredits: number;
};

type AccountGroup = {
  label: string;
  sessions: Session[];
};

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string) {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

function fmtUpload(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function categoryShort(cat: string | null) {
  if (!cat) return "—";
  const parts = cat.split(":");
  return parts[parts.length - 1];
}

function SessionCard({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);

  const debitCount = session.transactions.filter(t => t.amount < 0).length;
  const creditCount = session.transactions.filter(t => t.amount >= 0).length;

  // Summarise categories applied
  const cats = [...new Set(session.transactions.map(t => t.category).filter(Boolean))];

  return (
    <div className="border border-border rounded-xl overflow-hidden">
      {/* Session header */}
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface transition-colors text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-faint text-xs shrink-0">
            {fmtUpload(session.uploadedAt)}
          </span>
          <div className="flex flex-wrap gap-1">
            {cats.map(c => (
              <span key={c} className="px-2 py-0.5 bg-pos/10 border border-pos/30 text-pos text-[10px] font-semibold rounded-full">
                {categoryShort(c!)}
              </span>
            ))}
            {cats.length === 0 && (
              <span className="text-xs text-faint">No categories assigned</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-4 shrink-0 ml-3">
          {session.totalDebits > 0 && (
            <span className="text-xs font-semibold text-foreground">−${fmt(session.totalDebits)}</span>
          )}
          {session.totalCredits > 0 && (
            <span className="text-xs font-semibold text-pos">+${fmt(session.totalCredits)}</span>
          )}
          <span className="text-xs text-faint">
            {session.transactions.length} txn{session.transactions.length !== 1 ? "s" : ""}
          </span>
          <svg
            className={`w-4 h-4 text-faint transition-transform ${open ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Transaction detail */}
      {open && (
        <div className="border-t border-border divide-y divide-border bg-surface/40">
          {session.transactions.map(t => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
              <span className="text-faint shrink-0 w-16">{fmtDate(t.date)}</span>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-foreground truncate">{t.payee || "—"}</p>
                {t.category && (
                  <p className="text-faint truncate text-[10px] mt-0.5">{t.category}</p>
                )}
              </div>
              <span className={`font-semibold shrink-0 ${t.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                {t.amount >= 0 ? "+" : "−"}${fmt(Math.abs(t.amount))}
              </span>
            </div>
          ))}
          <div className="px-4 py-2 flex items-center gap-4 text-[10px] text-faint">
            {debitCount > 0 && <span>{debitCount} debit{debitCount !== 1 ? "s" : ""}</span>}
            {creditCount > 0 && <span>{creditCount} credit{creditCount !== 1 ? "s" : ""}</span>}
            <span>Imported {fmtUpload(session.uploadedAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function AccountGroup({ group }: { group: AccountGroup }) {
  const [open, setOpen] = useState(true);

  const totalTxns = group.sessions.reduce((s, sess) => s + sess.transactions.length, 0);
  const totalDebits = group.sessions.reduce((s, sess) => s + sess.totalDebits, 0);

  return (
    <div className="rounded-2xl border border-border overflow-hidden">
      {/* Account header */}
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-5 py-4 bg-card hover:bg-surface transition-colors text-left"
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-surface flex items-center justify-center">
            <svg className="w-4 h-4 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">{group.label}</p>
            <p className="text-xs text-faint">
              {group.sessions.length} upload{group.sessions.length !== 1 ? "s" : ""} · {totalTxns} transaction{totalTxns !== 1 ? "s" : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {totalDebits > 0 && (
            <span className="text-sm font-semibold text-foreground">−${fmt(totalDebits)}</span>
          )}
          <svg
            className={`w-4 h-4 text-faint transition-transform ${open ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Sessions list */}
      {open && (
        <div className="border-t border-border divide-y divide-border px-4 py-3 space-y-2 bg-surface/60">
          {group.sessions.map(s => (
            <SessionCard key={s.sessionId} session={s} />
          ))}
        </div>
      )}
    </div>
  );
}

export function StatementHistoryView({ grouped }: { grouped: AccountGroup[] }) {
  return (
    <div className="space-y-3">
      {grouped.map(g => (
        <AccountGroup key={g.label} group={g} />
      ))}
    </div>
  );
}