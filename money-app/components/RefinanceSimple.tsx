"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { fmtApr, fmtMoney, type DebtAccount } from "@/lib/debt";
import {
  DEFAULT_LOAN_APR,
  DEFAULT_LOAN_TERM,
  isTransfer,
  loanPayment,
  waveCash,
  type Wave,
} from "@/lib/refinance";
import {
  activePlanOf,
  blankPlan,
  cleanVersionLabel,
  MAX_PLAN_VERSIONS,
  nextVersionLabel,
  PLAN_OWNERS,
  PLAN_OWNER_SHORT,
  type PlanBook,
  type PlanOwner,
  type RefinancePlan,
} from "@/lib/refinance-plan";
import {
  addMonthsYmd,
  buildPlanView,
  dateFromYmd,
  fmtDay,
  fmtMonthsFrom,
  pickForAll,
  pickForWave,
  setPayment,
  type DebtRow,
  type PlanView,
  type WaveStep,
} from "@/lib/refinance-view";
import { usePlanBookAutosave, type SaveState } from "@/lib/use-plan-book-autosave";

// ── Little helpers ───────────────────────────────────────────────────────

const money = (n: number) => fmtMoney(n, { decimals: 0 });

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseNum(s: string): number {
  const n = parseFloat(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

type Kind = Wave["kind"];

/** One color per kind of money, used everywhere that kind shows up. */
const KIND: Record<
  Kind,
  { label: string; short: string; hint: string; card: string; dot: string; text: string; chip: string; button: string }
> = {
  income: {
    label: "Cash coming in",
    short: "Cash",
    hint: "Tax refund, bonus, settlement",
    card: "border-emerald-200 bg-emerald-50/60",
    dot: "bg-emerald-500",
    text: "text-emerald-700",
    chip: "bg-emerald-100 text-emerald-800 border-emerald-300",
    button: "bg-emerald-600 hover:bg-emerald-700",
  },
  asset: {
    label: "Selling something",
    short: "Sell something",
    hint: "A car, a watch, a house",
    card: "border-amber-200 bg-amber-50/60",
    dot: "bg-amber-500",
    text: "text-amber-700",
    chip: "bg-amber-100 text-amber-800 border-amber-300",
    button: "bg-amber-600 hover:bg-amber-700",
  },
  loan: {
    label: "New loan or refinance",
    short: "Loan or refi",
    hint: "Borrow to pay off other debt",
    card: "border-violet-200 bg-violet-50/60",
    dot: "bg-violet-500",
    text: "text-violet-700",
    chip: "bg-violet-100 text-violet-800 border-violet-300",
    button: "bg-violet-600 hover:bg-violet-700",
  },
};

function KindIcon({ kind, className = "" }: { kind: Kind; className?: string }) {
  return (
    <span
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white text-sm font-bold ${KIND[kind].dot} ${className}`}
      aria-hidden
    >
      {kind === "income" ? (
        "$"
      ) : kind === "loan" ? (
        "%"
      ) : (
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
          />
        </svg>
      )}
    </span>
  );
}

function Check({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
    </svg>
  );
}

/** Red for expensive, amber for middling, blue and green for cheap. */
function rateColor(apr: number): string {
  if (apr >= 20) return "bg-rose-100 text-rose-700";
  if (apr >= 10) return "bg-amber-100 text-amber-800";
  if (apr >= 5) return "bg-sky-100 text-sky-700";
  return "bg-emerald-100 text-emerald-700";
}

function RatePill({ apr }: { apr: number }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${rateColor(apr)}`}>
      {fmtApr(apr)}
    </span>
  );
}

/** A number box that lets you type freely ("1." stays "1.") and shows commas when you're done. */
function NumberField({
  value,
  onChange,
  prefix,
  suffix,
  placeholder,
  ariaLabel,
  decimals = 2,
  showDecimals = decimals,
  zeroShows = false,
}: {
  value: number;
  onChange: (n: number) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  ariaLabel: string;
  decimals?: number;
  /** Decimals shown while you're not typing (money reads as whole dollars). */
  showDecimals?: number;
  /** Show "0" rather than an empty box (a 0% rate is a real rate). */
  zeroShows?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const hasValue = value > 0 || (zeroShows && value === 0);
  const shown =
    draft ?? (hasValue ? value.toLocaleString("en-US", { maximumFractionDigits: showDecimals }) : "");
  return (
    <div className="relative">
      {prefix && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-faint">
          {prefix}
        </span>
      )}
      <input
        inputMode="decimal"
        aria-label={ariaLabel}
        value={shown}
        placeholder={placeholder}
        onFocus={() => setDraft(hasValue ? String(Math.round(value * 10 ** decimals) / 10 ** decimals) : "")}
        onChange={(e) => {
          setDraft(e.target.value);
          onChange(parseNum(e.target.value));
        }}
        onBlur={() => setDraft(null)}
        className={`w-full rounded-xl border border-border bg-card py-2.5 text-base font-semibold tabular-nums text-foreground placeholder:font-normal placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-violet-300 sm:text-sm ${
          prefix ? "pl-7" : "pl-3"
        } ${suffix ? "pr-9" : "pr-3"}`}
      />
      {suffix && (
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-faint">
          {suffix}
        </span>
      )}
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="mb-1 block text-xs font-semibold text-muted">{children}</span>;
}

const TEXT_INPUT =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-base text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-violet-300 sm:text-sm";

// ── Whose debt ───────────────────────────────────────────────────────────

const OWNER_PRESETS: { label: string; owners: PlanOwner[] }[] = [
  { label: "Everyone", owners: PLAN_OWNERS },
  { label: "Chris", owners: ["chris"] },
  { label: "Jamie", owners: ["jamie"] },
  { label: "Chris + Joint", owners: ["chris", "joint"] },
  { label: "Jamie + Joint", owners: ["jamie", "joint"] },
  { label: "All Chris is on the hook for", owners: ["chris", "joint", "business:chris", "business:joint"] },
  { label: "All Jamie is on the hook for", owners: ["jamie", "joint", "business:jamie", "business:joint"] },
  { label: "All personal", owners: ["chris", "jamie", "joint", "lennon"] },
  { label: "Business only", owners: ["business:chris", "business:jamie", "business:joint", "business:none"] },
];

function ownerSummary(selected: PlanOwner[], available: PlanOwner[]): string {
  const inPlay = available.filter((o) => selected.includes(o));
  if (inPlay.length === 0) return "Nobody";
  if (inPlay.length === available.length) return "Everyone";
  const names = inPlay.map((o) => PLAN_OWNER_SHORT[o] ?? o);
  if (names.length <= 3) return names.join(" + ");
  return `${names.slice(0, 3).join(" + ")} +${names.length - 3} more`;
}

function leftOutSummary(plan: RefinancePlan): string {
  const parts = [
    plan.skipMortgages && "mortgages",
    plan.skipAutoLoans && "car loans",
    plan.skipHeloc && "home equity",
  ].filter(Boolean) as string[];
  return parts.length ? `no ${parts.join(", ")}` : "";
}

// ── The page ─────────────────────────────────────────────────────────────

type CardKey = "save" | "money" | "owe" | "debts";

export function RefinanceSimple({
  accounts,
  allAccounts,
  initialBook,
  todayYmd,
  onBookChange,
  onOpenDetailed,
}: {
  accounts: DebtAccount[];
  allAccounts: DebtAccount[];
  initialBook: PlanBook;
  /** Today in Pacific time, so the server and the phone agree on the date. */
  todayYmd: string;
  onBookChange?: (book: PlanBook) => void;
  onOpenDetailed?: () => void;
}) {
  const [book, setBook] = useState<PlanBook>(initialBook);
  const { saveState, flush } = usePlanBookAutosave(book, initialBook);
  useEffect(() => {
    onBookChange?.(book);
  }, [book, onBookChange]);

  const today = useMemo(() => dateFromYmd(todayYmd), [todayYmd]);
  const plan = activePlanOf(book);
  const view = useMemo(
    () => buildPlanView({ accounts, allAccounts, plan, today }),
    [accounts, allAccounts, plan, today],
  );

  // Every card starts closed: only the totals show until you tap one.
  const [open, setOpen] = useState<CardKey | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // The plan whose name the mouse is resting on, for its little summary.
  const [peekId, setPeekId] = useState<string | null>(null);
  const peekView = useMemo(() => {
    if (!peekId) return null;
    if (peekId === book.activeId) return view;
    const version = book.versions.find((v) => v.id === peekId);
    return version ? buildPlanView({ accounts, allAccounts, plan: version.plan, today }) : null;
  }, [peekId, book, view, accounts, allAccounts, today]);

  const toggle = (key: CardKey) => {
    setEditingId(null);
    setOpen((o) => (o === key ? null : key));
  };

  const setPlan = (fn: (p: RefinancePlan) => RefinancePlan) =>
    setBook((b) => ({
      ...b,
      versions: b.versions.map((v) => (v.id === b.activeId ? { ...v, plan: fn(v.plan) } : v)),
    }));

  // ── Plan versions ──
  const switchTo = (id: string) => {
    setEditingId(null);
    setBook((b) => ({ ...b, activeId: id }));
  };
  const addVersion = (mode: "blank" | "copy") => {
    setEditingId(null);
    setBook((b) => {
      if (b.versions.length >= MAX_PLAN_VERSIONS) return b;
      const current = activePlanOf(b);
      const id = newId("v");
      const currentLabel = b.versions.find((v) => v.id === b.activeId)?.label ?? "";
      const label =
        mode === "copy"
          ? cleanVersionLabel(`${currentLabel} (copy)`, nextVersionLabel(b.versions))
          : nextVersionLabel(b.versions);
      // A new blank plan keeps whose debt counts, so its starting numbers
      // match what you were just looking at — only the money is cleared.
      const next: RefinancePlan =
        mode === "copy"
          ? structuredClone(current)
          : {
              ...blankPlan(),
              // Starts empty: "+ Add money" is the first thing to do.
              waves: [],
              owners: current.owners,
              skipMortgages: current.skipMortgages,
              skipAutoLoans: current.skipAutoLoans,
              skipHeloc: current.skipHeloc,
            };
      return { activeId: id, versions: [...b.versions, { id, label, plan: next }] };
    });
  };
  const renameVersion = (id: string, label: string) =>
    setBook((b) => ({
      ...b,
      versions: b.versions.map((v) => (v.id === id ? { ...v, label: cleanVersionLabel(label, v.label) } : v)),
    }));
  const deleteVersion = (id: string) => {
    setEditingId(null);
    setBook((b) => {
      if (b.versions.length <= 1) return b;
      const idx = b.versions.findIndex((v) => v.id === id);
      const versions = b.versions.filter((v) => v.id !== id);
      const activeId = b.activeId === id ? versions[Math.max(0, idx - 1)].id : b.activeId;
      return { activeId, versions };
    });
  };

  // ── Money events ──
  const addMoney = () => {
    const id = newId("w");
    setPlan((p) => ({
      ...p,
      waves: [
        ...p.waves,
        { id, label: "", date: addMonthsYmd(todayYmd, 1), amount: 0, kind: "income", source: "other" },
      ],
    }));
    setOpen("money");
    setEditingId(id);
  };

  const updateWave = (id: string, patch: Partial<Wave>) =>
    setPlan((p) => ({
      ...p,
      waves: p.waves.map((w) => (w.id === id ? { ...w, ...patch } : w)),
      // A payment lands when its money does.
      lumps: patch.date ? p.lumps.map((l) => (l.waveId === id ? { ...l, date: patch.date! } : l)) : p.lumps,
    }));

  const removeWave = (id: string) => {
    setPlan((p) => ({
      ...p,
      waves: p.waves.filter((w) => w.id !== id),
      lumps: p.lumps.filter((l) => l.waveId !== id),
    }));
    setEditingId((e) => (e === id ? null : e));
  };

  const pickFor = (waveId: string) => {
    const lumps = pickForWave(view, plan, waveId);
    setPlan((p) => ({ ...p, lumps }));
  };

  const pickAll = () => {
    const lumps = pickForAll(view, plan, today);
    setPlan((p) => ({ ...p, lumps }));
  };

  if (view.allDebts.length === 0) {
    return (
      <div className="rounded-2xl bg-card px-5 py-6 text-sm text-muted">
        No open debt with a balance. Nothing to plan.
      </div>
    );
  }

  const c = view.comparison;
  const counted = view.scopedDebts.length;
  const showResults = view.hasPlan && counted > 0;
  const saves = c.interestSaved >= 0;
  const planMonths = c.plan.monthsToPayoff;
  const notUsed = view.steps.reduce((s, st) => s + (st.overBy < 1 ? st.leftover : 0), 0);
  const tooMuch = view.steps.reduce((s, st) => s + st.overBy, 0);
  const counting = [ownerSummary(plan.owners, view.availableOwners), leftOutSummary(plan)]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="space-y-3">
      <PlanTabs
        book={book}
        today={today}
        peekId={peekId}
        peekView={peekView}
        onPeek={setPeekId}
        saveState={saveState}
        onRetry={() => void flush()}
        onSwitch={switchTo}
        onAdd={addVersion}
        onRename={renameVersion}
        onDelete={(id) => {
          const label = book.versions.find((v) => v.id === id)?.label ?? "this plan";
          if (window.confirm(`Delete "${label}"? This can't be undone.`)) deleteVersion(id);
        }}
      />

      <NextStep
        view={view}
        onAdd={addMoney}
        onPickAll={pickAll}
        moneyOpen={open === "money"}
        onOpenMoney={() => {
          setEditingId(null);
          setOpen("money");
        }}
        onChooseDebts={() => {
          setEditingId(null);
          setOpen("debts");
          setFiltersOpen(true);
        }}
      />

      {showResults && (
        <TotalCard
          tone={saves ? "save" : "cost"}
          icon={<TrendIcon down={saves} />}
          label={saves ? "You save in interest" : "Extra interest you'd pay"}
          value={money(Math.abs(c.interestSaved))}
          sub={planMonths !== null ? `Debt-free by ${fmtMonthsFrom(today, planMonths)}` : "Over the next 10 years"}
          open={open === "save"}
          onToggle={() => toggle("save")}
        >
          <SaveDetails view={view} today={today} />
        </TotalCard>
      )}

      {view.steps.length > 0 && (
        <TotalCard
          tone="violet"
          icon={<span className="text-lg font-bold">$</span>}
          label="Money coming in"
          value={money(view.totalCash)}
          sub={
            <>
              {view.steps.length} {view.steps.length === 1 ? "payment" : "payments"}
              {tooMuch >= 1 ? (
                <span className="font-semibold text-rose-700"> · {money(tooMuch)} picked too much</span>
              ) : notUsed >= 1 ? (
                <span className="font-semibold text-amber-700"> · {money(notUsed)} not used yet</span>
              ) : null}
            </>
          }
          open={open === "money"}
          onToggle={() => toggle("money")}
        >
          <MoneyDetails
            view={view}
            todayYmd={todayYmd}
            editingId={editingId}
            onEdit={setEditingId}
            onAdd={addMoney}
            onUpdate={updateWave}
            onRemove={(id) => {
              const w = plan.waves.find((x) => x.id === id);
              if (window.confirm(`Remove "${w?.label || "this money"}" from the plan?`)) removeWave(id);
            }}
            onPick={pickFor}
            onPickAll={() => {
              if (
                !view.hasPlan ||
                window.confirm("Re-pick the debts for all of your money, highest interest first? This replaces what's picked now.")
              ) {
                pickAll();
              }
            }}
            onSetLumps={(fn) => setPlan((p) => ({ ...p, lumps: fn(p.lumps) }))}
          />
        </TotalCard>
      )}

      {showResults && (
        <TotalCard
          tone="sky"
          icon={<CalendarIcon />}
          label="You'll still owe"
          value={money(c.after.totalBalance)}
          sub={
            <>
              On {fmtDay(c.after.date)} · you owe {money(view.today.owed)} today
            </>
          }
          open={open === "owe"}
          onToggle={() => toggle("owe")}
        >
          <OweDetails view={view} />
        </TotalCard>
      )}

      <TotalCard
        tone="amber"
        icon={<CardIcon />}
        label={showResults ? "Debts paid off" : "Your debts"}
        value={showResults ? `${c.clearedDebts.length} of ${counted}` : money(view.today.owed)}
        sub={
          showResults
            ? `Counting: ${counting}`
            : `${counted} ${counted === 1 ? "debt" : "debts"} today · Counting: ${counting}`
        }
        open={open === "debts"}
        onToggle={() => toggle("debts")}
      >
        <DebtsDetails
          view={view}
          plan={plan}
          filtersOpen={filtersOpen}
          onFiltersOpen={setFiltersOpen}
          onOwners={(owners) => setPlan((p) => ({ ...p, owners: PLAN_OWNERS.filter((o) => owners.includes(o)) }))}
          onSkip={(patch) => setPlan((p) => ({ ...p, ...patch }))}
        />
      </TotalCard>

      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-1 pt-3 text-center text-xs text-muted">
        {saveState !== "error" && <SaveBadge state={saveState} onRetry={() => void flush()} />}
        {onOpenDetailed && (
          <span>
            Need more control?{" "}
            <button type="button" onClick={onOpenDetailed} className="font-semibold text-accent hover:underline">
              Open the detailed planner
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

// ── Plan versions ────────────────────────────────────────────────────────

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state === "saving") return <span className="text-xs text-faint">Saving…</span>;
  if (state === "saved")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
        <Check className="h-3 w-3" /> Saved
      </span>
    );
  if (state === "error")
    return (
      <button type="button" onClick={onRetry} className="text-xs font-semibold text-rose-700 hover:underline">
        Not saved — tap to try again
      </button>
    );
  return null;
}

function PlanTabs({
  book,
  today,
  peekId,
  peekView,
  onPeek,
  saveState,
  onRetry,
  onSwitch,
  onAdd,
  onRename,
  onDelete,
}: {
  book: PlanBook;
  today: Date;
  peekId: string | null;
  peekView: PlanView | null;
  onPeek: (id: string | null) => void;
  saveState: SaveState;
  onRetry: () => void;
  onSwitch: (id: string) => void;
  onAdd: (mode: "blank" | "copy") => void;
  onRename: (id: string, label: string) => void;
  onDelete: (id: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [peekRight, setPeekRight] = useState(false);
  const active = book.versions.find((v) => v.id === book.activeId) ?? book.versions[0];
  const full = book.versions.length >= MAX_PLAN_VERSIONS;
  const close = () => {
    setMenu(false);
    setRenaming(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        {/* Wraps instead of scrolling sideways, so every plan name stays in view. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {book.versions.map((v) => {
            const on = v.id === active?.id;
            return (
              <span
                key={v.id}
                className="relative min-w-0 max-w-full"
                // Mouse only: a tap on a phone just switches plans.
                onPointerEnter={(e) => {
                  if (e.pointerType !== "mouse") return;
                  const r = e.currentTarget.getBoundingClientRect();
                  setPeekRight(r.left + PEEK_WIDTH + 16 > window.innerWidth);
                  onPeek(v.id);
                }}
                onPointerLeave={() => onPeek(null)}
              >
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onSwitch(v.id);
                  }}
                  aria-pressed={on}
                  className={`block max-w-full truncate rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
                    on ? "bg-violet-600 text-white shadow-sm" : "bg-card text-muted hover:text-foreground"
                  }`}
                >
                  {v.label}
                </button>
                {peekId === v.id && peekView && (
                  <PlanPeek view={peekView} label={v.label} today={today} alignRight={peekRight} />
                )}
              </span>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => (menu ? close() : setMenu(true))}
          aria-expanded={menu}
          aria-label="Plan options"
          className={`shrink-0 rounded-full p-2 transition-colors ${
            menu ? "bg-violet-100 text-violet-700" : "bg-card text-muted hover:text-foreground"
          }`}
        >
          <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
      </div>

      {/* "Saving…" and "Saved" sit at the bottom; only a failed save shows up here. */}
      {saveState === "error" && (
        <div className="rounded-2xl bg-rose-50 px-3 py-2">
          <SaveBadge state={saveState} onRetry={onRetry} />
        </div>
      )}

      {menu && active && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-card px-3 py-2.5 text-sm">
          {renaming ? (
            <form
              className="flex w-full items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.elements.namedItem("label") as HTMLInputElement | null;
                onRename(active.id, input?.value ?? "");
                close();
              }}
            >
              <input
                name="label"
                defaultValue={active.label}
                autoFocus
                maxLength={40}
                aria-label="Plan name"
                className="min-w-0 flex-1 rounded-lg border border-border bg-card px-2 py-1.5 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-violet-300 sm:text-sm"
              />
              <button type="submit" className="font-semibold text-violet-700 hover:underline">
                Save
              </button>
              <button type="button" onClick={() => setRenaming(false)} className="text-muted hover:underline">
                Cancel
              </button>
            </form>
          ) : (
            <>
              <MenuButton
                onClick={() => {
                  close();
                  onAdd("blank");
                }}
                disabled={full}
              >
                + New plan
              </MenuButton>
              <MenuButton
                onClick={() => {
                  close();
                  onAdd("copy");
                }}
                disabled={full}
              >
                Make a copy
              </MenuButton>
              <MenuButton onClick={() => setRenaming(true)}>Rename</MenuButton>
              {book.versions.length > 1 && (
                <MenuButton
                  danger
                  onClick={() => {
                    close();
                    onDelete(active.id);
                  }}
                >
                  Delete
                </MenuButton>
              )}
              {full && <span className="text-xs text-faint">Up to {MAX_PLAN_VERSIONS} plans</span>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const PEEK_WIDTH = 288; // w-72

/** The little summary that shows while the mouse rests on a plan's name. */
function PlanPeek({
  view,
  label,
  today,
  alignRight,
}: {
  view: PlanView;
  label: string;
  today: Date;
  alignRight: boolean;
}) {
  const c = view.comparison;
  const counted = view.scopedDebts.length;
  const lines: string[] = [];
  let headline: string;
  let good = false;
  if (counted === 0) {
    headline = "No debts are being counted";
  } else if (view.totalCash <= 0.5) {
    headline = view.steps.length === 0 ? "No money added yet" : "Money added, but no amounts yet";
  } else if (!view.hasPlan) {
    headline = `${money(view.totalCash)} coming in, not paying any debt yet`;
  } else {
    good = c.interestSaved >= 0;
    headline = good
      ? `Saves ${money(c.interestSaved)} in interest`
      : `Costs ${money(-c.interestSaved)} more in interest`;
    lines.push(`You owe ${money(view.today.owed)} today, ${money(c.after.totalBalance)} on ${fmtDay(c.after.date)}`);
    lines.push(`Pays off ${c.clearedDebts.length} of ${plural(counted, "debt", "debts")}`);
    if (c.plan.monthsToPayoff !== null) lines.push(`Debt-free by ${fmtMonthsFrom(today, c.plan.monthsToPayoff)}`);
  }
  const items = view.steps.slice(0, 3);
  const more = view.steps.length - items.length;

  return (
    <div
      role="tooltip"
      className={`pointer-events-none absolute top-full z-30 mt-2 w-72 rounded-xl border border-border bg-card p-3 text-left shadow-lg ${
        alignRight ? "right-0" : "left-0"
      }`}
    >
      <div className="truncate text-xs font-semibold text-muted">{label}</div>
      <div className={`mt-0.5 text-sm font-bold ${good ? "text-emerald-700" : "text-foreground"}`}>{headline}</div>
      {lines.map((l) => (
        <div key={l} className="text-xs text-foreground">
          {l}
        </div>
      ))}
      {items.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-border pt-2 text-xs text-muted">
          {items.map((st) => (
            <li key={st.wave.id} className="flex justify-between gap-3">
              <span className="truncate">{st.wave.label || "Untitled"}</span>
              <span className="shrink-0 tabular-nums">{st.cash > 0.5 ? money(st.cash) : "no amount"}</span>
            </li>
          ))}
          {more > 0 && <li>+{more} more</li>}
        </ul>
      )}
    </div>
  );
}

function MenuButton({
  children,
  onClick,
  disabled,
  danger,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full px-3 py-1.5 font-semibold disabled:opacity-40 ${
        danger ? "bg-rose-50 text-rose-700 hover:bg-rose-100" : "bg-surface text-foreground hover:bg-violet-50"
      }`}
    >
      {children}
    </button>
  );
}

// ── What to do next (only when there's nothing to total up yet) ─────────

function NextStep({
  view,
  onAdd,
  onPickAll,
  moneyOpen,
  onOpenMoney,
  onChooseDebts,
}: {
  view: PlanView;
  onAdd: () => void;
  onPickAll: () => void;
  moneyOpen: boolean;
  onOpenMoney: () => void;
  onChooseDebts: () => void;
}) {
  let tone: string, title: string, text: string, button: string, onClick: () => void;
  if (view.scopedDebts.length === 0) {
    tone = "from-slate-600 to-slate-700";
    title = "No debts are being counted";
    text = "Pick whose debt to include.";
    button = "Choose whose debt";
    onClick = onChooseDebts;
  } else if (view.steps.length === 0) {
    tone = "from-violet-600 to-indigo-600";
    title = "See what paying off debt does";
    text = "Add money you expect to get, like a tax refund, selling something, or a refinance.";
    button = "+ Add money";
    onClick = onAdd;
  } else if (view.totalCash <= 0.5) {
    // Money is listed but has no amounts yet (it's open below while you type).
    if (moneyOpen) return null;
    tone = "from-violet-600 to-indigo-600";
    title = "How much money is coming in?";
    text = "Type the amounts, and this shows how much debt they pay off.";
    button = "Fill in amounts";
    onClick = onOpenMoney;
  } else if (!view.hasPlan) {
    tone = "from-sky-600 to-indigo-600";
    title = `${money(view.totalCash)} coming in`;
    text = "It isn't paying any debt yet. Let the app pick: highest interest first saves the most.";
    button = "Pick for me";
    onClick = onPickAll;
  } else {
    return null;
  }
  return (
    <div className={`rounded-2xl bg-gradient-to-br px-5 py-5 text-white ${tone}`}>
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mt-1 text-sm text-white/85">{text}</p>
      <button
        type="button"
        onClick={onClick}
        className="mt-4 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-indigo-700 shadow-sm hover:bg-indigo-50"
      >
        {button}
      </button>
    </div>
  );
}

// ── A card that shows one total and opens to show the details ───────────

const TONES = {
  save: {
    box: "border-transparent bg-gradient-to-br from-emerald-500 to-teal-600",
    icon: "bg-white/20 text-white",
    label: "text-white/90",
    value: "text-white",
    sub: "text-white/85",
    more: "text-white",
  },
  cost: {
    box: "border-transparent bg-gradient-to-br from-amber-500 to-orange-600",
    icon: "bg-white/20 text-white",
    label: "text-white/90",
    value: "text-white",
    sub: "text-white/85",
    more: "text-white",
  },
  violet: {
    box: "border-violet-200 bg-violet-50",
    icon: "bg-violet-500 text-white",
    label: "text-violet-800",
    value: "text-violet-950",
    sub: "text-violet-900/70",
    more: "text-violet-700",
  },
  sky: {
    box: "border-sky-200 bg-sky-50",
    icon: "bg-sky-500 text-white",
    label: "text-sky-800",
    value: "text-sky-950",
    sub: "text-sky-900/70",
    more: "text-sky-700",
  },
  amber: {
    box: "border-amber-200 bg-amber-50",
    icon: "bg-amber-500 text-white",
    label: "text-amber-800",
    value: "text-amber-950",
    sub: "text-amber-900/70",
    more: "text-amber-700",
  },
} as const;

function TotalCard({
  tone,
  icon,
  label,
  value,
  sub,
  open,
  onToggle,
  children,
}: {
  tone: keyof typeof TONES;
  icon: ReactNode;
  label: string;
  value: string;
  sub?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <section className={`overflow-hidden rounded-2xl border-2 ${t.box}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-4 text-left sm:px-5"
      >
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${t.icon}`} aria-hidden>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-xs font-semibold ${t.label}`}>{label}</span>
          <span className={`block text-2xl font-bold leading-tight tabular-nums ${t.value}`}>{value}</span>
          {sub && <span className={`mt-0.5 block text-xs ${t.sub}`}>{sub}</span>}
        </span>
        <span className={`flex shrink-0 items-center gap-1 text-xs font-semibold ${t.more}`}>
          {open ? "Hide" : "Details"}
          <svg
            className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
          </svg>
        </span>
      </button>
      {open && <div className="bg-card px-4 py-4 sm:px-5">{children}</div>}
    </section>
  );
}

function TrendIcon({ down }: { down: boolean }) {
  return (
    <svg className={`h-5 w-5 ${down ? "" : "-scale-y-100"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 17h8m0 0V9m0 8l-8-8-4 4-6-6" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
      />
    </svg>
  );
}

function CardIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
      />
    </svg>
  );
}

/** One "label ........ value" line inside an opened card. */
function DetailRow({
  label,
  value,
  tone = "plain",
  note,
}: {
  label: string;
  value: string;
  tone?: "good" | "bad" | "plain";
  note?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-right">
        <span
          className={`block text-sm font-bold tabular-nums ${
            tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-700" : "text-foreground"
          }`}
        >
          {value}
        </span>
        {note && <span className="block text-[11px] text-faint">{note}</span>}
      </span>
    </div>
  );
}

function perMonthChange(n: number): { value: string; tone: "good" | "bad" | "plain" } {
  if (Math.abs(n) < 1) return { value: "About the same", tone: "plain" };
  return n > 0
    ? { value: `${money(n)} less a month`, tone: "good" }
    : { value: `${money(-n)} more a month`, tone: "bad" };
}

// ── You save ─────────────────────────────────────────────────────────────

function SaveDetails({ view, today }: { view: PlanView; today: Date }) {
  const c = view.comparison;
  const pay = perMonthChange(c.monthlyPaymentFreed);
  const interest = perMonthChange(c.monthlyInterestSaved);
  const planMonths = c.plan.monthsToPayoff;
  const baseMonths = c.baseline.monthsToPayoff;
  let note: string | undefined;
  if (planMonths !== null) {
    if (baseMonths === null) note = "More than 10 years without the plan";
    else if (baseMonths > planMonths) note = `${fmtMonthsFrom(today, baseMonths)} without the plan`;
  }
  return (
    <div>
      <div className="divide-y divide-border">
        <DetailRow label="Monthly payments" value={pay.value} tone={pay.tone} />
        <DetailRow label="Monthly interest" value={interest.value} tone={interest.tone} />
        <DetailRow
          label="Debt-free by"
          value={planMonths !== null ? fmtMonthsFrom(today, planMonths) : "More than 10 years"}
          note={note}
        />
      </div>
      <p className="mt-2 text-xs text-faint">
        Interest is counted over the next 10 years and compared with only paying the minimums.
      </p>
    </div>
  );
}

// ── Money coming in ──────────────────────────────────────────────────────

function MoneyDetails({
  view,
  todayYmd,
  editingId,
  onEdit,
  onAdd,
  onUpdate,
  onRemove,
  onPick,
  onPickAll,
  onSetLumps,
}: {
  view: PlanView;
  todayYmd: string;
  editingId: string | null;
  onEdit: (id: string | null) => void;
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<Wave>) => void;
  onRemove: (id: string) => void;
  onPick: (waveId: string) => void;
  onPickAll: () => void;
  onSetLumps: (fn: (lumps: RefinancePlan["lumps"]) => RefinancePlan["lumps"]) => void;
}) {
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {view.steps.map((step) =>
          step.wave.id === editingId ? (
            <MoneyEditor
              key={step.wave.id}
              step={step}
              view={view}
              onUpdate={onUpdate}
              onDone={() => onEdit(null)}
              onRemove={() => onRemove(step.wave.id)}
              onPick={() => onPick(step.wave.id)}
              onSetLumps={onSetLumps}
            />
          ) : (
            <MoneyRow key={step.wave.id} step={step} todayYmd={todayYmd} onEdit={() => onEdit(step.wave.id)} />
          ),
        )}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onAdd}
          className="rounded-full bg-violet-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-violet-700"
        >
          + Add money
        </button>
        {view.totalCash > 0.5 && (
          <button
            type="button"
            onClick={onPickAll}
            className="rounded-full bg-surface px-4 py-2 text-sm font-semibold text-muted hover:text-foreground"
          >
            Pick for all
          </button>
        )}
      </div>
    </div>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What one payment does, in a few words. */
function moneyStatus(step: WaveStep): { text: string; tone: "good" | "warn" | "bad" | "plain" } {
  if (step.cash <= 0.5) return { text: "No amount yet", tone: "warn" };
  if (step.overBy >= 1) return { text: `Picked ${money(step.overBy)} too much`, tone: "bad" };
  const cleared = step.payments.filter((p) => p.clears).length;
  const partial = step.payments.length - cleared;
  const parts: string[] = [];
  if (cleared > 0) parts.push(`Pays off ${plural(cleared, "debt", "debts")}`);
  if (partial > 0) parts.push(cleared > 0 ? `pays down ${partial}` : `Pays down ${plural(partial, "debt", "debts")}`);
  if (parts.length === 0 && step.transfers.length > 0) parts.push("Moves a balance");
  if (parts.length === 0) return { text: "Not paying any debt yet", tone: "warn" };
  if (step.leftover >= 1) return { text: `${parts.join(", ")} · ${money(step.leftover)} not used`, tone: "warn" };
  return { text: parts.join(", "), tone: "good" };
}

function MoneyRow({ step, todayYmd, onEdit }: { step: WaveStep; todayYmd: string; onEdit: () => void }) {
  const w = step.wave;
  const k = KIND[w.kind];
  const status = moneyStatus(step);
  return (
    <li>
      <button
        type="button"
        onClick={onEdit}
        className={`flex w-full items-center gap-3 rounded-xl border-2 px-3 py-3 text-left ${k.card}`}
      >
        <KindIcon kind={w.kind} className="h-8 w-8" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block break-words text-sm font-bold text-foreground">{w.label || "Untitled"}</span>
          <span className="block text-xs text-muted">
            {fmtDay(w.date)}
            {w.date < todayYmd && <span className="text-amber-700"> · date has passed</span>}
          </span>
          <span
            className={`block text-xs font-semibold ${
              status.tone === "good"
                ? "text-emerald-700"
                : status.tone === "bad"
                  ? "text-rose-700"
                  : status.tone === "warn"
                    ? "text-amber-700"
                    : "text-muted"
            }`}
          >
            {status.text}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-base font-bold tabular-nums text-foreground">{money(step.cash)}</span>
          <span className={`block text-xs font-semibold ${k.text}`}>Edit</span>
        </span>
      </button>
    </li>
  );
}

// ── You'll still owe ─────────────────────────────────────────────────────

function OweDetails({ view }: { view: PlanView }) {
  const c = view.comparison;
  const rows: { label: string; today: number; without: number; with: number; perMonth?: boolean }[] = [
    { label: "You owe", today: view.today.owed, without: c.before.totalBalance, with: c.after.totalBalance },
    {
      label: "Monthly payments",
      today: view.today.pay,
      without: c.before.totalMinPayment,
      with: c.after.totalMinPayment,
      perMonth: true,
    },
    {
      label: "Monthly interest",
      today: view.today.interest,
      without: c.before.monthlyInterest,
      with: c.after.monthlyInterest,
      perMonth: true,
    },
  ];
  const max = Math.max(view.today.owed, c.before.totalBalance, c.after.totalBalance, 1);
  const pct = (n: number) => `${Math.max(n > 0.5 ? 1.5 : 0, Math.min(100, (n / max) * 100))}%`;

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">
        On {fmtDay(c.after.date)}, the day your last money comes in. Both sides include your regular
        monthly payments until then.
      </p>

      <div className="grid grid-cols-[1fr_auto_auto_auto] items-stretch text-sm">
        <span />
        <span className="py-2 pl-2 pr-2 text-right text-[11px] font-semibold uppercase tracking-wide text-faint sm:pl-6 sm:pr-3">
          Today
        </span>
        <span className="py-2 pl-2 pr-2 text-right text-[11px] font-semibold uppercase tracking-wide text-faint sm:pl-6 sm:pr-3">
          Without the plan
        </span>
        <span className="rounded-t-xl bg-emerald-50 px-2 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-emerald-700 sm:px-3">
          With the plan
        </span>
        {rows.map((r, i) => {
          const diff = r.without - r.with;
          const last = i === rows.length - 1;
          return (
            <div key={r.label} className="contents">
              <span className="flex items-center border-t border-border py-3 text-muted">{r.label}</span>
              <span className="flex flex-wrap items-center justify-end border-t border-border py-3 pl-2 pr-2 text-right font-semibold tabular-nums text-muted sm:pl-6 sm:pr-3">
                {money(r.today)}
                {r.perMonth ? <span className="text-xs font-normal text-faint">/mo</span> : null}
              </span>
              <span className="flex flex-wrap items-center justify-end border-t border-border py-3 pl-2 pr-2 text-right font-semibold tabular-nums text-foreground sm:pl-6 sm:pr-3">
                {money(r.without)}
                {r.perMonth ? <span className="text-xs font-normal text-faint">/mo</span> : null}
              </span>
              <span
                className={`border-t border-emerald-100 bg-emerald-50 px-2 py-3 text-right sm:px-3 ${last ? "rounded-b-xl" : ""}`}
              >
                <span className="block font-bold tabular-nums text-emerald-800">
                  {money(r.with)}
                  {r.perMonth ? <span className="text-xs font-normal text-emerald-700/70">/mo</span> : null}
                </span>
                {Math.abs(diff) >= 1 && (
                  <span className={`block text-[11px] font-semibold tabular-nums ${diff > 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    {diff > 0 ? "−" : "+"}
                    {money(Math.abs(diff))}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <div className="space-y-2">
        <Bar label="Today" value={view.today.owed} width={pct(view.today.owed)} color="bg-slate-400" />
        <Bar label="Without the plan" value={c.before.totalBalance} width={pct(c.before.totalBalance)} color="bg-rose-400" />
        <Bar label="With the plan" value={c.after.totalBalance} width={pct(c.after.totalBalance)} color="bg-emerald-500" />
      </div>
    </div>
  );
}

// ── Editing one payment ──────────────────────────────────────────────────

function termLabel(months: number): string {
  if (months % 12 === 0) return `${months / 12} ${months === 12 ? "year" : "years"}`;
  return `${months} months`;
}

const TERM_CHOICES = [12, 24, 36, 48, 60, 72, 84, 120, 180, 240, 360];

function MoneyEditor({
  step,
  view,
  onUpdate,
  onDone,
  onRemove,
  onPick,
  onSetLumps,
}: {
  step: WaveStep;
  view: PlanView;
  onUpdate: (id: string, patch: Partial<Wave>) => void;
  onDone: () => void;
  onRemove: () => void;
  onPick: () => void;
  onSetLumps: (fn: (lumps: RefinancePlan["lumps"]) => RefinancePlan["lumps"]) => void;
}) {
  const w = step.wave;
  const k = KIND[w.kind];
  const projected = view.projectedByWave[w.id] ?? {};
  const apr = w.apr ?? DEFAULT_LOAN_APR;
  const term = w.termMonths ?? DEFAULT_LOAN_TERM;

  const setKind = (kind: Kind) => {
    if (kind === w.kind) return;
    if (kind === "loan") {
      onUpdate(w.id, {
        kind,
        apr: w.apr ?? DEFAULT_LOAN_APR,
        termMonths: w.termMonths ?? DEFAULT_LOAN_TERM,
        source: w.source === "asset_sale" ? "other" : w.source,
      });
    } else {
      onUpdate(w.id, {
        kind,
        replacesDebtId: undefined,
        source:
          kind === "asset"
            ? "asset_sale"
            : w.source === "asset_sale" || w.source === "refinance"
              ? "other"
              : w.source,
      });
    }
  };

  const setReplaces = (debtId: string) => {
    onUpdate(w.id, {
      replacesDebtId: debtId || undefined,
      source: debtId ? "refinance" : w.source === "refinance" ? "other" : w.source,
    });
    // The new loan pays that debt off itself; a hand-typed payment on it would be the same move twice.
    if (debtId) {
      onSetLumps((lumps) => lumps.filter((l) => !(l.waveId === w.id && l.debtId === debtId && !isTransfer(l))));
    }
  };

  const paidIds = new Set(step.payments.map((p) => p.debtId));
  const excluded = new Set(w.excludedDebtIds ?? []);
  const addable = view.pickableDebts.filter(
    (d) =>
      !paidIds.has(d.id) &&
      !excluded.has(d.id) &&
      d.id !== w.replacesDebtId &&
      (projected[d.id] ?? 0) > 0.5,
  );
  // Only debts this plan can actually pay. A pick that has since been left
  // out stays in the list so the box still shows it, marked as such.
  const pickableIds = new Set(view.pickableDebts.map((d) => d.id));
  const replaceable = view.debts.filter((d) => !d.isNew && (pickableIds.has(d.id) || d.id === w.replacesDebtId));

  const addDebt = (debtId: string) => {
    const owed = projected[debtId] ?? 0;
    if (owed <= 0) return;
    const amount = step.leftover > 0.5 ? Math.min(step.leftover, owed) : owed;
    onSetLumps((lumps) => setPayment(lumps, w, debtId, amount, amount >= owed - 0.005));
  };

  const loanPreview =
    w.kind === "loan"
      ? (step.loan?.minPayment ?? loanPayment(waveCash(w, projected), apr, term))
      : 0;
  const replacedOwed = w.replacesDebtId ? (projected[w.replacesDebtId] ?? 0) : 0;
  const termChoices = TERM_CHOICES.includes(term) ? TERM_CHOICES : [...TERM_CHOICES, term].sort((a, b) => a - b);

  return (
    <li className={`rounded-2xl border-2 p-4 ${k.card}`}>
      <div className="mb-4 flex items-center gap-3">
        <KindIcon kind={w.kind} />
        <div className="min-w-0 flex-1">
          <div className="text-base font-bold text-foreground">Edit money</div>
          <div className="text-xs text-muted">Changes save on their own.</div>
        </div>
        <button
          type="button"
          onClick={onDone}
          className={`rounded-full px-5 py-2 text-sm font-bold text-white shadow-sm ${k.button}`}
        >
          Done
        </button>
      </div>

      <div className="space-y-4">
        <label className="block">
          <FieldLabel>What is it?</FieldLabel>
          <input
            value={w.label}
            onChange={(e) => onUpdate(w.id, { label: e.target.value })}
            placeholder="e.g. Tax refund"
            maxLength={60}
            className={TEXT_INPUT}
          />
        </label>

        <div>
          <FieldLabel>Kind of money</FieldLabel>
          <div className="grid grid-cols-3 gap-2">
            {(["income", "asset", "loan"] as const).map((kind) => {
              const on = w.kind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setKind(kind)}
                  aria-pressed={on}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border-2 px-2 py-2.5 text-center transition-colors sm:flex-row sm:gap-2.5 sm:px-3 sm:text-left ${
                    on ? `${KIND[kind].card} border-current ${KIND[kind].text}` : "border-border bg-card text-muted hover:text-foreground"
                  }`}
                >
                  <KindIcon kind={kind} className="h-7 w-7 text-xs" />
                  <span className="min-w-0">
                    <span className={`block text-xs font-bold sm:text-sm ${on ? "" : "text-foreground"}`}>{KIND[kind].short}</span>
                    <span className="hidden text-[11px] text-muted sm:block">{KIND[kind].hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-muted sm:hidden">{KIND[w.kind].hint}</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <FieldLabel>When</FieldLabel>
            <input
              type="date"
              value={w.date}
              onChange={(e) => {
                if (DATE_RE.test(e.target.value)) onUpdate(w.id, { date: e.target.value });
              }}
              className={TEXT_INPUT}
            />
          </label>
          <div>
            <FieldLabel>{w.kind === "loan" ? "How much you borrow" : "How much"}</FieldLabel>
            <NumberField
              ariaLabel="Amount"
              prefix="$"
              value={w.amount}
              showDecimals={0}
              onChange={(amount) => onUpdate(w.id, { amount })}
              placeholder={w.kind === "loan" && w.replacesDebtId ? money(replacedOwed) : "0"}
            />
          </div>
        </div>

        {w.kind === "loan" && (
          <div className="space-y-3 rounded-xl border border-violet-200 bg-card p-3">
            <label className="block">
              <FieldLabel>Refinancing a debt you already have?</FieldLabel>
              <select
                value={w.replacesDebtId ?? ""}
                onChange={(e) => setReplaces(e.target.value)}
                className={TEXT_INPUT}
              >
                <option value="">No — a new loan to pay off debts</option>
                {replaceable.map((d) => (
                  <option key={d.id} value={d.id}>
                    {pickableIds.has(d.id)
                      ? `${d.name} · ${fmtApr(d.apr)} · owes ${money(projected[d.id] ?? d.balance)}`
                      : `${d.name} (left out of this plan)`}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>New interest rate</FieldLabel>
                <NumberField
                  ariaLabel="New interest rate"
                  suffix="%"
                  decimals={3}
                  zeroShows
                  value={apr}
                  onChange={(n) => onUpdate(w.id, { apr: n })}
                />
              </div>
              <label className="block">
                <FieldLabel>Pay it back over</FieldLabel>
                <select
                  value={term}
                  onChange={(e) => onUpdate(w.id, { termMonths: Math.max(1, Number(e.target.value)) })}
                  className={TEXT_INPUT}
                >
                  {termChoices.map((m) => (
                    <option key={m} value={m}>
                      {termLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm text-violet-900">
              {waveCash(w, projected) > 0.5 ? (
                <>
                  New payment: <span className="font-bold tabular-nums">{money(loanPreview)}/mo</span> for{" "}
                  {termLabel(term)}.
                  {w.replacesDebtId && w.amount <= 0.5 && " Leave the amount empty to borrow exactly what it owes."}
                </>
              ) : (
                "Type how much you'll borrow, or pick the debt you're refinancing."
              )}
            </p>
          </div>
        )}

        <div className="rounded-xl bg-card p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="w-full text-sm font-bold text-foreground sm:w-auto sm:flex-1">What it pays off</span>
            <button
              type="button"
              onClick={onPick}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold text-white ${k.button}`}
            >
              Pick for me
            </button>
            {step.payments.some((p) => !p.refinancePayoff) && (
              <button
                type="button"
                onClick={() => onSetLumps((lumps) => lumps.filter((l) => l.waveId !== w.id || isTransfer(l)))}
                className="rounded-full bg-surface px-3 py-1.5 text-xs font-semibold text-muted hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
          <p className="mb-3 text-[11px] text-muted">
            &ldquo;Pick for me&rdquo; pays the highest-interest debts first, which saves the most.
          </p>

          {step.payments.length === 0 ? (
            <p className="mb-3 text-sm text-muted">Nothing picked yet.</p>
          ) : (
            <ul className="mb-3 divide-y divide-border">
              {step.payments.map((p) => (
                <li key={`${p.debtId}-${p.refinancePayoff ? "r" : "p"}`} className="py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">{p.name}</span>
                    <RatePill apr={p.apr} />
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="min-w-0 flex-1 text-[11px] text-muted">
                      Owes {money(p.owedThatDay)}
                      {p.clears && <span className="font-semibold text-emerald-700"> · paid off</span>}
                      {p.locked && " · locked in the detailed planner"}
                      {p.outsideView && " · not counted above"}
                    </div>
                  {p.refinancePayoff ? (
                    <span className="text-xs font-semibold text-violet-800">Paid by the new loan</span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <div className="w-28">
                        <NumberField
                          ariaLabel={`Amount for ${p.name}`}
                          prefix="$"
                          showDecimals={0}
                          value={p.amount}
                          // An empty box while retyping isn't "remove" — that's what × is for.
                          onChange={(n) => {
                            if (n > 0) onSetLumps((lumps) => setPayment(lumps, w, p.debtId, n, false));
                          }}
                        />
                      </div>
                      {!p.clears && (
                        <button
                          type="button"
                          onClick={() => onSetLumps((lumps) => setPayment(lumps, w, p.debtId, p.owedThatDay, true))}
                          className="rounded-lg bg-emerald-100 px-2 py-2 text-[11px] font-bold text-emerald-800 hover:bg-emerald-200"
                        >
                          Pay all
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSetLumps((lumps) => setPayment(lumps, w, p.debtId, 0))}
                        aria-label={`Stop paying ${p.name}`}
                        className="rounded-lg px-2 py-2 text-faint hover:bg-rose-50 hover:text-rose-700"
                      >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {step.transfers.length > 0 && (
            <p className="mb-3 text-[11px] text-sky-800">
              Also moves{" "}
              {step.transfers.map((t) => `${money(t.amount)} from ${t.from} to ${t.to}`).join(", ")} (change
              that in the detailed planner).
            </p>
          )}

          {addable.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) addDebt(e.target.value);
              }}
              className={TEXT_INPUT}
              aria-label="Add a debt to pay"
            >
              <option value="">+ Add a debt to pay…</option>
              {addable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {fmtApr(d.apr)} · owes {money(projected[d.id] ?? 0)}
                </option>
              ))}
            </select>
          )}

          <div
            className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${
              step.overBy >= 1
                ? "bg-rose-50 text-rose-700"
                : step.leftover >= 1
                  ? "bg-amber-50 text-amber-800"
                  : "bg-emerald-50 text-emerald-800"
            }`}
          >
            {money(step.cash)} coming in · {money(step.spent)} picked ·{" "}
            {step.overBy >= 1
              ? `${money(step.overBy)} too much`
              : step.leftover >= 1
                ? `${money(step.leftover)} left over`
                : "all of it used"}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <button type="button" onClick={onRemove} className="text-sm font-semibold text-rose-700 hover:underline">
            Remove this money
          </button>
          <button
            type="button"
            onClick={onDone}
            className={`rounded-full px-5 py-2 text-sm font-bold text-white shadow-sm ${k.button}`}
          >
            Done
          </button>
        </div>
      </div>
    </li>
  );
}

// ── Your debts ───────────────────────────────────────────────────────────

const SHOW_FIRST = 8;

function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex items-center gap-2.5 text-sm text-foreground"
    >
      <span className={`relative block h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-violet-600" : "bg-slate-300"}`}>
        <span
          className={`absolute left-0.5 top-0.5 block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-4" : "translate-x-0"}`}
        />
      </span>
      {label}
    </button>
  );
}

function DebtsDetails({
  view,
  plan,
  filtersOpen,
  onFiltersOpen,
  onOwners,
  onSkip,
}: {
  view: PlanView;
  plan: RefinancePlan;
  filtersOpen: boolean;
  onFiltersOpen: (open: boolean) => void;
  onOwners: (owners: PlanOwner[]) => void;
  onSkip: (patch: Partial<Pick<RefinancePlan, "skipMortgages" | "skipAutoLoans" | "skipHeloc">>) => void;
}) {
  const [showAll, setShowAll] = useState(false);

  const available = view.availableOwners;
  const presets = useMemo(() => {
    const seen = new Set<string>();
    const out: { label: string; owners: PlanOwner[]; key: string }[] = [];
    for (const p of OWNER_PRESETS) {
      const clamped = available.filter((o) => p.owners.includes(o));
      const key = clamped.join(",");
      if (clamped.length === 0 || seen.has(key)) continue;
      seen.add(key);
      out.push({ label: p.label, owners: clamped, key });
    }
    return out;
  }, [available]);
  const currentKey = available.filter((o) => plan.owners.includes(o)).join(",");
  const matched = presets.some((p) => p.key === currentKey);

  const rows = view.debtRows;
  const shown = showAll ? rows : rows.slice(0, SHOW_FIRST);

  return (
    <div className="-mx-4 -my-4 sm:-mx-5">
      <div className="px-4 py-3 sm:px-5">
        <button
          type="button"
          onClick={() => onFiltersOpen(!filtersOpen)}
          aria-expanded={filtersOpen}
          className="flex w-full items-center gap-2 rounded-xl bg-surface px-3 py-2 text-left"
        >
          <span className="min-w-0 flex-1 text-xs font-semibold text-foreground">Change whose debt counts</span>
          <span className="shrink-0 text-xs font-semibold text-violet-700">{filtersOpen ? "Done" : "Change"}</span>
        </button>

        {filtersOpen && (
          <div className="mt-3 space-y-4 rounded-xl border border-border p-3">
            <div>
              <FieldLabel>Whose debt</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => {
                  const on = p.key === currentKey;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => onOwners(p.owners)}
                      aria-pressed={on}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        on ? "bg-violet-600 text-white" : "bg-surface text-muted hover:text-foreground"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
                {!matched && (
                  <span className="rounded-full bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white">
                    Custom
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <Toggle on={!plan.skipMortgages} onChange={(on) => onSkip({ skipMortgages: !on })} label="Include mortgages" />
              <Toggle on={!plan.skipAutoLoans} onChange={(on) => onSkip({ skipAutoLoans: !on })} label="Include car loans" />
              <Toggle on={!plan.skipHeloc} onChange={(on) => onSkip({ skipHeloc: !on })} label="Include home equity loans" />
            </div>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="border-t border-border px-4 py-4 text-sm text-muted sm:px-5">
          No debts match what&apos;s being counted. Tap Change above.
        </p>
      ) : (
        <>
          {view.hasPlan && (
            <p className="border-t border-border px-4 pt-3 text-[11px] text-faint sm:px-5">
              Highest interest first. Each one shows where it stands on {fmtDay(view.comparison.after.date)}.
            </p>
          )}
          <ul className={`divide-y divide-border ${view.hasPlan ? "" : "border-t border-border"}`}>
            {shown.map((r) => (
              <DebtLine key={r.debt.id} row={r} showAfter={view.hasPlan} />
            ))}
          </ul>
        </>
      )}

      {rows.length > SHOW_FIRST && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="w-full border-t border-border px-5 py-3 text-center text-sm font-semibold text-violet-700 hover:bg-surface"
        >
          {showAll ? "Show fewer" : `Show all ${rows.length} debts`}
        </button>
      )}
    </div>
  );
}

function Bar({ label, value, width, color }: { label: string; value: number; width: string; color: string }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-semibold tabular-nums text-foreground">{money(value)}</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-surface">
        <div className={`h-full rounded-full ${color}`} style={{ width }} />
      </div>
    </div>
  );
}

function DebtLine({ row, showAfter }: { row: DebtRow; showAfter: boolean }) {
  const { debt } = row;
  const gone = row.withPlan <= 0.005;
  const helped = row.withoutPlan - row.withPlan;
  const left = debt.balance > 0 ? Math.min(100, (row.withPlan / debt.balance) * 100) : 0;

  let status: ReactNode;
  if (row.clearedByPlan) {
    status = (
      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
        <Check className="h-3 w-3" /> Paid off{row.clearedBy ? ` with ${row.clearedBy}` : " by your plan"}
      </span>
    );
  } else if (gone) {
    status = <span className="text-emerald-700">Paid off by then with regular payments</span>;
  } else {
    status = (
      <span>
        {money(row.withPlan)} left
        {helped >= 1 && <span className="font-semibold text-emerald-700"> · {money(helped)} less from your plan</span>}
      </span>
    );
  }

  return (
    <li className="px-5 py-3">
      <div className="flex items-center gap-2">
        <RatePill apr={debt.apr} />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{debt.name}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{money(debt.balance)}</span>
      </div>
      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
        <span className="shrink-0">{PLAN_OWNER_SHORT[row.owner] ?? row.owner}</span>
        {showAfter && (
          <>
            <span className="text-faint">·</span>
            <span className="min-w-0 truncate">{status}</span>
          </>
        )}
      </div>
      {showAfter && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface">
          <div
            className={`h-full rounded-full ${row.clearedByPlan || gone ? "bg-emerald-500" : helped >= 1 ? "bg-sky-500" : "bg-slate-300"}`}
            style={{ width: row.clearedByPlan || gone ? "100%" : `${Math.max(2, 100 - left)}%` }}
          />
        </div>
      )}
    </li>
  );
}
