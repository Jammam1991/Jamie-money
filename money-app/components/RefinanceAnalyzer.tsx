"use client";

import { useState, useMemo } from "react";
import { effectiveApr, fmtMoney, fmtApr, type DebtAccount } from "@/lib/debt";

const PRESET_RATES = [0, 7.99, 12.99, 18.99];

type Target = {
  account: DebtAccount;
  apr: number;
  monthlyInterest: number;
  annualInterest: number;
};

function buildRecommendation(targets: Target[], targetRate: number): string {
  if (targets.length === 0) return "No interest-bearing debt found. Nothing to optimize right now.";

  const top = targets[0];
  const top3AnnualCost = targets.slice(0, 3).reduce((s, t) => s + t.annualInterest, 0);
  const top3Savings = targets
    .slice(0, 3)
    .reduce((s, t) => s + Math.max(0, t.account.balance * ((t.apr - targetRate) / 100)), 0);

  if (top.apr >= 25) {
    return `${top.account.name} is at ${fmtApr(top.apr)} — that's a very high rate, costing ${fmtMoney(top.monthlyInterest, { decimals: 0 })}/mo just in interest. A balance transfer to 0% or a personal loan could save thousands. Target this first.`;
  }
  if (top.apr >= 18) {
    const savingsPart = top3Savings > 500
      ? ` Moving your top accounts to ${fmtApr(targetRate)} would save ~${fmtMoney(top3Savings, { decimals: 0 })}/yr.`
      : "";
    return `${top.account.name} is at ${fmtApr(top.apr)} — a high rate. Focus extra cash there first.${savingsPart} A balance transfer card or consolidation loan is worth a look.`;
  }
  if (top.apr >= 15) {
    return `${top.account.name} (${fmtApr(top.apr)}) is a high rate and your biggest cost at ${fmtMoney(top.annualInterest, { decimals: 0 })}/yr. Focus extra cash there first — even knocking it down 5–10 points makes a real difference.`;
  }
  if (top.apr >= 10) {
    return `${top.account.name} at ${fmtApr(top.apr)} is your highest rate. Stick with avalanche — pay minimums everywhere else and throw extra at this one.`;
  }
  return `Your rates are relatively low. Staying the course with avalanche payments is the best play — focus extra cash on ${top.account.name} at ${fmtApr(top.apr)}.`;
}

