"use client";

import { useState, useMemo } from "react";
import { effectiveApr, fmtMoney, fmtApr, type DebtAccount } from "@/lib/debt";
import { todayLocalISO } from "@/lib/date-utils";

type Strategy = "avalanche" | "snowball";

const todayStr = () => todayLocalISO();

type PaymentLine = {
  account: DebtAccount;
  aprToday: number;
  aprAtDate: number;
  rateJumps: boolean;
  payAmount: number;
  paidOff: boolean;
  newBalance: number;
};

function calcAllocation(
  accounts: DebtAccount[],
  amount: number,
  strategy: Strategy,
  asOf: Date,
): {
  payments: PaymentLine[];
  leftover: number;
  interestSavedPerYear: number;
  newTotal: number;
} {
  const active = accounts.filter((a) => a.balance > 0);
  const today = new Date();

  // Sort determines priority order — this is the same order shown in the breakdown
  const sorted = [...active].sort((a, b) => {
    const aprA = effectiveApr(a, asOf);
    const aprB = effectiveApr(b, asOf);
    return strategy === "avalanche"
      ? aprB - aprA
      : a.balance - b.balance;
  });

  let remaining = amount;
  const payMap = new Map<string, number>();

  for (const acct of sorted) {
    if (remaining <= 0) break;
    const pay = Math.min(remaining, acct.balance);
    payMap.set(acct.id, pay);
    remaining -= pay;
  }

  // Build payments in priority order (so the list renders highest-priority first)
  const payments: PaymentLine[] = sorted.map((a) => {
    const aprToday = effectiveApr(a, today);
    const aprAtDate = effectiveApr(a, asOf);
    const payAmount = payMap.get(a.id) ?? 0;
    const newBalance = a.balance - payAmount;
    return {
      account: a,
      aprToday,
      aprAtDate,
      rateJumps: aprAtDate > aprToday,
      payAmount,
      paidOff: newBalance === 0,
      newBalance,
    };
  });

  // Annual interest estimate based on APR at the target date
  const currentAnnualInterest = active.reduce(
    (s, a) => s + a.balance * (effectiveApr(a, asOf) / 100),
    0,
  );
  const afterAnnualInterest = payments.reduce(
    (s, p) => s + p.newBalance * (p.aprAtDate / 100),
    0,
  );

  const totalDebt = accounts.reduce((s, a) => s + a.balance, 0);

  return {
    payments,
    leftover: Math.max(0, remaining),
    interestSavedPerYear: Math.max(0, currentAnnualInterest - afterAnnualInterest),
    newTotal: Math.max(0, totalDebt - amount + Math.max(0, remaining)),
  };
}

