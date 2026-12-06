"use client";

import { useState } from "react";
import Link from "next/link";

type LoanParty = {
  name: string;
  netOwed: number;
  lastDate: string;
  txCount: number;
};

type LoanTx = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
};

function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtFull(n: number) {
  return Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// The joint account is the one row here that needs explaining wherever it
// appears. CHK 6138 paid mostly Jamie's bills, but both of them put money in
// and Chris's paycheck landed there some months before being moved out again —
// so this is carried apart from the plain "Jamie" row rather than folded into
// it, even though both are his.
const JAMIE = "Jamie";
const JAMIE_JOINT = "Jamie (Joint Account)";
const JOINT_NOTE =
  "Chris's money into the joint account CHK 6138, spent on Jamie's bills. Kept separate because 6138 was funded from both sides — Jamie paid in too, and some months Chris's paycheck landed here before being moved out — so each line needs the ownership question answered before it is relied on.";

// The two Boxing RX rows are one borrower filed under two categories, and the
// raw names ("Boxing RX" vs "Boxing RX Loans") didn't say how they differ.
// Chris, 12/2026: "I can't tell what the boxing RX numbers are." Plain names
// and a one-line note on screen; the category keys underneath are unchanged.
const PARTY_DISPLAY: Record<string, { label: string; note: string }> = {
  "Boxing RX Loans": {
    label: "Boxing RX — cash moved to the gym",
    note: "Money you sent the gym, minus what it sent back. The gym's books carry this as owed to you.",
  },
  "Boxing RX": {
    label: "Boxing RX — other money lent",
    note: "Other money lent to the gym, filed to Boxing RX instead of the cash row above.",
  },
};

export function PrivateLoansCard({
  loanParties,
  loanTxs,
  dateRangeStart,
  dateRangeEnd,
  rangeLabel,
}: {
  loanParties: LoanParty[];
  loanTxs: LoanTx[];
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  rangeLabel: string;
}) {
  const [expandedParty, setExpandedParty] = useState<string | null>(null);
  const [expandedTx, setExpandedTx] = useState<string | null>(null);

  if (loanParties.length === 0) return null;

  const inRange = (date: string) => {
    if (dateRangeStart && date < dateRangeStart) return false;
    if (dateRangeEnd && date > dateRangeEnd) return false;
    return true;
  };

  const isAllTime = !dateRangeStart;

  // In a non-all-time view, drop parties with zero activity in the period.
  const visibleParties = isAllTime
    ? loanParties
    : loanParties.filter((p) =>
        loanTxs.some(
          (t) =>
            (t.category ?? "").slice("Private Loans:".length).trim() === p.name &&
            inRange(t.date),
        ),
      );

  if (visibleParties.length === 0) return null;

  // What Jamie owes across both his categories, so the plain "Jamie" row cannot
  // be read as the whole of it.
  const jamieCombined = visibleParties
    .filter((p) => p.name === JAMIE || p.name === JAMIE_JOINT)
    .reduce((sum, p) => sum + p.netOwed, 0);
  const hasBothJamieRows =
    visibleParties.some((p) => p.name === JAMIE) &&
    visibleParties.some((p) => p.name === JAMIE_JOINT);

  const totalOwed = isAllTime
    ? visibleParties.reduce((sum, p) => sum + p.netOwed, 0)
    : -(
        loanTxs
          .filter((t) => inRange(t.date))
          .filter((t) =>
            visibleParties.some(
              (p) => (t.category ?? "").slice("Private Loans:".length).trim() === p.name,
            ),
          )
          .reduce((acc, t) => acc + t.amount, 0)
      );

  return (
    <div className="card-v3 overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Private Loans</h2>
          <p className="text-xs text-faint mt-0.5">
            {isAllTime
              ? "All-time outstanding balance"
              : `Net activity in ${rangeLabel.toLowerCase()}`}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className={`text-xs font-semibold ${totalOwed > 0 ? "text-foreground" : totalOwed < 0 ? "text-neg" : "text-pos"}`}>
            {Math.abs(totalOwed) < 0.01
              ? "All settled"
              : `${fmtShort(Math.abs(totalOwed))} ${totalOwed > 0 ? "owed to you" : "you owe"}`}
          </p>
        </div>
      </div>

      <div className="divide-y divide-border">
        {visibleParties.map(({ name, netOwed: allTimeNetOwed }) => {
          const partyTxs = loanTxs
            .filter((t) => (t.category ?? "").slice("Private Loans:".length).trim() === name)
            .filter((t) => inRange(t.date))
            .sort((a, b) => b.date.localeCompare(a.date));

          const periodCount = partyTxs.length;
          const periodLastDate = partyTxs[0]?.date ?? null;
          // netOwed = -(sum amounts) — negative amounts = money out = they owe you
          const periodNetOwed = -partyTxs.reduce((acc, t) => acc + t.amount, 0);

          const displayNetOwed = isAllTime ? allTimeNetOwed : periodNetOwed;
          const isOwed = displayNetOwed > 0;
          const isSettled = Math.abs(displayNetOwed) < 0.01;
          const isOpen = expandedParty === name;

          return (
            <div key={name}>
              {/* Borrower summary row */}
              <button
                className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-surface transition-colors gap-3 text-left"
                onClick={() => {
                  setExpandedParty(isOpen ? null : name);
                  setExpandedTx(null);
                }}
              >
                <div className="min-w-0 flex items-center gap-1.5">
                  <span
                    className="text-faint text-sm transition-transform duration-150"
                    style={{ display: "inline-block", transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}
                  >
                    ›
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{PARTY_DISPLAY[name]?.label ?? name}</p>
                    {PARTY_DISPLAY[name] && (
                      <p className="text-[10px] text-faint max-w-md leading-relaxed">{PARTY_DISPLAY[name].note}</p>
                    )}
                    <p className="text-xs text-faint">
                      {periodCount === 0
                        ? `No activity in ${rangeLabel.toLowerCase()}`
                        : `${periodCount} transaction${periodCount === 1 ? "" : "s"} · last ${
                            periodLastDate ? fmtDate(periodLastDate) : "—"
                          }`}
                    </p>
                    {!isAllTime && (
                      <p className="text-[10px] text-faint mt-0.5">
                        All-time outstanding: {fmtShort(Math.abs(allTimeNetOwed))}{" "}
                        {allTimeNetOwed > 0 ? "owed to you" : allTimeNetOwed < 0 ? "you owe" : "settled"}
                      </p>
                    )}
                    {hasBothJamieRows && name === JAMIE && (
                      <p className="text-[10px] text-pos mt-0.5">
                        With the joint account below, Jamie owes {fmtShort(Math.abs(jamieCombined))} in
                        total.
                      </p>
                    )}
                    {name === JAMIE_JOINT && (
                      <p className="text-[10px] text-faint mt-0.5 max-w-md leading-relaxed">
                        {JOINT_NOTE}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {isSettled ? (
                    <span className="text-xs font-semibold text-pos bg-pos/10 px-2 py-0.5 rounded-full">
                      {isAllTime ? "Settled" : "Net zero"}
                    </span>
                  ) : (
                    <>
                      <p className={`text-sm font-bold ${isOwed ? "text-foreground" : "text-neg"}`}>
                        {fmtShort(Math.abs(displayNetOwed))}
                      </p>
                      <p className="text-[10px] text-faint">
                        {isAllTime
                          ? isOwed
                            ? "they owe you"
                            : "you owe them"
                          : isOwed
                          ? "lent (net)"
                          : "received (net)"}
                      </p>
                    </>
                  )}
                </div>
              </button>

              {/* Expanded transaction list */}
              {isOpen && (
                <div className="bg-surface border-t border-border">
                  {partyTxs.length === 0 ? (
                    <p className="px-8 py-3 text-xs text-faint">
                      No transactions in {rangeLabel.toLowerCase()}.
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {partyTxs.map((tx) => {
                        const txOpen = expandedTx === tx.id;
                        const lent = tx.amount < 0;

                        return (
                          <div key={tx.id}>
                            {/* Transaction row */}
                            <button
                              className="w-full flex items-center justify-between px-8 py-2.5 hover:bg-surface transition-colors gap-3 text-left"
                              onClick={() => setExpandedTx(txOpen ? null : tx.id)}
                            >
                              <div className="min-w-0 flex items-center gap-1.5">
                                <span
                                  className="text-faint text-sm transition-transform duration-150 shrink-0"
                                  style={{ display: "inline-block", transform: txOpen ? "rotate(90deg)" : "rotate(0deg)" }}
                                >
                                  ›
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-foreground truncate">
                                    {tx.payee || "—"}
                                  </p>
                                  <p className="text-[10px] text-faint">{fmtDate(tx.date)}</p>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <p className={`text-xs font-semibold ${lent ? "text-neg" : "text-pos"}`}>
                                  {lent ? "−" : "+"} ${fmtFull(tx.amount)}
                                </p>
                                <p className="text-[9px] text-faint">{lent ? "lent" : "received"}</p>
                              </div>
                            </button>

                            {/* Transaction detail panel */}
                            {txOpen && (
                              <div className="px-10 py-3 bg-card border-t border-border space-y-1.5">
                                <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                                  <span className="text-faint">Date</span>
                                  <span className="text-foreground">{fmtDate(tx.date)}</span>
                                  <span className="text-faint">Payee</span>
                                  <span className="text-foreground break-all">{tx.payee || "—"}</span>
                                  <span className="text-faint">Amount</span>
                                  <span className={`font-semibold ${lent ? "text-neg" : "text-pos"}`}>
                                    {lent ? "−" : "+"} ${fmtFull(tx.amount)} ({lent ? "lent" : "received"})
                                  </span>
                                  <span className="text-faint">Category</span>
                                  <span className="text-foreground">{tx.category || "—"}</span>
                                </div>
                                <Link
                                  href={`/personal/transactions?period=all_time&txId=${encodeURIComponent(tx.id)}`}
                                  className="inline-block mt-1 text-[11px] font-medium text-pos hover:text-pos"
                                >
                                  View in transactions →
                                </Link>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}