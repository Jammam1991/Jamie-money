"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtApr, fmtMoney, fmtPayoff, isDebtScope, type DebtAccount } from "@/lib/debt";
import { isHelocAccount } from "@/lib/heloc";
import { DebtOwnerSelect } from "@/components/DebtOwnerSelect";
import {
  autoAllocate,
  comparePlan,
  DEFAULT_LOAN_APR,
  DEFAULT_LOAN_TERM,
  fmtDate,
  FUNDING_SOURCES,
  fundingSourceEmoji,
  isTransfer,
  loanDebtsFromWaves,
  loanPayment,
  minDueOn,
  monthIndex,
  resolveWaves,
  simulate,
  toPlanDebt,
  waveCash,
  ymd,
  type Lump,
  type PlanDebt,
  waveLoanId,
  type Wave,
} from "@/lib/refinance";
import {
  planOwnerOf,
  PLAN_OWNERS,
  PLAN_OWNER_LABEL,
  PLAN_OWNER_SHORT,
  type PlanOwner,
  type RefinancePlan,
} from "@/lib/refinance-plan";
import { DebtSecuredBySelect } from "@/components/DebtSecuredBySelect";
import { RefinanceSimpleSummary } from "@/components/RefinanceSimpleSummary";
import { WhoseDebtDropdown } from "@/components/WhoseDebtDropdown";

/**
 * One-tap owner combinations. The checkboxes underneath can express any set at
 * all; these are just the ones worth a single click. Presets whose owners have
 * no debt on file are dropped, and any that collapse onto the same set of
 * owners as an earlier one (a preset naming only owners that don't exist here)
 * are dropped too, so there are never two buttons that do the same thing.
 *
 * "On the hook" is the one that needs the guarantor split: a business card
 * Chris personally signed for is his problem if it goes bad, so it belongs in
 * his plan even though the business owes it.
 */
const OWNER_PRESETS: { label: string; owners: PlanOwner[] }[] = [
  { label: "Everyone", owners: PLAN_OWNERS },
  { label: "Chris only", owners: ["chris"] },
  { label: "Jamie only", owners: ["jamie"] },
  { label: "Chris + Joint", owners: ["chris", "joint"] },
  { label: "Jamie + Joint", owners: ["jamie", "joint"] },
  { label: "All Chris is on the hook for", owners: ["chris", "joint", "business:chris", "business:joint"] },
  { label: "All Jamie is on the hook for", owners: ["jamie", "joint", "business:jamie", "business:joint"] },
  { label: "All personal", owners: ["chris", "jamie", "joint", "lennon"] },
  { label: "Business only", owners: ["business:chris", "business:jamie", "business:joint", "business:none"] },
];

/**
 * "Chris + Joint", "Everyone", "Nobody" — how the current pick reads in prose.
 * Only owners with debt on file count, so a stored plan that still ticks
 * "Business · unsecured" when nothing is unsecured reads "Everyone" instead of
 * spelling out eight names. Longer lists get cut short for the same reason.
 */
function ownerSummary(selected: PlanOwner[], available: PlanOwner[]): string {
  const inPlay = available.filter((o) => selected.includes(o));
  if (inPlay.length === 0) return "Nobody";
  if (inPlay.length === available.length) return "Everyone";
  const names = inPlay.map((o) => PLAN_OWNER_SHORT[o] ?? o);
  if (names.length <= 3) return names.join(" + ");
  return `${names.slice(0, 3).join(" + ")} +${names.length - 3} more`;
}

/** "mortgages and auto loans left out" — empty string when nothing is. */
function exclusionSummary(mortgages: boolean, autoLoans: boolean, heloc: boolean): string {
  const parts = [
    mortgages && "mortgages",
    autoLoans && "auto loans",
    heloc && "home equity",
  ].filter(Boolean) as string[];
  if (parts.length === 0) return "";
  const last = parts[parts.length - 1];
  const rest = parts.slice(0, -1);
  return `${rest.length > 0 ? `${rest.join(", ")} and ` : ""}${last} left out`;
}

/** `null` months means "still not clear inside the 10-year window we model". */
function payoffLabel(months: number | null): string {
  return months === null ? "10 yr+" : fmtPayoff(months);
}

const KIND_LABEL: Record<Wave["kind"], string> = {
  income: "Income",
  asset: "Asset sale",
  loan: "New loan",
};

function num(v: string): number {
  const n = parseFloat(v.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

type TileMetric =
  // Where things stand today.
  | "balance"
  | "interest_month"
  | "interest_year"
  | "minimums"
  // Where the plan leaves you — same debts, measured on the plan's timeline.
  | "plan_balance"
  | "plan_interest_month"
  | "plan_minimums"
  | "plan_payoff"
  // What the plan wins you, per debt.
  | "saved_interest"
  | "saved_interest_month"
  | "freed_payment"
  | null;

const DRILL_TITLE: Record<NonNullable<TileMetric>, string> = {
  balance: "Total balance breakdown",
  interest_month: "Monthly interest breakdown",
  interest_year: "Annual interest breakdown",
  minimums: "Monthly minimums breakdown",
  plan_balance: "Balance left, debt by debt",
  plan_interest_month: "Monthly interest after the plan",
  plan_minimums: "Minimums left, debt by debt",
  plan_payoff: "When each debt clears",
  saved_interest: "Interest saved, debt by debt",
  saved_interest_month: "Monthly interest saved, debt by debt",
  freed_payment: "Payment freed, debt by debt",
};

/** Sorts "never clears" to the far end rather than treating it as month 0. */
const NEVER_MONTHS = 999;

type DrillRow = {
  id: string;
  name: string;
  apr: number;
  /** Sort key and bar length. */
  value: number;
  /** What's printed on the right. */
  display: string;
  /** The grey line underneath. */
  note: string;
  percent: number;
};

/** How the drilldown list is ordered. "value" is whichever number that
 *  drilldown is showing, so "Amount" always means the figure on the right. */
type DrillSort = { key: "value" | "name" | "rate"; dir: "asc" | "desc" };

const DRILL_SORTS: { key: DrillSort["key"]; label: string }[] = [
  { key: "value", label: "Amount" },
  { key: "name", label: "Name" },
  { key: "rate", label: "Rate" },
];

function Tile({
  label,
  value,
  sub,
  tone = "default",
  metric,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "default" | "pos" | "neg";
  metric?: TileMetric;
  onClick?: () => void;
}) {
  const color =
    tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : "text-foreground";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!metric}
      className={`px-4 py-3 text-left ${metric ? "hover:bg-surface/50 transition-colors cursor-pointer" : ""}`}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">{label}</div>
      <div className={`text-xl font-bold tabular-nums ${color}`}>{value}</div>
      {sub && <div className="text-[11px] text-faint mt-0.5">{sub}</div>}
    </button>
  );
}

/** One rung of the balance walk: a label, the dollar figure, and a bar whose
 *  width is proportional to `max` — so the shrinking balance reads visually,
 *  not just numerically. */
