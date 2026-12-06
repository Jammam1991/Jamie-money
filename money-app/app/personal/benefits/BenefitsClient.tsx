"use client";

import { useMemo, useState, useTransition } from "react";
import type { BenefitRow, PeriodEntry, PointsEntry, BenefitInput } from "./actions";
import { CADENCE_LABEL, periodShortLabel, periodLabel, type Cadence } from "@/lib/benefits";
import { todayLocalISO } from "@/lib/date-utils";

export type BenefitsActions = {
  toggleBenefitUsed: (usageId: string, used: boolean) => Promise<void>;
  createBenefit: (input: BenefitInput) => Promise<void>;
  updateBenefit: (id: string, input: BenefitInput) => Promise<void>;
  deleteBenefit: (id: string) => Promise<void>;
  logPointsBalance: (program: string, balance: number, note: string | null) => Promise<void>;
};

const CADENCES: Cadence[] = ["monthly", "quarterly", "semiannual", "annual", "once"];
const INPUT = "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

function fmtMoney(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ── Add / Edit benefit modal ────────────────────────────────────────────
function BenefitModal({
  mode, initial, defaultCard, cardOptions, onSave, onClose,
}: {
  mode: "add" | "edit";
  initial?: BenefitRow;
  defaultCard?: string;
  cardOptions: string[];
  onSave: (input: BenefitInput) => Promise<void>;
  onClose: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [card, setCard] = useState(initial?.card ?? defaultCard ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [cadence, setCadence] = useState<Cadence>(initial?.cadence ?? "monthly");
  const [enrollment, setEnrollment] = useState(initial?.enrollment_required ?? false);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!card.trim() || !name.trim()) {
      setError("Card and benefit name are required.");
      return;
    }
    const amt = parseFloat(amount);
    startTransition(async () => {
      await onSave({
        card: card.trim(),
        name: name.trim(),
        amount: Number.isFinite(amt) ? amt : 0,
        cadence,
        enrollment_required: enrollment,
        notes: notes.trim() || null,
      });
      onClose();
    });
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">{mode === "add" ? "Add benefit" : "Edit benefit"}</h2>
          <button onClick={onClose} className="text-faint hover:text-foreground text-lg leading-none">✕</button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className={LABEL}>Card *</label>
            <input
              list="benefit-card-options"
              value={card}
              onChange={(e) => setCard(e.target.value)}
              placeholder="e.g. Amex Personal Platinum"
              className={INPUT}
            />
            <datalist id="benefit-card-options">
              {cardOptions.map((c) => <option key={c} value={c} />)}
            </datalist>
          </div>
          <div>
            <label className={LABEL}>Benefit name *</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Uber Cash" className={INPUT} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Amount ($)</label>
              <input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>How it&apos;s paid</label>
              <select value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)} className={INPUT}>
                {CADENCES.map((c) => <option key={c} value={c}>{CADENCE_LABEL[c]}</option>)}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={enrollment} onChange={(e) => setEnrollment(e.target.checked)} className="rounded border-border" />
            Enrollment required
          </label>
          <div>
            <label className={LABEL}>Notes</label>
            <textarea value={notes ?? ""} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Optional — how to redeem, restrictions, etc." className={INPUT} />
          </div>
          {error && <p className="text-xs text-neg">{error}</p>}
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors">Cancel</button>
            <button type="submit" disabled={isPending} className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors">
              {isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Update points balance modal ─────────────────────────────────────────
function PointsModal({ program, currentBalance, onSave, onClose }: {
  program: string;
  currentBalance: number;
  onSave: (program: string, balance: number, note: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [balance, setBalance] = useState(String(currentBalance || ""));
  const [note, setNote] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const bal = parseFloat(balance);
    if (!Number.isFinite(bal) || bal < 0) return;
    startTransition(async () => {
      await onSave(program, bal, note.trim() || null);
      onClose();
    });
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card border border-border rounded-xl w-full max-w-sm shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">Update {program} balance</h2>
          <button onClick={onClose} className="text-faint hover:text-foreground text-lg leading-none">✕</button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className={LABEL}>Current balance (points)</label>
            <input type="number" min="0" step="1" value={balance} onChange={(e) => setBalance(e.target.value)} className={INPUT} autoFocus />
          </div>
          <div>
            <label className={LABEL}>Note</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional — e.g. after booking a flight" className={INPUT} />
          </div>
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors">Cancel</button>
            <button type="submit" disabled={isPending} className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors">
              {isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── One period chip (a single month / quarter / half / year) ────────────
function PeriodChip({ period, today, onToggle }: { period: PeriodEntry; today: string; onToggle: (period: PeriodEntry) => void }) {
  const isPast = !!period.period_end && period.period_end < today;
  const missed = isPast && !period.used;

  let cls = "border-border text-faint hover:border-accent"; // future, unused
  if (period.used) cls = "bg-pos border-pos text-white";
  else if (period.is_current) cls = "border-accent text-accent font-semibold";
  else if (missed) cls = "border-warn text-warn";

  return (
    <button
      onClick={() => onToggle(period)}
      disabled={!period.usage_id}
      title={periodLabel(period.period_key)}
      className={`shrink-0 min-w-[2.5rem] px-2 py-1 rounded-md border text-[11px] transition-colors ${cls}`}
    >
      {periodShortLabel(period.period_key)}
    </button>
  );
}

// ── One benefit row ──────────────────────────────────────────────────────
function BenefitRowView({ row, today, onTogglePeriod, onEdit, onDelete }: {
  row: BenefitRow;
  today: string;
  onTogglePeriod: (period: PeriodEntry) => void;
  onEdit: (row: BenefitRow) => void;
  onDelete: (row: BenefitRow) => void;
}) {
  const usedCount = row.periods.filter((p) => p.used).length;
  const totalCount = row.periods.length;
  const usedAmount = usedCount * row.amount;

  return (
    <div className="px-4 py-3 border-b border-border last:border-b-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground truncate">{row.name}</p>
          <p className="text-xs text-faint truncate">
            {fmtMoney(row.amount)} · {CADENCE_LABEL[row.cadence]}
            {row.enrollment_required && " · Enrollment required"}
          </p>
          {row.notes && <p className="text-[11px] text-faint truncate mt-0.5">{row.notes}</p>}
        </div>

        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums text-foreground">{fmtMoney(usedAmount)}</p>
          <p className="text-[11px] text-faint">of {fmtMoney(row.amount * totalCount)} this yr</p>
        </div>

        <div className="shrink-0 flex items-center gap-1">
          <button onClick={() => onEdit(row)} className="text-faint hover:text-accent text-sm px-1.5 py-1" aria-label="Edit">✎</button>
          <button onClick={() => onDelete(row)} className="text-faint hover:text-neg text-sm px-1.5 py-1" aria-label="Delete">🗑</button>
        </div>
      </div>

      {row.periods.length > 1 && (
        <div className="flex gap-1.5 mt-2 overflow-x-auto pb-0.5">
          {row.periods.map((p) => (
            <PeriodChip key={p.period_key} period={p} today={today} onToggle={onTogglePeriod} />
          ))}
        </div>
      )}
      {row.periods.length === 1 && (
        <div className="mt-2">
          <PeriodChip period={row.periods[0]} today={today} onToggle={onTogglePeriod} />
        </div>
      )}
    </div>
  );
}

// ── Card section (groups all benefits for one card) ──────────────────────
function CardSection({ card, rows, today, onTogglePeriod, onEdit, onDelete, onAdd }: {
  card: string;
  rows: BenefitRow[];
  today: string;
  onTogglePeriod: (row: BenefitRow, period: PeriodEntry) => void;
  onEdit: (row: BenefitRow) => void;
  onDelete: (row: BenefitRow) => void;
  onAdd: (card: string) => void;
}) {
  const sorted = useMemo(() => [...rows].sort((a, b) => a.sort_order - b.sort_order), [rows]);

  const usedAmount = rows.reduce((s, r) => s + r.periods.filter((p) => p.used).length * r.amount, 0);
  const totalAmount = rows.reduce((s, r) => s + r.periods.length * r.amount, 0);
  const pct = totalAmount > 0 ? Math.round((usedAmount / totalAmount) * 100) : 0;

  return (
    <section className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-foreground truncate">{card}</h2>
          <p className="text-xs text-faint">{fmtMoney(usedAmount)} of {fmtMoney(totalAmount)} captured this year</p>
        </div>
        <button onClick={() => onAdd(card)} className="shrink-0 text-xs font-semibold text-accent hover:underline whitespace-nowrap">
          + Add benefit
        </button>
      </div>
      <div className="h-1.5 bg-surface">
        <div className="h-full bg-pos transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div>
        {sorted.length === 0 ? (
          <p className="text-sm text-faint py-6 text-center">No benefits tracked yet.</p>
        ) : (
          sorted.map((r) => (
            <BenefitRowView
              key={r.id}
              row={r}
              today={today}
              onTogglePeriod={(p) => onTogglePeriod(r, p)}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
    </section>
  );
}

// ── Points tracker ────────────────────────────────────────────────────────
function PointsTracker({ points, onSave }: { points: PointsEntry[]; onSave: (program: string, balance: number, note: string | null) => Promise<void> }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const program = points[0]?.program ?? "Amex Membership Rewards";
  const current = points[0] ?? null;

  return (
    <section className="bg-card rounded-2xl border border-border shadow-sm p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted uppercase tracking-wider mb-1">{program}</p>
          <p className="text-2xl font-bold text-foreground tabular-nums">
            {(current?.balance ?? 0).toLocaleString("en-US")} <span className="text-sm font-normal text-faint">points</span>
          </p>
          {current && <p className="text-xs text-faint mt-1">Last updated {fmtDate(current.recorded_at)}{current.note ? ` · ${current.note}` : ""}</p>}
        </div>
        <button onClick={() => setModalOpen(true)} className="shrink-0 text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-sm">
          Update balance
        </button>
      </div>

      {points.length > 1 && (
        <div className="mt-3">
          <button onClick={() => setShowHistory((s) => !s)} className="text-xs font-semibold text-accent hover:underline">
            {showHistory ? "Hide history" : `Show history (${points.length})`}
          </button>
          {showHistory && (
            <div className="mt-2 space-y-1">
              {points.map((p) => (
                <div key={p.id} className="flex items-center justify-between text-xs text-faint">
                  <span>{fmtDate(p.recorded_at)}{p.note ? ` · ${p.note}` : ""}</span>
                  <span className="tabular-nums text-foreground">{p.balance.toLocaleString("en-US")}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {modalOpen && (
        <PointsModal program={program} currentBalance={current?.balance ?? 0} onSave={onSave} onClose={() => setModalOpen(false)} />
      )}
    </section>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────
export function BenefitsClient({ rows, points, actions }: { rows: BenefitRow[]; points: PointsEntry[]; actions: BenefitsActions }) {
  const [, startTransition] = useTransition();
  const [modal, setModal] = useState<{ mode: "add" | "edit"; card?: string; row?: BenefitRow } | null>(null);
  const today = todayLocalISO();

  const byCard = useMemo(() => {
    const map = new Map<string, BenefitRow[]>();
    for (const r of rows) {
      if (!map.has(r.card)) map.set(r.card, []);
      map.get(r.card)!.push(r);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);

  const cardOptions = useMemo(() => [...new Set(rows.map((r) => r.card))].sort(), [rows]);

  function handleTogglePeriod(row: BenefitRow, period: PeriodEntry) {
    if (!period.usage_id) return;
    startTransition(() => { void actions.toggleBenefitUsed(period.usage_id, !period.used); });
  }

  function handleDelete(row: BenefitRow) {
    if (!window.confirm(`Remove "${row.name}" from ${row.card}?`)) return;
    startTransition(() => { void actions.deleteBenefit(row.id); });
  }

  async function handleSave(input: BenefitInput) {
    if (modal?.mode === "edit" && modal.row) {
      await actions.updateBenefit(modal.row.id, input);
    } else {
      await actions.createBenefit(input);
    }
  }

  const totalUsed = rows.reduce((s, r) => s + r.periods.filter((p) => p.used).length * r.amount, 0);
  const totalAvailable = rows.reduce((s, r) => s + r.periods.length * r.amount, 0);

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-foreground">Card Benefits &amp; Points</h1>
          <p className="text-xs text-faint mt-0.5">
            {fmtMoney(totalUsed)} of {fmtMoney(totalAvailable)} captured this year across {rows.length} tracked credits
          </p>
        </div>
        <button
          onClick={() => setModal({ mode: "add" })}
          className="text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-sm"
        >
          + Add benefit
        </button>
      </div>

      <PointsTracker points={points} onSave={actions.logPointsBalance} />

      {byCard.length === 0 ? (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-8 text-center">
          <p className="text-sm font-semibold text-foreground">No benefits tracked yet</p>
          <p className="text-xs text-muted mt-1">Add your first credit card benefit to start tracking deadlines.</p>
        </div>
      ) : (
        byCard.map(([card, cardRows]) => (
          <CardSection
            key={card}
            card={card}
            rows={cardRows}
            today={today}
            onTogglePeriod={handleTogglePeriod}
            onEdit={(row) => setModal({ mode: "edit", row, card })}
            onDelete={handleDelete}
            onAdd={(card) => setModal({ mode: "add", card })}
          />
        ))
      )}

      {modal && (
        <BenefitModal
          mode={modal.mode}
          initial={modal.row}
          defaultCard={modal.card}
          cardOptions={cardOptions}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
