"use client";

import { useMemo, useState, type ReactNode } from "react";
import { fmtMoney } from "@/lib/debt";
import {
  fmtDate,
  isTransfer,
  simulate,
  waveCash,
  waveLoanId,
  type Lump,
  type PlanDebt,
  type Snapshot,
  type Wave,
} from "@/lib/refinance";

type Totals = { owed: number; pay: number; interest: number };

type StepWave = {
  wave: Wave;
  cash: number;
  /** Debts this wave's money clears all the way to $0. */
  cleared: string[];
  /** Money this wave puts on a debt without clearing it. */
  partial: { name: string; amount: number }[];
  transfers: { from: string; to: string; amount: number }[];
  /** Cash the wave sends to debt outside "Whose debt" — spent, just not here. */
  elsewhere: number;
  /** Cash the wave brings that isn't pointed at any debt yet. */
  unused: number;
  loan: PlanDebt | null;
  /** Totals the day this wave lands, just before its money goes in. */
  before: Totals;
  /** Totals right after this wave's money goes in. */
  after: Totals;
  /** Each debt in this view, before and after this wave. */
  perDebt: { id: string; name: string; before: number; after: number }[];
};

const money = (n: number) => fmtMoney(n, { decimals: 0 });
const totalsOf = (s: Snapshot): Totals => ({
  owed: s.totalBalance,
  pay: s.totalMinPayment,
  interest: s.monthlyInterest,
});

/**
 * The whole plan as one short story: where you start, what each wave does,
 * where you end up. Same engine and inputs as "What the plan does", so the
 * last line always matches its numbers.
 */