function WaterfallStep({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.max(value > 0.5 ? 2 : 0, (value / max) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span className="text-xs text-muted">{label}</span>
        <span className="text-sm font-bold tabular-nums text-foreground">
          {fmtMoney(value, { decimals: 0 })}
        </span>
      </div>
      <div className="h-2 rounded-full bg-surface overflow-hidden">
        <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** The arrow connecting two rungs — what happened, and by how much. */
function WaterfallDelta({ label, value }: { label: string; value: number }) {
  const positive = value >= 0;
  return (
    <div className="flex items-center gap-2 pl-1 py-2">
      <svg
        className="w-3.5 h-3.5 text-faint shrink-0"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
      </svg>
      <span className="text-[11px] text-muted">{label}</span>
      <span
        className={`text-[11px] font-semibold tabular-nums ml-auto ${positive ? "text-pos" : "text-neg"}`}
      >
        {positive ? "−" : "+"}
        {fmtMoney(Math.abs(value), { decimals: 0 })}
      </span>
    </div>
  );
}

/**
 * The balance walk from today to the last wave's date, laid out step by
 * step so "$298K today, $105K in waves, $156K left" doesn't read like a
 * subtraction that doesn't add up. Waves land on their own dates and
 * minimums keep working in between, so the wave step never nets out to the
 * wave total — the note underneath says why, whenever the gap is worth
 * naming.
 */
function PlanWaterfall({
  startBalance,
  beforeWavesBalance,
  afterBalance,
  months,
  totalCash,
  waveDate,
}: {
  startBalance: number;
  beforeWavesBalance: number;
  afterBalance: number;
  months: number;
  totalCash: number;
  waveDate: string;
}) {
  const max = Math.max(startBalance, 1);
  const minimumsDelta = startBalance - beforeWavesBalance;
  const waveDelta = beforeWavesBalance - afterBalance;

  return (
    <div className="px-5 py-4 border-b border-border">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-3">
        How {fmtMoney(startBalance, { decimals: 0 })} becomes {fmtMoney(afterBalance, { decimals: 0 })}
      </div>
      <WaterfallStep label="Starting debt, today" value={startBalance} max={max} />
      {/* "All at once" lands every wave today, so no months of minimums run
          first — the step would only read "0 mos −$0". */}
      {months > 0 && (
        <>
          <WaterfallDelta
            label={`Minimum payments, ${months} mo${months === 1 ? "" : "s"}`}
            value={minimumsDelta}
          />
          <WaterfallStep label="Before any wave lands" value={beforeWavesBalance} max={max} />
        </>
      )}
      <WaterfallDelta
        label={`${fmtMoney(totalCash, { decimals: 0 })} in waves, ${months > 0 ? "landing over time" : "all paid today"}`}
        value={waveDelta}
      />
      <WaterfallStep label={`After the plan, ${fmtDate(waveDate)}`} value={afterBalance} max={max} />
      {Math.abs(totalCash - waveDelta) > 1 && (
        <p className="text-[11px] text-faint mt-3">
          The {fmtMoney(totalCash, { decimals: 0 })} across your waves doesn&apos;t come straight off
          the top. Each wave lands on its own date, minimums keep paying balances down (and interest
          keeps adding to them) in between, and money a wave borrows shifts a balance onto a new loan
          rather than erasing it.
        </p>
      )}
    </div>
  );
}

export type SaveState = "idle" | "saving" | "saved" | "error";

export function RefinancePlanner({
  accounts,
  allAccounts,
  initialPlan,
  onOwnersChange,
  onPlanChange,
  saveState = "idle",
}: {
  accounts: DebtAccount[];
  /** Every household account, regardless of the current sub-view — the
   *  payoff picker draws from this so a Chris Only view can still assign a
   *  wave to Jamie's cards. `owners` still controls the headline default. */
  allAccounts: DebtAccount[];
  initialPlan: RefinancePlan;
  /** Lets the rest of the page follow the same owner selection. */
  onOwnersChange?: (owners: PlanOwner[]) => void;
  /** Every edit goes up to the version picker, which saves the whole set. */
  onPlanChange?: (plan: RefinancePlan) => void;
  saveState?: SaveState;
}) {
  const today = useMemo(() => new Date(), []);
  const [drilldownMetric, setDrilldownMetric] = useState<TileMetric>(null);
  // Rate-first matches the order the plan attacks debt in, so it stays the
  // default; name and amount are there for finding a specific card.
  const [drillSort, setDrillSort] = useState<DrillSort>({ key: "rate", dir: "desc" });

  // Purely view preferences — not saved with the plan, so a section never
  // comes back collapsed on another device just because it was here.
  const [wavesOpen, setWavesOpen] = useState(false);
  const [planDoesOpen, setPlanDoesOpen] = useState(false);
  const [perDebtOpen, setPerDebtOpen] = useState(false);
  // Each wave collapses on its own too — a plan with several waves otherwise
  // greets you with every field of every one of them at once.
  const [collapsedWaveIds, setCollapsedWaveIds] = useState<Set<string>>(new Set());
  // Eight owner buttons, five owner checkboxes and three type checkboxes are a
  // wall of controls to greet someone with. Collapsed, the same choices read as
  // one plain sentence — "Everyone · mortgages and auto loans left out".
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [finePrintOpen, setFinePrintOpen] = useState(false);

  // Instant Payoff: a read-only what-if overlay, not part of `plan` and
  // never saved. Reloading the page — or just switching it off — drops it
  // without a trace, and it never edits a wave's real scheduled date.
  const [instantAll, setInstantAll] = useState(false);
  const [instantWaveIds, setInstantWaveIds] = useState<Set<string>>(new Set());
  const anyInstant = instantAll || instantWaveIds.size > 0;
  const toggleInstantWave = (waveId: string) =>
    setInstantWaveIds((prev) => {
      const next = new Set(prev);
      if (next.has(waveId)) next.delete(waveId);
      else next.add(waveId);
      return next;
    });

  // One wave's own switch. Turning a wave back to its real date while
  // "all today" is on keeps every other wave instant.
  const setWaveInstant = (waveId: string, on: boolean) => {
    if (instantAll) {
      if (on) return;
      setInstantAll(false);
      setInstantWaveIds(new Set(plan.waves.map((w) => w.id).filter((id) => id !== waveId)));
      return;
    }
    setInstantWaveIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(waveId);
      else next.delete(waveId);
      return next;
    });
  };

  const allDebts: PlanDebt[] = useMemo(
    () =>
      accounts
        .filter((a) => a.balance > 0)
        .map((a) => toPlanDebt(a, today))
        .sort((a, b) => b.apr - a.apr || b.balance - a.balance),
    [accounts, today],
  );

  // The whole household, independent of the owner filter above — this is
  // what the payoff picker offers, so assigning Jamie's medical payout to her
  // cards doesn't require switching the page's default view to see her debt.
  const allHouseholdDebts: PlanDebt[] = useMemo(
    () =>
      allAccounts
        .filter((a) => a.balance > 0)
        .map((a) => toPlanDebt(a, today))
        .sort((a, b) => b.apr - a.apr || b.balance - a.balance),
    [allAccounts, today],
  );

  // One state object so the whole plan saves as a single document. It's seeded
  // from the server, so what's on screen matches what's stored on first paint.
  const [plan, setPlan] = useState<RefinancePlan>(initialPlan);
  const {
    waves,
    lumps,
    skipMortgages,
    skipAutoLoans,
    skipHeloc,
    owners,
    autoPlanExcludedIds,
    autoPlanProtected,
    skippedDebtIds,
  } = plan;

  const setWaves = (u: Wave[] | ((prev: Wave[]) => Wave[])) =>
    setPlan((p) => ({ ...p, waves: typeof u === "function" ? u(p.waves) : u }));

  // Displayed chronologically so moving a wave's date visibly reorders it,
  // instead of leaving it sitting wherever it was first added.
  const sortedWaves = useMemo(
    () => [...waves].sort((a, b) => a.date.localeCompare(b.date)),
    [waves],
  );
  const setLumps = (u: Lump[] | ((prev: Lump[]) => Lump[])) =>
    setPlan((p) => ({ ...p, lumps: typeof u === "function" ? u(p.lumps) : u }));
  const setSkipMortgages = (v: boolean) => setPlan((p) => ({ ...p, skipMortgages: v }));
  const setSkipAutoLoans = (v: boolean) => setPlan((p) => ({ ...p, skipAutoLoans: v }));
  const setSkipHeloc = (v: boolean) => setPlan((p) => ({ ...p, skipHeloc: v }));

  /** Whether auto-plan is allowed to touch this debt at all. */
  const toggleAutoPlanExcluded = (debtId: string) =>
    setPlan((p) => {
      const has = p.autoPlanExcludedIds.includes(debtId);
      return {
        ...p,
        autoPlanExcludedIds: has
          ? p.autoPlanExcludedIds.filter((id) => id !== debtId)
          : [...p.autoPlanExcludedIds, debtId],
      };
    });

  /** Dollars of this debt auto-plan should leave alone. 0/blank clears it. */
  const setAutoPlanProtected = (debtId: string, amount: number) =>
    setPlan((p) => {
      const next = { ...p.autoPlanProtected };
      if (amount > 0) next[debtId] = amount;
      else delete next[debtId];
      return { ...p, autoPlanProtected: next };
    });

  /**
   * Whether this debt can receive money from this plan at all — stronger
   * than "skip in auto-plan": the picker won't offer it and turning this on
   * clears out any lumps already sitting on it (as a payment or a transfer
   * destination), so the plan recalculates without them.
   */
  const toggleSkippedDebt = (debtId: string) =>
    setPlan((p) => {
      const has = p.skippedDebtIds.includes(debtId);
      return {
        ...p,
        skippedDebtIds: has
          ? p.skippedDebtIds.filter((id) => id !== debtId)
          : [...p.skippedDebtIds, debtId],
        lumps: has ? p.lumps : p.lumps.filter((l) => l.debtId !== debtId && l.toDebtId !== debtId),
      };
    });

  /** Always stored in canonical order, so two identical picks compare equal. */
  const setOwners = (next: PlanOwner[]) =>
    setPlan((p) => ({ ...p, owners: PLAN_OWNERS.filter((o) => next.includes(o)) }));

  const toggleOwner = (o: PlanOwner) =>
    setPlan((p) => {
      const next = p.owners.includes(o)
        ? p.owners.filter((x) => x !== o)
        : [...p.owners, o];
      return { ...p, owners: PLAN_OWNERS.filter((x) => next.includes(x)) };
    });

  // Hand every edit up; the version picker saves all versions together a
  // beat after typing stops. Skips the first render — nothing changed yet.
  const firstPlanRef = useRef(plan);
  useEffect(() => {
    if (plan === firstPlanRef.current) return;
    onPlanChange?.(plan);
  }, [plan, onPlanChange]);

  // Owners with debt on file — the only ones worth offering a checkbox for.
  // A business bucket only appears once something is actually tagged to it,
  // so "Business · unsecured" isn't offered when everything has a guarantor.
  const availableOwners = useMemo(() => {
    const present = new Set(allDebts.map((d) => planOwnerOf(d.scope, d.securedBy)));
    return PLAN_OWNERS.filter((o) => present.has(o));
  }, [allDebts]);

  // Everything the type exclusions leave standing, before the owner filter.
  // Kept separate so each owner's checkbox can say what checking it would add.
  //
  // Some HELOCs (e.g. the Beacon HELOC) are stored with type "mortgage" since
  // they're secured by the house — checked here by name first so "leave
  // mortgages out" and "leave home equity loans out" stay independent instead
  // of one silently absorbing the other.
  const passesTypeFilter = useCallback(
    (d: PlanDebt) => {
      const heloc = isHelocAccount(d.name);
      if (skipHeloc && heloc) return false;
      if (skipMortgages && d.type === "mortgage" && !heloc) return false;
      if (skipAutoLoans && d.type === "auto_loan") return false;
      return true;
    },
    [skipMortgages, skipAutoLoans, skipHeloc],
  );

  const typeEligible = useMemo(
    () => allDebts.filter(passesTypeFilter),
    [allDebts, passesTypeFilter],
  );

  // Same type exclusions, but over the whole household rather than the
  // current owner scope — this is the picker's universe.
  const allTypeEligible = useMemo(
    () => allHouseholdDebts.filter(passesTypeFilter),
    [allHouseholdDebts, passesTypeFilter],
  );

  const skippedIdSet = useMemo(() => new Set(skippedDebtIds), [skippedDebtIds]);

  // Every household debt a wave is allowed to target — everyone, not just
  // the owners currently checked, minus whatever's been skipped outright.
  const pickableDebts = useMemo(
    () => allTypeEligible.filter((d) => !skippedIdSet.has(d.id)),
    [allTypeEligible, skippedIdSet],
  );

  const ownerStats = useMemo(() => {
    const out = new Map<PlanOwner, { count: number; balance: number }>();
    for (const d of typeEligible) {
      const key = planOwnerOf(d.scope, d.securedBy);
      const row = out.get(key) ?? { count: 0, balance: 0 };
      row.count += 1;
      row.balance += d.balance;
      out.set(key, row);
    }
    return out;
  }, [typeEligible]);

  // The universe of debt the plan is allowed to touch: the checked owners,
  // plus any debt the picker was used to assign money to from outside that
  // scope. Picking Jamie's card from a Chris Only view has to keep counting
  // in the math even though "Whose debt" only has Chris ticked — otherwise
  // the money would be assigned on screen but silently do nothing.
  //
  // That wider set is only the waves' working set, though. Everything the page
  // reports — totals, the breakdowns, the summary, the per-debt list — uses
  // `scopedDebts`, exactly the owners picked. "Chris only" showing Jamie's card
  // because a wave happens to pay it read as the filter being broken.
  const { debts, scopedDebts, touchedOutsideCount } = useMemo(() => {
    const picked = new Set(owners);
    const chosen = typeEligible.filter((d) => picked.has(planOwnerOf(d.scope, d.securedBy)));
    const chosenIds = new Set(chosen.map((d) => d.id));
    const touchedOutside = allTypeEligible.filter(
      (d) =>
        !chosenIds.has(d.id) &&
        !skippedIdSet.has(d.id) &&
        lumps.some((l) => l.debtId === d.id || l.toDebtId === d.id),
    );
    return {
      debts: touchedOutside.length ? [...chosen, ...touchedOutside] : chosen,
      scopedDebts: chosen,
      touchedOutsideCount: touchedOutside.length,
    };
  }, [typeEligible, owners, allTypeEligible, skippedIdSet, lumps]);

  // Presets are clamped to the owners that actually exist, so "Jamie + Joint"
  // in a Chris-only view doesn't offer a button that selects nothing.
  const presets = useMemo(() => {
    const seen = new Set<string>();
    const out: { label: string; owners: PlanOwner[] }[] = [];
    for (const p of OWNER_PRESETS) {
      const clamped = availableOwners.filter((o) => p.owners.includes(o));
      const key = clamped.join(",");
      if (clamped.length === 0 || seen.has(key)) continue;
      seen.add(key);
      out.push({ label: p.label, owners: clamped });
    }
    return out;
  }, [availableOwners]);

  // Let the rest of the page (the rate analyzer) follow the same selection.
  // `plan.owners` keeps its identity when other fields change, so this only
  // fires when the owner pick really moves.
  useEffect(() => {
    onOwnersChange?.(owners);
  }, [owners, onOwnersChange]);

  const debtById = useMemo(() => new Map(debts.map((d) => [d.id, d])), [debts]);

  // Drop allocations pointing at debts (or waves) that no longer exist. A
  // transfer whose destination has dropped out of the plan becomes a plain
  // payment, which would silently spend cash you never had — drop those too.
  const activeLumps = useMemo(
    () =>
      lumps.filter(
        (l) =>
          debtById.has(l.debtId) &&
          waves.some((w) => w.id === l.waveId) &&
          (!l.toDebtId || debtById.has(l.toDebtId)),
      ),
    [lumps, debtById, waves],
  );

  const nowTotals = useMemo(() => {
    let balance = 0;
    let minPayment = 0;
    let monthlyInterest = 0;
    let weighted = 0;
    for (const d of scopedDebts) {
      balance += d.balance;
      minPayment += minDueOn(d.minPayment, d.balance);
      monthlyInterest += (d.balance * d.apr) / 100 / 12;
      weighted += d.balance * d.apr;
    }
    return {
      balance,
      minPayment,
      monthlyInterest,
      apr: balance > 0 ? weighted / balance : 0,
    };
  }, [scopedDebts]);

  /** Same column twice flips direction; a new column starts the way you'd
   *  expect — A→Z for a name, biggest-first for a number. */
  function sortDrillBy(key: DrillSort["key"]) {
    setDrillSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "name" ? "asc" : "desc" },
    );
  }

  // A loan wave isn't free money — it becomes a debt of its own on that date.
  // A refinance's synthetic loan only belongs if the debt it replaces is
  // still in the active plan — otherwise toggling that debt out (a type
  // filter, an owner-scope change, the skip list) leaves the "new" loan
  // behind with nothing to show for it.
  const debtIdSet = useMemo(() => new Set(debts.map((d) => d.id)), [debts]);
  const newLoans = useMemo(() => loanDebtsFromWaves(waves, debtIdSet), [waves, debtIdSet]);

  // What every debt will actually owe on the day each wave lands, net of the
  // minimums paid between now and then and anything earlier waves did to it.
  // Nobody knows next October's balance off the top of their head, so the
  // planner works it out rather than making you type a guess.
  //
  // A "Full" payoff is a standing instruction — clear whatever this owes when
  // the money lands — not a number frozen at the moment the button was
  // clicked. Waves are resolved oldest first, each one repriced against the
  // real (already-resolved) amounts of everything before it, so dragging one
  // wave's date around reprices its own full payoffs and ripples forward into
  // every later wave's projected balances too.
  //
  // The universe here is every pickable household debt, not just the ones
  // currently in scope — a debt has to have an accurate projected balance
  // ready before its first click, not only after it's already been assigned.
  const { projectedByWave, resolvedLumps } = useMemo(
    () => resolveWaves([...pickableDebts, ...newLoans], waves, activeLumps, today),
    [pickableDebts, newLoans, waves, activeLumps, today],
  );

  // A blank refinance auto-sizes to the debt it replaces, so what it brings
  // to the table is that debt's projected balance — reading the amount box
  // straight would call it $0 while its payoff still spends the money.
  const totalCash = waves.reduce((s, w) => s + waveCash(w, projectedByWave[w.id] ?? {}), 0);

  // Transfers move a balance around instead of spending the wave's cash, so
  // they never count against what a wave has to give.
  const totalAllocated = resolvedLumps
    .filter((l) => !isTransfer(l))
    .reduce((s, l) => s + l.amount, 0);
  const totalTransferred = resolvedLumps
    .filter(isTransfer)
    .reduce((s, l) => s + l.amount, 0);

  // The same plan seen through "Whose debt": only the picked owners' debts,
  // and the money aimed at those. Money a wave sends to someone else's debt is
  // left out here rather than counted as unused — it is spent, just not on
  // this view's debt. A balance moved off one of this view's debts onto
  // someone else's leaves the view with it.
  const scopedIdSet = useMemo(() => new Set(scopedDebts.map((d) => d.id)), [scopedDebts]);
  const pickableIdSet = useMemo(() => new Set(pickableDebts.map((d) => d.id)), [pickableDebts]);
  const scopeLumps = useCallback(
    (all: Lump[], loans: PlanDebt[]) => {
      const inScope = new Set([...scopedIdSet, ...loans.map((l) => l.id)]);
      return all.filter((l) => inScope.has(l.debtId));
    },
    [scopedIdSet],
  );
  // A loan counts in this view only for the part of it spent on this view's
  // debts. Deciding by "Replaces" alone kept a $20k cash-out loan whole under
  // "Jamie only" while dropping the Chris cards it paid off — debt up $20k —
  // and kept a refinance's full amount while dropping the leftover it sent to
  // someone else (or dropped the loan but kept what it paid here).
  const scopeLoans = useCallback(
    (ws: Wave[], resolved: Lump[]) => {
      const loanIds = new Set(ws.filter((w) => w.kind === "loan").map((w) => waveLoanId(w.id)));
      const away = new Map<string, number>();
      for (const l of resolved) {
        if (l.toDebtId || scopedIdSet.has(l.debtId) || loanIds.has(l.debtId)) continue;
        away.set(l.waveId, (away.get(l.waveId) ?? 0) + l.amount);
      }
      // A refinance of a debt that's been skipped or filtered out by type
      // stays out, as everywhere else on the page.
      return loanDebtsFromWaves(ws, pickableIdSet).flatMap((loan) => {
        const waveId = ws.find((w) => waveLoanId(w.id) === loan.id)?.id ?? "";
        // A blank refinance sizes itself to the debt it replaces and spends it
        // all there, so it belongs wherever that debt does.
        if (loan.balance <= 0.005) {
          return loan.replacesDebtId && scopedIdSet.has(loan.replacesDebtId) ? [loan] : [];
        }
        const here = loan.balance - (away.get(waveId) ?? 0);
        if (here <= 0.005) return [];
        if (here >= loan.balance) return [loan];
        return [{
          ...loan,
          balance: here,
          minPayment: loanPayment(here, loan.apr, loan.termMonths ?? DEFAULT_LOAN_TERM),
        }];
      });
    },
    [scopedIdSet, pickableIdSet],
  );
  const scopedNewLoans = useMemo(() => scopeLoans(waves, resolvedLumps), [scopeLoans, waves, resolvedLumps]);
  const scopedLumps = useMemo(
    () => scopeLumps(resolvedLumps, scopedNewLoans),
    [scopeLumps, resolvedLumps, scopedNewLoans],
  );

  const comparison = useMemo(
    () => comparePlan(scopedDebts, scopedNewLoans, scopedLumps, waves, today),
    [scopedDebts, scopedNewLoans, scopedLumps, waves, today],
  );

  // Instant Payoff: a read-only "what if this landed today" recompute, built
  // from the same engine as the real plan but fed a schedule where the
  // flagged waves (and their lumps) are dated today instead of on the
  // calendar — no interest, no minimum payments in between. Falls straight
  // back to the real `comparison` when nothing is flagged, so switching it
  // off costs nothing and leaves zero trace.
  const displayInputs = useMemo(() => {
    if (!anyInstant) {
      return { waves, loans: scopedNewLoans, lumps: scopedLumps, allLumps: resolvedLumps, projectedByWave };
    }
    const todayStr = ymd(today);
    const isInstant = (waveId: string) => instantAll || instantWaveIds.has(waveId);
    const instantWaves = waves.map((w) => (isInstant(w.id) ? { ...w, date: todayStr } : w));
    const instantLumps = activeLumps.map((l) =>
      isInstant(l.waveId) ? { ...l, date: todayStr } : l,
    );
    // A loan wave's loan is drawn today too, not on its calendar date.
    const instantLoans = loanDebtsFromWaves(instantWaves, debtIdSet);
    const { resolvedLumps: instantResolved, projectedByWave: instantProjected } = resolveWaves(
      [...pickableDebts, ...instantLoans],
      instantWaves,
      instantLumps,
      today,
    );
    const instantScopedLoans = scopeLoans(instantWaves, instantResolved);
    return {
      waves: instantWaves,
      loans: instantScopedLoans,
      lumps: scopeLumps(instantResolved, instantScopedLoans),
      allLumps: instantResolved,
      projectedByWave: instantProjected,
    };
  }, [
    anyInstant,
    instantAll,
    instantWaveIds,
    waves,
    scopedNewLoans,
    scopedLumps,
    resolvedLumps,
    projectedByWave,
    activeLumps,
    pickableDebts,
    debtIdSet,
    scopeLoans,
    scopeLumps,
    today,
  ]);
  const displayComparison = useMemo(
    () =>
      anyInstant
        ? comparePlan(scopedDebts, displayInputs.loans, displayInputs.lumps, displayInputs.waves, today)
        : comparison,
    [anyInstant, comparison, scopedDebts, displayInputs, today],
  );

  // Debts the simulation can never retire — no minimum on file, or a payment
  // that only covers the interest. One of these pins "Debt-free in" at
  // 10 yr+ regardless of how much the plan throws at everything else.
  const stalledDebts = useMemo(
    () =>
      displayComparison.plan.stalledDebtIds
        .map((id) => debtById.get(id))
        .filter((d): d is PlanDebt => d != null),
    [displayComparison, debtById],
  );

  // One row per debt for whichever tile is open. The "today" tiles read the
  // balances on file; the plan's tiles read the simulation, so the rows always
  // add up to the headline sitting above them.
  const drillRows = useMemo<DrillRow[]>(() => {
    if (!drilldownMetric) return [];
    const metric = drilldownMetric;
    const money = (n: number) => fmtMoney(n, { decimals: 0 });
    // fmtMoney drops the sign; a new loan's extra interest or payment is a
    // negative row and has to read as one.
    const signedMoney = (n: number) => `${Math.round(n) < 0 ? "−" : ""}${money(n)}`;
    const monthlyOn = (balance: number, apr: number) => (balance * apr) / 100 / 12;
    let rows: DrillRow[];

    if (
      metric === "balance" ||
      metric === "interest_month" ||
      metric === "interest_year" ||
      metric === "minimums"
    ) {
      rows = scopedDebts.map((d) => {
        const interest = monthlyOn(d.balance, d.apr);
        const value =
          metric === "balance"
            ? d.balance
            : metric === "interest_month"
              ? interest
              : metric === "interest_year"
                ? interest * 12
                : minDueOn(d.minPayment, d.balance);
        return {
          id: d.id,
          name: d.name,
          apr: d.apr,
          value,
          display: money(value),
          note: `${fmtApr(d.apr)} APR · ${money(d.balance)} balance`,
          percent: 0,
        };
      });
    } else {
      // A loan the plan takes out is real debt on the other side of it, so it
      // belongs in every "after" list — including as negative interest saved.
      // The simulated copy, so a blank refinance shows what it auto-sized to.
      const universe = [...scopedDebts, ...displayComparison.newLoans];
      rows = universe.map((d) => {
        const after = displayComparison.after.perDebt[d.id] ?? 0;
        // No baseline entry means the debt doesn't exist unless the plan
        // creates it, so doing nothing leaves it at zero.
        const before = displayComparison.before.perDebt[d.id] ?? 0;
        const aliveAfter = after > 0.005;

        if (metric === "plan_payoff") {
          const months = displayComparison.plan.perDebt[d.id]?.payoffMonth ?? null;
          const wasMonths = displayComparison.baseline.perDebt[d.id]?.payoffMonth ?? null;
          return {
            id: d.id,
            name: d.name,
            apr: d.apr,
            value: months ?? NEVER_MONTHS,
            display: payoffLabel(months),
            note:
              months === null
                ? `${fmtApr(d.apr)} APR · ${money(after)} still owing after 10 yr`
                : `${fmtApr(d.apr)} APR · ${payoffLabel(wasMonths)} doing nothing`,
            percent: 0,
          };
        }

        let value: number;
        let note: string;
        if (metric === "plan_balance") {
          value = after;
          note = aliveAfter
            ? `${fmtApr(d.apr)} APR · ${money(before)} doing nothing`
            : `${fmtApr(d.apr)} APR · cleared by the plan`;
        } else if (metric === "plan_interest_month") {
          value = monthlyOn(after, d.apr);
          note = `${fmtApr(d.apr)} APR · ${money(monthlyOn(before, d.apr))}/mo doing nothing`;
        } else if (metric === "plan_minimums") {
          value = minDueOn(d.minPayment, after);
          note = aliveAfter
            ? `${fmtApr(d.apr)} APR · ${money(after)} left`
            : `cleared · ${money(minDueOn(d.minPayment, before))}/mo no longer due`;
        } else if (metric === "saved_interest") {
          const planInterest = displayComparison.plan.perDebt[d.id]?.interest ?? 0;
          const baseInterest = displayComparison.baseline.perDebt[d.id]?.interest ?? 0;
          value = baseInterest - planInterest;
          note = `${money(baseInterest)} doing nothing → ${money(planInterest)} with the plan`;
        } else if (metric === "saved_interest_month") {
          value = monthlyOn(before, d.apr) - monthlyOn(after, d.apr);
          note = `${money(monthlyOn(before, d.apr))}/mo → ${money(monthlyOn(after, d.apr))}/mo`;
        } else {
          value = minDueOn(d.minPayment, before) - minDueOn(d.minPayment, after);
          note = aliveAfter
            ? `still owing ${money(after)} · payment ${value > 0.005 ? "shrinks to what's left" : "unchanged"}`
            : `cleared · ${money(minDueOn(d.minPayment, before))}/mo back in your pocket`;
        }
        return { id: d.id, name: d.name, apr: d.apr, value, display: signedMoney(value), note, percent: 0 };
      });
    }

    // Share of the total, except for payoff dates where the bar is a timeline
    // and the longest wait is the full width. Every denominator here is a sum
    // that can legitimately be 0 (no balances, an all-0% card, no minimum
    // payments), which rendered "NaN%" / "Infinity%" in the drill-down.
    const positive = rows.reduce((s, r) => s + Math.max(0, r.value), 0);
    const longest = rows.reduce((m, r) => Math.max(m, r.value), 0);
    for (const r of rows) {
      r.percent =
        metric === "plan_payoff"
          ? longest > 0
            ? (r.value / longest) * 100
            : 0
          : positive > 0
            ? (Math.max(0, r.value) / positive) * 100
            : 0;
    }

    const dir = drillSort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      // Case-insensitive and digit-aware, so "CAPITAL ONE" doesn't jump the
      // queue over "Barclays" and "(8493)" sorts like a number.
      if (drillSort.key === "name") {
        return dir * a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      }
      if (drillSort.key === "rate") return dir * (a.apr - b.apr || a.value - b.value);
      return dir * (a.value - b.value);
    });
  }, [scopedDebts, displayComparison, drilldownMetric, drillSort]);

  const hasPlan = totalAllocated > 0 || totalTransferred > 0;

  // Fully skipped debts are off-limits for auto-plan too — that's a superset
  // of "skip in auto-plan", not a separate decision to make twice.
  const excludedIdSet = useMemo(
    () => new Set([...autoPlanExcludedIds, ...skippedDebtIds]),
    [autoPlanExcludedIds, skippedDebtIds],
  );

  // Amounts pinned with the lock button — Auto-plan spends them first and
  // otherwise leaves them alone, instead of overwriting them like every
  // other cash lump.
  const lockedLumps = useMemo(() => lumps.filter((l) => l.locked && !isTransfer(l)), [lumps]);

  // Recommendation is always computed from a fresh avalanche run so it stays
  // an honest "what I'd do with this money", independent of manual edits.
  // Excluded and protected debts are instructions from whoever's running the
  // plan — the math would otherwise happily hit the highest-rate card even
  // when that's exactly the one they don't want auto-paid.
  const recommended = useMemo(
    () => autoAllocate(debts, newLoans, waves, today, excludedIdSet, autoPlanProtected, lockedLumps),
    [debts, newLoans, waves, today, excludedIdSet, autoPlanProtected, lockedLumps],
  );

  // Per-wave suggestions: what Auto-plan would do with whatever each wave
  // hasn't been given yet. Everything already assigned counts as spoken for
  // (locked or not), so taking one suggestion — or only part of it — re-aims
  // the rest at the cash that's actually left instead of re-suggesting it.
  const suggestedByWave = useMemo(() => {
    const committed = resolvedLumps.filter((l) => !isTransfer(l) && !l.refinancePayoff);
    const out: Record<string, Lump[]> = {};
    for (const l of autoAllocate(debts, newLoans, waves, today, excludedIdSet, autoPlanProtected, committed)) {
      // autoAllocate hands the committed lumps back marked locked — only the
      // new ones are suggestions.
      if (l.locked || l.amount < 1) continue;
      (out[l.waveId] ??= []).push(l);
    }
    return out;
  }, [resolvedLumps, debts, newLoans, waves, today, excludedIdSet, autoPlanProtected]);

  /** Cash already typed in for a debt in a wave (transfers don't count). */
  function assignedIn(waveId: string, debtId: string) {
    return lumps.find((l) => l.waveId === waveId && l.debtId === debtId && !isTransfer(l))?.amount ?? 0;
  }

  /**
   * Takes the suggestions picked in one wave, at whatever amount was chosen
   * for each. A suggestion for a debt that already has an amount is a top-up,
   * so it adds to that amount instead of replacing it.
   */
  function acceptSuggestions(wave: Wave, picks: { debtId: string; amount: number }[]) {
    for (const p of picks) {
      const total = assignedIn(wave.id, p.debtId) + p.amount;
      setLump(wave.id, p.debtId, Math.round(total * 100) / 100, wave.date);
    }
  }

  /** Empties one wave so it can be re-picked from fresh suggestions. Locked amounts and transfers stay. */
  function clearWave(waveId: string) {
    setLumps((prev) => prev.filter((l) => l.waveId !== waveId || l.locked || isTransfer(l)));
  }

  function applyRecommendation() {
    // The recommendation already carries the locked amounts through exactly
    // as they were (autoAllocate seeds them back in first). Any balance
    // transfers you set up by hand are a separate decision, so they survive
    // too — only the unlocked cash lumps actually get replaced.
    setLumps((prev) => [...prev.filter(isTransfer), ...recommended]);
  }

  function updateWave(id: string, patch: Partial<Wave>) {
    setWaves((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  }

  function addWave() {
    const id = `w${Date.now().toString(36)}`;
    const last = waves[waves.length - 1];
    setWaves((prev) => [
      ...prev,
      {
        id,
        label: `Wave ${prev.length + 1}`,
        date: last?.date ?? new Date().toISOString().slice(0, 10),
        amount: 0,
        kind: "income",
        source: "other",
      },
    ]);
  }

  function removeWave(id: string) {
    setWaves((prev) => prev.filter((w) => w.id !== id));
    setLumps((prev) => prev.filter((l) => l.waveId !== id));
    setInstantWaveIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function toggleWaveCollapsed(id: string) {
    setCollapsedWaveIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * Allocations are identified by wave + debt + destination, so paying a debt
   * down AND moving part of it elsewhere in the same wave stay separate rows.
   */
  function setLump(
    waveId: string,
    debtId: string,
    amount: number,
    date: string,
    toDebtId: string | null = null,
    full: boolean = false,
  ) {
    setLumps((prev) => {
      const existing = prev.find(
        (l) =>
          l.waveId === waveId && l.debtId === debtId && (l.toDebtId ?? null) === toDebtId,
      );
      const rest = prev.filter((l) => l !== existing);
      if (amount <= 0) return rest;
      // Editing the amount by hand doesn't un-pin it — only the lock button does.
      return [...rest, { waveId, debtId, amount, date, toDebtId, full, locked: existing?.locked }];
    });
  }

  /** Pins/unpins a lump's amount so Auto-plan leaves it exactly as typed. */
  function toggleLumpLocked(waveId: string, debtId: string, toDebtId: string | null = null) {
    setLumps((prev) =>
      prev.map((l) =>
        l.waveId === waveId && l.debtId === debtId && (l.toDebtId ?? null) === toDebtId
          ? { ...l, locked: !l.locked }
          : l,
      ),
    );
  }

  /**
   * Keeps this debt out of one specific wave — Auto-plan skips it there and
   * the manual picker won't offer it, but it's still fair game in every
   * other wave. Excluding a debt that already has money assigned in this
   * wave clears that assignment.
   */
  function toggleWaveExcluded(waveId: string, debtId: string) {
    setPlan((p) => {
      const target = p.waves.find((w) => w.id === waveId);
      const wasExcluded = (target?.excludedDebtIds ?? []).includes(debtId);
      const waves = p.waves.map((w) => {
        if (w.id !== waveId) return w;
        const cur = w.excludedDebtIds ?? [];
        const excludedDebtIds = wasExcluded
          ? cur.filter((id) => id !== debtId)
          : [...cur, debtId];
        return { ...w, excludedDebtIds };
      });
      const lumps = wasExcluded
        ? p.lumps
        : p.lumps.filter(
            (l) => !(l.waveId === waveId && (l.debtId === debtId || l.toDebtId === debtId)),
          );
      return { ...p, waves, lumps };
    });
  }

  /** Bulk version of `toggleWaveExcluded` — everyone in this owner bucket, at once. */
  function excludeOwnerFromWave(waveId: string, owner: PlanOwner) {
    const ids = new Set(
      pickableDebts.filter((d) => planOwnerOf(d.scope, d.securedBy) === owner).map((d) => d.id),
    );
    if (ids.size === 0) return;
    setPlan((p) => {
      const waves = p.waves.map((w) => {
        if (w.id !== waveId) return w;
        const cur = new Set(w.excludedDebtIds ?? []);
        ids.forEach((id) => cur.add(id));
        return { ...w, excludedDebtIds: Array.from(cur) };
      });
      const lumps = p.lumps.filter(
        (l) =>
          !(
            l.waveId === waveId &&
            (ids.has(l.debtId) || (l.toDebtId != null && ids.has(l.toDebtId)))
          ),
      );
      return { ...p, waves, lumps };
    });
  }

  /** Cash this wave is currently committed to (transfers spend none). */
  function assignedCash(waveId: string, exceptDebtId?: string) {
    return resolvedLumps
      .filter(
        (l) => l.waveId === waveId && !isTransfer(l) && l.debtId !== exceptDebtId,
      )
      .reduce((s, l) => s + l.amount, 0);
  }

  function payInFull(wave: Wave, debtId: string, toDebtId: string | null = null) {
    // Balance the debt will actually carry when this wave lands, net of the
    // minimum payments made between now and then and any earlier waves.
    const bal = projectedByWave[wave.id]?.[debtId] ?? 0;
    const amount = Math.round(bal * 100) / 100;
    // `full: true` keeps this tied to the debt's projected balance, so
    // dragging the wave's date around re-prices it instead of leaving the
    // amount frozen at whatever it was when the button was clicked.
    setLump(wave.id, debtId, amount, wave.date, toDebtId, true);
    if (!toDebtId) sizeLoanToAssignments(wave, debtId, amount);
  }

  /**
   * A loan wave borrows exactly what it pays off. That's the whole point of
   * "refinance this debt in October" — you shouldn't have to know October's
   * balance to fill in the amount. Only auto-sizes while the amount is still
   * tracking the assignments; once you type your own number it's left alone.
   */
  function sizeLoanToAssignments(wave: Wave, debtId: string, amount: number) {
    if (wave.kind !== "loan") return;
    const others = assignedCash(wave.id, debtId);
    const wasTracking =
      wave.amount <= 0.5 || Math.abs(wave.amount - assignedCash(wave.id)) < 1;
    if (wasTracking) updateWave(wave.id, { amount: Math.round(others + amount) });
  }

  if (allDebts.length === 0) {
    return (
      <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-6">
        <p className="text-sm text-muted">No open debt with a balance. Nothing to plan.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── The whole plan in a few lines ────────────────────── */}
      <RefinanceSimpleSummary
        debts={scopedDebts}
        newLoans={displayInputs.loans}
        lumps={displayInputs.lumps}
        allLumps={displayInputs.allLumps}
        waves={displayInputs.waves}
        realDates={Object.fromEntries(waves.map((w) => [w.id, w.date]))}
        projectedByWave={displayInputs.projectedByWave}
        start={nowTotals}
        end={displayComparison.after}
        today={today}
        instantAll={instantAll}
        isInstant={(id) => instantAll || instantWaveIds.has(id)}
        onInstantAll={(on) => {
          setInstantAll(on);
          setInstantWaveIds(new Set());
        }}
        onWaveInstant={setWaveInstant}
      />

      {/* ── Where things stand today ─────────────────────────── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-border">
          <h2 className="text-sm font-bold text-foreground">What debt costs you today</h2>
          <p className="text-[11px] text-faint mt-0.5">
            {scopedDebts.length} debt{scopedDebts.length === 1 ? "" : "s"} in this view
            {touchedOutsideCount > 0 &&
              ` · money aimed at ${touchedOutsideCount} debt${touchedOutsideCount === 1 ? "" : "s"} outside "Whose debt" isn't counted here`}
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-border">
          <Tile
            label="Total balance"
            value={fmtMoney(nowTotals.balance, { decimals: 0 })}
            sub={`avg ${fmtApr(nowTotals.apr)} APR`}
            metric="balance"
            onClick={() => setDrilldownMetric("balance")}
          />
          <Tile
            label="Interest / month"
            value={fmtMoney(nowTotals.monthlyInterest, { decimals: 0 })}
            tone="neg"
            metric="interest_month"
            onClick={() => setDrilldownMetric("interest_month")}
          />
          <Tile
            label="Minimums / month"
            value={fmtMoney(nowTotals.minPayment, { decimals: 0 })}
            metric="minimums"
            onClick={() => setDrilldownMetric("minimums")}
          />
          <Tile
            label="Interest / year"
            value={fmtMoney(nowTotals.monthlyInterest * 12, { decimals: 0 })}
            tone="neg"
            metric="interest_year"
            onClick={() => setDrilldownMetric("interest_year")}
          />
        </div>
        <div className="px-5 py-2.5 border-t border-border">
          {/* Collapsed, this is one readable line. Open, it's the full set of
              controls — presets, an owner per checkbox, and the type skips. */}
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className="w-full flex items-center gap-2 text-left group"
          >
            <span className="min-w-0 flex-1 text-xs text-muted truncate">
              <span className="font-semibold text-foreground">
                {ownerSummary(owners, availableOwners)}
              </span>
              {exclusionSummary(skipMortgages, skipAutoLoans, skipHeloc) &&
                ` · ${exclusionSummary(skipMortgages, skipAutoLoans, skipHeloc)}`}
            </span>
            <span className="shrink-0 text-[11px] font-semibold text-accent group-hover:underline">
              {filtersOpen ? "Done" : "Change"}
            </span>
          </button>

          {/* Zeroes everywhere with no explanation is worse than a bit of
              clutter, so this one stays visible whether or not it's open. */}
          {owners.length === 0 && (
            <p className="text-[11px] text-neg mt-2">
              Nobody&apos;s picked, so the plan has no debt to work with. Tap Change and pick whose
              debt.
            </p>
          )}

          {filtersOpen && (
          <div className="space-y-3 mt-3">
          <WhoseDebtDropdown
            owners={owners}
            availableOwners={availableOwners}
            presets={presets}
            ownerStats={ownerStats}
            summary={ownerSummary(owners, availableOwners)}
            onPick={setOwners}
            onToggle={toggleOwner}
          />

          {/* Business debt splits by who signed for it. Say so once, here,
              rather than leaving three near-identical checkboxes unexplained. */}
          {availableOwners.some((o) => o.startsWith("business:")) && (
            <p className="text-[11px] text-faint">
              Business debt is split by who personally secured it — a card Chris signed for counts
              against Chris even though the business owes it. Set who signed in the per-debt list
              below.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={skipMortgages}
                onChange={(e) => setSkipMortgages(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              Leave mortgages out
            </label>
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={skipAutoLoans}
                onChange={(e) => setSkipAutoLoans(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              Leave auto loans out
            </label>
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={skipHeloc}
                onChange={(e) => setSkipHeloc(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              Leave home equity loans out
            </label>
          </div>

          {/* Whole-household, independent of "Whose debt" above — a debt can
              be taken off the table here even if it's outside the current
              owner scope, since this is the only place that reaches all of
              it regardless of view. */}
          {allTypeEligible.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                Skip specific debts
              </span>
              <p className="text-[11px] text-faint">
                Off-limits for this plan entirely — money never lands on these, by hand or by
                auto-plan. They still count in what debt costs today.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {allTypeEligible.map((d) => {
                  const skipped = skippedIdSet.has(d.id);
                  return (
                    <label
                      key={d.id}
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border cursor-pointer transition-colors ${
                        skipped ? "border-neg/40 bg-neg/10" : "border-border bg-surface hover:border-border"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={skipped}
                        onChange={() => toggleSkippedDebt(d.id)}
                        className="w-3.5 h-3.5 accent-neg"
                      />
                      <span
                        className={`text-[11px] font-medium ${skipped ? "text-neg line-through" : "text-muted"}`}
                      >
                        {d.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          </div>
          )}
        </div>
      </div>

      {/* ── Money coming in ──────────────────────────────────── */}
      {/* No overflow-hidden: the rows' ⋯ menus drop below their row and the
          last one would be clipped at the card's bottom edge. */}
      <div className="bg-card rounded-2xl border border-border shadow-sm">
        <div className="px-5 py-3 border-b border-border flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setWavesOpen((v) => !v)}
            className="flex items-center gap-2 text-left group min-w-0"
          >
            <svg
              className={`w-4 h-4 text-faint shrink-0 transition-transform group-hover:text-muted ${wavesOpen ? "" : "-rotate-90"}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-foreground">Money coming in</h2>
              <p className={`text-[11px] text-faint mt-0.5 ${wavesOpen ? "hidden sm:block" : ""}`}>
                {wavesOpen
                  ? "Future income, an asset sale, or a new loan — by the date it lands."
                  : `${waves.length} wave${waves.length === 1 ? "" : "s"}, collapsed`}
              </p>
            </div>
          </button>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setInstantAll((v) => !v)}
              aria-pressed={instantAll}
              title="What-if only: treat every wave as landing today, with no interest or minimum payments in between. Doesn't touch the saved plan."
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                instantAll
                  ? "bg-amber-500 text-white"
                  : "bg-surface text-muted hover:text-foreground"
              }`}
            >
              ⚡ Instant<span className="hidden sm:inline"> payoff</span>
            </button>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Total</div>
              <div className="text-lg font-bold tabular-nums text-foreground">
                {fmtMoney(totalCash, { decimals: 0 })}
              </div>
              <SaveBadge state={saveState} />
            </div>
          </div>
        </div>

        {wavesOpen && (
          <>
            <div className="divide-y divide-border">
              {sortedWaves.map((w) => {
                const waveCollapsed = collapsedWaveIds.has(w.id);
                return (
                <div key={w.id} className="px-5 py-4 space-y-3">
                  <button
                    type="button"
                    onClick={() => toggleWaveCollapsed(w.id)}
                    aria-expanded={!waveCollapsed}
                    className="w-full flex items-center gap-3 text-left group"
                  >
                    <svg
                      className={`w-4 h-4 text-faint shrink-0 transition-transform group-hover:text-muted ${waveCollapsed ? "-rotate-90" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                      {w.label || "Untitled wave"}
                    </span>
                    {(instantAll || instantWaveIds.has(w.id)) && (
                      <span className="shrink-0 text-[11px]" title="Landing today (what-if)">⚡</span>
                    )}
                    <span className="shrink-0 text-[11px] text-faint tabular-nums">{fmtDate(w.date)}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                      {fmtMoney(w.amount, { decimals: 0 })}
                    </span>
                  </button>
                  {!waveCollapsed && (
                  <>
                  {/* Two fields a row on a phone (Label on its own), five across on
                      a wide screen. "Type" is a dropdown now — it was three pill
                      buttons — and the what-if / remove actions sit in a ⋯ menu. */}
                  <div className="grid grid-cols-2 sm:grid-cols-[minmax(8rem,1fr)_auto_8rem_auto_auto_auto] items-end gap-3">
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      <label className={FIELD_LABEL}>Label</label>
                      <input
                        value={w.label}
                        onChange={(e) => updateWave(w.id, { label: e.target.value })}
                        className={`w-full ${FIELD_INPUT}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <label className={FIELD_LABEL}>Date</label>
                      <input
                        type="date"
                        value={w.date}
                        onChange={(e) => updateWave(w.id, { date: e.target.value })}
                        className={`w-full ${FIELD_INPUT}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <label className={FIELD_LABEL}>Amount</label>
                      <input
                        inputMode="decimal"
                        placeholder="0"
                        value={w.amount ? String(w.amount) : ""}
                        onChange={(e) => updateWave(w.id, { amount: num(e.target.value) })}
                        className={`w-full font-semibold tabular-nums ${FIELD_INPUT}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <label className={FIELD_LABEL}>Where it&apos;s from</label>
                      <select
                        value={w.source ?? "other"}
                        onChange={(e) =>
                          updateWave(w.id, { source: e.target.value as Wave["source"] })
                        }
                        className={`w-full ${FIELD_INPUT}`}
                      >
                        {FUNDING_SOURCES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.emoji} {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className={FIELD_LABEL}>Type</label>
                      <select
                        value={w.kind}
                        onChange={(e) => {
                          const k = e.target.value as Wave["kind"];
                          updateWave(
                            w.id,
                            k === "loan"
                              ? {
                                  kind: k,
                                  apr: w.apr ?? DEFAULT_LOAN_APR,
                                  termMonths: w.termMonths ?? DEFAULT_LOAN_TERM,
                                }
                              : { kind: k },
                          );
                        }}
                        className={`w-full ${FIELD_INPUT}`}
                      >
                        {(["income", "asset", "loan"] as const).map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="justify-self-end">
                      <RowActionsMenu
                        label={`More for ${w.label || "this wave"}`}
                        items={[
                          {
                            label: instantAll
                              ? "⚡ Landing today (set by Instant above)"
                              : instantWaveIds.has(w.id)
                                ? "⚡ Back to its real date"
                                : "⚡ What if it landed today?",
                            onClick: () => toggleInstantWave(w.id),
                            disabled: instantAll,
                          },
                          { label: "Remove this wave", onClick: () => removeWave(w.id), danger: true },
                        ]}
                      />
                    </div>
                  </div>

                  {w.kind === "loan" && (
                    <LoanTerms wave={w} onChange={updateWave} assigned={assignedCash(w.id)} debts={debts} today={today} />
                  )}

                  <WaveAllocations
                    wave={w}
                    debts={pickableDebts}
                    lumps={resolvedLumps}
                    balances={projectedByWave[w.id] ?? {}}
                    onSet={setLump}
                    onPayFull={payInFull}
                    onToggleLock={toggleLumpLocked}
                    onToggleExcluded={toggleWaveExcluded}
                    onExcludeOwner={excludeOwnerFromWave}
                    suggestions={suggestedByWave[w.id] ?? []}
                    onAcceptSuggestions={acceptSuggestions}
                    onClearWave={clearWave}
                  />
                  </>
                  )}
                </div>
                );
              })}
            </div>

            <div className="px-5 py-3 border-t border-border flex flex-wrap items-center gap-2">
              <button
                onClick={addWave}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface text-muted hover:bg-surface"
              >
                + Add wave
              </button>
              <button
                onClick={applyRecommendation}
                disabled={totalCash <= 0}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white disabled:opacity-40"
              >
                Auto-plan (highest rate first)
              </button>
              {hasPlan && (
                <button
                  onClick={() => setLumps([])}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface text-muted"
                >
                  Clear plan
                </button>
              )}
              <span className="text-[11px] text-faint ml-auto tabular-nums">
                {fmtMoney(totalAllocated, { decimals: 0 })} of {fmtMoney(totalCash, { decimals: 0 })} assigned
              </span>
              {(autoPlanExcludedIds.length > 0 || Object.keys(autoPlanProtected).length > 0) && (
                <span className="w-full text-[11px] text-faint">
                  Auto-plan is holding back on{" "}
                  {[
                    autoPlanExcludedIds.length > 0 &&
                      `${autoPlanExcludedIds.length} debt${autoPlanExcludedIds.length === 1 ? "" : "s"} entirely`,
                    Object.keys(autoPlanProtected).length > 0 &&
                      `part of ${Object.keys(autoPlanProtected).length} more`,
                  ]
                    .filter(Boolean)
                    .join(" and ")}{" "}
                  — see &quot;Every debt, worst rate first&quot; below to change that.
                </span>
              )}
              {skippedDebtIds.length > 0 && (
                <span className="w-full text-[11px] text-faint">
                  {skippedDebtIds.length} debt{skippedDebtIds.length === 1 ? "" : "s"} skipped from
                  this plan entirely — see &quot;Skip specific debts&quot; above to change that.
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* ── Before / after ───────────────────────────────────── */}
      {hasPlan && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setPlanDoesOpen((v) => !v)}
            className="w-full px-5 py-3 border-b border-border flex items-center gap-2 text-left group"
          >
            <svg
              className={`w-4 h-4 text-faint shrink-0 transition-transform group-hover:text-muted ${planDoesOpen ? "" : "-rotate-90"}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                What the plan does
                {anyInstant && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500 text-white">
                    ⚡ Instant what-if
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-faint mt-0.5">
                Compared with paying minimums, as of {fmtDate(displayComparison.after.date)}.
              </p>
            </div>
          </button>

          {planDoesOpen && (
            <>
          {/* The same what-if as "⚡ Instant" up in Money coming in, put where
              the answer is read. "Over time" walks the real calendar: months
              of minimum payments (and interest) run before each wave lands.
              "All at once" pays every wave today, so you see only what the
              money itself changes. */}
          <div className="px-5 py-3 border-b border-border">
            <div className="inline-flex rounded-lg border border-border p-0.5 text-xs font-semibold" role="group" aria-label="When the money lands">
              {([false, true] as const).map((all) => (
                <button
                  key={String(all)}
                  type="button"
                  aria-pressed={instantAll === all}
                  onClick={() => {
                    setInstantAll(all);
                    if (!all) setInstantWaveIds(new Set());
                  }}
                  className={`px-3 py-1.5 rounded-md transition-colors ${
                    instantAll === all
                      ? "bg-accent text-white shadow-sm"
                      : "text-muted hover:text-foreground hover:bg-foreground/5"
                  }`}
                >
                  {all ? "All at once (today)" : "Over time (real dates)"}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-faint mt-1.5">
              {instantAll
                ? "Every wave paid today. No minimum payments or interest in between."
                : "Includes the minimum payments you make until each wave lands."}
            </p>
          </div>
          {anyInstant && !instantAll && (
            <div className="px-5 py-2.5 border-b border-border bg-amber-500/10 flex items-center justify-between gap-3">
              <p className="text-[11px] text-amber-800 dark:text-amber-800">
                Showing what happens if{" "}
                {instantAll ? "every wave" : instantWaveIds.size === 1 ? "the flagged wave" : "the flagged waves"}{" "}
                landed today, with no interest or minimum payments in between. The saved plan and its real
                dates are untouched.
              </p>
              <button
                type="button"
                onClick={() => {
                  setInstantAll(false);
                  setInstantWaveIds(new Set());
                }}
                className="shrink-0 text-[11px] font-semibold text-amber-700 dark:text-amber-800 hover:underline"
              >
                Back to real dates
              </button>
            </div>
          )}
          <PlanWaterfall
            startBalance={nowTotals.balance}
            beforeWavesBalance={displayComparison.before.totalBalance}
            afterBalance={displayComparison.after.totalBalance}
            months={monthIndex(today, displayComparison.after.date)}
            totalCash={totalCash}
            waveDate={displayComparison.after.date}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-border">
            <Tile
              label="Balance"
              value={fmtMoney(displayComparison.after.totalBalance, { decimals: 0 })}
              sub={`${fmtMoney(displayComparison.before.totalBalance, { decimals: 0 })} doing nothing`}
              metric="plan_balance"
              onClick={() => setDrilldownMetric("plan_balance")}
            />
            <Tile
              label="Interest / month"
              value={fmtMoney(displayComparison.after.monthlyInterest, { decimals: 0 })}
              sub={`${fmtMoney(displayComparison.before.monthlyInterest, { decimals: 0 })} doing nothing`}
              tone={displayComparison.monthlyInterestSaved >= 0 ? "pos" : "neg"}
              metric="plan_interest_month"
              onClick={() => setDrilldownMetric("plan_interest_month")}
            />
            <Tile
              label="Minimums / month"
              value={fmtMoney(displayComparison.after.totalMinPayment, { decimals: 0 })}
              sub={`${fmtMoney(displayComparison.before.totalMinPayment, { decimals: 0 })} doing nothing`}
              tone={displayComparison.monthlyPaymentFreed >= 0 ? "pos" : "neg"}
              metric="plan_minimums"
              onClick={() => setDrilldownMetric("plan_minimums")}
            />
            <Tile
              label="Debt-free in"
              value={payoffLabel(displayComparison.plan.monthsToPayoff)}
              sub={`${payoffLabel(displayComparison.baseline.monthsToPayoff)} doing nothing`}
              metric="plan_payoff"
              onClick={() => setDrilldownMetric("plan_payoff")}
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-border border-t border-border">
            <Tile
              label="Effective APR"
              value={fmtApr(
                displayComparison.after.totalBalance > 0
                  ? (displayComparison.after.monthlyInterest * 12 / displayComparison.after.totalBalance) * 100
                  : 0
              )}
              sub={`${fmtApr(
                displayComparison.before.totalBalance > 0
                  ? (displayComparison.before.monthlyInterest * 12 / displayComparison.before.totalBalance) * 100
                  : 0
              )} doing nothing`}
              tone={
                displayComparison.after.totalBalance > 0 && displayComparison.before.totalBalance > 0
                  ? (displayComparison.after.monthlyInterest * 12 / displayComparison.after.totalBalance) < (displayComparison.before.monthlyInterest * 12 / displayComparison.before.totalBalance)
                    ? "pos"
                    : "neg"
                  : "default"
              }
            />
          </div>

          {/* "10 yr+" with no explanation is what a single debt with no minimum
              payment looks like: nothing retires it, so the plan can never
              reach zero however much money lands. Name it — the fix is a
              minimum payment or closing the account, not more cash. */}
          {displayComparison.plan.monthsToPayoff === null && stalledDebts.length > 0 && (
            <div className="px-5 py-3 border-t border-border bg-neg/5 space-y-1">
              <div className="text-[11px] font-semibold text-foreground">
                Why it never reaches zero
              </div>
              {stalledDebts.map((d) => (
                <p key={d.id} className="text-[11px] text-muted">
                  <span className="font-semibold text-foreground">{d.name}</span>{" "}
                  {d.minPayment <= 0 ? (
                    <>
                      has no minimum payment set, so nothing ever clears it. Set one on the debt
                      page, or close the account if it&apos;s settled.
                    </>
                  ) : (
                    <>
                      is interest-only — the {fmtMoney(d.minPayment, { decimals: 0 })}/mo payment
                      covers the interest and leaves the balance where it is. It needs a lump sum
                      or a bigger payment to ever finish.
                    </>
                  )}
                </p>
              ))}
            </div>
          )}

          <div
            className={`grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border border-t border-border ${
              displayComparison.interestSaved >= 0 ? "bg-pos/5" : "bg-neg/5"
            }`}
          >
            <Tile
              label={displayComparison.interestSaved >= 0 ? "Interest saved (10 yr)" : "Extra interest (10 yr)"}
              value={fmtMoney(displayComparison.interestSaved, { decimals: 0 })}
              sub={displayComparison.newLoans.length > 0 ? "net of the new loan's own interest" : undefined}
              tone={displayComparison.interestSaved >= 0 ? "pos" : "neg"}
              metric="saved_interest"
              onClick={() => setDrilldownMetric("saved_interest")}
            />
            <Tile
              label={displayComparison.monthlyInterestSaved >= 0 ? "Interest saved / month" : "Extra interest / month"}
              value={fmtMoney(displayComparison.monthlyInterestSaved, { decimals: 0 })}
              sub={`${fmtMoney(Math.abs(displayComparison.monthlyInterestSaved) * 12, { decimals: 0 })} a year`}
              tone={displayComparison.monthlyInterestSaved >= 0 ? "pos" : "neg"}
              metric="saved_interest_month"
              onClick={() => setDrilldownMetric("saved_interest_month")}
            />
            <Tile
              label={displayComparison.monthlyPaymentFreed >= 0 ? "Payment freed / month" : "Payment added / month"}
              value={fmtMoney(displayComparison.monthlyPaymentFreed, { decimals: 0 })}
              sub={`${displayComparison.clearedDebts.length} debt${displayComparison.clearedDebts.length === 1 ? "" : "s"} gone`}
              tone={displayComparison.monthlyPaymentFreed >= 0 ? "pos" : "neg"}
              metric="freed_payment"
              onClick={() => setDrilldownMetric("freed_payment")}
            />
          </div>

          {displayComparison.newLoans.length > 0 && (
            <div className="px-5 py-3 border-t border-border">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                New debt you take on
              </div>
              <div className="space-y-1">
                {displayComparison.newLoans.map((l) => (
                  <div key={l.id} className="text-xs text-muted tabular-nums">
                    <span className="font-semibold text-foreground">{l.name}</span> —{" "}
                    {fmtMoney(l.balance, { decimals: 0 })} at {fmtApr(l.apr)} ·{" "}
                    {fmtMoney(l.minPayment, { decimals: 0 })}/mo
                  </div>
                ))}
              </div>
            </div>
          )}

          {displayComparison.clearedDebts.length > 0 && (
            <div className="px-5 py-3 border-t border-border">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                Wiped out
              </div>
              <div className="flex flex-wrap gap-1.5">
                {displayComparison.clearedDebts.map((d) => (
                  <span
                    key={d.id}
                    className="px-2 py-1 rounded-lg bg-pos/10 text-pos text-[11px] font-semibold"
                  >
                    {d.name} · {fmtApr(d.apr)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {displayComparison.unusedCash > 1 && (
            <div className="px-5 py-3 border-t border-border">
              <p className="text-xs text-muted">
                {fmtMoney(displayComparison.unusedCash, { decimals: 0 })} of what you assigned is more than
                those balances will be by then. Point the extra at another debt — and if it came
                from a loan, borrow that much less.
              </p>
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* ── Recommendation ───────────────────────────────────── */}
      <Recommendation
        recommended={recommended}
        waves={waves}
        debts={debts}
        newLoans={newLoans}
        totalCash={totalCash}
        today={today}
        onApply={applyRecommendation}
      />

      {/* ── Per-debt effect ──────────────────────────────────── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setPerDebtOpen((v) => !v)}
          className="w-full px-5 py-3 border-b border-border flex items-center gap-2 text-left group"
        >
          <svg
            className={`w-4 h-4 text-faint shrink-0 transition-transform group-hover:text-muted ${perDebtOpen ? "" : "-rotate-90"}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
          <h2 className="text-sm font-bold text-foreground">Every debt, worst rate first</h2>
        </button>
        {perDebtOpen && (
        <div className="divide-y divide-border">
          {scopedDebts.map((d) => {
            const paid = resolvedLumps
              .filter((l) => l.debtId === d.id && !isTransfer(l))
              .reduce((s, l) => s + l.amount, 0);
            const movedOff = resolvedLumps
              .filter((l) => l.debtId === d.id && isTransfer(l))
              .reduce((s, l) => s + l.amount, 0);
            const movedOn = resolvedLumps
              .filter((l) => l.toDebtId === d.id)
              .reduce((s, l) => s + l.amount, 0);
            const touched = paid > 0 || movedOff > 0 || movedOn > 0;
            const left = displayComparison.after.perDebt[d.id] ?? d.balance;
            return (
              <div key={d.id} className="px-5 py-3 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  {/* The name gets its own line. Sharing a row with the owner
                      pills truncated it to "Busin..." on a phone, which is the
                      one thing on the row you can't identify the debt without. */}
                  <div className="text-sm font-semibold text-foreground break-words">
                    {d.name}
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5 mt-1">
                    {isDebtScope(d.scope) && <DebtOwnerSelect accountId={d.id} scope={d.scope} />}
                    {/* Only business debt needs a guarantor — personal debt's
                        owner already says who's on the hook for it. */}
                    {d.scope === "business" && (
                      <DebtSecuredBySelect accountId={d.id} securedBy={d.securedBy ?? null} />
                    )}
                  </div>
                  <div className="text-[11px] text-faint mt-1 tabular-nums">
                    {fmtApr(d.apr)} · {fmtMoney(d.balance, { decimals: 0 })} ·{" "}
                    {fmtMoney((d.balance * d.apr) / 100 / 12, { decimals: 0 })}/mo interest
                    {d.minPayment > 0
                      ? ` · ${fmtMoney(d.minPayment, { decimals: 0 })}/mo min`
                      : " · no minimum on file"}
                  </div>
                  <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1">
                    <label className="flex items-center gap-1.5 text-[11px] text-neg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skippedIdSet.has(d.id)}
                        onChange={() => toggleSkippedDebt(d.id)}
                        className="w-3.5 h-3.5 accent-neg"
                      />
                      Skip this debt entirely
                    </label>
                  </div>
                  {/* Hands-off controls for the auto-plan button only — manual
                      assignment above always still works on this debt. Moot
                      once it's skipped entirely, so hidden rather than shown
                      disabled. */}
                  {!skippedIdSet.has(d.id) && (
                    <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1">
                      <label className="flex items-center gap-1.5 text-[11px] text-muted cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoPlanExcludedIds.includes(d.id)}
                          onChange={() => toggleAutoPlanExcluded(d.id)}
                          className="w-3.5 h-3.5 accent-accent"
                        />
                        Skip in auto-plan
                      </label>
                      {!autoPlanExcludedIds.includes(d.id) && (
                        <label className="flex items-center gap-1 text-[11px] text-faint">
                          Protect
                          <input
                            inputMode="decimal"
                            placeholder="0"
                            value={
                              autoPlanProtected[d.id] ? String(Math.round(autoPlanProtected[d.id])) : ""
                            }
                            onChange={(e) => setAutoPlanProtected(d.id, num(e.target.value))}
                            className="w-16 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] tabular-nums text-right focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                          $ from it
                        </label>
                      )}
                    </div>
                  )}
                </div>
                <div className="text-right shrink-0">
                  {touched ? (
                    <>
                      {paid > 0 && (
                        <div className="text-xs font-bold text-pos tabular-nums">
                          −{fmtMoney(paid, { decimals: 0 })} paid
                        </div>
                      )}
                      {movedOff > 0 && (
                        <div className="text-xs font-bold text-accent tabular-nums">
                          −{fmtMoney(movedOff, { decimals: 0 })} moved off
                        </div>
                      )}
                      {movedOn > 0 && (
                        <div className="text-xs font-bold text-neg tabular-nums">
                          +{fmtMoney(movedOn, { decimals: 0 })} moved on
                        </div>
                      )}
                      <div className="text-[10px] text-faint tabular-nums">
                        {left <= 0.5 ? "paid off" : `${fmtMoney(left, { decimals: 0 })} left`}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-faint">untouched</div>
                  )}
                </div>
              </div>
            );
          })}

          {displayComparison.newLoans.map((l) => (
            <div key={l.id} className="px-5 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">
                  {l.name}
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-accent/15 text-accent text-[9px] font-bold uppercase tracking-wider align-middle">
                    New
                  </span>
                </div>
                <div className="text-[11px] text-faint mt-0.5 tabular-nums">
                  {fmtApr(l.apr)} · {fmtMoney(l.balance, { decimals: 0 })} borrowed ·{" "}
                  {fmtMoney(l.minPayment, { decimals: 0 })}/mo · starts {fmtDate(l.startsOn ?? "")}
                </div>
              </div>
              <div className="text-xs font-bold text-neg tabular-nums shrink-0">
                +{fmtMoney(l.balance, { decimals: 0 })}
              </div>
            </div>
          ))}
        </div>
        )}
      </div>

      {/* Eight lines of fine print at the foot of the page is the last thing
          anyone reads and the first thing that makes it look busy. One line,
          and it opens if you want it. */}
      <div className="px-1">
        <button
          type="button"
          onClick={() => setFinePrintOpen((v) => !v)}
          aria-expanded={finePrintOpen}
          className="text-[11px] text-faint hover:text-muted transition-colors"
        >
          Estimates only · {finePrintOpen ? "hide the details" : "how these numbers are worked out"}
        </button>
        {finePrintOpen && (
        <p className="text-[11px] text-faint mt-2">
          Balances roll forward at each account&apos;s APR and minimum payment;
          debts with no minimum on file are held flat (interest-only) rather than compounded. A
          new loan is added as its own debt on the day it&apos;s drawn, at its rate and payment, so
          every saving shown is already net of what the loan costs. A moved balance keeps the
          receiving debt&apos;s existing minimum payment — a real balance transfer would usually
          raise it, and transfer fees aren&apos;t counted either. Origination fees and credit
          approval aren&apos;t modeled. Savings assume the money lands on those dates and nothing
          new gets charged. Your plan is saved to your account, so it follows you between devices.
        </p>
        )}
      </div>

      {/* Drilldown modal */}
      {drilldownMetric && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrilldownMetric(null);
          }}
        >
          <div className="bg-card rounded-xl w-full max-w-md shadow-xl max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border sticky top-0 bg-card">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  {DRILL_TITLE[drilldownMetric]}
                </h2>
                <div className="flex items-center gap-1 mt-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-faint mr-0.5">
                    Sort
                  </span>
                  {DRILL_SORTS.map(({ key, label }) => {
                    const active = drillSort.key === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => sortDrillBy(key)}
                        aria-pressed={active}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold tabular-nums transition-colors ${
                          active
                            ? "bg-indigo-600 text-white"
                            : "bg-surface text-muted hover:text-foreground"
                        }`}
                      >
                        {label}
                        {active && (drillSort.dir === "asc" ? " ↑" : " ↓")}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrilldownMetric(null)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="px-5 py-4 space-y-3">
              {drillRows.map((r) => (
                <div key={r.id} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-foreground truncate flex-1">
                      {r.name}
                    </div>
                    <div
                      className={`text-sm font-bold tabular-nums ml-2 ${
                        r.value < 0 ? "text-neg" : "text-foreground"
                      }`}
                    >
                      {r.display}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 bg-surface rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-indigo-600 h-full transition-all"
                        style={{ width: `${Math.min(100, Math.max(2, r.percent))}%` }}
                      />
                    </div>
                    {/* A payoff date has no share of a total — the bar is a
                        timeline, so a percentage next to it would be noise. */}
                    {drilldownMetric !== "plan_payoff" && (
                      <div className="text-xs text-faint font-semibold tabular-nums w-10 text-right">
                        {Math.round(r.percent)}%
                      </div>
                    )}
                  </div>
                  <div className="text-xs text-faint">{r.note}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Rate and term for a wave funded by borrowing. */
const FIELD_LABEL = "block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1";
const FIELD_INPUT =
  "rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400";

/**
 * A small "⋯" dropdown for a row's less-used actions, so each row shows one
 * figure instead of four buttons. Native <details>, so it opens on an iPhone
 * before the page finishes loading; closes on a pick or a tap outside.
 */
function RowActionsMenu({
  label,
  items,
}: {
  label: string;
  items: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean }[];
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);
  return (
    <details ref={ref} className="relative shrink-0">
      <summary
        aria-label={label}
        title={label}
        className="list-none [&::-webkit-details-marker]:hidden w-8 h-8 flex items-center justify-center rounded-lg border border-border bg-card text-muted hover:text-foreground cursor-pointer select-none"
      >
        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-60 rounded-xl border border-border bg-card shadow-lg py-1">
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            disabled={it.disabled}
            onClick={() => {
              if (ref.current) ref.current.open = false;
              it.onClick();
            }}
            className={`w-full text-left px-3 py-2 text-sm transition-colors disabled:opacity-50 ${
              it.danger ? "text-neg hover:bg-neg/10" : "text-foreground hover:bg-surface"
            }`}
          >
            {it.label}
          </button>
        ))}
      </div>
    </details>
  );
}

function LoanTerms({
  wave,
  onChange,
  assigned,
  debts,
  today,
}: {
  wave: Wave;
  onChange: (id: string, patch: Partial<Wave>) => void;
  /** Cash this wave is already committed to paying off. */
  assigned: number;
  /** All debts in the plan, for the "replaces" dropdown. */
  debts: PlanDebt[];
  today: Date;
}) {
  const apr = wave.apr ?? DEFAULT_LOAN_APR;
  const term = wave.termMonths ?? DEFAULT_LOAN_TERM;

  // What each replaceable debt will actually owe on this wave's date, not
  // today's balance — one household-wide sim run rather than one per option.
  const replaceCandidates = useMemo(() => debts.filter((d) => !d.isNew), [debts]);
  const projectedBalances = useMemo(
    () => simulate(replaceCandidates, [], today, [wave.date]).snapshotsPre[0]?.perDebt ?? {},
    [replaceCandidates, today, wave.date],
  );

  // No amount typed in but a debt is picked: the loan auto-sizes to that
  // debt's projected balance, so the preview here should match what the
  // simulation will actually use rather than showing a $0 payment.
  const previewAmount = waveCash(wave, projectedBalances);
  const payment = loanPayment(previewAmount, apr, term);
  // Measured against what the loan really brings in, not the amount box — an
  // auto-sized refinance already covers its own payoff exactly, so it isn't a
  // mismatch just because the box is empty.
  const mismatch = assigned > 0.5 && Math.abs(previewAmount - assigned) > 0.5;
  return (
    <div className="rounded-xl bg-surface border border-border px-3 py-3 flex flex-wrap items-end gap-3">
      <div>
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
          Loan rate
        </label>
        <div className="relative">
          <input
            inputMode="decimal"
            value={String(apr)}
            onChange={(e) => onChange(wave.id, { apr: num(e.target.value) })}
            className="w-24 rounded-lg border border-border bg-card pr-6 px-2 py-1.5 text-xs font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-faint text-xs">%</span>
        </div>
      </div>
      <div>
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
          Pay back over
        </label>
        <div className="relative">
          <input
            inputMode="numeric"
            value={String(term)}
            onChange={(e) => onChange(wave.id, { termMonths: Math.max(1, Math.round(num(e.target.value))) })}
            className="w-28 rounded-lg border border-border bg-card pr-10 px-2 py-1.5 text-xs font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-faint text-xs">mo</span>
        </div>
      </div>
      <div className="pb-1">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
          New payment
        </div>
        <div className="text-sm font-bold tabular-nums text-foreground">
          {fmtMoney(payment, { decimals: 0 })}/mo
        </div>
      </div>
      {wave.source === "refinance" && (
        <div>
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
            Replaces
          </label>
          <select
            value={wave.replacesDebtId ?? ""}
            onChange={(e) =>
              onChange(wave.id, { replacesDebtId: e.target.value || undefined })
            }
            className="w-full max-w-xs rounded-lg border border-border bg-card px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            <option value="">None — standalone loan</option>
            {replaceCandidates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} — {fmtApr(d.apr)} — {fmtMoney(projectedBalances[d.id] ?? d.balance, { decimals: 0 })} on {fmtDate(wave.date)}
              </option>
            ))}
          </select>
        </div>
      )}
      {mismatch && (
        <button
          onClick={() => onChange(wave.id, { amount: Math.round(assigned) })}
          className="mb-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-accent/10 border border-accent/30 text-accent"
        >
          Borrow exactly what it pays off — {fmtMoney(assigned, { decimals: 0 })}
        </button>
      )}
      <p className="text-[11px] text-faint flex-1 min-w-[12rem] pb-1">
        This becomes a debt of its own on {fmtDate(wave.date)}. Everything below already counts its
        interest and payment.
        {wave.amount <= 0.5 && !wave.replacesDebtId && (
          <>
            {" "}
            Pick the debt you&apos;re refinancing below and the amount fills itself in with what
            that debt will owe on {fmtDate(wave.date)}.
          </>
        )}
      </p>
    </div>
  );
}

/** Identity of one allocation row: which debt, and where the money goes. */
function lumpKey(l: Lump): string {
  return `${l.debtId}→${l.toDebtId ?? "cash"}`;
}

/** Owners actually present in a debt list, in canonical order. */
function ownerOptionsFor(list: PlanDebt[]): PlanOwner[] {
  const present = new Set(list.map((d) => planOwnerOf(d.scope, d.securedBy)));
  return PLAN_OWNERS.filter((o) => present.has(o));
}

/** A debt picker's candidates, grouped by owner for an `<optgroup>` list. */
function groupByOwner(
  list: PlanDebt[],
): { owner: PlanOwner; label: string; debts: PlanDebt[] }[] {
  return ownerOptionsFor(list).map((owner) => ({
    owner,
    label: PLAN_OWNER_LABEL[owner] ?? owner,
    debts: list.filter((d) => planOwnerOf(d.scope, d.securedBy) === owner),
  }));
}

function WaveAllocations({
  wave,
  debts,
  lumps,
  balances,
  onSet,
  onPayFull,
  onToggleLock,
  onToggleExcluded,
  onExcludeOwner,
  suggestions,
  onAcceptSuggestions,
  onClearWave,
}: {
  wave: Wave;
  debts: PlanDebt[];
  lumps: Lump[];
  /** Auto-plan's picks for whatever this wave hasn't been given yet. */
  suggestions: Lump[];
  onAcceptSuggestions: (wave: Wave, picks: { debtId: string; amount: number }[]) => void;
  onClearWave: (waveId: string) => void;
  /** Projected balance per debt on this wave's date — not today's. */
  balances: Record<string, number>;
  onSet: (
    waveId: string,
    debtId: string,
    amount: number,
    date: string,
    toDebtId?: string | null,
  ) => void;
  onPayFull: (wave: Wave, debtId: string, toDebtId?: string | null) => void;
  onToggleLock: (waveId: string, debtId: string, toDebtId?: string | null) => void;
  onToggleExcluded: (waveId: string, debtId: string) => void;
  onExcludeOwner: (waveId: string, owner: PlanOwner) => void;
}) {
  const [picking, setPicking] = useState<null | "pay" | "move" | "exclude">(null);
  // Which person's debts the picker shows. Reset whenever the picker closes,
  // so it never opens back up silently narrowed to whoever was picked last.
  const [payFilter, setPayFilter] = useState<PlanOwner | "all">("all");
  const closePicking = () => {
    setPicking(null);
    setPayFilter("all");
  };
  const mine = lumps.filter((l) => l.waveId === wave.id);
  const payments = mine.filter((l) => !isTransfer(l));
  const assigned = payments.reduce((s, l) => s + l.amount, 0);
  const clearable = payments.some((l) => !l.locked && !l.refinancePayoff);
  // A blank refinance auto-sizes to the debt it replaces, so its cash is that
  // debt's balance, not the empty amount box.
  const left = waveCash(wave, balances) - assigned;
  const debtById = new Map(debts.map((d) => [d.id, d]));
  const excludedIds = new Set(wave.excludedDebtIds ?? []);
  const excludedDebts = debts.filter((d) => excludedIds.has(d.id));
  const canPay = debts.filter(
    (d) => !excludedIds.has(d.id) && !payments.some((l) => l.debtId === d.id),
  );
  const canMove = debts.filter(
    (d) => !excludedIds.has(d.id) && !mine.some((l) => isTransfer(l) && l.debtId === d.id),
  );
  const canExclude = debts.filter((d) => !excludedIds.has(d.id));
  const payOwners = ownerOptionsFor(canPay);
  const excludeOwners = ownerOptionsFor(canExclude);
  const filteredCanPay =
    payFilter === "all" ? canPay : canPay.filter((d) => planOwnerOf(d.scope, d.securedBy) === payFilter);
  const groupedCanPay = groupByOwner(filteredCanPay);
  const groupedCanExclude = groupByOwner(canExclude);

  /** What a debt will owe when this wave lands, and how to say so. */
  const balanceOf = (d: PlanDebt) => balances[d.id] ?? d.balance;
  const balanceNote = (d: PlanDebt) => {
    const projected = balanceOf(d);
    return Math.abs(projected - d.balance) > 1
      ? `${fmtMoney(projected, { decimals: 0 })} on ${fmtDate(wave.date)}`
      : `${fmtMoney(projected, { decimals: 0 })} balance`;
  };

  return (
    <div className="rounded-xl bg-surface border border-border px-3 py-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
          Pays off
        </div>
        <div className="flex items-center gap-2">
          <div
            className={`text-[11px] font-semibold tabular-nums ${
              left < -0.5 ? "text-neg" : left > 0.5 ? "text-muted" : "text-pos"
            }`}
          >
            {left < -0.5
              ? `${fmtMoney(-left, { decimals: 0 })} over`
              : left > 0.5
                ? `${fmtMoney(left, { decimals: 0 })} ${wave.replacesDebtId ? "cash-out " : ""}unassigned`
                : "fully assigned"}
          </div>
          {clearable && (
            <button
              onClick={() => onClearWave(wave.id)}
              title="Clear this wave's amounts and start over from the suggestions. Locked amounts stay."
              className="text-[10px] font-semibold text-faint hover:text-neg"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {mine.length === 0 && (
        <p className="text-[11px] text-faint">Nothing assigned from this wave yet.</p>
      )}

      {mine.map((l) => {
        const d = debtById.get(l.debtId);
        if (!d) return null;
        const to = l.toDebtId ? debtById.get(l.toDebtId) : null;
        // The debt the loan replaces isn't an editable choice — it's what
        // "Replaces" above already committed to. Showing it here is how the
        // cash-out left over stays honest.
        const refinanceLocked = !!l.refinancePayoff;
        // The person running the plan pinned this amount — different from
        // `refinanceLocked` above, which is forced by the math, not a choice.
        const pinned = !!l.locked && !to;
        return (
          <div key={lumpKey(l)} className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-foreground truncate">
                {pinned && (
                  <span className="mr-1" title="Locked — Auto-plan won't change this" aria-label="Locked">🔒</span>
                )}
                {d.name}
                {to && (
                  <span className="ml-1.5 font-normal text-accent">→ {to.name}</span>
                )}
              </div>
              <div className="text-[10px] text-faint tabular-nums">
                {fmtApr(d.apr)} · {balanceNote(d)}
                {refinanceLocked && " · the loan pays this off first — set in Replaces above"}
                {to && ` · moves onto ${fmtApr(to.apr)}, costs this wave nothing`}
              </div>
            </div>
            {refinanceLocked ? (
              <>
                <div className="w-24 rounded-lg border border-border/60 bg-card/50 px-2 py-1.5 text-xs font-semibold tabular-nums text-right text-muted">
                  {fmtMoney(l.amount, { decimals: 0 })}
                </div>
                <span className="px-2 py-1.5 rounded-lg text-[10px] font-semibold bg-accent/10 border border-accent/30 text-accent whitespace-nowrap">
                  Refinanced
                </span>
                <span className="w-8 shrink-0" aria-hidden />
              </>
            ) : (
              <>
                <input
                  inputMode="decimal"
                  value={l.amount ? String(Math.round(l.amount)) : ""}
                  onChange={(e) =>
                    onSet(wave.id, l.debtId, num(e.target.value), wave.date, l.toDebtId ?? null)
                  }
                  className="w-24 rounded-lg border border-border bg-card px-2 py-1.5 text-xs font-semibold tabular-nums text-right focus:outline-none focus:ring-2 focus:ring-indigo-400"
                />
                <RowActionsMenu
                  label={`More for ${d.name}`}
                  items={[
                    { label: "Pay it in full", onClick: () => onPayFull(wave, l.debtId, l.toDebtId ?? null) },
                    ...(!to
                      ? [{
                          label: pinned ? "🔓 Unlock (let Auto-plan change it)" : "🔒 Lock this amount",
                          onClick: () => onToggleLock(wave.id, l.debtId, l.toDebtId ?? null),
                        }]
                      : []),
                    { label: "Remove from this wave", onClick: () => onSet(wave.id, l.debtId, 0, wave.date, l.toDebtId ?? null), danger: true },
                  ]}
                />
              </>
            )}
          </div>
        );
      })}

      {suggestions.length > 0 && (
        <WaveSuggestions
          suggestions={suggestions}
          debtById={debtById}
          balanceNote={balanceNote}
          assignedOf={(debtId) => payments.find((l) => l.debtId === debtId)?.amount ?? 0}
          onAccept={(picks) => onAcceptSuggestions(wave, picks)}
          onSkip={(debtId) => onToggleExcluded(wave.id, debtId)}
          onKeep={(debtId) => onToggleLock(wave.id, debtId)}
        />
      )}

      {/* Folded by default — a long exclude list used to fill the card with
          red chips. Open it to see them; × lets an account back in. */}
      {excludedDebts.length > 0 && (
        <details className="group rounded-lg border border-neg/30 bg-neg/5">
          <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold text-neg [&::-webkit-details-marker]:hidden">
            <span>
              {excludedDebts.length} {excludedDebts.length === 1 ? "account" : "accounts"} never paid
              here
            </span>
            <span className="text-[10px] transition-transform group-open:rotate-180">▾</span>
          </summary>
          <ul className="border-t border-neg/20 px-1 py-1">
            {excludedDebts.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-1.5 py-1">
                <span className="truncate text-[11px] text-muted">{d.name}</span>
                <button
                  onClick={() => onToggleExcluded(wave.id, d.id)}
                  title="Allow this account back into this wave"
                  aria-label={`Allow ${d.name} back into this wave`}
                  className="shrink-0 px-1.5 text-[11px] text-faint hover:text-neg"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {picking === "pay" && (
        <div className="space-y-1.5">
          {/* Only worth showing once more than one person's debt is on the
              table — a single-owner list doesn't need a filter to narrow. */}
          {payOwners.length > 1 && (
            <select
              value={payFilter}
              onChange={(e) => setPayFilter(e.target.value as PlanOwner | "all")}
              className="w-full rounded-lg border border-border bg-card px-2 py-1.5 text-[11px] text-muted"
            >
              <option value="all">For: everyone</option>
              {payOwners.map((o) => (
                <option key={o} value={o}>
                  For: {PLAN_OWNER_LABEL[o] ?? o}
                </option>
              ))}
            </select>
          )}
          <select
            autoFocus
            defaultValue=""
            onChange={(e) => {
              const id = e.target.value;
              // Seeded at the full projected balance, not a penny: picking the
              // debt you're refinancing IS saying "pay this off".
              if (id) onPayFull(wave, id, null);
              closePicking();
            }}
            onBlur={closePicking}
            className="w-full rounded-lg border border-border bg-card px-2 py-2 text-xs"
          >
            <option value="">Pick a debt to pay…</option>
            {groupedCanPay.map((g) => (
              <optgroup key={g.owner} label={g.label}>
                {g.debts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {fmtApr(d.apr)} — {balanceNote(d)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      {picking === "move" && (
        <TransferPicker
          debts={canMove}
          allDebts={debts}
          balanceNote={balanceNote}
          onPick={(from, to) => {
            onPayFull(wave, from, to);
            closePicking();
          }}
          onCancel={closePicking}
        />
      )}

      {picking === "exclude" && (
        <div className="space-y-1.5">
          {/* One click to keep a whole person's debt out of this wave — "none
              of Jamie's accounts in this one" without unchecking each card. */}
          {excludeOwners.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {excludeOwners.map((o) => (
                <button
                  key={o}
                  onClick={() => {
                    onExcludeOwner(wave.id, o);
                    closePicking();
                  }}
                  className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-neg/10 border border-neg/30 text-neg hover:bg-neg/20 transition-colors"
                >
                  Exclude all: {PLAN_OWNER_LABEL[o] ?? o}
                </button>
              ))}
            </div>
          )}
          {/* No autoFocus here: on iOS Safari, focusing a <select> on mount
              pops its option sheet open immediately, covering the "Exclude
              all" buttons above before anyone gets a chance to tap them. */}
          <select
            defaultValue=""
            onChange={(e) => {
              const id = e.target.value;
              if (id) onToggleExcluded(wave.id, id);
              closePicking();
            }}
            onBlur={closePicking}
            className="w-full rounded-lg border border-border bg-card px-2 py-2 text-xs"
          >
            <option value="">Pick an account to exclude…</option>
            {groupedCanExclude.map((g) => (
              <optgroup key={g.owner} label={g.label}>
                {g.debts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {fmtApr(d.apr)} — {balanceNote(d)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      {picking === null && (
        <div className="flex flex-wrap gap-3">
          {canPay.length > 0 && (
            <button
              onClick={() => setPicking("pay")}
              className="text-[11px] font-semibold text-accent"
            >
              + Pay a debt with this money
            </button>
          )}
          {canMove.length > 1 && (
            <button
              onClick={() => setPicking("move")}
              className="text-[11px] font-semibold text-accent"
            >
              + Move a balance somewhere cheaper
            </button>
          )}
          {canExclude.length > 0 && (
            <button
              onClick={() => setPicking("exclude")}
              className="text-[11px] font-semibold text-neg"
            >
              + Exclude an account from this wave
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** How one suggestion's amount was entered — dollars, or a share of what was suggested. */
type SuggestionPick = { on: boolean; mode: "$" | "%"; value: string };

/**
 * Auto-plan's picks for a wave, one at a time: tick the ones to take, change
 * how much of each (in dollars or as a % of the suggestion), and add just
 * those. Unticked ones are left alone; Skip keeps that debt out of this wave
 * for good. "Add all" is the same as Auto-plan, for this wave only.
 *
 * A debt that already has an amount in the wave can show up as a top-up —
 * it still has balance left and costs more than anything else with room.
 * Taking it adds to that amount. Its Skip becomes Keep: skipping would wipe
 * the amount already there, so Keep locks it as-is instead.
 */
function WaveSuggestions({
  suggestions,
  debtById,
  balanceNote,
  assignedOf,
  onAccept,
  onSkip,
  onKeep,
}: {
  suggestions: Lump[];
  debtById: Map<string, PlanDebt>;
  balanceNote: (d: PlanDebt) => string;
  assignedOf: (debtId: string) => number;
  onAccept: (picks: { debtId: string; amount: number }[]) => void;
  onSkip: (debtId: string) => void;
  onKeep: (debtId: string) => void;
}) {
  const [open, setOpen] = useState(true);
  // Only what's been touched is stored — untouched rows follow the
  // suggestion, so they re-price when an earlier pick changes what's left.
  const [edits, setEdits] = useState<Record<string, SuggestionPick>>({});

  const pickOf = (s: Lump): SuggestionPick =>
    edits[s.debtId] ?? { on: true, mode: "$", value: String(Math.round(s.amount)) };
  const amountOf = (s: Lump) => {
    const p = pickOf(s);
    const n = num(p.value);
    return Math.max(0, p.mode === "%" ? (s.amount * n) / 100 : n);
  };
  const edit = (s: Lump, patch: Partial<SuggestionPick>) =>
    setEdits((prev) => ({ ...prev, [s.debtId]: { ...pickOf(s), ...patch } }));
  const switchMode = (s: Lump) => {
    const p = pickOf(s);
    const amount = amountOf(s);
    edit(
      s,
      p.mode === "$"
        ? { mode: "%", value: String(Math.round((amount / s.amount) * 100)) }
        : { mode: "$", value: String(Math.round(amount)) },
    );
  };
  const forget = (ids: string[]) =>
    setEdits((prev) => {
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return next;
    });

  const selected = suggestions.filter((s) => pickOf(s).on && amountOf(s) >= 1);
  const selectedTotal = selected.reduce((sum, s) => sum + amountOf(s), 0);
  const suggestedTotal = suggestions.reduce((sum, s) => sum + s.amount, 0);

  function accept(list: Lump[], amount: (s: Lump) => number) {
    onAccept(list.map((s) => ({ debtId: s.debtId, amount: amount(s) })));
    forget(list.map((s) => s.debtId));
  }

  return (
    <div className="rounded-lg border border-dashed border-indigo-400/50 bg-indigo-500/5 px-2.5 py-2 space-y-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
          Suggested · {suggestions.length}
        </span>
        <span className="text-[11px] font-semibold tabular-nums text-muted">
          {fmtMoney(suggestedTotal, { decimals: 0 })} {open ? "▾" : "▸"}
        </span>
      </button>

      {open && (
        <>
          {suggestions.map((s) => {
            const d = debtById.get(s.debtId);
            if (!d) return null;
            const p = pickOf(s);
            const already = assignedOf(s.debtId);
            return (
              <div key={s.debtId} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={p.on}
                  onChange={(e) => edit(s, { on: e.target.checked })}
                  aria-label={`Take the suggestion for ${d.name}`}
                  className="w-4 h-4 shrink-0 accent-indigo-600"
                />
                <div className={`flex-1 min-w-0 ${p.on ? "" : "opacity-50"}`}>
                  <div className="text-xs font-semibold text-foreground truncate">{d.name}</div>
                  <div className="text-[10px] text-faint tabular-nums">
                    {fmtApr(d.apr)} · {balanceNote(d)} ·{" "}
                    {already >= 1
                      ? `adds ${fmtMoney(s.amount, { decimals: 0 })} to the ${fmtMoney(already, { decimals: 0 })} already here`
                      : `suggests ${fmtMoney(s.amount, { decimals: 0 })}`}
                    {p.mode === "%" && ` · = ${fmtMoney(amountOf(s), { decimals: 0 })}`}
                    {/* Only the leftover sweep ever picks a 0% debt — say so. */}
                    {d.apr <= 0.01 && " · leftover, nothing costlier has room"}
                  </div>
                </div>
                <input
                  inputMode="decimal"
                  value={p.value}
                  disabled={!p.on}
                  onChange={(e) => edit(s, { value: e.target.value })}
                  aria-label={p.mode === "%" ? "Percent of the suggestion" : "Amount to pay"}
                  className="w-16 rounded-lg border border-border bg-card px-2 py-1.5 text-xs font-semibold tabular-nums text-right focus:outline-none focus:ring-2 focus:ring-indigo-400 disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => switchMode(s)}
                  disabled={!p.on}
                  title={p.mode === "%" ? "Switch to a dollar amount" : "Switch to a % of the suggestion"}
                  className="w-7 py-1.5 rounded-lg text-[11px] font-semibold bg-card border border-border text-muted disabled:opacity-50"
                >
                  {p.mode}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (already >= 1) onKeep(s.debtId);
                    else onSkip(s.debtId);
                    forget([s.debtId]);
                  }}
                  title={
                    already >= 1
                      ? `Leave ${fmtMoney(already, { decimals: 0 })} as it is — locks it so it isn't topped up`
                      : "Never pay this debt from this wave"
                  }
                  className="px-1 py-1.5 text-[10px] font-semibold text-faint hover:text-neg"
                >
                  {already >= 1 ? "Keep" : "Skip"}
                </button>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => accept(selected, amountOf)}
              disabled={selected.length === 0}
              className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-600 text-white disabled:opacity-40"
            >
              Add selected ({selected.length}) · {fmtMoney(selectedTotal, { decimals: 0 })}
            </button>
            <button
              type="button"
              onClick={() => accept(suggestions, (s) => s.amount)}
              title="Take every suggestion at the suggested amount — Auto-plan for just this wave"
              className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-card border border-border text-muted"
            >
              Add all as suggested
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Picks a from → to pair for a balance transfer. The destination list is
 * ordered cheapest-rate first, since that's the only reason to move a balance.
 */
function TransferPicker({
  debts,
  allDebts,
  balanceNote,
  onPick,
  onCancel,
}: {
  debts: PlanDebt[];
  allDebts: PlanDebt[];
  balanceNote: (d: PlanDebt) => string;
  onPick: (fromId: string, toId: string) => void;
  onCancel: () => void;
}) {
  const [from, setFrom] = useState("");
  const fromDebt = allDebts.find((d) => d.id === from);
  const targets = allDebts
    .filter((d) => d.id !== from && !d.isNew)
    .sort((a, b) => a.apr - b.apr);
  const groupedDebts = groupByOwner(debts);

  return (
    <div className="rounded-lg border border-accent/30 bg-accent/5 px-2 py-2 space-y-2">
      <select
        autoFocus
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        className="w-full rounded-lg border border-border bg-card px-2 py-2 text-xs"
      >
        <option value="">Move a balance off…</option>
        {groupedDebts.map((g) => (
          <optgroup key={g.owner} label={g.label}>
            {g.debts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} — {fmtApr(d.apr)} — {balanceNote(d)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      {from && (
        <select
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) onPick(from, e.target.value);
          }}
          className="w-full rounded-lg border border-border bg-card px-2 py-2 text-xs"
        >
          <option value="">…and onto which debt?</option>
          {targets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} — {fmtApr(d.apr)}
              {fromDebt && d.apr < fromDebt.apr ? " ✓ cheaper" : ""}
            </option>
          ))}
        </select>
      )}

      <button onClick={onCancel} className="text-[11px] text-faint hover:text-foreground">
        Cancel
      </button>
    </div>
  );
}

/** Quiet "your plan is stored" indicator, so a saved plan never feels lost. */
function SaveBadge({ state }: { state: SaveState }) {
  if (state === "idle") return null;
  const text =
    state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Couldn't save";
  const color =
    state === "error" ? "text-neg" : state === "saved" ? "text-pos" : "text-faint";
  return <div className={`text-[10px] font-semibold mt-0.5 ${color}`}>{text}</div>;
}

function Recommendation({
  recommended,
  waves,
  debts,
  newLoans,
  totalCash,
  today,
  onApply,
}: {
  recommended: Lump[];
  waves: Wave[];
  debts: PlanDebt[];
  newLoans: PlanDebt[];
  totalCash: number;
  today: Date;
  onApply: () => void;
}) {
  const [open, setOpen] = useState(false);
  const debtById = new Map(debts.map((d) => [d.id, d]));
  // Avalanche returns only the cash it chose to hand out; each refinance's
  // own payoff is derived from its wave, so the preview has to resolve the
  // schedule exactly the way the live plan does — otherwise it shows the old
  // debt surviving the loan that was taken out to replace it.
  const { projectedByWave, resolvedLumps: preview } = useMemo(
    () => resolveWaves([...debts, ...newLoans], waves, recommended, today),
    [debts, newLoans, waves, recommended, today],
  );
  const result = useMemo(
    () => comparePlan(debts, newLoans, preview, waves, today),
    [debts, newLoans, preview, waves, today],
  );

  if (totalCash <= 0) {
    return (
      <div className="bg-accent/10 rounded-2xl border border-accent/30 px-5 py-4">
        <div className="text-xs font-bold text-accent mb-1">What should I pay off?</div>
        <p className="text-xs text-accent">
          Put an amount on a wave above and this will lay out exactly which debts to kill, in
          order, and what it saves you.
        </p>
      </div>
    );
  }

  const cashOf = (w: Wave) => waveCash(w, projectedByWave[w.id] ?? {});
  const ordered = [...waves]
    .filter((w) => cashOf(w) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="bg-accent/10 rounded-2xl border border-accent/30 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-5 py-4 flex items-start gap-2 text-left group"
      >
        <svg
          className={`w-4 h-4 text-accent/70 shrink-0 mt-0.5 transition-transform group-hover:text-accent ${open ? "" : "-rotate-90"}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
        <div className="min-w-0">
          <div className="text-xs font-bold text-accent mb-1">
            Best move with {fmtMoney(totalCash, { decimals: 0 })}
          </div>
          <p className="text-xs text-accent">
            Highest rate first, across {debts.length} debt
            {debts.length === 1 ? "" : "s"}. That clears {result.clearedDebts.length} debt
            {result.clearedDebts.length === 1 ? "" : "s"},{" "}
            {result.monthlyInterestSaved >= 0 ? "saves" : "costs an extra"}{" "}
            {fmtMoney(Math.abs(result.monthlyInterestSaved) * 12, { decimals: 0 })} a year in
            interest, and{" "}
            {result.monthlyPaymentFreed >= 0
              ? `frees ${fmtMoney(result.monthlyPaymentFreed, { decimals: 0 })} a month of payments`
              : `adds ${fmtMoney(-result.monthlyPaymentFreed, { decimals: 0 })} a month of payments`}
            .{newLoans.length > 0 && " Borrowed money only goes at debt that costs more than the loan does."}
          </p>
        </div>
      </button>

      {open && (
      <>
      <div className="px-5 pb-4 space-y-3">
        {ordered.map((w) => {
          const mine = preview.filter((l) => l.waveId === w.id);
          const isLoan = w.kind === "loan";
          if (mine.length === 0) {
            return isLoan ? (
              <p key={w.id} className="text-xs text-accent">
                <span className="font-semibold">{w.label}</span> — a loan at{" "}
                {fmtApr(w.apr ?? DEFAULT_LOAN_APR)} doesn&apos;t beat anything you owe, so
                borrowing it wouldn&apos;t help. Skip it or shop a lower rate.
              </p>
            ) : null;
          }
          return (
            <div key={w.id}>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-accent/70 mb-1">
                {fundingSourceEmoji(w.source)} {w.label} · {fmtDate(w.date)} ·{" "}
                {fmtMoney(cashOf(w), { decimals: 0 })}
                {isLoan && ` · borrowed at ${fmtApr(w.apr ?? DEFAULT_LOAN_APR)}`}
              </div>
              <ol className="space-y-1">
                {mine.map((l, i) => {
                  const d = debtById.get(l.debtId);
                  if (!d) return null;
                  const full = l.amount >= d.balance - 1;
                  return (
                    <li key={`${l.debtId}-${i}`} className="text-xs text-accent tabular-nums">
                      {i + 1}. {full ? "Pay off" : "Put"}{" "}
                      <span className="font-semibold">{fmtMoney(l.amount, { decimals: 0 })}</span>{" "}
                      {full ? "—" : "toward"} {d.name} ({fmtApr(d.apr)})
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>

      <button
        onClick={onApply}
        className="w-full px-5 py-3 bg-accent/10 border-t border-accent/30 text-xs font-bold text-accent hover:bg-accent/20 transition-colors"
      >
        Use this plan
      </button>
      </>
      )}
    </div>
  );
}