export function RefinanceAnalyzer({ accounts }: { accounts: DebtAccount[] }) {
  const [open, setOpen] = useState(false);
  const [targetRateStr, setTargetRateStr] = useState("7.99");
  const [manualSelection, setManualSelection] = useState<Set<string> | null>(null);

  const today = useMemo(() => new Date(), []);
  const targetRate = Math.max(0, parseFloat(targetRateStr) || 0);

  const targets: Target[] = useMemo(() => {
    return accounts
      .filter((a) => a.balance > 0)
      .map((a) => {
        const apr = effectiveApr(a, today);
        const annual = a.balance * (apr / 100);
        return { account: a, apr, monthlyInterest: annual / 12, annualInterest: annual };
      })
      .filter((t) => t.apr > 0)
      .sort((a, b) => b.apr - a.apr);
  }, [accounts, today]);

  const autoSelected = useMemo(
    () => new Set(targets.filter((t) => t.apr > targetRate).map((t) => t.account.id)),
    [targets, targetRate],
  );

  const selectedIds = manualSelection ?? autoSelected;

  function toggleId(id: string) {
    const base = manualSelection ?? autoSelected;
    const next = new Set(base);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setManualSelection(next);
  }

  const selectedTargets = targets.filter((t) => selectedIds.has(t.account.id));

  const result = useMemo(() => {
    if (selectedTargets.length === 0) return null;
    const annualSavings = selectedTargets.reduce(
      (s, t) => s + Math.max(0, t.account.balance * ((t.apr - targetRate) / 100)),
      0,
    );
    const totalBalance = selectedTargets.reduce((s, t) => s + t.account.balance, 0);
    const currentAnnual = selectedTargets.reduce((s, t) => s + t.annualInterest, 0);
    const weightedCurrentApr = totalBalance > 0 ? (currentAnnual / totalBalance) * 100 : 0;
    return { annualSavings, totalBalance, weightedCurrentApr };
  }, [selectedTargets, targetRate]);

  const recommendation = useMemo(
    () => buildRecommendation(targets.slice(0, 3), targetRate),
    [targets, targetRate],
  );

  if (targets.length === 0) return null;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-4 border-b border-border flex items-center justify-between text-left hover:bg-surface transition-colors"
      >
        <div>
          <h2 className="text-sm font-bold text-foreground">Refinancing Analyzer</h2>
          {!open && (
            <p className="text-xs text-faint mt-0.5">
              Tap to see how much a lower rate would save.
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
      <div className="px-5 py-5 space-y-5">
        {/* Target rate */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-2">
            Target rate to refinance to
          </label>
          <div className="flex gap-2 flex-wrap mb-3">
            {PRESET_RATES.map((rate) => (
              <button
                key={rate}
                onClick={() => {
                  setTargetRateStr(String(rate));
                  setManualSelection(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  Math.abs(targetRate - rate) < 0.01
                    ? "bg-indigo-600 text-white"
                    : "bg-surface text-muted hover:bg-surface"
                }`}
              >
                {rate === 0 ? "0% promo" : fmtApr(rate)}
              </button>
            ))}
          </div>
          <div className="relative max-w-[10rem]">
            <input
              type="number"
              min="0"
              max="50"
              step="0.25"
              value={targetRateStr}
              onChange={(e) => {
                setTargetRateStr(e.target.value);
                setManualSelection(null);
              }}
              className="w-full rounded-xl border border-border bg-surface pr-8 px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-faint text-sm">
              %
            </span>
          </div>
        </div>

        {/* Account list */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-2">
            Which accounts to refinance
          </div>
          <div className="space-y-2">
            {targets.map((t) => {
              const isSelected = selectedIds.has(t.account.id);
              const willSave = t.apr > targetRate;
              const savings = willSave
                ? t.account.balance * ((t.apr - targetRate) / 100)
                : 0;
              return (
                <button
                  key={t.account.id}
                  onClick={() => toggleId(t.account.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${
                    isSelected
                      ? "bg-accent/10 border-accent/30"
                      : "bg-surface border-border hover:bg-surface"
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center transition-colors ${
                      isSelected ? "bg-indigo-600 border-indigo-600" : "border-ring"
                    }`}
                  >
                    {isSelected && (
                      <svg
                        className="w-2.5 h-2.5 text-white"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">
                      {t.account.name}
                    </div>
                    <div className="text-xs text-faint mt-0.5">
                      {fmtApr(t.apr)} APR &middot;{" "}
                      {fmtMoney(t.monthlyInterest, { decimals: 0 })}/mo interest &middot;{" "}
                      {fmtMoney(t.account.balance, { decimals: 0 })} balance
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {willSave ? (
                      <>
                        <div className="text-xs font-bold text-pos">
                          save ~{fmtMoney(savings, { decimals: 0 })}/yr
                        </div>
                        <div className="text-[10px] text-faint">
                          {fmtApr(t.apr)} &rarr; {fmtApr(targetRate)}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-faint">already &le; target</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results */}
      {result && result.annualSavings > 0 && (
        <div className="grid grid-cols-3 border-t border-border divide-x divide-border">
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
              Saved / Year
            </div>
            <div className="text-2xl font-bold tabular-nums text-pos">
              ~{fmtMoney(result.annualSavings, { decimals: 0 })}
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
              Saved / Month
            </div>
            <div className="text-2xl font-bold tabular-nums text-pos">
              ~{fmtMoney(result.annualSavings / 12, { decimals: 0 })}
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">
              Balance Moving
            </div>
            <div className="text-2xl font-bold tabular-nums text-foreground">
              {fmtMoney(result.totalBalance, { decimals: 0 })}
            </div>
          </div>
        </div>
      )}

      {result && result.annualSavings === 0 && selectedTargets.length > 0 && (
        <div className="px-5 py-4 border-t border-border">
          <p className="text-xs text-faint">
            Selected accounts already charge {fmtApr(targetRate)} or less. Try a lower target
            rate to see potential savings.
          </p>
        </div>
      )}

      {/* Best move recommendation */}
      <div className="px-5 py-4 bg-accent/10 border-t border-accent/30">
        <div className="flex items-start gap-3">
          <div className="w-6 h-6 rounded-full bg-accent/10 flex items-center justify-center shrink-0 mt-0.5">
            <svg
              className="w-3.5 h-3.5 text-accent"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.347.346A3.978 3.978 0 0112 16a3.978 3.978 0 01-2.828-1.172l-.347-.346z"
              />
            </svg>
          </div>
          <div>
            <div className="text-xs font-bold text-accent mb-0.5">Best Move</div>
            <p className="text-xs text-accent">{recommendation}</p>
          </div>
        </div>
      </div>

      <div className="px-5 py-3 bg-surface border-t border-border">
        <p className="text-xs text-faint">
          Annual savings are estimates based on current balances only. Actual results depend on
          origination fees, credit approval, and whether existing minimums are maintained.
        </p>
      </div>
      </>}
    </div>
  );
}