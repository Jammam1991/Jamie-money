"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Debt } from "@/lib/data";
import type { HouseholdAccount } from "@/lib/householdPicture";
import type { InvestmentSplitTerms } from "@/lib/store";
import type { PlanWave } from "@/lib/refinanceFuture";
import { totalsWith, type WaveTotals } from "@/lib/waveMath";
import { hubMoney } from "@/lib/hub";

// Future Plan's wave switches (Chris, 2026-12-05: "on the future plans, that
// is where we would see the waves or refinance… he can see the current and
// then each wave (Pay off jewelry, pay off xx, etc) and he can toggle each one
// to reflect what the changes will be"). Today's debt on the left, the debt
// with the waves that are on at the right, and every wave in Chris's Money App
// payoff plan with a switch, and what it pays one tap away (Chris,
// 2026-12-05: "have it just expand if I want to see what it's paying off").
// The math is in waveMath.

type View = keyof WaveTotals;

const VIEWS: [View, string][] = [
  ["joint", "Total joint debt"],
  ["jamie", "Jamie responsible"],
  ["secured", "Jamie secured"],
];

export default function WavePlanner({
  accounts,
  debts,
  splitTerms,
  waves,
  detailed,
}: {
  accounts: HouseholdAccount[] | null;
  debts: Debt[];
  splitTerms: InvestmentSplitTerms;
  /** Oldest first. */
  waves: PlanWave[];
  /** False when Money App didn't say what each wave pays. */
  detailed: boolean;
}) {
  const [view, setView] = useState<View>(accounts ? "joint" : "jamie");
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const today = useMemo(() => totalsWith(accounts, debts, splitTerms, []), [accounts, debts, splitTerms]);
  // What each wave does on its own, for the figure beside its switch.
  const alone = useMemo(
    () => new Map(waves.map((w) => [w.id, totalsWith(accounts, debts, splitTerms, [w])])),
    [accounts, debts, splitTerms, waves],
  );
  const on = useMemo(() => waves.filter((w) => !off.has(w.id)), [waves, off]);
  const after = useMemo(() => totalsWith(accounts, debts, splitTerms, on), [accounts, debts, splitTerms, on]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of accounts ?? []) m.set(a.id, a.name);
    for (const d of debts) if (d.moneyappId) m.set(d.moneyappId, d.name);
    for (const w of waves) if (w.loan) m.set(w.loan.id, w.loan.name);
    return m;
  }, [accounts, debts, waves]);

  const now = today[view];
  const then = after[view];
  const change = now !== null && then !== null ? then - now : null;
  const last = on.at(-1);
  const flip = (set: (f: (prev: Set<string>) => Set<string>) => void, id: string) =>
    set((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggle = (id: string) => flip(setOff, id);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-full bg-tint p-1 text-[13px] font-medium">
        {VIEWS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            disabled={today[key] === null}
            className={`rounded-full px-1 py-2 leading-tight transition-colors disabled:opacity-40 ${view === key ? "bg-card shadow-sm" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-rose-200/80 bg-gradient-to-br from-rose-50 to-white p-4">
        <div className={`grid gap-3 text-center ${waves.length > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint">Today</div>
            <div className="mt-1 text-[24px] font-black leading-none tracking-tight tabular-nums">{now === null ? "—" : hubMoney(now)}</div>
          </div>
          {waves.length > 0 && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-rose-700">
              {on.length === 0 ? "No waves on" : on.length === waves.length ? "With every wave" : `With ${on.length} of ${waves.length}`}
            </div>
            <div className="mt-1 text-[24px] font-black leading-none tracking-tight tabular-nums">{then === null ? "—" : hubMoney(then)}</div>
          </div>
          )}
        </div>
        {waves.length > 0 && (
        <p className="mt-3 text-center text-[13px] font-semibold tabular-nums">
          {change === null || Math.round(change) === 0 ? (
            <span className="text-muted">{on.length === 0 ? "Switch a wave on to see what it does." : "No change on this total."}</span>
          ) : (
            <span style={{ color: change < 0 ? "var(--good)" : "var(--neg)" }}>
              {hubMoney(Math.abs(change))} {change < 0 ? "less" : "more"}
              {last ? <span className="font-medium text-muted"> · by {longDate(last.date)}</span> : null}
            </span>
          )}
        </p>
        )}
      </div>

      {waves.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-center text-[14px] text-muted">
          No payoff waves planned in Money App right now.
        </p>
      ) : (
        <section>
          <div className="mb-1.5 flex items-center justify-between px-1">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">The waves</h3>
            {detailed && (
              <button
                type="button"
                onClick={() => setOff(off.size === 0 ? new Set(waves.map((w) => w.id)) : new Set())}
                className="text-[12px] font-semibold text-rose-700"
              >
                {off.size === 0 ? "All off" : "All on"}
              </button>
            )}
          </div>
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            {waves.map((w) => {
              const isOn = !off.has(w.id);
              const own = alone.get(w.id)?.[view];
              const effect = own != null && now !== null ? own - now : null;
              const isOpen = expanded.has(w.id);
              const count = w.payments.length;
              const dim = isOn ? "" : "opacity-50";
              return (
                <div key={w.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    disabled={!detailed}
                    onClick={() => toggle(w.id)}
                    className="flex w-full items-start gap-3 px-3.5 pb-1.5 pt-3 text-left transition-colors hover:bg-tint disabled:hover:bg-transparent"
                  >
                    <span className="w-6 shrink-0 pt-0.5 text-center text-[18px]" aria-hidden>
                      {waveEmoji(w)}
                    </span>
                    <span className={`min-w-0 flex-1 transition-opacity ${dim}`}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[14px] font-semibold">{w.label}</span>
                        {detailed && effect !== null && (
                          <span
                            className="shrink-0 text-[13px] font-bold tabular-nums"
                            style={{ color: Math.round(effect) === 0 ? "var(--muted)" : effect < 0 ? "var(--good)" : "var(--neg)" }}
                          >
                            {Math.round(effect) === 0 ? "No change" : hubMoney(effect, { signed: true })}
                          </span>
                        )}
                      </span>
                      <span className="block text-[12px] text-muted">
                        {longDate(w.date)}
                        {w.amount > 0 ? ` · ${hubMoney(w.amount)}` : ""}
                      </span>
                    </span>
                    {detailed && (
                      <span
                        aria-hidden
                        className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                        style={{ background: isOn ? "var(--good)" : "var(--border)" }}
                      >
                        <span
                          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${isOn ? "translate-x-[18px]" : "translate-x-0.5"}`}
                        />
                      </span>
                    )}
                  </button>

                  <div className={`pb-3 pl-[3.125rem] pr-3.5 transition-opacity ${dim}`}>
                    {count > 0 || w.loan ? (
                      <>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => flip(setExpanded, w.id)}
                          className="-ml-1 flex items-center gap-1 rounded-full px-1 py-0.5 text-[12px] font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          {count > 0 ? `What it pays · ${count} ${count === 1 ? "debt" : "debts"}` : "What it does"}
                          <ChevronDown size={14} className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
                        </button>
                        {isOpen && (
                          <div className="mt-1.5">
                            {w.loan && (
                              <p className="mb-1 text-[12px] text-muted">
                                New loan: {w.loan.name}, {hubMoney(w.loan.amount)}
                              </p>
                            )}
                            {count > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {w.payments.map((p, i) => (
                                  <span key={i} className="rounded-full bg-tint px-2 py-0.5 text-[11px] font-medium text-text">
                                    {names.get(p.debtId) ?? "A debt"} ·{" "}
                                    {p.toDebtId
                                      ? `${hubMoney(p.amount)} moved to ${names.get(p.toDebtId) ?? "another debt"}`
                                      : p.full
                                        ? "paid off"
                                        : `−${hubMoney(p.amount)}`}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    ) : detailed ? (
                      <p className="text-[12px] text-faint">Nothing assigned to it yet</p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <p className="px-1 text-[12px] leading-relaxed text-muted">
        {detailed
          ? "From Chris's Refinance & Payoff plan in Money App. Today's balances less what each wave pays; the monthly payments in between aren't counted, so the real numbers by then will be a bit lower."
          : "From Chris's Refinance & Payoff plan in Money App. What each wave pays shows here once Money App is updated."}
        {view === "joint" ? " Total joint debt is the Debt card's: no TD Bank or car loans." : ""}
      </p>
    </div>
  );
}

function waveEmoji(w: PlanWave): string {
  if (w.kind === "loan" || w.source === "refinance") return "🏦";
  if (w.kind === "asset" || w.source === "asset_sale") return "🏷️";
  if (w.source === "medical") return "🩺";
  return "💵";
}

// "2028-03-31" → "Mar 31, 2028".
function longDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