export function RefinanceSimpleSummary({
  debts,
  newLoans,
  lumps,
  allLumps,
  waves,
  realDates,
  projectedByWave,
  start,
  end,
  today,
  instantAll,
  isInstant,
  onInstantAll,
  onWaveInstant,
}: {
  debts: PlanDebt[];
  newLoans: PlanDebt[];
  /** Money aimed at the debts in this view. */
  lumps: Lump[];
  /** Every wave's money, including what goes to debt outside this view. */
  allLumps: Lump[];
  /** Waves as shown — an Instant wave already carries today's date. */
  waves: Wave[];
  /** Each wave's real calendar date, so an Instant wave can still show it. */
  realDates: Record<string, string>;
  projectedByWave: Record<string, Record<string, number>>;
  start: { balance: number; minPayment: number; monthlyInterest: number };
  end: Snapshot;
  today: Date;
  instantAll: boolean;
  isInstant: (waveId: string) => boolean;
  onInstantAll: (on: boolean) => void;
  onWaveInstant: (waveId: string, on: boolean) => void;
}) {
  const rows = useMemo<StepWave[]>(() => {
    if (waves.length === 0) return [];
    const sorted = [...waves].sort((a, b) => a.date.localeCompare(b.date));
    const dates = sorted.map((w) => w.date);
    const order = new Map(sorted.map((w, i) => [w.id, i]));
    // A wave's loan only exists once that wave has landed.
    const loanWave = new Map(sorted.map((w, i) => [waveLoanId(w.id), i]));

    // Run the plan with only the first k waves, k = 0..n. Wave k's "before"
    // is the k-wave run read on its date (every earlier wave in, plus the
    // minimum payments made until it lands); its "after" is the (k+1)-wave
    // run on the same date. Same engine as the totals, one wave at a time.
    const runWith = (k: number) => {
      const ds = [...debts, ...newLoans.filter((d) => (loanWave.get(d.id) ?? -1) < k)];
      const ls = lumps.filter((l) => (order.get(l.waveId) ?? Infinity) < k);
      return simulate(ds, ls, today, dates);
    };
    const runs = Array.from({ length: sorted.length + 1 }, (_, k) => runWith(k));

    const full = runs[runs.length - 1];
    const simDebts = new Map(full.debts.map((d) => [d.id, d]));
    const nameOf = (id: string) => simDebts.get(id)?.name ?? "a debt";
    const inView = new Set(lumps);

    return sorted.map((w, k) => {
      const pre = runs[k].snapshotsPost[k] ?? end;
      const post = runs[k + 1].snapshotsPost[k] ?? end;
      const own = lumps.filter((l) => l.waveId === w.id);
      const pays = own.filter((l) => !isTransfer(l) && l.amount > 0.5);
      const clearedIds = new Set<string>();
      const cleared: string[] = [];
      const partial: { name: string; amount: number }[] = [];
      for (const l of pays) {
        const was = pre.perDebt[l.debtId] ?? 0;
        const now = post.perDebt[l.debtId] ?? 0;
        if (was > 0.005 && now <= 0.005) {
          if (!clearedIds.has(l.debtId)) {
            clearedIds.add(l.debtId);
            cleared.push(nameOf(l.debtId));
          }
        } else {
          partial.push({ name: nameOf(l.debtId), amount: l.amount });
        }
      }
      const cash = waveCash(w, projectedByWave[w.id] ?? {});
      const spent = pays.reduce((s, l) => s + l.amount, 0);
      const elsewhere = allLumps
        .filter((l) => l.waveId === w.id && !isTransfer(l) && l.amount > 0.5 && !inView.has(l))
        .reduce((s, l) => s + l.amount, 0);
      const perDebt = full.debts
        .map((d) => ({
          id: d.id,
          name: d.name,
          before: pre.perDebt[d.id] ?? 0,
          after: post.perDebt[d.id] ?? 0,
        }))
        .filter((d) => Math.abs(d.before - d.after) >= 0.5)
        .sort((a, b) => b.before - b.after - (a.before - a.after));
      return {
        wave: w,
        cash,
        cleared,
        partial,
        transfers: own
          .filter((l) => isTransfer(l) && l.amount > 0.5)
          .map((l) => ({ from: nameOf(l.debtId), to: nameOf(l.toDebtId!), amount: l.amount })),
        elsewhere,
        unused: Math.max(0, cash - spent - elsewhere),
        loan: w.kind === "loan" ? simDebts.get(waveLoanId(w.id)) ?? null : null,
        before: totalsOf(pre),
        after: totalsOf(post),
        perDebt,
      };
    });
  }, [debts, newLoans, lumps, allLumps, waves, projectedByWave, today, end]);

  const startTotals: Totals = { owed: start.balance, pay: start.minPayment, interest: start.monthlyInterest };

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-foreground">Simple summary</h2>
        {waves.length > 0 && (
          <TimingSwitch
            instant={instantAll}
            onChange={onInstantAll}
            labels={["Real dates", "⚡ All today"]}
            ariaLabel="When every wave lands"
          />
        )}
      </div>

      <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-4 sm:gap-x-8 px-5 pt-3 pb-1 text-sm">
        <span />
        <ColHead>Owed</ColHead>
        <ColHead>Pay/mo</ColHead>
        <ColHead>Interest/mo</ColHead>

        <TotalsRow label="Start" t={startTotals} />

        {/* One full-width block, so its dividers run edge to edge; subgrid keeps
            each wave's numbers lined up under the column heads. */}
        <div className="col-span-4 grid grid-cols-subgrid border-y border-border">
          {rows.length === 0 ? (
            <p className="col-span-4 py-3 text-xs text-muted">No money coming in yet.</p>
          ) : (
            rows.map((sw, i) => (
              <StepRow
                key={sw.wave.id}
                n={i + 1}
                sw={sw}
                first={i === 0}
                realDate={realDates[sw.wave.id] ?? sw.wave.date}
                instant={isInstant(sw.wave.id)}
                onInstant={(on) => onWaveInstant(sw.wave.id, on)}
              />
            ))
          )}
        </div>

        {rows.length > 0 && (
          <TotalsRow
            label="End"
            t={{ owed: end.totalBalance, pay: end.totalMinPayment, interest: end.monthlyInterest }}
            from={startTotals}
          />
        )}
      </div>
    </div>
  );
}

function TimingSwitch({
  instant,
  onChange,
  labels,
  ariaLabel,
}: {
  instant: boolean;
  onChange: (instant: boolean) => void;
  labels: [string, string];
  ariaLabel: string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-border p-0.5 text-[11px] font-semibold" role="group" aria-label={ariaLabel}>
      {([false, true] as const).map((on) => (
        <button
          key={String(on)}
          type="button"
          aria-pressed={instant === on}
          onClick={() => onChange(on)}
          className={`px-2.5 py-1 rounded-md transition-colors ${
            instant === on
              ? on
                ? "bg-amber-500 text-white shadow-sm"
                : "bg-accent text-white shadow-sm"
              : "text-muted hover:text-foreground hover:bg-foreground/5"
          }`}
        >
          {on ? labels[1] : labels[0]}
        </button>
      ))}
    </div>
  );
}

function ColHead({ children }: { children: ReactNode }) {
  return (
    <span className="text-right text-[10px] font-semibold uppercase tracking-wider text-faint">
      {children}
    </span>
  );
}

function Cell({ value, was }: { value: number; was?: number }) {
  const drop = was != null ? was - value : 0;
  return (
    <span className="text-right tabular-nums">
      <span className="block font-bold text-foreground">{money(value)}</span>
      {was != null && Math.abs(drop) >= 1 && (
        <span className={`block text-[11px] font-semibold ${drop > 0 ? "text-pos" : "text-neg"}`}>
          {drop > 0 ? "−" : "+"}
          {money(Math.abs(drop))}
        </span>
      )}
    </span>
  );
}