export function PayDownCalculator({ accounts }: { accounts: DebtAccount[] }) {
  const [open, setOpen] = useState(false);
  const [amountStr, setAmountStr] = useState("");
  const [strategy, setStrategy] = useState<Strategy>("avalanche");
  const [dateStr, setDateStr] = useState(todayStr());

  const amount = parseFloat(amountStr.replace(/,/g, "")) || 0;
  const totalDebt = accounts.reduce((s, a) => s + a.balance, 0);
  const hasActive = accounts.some((a) => a.balance > 0);

  const asOf = useMemo(() => {
    const d = new Date(dateStr + "T12:00:00");
    return isNaN(d.getTime()) ? new Date() : d;
  }, [dateStr]);

  const isToday = dateStr === todayStr();

  // Which accounts have promo rates that expire before the selected date?
  const promoWarnings = useMemo(() => {
    if (isToday) return [];
    return accounts.filter((a) => {
      const aprNow = effectiveApr(a, new Date());
      const aprThen = effectiveApr(a, asOf);
      return aprThen > aprNow;
    });
  }, [accounts, asOf, isToday]);

  const result = useMemo(() => {
    if (amount <= 0 || !hasActive) return null;
    return calcAllocation(accounts, Math.min(amount, totalDebt), strategy, asOf);
  }, [accounts, amount, strategy, totalDebt, hasActive, asOf]);

  const paying = result?.payments ?? [];

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-4 border-b border-border flex items-center justify-between text-left hover:bg-surface transition-colors"
      >
        <div>
          <h2 className="text-sm font-bold text-foreground">Pay Down Calculator</h2>
          {!open && (
            <p className="text-xs text-faint mt-0.5">
              Got a bonus? Tap to model how to allocate it.
            </p>
          )}
        </div>
        <svg
          className={`w-4 h-4 text-faint shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && <>
      {/* Inputs */}
      <div className="px-5 py-5 space-y-5">
        {/* Amount + Date row */}
        <div className="flex gap-4 flex-wrap">
          <div className="flex-1 min-w-[10rem]">
            <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
              Amount to put toward debt
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint text-sm">
                $
              </span>
              <input
                type="number"
                min="0"
                step="100"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="5,000"
                className="w-full rounded-xl border border-border bg-surface pl-7 pr-3 py-2.5 text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
              />
            </div>
          </div>

          <div className="flex-1 min-w-[10rem]">
            <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
              When do you have this money?
            </label>
            <input
              type="date"
              value={dateStr}
              min={todayStr()}
              onChange={(e) => setDateStr(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
            />
          </div>
        </div>

        {/* Promo rate warning */}
        {promoWarnings.length > 0 && (
          <div className="rounded-xl bg-warn/10 border border-warn/30 px-4 py-3">
            <p className="text-xs font-bold text-warn mb-1">
              {promoWarnings.length === 1
                ? "1 promo rate expires before this date"
                : `${promoWarnings.length} promo rates expire before this date`}
            </p>
            <ul className="space-y-0.5">
              {promoWarnings.map((a) => (
                <li key={a.id} className="text-xs text-warn">
                  <span className="font-semibold">{a.name}</span> jumps from{" "}
                  {fmtApr(effectiveApr(a, new Date()))} →{" "}
                  <span className="font-bold">{fmtApr(effectiveApr(a, asOf))}</span>{" "}
                  on {a.intro_rate_expires}
                </li>
              ))}
            </ul>
            <p className="text-xs text-warn mt-1.5">
              Avalanche now prioritizes {promoWarnings.length === 1 ? "this account" : "these accounts"} to pay off before the rate jumps.
            </p>
          </div>
        )}

        {/* Strategy */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-2">
            Strategy
          </div>
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setStrategy("avalanche")}
              className={`flex-1 min-w-[10rem] rounded-xl px-4 py-3 text-left text-sm font-semibold transition-colors ${
                strategy === "avalanche"
                  ? "bg-indigo-600 text-white"
                  : "bg-surface text-muted hover:bg-surface"
              }`}
            >
              Avalanche
              <span
                className={`block text-[11px] font-normal mt-0.5 ${
                  strategy === "avalanche" ? "text-accent" : "text-faint"
                }`}
              >
                Highest APR first &middot; saves the most interest
              </span>
            </button>
            <button
              onClick={() => setStrategy("snowball")}
              className={`flex-1 min-w-[10rem] rounded-xl px-4 py-3 text-left text-sm font-semibold transition-colors ${
                strategy === "snowball"
                  ? "bg-indigo-600 text-white"
                  : "bg-surface text-muted hover:bg-surface"
              }`}
            >
              Snowball
              <span
                className={`block text-[11px] font-normal mt-0.5 ${
                  strategy === "snowball" ? "text-accent" : "text-faint"
                }`}
              >
                Smallest balance first &middot; quick wins
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Empty state */}
      {amount <= 0 && (
        <div className="px-5 pb-5 text-xs text-faint">
          Enter an amount above to see the recommended allocation.
        </div>
      )}

      {amount > 0 && !hasActive && (
        <div className="px-5 pb-5 text-xs text-faint">
          No active debt balances to pay down.
        </div>
      )}

      {/* Results */}
      {result && (
        <>
          {/* Summary stats */}
          <div className="grid grid-cols-2 sm:grid-cols-3 border-t border-border divide-x divide-border">
            <div className="px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
                New Total Debt
              </div>
              <div className="text-2xl font-bold tabular-nums text-neg">
                {fmtMoney(result.newTotal, { decimals: 0 })}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
                Interest Saved / Yr
              </div>
              <div className="text-2xl font-bold tabular-nums text-pos">
                ~{fmtMoney(result.interestSavedPerYear, { decimals: 0 })}
              </div>
            </div>
            {result.leftover > 0 && (
              <div className="px-5 py-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
                  Leftover (debt is gone!)
                </div>
                <div className="text-2xl font-bold tabular-nums text-foreground">
                  {fmtMoney(result.leftover, { decimals: 0 })}
                </div>
              </div>
            )}
          </div>

          {/* Payment breakdown */}
          {paying.length > 0 && (
            <div className="border-t border-border">
              <div className="px-5 py-2 bg-surface border-b border-border">
                <span className="text-xs font-semibold uppercase tracking-wider text-faint">
                  Where the money goes
                  {!isToday && (
                    <span className="ml-2 normal-case font-normal text-faint">
                      · rates as of {new Date(dateStr + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                    </span>
                  )}
                </span>
              </div>
              <div className="divide-y divide-border">
                {paying.map(({ account, aprToday, aprAtDate, rateJumps, payAmount, paidOff, newBalance }) => {
                  const skipped = payAmount === 0;
                  return (
                    <div
                      key={account.id}
                      className={`flex items-center gap-3 px-5 py-3 ${skipped ? "opacity-50" : ""}`}
                    >
                      <div
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          paidOff
                            ? "bg-emerald-500"
                            : skipped
                            ? "bg-surface"
                            : "bg-amber-400"
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-foreground truncate">
                          {account.name}
                          {rateJumps && (
                            <span className="ml-1.5 text-[10px] font-bold text-warn bg-warn/10 border border-warn/30 rounded px-1 py-0.5">
                              RATE JUMPS
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-faint mt-0.5">
                          {rateJumps
                            ? `${fmtApr(aprToday)} today → ${fmtApr(aprAtDate)} by ${account.intro_rate_expires}`
                            : `${fmtApr(aprAtDate)} APR`}
                          {" · "}
                          {paidOff
                            ? "fully paid off!"
                            : skipped
                            ? `${fmtMoney(account.balance, { decimals: 0 })} balance — funds ran out`
                            : `${fmtMoney(newBalance, { decimals: 0 })} remaining`}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`text-sm font-bold tabular-nums ${
                            paidOff
                              ? "text-pos"
                              : skipped
                              ? "text-faint"
                              : "text-foreground"
                          }`}
                        >
                          {paidOff
                            ? "PAID OFF"
                            : skipped
                            ? "—"
                            : fmtMoney(payAmount, { decimals: 0 })}
                        </div>
                        {!paidOff && !skipped && (
                          <div className="text-[10px] text-faint">pay this</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Strategy note */}
          <div className="px-5 py-3 bg-surface border-t border-border">
            <p className="text-xs text-faint">
              {strategy === "avalanche"
                ? "Avalanche targets the highest-interest debt first — mathematically optimal for minimizing total interest paid."
                : "Snowball targets the smallest balance first — you get full payoffs quickly, which keeps motivation high."}
              {!isToday && " APRs reflect what each account will be charging on the date you selected."}
              {" "}Interest saved is an annual estimate based on current balances.
            </p>
          </div>
        </>
      )}
      </>}
    </div>
  );
}