function TotalsRow({ label, t, from }: { label: string; t: Totals; from?: Totals }) {
  return (
    <>
      <span className="py-2.5 font-semibold text-foreground self-start">{label}</span>
      <span className="py-2.5"><Cell value={t.owed} was={from?.owed} /></span>
      <span className="py-2.5"><Cell value={t.pay} was={from?.pay} /></span>
      <span className="py-2.5"><Cell value={t.interest} was={from?.interest} /></span>
    </>
  );
}

/** One wave on one line; tap for its balances, payments and interest after it lands. */
function StepRow({
  n,
  sw,
  first,
  realDate,
  instant,
  onInstant,
}: {
  n: number;
  sw: StepWave;
  first: boolean;
  realDate: string;
  instant: boolean;
  onInstant: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const { wave, cash, cleared, partial, transfers, elsewhere, unused, loan, before, after, perDebt } = sw;

  const short =
    cleared.length > 0
      ? `Pays off ${cleared.length === 1 ? cleared[0] : `${cleared.length} debts`}`
      : loan
        ? "New loan"
        : partial.length > 0
          ? "Pays down debt"
          : elsewhere > 0
            ? "Goes to debt outside this view"
            : "Not used yet";

  const details: string[] = [];
  if (loan) details.push(`New loan ${money(loan.balance)} at ${loan.apr.toFixed(2)}%, ${money(loan.minPayment)}/mo`);
  if (cleared.length > 0) details.push(`Pays off: ${cleared.join(", ")}`);
  for (const p of partial) details.push(`${money(p.amount)} toward ${p.name}`);
  for (const t of transfers) details.push(`Moves ${money(t.amount)} from ${t.from} to ${t.to}`);
  if (elsewhere > 0) details.push(`${money(elsewhere)} goes to debt outside "Whose debt"`);
  if (unused > 1) details.push(`${money(unused)} not used yet`);

  return (
    <div className={`col-span-4 grid grid-cols-subgrid ${first ? "" : "border-t border-border"}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="col-span-4 flex items-center gap-3 py-2.5 text-left"
      >
        <span className="w-5 h-5 shrink-0 rounded-full bg-indigo-500/15 text-indigo-600 flex items-center justify-center text-[11px] font-bold">
          {n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-semibold text-foreground">
            <span className="truncate">{wave.label || "Money in"}</span>
            {instant && (
              <span className="shrink-0 px-1 rounded text-[9px] font-semibold bg-amber-500 text-white">⚡ Today</span>
            )}
          </span>
          <span className="block truncate text-xs text-muted">{short}</span>
        </span>
        <span className="shrink-0 tabular-nums font-medium text-muted">{money(cash)}</span>
        <svg
          className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform ${open ? "" : "-rotate-90"}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="col-span-4 grid grid-cols-subgrid pb-3">
          <div className="col-span-4 pl-8 pb-2 flex flex-wrap items-center gap-2">
            <TimingSwitch
              instant={instant}
              onChange={onInstant}
              labels={[`On ${fmtDate(realDate)}`, "⚡ Instant"]}
              ariaLabel="When this wave lands"
            />
            <span className="text-[11px] text-faint">
              {instant ? "Paid today, no interest or minimums before it." : "Includes minimums paid until it lands."}
            </span>
          </div>

          <SubRow label="Before" t={before} />
          <SubRow label="After" t={after} from={before} strong />

          {perDebt.length > 0 && (
            <ul className="col-span-4 pl-8 pt-2 space-y-0.5">
              {perDebt.map((d) => (
                <li key={d.id} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="truncate text-muted">{d.name}</span>
                  <span className="shrink-0 tabular-nums text-muted">
                    {money(d.before)} → <span className="font-semibold text-foreground">{money(d.after)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {details.length > 0 && (
            <ul className="col-span-4 pl-8 pt-2 space-y-0.5">
              {details.map((d) => (
                <li key={d} className="text-xs text-faint">
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function SubRow({ label, t, from, strong }: { label: string; t: Totals; from?: Totals; strong?: boolean }) {
  return (
    <>
      <span className={`pl-8 py-1 text-xs self-start ${strong ? "font-semibold text-foreground" : "text-muted"}`}>{label}</span>
      <span className="py-1 text-xs"><Cell value={t.owed} was={from?.owed} /></span>
      <span className="py-1 text-xs"><Cell value={t.pay} was={from?.pay} /></span>
      <span className="py-1 text-xs"><Cell value={t.interest} was={from?.interest} /></span>
    </>
  );
}
